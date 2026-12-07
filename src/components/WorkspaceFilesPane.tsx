import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
	ArrowLeft,
	Check,
	Copy,
	ExternalLink,
	File,
	FileCode2,
	FileImage,
	FileJson,
	FileText,
	FolderOpen,
	RefreshCw,
	Search,
	X,
	ZoomIn,
	ZoomOut,
} from "lucide-react";
import { formatBytes } from "../format";
import type { MessageCatalog } from "../i18n";
import {
	openWorkspaceFile,
	projectFiles,
	readWorkspaceFile,
	revealWorkspaceFile,
	type WorkspaceFilePreview,
} from "../pi";
import { languageFromPath } from "./agents/agent-code";
import { CodeBlock } from "./agents/code-block";
import { Markdown } from "./Markdown";
import { Button } from "./motion/button";
import { FileTree, FileTreeFile, FileTreeFolder } from "./motion/file-tree";
import { Loader } from "./motion/loader";
import { Tabs, TabsList, TabsTrigger } from "./motion/tabs";
import { Tooltip } from "./motion/tooltip";
import { cn } from "@/lib/utils";

interface FileTreeNode {
	name: string;
	path: string;
	isDir: boolean;
	children?: FileTreeNode[];
}

function buildFileTree(entries: string[]): { tree: FileTreeNode[]; dirSet: Set<string> } {
	const root: FileTreeNode = { name: "", path: "", isDir: true, children: [] };
	const dirMap = new Map<string, FileTreeNode>([["", root]]);
	const dirSet = new Set<string>();

	const ensureDir = (dirPath: string): FileTreeNode => {
		const hit = dirMap.get(dirPath);
		if (hit) return hit;
		const slash = dirPath.lastIndexOf("/");
		const parentPath = slash >= 0 ? dirPath.slice(0, slash) : "";
		const name = slash >= 0 ? dirPath.slice(slash + 1) : dirPath;
		const parent = ensureDir(parentPath);
		const node: FileTreeNode = { name, path: dirPath, isDir: true, children: [] };
		parent.children!.push(node);
		dirMap.set(dirPath, node);
		dirSet.add(dirPath);
		return node;
	};

	for (const raw of entries) {
		const normalized = raw.replace(/\\/g, "/");
		if (normalized.endsWith("/")) {
			const clean = normalized.slice(0, -1);
			if (clean) ensureDir(clean);
			continue;
		}
		const slash = normalized.lastIndexOf("/");
		const parentPath = slash >= 0 ? normalized.slice(0, slash) : "";
		const name = slash >= 0 ? normalized.slice(slash + 1) : normalized;
		if (!name) continue;
		const parent = ensureDir(parentPath);
		parent.children!.push({ name, path: normalized, isDir: false });
	}

	const sortNodes = (nodes: FileTreeNode[]) => {
		nodes.sort((a, b) => {
			if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
			return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
		});
		for (const n of nodes) {
			if (n.children) sortNodes(n.children);
		}
	};
	sortNodes(root.children!);
	return { tree: root.children!, dirSet };
}

const FILE_TREE_CLASS_NAMES = {
	item: "h-7 gap-1.5 rounded-lg pr-2 text-[12.5px] text-foreground/80",
	icon: "size-3.5 text-muted-foreground/75",
	label: "text-[12.5px]",
	pill: "rounded-lg bg-foreground/[0.055]",
	pillContainer: "inset-y-auto top-0 h-7",
} as const;

