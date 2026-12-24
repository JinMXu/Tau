import { memo, useCallback, useMemo } from "react";
import {
	ArrowDown,
	ArrowUp,
	CalendarClock,
	ChevronsDownUp,
	ChevronsUpDown,
	ListFilter,
	MessageSquare,
	Pencil,
	Search,
	SquarePen,
} from "lucide-react";
import type { PiSessionInfo } from "../pi";
import type { MessageCatalog } from "../i18n";
import {
	buildSidebarSections,
	PROJECTS_SECTION_KEY,
	TASKS_KEY,
	type SidebarProjectGroup,
	type SidebarView,
} from "../lib/sidebar-groups";
import {
	AnimatedSidebarContent,
	AnimatedSidebarFooter,
	AnimatedSidebarGroup,
	AnimatedSidebarGroupContent,
	AnimatedSidebarGroupLabel,
	AnimatedSidebarHeader,
	AnimatedSidebarMenu,
	AnimatedSidebarMenuButton,
	AnimatedSidebarMenuItem,
	AnimatedSidebarTrigger,
} from "./motion/animated-sidebar";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuTrigger,
} from "./motion/dropdown-menu";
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
	ChevronDownIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	FolderIcon,
	FolderOpenIcon,
	PanelLeftCloseIcon,
	PinIcon,
	PlusIcon,
	SettingsIcon,
	TrashIcon,
} from "../icons";
import { MOD_KEY, MOD_KEY_SEP, sameSessionPath } from "../platform";
import { windowDragProps } from "./TitleBar";
import { useProjectLabeler } from "../stores/project-store";
import { getAutomationBadge, type AutomationBadge } from "../lib/automations";
import { STORAGE_KEYS } from "../app-constants";
import { usePersistedState } from "../hooks/use-persisted-state";
import { cn } from "@/lib/utils";

const PROJECT_PREFIX = "project:";
const SESSION_PREFIX = "session:";

/** Legacy-safety for the persisted 筛选视图 value: junk (or the removed
    "groups" view) falls back to 按项目. */
const VIEW_VALUES: SidebarView[] = ["projects", "recent"];
const viewCodec = {
	serialize: (value: SidebarView) => value,
	deserialize: (raw: string): SidebarView =>
		VIEW_VALUES.includes(raw as SidebarView) ? (raw as SidebarView) : "projects",
};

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

/** 最近更新 bucket heading. */
function bucketLabel(
	key: "today" | "yesterday" | "last7Days" | "earlier",
	t: MessageCatalog,
): string {
	switch (key) {
		case "today":
			return t.sidebar.recentToday;
		case "yesterday":
			return t.sidebar.recentYesterday;
		case "last7Days":
			return t.sidebar.recentLast7Days;
		case "earlier":
			return t.sidebar.recentEarlier;
	}
}

