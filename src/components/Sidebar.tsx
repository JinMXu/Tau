import { memo, useCallback, useMemo } from "react";
import { ArrowDown, ArrowUp, MessageSquare, Pencil } from "lucide-react";
import type { PiSessionInfo } from "../pi";
import type { MessageCatalog } from "../i18n";
import {
	AnimatedSidebarContent,
	AnimatedSidebarFooter,
	AnimatedSidebarGroup,
	AnimatedSidebarGroupContent,
	AnimatedSidebarGroupLabel,
	AnimatedSidebarMenu,
	AnimatedSidebarMenuButton,
	AnimatedSidebarMenuItem,
	AnimatedSidebarTrigger,
} from "./motion/animated-sidebar";
import { Loader } from "./motion/loader";
import { Tooltip } from "./motion/tooltip";
import {
	AISidebar,
	ResourceMenuAction,
	type AISidebarMessages,
	type SidebarResource,
	type SidebarResourceDropPosition,
	type SidebarResourceMenuControls,
	type SidebarResourceMove,
} from "./agents/ai-sidebar";
import {
	ArchiveIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	FolderIcon,
	FolderOpenIcon,
	PanelLeftCloseIcon,
	PinIcon,
	PlusIcon,
	SearchIcon,
	SettingsIcon,
	TrashIcon,
} from "../icons";
import { MOD_KEY, MOD_KEY_SEP, isMac, sameSessionPath } from "../platform";
import { projectNameFromPath } from "../format";
import { cn } from "@/lib/utils";

const DEFAULT_PROJECT_KEY = "__default__";
const PROJECT_PREFIX = "project:";
const SESSION_PREFIX = "session:";

function projectResourceId(key: string) {
	return `${PROJECT_PREFIX}${key}`;
}

function sessionResourceId(path: string) {
	return `${SESSION_PREFIX}${path}`;
}

function timeAgo(ms: number, lang: "zh" | "en"): string {
	const diff = Date.now() - ms;
	const min = 60_000;
	const hour = 60 * min;
	const day = 24 * hour;
	if (diff < min) return lang === "zh" ? "刚刚" : "now";
	if (diff < hour)
		return lang === "zh" ? `${Math.floor(diff / min)}分钟` : `${Math.floor(diff / min)}m`;
	if (diff < day)
		return lang === "zh" ? `${Math.floor(diff / hour)}小时` : `${Math.floor(diff / hour)}h`;
	if (diff < 365 * day)
		return lang === "zh" ? `${Math.floor(diff / day)}天` : `${Math.floor(diff / day)}d`;
	return new Date(ms).toLocaleDateString(lang === "zh" ? "zh-CN" : "en-US", {
		month: "short",
		day: "numeric",
	});
}

function aiSidebarLabels(lang: "zh" | "en", t: MessageCatalog): Partial<AISidebarMessages> {
	if (lang === "zh") {
		return {
			label: t.sidebar.projects,
			rename: t.chat.rename,
			renameItem: "重命名 {item}",
			actions: "{item} 的操作",
			moveUp: "上移",
			moveDown: "下移",
			moveInto: "移入 {target}",
			moveOut: "移出",
			moveToTop: "移到顶层",
			movePending: "请等待当前移动完成。",
			movedBefore: "已将 {item} 移至 {target} 之前。",
			movedInside: "已将 {item} 移入 {target}。",
			movedAfter: "已将 {item} 移至 {target} 之后。",
			movedToTop: "已将 {item} 移至顶层。",
			moveFailed: "移动失败，已恢复 {item}。",
			renameFailed: "重命名失败，已恢复 {item}。",
			unnamedItem: "项目",
		};
	}
	return {
		label: t.sidebar.projects,
		rename: t.chat.rename,
	};
}

/**
 * The sidebar's inner content. Must be rendered inside <AnimatedSidebar>
 * (which itself sits inside <AnimatedSidebarProvider> in App.tsx) — the beUI
 * menu parts read the panel state from context to drive the collapse
 * animations.
 */
