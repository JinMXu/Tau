import { Folder } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { searchSessions, type PiSearchHit } from "../pi";
import type { MessageCatalog } from "../i18n";
import { CommandPalette, type CommandItem } from "./motion/command-palette";

/**
 * Full-text session search overlay (⌘K) powered by beUI's CommandPalette
 * backed by Rust's async `searchSessions` index.
 */
export function SearchOverlay({
	t,
	open,
	onClose,
	onSelect,
}: {
	t: MessageCatalog;
	open: boolean;
	onClose: () => void;
	onSelect: (path: string) => void;
}) {
	const [query, setQuery] = useState("");
	const [hits, setHits] = useState<PiSearchHit[]>([]);
	const [loading, setLoading] = useState(false);
	const timerRef = useRef<number>(0);
	const reqIdRef = useRef(0);

	useEffect(() => {
		window.clearTimeout(timerRef.current);
		const q = query.trim();
		if (!q || !open) {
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
	}, [query, open]);

	const items = useMemo<CommandItem[]>(
		() =>
			hits.map((hit) => ({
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
			})),
		[hits, onSelect, t.sidebar.defaultProject],
	);

	const emptyMessage = loading
		? t.settings.loading
		: query.trim()
			? t.search.noResults
			: t.search.all;

	return (
		<CommandPalette
			open={open}
			onOpenChange={(next) => {
				if (!next) onClose();
			}}
			shortcut={false}
			items={items}
			disableClientFilter
			onQueryChange={setQuery}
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
