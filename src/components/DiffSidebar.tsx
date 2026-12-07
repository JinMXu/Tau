import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { Eye, FolderTree, GitCompareArrows } from "lucide-react";
import type { MessageCatalog } from "../i18n";
import { STORAGE_KEYS } from "../app-constants";
import { usePersistedState } from "../hooks/use-persisted-state";
import { BranchIcon, XIcon } from "../icons";
import type { TurnChanges } from "./chat-rows";
import { languageFromPath } from "./agents/agent-code";
import { FileDiff, type FileDiffLine } from "./agents/file-diff";
import { Button } from "./motion/button";
import { Tabs, TabsList, TabsTrigger } from "./motion/tabs";
import { Tooltip } from "./motion/tooltip";
import { WorkspaceFilesPane, type ModifiedFileBadge } from "./WorkspaceFilesPane";

/**
 * DiffSidebar — right-hand file-changes column powered by beUI's <FileDiff>
 * (Shiki syntax highlighting, GitHub-style DiffStat bar, smooth AgentDisclosure
 * folding, and built-in floating copy-diff button).
 */

const COLLAPSE_LINES = 160;

const DEFAULT_WIDTH = 420;
const MIN_WIDTH = 300;
const MAX_WIDTH = 760;

function DiffFileCard({
	file,
	defaultOpen,
	onPreviewFile,
	t,
}: {
	file: TurnChanges["files"][number];
	defaultOpen: boolean;
	onPreviewFile?: (path: string) => void;
	t: MessageCatalog;
}) {
	const [expandedAll, setExpandedAll] = useState(false);

	const { allLines, copyText } = useMemo(() => {
		const lines: FileDiffLine[] = [];
		const copyRows: string[] = [];
		file.sections.forEach((sec, si) => {
			if (si > 0) {
				lines.push({
					id: `sep-${si}`,
					type: "context",
					content: "···",
				});
				copyRows.push("@@ ... @@");
			}
			sec.forEach((l, li) => {
				const type = l.kind === "add" ? "added" : l.kind === "del" ? "removed" : "context";
				lines.push({
					id: `${si}-${li}`,
					type,
					oldLine: l.oldNo ?? undefined,
					newLine: l.newNo ?? undefined,
					content: l.text,
				});
				const sign = l.kind === "add" ? "+" : l.kind === "del" ? "-" : " ";
				copyRows.push(`${sign}${l.text}`);
			});
		});
		return { allLines: lines, copyText: copyRows.join("\n") };
	}, [file.sections]);

	const capped = allLines.length > COLLAPSE_LINES;
	const visibleLines = capped && !expandedAll ? allLines.slice(0, COLLAPSE_LINES) : allLines;
	const language = useMemo(() => languageFromPath(file.path), [file.path]);

	return (
		<div className="relative rounded-xl border border-border bg-card/75 px-2.5 py-1 transition-colors hover:border-border-strong/70">
			<FileDiff
				file={
					<span className="inline-flex min-w-0 items-center gap-1.5" title={file.path}>
						<span className="truncate">{`\u200e${file.path}`}</span>
					</span>
				}
				lines={visibleLines}
				status="complete"
				defaultOpen={defaultOpen}
				collapseOnComplete={false}
				language={language}
				maxHeight={380}
				copyText={copyText}
				labels={{
					copy: t.chat.copyText,
					copied: t.chat.copied,
				}}
			/>
			{onPreviewFile ? (
				<div className="mt-1 flex justify-end border-t border-border/45 pt-1">
					<button
						type="button"
						onClick={() => onPreviewFile(file.path)}
						className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
					>
						<Eye className="size-3" aria-hidden="true" />
						<span>{t.diff.viewFile}</span>
					</button>
				</div>
			) : null}
			{capped && !expandedAll ? (
				<button
					type="button"
					className="mt-1.5 block w-full rounded-lg border border-dashed border-border py-1.5 text-center text-[11px] text-muted-foreground transition-colors hover:border-border-strong hover:bg-foreground/[0.04] hover:text-foreground"
					onClick={() => setExpandedAll(true)}
				>
					{t.diff.expandMore.replace("{lines}", String(allLines.length - COLLAPSE_LINES))}
				</button>
			) : null}
		</div>
	);
}

export type DiffScope = "all" | "latest";
export type RightPanelTab = "diff" | "files";

