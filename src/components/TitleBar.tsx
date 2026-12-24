import { useEffect, useState, type MouseEvent } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { MessageCatalog } from "../i18n";
import { isMac, isWin } from "../platform";
import { MaximizeIcon, RestoreWindowIcon, WindowCloseIcon, WindowMinimizeIcon } from "../icons";

/** Mirrors the (non-exported) ResizeDirection union in @tauri-apps/api. */
type ResizeDirection =
	| "East"
	| "North"
	| "NorthEast"
	| "NorthWest"
	| "South"
	| "SouthEast"
	| "SouthWest"
	| "West";

function currentWindow() {
	try {
		return getCurrentWindow();
	} catch {
		return null;
	}
}

// Invisible edge strips that give the borderless window native-feel resizing.
const RESIZE_EDGES: Array<{ dir: ResizeDirection; style: React.CSSProperties }> = [
	{ dir: "North", style: { top: 0, left: 10, right: 10, height: 5, cursor: "n-resize" } },
	{ dir: "South", style: { bottom: 0, left: 10, right: 10, height: 5, cursor: "s-resize" } },
	{ dir: "West", style: { left: 0, top: 10, bottom: 10, width: 5, cursor: "w-resize" } },
	{ dir: "East", style: { right: 0, top: 10, bottom: 10, width: 5, cursor: "e-resize" } },
	{ dir: "NorthWest", style: { top: 0, left: 0, width: 10, height: 10, cursor: "nw-resize" } },
	{ dir: "NorthEast", style: { top: 0, right: 0, width: 10, height: 10, cursor: "ne-resize" } },
	{ dir: "SouthWest", style: { bottom: 0, left: 0, width: 10, height: 10, cursor: "sw-resize" } },
	{ dir: "SouthEast", style: { bottom: 0, right: 0, width: 10, height: 10, cursor: "se-resize" } },
];

const NO_DRAG_SELECTOR =
	'button, a, input, textarea, select, [role="button"], [role="menuitem"], [data-no-drag]';

function isInteractiveTarget(target: EventTarget | null): boolean {
	return target instanceof Element && Boolean(target.closest(NO_DRAG_SELECTOR));
}

function handleWindowDragMouseDown(e: MouseEvent<HTMLElement>) {
	if (!isWin || e.button !== 0 || isInteractiveTarget(e.target)) return;
	void currentWindow()?.startDragging();
}

function handleWindowDragDoubleClick(e: MouseEvent<HTMLElement>) {
	if (!isWin || isInteractiveTarget(e.target)) return;
	void currentWindow()?.toggleMaximize();
}

/**
 * Shared drag-region props applied to every top header strip (sidebar top,
 * welcome topbar, active chat header, settings header). macOS uses Tauri's
 * native overlay drag region; Windows binds `startDragging` / double-click
 * maximize while skipping interactive controls inside the strip.
 */
export const windowDragProps = {
	"data-tauri-drag-region": isMac ? ("deep" as const) : undefined,
	onMouseDown: isWin ? handleWindowDragMouseDown : undefined,
	onDoubleClick: isWin ? handleWindowDragDoubleClick : undefined,
};

/**
 * Invisible border resize strips for the undecorated Windows window.
 */
export function WindowResizeEdges() {
	if (!isWin) return null;
	return (
		<>
			{RESIZE_EDGES.map((e) => (
				<div
					key={e.dir}
					className="resize-edge"
					style={e.style}
					onMouseDown={(ev) => {
						if (ev.button === 0) void currentWindow()?.startResizeDragging(e.dir);
					}}
				/>
			))}
		</>
	);
}

/**
 * Compact Windows caption controls (minimize / maximize-or-restore / close)
 * embedded at the right end of the active view's top header bar so the whole
 * app uses a single unified header row (ZCode-style).
 */
export function WindowControls({ t }: { t: MessageCatalog }) {
	const [maximized, setMaximized] = useState(false);

	useEffect(() => {
		if (!isWin) return;
		const win = currentWindow();
		if (!win) return;
		let mounted = true;
		const refresh = () => {
			void win
				.isMaximized()
				.then((m) => {
					if (mounted) setMaximized(m);
				})
				.catch(() => {});
		};
		refresh();
		let unlisten: (() => void) | undefined;
		void win
			.onResized(refresh)
			.then((fn) => {
				if (mounted) unlisten = fn;
				else fn();
			})
			.catch(() => {});
		return () => {
			mounted = false;
			unlisten?.();
		};
	}, []);

	if (!isWin) return null;

	return (
		<>
			<span className="win-controls-sep" aria-hidden="true" />
			<div className="titlebar-controls">
				<button
					type="button"
					className="win-btn"
					title={t.menu.minimize}
					aria-label={t.menu.minimize}
					onClick={() => void currentWindow()?.minimize()}
				>
					<WindowMinimizeIcon size={12} />
				</button>
				<button
					type="button"
					className="win-btn"
					title={maximized ? t.menu.restore : t.menu.maximize}
					aria-label={maximized ? t.menu.restore : t.menu.maximize}
					onClick={() => void currentWindow()?.toggleMaximize()}
				>
					{maximized ? <RestoreWindowIcon size={12} /> : <MaximizeIcon size={12} />}
				</button>
				<button
					type="button"
					className="win-btn close"
					title={t.menu.close}
					aria-label={t.menu.close}
					onClick={() => void currentWindow()?.close()}
				>
					<WindowCloseIcon size={12} />
				</button>
			</div>
		</>
	);
}
