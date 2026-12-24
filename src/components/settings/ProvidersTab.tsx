import { useCallback, useEffect, useState } from "react";
import type { MessageCatalog } from "../../i18n";
import { PlusIcon } from "../../icons";
import {
	authRemove,
	authSetKey,
	authStatus,
	piCustomProviders,
	piProviderModelOverrideRemove,
	piProviderModelRemove,
	piProviderModels,
	piProviders,
	piRemoveCustomProvider,
	type AuthProviderStatus,
	type CustomProviderEntry,
	type PiProviderModel,
} from "../../pi";
import { ConfirmDialog } from "../ConfirmDialog";
import { CustomProviderDialog } from "../CustomProviderDialog";
import { Input } from "../motion/input";
import { Loader } from "../motion/loader";
import { OAuthDialog } from "../OAuthDialog";
import { ProviderModelDialog } from "../ProviderModelDialog";
import { Btn } from "./shared";

/** Display labels for pi's built-in provider catalog (pi-ai `providers/data`). */
const PROVIDER_LABELS: Record<string, string> = {
	"amazon-bedrock": "Amazon Bedrock",
	"ant-ling": "Ant Ling",
	anthropic: "Anthropic (Claude)",
	azure: "Azure OpenAI",
	"azure-openai-responses": "Azure OpenAI",
	baseten: "Baseten",
	cerebras: "Cerebras",
	"cloudflare-ai-gateway": "Cloudflare AI Gateway",
	"cloudflare-workers-ai": "Cloudflare Workers AI",
	deepseek: "DeepSeek",
	fireworks: "Fireworks AI",
	"github-copilot": "GitHub Copilot",
	"google-vertex": "Google Vertex AI",
	google: "Google Gemini",
	"google-ai-ultra": "Google AI Ultra",
	groq: "Groq",
	huggingface: "Hugging Face",
	"kimi-coding": "Kimi",
	meta: "Meta",
	"minimax-cn": "MiniMax (CN)",
	minimax: "MiniMax",
	mistral: "Mistral",
	"moonshotai-cn": "Moonshot AI (CN)",
	moonshotai: "Moonshot AI",
	nvidia: "NVIDIA NIM",
	"openai-codex": "OpenAI Codex",
	openai: "OpenAI",
	"opencode-go": "OpenCode Go",
	opencode: "OpenCode",
	openrouter: "OpenRouter",
	"qwen-token-plan-cn": "Qwen Token Plan (CN)",
	"qwen-token-plan-individual-cn": "Qwen Token Plan (Individual CN)",
	"qwen-token-plan-individual": "Qwen Token Plan (Individual)",
	"qwen-token-plan": "Qwen Token Plan",
	radius: "Radius",
	together: "Together AI",
	typesafe: "TypeSafe",
	"vercel-ai-gateway": "Vercel AI Gateway",
	xai: "xAI (Grok)",
	"xiaomi-token-plan-ams": "Xiaomi Token Plan (AMS)",
	"xiaomi-token-plan-cn": "Xiaomi Token Plan (CN)",
	"xiaomi-token-plan-sgp": "Xiaomi Token Plan (SGP)",
	xiaomi: "Xiaomi MiMo",
	"zai-coding-cn": "ZAI Coding (CN)",
	zai: "ZAI",
};

const FALLBACK_PROVIDER_IDS = Object.keys(PROVIDER_LABELS);

const FALLBACK_OAUTH_IDS = new Set([
	"anthropic",
	"github-copilot",
	"google-ai-ultra",
	"kimi-coding",
	"meta",
	"openai",
	"openai-codex",
	"openrouter",
	"radius",
	"xai",
]);

function providerLabel(id: string): string {
	return (
		PROVIDER_LABELS[id] ??
		id
			.split(/[-_]/)
			.map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
			.join(" ")
	);
}

