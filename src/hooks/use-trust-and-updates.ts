import { useCallback, useEffect, useState, type MutableRefObject } from "react";
import { listen } from "@tauri-apps/api/event";
import type { MessageCatalog } from "../i18n";
import {
	checkForUpdates,
	trustDefaultGet,
	trustDefaultSet,
	trustGet,
	trustSet,
	type UpdateInfo,
} from "../pi";

/**
 * Owns project-trust state (`/trust` & Settings → General) and software update
 * checks (Settings → About + background `update://available` startup event).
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

	const refreshTrust = useCallback(async () => {
		try {
			const [decision, def] = await Promise.all([
				workspace ? trustGet(workspace) : Promise.resolve(null),
				trustDefaultGet(),
			]);
			setTrustDecision(decision);
			setTrustDefault(def);
		} catch {
			/* trust store may not exist yet */
		}
	}, [workspace]);

	useEffect(() => {
		void refreshTrust();
	}, [refreshTrust]);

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
		try {
			const info = await checkForUpdates(true);
			setUpdateInfo(info);
			if (info.available) {
				toast(`${tRef.current.settings.updateAvailableToast} ${info.latest}`);
			}
		} catch (e) {
			toast(`${tRef.current.settings.updateCheckFailed}: ${String(e)}`);
		} finally {
			setCheckingUpdates(false);
		}
	}, [toast, tRef]);

	useEffect(() => {
		const unlisten = listen<UpdateInfo>("update://available", (e) => {
			setUpdateInfo(e.payload);
			toast(`${tRef.current.settings.updateAvailableToast} ${e.payload.latest}`);
		});
		return () => {
			void unlisten.then((f) => f());
		};
	}, [toast, tRef]);

	return {
		trustDecision,
		trustDefault,
		setProjectTrust,
		setDefaultTrust,
		updateInfo,
		checkingUpdates,
		handleCheckUpdates,
	};
}
