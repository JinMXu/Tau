import {
	useEffect,
	useRef,
	type Dispatch,
	type MutableRefObject,
	type SetStateAction,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { llamaSetKey, send } from "../pi";
import { isMac } from "../platform";
import { resolveTheme, saveSettings, type AppSettings } from "../settings";

const WIDTH_MAP: Record<string, string> = {
	standard: "760px",
	wide: "940px",
	extraWide: "1120px",
};

/** Keep prose columns to a comfortable reading measure even when code blocks
 *  and tables expand onto a wide or extra-wide canvas. */
const PROSE_MEASURE_MAP: Record<string, string> = {
	standard: "100%",
	wide: "52em",
	extraWide: "56em",
};

const LINE_BASE_MAP: Record<string, number> = {
	compact: 1.48,
	standard: 1.68,
	relaxed: 1.88,
};

/** Subtle leading compensation for wider measures so the eye tracks back to
 *  the left margin without losing its line. */
const WIDTH_LEADING_BUMP: Record<string, number> = {
	standard: 0,
	wide: 0.04,
	extraWide: 0.07,
};

const FONT_MAP: Record<string, string> = {
	system: "var(--font-sans)",
	openMono: "var(--font-mono)",
	lxgwWenkai: '"LXGW WenKai", "霞鹜文楷", var(--font-sans)',
	zhuqueFangsong: '"Zhuque Fangsong", "朱雀仿宋", var(--font-sans)',
};

/**
 * Syncs AppSettings to the document root (theme, density,
 * typography), debounces localStorage persistence, migrates legacy llama
 * router keys to backend storage, rebuilds the native menu on language
 * changes, and hot-applies runtime pi RPC flags without reconnecting.
 */
export function useSettingsEffects({
	settings,
	setSettings,
	connected,
	chanRef,
	setSendDuringRun,
}: {
	settings: AppSettings;
	setSettings: Dispatch<SetStateAction<AppSettings>>;
	connected: boolean;
	chanRef: MutableRefObject<string | null>;
	setSendDuringRun: (mode: "steer" | "followUp") => void;
}) {
	// DOM theme / density / typography variables.
	useEffect(() => {
		const mq = window.matchMedia("(prefers-color-scheme: dark)");
		const apply = () => {
			const theme = resolveTheme(settings.theme, mq.matches);
			document.documentElement.dataset.theme = theme;
			document.documentElement.dataset.platform = isMac ? "macos" : "other";
			delete document.documentElement.dataset.colorScale;
			document.documentElement.dataset.density = settings.density;
			document.documentElement.lang = settings.language === "zh" ? "zh-CN" : "en";
			document.documentElement.style.setProperty(
				"--ousia-chat-font-size",
				`${settings.fontSize}px`,
			);
			document.documentElement.style.setProperty(
				"--chat-max-width",
				WIDTH_MAP[settings.chatContentWidth] ?? "760px",
			);
			document.documentElement.style.setProperty(
				"--chat-prose-max-width",
				PROSE_MEASURE_MAP[settings.chatContentWidth] ?? "100%",
			);
			const baseLeading = LINE_BASE_MAP[settings.chatLineSpacing] ?? 1.68;
			const leadingBump = WIDTH_LEADING_BUMP[settings.chatContentWidth] ?? 0;
			document.documentElement.style.setProperty(
				"--ousia-chat-line-height",
				(baseLeading + leadingBump).toFixed(2),
			);
			document.documentElement.style.setProperty(
				"--chat-font",
				FONT_MAP[settings.chatFontFamily] ?? "var(--font-sans)",
			);
		};
		apply();
		mq.addEventListener("change", apply);
		return () => mq.removeEventListener("change", apply);
	}, [
		settings.theme,
		settings.density,
		settings.language,
		settings.fontSize,
		settings.chatContentWidth,
		settings.chatLineSpacing,
		settings.chatFontFamily,
	]);

	// Debounced persistence so editing prompt text doesn't serialize on every keystroke,
	// with a synchronous flush on window close/unmount so recent changes aren't lost.
	const latestSettingsRef = useRef(settings);
	latestSettingsRef.current = settings;
	const dirtySettingsRef = useRef(false);
	const didSettingsMountRef = useRef(false);
	useEffect(() => {
		if (!didSettingsMountRef.current) {
			didSettingsMountRef.current = true;
			return;
		}
		dirtySettingsRef.current = true;
		const id = window.setTimeout(() => {
			dirtySettingsRef.current = false;
			saveSettings(latestSettingsRef.current);
		}, 250);
		return () => window.clearTimeout(id);
	}, [settings]);
	useEffect(() => {
		const flush = () => {
			if (dirtySettingsRef.current) {
				dirtySettingsRef.current = false;
				saveSettings(latestSettingsRef.current);
			}
		};
		window.addEventListener("beforeunload", flush);
		return () => {
			window.removeEventListener("beforeunload", flush);
			flush();
		};
	}, []);

	// One-time migration: move legacy llamaApiKey out of localStorage to backend store.
	useEffect(() => {
		const stored = settings.llamaApiKey;
		if (!stored) return;
		let cancelled = false;
		void llamaSetKey(stored)
			.then(() => {
				if (!cancelled) setSettings((s) => ({ ...s, llamaApiKey: "" }));
			})
			.catch(() => {
				/* keep value; next mount retries migration */
			});
		return () => {
			cancelled = true;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps -- migration runs once on mount
	}, []);

	// Sync default send mode setting to the live composer toggle only when it changes.
	const didSendModeMountRef = useRef(false);
	useEffect(() => {
		if (!didSendModeMountRef.current) {
			didSendModeMountRef.current = true;
			return;
		}
		setSendDuringRun(settings.sendDuringRunMode === "queue" ? "followUp" : "steer");
	}, [settings.sendDuringRunMode, setSendDuringRun]);

	// Rebuild native application menu when interface language changes.
	useEffect(() => {
		invoke("rebuild_menu", { lang: settings.language }).catch(() => {
			/* ignore */
		});
	}, [settings.language]);

	// Hot-apply runtime pi toggles without reconnecting.
	useEffect(() => {
		if (!connected) return;
		send(
			{ type: "set_auto_retry", enabled: settings.autoRetryOnFailure },
			undefined,
			chanRef.current,
		).catch(() => {
			/* older pi */
		});
	}, [settings.autoRetryOnFailure, connected, chanRef]);

	useEffect(() => {
		if (!connected) return;
		send(
			{ type: "set_steering_mode", mode: settings.steeringMode },
			undefined,
			chanRef.current,
		).catch(() => {
			/* older pi */
		});
	}, [settings.steeringMode, connected, chanRef]);

	useEffect(() => {
		if (!connected) return;
		send(
			{ type: "set_follow_up_mode", mode: settings.followUpMode },
			undefined,
			chanRef.current,
		).catch(() => {
			/* older pi */
		});
	}, [settings.followUpMode, connected, chanRef]);

	useEffect(() => {
		if (!connected) return;
		send(
			{ type: "set_auto_compaction", enabled: settings.autoCompaction },
			undefined,
			chanRef.current,
		).catch(() => {
			/* older pi */
		});
	}, [settings.autoCompaction, connected, chanRef]);
}