function renderFileTreeElements(
	nodes: FileTreeNode[],
	modifiedFiles: Map<string, ModifiedFileBadge>,
): ReactNode {
	return nodes.map((node) => {
		if (node.isDir) {
			return (
				<FileTreeFolder
					key={node.path}
					value={node.path}
					name={node.name}
					title={node.path}
					className="font-medium text-foreground/90"
				>
					{node.children ? renderFileTreeElements(node.children, modifiedFiles) : null}
				</FileTreeFolder>
			);
		}
		const diffBadge = modifiedFiles.get(node.path);
		return (
			<FileTreeFile
				key={node.path}
				value={node.path}
				name={node.name}
				title={node.path}
				icon={<FileIconFor path={node.path} className="size-full text-current" />}
				meta={
					diffBadge ? (
						<span className="font-mono text-[10.5px] tabular-nums">
							<span className="turn-diff-added">+{diffBadge.added}</span>{" "}
							<span className="turn-diff-removed">−{diffBadge.removed}</span>
						</span>
					) : undefined
				}
			/>
		);
	});
}

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif"]);
const MARKDOWN_EXTS = new Set(["md", "mdx", "markdown"]);
const JSON_EXTS = new Set(["json", "jsonc", "jsonl"]);
const CODE_EXTS = new Set([
	"ts",
	"tsx",
	"js",
	"jsx",
	"mjs",
	"cjs",
	"rs",
	"py",
	"go",
	"php",
	"java",
	"kt",
	"swift",
	"c",
	"h",
	"cpp",
	"hpp",
	"cs",
	"rb",
	"vue",
	"svelte",
	"css",
	"scss",
	"less",
	"html",
	"xml",
	"sql",
	"sh",
	"bash",
	"zsh",
	"ps1",
	"yaml",
	"yml",
	"toml",
]);

