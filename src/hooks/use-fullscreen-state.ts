import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

/**
 * Tracks native fullscreen state + macOS transition windows (`will-enter` /
 * `will-exit` → `enter` / `exit`) so header buttons can fade cleanly without
 * duplicating during AppKit's fullscreen animation.
 */
export function useFullscreenState() {
	const [fullscreen, setFullscreen] = useState(false);
	const [fsTransitioning, setFsTransitioning] = useState(false);

	useEffect(() => {
		let mounted = true;
		const unlisten = listen<string>("window://fullscreen", (e) => {
			if (!mounted) return;
			switch (e.payload) {
				case "will-enter":
				case "will-exit":
					setFsTransitioning(true);
					break;
				case "enter":
					setFsTransitioning(false);
					setFullscreen(true);
					break;
				case "exit":
					setFsTransitioning(false);
					setFullscreen(false);
					break;
			}
		});
		void getCurrentWindow()
			.isFullscreen()
			.then((fs) => {
				if (mounted) setFullscreen(fs);
			});
		return () => {
			mounted = false;
			void unlisten.then((f) => f());
		};
	}, []);

	return { fullscreen, fsTransitioning };
}