function ProviderModels({
	t,
	provider,
	providerLabel: label,
	onSaved,
	onError,
	onChanged,
}: {
	t: MessageCatalog;
	provider: string;
	providerLabel: string;
	onSaved: (msg: string) => void;
	onError: (msg: string) => void;
	onChanged: () => void;
}) {
	const [models, setModels] = useState<PiProviderModel[] | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [dialog, setDialog] = useState<{
		mode: "add-custom" | "edit-custom" | "edit-override";
		initial?: PiProviderModel;
	} | null>(null);
	const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
	const [confirmReset, setConfirmReset] = useState<string | null>(null);

	const load = useCallback(() => {
		piProviderModels(provider)
			.then((list) => {
				setLoadError(null);
				setModels(list);
			})
			.catch((e) => setLoadError(String(e)));
	}, [provider]);
	useEffect(() => {
		load();
	}, [load]);

	useEffect(() => {
		if (!confirmDelete && !confirmReset) return;
		const timer = window.setTimeout(() => {
			setConfirmDelete(null);
			setConfirmReset(null);
		}, 3000);
		return () => window.clearTimeout(timer);
	}, [confirmDelete, confirmReset]);

	const removeModel = async (m: PiProviderModel) => {
		if (confirmDelete !== m.id) {
			setConfirmDelete(m.id);
			return;
		}
		setConfirmDelete(null);
		try {
			await piProviderModelRemove(provider, m.id);
			load();
			onChanged();
			onSaved(t.settings.modelDeleted);
		} catch (e) {
			onError(String(e));
		}
	};

	const resetOverride = async (m: PiProviderModel) => {
		if (confirmReset !== m.id) {
			setConfirmReset(m.id);
			return;
		}
		setConfirmReset(null);
		try {
			await piProviderModelOverrideRemove(provider, m.id);
			load();
			onChanged();
			onSaved(t.settings.modelReset);
		} catch (e) {
			onError(String(e));
		}
	};

	const renderRow = (m: PiProviderModel) => (
		<div className="pm-row" key={m.id}>
			<span className="pm-id mono" title={m.id}>
				{m.id}
			</span>
			{m.name !== m.id && (
				<span className="pm-name" title={m.name}>
					{m.name}
				</span>
			)}
			{m.contextWindow > 0 && <span className="pm-meta">{m.contextWindow}</span>}
			{m.reasoning && <span className="pm-pill">{t.settings.cpReasoning}</span>}
			{m.image && <span className="pm-pill">{t.settings.cpImage}</span>}
			{m.overridden && <span className="pm-pill modified">{t.settings.modelModified}</span>}
			<span className="pm-actions">
				<Btn
					small
					onClick={() =>
						setDialog({ mode: m.custom ? "edit-custom" : "edit-override", initial: m })
					}
				>
					{t.settings.editModel}
				</Btn>
				{m.custom ? (
					<Btn
						kind={confirmDelete === m.id ? "danger" : "secondary"}
						small
						onClick={() => void removeModel(m)}
					>
						{confirmDelete === m.id ? t.settings.deleteProviderConfirm : t.settings.deleteProvider}
					</Btn>
				) : (
					m.overridden && (
						<Btn
							kind={confirmReset === m.id ? "danger" : "secondary"}
							small
							onClick={() => void resetOverride(m)}
						>
							{confirmReset === m.id ? t.settings.resetModelConfirm : t.settings.resetModel}
						</Btn>
					)
				)}
			</span>
		</div>
	);

	if (loadError) return <div className="provider-models error-banner">{loadError}</div>;
	if (models === null) {
		return (
			<div className="provider-models settings-loading">
				<Loader variant="spinner" size={14} />
				<span>{t.settings.loading}</span>
			</div>
		);
	}

	const builtin = models.filter((m) => !m.custom);
	const custom = models.filter((m) => m.custom);

	return (
		<div className="provider-models">
			{builtin.length > 0 && (
				<>
					<p className="settings-hint">{t.settings.builtinModelsHint}</p>
					{builtin.map(renderRow)}
				</>
			)}
			{custom.length > 0 && (
				<>
					<p className="settings-hint">{t.settings.customModelsHint}</p>
					{custom.map(renderRow)}
				</>
			)}
			<div className="pm-footer">
				<Btn small onClick={() => setDialog({ mode: "add-custom" })}>
					<PlusIcon size={12} /> {t.settings.cpAddModel}
				</Btn>
			</div>
			{dialog && (
				<ProviderModelDialog
					t={t}
					provider={provider}
					providerLabel={label}
					mode={dialog.mode}
					initial={dialog.initial}
					onClose={() => setDialog(null)}
					onSaved={(msg) => {
						load();
						onChanged();
						onSaved(msg);
					}}
					onError={onError}
				/>
			)}
		</div>
	);
}

