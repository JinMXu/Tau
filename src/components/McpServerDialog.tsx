import { useEffect, useState } from "react";
import type { MessageCatalog } from "../i18n";
import { piMcpRemoveServer, piMcpUpsertServer, type McpServerEntry } from "../pi";
import { ChevronDownIcon, ChevronRightIcon } from "../icons";
import { ScopeSelect } from "./ScopeSelect";
import { Modal } from "./Modal";
import { Button } from "./motion/button";
import { Input } from "./motion/input";
import { Loader } from "./motion/loader";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "./motion/select";
import { Tabs, TabsList, TabsTrigger } from "./motion/tabs";

type McpTransport = "stdio" | "http";
type DialogMode = "form" | "json";

const INPUT_CLS = {
	field: "h-9 rounded-lg bg-input",
	input: "text-[13px] leading-5",
};

const MONO_INPUT_CLS = {
	field: "h-9 rounded-lg bg-input",
	input: "font-mono text-[12.5px] leading-5",
};

interface McpServerForm {
	name: string;
	scope: string;
	transport: McpTransport;
	command: string;
	argsText: string;
	cwd: string;
	envText: string;
	url: string;
	headersText: string;
	timeout: string;
}

type FormError =
	| "nameRequired"
	| "nameExists"
	| "commandRequired"
	| "urlRequired"
	| "urlInvalid"
	| "envFormat";

const BLANK_FORM: McpServerForm = {
	name: "",
	scope: "",
	transport: "stdio",
	command: "",
	argsText: "",
	cwd: "",
	envText: "",
	url: "",
	headersText: "",
	timeout: "",
};

function parseArgs(text: string): string[] {
	return text.split(/\s+/).filter((a) => a.length > 0);
}

function linesToRecord(text: string): Record<string, string> | null {
	const out: Record<string, string> = {};
	for (const line of text.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		const eq = trimmed.indexOf("=");
		if (eq <= 0) return null;
		out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
	}
	return out;
}

function recordToLines(value: unknown): string {
	if (!value || typeof value !== "object" || Array.isArray(value)) return "";
	return Object.entries(value as Record<string, unknown>)
		.filter(([, v]) => typeof v === "string")
		.map(([k, v]) => `${k}=${v}`)
		.join("\n");
}

function formFromEntry(entry: McpServerEntry, scopeProject: string | null): McpServerForm {
	const c = entry.config;
	const args = Array.isArray(c.args)
		? c.args.filter((a): a is string => typeof a === "string").join(" ")
		: "";
	const timeout =
		typeof c.timeout === "number" && c.timeout > 0
			? String(c.timeout)
			: typeof c.requestTimeoutMs === "number" && c.requestTimeoutMs > 0
				? String(Math.max(1, Math.round(c.requestTimeoutMs / 1000)))
				: "";
	return {
		name: entry.name,
		scope:
			entry.source === "pi-project" || entry.source === "shared-project"
				? (scopeProject ?? "")
				: "",
		transport: entry.transport === "http" ? "http" : "stdio",
		command: typeof c.command === "string" ? c.command : "",
		argsText: args,
		cwd: typeof c.cwd === "string" ? c.cwd : "",
		envText: recordToLines(c.env),
		url: typeof c.url === "string" ? c.url : "",
		headersText: recordToLines(c.headers),
		timeout,
	};
}

