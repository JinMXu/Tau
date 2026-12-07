"use client";

import {
  type CSSProperties,
  Fragment,
  useEffect,
  useState,
} from "react";
import {
	createHighlighterCore,
	type HighlighterCore,
	type LanguageRegistration,
} from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import { cn } from "@/lib/utils";

export type AgentCodeLanguage = string;

const LANGUAGE_ALIASES: Record<string, string> = {
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  powershell: "powershell",
  ps1: "powershell",
  py: "python",
  rs: "rust",
  yml: "yaml",
  md: "markdown",
  htm: "html",
  cs: "csharp",
  "c++": "cpp",
  "c#": "csharp",
  rb: "ruby",
  kt: "kotlin",
  dockerfile: "docker",
  plaintext: "text",
  txt: "text",
  plain: "text",
};

const LANG_LOADERS: Record<string, () => Promise<{ default: LanguageRegistration[] }>> = {
	bash: () => import("shiki/langs/bash.mjs"),
	shellscript: () => import("shiki/langs/shellscript.mjs"),
	typescript: () => import("shiki/langs/typescript.mjs"),
	tsx: () => import("shiki/langs/tsx.mjs"),
	javascript: () => import("shiki/langs/javascript.mjs"),
	jsx: () => import("shiki/langs/jsx.mjs"),
	json: () => import("shiki/langs/json.mjs"),
	jsonc: () => import("shiki/langs/jsonc.mjs"),
	rust: () => import("shiki/langs/rust.mjs"),
	python: () => import("shiki/langs/python.mjs"),
	go: () => import("shiki/langs/go.mjs"),
	java: () => import("shiki/langs/java.mjs"),
	kotlin: () => import("shiki/langs/kotlin.mjs"),
	swift: () => import("shiki/langs/swift.mjs"),
	c: () => import("shiki/langs/c.mjs"),
	cpp: () => import("shiki/langs/cpp.mjs"),
	csharp: () => import("shiki/langs/csharp.mjs"),
	ruby: () => import("shiki/langs/ruby.mjs"),
	php: () => import("shiki/langs/php.mjs"),
	css: () => import("shiki/langs/css.mjs"),
	scss: () => import("shiki/langs/scss.mjs"),
	less: () => import("shiki/langs/less.mjs"),
	html: () => import("shiki/langs/html.mjs"),
	xml: () => import("shiki/langs/xml.mjs"),
	markdown: () => import("shiki/langs/markdown.mjs"),
	mdx: () => import("shiki/langs/mdx.mjs"),
	sql: () => import("shiki/langs/sql.mjs"),
	yaml: () => import("shiki/langs/yaml.mjs"),
	toml: () => import("shiki/langs/toml.mjs"),
	ini: () => import("shiki/langs/ini.mjs"),
	powershell: () => import("shiki/langs/powershell.mjs"),
	makefile: () => import("shiki/langs/makefile.mjs"),
	docker: () => import("shiki/langs/docker.mjs"),
	vue: () => import("shiki/langs/vue.mjs"),
	svelte: () => import("shiki/langs/svelte.mjs"),
	diff: () => import("shiki/langs/diff.mjs"),
};

const PRELOADED_LANG_IDS = ["bash", "diff", "json", "tsx", "typescript"] as const;

const EXT_TO_LANGUAGE: Record<string, string> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  json: "json",
  jsonc: "jsonc",
  md: "markdown",
  mdx: "mdx",
  css: "css",
  scss: "scss",
  less: "less",
  html: "html",
  htm: "html",
  xml: "xml",
  svg: "xml",
  php: "php",
  blade: "blade",
  py: "python",
  rs: "rust",
  go: "go",
  java: "java",
  kt: "kotlin",
  swift: "swift",
  c: "c",
  h: "c",
  cpp: "cpp",
  cc: "cpp",
  hpp: "cpp",
  cs: "csharp",
  rb: "ruby",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  ps1: "powershell",
  sql: "sql",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  ini: "ini",
  vue: "vue",
  svelte: "svelte",
  diff: "diff",
  patch: "diff",
};