function ProviderRow({
	provider,
	label,
	status,
	oauth,
	onSaved,
	onError,
	onAuthChanged,
	onOAuthLogin,
	onModelsChanged,
	t,
}: {
	provider: string;
	label: string;
	status: AuthProviderStatus | undefined;
	oauth: boolean;
	onSaved: (msg: string) => void;
	onError: (msg: string) => void;
	onAuthChanged: () => void;
	onOAuthLogin: () => void;
	onModelsChanged: () => void;
	t: MessageCatalog;
}) {
	const [editing, setEditing] = useState(false);
	const [key, setKey] = useState("");
	const [busy, setBusy] = useState(false);
	const [confirmReplaceOAuth, setConfirmReplaceOAuth] = useState(false);
	const [panel, setPanel] = useState<"models" | null>(null);
	const configured = Boolean(status?.hasKey);

	const togglePanel = (p: "models") => {
		setEditing(false);
		setPanel((cur) => (cur === p ? null : p));
	};

	const commitSave = async () => {
		if (!key.trim()) return;
		setBusy(true);
		try {
			await authSetKey(provider, key.trim());
			setKey("");
			setEditing(false);
			onAuthChanged();
			onSaved(t.settings.keySaved);
		} catch (e) {
			onError(String(e));
		} finally {
			setBusy(false);
		}
	};

	const save = () => {
		if (!key.trim()) return;
		if (configured && status?.kind === "oauth") {
			setConfirmReplaceOAuth(true);
			return;
		}
		void commitSave();
	};

	const clear = async () => {
		setBusy(true);
		try {
			await authRemove(provider);
			setEditing(false);
			onAuthChanged();
			onSaved(t.settings.keyRemoved);
		} catch (e) {
			onError(String(e));
		} finally {
			setBusy(false);
		}
	};

	return (
		<li className="provider-row">
			{confirmReplaceOAuth && (
				<ConfirmDialog
					t={t}
					state={{
						title: t.settings.oauthReplaceTitle,
						body: t.settings.oauthReplaceBody.replace("{provider}", label),
						confirmLabel: t.settings.oauthReplaceConfirm,
						onConfirm: () => void commitSave(),
					}}
					onClose={() => setConfirmReplaceOAuth(false)}
				/>
			)}
			<div className="provider-info">
				<span className="provider-name">{label}</span>
				<span className={`provider-status ${configured ? "ok" : ""}`}>
					{configured
						? status?.kind === "oauth"
							? t.settings.providerConfiguredOAuth
							: t.settings.providerConfigured
						: t.settings.providerNotConfigured}
				</span>
			</div>
			{editing ? (
				<div className="provider-edit">
					<Input
						type="password"
						autoFocus
						className="flex-1 min-w-[160px]"
						classNames={{ field: "h-8" }}
						value={key}
						placeholder={t.settings.apiKey}
						onChange={setKey}
						onKeyDown={(e) => {
							if (e.key === "Enter") void save();
							if (e.key === "Escape") setEditing(false);
						}}
					/>
					<Btn kind="primary" small disabled={busy || !key.trim()} onClick={() => void save()}>
						{t.settings.saveKey}
					</Btn>
					<Btn small onClick={() => setEditing(false)}>
						{t.app.cancel}
					</Btn>
					{configured && (
						<Btn kind="danger" small disabled={busy} onClick={() => void clear()}>
							{t.settings.clearKey}
						</Btn>
					)}
				</div>
			) : (
				<div className="provider-actions">
					<Btn small onClick={() => togglePanel("models")}>
						{t.settings.providerModels}
					</Btn>
					<Btn
						small
						onClick={() => {
							setPanel(null);
							setEditing(true);
						}}
					>
						{configured ? t.settings.apiKey : t.settings.saveKey}
					</Btn>
					{oauth && (
						<Btn small onClick={onOAuthLogin}>
							{t.settings.oauthLogin}
						</Btn>
					)}
				</div>
			)}
			{panel === "models" && (
				<ProviderModels
					t={t}
					provider={provider}
					providerLabel={label}
					onSaved={onSaved}
					onError={onError}
					onChanged={onModelsChanged}
				/>
			)}
		</li>
	);
}

