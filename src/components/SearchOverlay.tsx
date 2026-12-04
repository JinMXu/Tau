import { Archive, FolderOpen, Folder, LayoutPanelLeft, Plug, Plus, Settings } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { searchSessions, type PiSearchHit, type PiSessionInfo } from "../pi";
import type { MessageCatalog } from "../i18n";
import { MOD_KEY, MOD_KEY_SEP } from "../platform";
import { CommandPalette, type CommandItem } from "./motion/command-palette";
import { cn } from "@/lib/utils";

/** Category tab of the search palette (ZCode-style 全部/操作/任务). */
type SearchTab = "all" | "actions" | "tasks";

/**
 * Full-text session search overlay (⌘K) powered by beUI's CommandPalette
 * backed by Rust's async `searchSessions` index, with ZCode-style category
 * tabs: 全部 (everything below), 操作 (in-app commands) and 任务 (sessions —
 * recent ones while the query is empty, full-text hits otherwise).
 */
export function SearchOverlay({
	t,
	open,
	onClose,
	onSelect,
	sessions,
	onNewTask,
	onOpenSettings,
	onToggleSidebar,
	onOpenAutomations,
	onOpenArchived,
	onOpenWorkspace,
}: {
	t: MessageCatalog;
	open: boolean;
	onClose: () => void;
	onSelect: (path: string) => void;
	/** Newest-first session list (后端已按 mtime 倒序), for the empty state. */
	sessions: PiSessionInfo[];
	onNewTask: () => void;
	onOpenSettings: () => void;
	onToggleSidebar: () => void;
	onOpenAutomations: () => void;
	onOpenArchived: () => void;
	onOpenWorkspace: () => void;
}) {
	const [tab, setTab] = useState<SearchTab>("all");
	const [query, setQuery] = useState("");
	const [hits, setHits] = useState<PiSearchHit[]>([]);
	const [loading, setLoading] = useState(false);
	const timerRef = useRef<number>(0);
	const reqIdRef = useRef(0);

	useEffect(() => {
		window.clearTimeout(timerRef.current);
		const q = query.trim();
		if (!q || !open || tab === "actions") {
			setHits([]);
			setLoading(false);
			return;
		}
		setLoading(true);
		const reqId = ++reqIdRef.current;
		timerRef.current = window.setTimeout(async () => {
			try {
				const result = await searchSessions(q, 30);
				if (reqIdRef.current !== reqId) return;
				setHits(result);
			} catch {
				if (reqIdRef.current !== reqId) return;
				setHits([]);
			} finally {
				if (reqIdRef.current === reqId) setLoading(false);
			}
		}, 180);
		return () => window.clearTimeout(timerRef.current);
	}, [query, open, tab]);

	const actionItems = useMemo<CommandItem[]>(() => {
		const actions: CommandItem[] = [
			{
				id: "action:new-task",
				label: t.sidebar.newTask,
				group: t.search.suggested,
				icon: Plus,
				hint: `${MOD_KEY}${MOD_KEY_SEP}N`,
				onSelect: onNewTask,
			},
			{
				id: "action:workspace",
				label: t.search.openWorkspace,
				group: t.search.suggested,
				icon: FolderOpen,
				onSelect: onOpenWorkspace,
			},
			{
				id: "action:settings",
				label: t.app.settings,
				group: t.search.suggested,
				icon: Settings,
				hint: `${MOD_KEY}${MOD_KEY_SEP},`,
				onSelect: onOpenSettings,
			},
			{
				id: "action:sidebar",
				label: t.search.toggleSidebar,
				group: t.search.panels,
				icon: LayoutPanelLeft,
				hint: `${MOD_KEY}${MOD_KEY_SEP}B`,
				onSelect: onToggleSidebar,
			},
			{
				id: "action:automations",
				label: t.sidebar.automations,
				group: t.search.panels,
				icon: Plug,
				onSelect: onOpenAutomations,
			},
			{
				id: "action:archived",
				label: t.sidebar.archived,
				group: t.search.panels,
				icon: Archive,
				onSelect: onOpenArchived,
			},
		];
		return actions;
	}, [
		t,
		onNewTask,
		onOpenWorkspace,
		onOpenSettings,
		onToggleSidebar,
		onOpenAutomations,
		onOpenArchived,
	]);

	// Sessions shown while the query is empty: the newest slice (后端已倒序),
	// one group; typed queries switch to the backend's full-text hits.
	const taskItems = useMemo<CommandItem[]>(() => {
		if (query.trim()) {
			return hits.map((hit) => ({
				id: hit.path,
				label: hit.title,
				group: hit.project || t.sidebar.defaultProject,
				icon: Folder,
				badge: hit.snippet ? (
					<span className="max-w-[240px] truncate text-xs text-muted-foreground">
						{hit.snippet}
					</span>
				) : undefined,
				onSelect: () => onSelect(hit.path),
			}));
		}
		return sessions.slice(0, 8).map((s) => ({
			id: s.path,
			label: s.title,
			group: t.search.recentTasks,
			icon: Folder,
			onSelect: () => onSelect(s.path),
		}));
	}, [hits, sessions, query, onSelect, t]);

	const items = useMemo<CommandItem[]>(() => {
		if (tab === "actions") return actionItems;
		if (tab === "tasks") return taskItems;
		// 全部: sessions first (they answer "where was that conversation"),
		// then the actions, under their own headings.
		return [...taskItems, ...actionItems];
	}, [tab, taskItems, actionItems]);

	// The backend already ranked the sessions; keep its order and let the
	// palette render items verbatim.
	const disableClientFilter = Boolean(query.trim()) && tab !== "actions";

	const emptyMessage = loading
		? t.settings.loading
		: query.trim()
			? t.search.noResults
			: t.search.all;

	const tabs: { key: SearchTab; label: string }[] = [
		{ key: "all", label: t.search.tabAll },
		{ key: "actions", label: t.search.tabActions },
		{ key: "tasks", label: t.search.tabTasks },
	];

	const paletteHeader = (
		<div className="palette-tabs" role="tablist" aria-label={t.search.tabAll}>
			{tabs.map((entry) => (
				<button
					key={entry.key}
					type="button"
					role="tab"
					aria-selected={tab === entry.key}
					onClick={() => setTab(entry.key)}
					className={cn("palette-tab", tab === entry.key && "on")}
				>
					{entry.label}
				</button>
			))}
		</div>
	);

	return (
		<CommandPalette
			open={open}
			onOpenChange={(next) => {
				if (!next) onClose();
			}}
			shortcut={false}
			items={items}
			disableClientFilter={disableClientFilter}
			onQueryChange={setQuery}
			paletteHeader={paletteHeader}
			placeholder={t.search.placeholder}
			emptyMessage={emptyMessage}
			labels={{
				dialog: t.search.placeholder,
				close: t.app.close,
				dismiss: t.app.close,
				results: t.sidebar.defaultProject,
			}}
		/>
	);
}