function aiSidebarLabels(lang: "zh" | "en", t: MessageCatalog): Partial<AISidebarMessages> {	if (lang === "zh") {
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
 *
 * The session list is split into three sections (see `buildSidebarSections`):
 * 已置顶 (pinned sessions + pinned projects), 项目 (the remaining project
 * folders) and 任务 (no-project sessions, always last, collapsible). One
 * caveat of splitting the single tree: drag & drop works within a section but
 * not across sections (each AISidebar owns its DnD context) — moving a session
 * into a pinned project goes through the context menu instead.
 */
export const Sidebar = memo(function Sidebar({
	t,
	lang,
	sessions,
	selectedPath,
	expandedProjects,
	onToggleProject,
	onSetExpandedProjects,
	onSelectSession,
	onBack,
	onForward,
	canGoBack,
	canGoForward,
	pinnedSessions,
	pinnedProjects,
	onTogglePin,
	onToggleProjectPin,
	onArchiveSession,
	onNewTask,
	onNewTaskInProject,
	onNewTaskNoProject,
	onCreateProject,
	onOpenSettings,
	onOpenSearch,
	onMoveSession,
	onRenameSession,
	onRenameProject,
	onRevealProject,
	onDeleteProject,
	sessionOrder,
	onReorderSession,
	busy,
	binError,
	workingPaths,
	automationBadges,
	onOpenAutomations,
	hasUpdateAvailable,
}: {
	t: MessageCatalog;
	lang: "zh" | "en";
	sessions: PiSessionInfo[];
	selectedPath: string | null;
	expandedProjects: Set<string>;
	onToggleProject: (project: string) => void;
	/** Bulk expand/collapse for the "expand/collapse all projects" button. */
	onSetExpandedProjects: (updater: (prev: Set<string>) => Set<string>) => void;
	onSelectSession: (s: PiSessionInfo) => void;
	onBack: () => void;
	onForward: () => void;
	canGoBack: boolean;
	canGoForward: boolean;
	pinnedSessions: string[];
	/** Pinned project paths, in pin order (已置顶 section). */
	pinnedProjects: string[];
	onTogglePin: (path: string) => void;
	onToggleProjectPin: (path: string) => void;
	onArchiveSession: (path: string) => void;
	onNewTask: () => void;
	onNewTaskInProject: (project: string) => void;
	/** Fresh task in the no-project mode (the 任务 section's "+" button). */
	onNewTaskNoProject: () => void;
	/** Opens the "create project" dialog (the projects "+" button). */
	onCreateProject: () => void;
	onOpenSettings: () => void;
	onOpenSearch: () => void;
	onMoveSession: (path: string, targetDir?: string) => Promise<boolean> | void;
	onRenameSession?: (path: string, name: string) => Promise<void>;
	/** Rename a project (binds a display name to the folder). */
	onRenameProject: (path: string) => void;
	onRevealProject: (path: string) => void;
	onDeleteProject: (path: string) => void;
	sessionOrder: string[];
	onReorderSession: (order: string[]) => void;
	busy: boolean;
	binError: string | null;
	workingPaths: string[];
	/** Session path → automation badge (title + running flag) for sessions
	 *  produced by scheduled automations. */
	automationBadges: Record<string, AutomationBadge>;
	/** Opens the automations panel (sidebar top nav). */
	onOpenAutomations: () => void;
	/** Highlights the Settings footer button when an update is available. */
	hasUpdateAvailable?: boolean;
}) {
	const pinnedSet = useMemo(() => new Set(pinnedSessions), [pinnedSessions]);
	const pinnedProjectSet = useMemo(() => new Set(pinnedProjects), [pinnedProjects]);
	const labelFor = useProjectLabeler(t);

	// 筛选视图: how the task list organizes sessions. Persisted.
	const [view, setView] = usePersistedState<SidebarView>(
		STORAGE_KEYS.sidebarView,
		"projects",
		viewCodec,
	);

	const sections = useMemo(
		() => buildSidebarSections(sessions, pinnedSessions, pinnedProjects, { view }),
		[sessions, pinnedSessions, pinnedProjects, view],
	);

	const orderedList = useCallback(
		(list: PiSessionInfo[]) => {
			const orderMap = new Map(sessionOrder.map((p, i) => [p, i]));
			return [...list].sort((a, b) => {
				const ai = orderMap.get(a.path);
				const bi = orderMap.get(b.path);
				if (ai === undefined && bi === undefined) return 0;
				if (ai === undefined) return 1;
				if (bi === undefined) return -1;
				return ai - bi;
			});
		},
		[sessionOrder],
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

	// One flat id → entity map for the whole sidebar: menus, icons and meta
	// look up by resource id regardless of which section renders the row.
	const { sessionById, projectById, activeResourceId } = useMemo(() => {
		const bySessionId = new Map<string, PiSessionInfo>();
		const byProjectId = new Map<string, string>();
		let activeId: string | null = null;
		for (const s of sessions) {
			const sId = sessionResourceId(s.path);
			bySessionId.set(sId, s);
			if (selectedPath != null && sameSessionPath(selectedPath, s.path)) {
				activeId = sId;
			}
		}
		for (const group of [...sections.projectGroups, ...sections.pinnedProjects]) {
			byProjectId.set(projectResourceId(group.project), group.project);
		}
		return { sessionById: bySessionId, projectById: byProjectId, activeResourceId: activeId };
	}, [sessions, sections, selectedPath]);

	const sessionTreeItem = useCallback(
		(s: PiSessionInfo): SidebarResource => {
			const pinned = pinnedSet.has(s.path);
			const isActive = selectedPath != null && sameSessionPath(selectedPath, s.path);
			const badge = getAutomationBadge(automationBadges, s.path);
			// Automation sessions display as "{自动化名} · {日期}": the session's
			// own title is just the prompt prefix, which reads badly in lists.
			const label = badge
				? `${badge.title} · ${new Date(s.mtimeMs).toLocaleDateString(
						lang === "zh" ? "zh-CN" : "en-US",
						{ month: "numeric", day: "numeric" },
					)}`
				: s.title;
			return {
				id: sessionResourceId(s.path),
				label,
				kind: pinned ? "bookmark" : "file",
				disabled: Boolean(s.pending) || Boolean(badge?.running),
				draggable: !s.pending,
				renamable: Boolean(!s.pending && !badge && onRenameSession && isActive),
				title: badge
					? badge.running
						? `${badge.title} · ${t.automations.statusRunning}`
						: badge.title
					: s.pending
						? s.title
						: `${s.title}\n${s.path}`,
				className: cn(
					pinned && "font-medium",
					s.pending && "italic opacity-65",
				),
			};
		},
		[pinnedSet, selectedPath, onRenameSession, automationBadges, lang, t.automations.statusRunning],
	);

	const projectTreeItem = useCallback(
		(group: SidebarProjectGroup): SidebarResource => ({
			id: projectResourceId(group.project),
			label: labelFor(group.project),
			kind: "project",
			draggable: false,
			renamable: false,
			title: group.project,
			className: "font-medium text-sidebar-foreground/85",
			children: orderedList(group.sessions).map(sessionTreeItem),
		}),
		[labelFor, orderedList, sessionTreeItem],
	);

	const pinnedTreeItems = useMemo<SidebarResource[]>(
		() => [
			...sections.pinnedSessions.map(sessionTreeItem),
			...sections.pinnedProjects.map(projectTreeItem),
		],
		[sections, sessionTreeItem, projectTreeItem],
	);

	const projectTreeItems = useMemo<SidebarResource[]>(
		() => sections.projectGroups.map(projectTreeItem),
		[sections, projectTreeItem],
	);

	const taskTreeItems = useMemo<SidebarResource[]>(
		() => sections.taskSessions.map(sessionTreeItem),
		[sections, sessionTreeItem],
	);

	const recentBuckets = sections.recentBuckets;

	const tasksExpanded = expandedProjects.has(TASKS_KEY);
	const projectsExpanded = expandedProjects.has(PROJECTS_SECTION_KEY);

	// Collapse/expand-all covers every project folder currently rendered —
	// pinned projects live in the pinned section but are folders like any
	// other. Section keys (__projects__/__tasks__) are never touched here.
	const sectionProjectPaths = useMemo(
		() => [
			...sections.pinnedProjects.map((group) => group.project),
			...sections.projectGroups.map((group) => group.project),
		],
		[sections],
	);
	const allProjectsExpanded =
		sectionProjectPaths.length > 0 &&
		sectionProjectPaths.every((path) => expandedProjects.has(path));

	const toggleAllProjects = useCallback(() => {
		onSetExpandedProjects((prev) => {
			const next = new Set(prev);
			// "All collapsed" means none of the folders is expanded: then expand
			// everything; otherwise collapse everything. Any project the user
			// expands/collapses individually afterwards just works.
			const collapse = sectionProjectPaths.every((path) => next.has(path));
			for (const path of sectionProjectPaths) {
				if (collapse) next.delete(path);
				else next.add(path);
			}
			return next;
		});
	}, [sectionProjectPaths, onSetExpandedProjects]);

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
				// Allow dropping a session inside another project folder.
				if (position !== "inside") return false;
				return sourceSession.project !== targetProjectKey;
			}

			const targetSession = sessionById.get(target.id);
			if (!targetSession || targetSession.pending || position === "inside") return false;

			const sourceProjectKey = sourceSession.project ?? TASKS_KEY;
			const targetSessionProjectKey = targetSession.project ?? TASKS_KEY;
			if (sourceProjectKey === targetSessionProjectKey) {
				// Custom order applies within one bucket, never across projects.
				return true;
			}
			// Dragging onto a session in another project moves across projects.
			return targetSession.project != null;
		},
		[sessionById, projectById],
	);

	const handleMoveResource = useCallback(
		async (move: SidebarResourceMove) => {
			const sourceSession = sessionById.get(move.itemId);
			if (!sourceSession || sourceSession.pending || !move.targetId) return;

			const targetProjectKey = projectById.get(move.targetId);
			if (targetProjectKey !== undefined) {
				if (
					move.position !== "inside" ||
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

			const sourceProjectKey = sourceSession.project ?? TASKS_KEY;
			const targetSessionProjectKey = targetSession.project ?? TASKS_KEY;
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
				return expanded ? (
					<FolderOpenIcon
						size={15}
						className="text-sidebar-muted transition-colors group-hover/resource:text-sidebar-foreground"
					/>
				) : (
					<FolderIcon
						size={15}
						className="text-sidebar-muted transition-colors group-hover/resource:text-sidebar-foreground"
					/>
				);
			}
			const session = sessionById.get(item.id);
			if (!session) {
				return (
					<MessageSquare
						size={14}
						strokeWidth={1.6}
						className="text-sidebar-muted/65 transition-colors group-hover/resource:text-sidebar-foreground/80 group-data-[active=true]/resource:text-sidebar-foreground"
					/>
				);
			}
			const isWorking = workingPaths.some((p) => sameSessionPath(p, session.path));
			if (isWorking) {
				return (
					<Loader
						variant="spinner"
						size={13}
						label={t.sidebar.working}
						className="shrink-0 text-primary"
					/>
				);
			}
			// Automation-produced session: calendar icon marks its origin.
			if (getAutomationBadge(automationBadges, session.path)) {
				return <CalendarClock size={13.5} strokeWidth={1.75} className="text-primary" />;
			}
			if (pinnedSet.has(session.path)) {
				return <PinIcon size={13} className="text-primary" />;
			}
			return (
				<MessageSquare
					size={14}
					strokeWidth={1.6}
					className="text-sidebar-muted/65 transition-colors group-hover/resource:text-sidebar-foreground/80 group-data-[active=true]/resource:text-sidebar-foreground"
				/>
			);
		},
		[sessionById, workingPaths, pinnedSet, automationBadges, t.sidebar.working],
	);

	const renderResourceMeta = useCallback(
		(item: SidebarResource) => {
			const session = sessionById.get(item.id);
			if (!session) return null;
			return (
				<span className="pl-1.5 text-[11px] text-sidebar-muted/85 tabular-nums">
					{timeAgo(session.mtimeMs, lang)}
				</span>
			);
		},
		[sessionById, lang],
	);

	const labels = useMemo(() => aiSidebarLabels(lang, t), [lang, t]);

	const renderResourceQuickAction = useCallback(
		(item: SidebarResource) => {
			const projectKey = projectById.get(item.id);
			if (projectKey === undefined) return null;
			return (
				<Tooltip content={t.sidebar.newTaskInProject} side="top">
					<button
						type="button"
						draggable={false}
						tabIndex={-1}
						aria-label={t.sidebar.newTaskInProject}
						onClick={(event) => {
							event.stopPropagation();
							onNewTaskInProject(projectKey);
						}}
						onDoubleClick={(event) => event.stopPropagation()}
						onKeyDown={(event) => {
							if (event.key === "Enter" || event.key === " ") {
								event.stopPropagation();
							}
						}}
						className="pointer-events-auto grid size-6 shrink-0 place-items-center rounded-md text-sidebar-muted outline-none transition-colors hover:bg-foreground/10 hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring"
					>
						<PlusIcon size={14} />
					</button>
				</Tooltip>
			);
		},
		[projectById, onNewTaskInProject, t.sidebar.newTaskInProject],
	);

	const renderResourceMenu = useCallback(
		(item: SidebarResource, controls: SidebarResourceMenuControls) => {
			const run = (fn: () => void) => () => {
				controls.close();
				fn();
			};

			const projectKey = projectById.get(item.id);
			if (projectKey !== undefined) {
				const projectPinned = pinnedProjectSet.has(projectKey);
				return (
					<>
						<ResourceMenuAction
							icon={PinIcon}
							onSelect={run(() => onToggleProjectPin(projectKey))}
						>
							{projectPinned ? t.sidebar.unpinProject : t.sidebar.pinProject}
						</ResourceMenuAction>
						<ResourceMenuAction
							icon={Pencil}
							onSelect={run(() => onRenameProject(projectKey))}
						>
							{t.sidebar.renameProject}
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

			// Sessions nested under a project keep three actions: pinning (feeds
			// the 已置顶 section), rename and archive. Their organization
			// otherwise lives at the project level — move/reorder stay available
			// where they are meaningful: pinned rows and 任务 sessions ("move to
			// project" is the only way to adopt one).
			if (!pinned && !session.noProject && session.project != null) {
				return (
					<>
						<ResourceMenuAction
							icon={PinIcon}
							onSelect={run(() => onTogglePin(session.path))}
						>
							{t.sidebar.pin}
						</ResourceMenuAction>
						{item.renamable ? (
							<ResourceMenuAction icon={Pencil} onSelect={controls.rename}>
								{t.chat.rename}
							</ResourceMenuAction>
						) : null}
						<ResourceMenuAction
							icon={ArchiveIcon}
							destructive
							onSelect={run(() => onArchiveSession(session.path))}
						>
							{t.sidebar.archiveSession}
						</ResourceMenuAction>
					</>
				);
			}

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
			pinnedProjectSet,
			onToggleProjectPin,
			onRenameProject,
			onRevealProject,
			onDeleteProject,
			onTogglePin,
			onMoveSession,
			onArchiveSession,
			t,
			labels,
		],
	);

	const renderTree = (items: SidebarResource[], ariaLabel: string) => (
		<AISidebar
			items={items}
			activeId={activeResourceId}
			onActiveChange={handleSelectResource}
			expandedIds={expandedResourceIds}
			onToggleExpand={handleToggleExpand}
			canDrop={canDropResource}
			onMove={handleMoveResource}
			onRename={handleRenameResource}
			renderIcon={renderResourceIcon}
			renderMeta={renderResourceMeta}
			renderQuickAction={renderResourceQuickAction}
			renderMenu={renderResourceMenu}
			animateLayout={false}
			ariaLabel={ariaLabel}
			labels={labels}
		/>
	);

	return (
		<>
			<div className="sidebar-brand" {...windowDragProps}>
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

			{/* Primary actions sit outside the scroller: the lists below can be
			    long enough to push them off-screen, but these must always be
			    reachable. Compact spacing per the ZCode reference: a tight menu
			    with the same content inset as the rows below, a divider under
			    the group, then the 任务列表 heading line. */}
			<AnimatedSidebarHeader className="gap-0 px-3 py-1.5">
				<AnimatedSidebarMenu className="gap-0.5">
					<AnimatedSidebarMenuItem>
						<AnimatedSidebarMenuButton
							icon={<SquarePen size={15} strokeWidth={1.75} />}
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
							icon={<CalendarClock size={15} strokeWidth={1.75} />}
							onSelect={onOpenAutomations}
						>
							{t.sidebar.automations}
						</AnimatedSidebarMenuButton>
					</AnimatedSidebarMenuItem>
				</AnimatedSidebarMenu>
			</AnimatedSidebarHeader>

			{/* 任务列表 heading with search + filter-view actions, pinned above
			    the scroller so it stays reachable when browsing long lists. */}
			<div className="sidebar-list-title">
				<span>{t.sidebar.listTitle}</span>
				<span className="sidebar-list-title-actions">
					<Tooltip content={`${t.app.search} (${MOD_KEY}${MOD_KEY_SEP}K)`} side="bottom">
						<button
							type="button"
							className="icon-btn"
							onClick={onOpenSearch}
							aria-label={t.app.search}
						>
							<Search size={14} strokeWidth={1.75} />
						</button>
					</Tooltip>
					<DropdownMenu>
						{/* Tooltip outside, Trigger inside: the Trigger clones its
						    single child to attach the menu wiring, and that child
						    must be the real focusable element, not a Tooltip. */}
						<Tooltip content={t.sidebar.filterView} side="bottom">
							<DropdownMenuTrigger>
								<button
									type="button"
									className={cn("icon-btn", view !== "projects" && "is-active")}
									aria-label={t.sidebar.filterView}
								>
									<ListFilter size={14} strokeWidth={1.75} />
								</button>
							</DropdownMenuTrigger>
						</Tooltip>
						<DropdownMenuContent align="end" className="min-w-36">
							<DropdownMenuRadioGroup
								value={view}
								onValueChange={(v) => setView(v as SidebarView)}
							>
								<DropdownMenuRadioItem value="projects">
									{t.sidebar.viewByProject}
								</DropdownMenuRadioItem>
								<DropdownMenuRadioItem value="recent">
									{t.sidebar.viewRecent}
								</DropdownMenuRadioItem>
							</DropdownMenuRadioGroup>
						</DropdownMenuContent>
					</DropdownMenu>
				</span>
			</div>

			<AnimatedSidebarContent className="pt-1 pb-2">

				{view === "recent" ? (
					// 最近更新: flat buckets, pinned state not specially treated.
					recentBuckets.map((bucket, i) => (
						<AnimatedSidebarGroup key={bucket.key}>
							<AnimatedSidebarGroupLabel>
								<span>{bucketLabel(bucket.key, t)}</span>
							</AnimatedSidebarGroupLabel>
							<AnimatedSidebarGroupContent>
								{renderTree(
									bucket.sessions.map(sessionTreeItem),
									`recent-${bucket.key}-${i}`,
								)}
							</AnimatedSidebarGroupContent>
						</AnimatedSidebarGroup>
					))
				) : (
					<>
						{pinnedTreeItems.length > 0 && (
							<AnimatedSidebarGroup>
								<AnimatedSidebarGroupLabel>
									<span>{t.sidebar.pinnedSection}</span>
								</AnimatedSidebarGroupLabel>
								<AnimatedSidebarGroupContent>
									{renderTree(pinnedTreeItems, t.sidebar.pinnedSection)}
								</AnimatedSidebarGroupContent>
							</AnimatedSidebarGroup>
						)}

				<AnimatedSidebarGroup>
					<AnimatedSidebarGroupLabel className="group/sect flex items-center justify-between">
						<span className="flex items-center gap-1">
							{t.sidebar.projects}
							<button
								type="button"
								className="icon-btn opacity-0 transition-opacity group-hover/sect:opacity-100"
								onClick={() => onToggleProject(PROJECTS_SECTION_KEY)}
								aria-expanded={projectsExpanded}
								aria-label={t.sidebar.projects}
							>
								{projectsExpanded ? (
									<ChevronDownIcon size={12} />
								) : (
									<ChevronRightIcon size={12} />
								)}
							</button>
						</span>
						<span className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover/sect:opacity-100">
							{sectionProjectPaths.length > 0 && (
								<Tooltip
									content={
										allProjectsExpanded
											? t.sidebar.collapseAllProjects
											: t.sidebar.expandAllProjects
									}
									side="right"
								>
									<button
										type="button"
										className="icon-btn"
										onClick={toggleAllProjects}
										aria-label={
											allProjectsExpanded
												? t.sidebar.collapseAllProjects
												: t.sidebar.expandAllProjects
										}
									>
										{allProjectsExpanded ? (
											<ChevronsDownUp size={13.5} strokeWidth={1.75} />
										) : (
											<ChevronsUpDown size={13.5} strokeWidth={1.75} />
										)}
									</button>
								</Tooltip>
							)}
							<Tooltip content={t.sidebar.addProject} side="right">
								<button
									className="icon-btn"
									onClick={onCreateProject}
									aria-label={t.sidebar.addProject}
								>
									<PlusIcon size={13.5} />
								</button>
							</Tooltip>
						</span>
					</AnimatedSidebarGroupLabel>
					<AnimatedSidebarGroupContent>
						{projectsExpanded ? (
							projectTreeItems.length > 0 ? (
								renderTree(projectTreeItems, t.sidebar.projects)
							) : sessions.length === 0 ? (
								<div className="sidebar-empty">{t.sidebar.noSessions}</div>
							) : null
						) : null}
					</AnimatedSidebarGroupContent>
				</AnimatedSidebarGroup>

				{taskTreeItems.length > 0 && (
					<AnimatedSidebarGroup>
						<AnimatedSidebarGroupLabel className="group/sect flex items-center justify-between">
							<span className="flex items-center gap-1">
								<span>{t.sidebar.tasksSection}</span>
								<button
									type="button"
									className="icon-btn opacity-0 transition-opacity group-hover/sect:opacity-100"
									onClick={() => onToggleProject(TASKS_KEY)}
									aria-expanded={tasksExpanded}
									aria-label={t.sidebar.tasksSection}
								>
									{tasksExpanded ? (
										<ChevronDownIcon size={12} />
									) : (
										<ChevronRightIcon size={12} />
									)}
								</button>
							</span>
							<span className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover/sect:opacity-100">
								<Tooltip content={t.sidebar.newTask} side="right">
									<button
										className="icon-btn"
										onClick={onNewTaskNoProject}
										aria-label={t.sidebar.newTask}
									>
										<PlusIcon size={13.5} />
									</button>
								</Tooltip>
							</span>
						</AnimatedSidebarGroupLabel>
						<AnimatedSidebarGroupContent>
							{tasksExpanded && renderTree(taskTreeItems, t.sidebar.tasksSection)}
						</AnimatedSidebarGroupContent>
					</AnimatedSidebarGroup>
				)}
					</>
				)}
			</AnimatedSidebarContent>

			<AnimatedSidebarFooter className="border-t-0 px-3 py-2">
				<AnimatedSidebarMenu>
					<AnimatedSidebarMenuItem>
						<AnimatedSidebarMenuButton
							icon={<SettingsIcon size={15} />}
							badge={
								hasUpdateAvailable ? (
									<span className="inline-flex items-center gap-1 rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-medium leading-none text-primary-foreground">
										{t.settings.newVersionBadge}
									</span>
								) : (
									<kbd className="sidebar-kbd">
										{MOD_KEY}
										{MOD_KEY_SEP},
									</kbd>
								)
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