function toWorkspaceRelative(filePath: string, workspace: string | null): string {
	const norm = filePath.replace(/\\/g, "/");
	if (!workspace) return norm.replace(/^\.\//, "");
	const wsNorm = workspace.replace(/\\/g, "/").replace(/\/+$/, "");
	if (norm.toLowerCase().startsWith(`${wsNorm.toLowerCase()}/`)) {
		return norm.slice(wsNorm.length + 1);
	}
	return norm.replace(/^\.\//, "");
}

export function DiffSidebar({
	open,
	tab = "diff",
	onTabChange,
	workspace = null,
	selectedFile = null,
	onSelectFile,
	turns,
	scope,
	onScopeChange,
	onClose,
	branch,
	t,
}: {
	open: boolean;
	tab?: RightPanelTab;
	onTabChange?: (tab: RightPanelTab) => void;
	workspace?: string | null;
	selectedFile?: string | null;
	onSelectFile?: (path: string | null) => void;
	/** All turns' changes, newest last. */
	turns: TurnChanges[];
	scope: DiffScope;
	onScopeChange: (s: DiffScope) => void;
	onClose: () => void;
	/** Current git branch (may be null outside a repo). */
	branch: string | null;
	t: MessageCatalog;
}) {
	// "最近一轮" = the last turn that actually has changes.
	const latestIndex = turns.length > 0 ? turns.length - 1 : -1;
	const visible = scope === "latest" ? (latestIndex >= 0 ? [turns[latestIndex]] : []) : turns;
	const totalFiles = new Set(turns.flatMap((c) => c.files.map((f) => f.path))).size;
	const totalAdded = turns.reduce((n, c) => n + c.totalAdded, 0);
	const totalRemoved = turns.reduce((n, c) => n + c.totalRemoved, 0);
	const hasContent = visible.length > 0;

	const modifiedFiles = useMemo(() => {
		const map = new Map<string, ModifiedFileBadge>();
		for (const turn of turns) {
			for (const f of turn.files) {
				const rel = toWorkspaceRelative(f.path, workspace);
				const prev = map.get(rel);
				if (prev) {
					prev.added += f.added;
					prev.removed += f.removed;
				} else {
					map.set(rel, { added: f.added, removed: f.removed });
				}
			}
		}
		return map;
	}, [turns, workspace]);

	const handlePreviewFromDiff = useCallback(
		(filePath: string) => {
			onSelectFile?.(filePath);
			onTabChange?.("files");
		},
		[onSelectFile, onTabChange],
	);
	// Re-run the slide-in content animation whenever the sidebar opens.
	const [openCount, setOpenCount] = useState(0);
	useEffect(() => {
		if (open) setOpenCount((n) => n + 1);
	}, [open]);

	// Resizable width (drag the left edge), persisted across restarts.
	const [width, setWidth] = usePersistedState<number>(STORAGE_KEYS.diffWidth, DEFAULT_WIDTH, {
		serialize: String,
		deserialize: (raw) => {
			const w = Number(raw);
			return w >= MIN_WIDTH && w <= MAX_WIDTH ? w : DEFAULT_WIDTH;
		},
	});
	const [resizing, setResizing] = useState(false);
	const [dragWidth, setDragWidth] = useState<number | null>(null);
	const effectiveWidth = dragWidth ?? width;
	const resizeRef = useRef<{ startX: number; startW: number } | null>(null);
	const startResize = useCallback(
		(e: ReactPointerEvent) => {
			e.preventDefault();
			resizeRef.current = { startX: e.clientX, startW: width };
			setResizing(true);
			const maxW = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, window.innerWidth - 320));
			let raf = 0;
			let pendingW = width;
			const onMove = (ev: PointerEvent) => {
				if (!resizeRef.current) return;
				pendingW = Math.min(
					maxW,
					Math.max(MIN_WIDTH, resizeRef.current.startW + resizeRef.current.startX - ev.clientX),
				);
				if (raf) return;
				raf = requestAnimationFrame(() => {
					raf = 0;
					setDragWidth(pendingW);
				});
			};
			const onUp = () => {
				if (raf) cancelAnimationFrame(raf);
				resizeRef.current = null;
				setResizing(false);
				setDragWidth(null);
				setWidth(pendingW);
				window.removeEventListener("pointermove", onMove);
				window.removeEventListener("pointerup", onUp);
			};
			window.addEventListener("pointermove", onMove);
			window.addEventListener("pointerup", onUp);
		},
		[width, setWidth],
	);

	return (
		<aside
			className={`diff-sidebar${open ? " open" : ""}${resizing ? " resizing" : ""}`}
			aria-hidden={!open}
			style={{ width: open ? effectiveWidth : 0 }}
		>
			{open && (
				<div
					className="diff-resizer"
					onPointerDown={startResize}
					role="separator"
					aria-orientation="vertical"
				/>
			)}
			<div className="diff-sidebar-in" key={openCount} style={{ width: effectiveWidth }}>
				{!open ? null : (
				<>
				<div className="flex h-[var(--titlebar-h)] shrink-0 items-center justify-between gap-2 border-b border-border px-3">
					<Tabs
						value={tab}
						onValueChange={(v) => onTabChange?.(v as RightPanelTab)}
						variant="segment"
					>
						<TabsList className="border border-border bg-secondary/60 p-0.5">
							<TabsTrigger value="diff" className="gap-1.5 px-2.5 py-1 text-[11.5px]">
								<GitCompareArrows className="size-3" aria-hidden="true" />
								<span>{t.diff.title}</span>
								{totalFiles > 0 ? (
									<span className="font-mono text-[10px] tabular-nums opacity-70">
										{totalFiles}
									</span>
								) : null}
							</TabsTrigger>
							<TabsTrigger value="files" className="gap-1.5 px-2.5 py-1 text-[11.5px]">
								<FolderTree className="size-3" aria-hidden="true" />
								<span>{t.files.title}</span>
							</TabsTrigger>
						</TabsList>
					</Tabs>
					<div className="flex items-center gap-1.5">
						{tab === "diff" && hasContent ? (
							<Tabs
								value={scope}
								onValueChange={(v) => onScopeChange(v as DiffScope)}
								variant="segment"
							>
								<TabsList className="border border-border bg-secondary/60 p-0.5">
									<TabsTrigger value="all" className="px-2 py-0.5 text-[11px]">
										{t.diff.scopeAll}
									</TabsTrigger>
									<TabsTrigger value="latest" className="px-2 py-0.5 text-[11px]">
										{t.diff.scopeLatest}
									</TabsTrigger>
								</TabsList>
							</Tabs>
						) : null}
						<Tooltip content={t.app.close} side="bottom">
							<Button
								variant="ghost"
								size="icon"
								className="size-6 rounded-md"
								onClick={onClose}
								aria-label={t.app.close}
							>
								<XIcon size={13} />
							</Button>
						</Tooltip>
					</div>
				</div>
				{tab === "diff" && (branch || hasContent) ? (
					<div className="mx-3 mt-2.5 flex shrink-0 items-center justify-between gap-2 rounded-lg border border-border bg-card/65 px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground">
						<span className="inline-flex min-w-0 items-center gap-1.5">
							{branch ? (
								<>
									<BranchIcon size={12} />
									<span className="truncate">{branch}</span>
								</>
							) : null}
						</span>
						{hasContent ? (
							<span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums text-muted-foreground">
								<span>
									{t.diff.filesSummary.replace("{count}", String(totalFiles))}
								</span>{" "}
								<span className="turn-diff-added">+{totalAdded}</span>{" "}
								<span className="turn-diff-removed">−{totalRemoved}</span>
							</span>
						) : null}
					</div>
				) : null}
				{tab === "files" ? (
					<WorkspaceFilesPane
						workspace={workspace}
						selectedPath={selectedFile}
						onSelectPath={(p) => onSelectFile?.(p)}
						modifiedFiles={modifiedFiles}
						t={t}
					/>
				) : (
					<div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-3 py-3">
						{!hasContent ? (
							<div className="py-10 text-center text-xs text-muted-foreground">{t.diff.empty}</div>
						) : (
							visible.map((tc, gi) => (
								<div className="flex flex-col gap-2" key={tc.turnIndex}>
									<div className="flex items-center justify-between gap-2 px-0.5 text-[11px] text-muted-foreground">
										<span className="font-medium text-foreground/80">
											{t.diff.turnLabel.replace("{n}", String(tc.turnIndex + 1))}
										</span>
										<span className="font-mono tabular-nums">
											<span className="turn-diff-added">+{tc.totalAdded}</span>{" "}
											<span className="turn-diff-removed">−{tc.totalRemoved}</span>
										</span>
									</div>
									<div className="flex flex-col gap-2">
										{tc.files.map((f, fi) => (
											<DiffFileCard
												key={`${tc.turnIndex}:${f.path}`}
												file={f}
												defaultOpen={gi === 0 && fi === 0}
												onPreviewFile={workspace ? handlePreviewFromDiff : undefined}
												t={t}
											/>
										))}
									</div>
								</div>
							))
						)}
					</div>
				)}
				</>
				)}
			</div>
		</aside>
	);
}