function validateForm(
	form: McpServerForm,
	existingNames: readonly string[],
	nameLocked: boolean,
): FormError | null {
	const name = form.name.trim();
	if (!name) return "nameRequired";
	if (!nameLocked && existingNames.includes(name)) return "nameExists";
	if (form.transport === "stdio") {
		if (!form.command.trim()) return "commandRequired";
	} else {
		const url = form.url.trim();
		if (!url) return "urlRequired";
		if (!/^https?:\/\//i.test(url)) return "urlInvalid";
	}
	if (linesToRecord(form.envText) === null) return "envFormat";
	if (form.transport === "http" && linesToRecord(form.headersText) === null) return "envFormat";
	return null;
}

const FORM_KEYS = [
	"command",
	"args",
	"cwd",
	"env",
	"url",
	"headers",
	"timeout",
	"requestTimeoutMs",
] as const;

function buildConfig(form: McpServerForm, editing: McpServerEntry | null): Record<string, unknown> {
	const config: Record<string, unknown> = { ...(editing?.config ?? {}) };
	for (const key of FORM_KEYS) delete config[key];
	if (form.transport === "stdio") {
		config.command = form.command.trim();
		const args = parseArgs(form.argsText);
		if (args.length) config.args = args;
		if (form.cwd.trim()) config.cwd = form.cwd.trim();
		const env = linesToRecord(form.envText);
		if (env && Object.keys(env).length) config.env = env;
	} else {
		config.url = form.url.trim();
		const headers = linesToRecord(form.headersText);
		if (headers && Object.keys(headers).length) config.headers = headers;
	}
	const timeout = Number(form.timeout.trim());
	if (Number.isFinite(timeout) && timeout > 0) config.timeout = timeout;
	return config;
}

function parseJsonServers(text: string): Record<string, Record<string, unknown>> {
	const parsed: unknown = JSON.parse(text);
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
		throw new Error("root must be an object");
	let map = parsed as Record<string, unknown>;
	if ("mcpServers" in map) {
		const inner = map.mcpServers;
		if (!inner || typeof inner !== "object" || Array.isArray(inner))
			throw new Error("mcpServers must be an object");
		map = inner as Record<string, unknown>;
	}
	const out: Record<string, Record<string, unknown>> = {};
	for (const [name, config] of Object.entries(map)) {
		if (!name.trim()) throw new Error("server name must not be empty");
		if (!config || typeof config !== "object" || Array.isArray(config))
			throw new Error(`server "${name}" must be an object`);
		out[name.trim()] = config as Record<string, unknown>;
	}
	if (Object.keys(out).length === 0) throw new Error("no servers defined");
	return out;
}

function errorText(t: MessageCatalog, code: FormError): string {
	switch (code) {
		case "nameRequired":
			return t.settings.mcpErrNameRequired;
		case "nameExists":
			return t.settings.mcpErrNameExists;
		case "commandRequired":
			return t.settings.mcpErrCommandRequired;
		case "urlRequired":
			return t.settings.mcpErrUrlRequired;
		case "urlInvalid":
			return t.settings.mcpErrUrlInvalid;
		case "envFormat":
			return t.settings.mcpErrEnvFormat;
	}
}

export function McpServerDialog({
	open,
	editing,
	existingNames,
	projects,
	scopeProject,
	t,
	onClose,
	onSaved,
	onError,
	onChanged,
}: {
	open: boolean;
	editing: McpServerEntry | null;
	existingNames: readonly string[];
	projects: readonly string[];
	scopeProject: string | null;
	t: MessageCatalog;
	onClose: () => void;
	onSaved: (msg: string) => void;
	onError: (msg: string) => void;
	onChanged: () => void;
}) {
	const [mode, setMode] = useState<DialogMode>("form");
	const [form, setForm] = useState<McpServerForm>(BLANK_FORM);
	const [jsonText, setJsonText] = useState("");
	const [showEnv, setShowEnv] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		if (!open) return;
		setError(null);
		setBusy(false);
		setMode("form");
		if (editing) {
			const f = formFromEntry(editing, scopeProject);
			setForm(f);
			setShowEnv(Boolean(f.envText || f.headersText));
			setJsonText(JSON.stringify({ [editing.name]: editing.config }, null, 2));
		} else {
			setForm({ ...BLANK_FORM, scope: scopeProject ?? "" });
			setShowEnv(false);
			setJsonText(JSON.stringify({ "my-mcp-server": { command: "npx", args: [] } }, null, 2));
		}
	}, [open, editing, scopeProject]);

	if (!open) return null;

	const nameLocked = editing !== null;
	const patch = (p: Partial<McpServerForm>) => setForm((prev) => ({ ...prev, ...p }));

	const handleModeChange = (next: DialogMode) => {
		if (next === "json") {
			const name = form.name.trim() || "my-mcp-server";
			setJsonText(JSON.stringify({ [name]: buildConfig(form, editing) }, null, 2));
		}
		setMode(next);
		setError(null);
	};

	const saveForm = async (): Promise<string | null> => {
		const code = validateForm(form, existingNames, nameLocked);
		if (code) {
			setError(errorText(t, code));
			return null;
		}
		const name = form.name.trim();
		const config = buildConfig(form, editing);
		await piMcpUpsertServer(form.scope ? "project" : "global", form.scope || null, name, config);
		return name;
	};

	const saveJson = async (): Promise<string | null> => {
		let servers: Record<string, Record<string, unknown>>;
		try {
			servers = parseJsonServers(jsonText);
		} catch (e) {
			setError(
				t.settings.mcpJsonInvalid.replace("{error}", e instanceof Error ? e.message : String(e)),
			);
			return null;
		}
		const scope = form.scope ? "project" : "global";
		const project = form.scope || null;
		for (const [name, config] of Object.entries(servers)) {
			await piMcpUpsertServer(scope, project, name, config);
		}
		if (editing && !(editing.name in servers)) {
			await piMcpRemoveServer(
				editing.source === "pi-project" || editing.source === "shared-project"
					? "project"
					: "global",
				scopeProject,
				editing.name,
			);
		}
		return Object.keys(servers).join(", ");
	};

	const save = async () => {
		setBusy(true);
		setError(null);
		try {
			const saved = mode === "form" ? await saveForm() : await saveJson();
			if (saved === null) return;
			onChanged();
			onSaved(t.settings.mcpSaved.replace("{name}", saved));
			onClose();
		} catch (e) {
			onError(String(e));
		} finally {
			setBusy(false);
		}
	};

	return (
		<Modal
			open
			onClose={onClose}
			title={nameLocked ? t.settings.mcpTitleEdit : t.settings.mcpTitleAdd}
			closeLabel={t.app.close}
			className="custom-provider-dialog"
			headerActions={
				<Tabs value={mode} onValueChange={handleModeChange} variant="segment">
					<TabsList className="border border-border bg-secondary/60 p-0.5">
						<TabsTrigger value="form" className="px-2.5 py-1 text-xs">
							{t.settings.mcpFormTab}
						</TabsTrigger>
						<TabsTrigger value="json" className="px-2.5 py-1 text-xs">
							{t.settings.mcpJsonTab}
						</TabsTrigger>
					</TabsList>
				</Tabs>
			}
		>
			<div className="cp-field">
				<label className="cp-label">{t.settings.mcpScope}</label>
				<ScopeSelect
					value={form.scope}
					options={projects}
					disabled={nameLocked}
					fullWidth
					t={t}
					onChange={(v) => patch({ scope: v })}
				/>
			</div>

			{mode === "form" ? (
				<>
					<div className="cp-grid">
						<div className="cp-field">
							<label className="cp-label">{t.settings.mcpName}</label>
							<Input
								classNames={INPUT_CLS}
								value={form.name}
								disabled={nameLocked}
								placeholder="my-mcp-server"
								spellCheck={false}
								onChange={(v) => patch({ name: v })}
							/>
							{!nameLocked && <p className="cp-note">{t.settings.mcpNameHint}</p>}
						</div>
						<div className="cp-field">
							<label className="cp-label">{t.settings.mcpTransport}</label>
							<Select
								value={form.transport}
								onValueChange={(v) => patch({ transport: v as McpTransport })}
							>
								<SelectTrigger className="h-9 rounded-lg bg-input px-3 py-1.5 text-[13px]">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="stdio" className="text-[13px]">
										{t.settings.mcpTransportStdio}
									</SelectItem>
									<SelectItem value="http" className="text-[13px]">
										{t.settings.mcpTransportHttp}
									</SelectItem>
								</SelectContent>
							</Select>
						</div>
					</div>

					{form.transport === "stdio" ? (
						<>
							<div className="cp-field">
								<label className="cp-label">{t.settings.mcpCommand}</label>
								<Input
									classNames={MONO_INPUT_CLS}
									value={form.command}
									placeholder="npx"
									spellCheck={false}
									onChange={(v) => patch({ command: v })}
								/>
							</div>
							<div className="cp-field">
								<label className="cp-label">{t.settings.mcpArgs}</label>
								<Input
									classNames={MONO_INPUT_CLS}
									value={form.argsText}
									placeholder={t.settings.mcpArgsPlaceholder}
									spellCheck={false}
									onChange={(v) => patch({ argsText: v })}
								/>
							</div>
						</>
					) : (
						<div className="cp-field">
							<label className="cp-label">{t.settings.mcpUrl}</label>
							<Input
								classNames={MONO_INPUT_CLS}
								value={form.url}
								placeholder="https://example.com/mcp"
								spellCheck={false}
								onChange={(v) => patch({ url: v })}
							/>
						</div>
					)}

					<div className="cp-field">
						<label className="cp-label">{t.settings.mcpTimeout}</label>
						<Input
							classNames={MONO_INPUT_CLS}
							type="number"
							min={1}
							value={form.timeout}
							placeholder="60"
							onChange={(v) => patch({ timeout: v })}
						/>
					</div>

					<button className="mcp-collapsible" onClick={() => setShowEnv((v) => !v)}>
						{showEnv ? <ChevronDownIcon size={13} /> : <ChevronRightIcon size={13} />}
						<span>
							{form.transport === "stdio"
								? t.settings.mcpEnvOptional
								: t.settings.mcpHeadersOptional}
						</span>
					</button>
					{showEnv && (
						<div className="cp-field">
							<textarea
								className="compact-textarea mono"
								rows={3}
								value={form.transport === "stdio" ? form.envText : form.headersText}
								placeholder={form.transport === "stdio" ? "API_KEY=…" : "Authorization=Bearer …"}
								spellCheck={false}
								onChange={(e) =>
									patch(
										form.transport === "stdio"
											? { envText: e.target.value }
											: { headersText: e.target.value },
									)
								}
							/>
						</div>
					)}
				</>
			) : (
				<div className="cp-field">
					<textarea
						className="compact-textarea mono mcp-json-editor"
						rows={12}
						value={jsonText}
						spellCheck={false}
						onChange={(e) => setJsonText(e.target.value)}
					/>
					<p className="cp-note">{t.settings.mcpJsonHint}</p>
				</div>
			)}

			{error && <div className="error-banner">{error}</div>}

			<div className="extension-dialog-actions">
				<Button variant="secondary" size="sm" className="rounded-lg" onClick={onClose} disabled={busy}>
					{t.app.cancel}
				</Button>
				<Button
					variant="primary"
					size="sm"
					className="rounded-lg"
					disabled={busy}
					onClick={() => void save()}
				>
					{busy && <Loader variant="spinner" size={12} className="text-primary-foreground" />}
					{t.settings.saveKey}
				</Button>
			</div>
		</Modal>
	);
}
