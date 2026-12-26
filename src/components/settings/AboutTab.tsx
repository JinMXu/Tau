import { useCallback, useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { formatBytes } from "../../format";
import type { MessageCatalog } from "../../i18n";
import { ChevronDownIcon, ChevronRightIcon, RefreshIcon } from "../../icons";
import { openExternal } from "../../lib/open-external";
import {
	exportDiagnostics,
	sidecarPing,
	type UpdateInfo,
	type UpdateInstallResult,
	type UpdateProgress,
} from "../../pi";
import { Markdown } from "../Markdown";
import { Button, IconActionButton } from "../motion/button";
import { Btn, Row, SettingsGroup } from "./shared";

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
		<span className="settings-value truncate" title={status ?? undefined}>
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
	updateProgress,
	updateInstallResult,
	updateError,
	onCheckUpdates,
	onInstallUpdate,
	onCancelUpdate,
	onNotify,
	onNotifyError,
}: {
	t: MessageCatalog;
	sessionDir: string;
	onOpenSessionDir: () => void;
	updateInfo?: UpdateInfo | null;
	checkingUpdates?: boolean;
	updateProgress?: UpdateProgress | null;
	updateInstallResult?: UpdateInstallResult | null;
	updateError?: string | null;
	onCheckUpdates?: () => void;
	onInstallUpdate?: () => void;
	onCancelUpdate?: () => void;
	onNotify: (msg: string) => void;
	onNotifyError: (msg: string) => void;
}) {
	const [appVersion, setAppVersion] = useState<string | null>(null);
	const [exportingDiag, setExportingDiag] = useState(false);
	const [notesOpen, setNotesOpen] = useState(true);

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

	const isDownloading = updateProgress?.stage === "downloading";
	const isInstalling = updateProgress?.stage === "installing" || updateInstallResult != null;
	const total = updateProgress?.total || updateInfo?.assetSize || 0;
	const downloaded = updateProgress?.downloaded ?? 0;
	const percent = updateProgress?.percent ?? 0;

	return (
		<div className="settings-page-stack">
			<SettingsGroup title={t.settings.aboutSectionUpdates}>
				<Row label={t.settings.currentVersion}>
					<span className="settings-value">
						{appVersion ? `v${appVersion.replace(/^v/, "")}` : (updateInfo?.current ?? "—")}
					</span>
				</Row>
				<Row label={t.settings.updates} hint={t.settings.updatesHint} wrap>
					<div className="update-control">
						{!isDownloading && !isInstalling && (
							<IconActionButton
								icon={<RefreshIcon size={12} />}
								busy={checkingUpdates}
								busyLabel={t.settings.checkingUpdates}
								disabled={!onCheckUpdates}
								onClick={() => onCheckUpdates?.()}
							>
								{t.settings.checkUpdates}
							</IconActionButton>
						)}
						{updateInfo &&
							(updateInfo.available ? (
								<div className="flex flex-wrap items-center justify-end gap-2">
									{isDownloading ? (
										<>
											<div className="h-1.5 w-28 overflow-hidden rounded-full bg-foreground/10">
												<div
													className="h-full rounded-full bg-primary transition-[width] duration-150"
													style={{ width: `${Math.max(4, percent)}%` }}
												/>
											</div>
											<span className="text-xs text-muted-foreground tabular-nums">
												{t.settings.downloadingUpdate} {percent}%
												{total > 0 ? ` (${formatBytes(downloaded)} / ${formatBytes(total)})` : ""}
											</span>
											<Button
												variant="secondary"
												size="sm"
												className="h-7 rounded-lg px-2.5"
												onClick={() => onCancelUpdate?.()}
											>
												{t.settings.cancelDownload}
											</Button>
										</>
									) : isInstalling ? (
										<span className="text-xs font-medium text-foreground">
											{updateInstallResult
												? updateInstallResult.willExit
													? t.settings.updateWillExit
													: t.settings.updateOpenedDmg
												: t.settings.installingUpdate}
										</span>
									) : (
										<>
											<span className="update-status available">
												{t.settings.updateAvailable}: {updateInfo.latest}
											</span>
											<Button
												variant="primary"
												size="sm"
												className="h-7 rounded-lg px-3"
												onClick={() => onInstallUpdate?.()}
											>
												{updateError
													? t.settings.retryUpdate
													: updateInfo.canDirectUpdate === false
														? t.settings.downloadUpdate
														: t.settings.installUpdate}
											</Button>
											{updateInfo.url && updateInfo.canDirectUpdate !== false && (
												<button
													type="button"
													className="link-btn text-xs"
													onClick={() => void openExternal(updateInfo.url).catch(() => {})}
												>
													{t.settings.manualDownload}
												</button>
											)}
										</>
									)}
								</div>
							) : (
								<span className="update-status">{t.settings.upToDate}</span>
							))}
					</div>
				</Row>
				{(updateError || (updateInfo?.available && updateInfo.notes?.trim())) && (
					<div className="py-2.5">
						{updateError && (
							<p className="m-0 text-xs text-destructive">
								{t.settings.updateDownloadFailed}: {updateError}
							</p>
						)}
						{updateInfo?.available && updateInfo.notes?.trim() && (
							<div className="update-notes mt-1">
								<button
									type="button"
									className="agent-disclosure-trigger"
									aria-expanded={notesOpen}
									onClick={() => setNotesOpen((v) => !v)}
								>
									{notesOpen ? <ChevronDownIcon size={13} /> : <ChevronRightIcon size={13} />}
									<span>{t.settings.releaseNotes}</span>
								</button>
								{notesOpen && (
									<div className="release-notes-markdown mt-2 max-h-64 overflow-y-auto rounded-xl border border-border bg-background/60 px-3.5 py-3">
										<Markdown text={updateInfo.notes} />
									</div>
								)}
							</div>
						)}
					</div>
				)}
			</SettingsGroup>

			<SettingsGroup title={t.settings.aboutSectionRuntime}>
				<Row label={t.settings.sdkSidecar}>
					<SidecarStatus t={t} />
				</Row>
				<Row label={t.settings.sessionDir}>
					<button
						type="button"
						className="link-btn mono text-xs"
						onClick={onOpenSessionDir}
						title={sessionDir}
					>
						{sessionDir}
					</button>
				</Row>
				<Row label={t.settings.diagnostics} hint={t.settings.diagnosticsHint}>
					<Btn small disabled={exportingDiag} onClick={() => void handleExportDiagnostics()}>
						{t.settings.exportDiagnostics}
					</Btn>
				</Row>
			</SettingsGroup>
		</div>
	);
}
