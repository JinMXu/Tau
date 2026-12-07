import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { listen } from "@tauri-apps/api/event";
import { STORAGE_KEYS } from "../app-constants";
import type { MessageCatalog } from "../i18n";
import { openExternal } from "../lib/open-external";
import {
	cancelUpdateDownload,
	checkForUpdates,
	downloadAndInstallUpdate,
	getCachedUpdate,
	trustDefaultGet,
	trustDefaultSet,
	trustGet,
	trustSet,
	type UpdateInfo,
	type UpdateInstallResult,
	type UpdateProgress,
} from "../pi";

function readDismissedVersion(): string | null {
	try {
		return localStorage.getItem(STORAGE_KEYS.dismissedUpdateVersion);
	} catch {
		return null;
	}
}

/**
 * Owns project-trust state (`/trust` & Settings → General) and software update
 * checks/downloads (home update banner + Settings → About + background
 * `update://available` / `update://progress` events).
 */
export function useTrustAndUpdates({
	workspace,
	t,
	tRef,
	toast,
	setError,
}: {
	workspace: string | null;
	t: MessageCatalog;
	tRef: MutableRefObject<MessageCatalog>;
	toast: (msg: string) => void;
	setError: (msg: string | null) => void;
}) {
	const [trustDecision, setTrustDecision] = useState<boolean | null>(null);
	const [trustDefault, setTrustDefault] = useState<string>("ask");
	const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
	const [checkingUpdates, setCheckingUpdates] = useState(false);
	const [updateProgress, setUpdateProgress] = useState<UpdateProgress | null>(null);
	const [updateInstallResult, setUpdateInstallResult] = useState<UpdateInstallResult | null>(null);
	const [updateError, setUpdateError] = useState<string | null>(null);
	const [dismissedVersion, setDismissedVersion] = useState<string | null>(readDismissedVersion);
	const updateInfoRef = useRef<UpdateInfo | null>(null);
	updateInfoRef.current = updateInfo;

	const trustReqSeqRef = useRef(0);
	const refreshTrust = useCallback(async () => {
		const seq = ++trustReqSeqRef.current;
		try {
			const [decision, def] = await Promise.all([
				workspace ? trustGet(workspace) : Promise.resolve(null),
				trustDefaultGet(),
			]);
			if (seq !== trustReqSeqRef.current) return;
			setTrustDecision(decision);
			setTrustDefault(def);
		} catch {
			/* trust store may not exist yet */
		}
	}, [workspace]);

	useEffect(() => {
		void refreshTrust();
	}, [refreshTrust]);

	// Hydrate immediately from cached update info so the home banner appears
	// without waiting for the background GitHub check.
	useEffect(() => {
		void getCachedUpdate()
			.then((info) => {
				if (info) setUpdateInfo(info);
			})
			.catch(() => {});
	}, []);

	const setProjectTrust = useCallback(
		async (decision: boolean | null) => {
			if (!workspace) return;
			try {
				await trustSet(workspace, decision);
				setTrustDecision(decision);
				toast(
					decision === null ? t.chat.trustCleared : decision ? t.chat.trusted : t.chat.trustDenied,
				);
			} catch (e) {
				setError(String(e));
			}
		},
		[workspace, t, toast, setError],
	);

	const setDefaultTrust = useCallback(
		async (value: string) => {
			try {
				await trustDefaultSet(value);
				setTrustDefault(value);
				toast(t.chat.trustDefaultSaved);
			} catch (e) {
				setError(String(e));
			}
		},
		[t, toast, setError],
	);

	const handleCheckUpdates = useCallback(async () => {
		setCheckingUpdates(true);
		setUpdateError(null);
		try {
			const info = await checkForUpdates(true);
			setUpdateInfo(info);
			if (info.available) {
				setDismissedVersion(null);
				try {
					localStorage.removeItem(STORAGE_KEYS.dismissedUpdateVersion);
				} catch {
					/* ignore storage errors */
				}
				toast(`${tRef.current.settings.updateAvailableToast} ${info.latest}`);
			}
		} catch (e) {
			toast(`${tRef.current.settings.updateCheckFailed}: ${String(e)}`);
		} finally {
			setCheckingUpdates(false);
		}
	}, [toast, tRef]);

	const handleInstallUpdate = useCallback(async () => {
		const currentInfo = updateInfoRef.current;
		if (currentInfo && currentInfo.canDirectUpdate === false && currentInfo.url) {
			void openExternal(currentInfo.url).catch(() => {});
			return;
		}
		setUpdateError(null);
		setUpdateInstallResult(null);
		setUpdateProgress({
			stage: "downloading",
			downloaded: 0,
			total: currentInfo?.assetSize ?? 0,
			percent: 0,
			assetName: currentInfo?.assetName ?? null,
			error: null,
		});
		try {
			const result = await downloadAndInstallUpdate();
			setUpdateInstallResult(result);
			setUpdateProgress({
				stage: "installing",
				downloaded: currentInfo?.assetSize ?? 0,
				total: currentInfo?.assetSize ?? 0,
				percent: 100,
				assetName: currentInfo?.assetName ?? null,
				error: null,
			});
		} catch (e) {
			const msg = String(e);
			if (msg === "cancelled" || msg.includes("cancelled")) {
				setUpdateProgress(null);
				return;
			}
			setUpdateProgress(null);
			setUpdateError(msg);
		}
	}, []);

	const handleCancelUpdate = useCallback(async () => {
		try {
			await cancelUpdateDownload();
		} catch {
			/* ignore */
		}
	}, []);

	const handleDismissUpdate = useCallback(() => {
		const latest = updateInfoRef.current?.latest;
		if (!latest) return;
		setDismissedVersion(latest);
		try {
			localStorage.setItem(STORAGE_KEYS.dismissedUpdateVersion, latest);
		} catch {
			/* ignore */
		}
	}, []);

	useEffect(() => {
		const unAvail = listen<UpdateInfo>("update://available", (e) => {
			setUpdateInfo(e.payload);
			toast(`${tRef.current.settings.updateAvailableToast} ${e.payload.latest}`);
		});
		const unProg = listen<UpdateProgress>("update://progress", (e) => {
			if (e.payload.stage === "cancelled") {
				setUpdateProgress(null);
			} else if (e.payload.stage === "error") {
				setUpdateProgress(null);
				if (e.payload.error) setUpdateError(e.payload.error);
			} else {
				setUpdateProgress(e.payload);
			}
		});
		return () => {
			void Promise.all([unAvail, unProg]).then((fns) => fns.forEach((f) => f()));
		};
	}, [toast, tRef]);

	const showHomeUpdateBanner = Boolean(
		updateInfo?.available && dismissedVersion !== updateInfo.latest,
	);

	return {
		trustDecision,
		trustDefault,
		setProjectTrust,
		setDefaultTrust,
		updateInfo,
		checkingUpdates,
		updateProgress,
		updateInstallResult,
		updateError,
		showHomeUpdateBanner,
		handleCheckUpdates,
		handleInstallUpdate,
		handleCancelUpdate,
		handleDismissUpdate,
	};
}