export function normalizeCodeLanguage(lang?: string): string {
  const raw = (lang ?? "").trim().toLowerCase().split(/\s+/)[0] ?? "";
  if (!raw) return "text";
  return LANGUAGE_ALIASES[raw] ?? raw;
}

export function languageFromPath(filePath: string): string {
  const base = filePath.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (base === "dockerfile") return "docker";
  if (base.endsWith(".blade.php")) return "blade";
  const dot = base.lastIndexOf(".");
  if (dot < 0) return "text";
  return EXT_TO_LANGUAGE[base.slice(dot + 1)] ?? "text";
}

export interface AgentCodeToken {
  content: string;
  offset: number;
  light?: string;
  dark?: string;
}

export type AgentCodeTokenLines = AgentCodeToken[][];

export interface AgentCodeProps {
  code: string;
  language?: AgentCodeLanguage;
  className?: string;
  /** True while this content is still growing (a tool call whose args are
   *  streaming in, or a result being appended to). Highlighting is deferred
   *  until it settles — see useAgentCodeTokens. */
  streaming?: boolean;
}

export interface AgentCodeLineProps {
  code: string;
  tokens?: AgentCodeToken[];
  className?: string;
}

const LIGHT_THEME = "github-light-high-contrast";
const DARK_THEME = "github-dark-high-contrast";
let agentCodeHighlighter: Promise<HighlighterCore> | null = null;
// Bounded LRU: a long session highlights hundreds of distinct outputs (and a
// streaming output highlights every intermediate prefix), so an unbounded
// cache would grow without limit.
const TOKEN_CACHE_MAX = 200;
const tokenCache = new Map<string, AgentCodeTokenLines>();

function tokenCacheGet(key: string): AgentCodeTokenLines | undefined {
  const lines = tokenCache.get(key);
  if (lines !== undefined) {
    // Refresh recency (Map iteration order = insertion order).
    tokenCache.delete(key);
    tokenCache.set(key, lines);
  }
  return lines;
}

function tokenCacheSet(key: string, lines: AgentCodeTokenLines) {
  tokenCache.delete(key);
  tokenCache.set(key, lines);
  if (tokenCache.size > TOKEN_CACHE_MAX) {
    const oldest = tokenCache.keys().next().value;
    if (oldest !== undefined) tokenCache.delete(oldest);
  }
}

const failedLangs = new Set<string>();
const pendingLangLoads = new Map<string, Promise<boolean>>();

function getAgentCodeHighlighter() {
  if (!agentCodeHighlighter) {
    agentCodeHighlighter = Promise.all([
      import("shiki/themes/github-light-high-contrast.mjs"),
      import("shiki/themes/github-dark-high-contrast.mjs"),
      ...PRELOADED_LANG_IDS.map((id) => LANG_LOADERS[id]()),
    ]).then(([lightTheme, darkTheme, ...langs]) =>
      createHighlighterCore({
        themes: [lightTheme.default, darkTheme.default],
        langs: langs.flatMap((m) => m.default),
        engine: createJavaScriptRegexEngine(),
      }),
    );
  }
  return agentCodeHighlighter;
}

async function ensureLanguageLoaded(highlighter: HighlighterCore, lang: string): Promise<string> {
  if (!lang || lang === "text" || failedLangs.has(lang)) return "text";
  if (highlighter.getLoadedLanguages().includes(lang)) return lang;
  const loader = LANG_LOADERS[lang];
  if (!loader) {
    failedLangs.add(lang);
    return "text";
  }
  let pending = pendingLangLoads.get(lang);
  if (!pending) {
    pending = loader()
      .then((mod) => highlighter.loadLanguage(...mod.default))
      .then(() => true)
      .catch(() => {
        failedLangs.add(lang);
        return false;
      })
      .finally(() => {
        pendingLangLoads.delete(lang);
      });
    pendingLangLoads.set(lang, pending);
  }
  const ok = await pending;
  return ok ? lang : "text";
}