function extOf(path: string): string {
	const base = path.split("/").pop() ?? path;
	const dot = base.lastIndexOf(".");
	return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

function isMarkdownPath(path: string): boolean {
	return MARKDOWN_EXTS.has(extOf(path));
}

function FileIconFor({ path, className }: { path: string; className?: string }) {
	const ext = extOf(path);
	const cls = cn("size-3.5 shrink-0 text-muted-foreground/75", className);
	if (IMAGE_EXTS.has(ext)) return <FileImage className={cls} aria-hidden="true" />;
	if (JSON_EXTS.has(ext)) return <FileJson className={cls} aria-hidden="true" />;
	if (MARKDOWN_EXTS.has(ext)) return <FileText className={cls} aria-hidden="true" />;
	if (CODE_EXTS.has(ext)) return <FileCode2 className={cls} aria-hidden="true" />;
	return <File className={cls} aria-hidden="true" />;
}

function normalizePathKey(p: string): string {
	return p.replace(/\\/g, "/").replace(/^\.\//, "");
}

export interface ModifiedFileBadge {
	added: number;
	removed: number;
}

export const WorkspaceFilesPane = memo(function WorkspaceFilesPane({
	workspace,
	selectedPath,
	onSelectPath,
	modifiedFiles,
	t,
}: {
	workspace: string | null;
	selectedPath: string | null;
	onSelectPath: (path: string | null) => void;
	modifiedFiles: Map<string, ModifiedFileBadge>;
	t: MessageCatalog;
}) {
	const [entries, setEntries] = useState<string[]>([]);
	const [loadingList, setLoadingList] = useState(false);
	const [listError, setListError] = useState<string | null>(null);
	const [query, setQuery] = useState("");
	const [expandedDirs, setExpandedDirs] = useState<string[]>([]);
	const [lastViewedPath, setLastViewedPath] = useState<string | null>(null);
	const [preview, setPreview] = useState<WorkspaceFilePreview | null>(null);
	const [loadingFile, setLoadingFile] = useState(false);
	const [fileError, setFileError] = useState<string | null>(null);
	const [mdMode, setMdMode] = useState<"rendered" | "source">("rendered");
	const [imgZoom, setImgZoom] = useState<number | "fit">("fit");
	const [pathCopied, setPathCopied] = useState(false);
	const copyTimerRef = useRef<number | null>(null);

	const loadSeqRef = useRef(0);
	const loadFiles = useCallback(async (dir: string) => {
		const seq = ++loadSeqRef.current;
		setLoadingList(true);
		setListError(null);
		try {
			const list = await projectFiles(dir);
			if (seq !== loadSeqRef.current) return;
			setEntries(list);
			// Auto-expand top-level folders when the repo root is small.
			const topDirs = list.filter((p) => p.endsWith("/") && p.indexOf("/") === p.length - 1);
			if (topDirs.length <= 3) {
				setExpandedDirs(topDirs.map((d) => d.slice(0, -1)));
			}
		} catch (e) {
			if (seq !== loadSeqRef.current) return;
			setEntries([]);
			setListError(String(e));
		} finally {
			if (seq === loadSeqRef.current) {
				setLoadingList(false);
			}
		}
	}, []);

	useEffect(() => {
		setQuery("");
		setExpandedDirs([]);
		setLastViewedPath(null);
		if (!workspace) {
			setEntries([]);
			setListError(null);
			return;
		}
		void loadFiles(workspace);
	}, [workspace, loadFiles]);

	useEffect(() => {
		if (!selectedPath) return;
		const normalized = normalizePathKey(selectedPath);
		setLastViewedPath(normalized);
		const parts = normalized.split("/");
		if (parts.length <= 1) return;
		const ancestors: string[] = [];
		for (let i = 1; i < parts.length; i++) {
			ancestors.push(parts.slice(0, i).join("/"));
		}
		setExpandedDirs((prev) => {
			const existing = new Set(prev);
			let changed = false;
			for (const dir of ancestors) {
				if (!existing.has(dir)) {
					existing.add(dir);
					changed = true;
				}
			}
			return changed ? Array.from(existing) : prev;
		});
	}, [selectedPath]);

	useEffect(() => {
		if (!workspace || !selectedPath) {
			setPreview(null);
			setFileError(null);
			setLoadingFile(false);
			return;
		}
		let cancelled = false;
		setLoadingFile(true);
		setFileError(null);
		setMdMode("rendered");
		setImgZoom("fit");
		void readWorkspaceFile(workspace, selectedPath)
			.then((res) => {
				if (cancelled) return;
				setPreview(res);
			})
			.catch((e) => {
				if (cancelled) return;
				setPreview(null);
				setFileError(String(e));
			})
			.finally(() => {
				if (!cancelled) setLoadingFile(false);
			});
		return () => {
			cancelled = true;
		};
	}, [workspace, selectedPath]);

	useEffect(
		() => () => {
			if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
		},
		[],
	);

	const { tree, dirSet } = useMemo(() => buildFileTree(entries), [entries]);
	const treeChildren = useMemo(
		() => renderFileTreeElements(tree, modifiedFiles),
		[tree, modifiedFiles],
	);
	const allFiles = useMemo(() => entries.filter((p) => !p.endsWith("/")), [entries]);
	const normalizedQuery = query.trim().toLowerCase();
	const searchMatches = useMemo(() => {
		if (!normalizedQuery) return [];
		const matched: string[] = [];
		for (const f of allFiles) {
			if (f.toLowerCase().includes(normalizedQuery)) {
				matched.push(f);
				if (matched.length >= 120) break;
			}
		}
		return matched;
	}, [allFiles, normalizedQuery]);

	const handleTreeSelect = useCallback(
		(val: string) => {
			if (dirSet.has(val)) return;
			setLastViewedPath(val);
			onSelectPath(val);
		},
		[dirSet, onSelectPath],
	);

	const handleCopyPath = useCallback(async (pathToCopy: string) => {
		try {
			await navigator.clipboard?.writeText(pathToCopy);
			setPathCopied(true);
			if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
			copyTimerRef.current = window.setTimeout(() => setPathCopied(false), 1500);
		} catch {
			/* ignore */
		}
	}, []);

	if (!workspace) {
		return <div className="py-10 text-center text-xs text-muted-foreground">{t.files.noWorkspace}</div>;
	}

	// ---- File Preview View ----
	if (selectedPath) {
		const displayPath = preview?.path ?? normalizePathKey(selectedPath);
		const fileName = displayPath.split("/").pop() ?? displayPath;
		const parentDir = displayPath.includes("/")
			? displayPath.slice(0, displayPath.lastIndexOf("/"))
			: "";
		const isMd = preview?.kind === "text" && isMarkdownPath(displayPath);
		const language = languageFromPath(displayPath);

		return (
			<div className="flex min-h-0 flex-1 flex-col">
				{/* Sticky preview bar */}
				<div className="flex shrink-0 items-center gap-1.5 border-b border-border/80 px-2.5 py-2">
					<Tooltip content={t.files.backToTree} side="bottom">
						<Button
							variant="ghost"
							size="icon"
							className="size-6 shrink-0 rounded-md"
							onClick={() => onSelectPath(null)}
							aria-label={t.files.backToTree}
						>
							<ArrowLeft className="size-3.5" />
						</Button>
					</Tooltip>
					<div className="min-w-0 flex-1" title={displayPath}>
						<div className="flex items-center gap-1.5">
							<FileIconFor path={displayPath} />
							<span className="truncate text-[12.5px] font-medium text-foreground">
								{fileName}
							</span>
						</div>
						<div className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground/75">
							{parentDir ? <span className="truncate font-mono">{parentDir}</span> : null}
							{preview ? (
								<span className="shrink-0 font-mono tabular-nums">
									{parentDir ? "· " : ""}
									{preview.totalLines != null
										? `${t.files.linesCount.replace("{count}", String(preview.totalLines))} · `
										: ""}
									{formatBytes(preview.size)}
								</span>
							) : null}
						</div>
					</div>
					<div className="flex shrink-0 items-center gap-0.5">
						{isMd ? (
							<Tabs
								value={mdMode}
								onValueChange={(v) => setMdMode(v as "rendered" | "source")}
								variant="segment"
							>
								<TabsList className="mr-1 border border-border bg-secondary/60 p-0.5">
									<TabsTrigger value="rendered" className="px-2 py-0.5 text-[10.5px]">
										{t.files.previewRendered}
									</TabsTrigger>
									<TabsTrigger value="source" className="px-2 py-0.5 text-[10.5px]">
										{t.files.previewSource}
									</TabsTrigger>
								</TabsList>
							</Tabs>
						) : null}
						<Tooltip content={pathCopied ? t.files.copied : t.files.copyPath} side="bottom">
							<Button
								variant="ghost"
								size="icon"
								className="size-6 rounded-md"
								onClick={() => void handleCopyPath(displayPath)}
								aria-label={t.files.copyPath}
							>
								{pathCopied ? (
									<Check className="size-3.5 text-success" />
								) : (
									<Copy className="size-3.5" />
								)}
							</Button>
						</Tooltip>
						<Tooltip content={t.files.revealInFolder} side="bottom">
							<Button
								variant="ghost"
								size="icon"
								className="size-6 rounded-md"
								onClick={() => void revealWorkspaceFile(workspace, displayPath)}
								aria-label={t.files.revealInFolder}
							>
								<FolderOpen className="size-3.5" />
							</Button>
						</Tooltip>
						<Tooltip content={t.files.openExternal} side="bottom">
							<Button
								variant="ghost"
								size="icon"
								className="size-6 rounded-md"
								onClick={() => void openWorkspaceFile(workspace, displayPath)}
								aria-label={t.files.openExternal}
							>
								<ExternalLink className="size-3.5" />
							</Button>
						</Tooltip>
					</div>
				</div>

				{/* Preview body */}
				<div className="min-h-0 flex-1 overflow-y-auto p-3">
					{loadingFile ? (
						<div className="flex flex-col items-center justify-center gap-2 py-14 text-xs text-muted-foreground">
							<Loader variant="spinner" size={16} label={t.files.loading} />
							<span>{t.files.loading}</span>
						</div>
					) : fileError ? (
						<div className="rounded-xl border border-destructive/30 bg-destructive/8 p-3 text-xs text-destructive">
							{fileError}
						</div>
					) : !preview ? null : preview.kind === "image" && preview.content && preview.mime ? (
						<div className="flex flex-col gap-2.5">
							<div className="flex items-center justify-end gap-1">
								<Button
									variant="ghost"
									size="icon"
									className="size-6 rounded-md"
									onClick={() =>
										setImgZoom((z) => (z === "fit" ? 75 : Math.max(25, z - 25)))
									}
									aria-label={t.files.zoomOut}
								>
									<ZoomOut className="size-3.5" />
								</Button>
								<button
									type="button"
									onClick={() => setImgZoom("fit")}
									className="rounded-md px-2 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
								>
									{imgZoom === "fit" ? t.files.zoomReset : `${imgZoom}%`}
								</button>
								<Button
									variant="ghost"
									size="icon"
									className="size-6 rounded-md"
									onClick={() =>
										setImgZoom((z) => (z === "fit" ? 125 : Math.min(400, z + 25)))
									}
									aria-label={t.files.zoomIn}
								>
									<ZoomIn className="size-3.5" />
								</Button>
							</div>
							<div className="flex min-h-[220px] items-center justify-center overflow-auto rounded-xl border border-border/75 bg-foreground/[0.03] p-4">
								<img
									src={`data:${preview.mime};base64,${preview.content}`}
									alt={fileName}
									style={
										imgZoom === "fit"
											? undefined
											: { width: `${imgZoom}%`, maxWidth: "none" }
									}
									className={cn(
										"rounded-md object-contain shadow-sm",
										imgZoom === "fit" && "max-h-[65vh] max-w-full",
									)}
								/>
							</div>
						</div>
					) : preview.kind === "binary" || preview.content == null ? (
						<div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-border/75 bg-card/50 px-5 py-10 text-center">
							<div className="grid size-10 place-items-center rounded-xl bg-foreground/[0.05] text-muted-foreground">
								<File className="size-5" />
							</div>
							<div>
								<div className="text-[13px] font-medium text-foreground">{t.files.binaryTitle}</div>
								<div className="mt-1 text-xs text-muted-foreground">{t.files.binaryHint}</div>
								<div className="mt-1.5 font-mono text-[11px] text-muted-foreground/75">
									{fileName} · {formatBytes(preview.size)}
								</div>
							</div>
							<div className="mt-1 flex items-center gap-2">
								<Button
									variant="outline"
									size="sm"
									className="h-7 gap-1.5 rounded-lg px-2.5 text-xs"
									onClick={() => void openWorkspaceFile(workspace, displayPath)}
								>
									<ExternalLink className="size-3.5" />
									<span>{t.files.openExternal}</span>
								</Button>
								<Button
									variant="ghost"
									size="sm"
									className="h-7 gap-1.5 rounded-lg px-2.5 text-xs"
									onClick={() => void revealWorkspaceFile(workspace, displayPath)}
								>
									<FolderOpen className="size-3.5" />
									<span>{t.files.revealInFolder}</span>
								</Button>
							</div>
						</div>
					) : (
						<div className="flex flex-col gap-2.5">
							{preview.truncated ? (
								<div className="flex items-center justify-between gap-2 rounded-lg border border-warning/35 bg-warning/10 px-2.5 py-1.5 text-[11.5px] text-warning">
									<span>{t.files.truncatedHint}</span>
									<button
										type="button"
										onClick={() => void openWorkspaceFile(workspace, displayPath)}
										className="shrink-0 font-medium underline underline-offset-2"
									>
										{t.files.openExternal}
									</button>
								</div>
							) : null}
							{isMd && mdMode === "rendered" ? (
								<div className="rounded-xl border border-border/70 bg-card/45 px-4 py-3 text-[13.5px]">
									<Markdown text={preview.content} streaming={false} />
								</div>
							) : (
								<CodeBlock
									code={preview.content}
									language={language}
									filename={fileName}
									status="complete"
									showReadyBadge={false}
									maxHeight={99999}
									labels={{
										copy: t.chat.copyText,
										copied: t.chat.copied,
									}}
								/>
							)}
						</div>
					)}
				</div>
			</div>
		);
	}

	// ---- Directory Tree & Search View ----
	return (
		<div className="flex min-h-0 flex-1 flex-col">
			{/* Search & refresh bar */}
			<div className="flex shrink-0 items-center gap-1.5 border-b border-border/75 px-2.5 py-2">
				<Search className="size-3.5 shrink-0 text-muted-foreground/70" aria-hidden="true" />
				<input
					value={query}
					onChange={(e) => setQuery(e.target.value)}
					placeholder={t.files.searchPlaceholder}
					className="min-w-0 flex-1 bg-transparent text-[12.5px] text-foreground placeholder:text-muted-foreground/65 outline-none"
				/>
				{query ? (
					<button
						type="button"
						onClick={() => setQuery("")}
						aria-label={t.app.close}
						className="grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
					>
						<X className="size-3" />
					</button>
				) : (
					<span className="shrink-0 font-mono text-[10.5px] tabular-nums text-muted-foreground/60">
						{allFiles.length}
					</span>
				)}
				<Tooltip content={t.files.refresh} side="bottom">
					<Button
						variant="ghost"
						size="icon"
						className="size-6 shrink-0 rounded-md"
						disabled={loadingList}
						onClick={() => void loadFiles(workspace)}
						aria-label={t.files.refresh}
					>
						<RefreshCw className={cn("size-3", loadingList && "animate-spin")} />
					</Button>
				</Tooltip>
			</div>

			{/* Tree or search results */}
			<div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5">
				{loadingList && entries.length === 0 ? (
					<div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
						<Loader variant="spinner" size={14} label={t.files.loading} />
						<span>{t.files.loading}</span>
					</div>
				) : listError ? (
					<div className="m-2 rounded-lg border border-destructive/30 bg-destructive/8 p-2.5 text-xs text-destructive">
						{listError}
					</div>
				) : normalizedQuery ? (
					searchMatches.length === 0 ? (
						<div className="py-10 text-center text-xs text-muted-foreground">{t.files.empty}</div>
					) : (
						<div className="space-y-0.5">
							{searchMatches.map((filePath) => {
								const name = filePath.split("/").pop() ?? filePath;
								const dir = filePath.includes("/")
									? filePath.slice(0, filePath.lastIndexOf("/"))
									: "";
								const diffBadge = modifiedFiles.get(filePath);
								return (
									<button
										key={filePath}
										type="button"
										onClick={() => onSelectPath(filePath)}
										title={filePath}
										className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-foreground/[0.05]"
									>
										<FileIconFor path={filePath} />
										<div className="min-w-0 flex-1">
											<div className="truncate text-[12.5px] font-medium text-foreground/90">
												{name}
											</div>
											{dir ? (
												<div className="truncate font-mono text-[10.5px] text-muted-foreground/70">
													{dir}
												</div>
											) : null}
										</div>
										{diffBadge ? (
											<span className="shrink-0 font-mono text-[10.5px] tabular-nums">
												<span className="turn-diff-added">+{diffBadge.added}</span>{" "}
												<span className="turn-diff-removed">−{diffBadge.removed}</span>
											</span>
										) : null}
									</button>
								);
							})}
						</div>
					)
				) : tree.length === 0 ? (
					<div className="py-10 text-center text-xs text-muted-foreground">{t.files.empty}</div>
				) : (
					<FileTree
						value={lastViewedPath}
						onValueChange={handleTreeSelect}
						expandedIds={expandedDirs}
						onExpandedChange={setExpandedDirs}
						ariaLabel={t.files.title}
						indent={14}
						className="space-y-0.5"
						classNames={FILE_TREE_CLASS_NAMES}
					>
						{treeChildren}
					</FileTree>
				)}
			</div>
		</div>
	);
});
