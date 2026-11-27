import { useCallback, useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import type { MessageCatalog } from "../../i18n";
import { RefreshIcon } from "../../icons";
import { openExternal } from "../../lib/open-external";
import { exportDiagnostics, sidecarPing, type UpdateInfo } from "../../pi";
import { IconActionButton } from "../motion/button";
import { Btn, Row } from "./shared";

function SidecarStatus({ t }: { t: MessageCatalog }) {
	const [status, setStatus] = useState<string | null>(null);

	useEffect(() => {
		let live = true;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let tries = 0;
		const attempt = () => {
			tries++;
			sidecarPing()
				.then((r) => {
					if (live) setStatus(`pi ${r.pi} · node ${r.node}`);
				})
				.catch(() => {
					if (!live) return;
					if (tries < 8) {
						setStatus(t.settings.sdkSidecarWarming);
						timer = setTimeout(attempt, 8000);
					} else {
						setStatus(t.settings.sdkSidecarError);
					}
				});
		};
		attempt();
		return () => {
			live = false;
			if (timer) clearTimeout(timer);
		};
	}, [t]);

	return (
		<span className="settings-value" title={status ?? undefined}>
			{status ?? t.settings.sdkSidecarChecking}
		</span>
	);
}

export function AboutTab({
	t,
	sessionDir,
	onOpenSessionDir,
	updateInfo,
	checkingUpdates,
	onCheckUpdates,
	onNotify,
	onNotifyError,
}: {
	t: MessageCatalog;
	sessionDir: string;
	onOpenSessionDir: () => void;
	updateInfo?: UpdateInfo | null;
	checkingUpdates?: boolean;
	onCheckUpdates?: () => void;
	onNotify: (msg: string) => void;
	onNotifyError: (msg: string) => void;
}) {
	const [appVersion, setAppVersion] = useState<string | null>(null);
	const [exportingDiag, setExportingDiag] = useState(false);

	useEffect(() => {
		getVersion()
			.then(setAppVersion)
			.catch(() => setAppVersion(null));
	}, []);

	const handleExportDiagnostics = useCallback(async () => {
		setExportingDiag(true);
		try {
			const r = await exportDiagnostics();
			if (r.ok && !r.canceled) {
				onNotify(t.settings.diagnosticsExported);
			} else if (!r.ok) {
				onNotifyError(r.error ?? "export failed");
			}
		} catch (e) {
			onNotifyError(String(e));
		} finally {
			setExportingDiag(false);
		}
	}, [onNotify, onNotifyError, t]);

	return (
		<section className="settings-section">
			<h3>{t.settings.about}</h3>
			<Row label={t.settings.currentVersion}>
				<span className="settings-value">{appVersion ?? updateInfo?.current ?? "—"}</span>
			</Row>
			<Row label={t.settings.updates} hint={t.settings.updatesHint}>
				<div className="update-control">
					<IconActionButton
						icon={<RefreshIcon size={12} />}
						busy={checkingUpdates}
						busyLabel={t.settings.checkingUpdates}
						disabled={!onCheckUpdates}
						onClick={() => onCheckUpdates?.()}
					>
						{t.settings.checkUpdates}
					</IconActionButton>
					{updateInfo &&
						(updateInfo.available ? (
							<span className="update-status available">
								{t.settings.updateAvailable}: {updateInfo.latest}
								{updateInfo.url && (
									<button
										className="link-btn"
										onClick={() => void openExternal(updateInfo.url).catch(() => {})}
									>
										{t.settings.downloadUpdate}
									</button>
								)}
							</span>
						) : (
							<span className="update-status">{t.settings.upToDate}</span>
						))}
				</div>
			</Row>
			{updateInfo?.available && updateInfo.notes && (
				<details className="update-notes">
					<summary>{t.settings.releaseNotes}</summary>
					<pre>{updateInfo.notes}</pre>
				</details>
			)}
			<Row label={t.settings.sdkSidecar}>
				<SidecarStatus t={t} />
			</Row>
			<Row label={t.settings.sessionDir}>
				<button className="link-btn" onClick={onOpenSessionDir} title={sessionDir}>
					{sessionDir}
				</button>
			</Row>
			<Row label={t.settings.diagnostics} hint={t.settings.diagnosticsHint}>
				<Btn disabled={exportingDiag} onClick={() => void handleExportDiagnostics()}>
					{t.settings.exportDiagnostics}
				</Btn>
			</Row>
		</section>
	);
}
