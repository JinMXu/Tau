import { useCallback, useEffect, useRef, type MutableRefObject } from "react";
import type { MessageCatalog } from "../i18n";
import { newWindow } from "../pi";

/**
 * Global keyboard shortcuts (Escape abort, ⌘K search, ⌘N new task,
 * Shift+⌘N new window, ⌘, settings, ⌘[/⌘] history, ⌘L focus composer,
 * Shift+⌘A archive, ⌘P cycle model) plus rAF-throttled sidebar resizing.
 */
export function useAppShortcuts({
	anyOverlayOpen,
	connected,
	workingRef,
	abort,
	busy,
	t,
	toast,
	setError,
	toggleSearch,
	toggleSettings,
	newTask,
	navGo,
	focusComposer,
	archiveCurrent,
	cycleModel,
	sidebarWidth,
	setSidebarWidth,
}: {
	anyOverlayOpen: boolean;
	connected: boolean;
	workingRef: MutableRefObject<boolean>;
	abort: () => void | Promise<void>;
	busy: boolean;
	t: MessageCatalog;
	toast: (msg: string) => void;
	setError: (msg: string | null) => void;
	toggleSearch: () => void;
	toggleSettings: () => void;
	newTask: () => void | Promise<void>;
	navGo: (delta: -1 | 1) => void | Promise<void>;
	focusComposer: () => void;
	archiveCurrent: () => void | Promise<void>;
	cycleModel: () => void | Promise<void>;
	sidebarWidth: number;
	setSidebarWidth: (w: number) => void;
}) {
	// Escape interrupts the running turn (like pi TUI).
	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			const el = e.target as HTMLElement | null;
			if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) {
				return;
			}
			if (anyOverlayOpen) return;
			if (!workingRef.current || !connected) return;
			e.preventDefault();
			void abort();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [anyOverlayOpen, connected, abort, workingRef]);

	// App-level modifier shortcuts.
	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			const el = e.target as HTMLElement | null;
			if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) {
				return;
			}
			const mod = e.metaKey || e.ctrlKey;
			if (!mod) return;
			const key = e.key.toLowerCase();
			if (key === "k") {
				e.preventDefault();
				toggleSearch();
			} else if (key === "n") {
				e.preventDefault();
				if (e.shiftKey) {
					void newWindow().catch((err) => setError(String(err)));
				} else if (busy) {
					toast(t.chat.busyToast);
				} else {
					void newTask();
				}
			} else if (e.key === ",") {
				e.preventDefault();
				toggleSettings();
			} else if (key === "[" && !e.shiftKey) {
				e.preventDefault();
				void navGo(-1);
			} else if (key === "]" && !e.shiftKey) {
				e.preventDefault();
				void navGo(1);
			} else if (key === "l") {
				e.preventDefault();
				focusComposer();
			} else if (e.shiftKey && key === "a") {
				e.preventDefault();
				void archiveCurrent();
			} else if (key === "p" && !e.shiftKey) {
				e.preventDefault();
				void cycleModel();
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [
		newTask,
		focusComposer,
		archiveCurrent,
		busy,
		toast,
		t,
		cycleModel,
		navGo,
		toggleSearch,
		toggleSettings,
		setError,
	]);

	// Sidebar width drag resizer (rAF-throttled).
	const resizeRef = useRef<{ startX: number; startW: number } | null>(null);
	const startResize = useCallback(
		(e: React.PointerEvent) => {
			resizeRef.current = { startX: e.clientX, startW: sidebarWidth };
			let raf = 0;
			let pendingW = 0;
			const onMove = (ev: PointerEvent) => {
				if (!resizeRef.current) return;
				pendingW = Math.min(
					340,
					Math.max(200, resizeRef.current.startW + ev.clientX - resizeRef.current.startX),
				);
				if (raf) return;
				raf = requestAnimationFrame(() => {
					raf = 0;
					setSidebarWidth(pendingW);
				});
			};
			const onUp = () => {
				if (raf) cancelAnimationFrame(raf);
				resizeRef.current = null;
				window.removeEventListener("pointermove", onMove);
				window.removeEventListener("pointerup", onUp);
			};
			window.addEventListener("pointermove", onMove);
			window.addEventListener("pointerup", onUp);
		},
		[sidebarWidth, setSidebarWidth],
	);

	return { startResize };
}