export const Sidebar = memo(function Sidebar({
	t,
	lang,
	sessions,
	selectedPath,
	expandedProjects,
	onToggleProject,
	onSelectSession,
	onBack,
	onForward,
	canGoBack,
	canGoForward,
	pinnedSessions,
	onTogglePin,
	onArchiveSession,
	onNewTask,
	onNewTaskInProject,
	onOpenWorkspace,
	onOpenSettings,
	onOpenSearch,
	onMoveSession,
	onRenameSession,
	onRevealProject,
	onDeleteProject,
	sessionOrder,
	onReorderSession,
	busy,
	binError,
	workingPaths,
}: {
	t: MessageCatalog;
	lang: "zh" | "en";
	sessions: PiSessionInfo[];
	selectedPath: string | null;
	expandedProjects: Set<string>;
	onToggleProject: (project: string) => void;
	onSelectSession: (s: PiSessionInfo) => void;
	onBack: () => void;
	onForward: () => void;
	canGoBack: boolean;
	canGoForward: boolean;
	pinnedSessions: string[];
	onTogglePin: (path: string) => void;
	onArchiveSession: (path: string) => void;
	onNewTask: () => void;
	onNewTaskInProject: (project: string) => void;
	onOpenWorkspace: () => void;
	onOpenSettings: () => void;
	onOpenSearch: () => void;
	onMoveSession: (path: string, targetDir?: string) => Promise<boolean> | void;
	onRenameSession?: (path: string, name: string) => Promise<void>;
	onRevealProject: (path: string) => void;
	onDeleteProject: (path: string) => void;
	sessionOrder: string[];
	onReorderSession: (order: string[]) => void;
	busy: boolean;
	binError: string | null;
	workingPaths: string[];
}) {
	const pinnedSet = useMemo(() => new Set(pinnedSessions), [pinnedSessions]);

	const orderedList = useCallback(
		(list: PiSessionInfo[]) => {
			const orderMap = new Map(sessionOrder.map((p, i) => [p, i]));
			return [...list].sort((a, b) => {
				// Pinned sessions float to the top of their project group.
				const ap = pinnedSet.has(a.path) ? 0 : 1;
				const bp = pinnedSet.has(b.path) ? 0 : 1;
				if (ap !== bp) return ap - bp;
				const ai = orderMap.get(a.path);
				const bi = orderMap.get(b.path);
				if (ai === undefined && bi === undefined) return 0;
				if (ai === undefined) return 1;
				if (bi === undefined) return -1;
				return ai - bi;
			});
		},
		[sessionOrder, pinnedSet],
	);

	const reorderSession = useCallback(
		(draggedPath: string, targetPath: string, position: "before" | "after") => {
			if (draggedPath === targetPath) return;
			// Keep global custom order; append any paths not yet ordered so
			// newly created sessions land cleanly at the requested slot.
			const base = sessionOrder.length ? sessionOrder : sessions.map((s) => s.path);
			const known = new Set(base);
			const full = [...base];
			for (const s of sessions) {
				if (!known.has(s.path)) {
					known.add(s.path);
					full.push(s.path);
				}
			}
			const next = full.filter((p) => p !== draggedPath);
			const idx = next.indexOf(targetPath);
			if (idx < 0) next.push(draggedPath);
			else next.splice(position === "after" ? idx + 1 : idx, 0, draggedPath);
			onReorderSession(next);
		},
		[sessionOrder, sessions, onReorderSession],
	);

	const { orderedGroups, sessionById, projectById, activeResourceId } = useMemo(() => {
		const groups = new Map<string, PiSessionInfo[]>();
		const bySessionId = new Map<string, PiSessionInfo>();
		const byProjectId = new Map<string, string>();
		let activeId: string | null = null;

		for (const s of sessions) {
			const key = s.project ?? DEFAULT_PROJECT_KEY;
			if (!groups.has(key)) groups.set(key, []);
			groups.get(key)!.push(s);
			const sId = sessionResourceId(s.path);
			bySessionId.set(sId, s);
			if (selectedPath != null && sameSessionPath(selectedPath, s.path)) {
				activeId = sId;
			}
		}

		for (const key of groups.keys()) {
			byProjectId.set(projectResourceId(key), key);
		}

		return {
			orderedGroups: [...groups.entries()],
			sessionById: bySessionId,
			projectById: byProjectId,
			activeResourceId: activeId,
		};
	}, [sessions, selectedPath]);

	const treeItems = useMemo<SidebarResource[]>(
		() =>
			orderedGroups.map(([project, list]) => {
				const key = project === DEFAULT_PROJECT_KEY ? DEFAULT_PROJECT_KEY : project;
				const label =
					project === DEFAULT_PROJECT_KEY
						? t.sidebar.defaultProject
						: projectNameFromPath(project);
				return {
					id: projectResourceId(key),
					label,
					kind: "project",
					draggable: false,
					renamable: false,
					title: project === DEFAULT_PROJECT_KEY ? label : project,
					className: "font-medium text-sidebar-foreground/85",
					children: orderedList(list).map((s) => {
						const pinned = pinnedSet.has(s.path);
						const isActive =
							selectedPath != null && sameSessionPath(selectedPath, s.path);
						return {
							id: sessionResourceId(s.path),
							label: s.title,
							kind: pinned ? "bookmark" : "file",
							disabled: Boolean(s.pending),
							draggable: !s.pending,
							renamable: Boolean(!s.pending && onRenameSession && isActive),
							title: s.pending ? s.title : `${s.title}\n${s.path}`,
							className: cn(
								pinned && "font-medium",
								s.pending && "italic opacity-65",
							),
						};
					}),
				};
			}),
		[orderedGroups, orderedList, pinnedSet, selectedPath, onRenameSession, t.sidebar.defaultProject],
	);

	const expandedResourceIds = useMemo(
		() => new Set([...expandedProjects].map(projectResourceId)),
		[expandedProjects],
	);

	const handleToggleExpand = useCallback(
		(id: string) => {
			if (id.startsWith(PROJECT_PREFIX)) {
				onToggleProject(id.slice(PROJECT_PREFIX.length));
			}
		},
		[onToggleProject],
	);

	const handleSelectResource = useCallback(
		(id: string) => {
			const session = sessionById.get(id);
			if (session && !session.pending) {
				onSelectSession(session);
			}
		},
		[sessionById, onSelectSession],
	);

	const canDropResource = useCallback(
		(
			source: SidebarResource,
			target: SidebarResource | null,
			position: SidebarResourceDropPosition,
		) => {
			// Only real sessions can be dragged; no root-level drop bar.
			const sourceSession = sessionById.get(source.id);
			if (!sourceSession || sourceSession.pending || !target) return false;

			const targetProjectKey = projectById.get(target.id);
			if (targetProjectKey !== undefined) {
				// Allow dropping a session inside another real project folder.
				if (position !== "inside") return false;
				if (targetProjectKey === DEFAULT_PROJECT_KEY) return false;
				return sourceSession.project !== targetProjectKey;
			}

			const targetSession = sessionById.get(target.id);
			if (!targetSession || targetSession.pending || position === "inside") return false;

			const sourceProjectKey = sourceSession.project ?? DEFAULT_PROJECT_KEY;
			const targetSessionProjectKey = targetSession.project ?? DEFAULT_PROJECT_KEY;
			if (sourceProjectKey === targetSessionProjectKey) {
				// Pinned sessions always sort above unpinned sessions, so only
				// advertise reorder targets within the same pinned tier.
				return pinnedSet.has(sourceSession.path) === pinnedSet.has(targetSession.path);
			}
			// Dragging onto a session in another real project moves across projects.
			return targetSession.project != null;
		},
		[sessionById, projectById, pinnedSet],
	);

	const handleMoveResource = useCallback(
		async (move: SidebarResourceMove) => {
			const sourceSession = sessionById.get(move.itemId);
			if (!sourceSession || sourceSession.pending || !move.targetId) return;

			const targetProjectKey = projectById.get(move.targetId);
			if (targetProjectKey !== undefined) {
				if (
					move.position !== "inside" ||
					targetProjectKey === DEFAULT_PROJECT_KEY ||
					sourceSession.project === targetProjectKey
				) {
					return;
				}
				const moved = await onMoveSession(sourceSession.path, targetProjectKey);
				if (moved === false) throw new Error("Session move failed");
				if (!expandedProjects.has(targetProjectKey)) {
					onToggleProject(targetProjectKey);
				}
				return;
			}

			const targetSession = sessionById.get(move.targetId);
			if (!targetSession || targetSession.pending || move.position === "inside") return;

			const sourceProjectKey = sourceSession.project ?? DEFAULT_PROJECT_KEY;
			const targetSessionProjectKey = targetSession.project ?? DEFAULT_PROJECT_KEY;
			if (sourceProjectKey === targetSessionProjectKey) {
				reorderSession(sourceSession.path, targetSession.path, move.position);
				return;
			}
			if (targetSession.project) {
				const moved = await onMoveSession(sourceSession.path, targetSession.project);
				if (moved === false) throw new Error("Session move failed");
			}
		},
		[
			sessionById,
			projectById,
			onMoveSession,
			expandedProjects,
			onToggleProject,
			reorderSession,
		],
	);

	const handleRenameResource = useCallback(
		async (item: SidebarResource, label: string) => {
			const session = sessionById.get(item.id);
			if (!session || !onRenameSession) throw new Error("Rename unavailable");
			await onRenameSession(session.path, label);
		},
		[sessionById, onRenameSession],
	);

	const renderResourceIcon = useCallback(
		(item: SidebarResource, expanded: boolean) => {
			if (item.kind === "project") {
				return expanded ? <FolderOpenIcon size={14} /> : <FolderIcon size={14} />;
			}
			const session = sessionById.get(item.id);
			if (!session) return <MessageSquare className="size-3.5 opacity-60" />;
			const isWorking = workingPaths.some((p) => sameSessionPath(p, session.path));
			if (isWorking) {
				return (
					<Loader
						variant="spinner"
						size={12}
						label={t.sidebar.working}
						className="shrink-0 text-primary"
					/>
				);
			}
			if (pinnedSet.has(session.path)) {
				return <PinIcon size={12} className="text-primary" />;
			}
			return <MessageSquare className="size-3 opacity-55" />;
		},
		[sessionById, workingPaths, pinnedSet, t.sidebar.working],
	);

	const renderResourceMeta = useCallback(
		(item: SidebarResource) => {
			const session = sessionById.get(item.id);
			if (!session) return null;
			return (
				<span className="text-[11px] text-sidebar-muted tabular-nums">
					{timeAgo(session.mtimeMs, lang)}
				</span>
			);
		},
		[sessionById, lang],
	);

	const labels = useMemo(() => aiSidebarLabels(lang, t), [lang, t]);

	const renderResourceMenu = useCallback(
		(item: SidebarResource, controls: SidebarResourceMenuControls) => {
			const run = (fn: () => void) => () => {
				controls.close();
				fn();
			};

			const projectKey = projectById.get(item.id);
			if (projectKey !== undefined) {
				if (projectKey === DEFAULT_PROJECT_KEY) return null;
				return (
					<>
						<ResourceMenuAction
							icon={PlusIcon}
							onSelect={run(() => onNewTaskInProject(projectKey))}
						>
							{t.sidebar.newTaskInProject}
						</ResourceMenuAction>
						<ResourceMenuAction
							icon={FolderOpenIcon}
							onSelect={run(() => onRevealProject(projectKey))}
						>
							{t.sidebar.showProjectInFolder}
						</ResourceMenuAction>
						<div aria-hidden="true" className="my-1 h-px bg-border" />
						<ResourceMenuAction
							icon={TrashIcon}
							destructive
							onSelect={run(() => onDeleteProject(projectKey))}
						>
							{t.sidebar.deleteProject}
						</ResourceMenuAction>
					</>
				);
			}

			const session = sessionById.get(item.id);
			if (!session || session.pending) return null;
			const pinned = pinnedSet.has(session.path);

			return (
				<>
					<ResourceMenuAction
						icon={PinIcon}
						onSelect={run(() => onTogglePin(session.path))}
					>
						{pinned ? t.sidebar.unpin : t.sidebar.pin}
					</ResourceMenuAction>
					{item.renamable ? (
						<ResourceMenuAction icon={Pencil} onSelect={controls.rename}>
							{t.chat.rename}
						</ResourceMenuAction>
					) : null}
					<ResourceMenuAction
						icon={FolderIcon}
						onSelect={run(() => void onMoveSession(session.path))}
					>
						{t.sidebar.moveToProject}
					</ResourceMenuAction>
					{controls.moves.up || controls.moves.down ? (
						<div aria-hidden="true" className="my-1 h-px bg-border" />
					) : null}
					{controls.moves.up ? (
						<ResourceMenuAction icon={ArrowUp} onSelect={run(controls.moves.up)}>
							{labels.moveUp ?? "Move up"}
						</ResourceMenuAction>
					) : null}
					{controls.moves.down ? (
						<ResourceMenuAction icon={ArrowDown} onSelect={run(controls.moves.down)}>
							{labels.moveDown ?? "Move down"}
						</ResourceMenuAction>
					) : null}
					<div aria-hidden="true" className="my-1 h-px bg-border" />
					<ResourceMenuAction
						icon={ArchiveIcon}
						destructive
						onSelect={run(() => onArchiveSession(session.path))}
					>
						{t.sidebar.archiveSession}
					</ResourceMenuAction>
				</>
			);
		},
		[
			projectById,
			sessionById,
			pinnedSet,
			onNewTaskInProject,
			onRevealProject,
			onDeleteProject,
			onTogglePin,
			onMoveSession,
			onArchiveSession,
			t,
			labels,
		],
	);

	return (
		<>
			<div className="sidebar-brand" data-tauri-drag-region={isMac ? "deep" : undefined}>
				<Tooltip content={t.sidebar.collapse} side="bottom">
					<AnimatedSidebarTrigger
						className="icon-btn size-[26px] rounded-[var(--r-sm)]"
						aria-label={t.sidebar.collapse}
					>
						<PanelLeftCloseIcon size={16} />
					</AnimatedSidebarTrigger>
				</Tooltip>
				<div className="sidebar-nav-btns">
					<Tooltip content={t.sidebar.back} side="bottom">
						<button
							className="icon-btn"
							aria-label={t.sidebar.back}
							disabled={!canGoBack}
							onClick={onBack}
						>
							<ChevronLeftIcon size={16} />
						</button>
					</Tooltip>
					<Tooltip content={t.sidebar.forward} side="bottom">
						<button
							className="icon-btn"
							aria-label={t.sidebar.forward}
							disabled={!canGoForward}
							onClick={onForward}
						>
							<ChevronRightIcon size={16} />
						</button>
					</Tooltip>
				</div>
			</div>

			{binError && <div className="bin-error">{binError}</div>}

			<AnimatedSidebarContent>
				<AnimatedSidebarGroup>
					<AnimatedSidebarMenu>
						<AnimatedSidebarMenuItem>
							<AnimatedSidebarMenuButton
								icon={<PlusIcon size={15} />}
								badge={
									<kbd className="sidebar-kbd">
										{MOD_KEY}
										{MOD_KEY_SEP}N
									</kbd>
								}
								disabled={busy}
								onSelect={onNewTask}
							>
								{t.sidebar.newTask}
							</AnimatedSidebarMenuButton>
						</AnimatedSidebarMenuItem>
						<AnimatedSidebarMenuItem>
							<AnimatedSidebarMenuButton
								icon={<SearchIcon size={15} />}
								badge={
									<kbd className="sidebar-kbd">
										{MOD_KEY}
										{MOD_KEY_SEP}K
									</kbd>
								}
								onSelect={onOpenSearch}
							>
								{t.app.search}
							</AnimatedSidebarMenuButton>
						</AnimatedSidebarMenuItem>
					</AnimatedSidebarMenu>
				</AnimatedSidebarGroup>

				<AnimatedSidebarGroup>
					<AnimatedSidebarGroupLabel className="flex items-center justify-between">
						<span>{t.sidebar.projects}</span>
						<Tooltip content={t.sidebar.addProject} side="right">
							<button
								className="icon-btn"
								onClick={onOpenWorkspace}
								aria-label={t.sidebar.addProject}
							>
								<PlusIcon size={14} />
							</button>
						</Tooltip>
					</AnimatedSidebarGroupLabel>
					<AnimatedSidebarGroupContent>
						{treeItems.length > 0 ? (
							<AISidebar
								items={treeItems}
								activeId={activeResourceId}
								onActiveChange={handleSelectResource}
								expandedIds={expandedResourceIds}
								onToggleExpand={handleToggleExpand}
								canDrop={canDropResource}
								onMove={handleMoveResource}
								onRename={handleRenameResource}
								renderIcon={renderResourceIcon}
								renderMeta={renderResourceMeta}
								renderMenu={renderResourceMenu}
								animateLayout={false}
								ariaLabel={t.sidebar.projects}
								labels={labels}
							/>
						) : (
							<div className="sidebar-empty">{t.sidebar.noSessions}</div>
						)}
					</AnimatedSidebarGroupContent>
				</AnimatedSidebarGroup>
			</AnimatedSidebarContent>

			<AnimatedSidebarFooter>
				<AnimatedSidebarMenu>
					<AnimatedSidebarMenuItem>
						<AnimatedSidebarMenuButton
							icon={<SettingsIcon size={15} />}
							badge={
								<kbd className="sidebar-kbd">
									{MOD_KEY}
									{MOD_KEY_SEP},
								</kbd>
							}
							onSelect={onOpenSettings}
						>
							{t.app.settings}
						</AnimatedSidebarMenuButton>
					</AnimatedSidebarMenuItem>
				</AnimatedSidebarMenu>
			</AnimatedSidebarFooter>
		</>
	);
});
