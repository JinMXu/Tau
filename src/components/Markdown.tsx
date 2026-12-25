import MarkdownRender, {
	MermaidBlockNode,
	setCustomComponents,
	type CodeBlockNodeProps,
	type SmoothMarkdownStreamOptions,
} from "markstream-react";
import "markstream-react/index.css";
import { memo, useRef, type MouseEvent } from "react";
import { useSyncExternalStore } from "react";
import { useReducedMotion } from "motion/react";
import { CodeBlock } from "./agents/code-block";
import { normalizeCodeLanguage } from "./agents/agent-code";
import { isSafeExternalUrl, openExternal } from "../lib/open-external";

/**
 * Markdown rendering: markstream-react provides incremental parsing + 80cps
 * smooth streaming + single-pass node fade; fenced code blocks are delegated
 * to beUI's lightweight Shiki <CodeBlock> via setCustomComponents so they
 * visually match ToolResult and FileDiff without mounting Monaco editors.
 */

const SMOOTH_OPTIONS: SmoothMarkdownStreamOptions = {
	minCharsPerSecond: 80,
};

const MAX_MARKDOWN_CHARS = 300_000;
const CUSTOM_RENDERER_ID = "tau-markdown-beui";

function BeuiMarkdownCodeBlock(props: CodeBlockNodeProps) {
	const { node, loading, isDark } = props;
	const rawLang = (node.language ?? "").trim().toLowerCase();
	// Keep interactive Mermaid diagram rendering via markstream-react.
	if (rawLang === "mermaid") {
		return <MermaidBlockNode node={node} loading={loading} isDark={isDark} />;
	}
	const lang = node.diff ? "diff" : normalizeCodeLanguage(node.language);
	const code = (node.code ?? "").replace(/\n$/, "");
	return (
		<div className="my-3">
			<CodeBlock
				code={code}
				language={lang}
				status={loading ? "streaming" : "complete"}
				showReadyBadge={false}
				showLineNumbers
				maxHeight={420}
			/>
		</div>
	);
}

setCustomComponents(CUSTOM_RENDERER_ID, {
	code_block: BeuiMarkdownCodeBlock,
});

// A single shared theme store: every <Markdown> block subscribes to one
// MutationObserver on <html> instead of each creating its own.
const themeListeners = new Set<() => void>();
let themeObserver: MutationObserver | null = null;

function getThemeSnapshot(): "light" | "dark" {
	return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function subscribeTheme(onStoreChange: () => void): () => void {
	themeListeners.add(onStoreChange);
	if (!themeObserver) {
		themeObserver = new MutationObserver(() => {
			for (const listener of themeListeners) listener();
		});
		themeObserver.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ["data-theme"],
		});
	}
	return () => {
		themeListeners.delete(onStoreChange);
		if (themeListeners.size === 0 && themeObserver) {
			themeObserver.disconnect();
			themeObserver = null;
		}
	};
}

function onMarkdownClick(event: MouseEvent<HTMLDivElement>) {
	const anchor = (event.target as Element | null)?.closest?.("a[href]");
	if (!anchor) return;
	const href = anchor.getAttribute("href") ?? "";
	if (isSafeExternalUrl(href)) {
		event.preventDefault();
		void openExternal(href).catch(() => {
			/* opening externally is best-effort */
		});
	} else if (!href.startsWith("#")) {
		event.preventDefault();
	}
}

const DEFER_SETTLED_MARKDOWN_CHARS = 4000;

export const Markdown = memo(function Markdown({
	text,
	streaming,
}: {
	text: string;
	streaming?: boolean;
}) {
	const isDark = useSyncExternalStore(subscribeTheme, getThemeSnapshot) === "dark";
	const reducedMotion = useReducedMotion() ?? false;
	const smoothableRef = useRef<boolean>(Boolean(streaming) && !reducedMotion);
	// Latch at mount so a streaming message settling (true -> false) never
	// toggles deferNodesUntilVisible or resets markstream's fade memory.
	const settledAtMountRef = useRef<boolean>(!streaming);
	if (text.length > MAX_MARKDOWN_CHARS) {
		return (
			<div className="markdown-host">
				<pre className="markdown-plain">{text}</pre>
			</div>
		);
	}
	return (
		<div className="markdown-host markdown-body" onClick={onMarkdownClick}>
			<MarkdownRender
				content={text}
				final={!streaming}
				fade={!reducedMotion && !settledAtMountRef.current}
				smoothStreaming={smoothableRef.current}
				smoothStreamingOptions={SMOOTH_OPTIONS}
				isDark={isDark}
				customId={CUSTOM_RENDERER_ID}
				indexKey="tau-markdown"
				deferNodesUntilVisible={
					settledAtMountRef.current && text.length > DEFER_SETTLED_MARKDOWN_CHARS
				}
			/>
		</div>
	);
});