export function ProvidersTab({
	t,
	onNotify,
	onNotifyError,
	onCustomProvidersChanged,
}: {
	t: MessageCatalog;
	onNotify: (msg: string) => void;
	onNotifyError: (msg: string) => void;
	onCustomProvidersChanged?: () => void;
}) {
	const [auth, setAuth] = useState<AuthProviderStatus[]>([]);
	const [providerIds, setProviderIds] = useState<string[] | null>(null);
	const [oauthFlags, setOauthFlags] = useState<Record<string, boolean>>({});
	const [customProviders, setCustomProviders] = useState<CustomProviderEntry[]>([]);
	const [cpDialogOpen, setCpDialogOpen] = useState(false);
	const [cpEditing, setCpEditing] = useState<CustomProviderEntry | null>(null);
	const [cpConfirmDelete, setCpConfirmDelete] = useState<string | null>(null);
	const [oauthLoginProvider, setOauthLoginProvider] = useState<string | null>(null);

	const refreshProviders = useCallback(() => {
		piProviders()
			.then((list) => {
				const flags: Record<string, boolean> = {};
				for (const p of list) flags[p.id] = p.oauth;
				if (list.some((p) => p.known)) {
					setProviderIds(list.map((p) => p.id));
				} else {
					for (const id of FALLBACK_PROVIDER_IDS) {
						if (!(id in flags)) flags[id] = FALLBACK_OAUTH_IDS.has(id);
					}
					setProviderIds([...new Set([...FALLBACK_PROVIDER_IDS, ...list.map((p) => p.id)])]);
				}
				setOauthFlags(flags);
			})
			.catch(() => {
				setProviderIds(FALLBACK_PROVIDER_IDS);
				setOauthFlags(
					Object.fromEntries(FALLBACK_PROVIDER_IDS.map((id) => [id, FALLBACK_OAUTH_IDS.has(id)])),
				);
			});
	}, []);
	useEffect(() => {
		refreshProviders();
	}, [refreshProviders]);

	const refreshAuth = useCallback(() => {
		authStatus()
			.then(setAuth)
			.catch(() => setAuth([]));
	}, []);
	useEffect(() => {
		refreshAuth();
	}, [refreshAuth]);

	const refreshCustomProviders = useCallback(() => {
		piCustomProviders()
			.then(setCustomProviders)
			.catch(() => setCustomProviders([]));
	}, []);
	useEffect(() => {
		refreshCustomProviders();
	}, [refreshCustomProviders]);

	useEffect(() => {
		if (!cpConfirmDelete) return;
		const timer = window.setTimeout(() => setCpConfirmDelete(null), 3000);
		return () => window.clearTimeout(timer);
	}, [cpConfirmDelete]);

	const onProvidersChanged = useCallback(() => {
		refreshProviders();
		refreshCustomProviders();
		refreshAuth();
		onCustomProvidersChanged?.();
	}, [refreshProviders, refreshCustomProviders, refreshAuth, onCustomProvidersChanged]);

	const onModelsChanged = useCallback(() => {
		onCustomProvidersChanged?.();
	}, [onCustomProvidersChanged]);

	const deleteCustomProvider = async (entry: CustomProviderEntry) => {
		if (cpConfirmDelete !== entry.id) {
			setCpConfirmDelete(entry.id);
			return;
		}
		setCpConfirmDelete(null);
		try {
			await piRemoveCustomProvider(entry.id);
			await authRemove(entry.id).catch(() => {});
			onProvidersChanged();
			onNotify(t.settings.providerDeleted.replace("{id}", entry.id));
		} catch (e) {
			onNotifyError(String(e));
		}
	};

	const providers = providerIds ?? FALLBACK_PROVIDER_IDS;
	const customIds = new Set(customProviders.map((c) => c.id));
	const builtinIds = providers.filter((id) => !customIds.has(id));
	const byConfigThenName = (a: string, b: string) => {
		const ac = auth.find((x) => x.provider === a)?.hasKey ? 0 : 1;
		const bc = auth.find((x) => x.provider === b)?.hasKey ? 0 : 1;
		if (ac !== bc) return ac - bc;
		return providerLabel(a).localeCompare(providerLabel(b));
	};
	const oauthProviderIds = builtinIds.filter((id) => oauthFlags[id]).sort(byConfigThenName);
	const apiKeyProviderIds = builtinIds.filter((id) => !oauthFlags[id]).sort(byConfigThenName);

	const renderProviderRow = (id: string) => (
		<ProviderRow
			key={id}
			provider={id}
			label={providerLabel(id)}
			status={auth.find((a) => a.provider === id)}
			oauth={Boolean(oauthFlags[id])}
			onSaved={onNotify}
			onError={onNotifyError}
			onAuthChanged={refreshAuth}
			onOAuthLogin={() => setOauthLoginProvider(id)}
			onModelsChanged={onModelsChanged}
			t={t}
		/>
	);

	return (
		<section className="settings-section">
			<h3>{t.settings.providers}</h3>
			<p className="settings-hint">{t.settings.providersHint}</p>

			<div className="settings-section-title-row">
				<h4 className="settings-sub">{t.settings.customProviders}</h4>
				<Btn
					small
					onClick={() => {
						setCpEditing(null);
						setCpDialogOpen(true);
					}}
				>
					<PlusIcon size={12} /> {t.settings.addProvider}
				</Btn>
			</div>
			<p className="settings-hint">{t.settings.customProvidersHint}</p>
			{customProviders.length === 0 ? (
				<p className="settings-hint">{t.settings.customProviderEmpty}</p>
			) : (
				<ul className="provider-list">
					{customProviders.map((entry) => {
						const configured = auth.find((a) => a.provider === entry.id)?.hasKey;
						const modelCount = Array.isArray(entry.config.models) ? entry.config.models.length : 0;
						return (
							<li className="provider-row" key={entry.id}>
								<div className="provider-info">
									<span className="provider-name">{entry.id}</span>
									<span className={`provider-status ${configured ? "ok" : ""}`}>
										{configured
											? t.settings.providerConfigured
											: t.settings.providerNotConfigured}
									</span>
									<span className="provider-status">
										{t.settings.modelCount.replace("{count}", String(modelCount))}
									</span>
								</div>
								<div className="provider-actions">
									<Btn
										small
										onClick={() => {
											setCpConfirmDelete(null);
											setCpEditing(entry);
											setCpDialogOpen(true);
										}}
									>
										{t.settings.editProvider}
									</Btn>
									<Btn
										kind={cpConfirmDelete === entry.id ? "danger" : "secondary"}
										small
										onClick={() => void deleteCustomProvider(entry)}
									>
										{cpConfirmDelete === entry.id
											? t.settings.deleteProviderConfirm
											: t.settings.deleteProvider}
									</Btn>
								</div>
							</li>
						);
					})}
				</ul>
			)}

			{oauthProviderIds.length > 0 && (
				<>
					<h4 className="settings-sub">{t.settings.oauthProviders}</h4>
					<ul className="provider-list">{oauthProviderIds.map(renderProviderRow)}</ul>
				</>
			)}
			{apiKeyProviderIds.length > 0 && (
				<>
					<h4 className="settings-sub">{t.settings.apiKeyProviders}</h4>
					<ul className="provider-list">{apiKeyProviderIds.map(renderProviderRow)}</ul>
				</>
			)}

			<CustomProviderDialog
				open={cpDialogOpen}
				editing={cpEditing}
				builtinIds={providers.filter((id) => !customIds.has(id))}
				existingIds={customProviders.map((c) => c.id)}
				t={t}
				onClose={() => setCpDialogOpen(false)}
				onSaved={onNotify}
				onError={onNotifyError}
				onChanged={onProvidersChanged}
			/>
			{oauthLoginProvider && (
				<OAuthDialog
					t={t}
					provider={oauthLoginProvider}
					providerLabel={providerLabel(oauthLoginProvider)}
					onDone={() => {
						refreshAuth();
						onNotify(
							t.settings.oauthSuccess.replace("{provider}", providerLabel(oauthLoginProvider)),
						);
					}}
					onClose={() => setOauthLoginProvider(null)}
				/>
			)}
		</section>
	);
}