function tokenCacheKey(code: string, language: AgentCodeLanguage) {
  return `${language}\u0000${code}`;
}

export function useAgentCodeTokens(
  code: string,
  language: AgentCodeLanguage,
  streaming = false,
) {
  const normalizedLang = normalizeCodeLanguage(language);
  const key = tokenCacheKey(code, normalizedLang);
  // Sync read at mount so a remounted block (search bypass, scroll window)
  // paints highlighted on the first frame; recency refresh happens in the
  // effect below.
  const cached = tokenCache.get(key);
  const [result, setResult] = useState<{
    key: string;
    code: string;
    language: AgentCodeLanguage;
    lines: AgentCodeTokenLines;
  } | null>(cached ? { key, code, language: normalizedLang, lines: cached } : null);

  useEffect(() => {
    // A growing tool call streams a new (longer) `code` on every delta frame,
    // so every frame is a cache miss and schedules a full shiki highlight of
    // the whole growing text — and each intermediate result evicts useful LRU
    // entries. Render plain text while it grows, then highlight once when it
    // settles.
    if (streaming || normalizedLang === "text") return;
    const current = tokenCacheGet(key);
    if (current) {
      setResult({ key, code, language: normalizedLang, lines: current });
      return;
    }

    let cancelled = false;
    getAgentCodeHighlighter().then(async (highlighter) => {
      if (cancelled) return;
      const resolvedLang = await ensureLanguageLoaded(highlighter, normalizedLang);
      if (cancelled || resolvedLang === "text") return;
      const lines = highlighter
        .codeToTokensWithThemes(code, {
          lang: resolvedLang,
          themes: {
            light: LIGHT_THEME,
            dark: DARK_THEME,
          },
        })
        .map((line) =>
          line.map((token) => ({
            content: token.content,
            offset: token.offset,
            light: token.variants.light?.color,
            dark: token.variants.dark?.color,
          })),
        );
      tokenCacheSet(key, lines);
      setResult({ key, code, language: normalizedLang, lines });
    });
    return () => {
      cancelled = true;
    };
  }, [code, key, normalizedLang, streaming]);

  if (result?.key === key) return result.lines;
  // Reuse the previous highlight while the code only grew (a settled call
  // whose output is being appended to). Skipped while streaming: returning
  // tokens measured for a shorter string would mis-render the longer one.
  if (!streaming && result?.language === normalizedLang && code.startsWith(result.code)) {
    return result.lines;
  }
  return null;
}

export function AgentCodeLine({
  code,
  tokens,
  className,
}: AgentCodeLineProps) {
  return (
    <span className={className}>
      {tokens
        ? tokens.map((token) => (
            <span
              key={`${token.offset}-${token.content}`}
              style={
                {
                  "--agent-code-light": token.light ?? "currentColor",
                  "--agent-code-dark": token.dark ?? token.light ?? "currentColor",
                } as CSSProperties
              }
              className="text-[var(--agent-code-light)] dark:text-[var(--agent-code-dark)]"
            >
              {token.content}
            </span>
          ))
        : code}
    </span>
  );
}

export function AgentCode({
  code,
  language = "bash",
  className,
  streaming = false,
}: AgentCodeProps) {
  const tokens = useAgentCodeTokens(code, language, streaming);
  let offset = 0;
  const lines = code.split("\n").map((content) => {
    const line = { content, offset };
    offset += content.length + 1;
    return line;
  });

  return (
    <pre
      className={cn(
        "m-0 overflow-x-auto whitespace-pre font-mono text-xs leading-5 text-foreground/85",
        className,
      )}
    >
      <code>
        {lines.map((line, index) => (
          <Fragment key={line.offset}>
            <AgentCodeLine code={line.content} tokens={tokens?.[index]} />
            {index < lines.length - 1 ? "\n" : null}
          </Fragment>
        ))}
      </code>
    </pre>
  );
}
