import { useState } from "react";
import {
	ArrowDownToLine,
	CheckCircle2,
	ChevronDown,
	ChevronRight,
	ExternalLink,
	LoaderCircle,
	X,
} from "lucide-react";
import { formatBytes } from "../format";
import type { MessageCatalog } from "../i18n";
import { openExternal } from "../lib/open-external";
import type { UpdateInfo, UpdateInstallResult, UpdateProgress } from "../pi";
import { Markdown } from "./Markdown";
import { Button } from "./motion/button";

export function UpdateBanner({
	t,
	updateInfo,
	updateProgress,
	updateInstallResult,
	updateError,
	onInstall,
	onCancel,
	onDismiss,
}: {
	t: MessageCatalog;
	updateInfo: UpdateInfo;
	updateProgress: UpdateProgress | null;
	updateInstallResult: UpdateInstallResult | null;
	updateError: string | null;
	onInstall: () => void;
	onCancel: () => void;
	onDismiss: () => void;
}) {
	const [notesOpen, setNotesOpen] = useState(false);

	const isDownloading = updateProgress?.stage === "downloading";
	const isInstalling = updateProgress?.stage === "installing" || updateInstallResult !== null;
	const hasNotes = Boolean(updateInfo.notes?.trim());
	const total = updateProgress?.total || updateInfo.assetSize || 0;
	const downloaded = updateProgress?.downloaded ?? 0;
	const percent = updateProgress?.percent ?? 0;

	return (
		<div className="mx-3 mt-2 rounded-xl border border-primary/25 bg-primary/[0.06] px-3.5 py-2.5 text-foreground shadow-xs">
			<div className="flex flex-wrap items-center justify-between gap-2.5">
				<div className="flex min-w-0 flex-1 items-center gap-2.5">
					<span className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
						{isInstalling && updateInstallResult && !updateInstallResult.willExit ? (
							<CheckCircle2 size={15} />
						) : isDownloading || isInstalling ? (
							<LoaderCircle size={15} className="animate-spin" />
						) : (
							<ArrowDownToLine size={15} />
						)}
					</span>
					<div className="min-w-0 flex-1">
						<div className="flex flex-wrap items-center gap-2">
							<span className="text-[13px] font-semibold tracking-tight text-foreground">
								{t.settings.updateBannerTitle.replace("{version}", updateInfo.latest)}
							</span>
							<span className="rounded-md bg-foreground/[0.07] px-1.5 py-0.5 text-[11px] text-muted-foreground tabular-nums">
								{t.settings.currentVersionShort.replace("{version}", updateInfo.current)}
							</span>
							{hasNotes && (
								<button
									type="button"
									className="inline-flex items-center gap-0.5 text-[11.5px] text-muted-foreground transition-colors hover:text-foreground"
									onClick={() => setNotesOpen((v) => !v)}
									aria-expanded={notesOpen}
								>
									<span>{t.settings.releaseNotes}</span>
									{notesOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
								</button>
							)}
						</div>

						{isDownloading && (
							<div className="mt-1.5 flex items-center gap-2.5">
								<div className="h-1.5 min-w-[120px] max-w-[240px] flex-1 overflow-hidden rounded-full bg-foreground/10">
									<div
										className="h-full rounded-full bg-primary transition-[width] duration-150"
										style={{ width: `${Math.max(4, percent)}%` }}
									/>
								</div>
								<span className="text-[11.5px] text-muted-foreground tabular-nums">
									{t.settings.downloadingUpdate} {percent}%
									{total > 0 ? ` (${formatBytes(downloaded)} / ${formatBytes(total)})` : ""}
								</span>
							</div>
						)}

						{isInstalling && !isDownloading && (
							<p className="mt-0.5 text-xs text-muted-foreground">
								{updateInstallResult
									? updateInstallResult.willExit
										? t.settings.updateWillExit
										: t.settings.updateOpenedDmg
									: t.settings.installingUpdate}
							</p>
						)}

						{updateError && !isDownloading && !isInstalling && (
							<p className="mt-0.5 text-xs text-destructive">
								{t.settings.updateDownloadFailed}: {updateError}
							</p>
						)}
					</div>
				</div>

				<div className="flex shrink-0 items-center gap-1.5">
					{isDownloading ? (
						<Button
							variant="secondary"
							size="sm"
							className="h-7 rounded-lg px-2.5"
							onClick={onCancel}
						>
							{t.settings.cancelDownload}
						</Button>
					) : isInstalling ? (
						updateInstallResult && !updateInstallResult.willExit ? (
							<button
								type="button"
								className="icon-btn size-7 rounded-lg"
								title={t.settings.dismissUpdate}
								aria-label={t.settings.dismissUpdate}
								onClick={onDismiss}
							>
								<X size={14} />
							</button>
						) : null
					) : (
						<>
							{updateError && updateInfo.url && (
								<Button
									variant="ghost"
									size="sm"
									className="h-7 rounded-lg px-2 text-xs"
									onClick={() => void openExternal(updateInfo.url).catch(() => {})}
								>
									<ExternalLink size={12} />
									<span>{t.settings.manualDownload}</span>
								</Button>
							)}
							<Button
								variant="primary"
								size="sm"
								className="h-7 rounded-lg px-3"
								onClick={onInstall}
							>
								{updateError
									? t.settings.retryUpdate
									: updateInfo.canDirectUpdate === false
										? t.settings.downloadUpdate
										: t.settings.installUpdate}
							</Button>
							<button
								type="button"
								className="icon-btn size-7 rounded-lg"
								title={t.settings.dismissUpdate}
								aria-label={t.settings.dismissUpdate}
								onClick={onDismiss}
							>
								<X size={14} />
							</button>
						</>
					)}
				</div>
			</div>

			{notesOpen && hasNotes && updateInfo.notes && (
				<div className="release-notes-markdown mt-2.5 max-h-48 overflow-y-auto rounded-lg border border-border/70 bg-card/85 px-3.5 py-2.5">
					<Markdown text={updateInfo.notes} />
				</div>
			)}
		</div>
	);
}
