import { useEffect, useState } from "react";
import type { MessageCatalog } from "../i18n";
import { authSetKey, piUpsertCustomProvider, type CustomProviderEntry } from "../pi";
import {
	PROVIDER_APIS,
	PROVIDER_TEMPLATES,
	blankModel,
	buildProviderConfig,
	formFromConfig,
	formFromTemplate,
	validateProviderForm,
	type CustomProviderForm,
	type FormError,
	type ProviderTemplate,
} from "../custom-provider";
import { PlusIcon, TrashIcon } from "../icons";
import { Modal } from "./Modal";
import { Button } from "./motion/button";
import { Checkbox } from "./motion/checkbox";
import { Input } from "./motion/input";
import { Loader } from "./motion/loader";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "./motion/select";

const INPUT_CLS = {
	field: "h-9 rounded-lg bg-input",
	input: "text-[13px] leading-5",
};

const MONO_INPUT_CLS = {
	field: "h-8 rounded-lg bg-input",
	input: "font-mono text-[12px] leading-5",
};

function templateLabel(t: MessageCatalog, key: ProviderTemplate["key"]): string {
	switch (key) {
		case "volcengine":
			return t.settings.cpTemplateVolcengine;
		case "ollama":
			return t.settings.cpTemplateOllama;
		case "vllm":
			return t.settings.cpTemplateVllm;
		default:
			return t.settings.cpTemplateBlank;
	}
}

function errorText(t: MessageCatalog, code: FormError): string {
	switch (code) {
		case "idRequired":
			return t.settings.cpErrIdRequired;
		case "idPattern":
			return t.settings.cpErrIdPattern;
		case "idBuiltin":
			return t.settings.cpErrIdBuiltin;
		case "idExists":
			return t.settings.cpErrIdExists;
		case "baseUrlRequired":
			return t.settings.cpErrBaseUrlRequired;
		case "modelsRequired":
			return t.settings.cpErrModelsRequired;
		case "modelIdRequired":
			return t.settings.cpErrModelIdRequired;
		case "positiveIntRequired":
			return t.settings.cpErrPositiveInt;
	}
}

/**
 * Add/edit a custom provider (writes ~/.pi/agent/models.json). In edit mode
 * unknown config keys (compat, headers, cost, ...) pass through untouched.
 */
export function CustomProviderDialog({
	open,
	editing,
	builtinIds,
	existingIds,
	t,
	onClose,
	onSaved,
	onError,
	onChanged,
}: {
	open: boolean;
	editing: CustomProviderEntry | null;
	builtinIds: readonly string[];
	existingIds: readonly string[];
	t: MessageCatalog;
	onClose: () => void;
	onSaved: (msg: string) => void;
	onError: (msg: string) => void;
	onChanged: () => void;
}) {
	const [form, setForm] = useState<CustomProviderForm>(() =>
		formFromTemplate(PROVIDER_TEMPLATES[0]),
	);
	const [templateKey, setTemplateKey] = useState<string>("blank");
	const [templateExtra, setTemplateExtra] = useState<Record<string, unknown> | undefined>(
		undefined,
	);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		if (!open) return;
		setError(null);
		setBusy(false);
		if (editing) {
			setForm(formFromConfig(editing.id, editing.config));
			setTemplateKey("");
			setTemplateExtra(undefined);
		} else {
			const tpl = PROVIDER_TEMPLATES[0];
			setForm(formFromTemplate(tpl));
			setTemplateKey(tpl.key);
			setTemplateExtra(tpl.extra);
		}
	}, [open, editing]);

	if (!open) return null;

	const idLocked = editing !== null;

	const applyTemplate = (key: string) => {
		const tpl = PROVIDER_TEMPLATES.find((p) => p.key === key) ?? PROVIDER_TEMPLATES[0];
		setTemplateKey(tpl.key);
		setTemplateExtra(tpl.extra);
		setForm((prev) => ({ ...formFromTemplate(tpl), apiKey: prev.apiKey }));
	};

	const patch = (p: Partial<CustomProviderForm>) => setForm((prev) => ({ ...prev, ...p }));

	const patchModel = (index: number, p: Partial<CustomProviderForm["models"][number]>) =>
		setForm((prev) => ({
			...prev,
			models: prev.models.map((m, i) => (i === index ? { ...m, ...p } : m)),
		}));

	const removeModel = (index: number) =>
		setForm((prev) => ({
			...prev,
			models: prev.models.filter((_, i) => i !== index),
		}));

	const save = async () => {
		const code = validateProviderForm(form, { builtinIds, existingIds, idLocked });
		if (code) {
			setError(errorText(t, code));
			return;
		}
		setBusy(true);
		setError(null);
		const id = form.id.trim();
		try {
			const config = buildProviderConfig(form, editing?.config, templateExtra);
			await piUpsertCustomProvider(id, config);
			const key = form.apiKey.trim();
			if (key) {
				try {
					await authSetKey(id, key);
				} catch (e) {
					onChanged();
					onClose();
					onError(t.settings.providerKeySaveFailed.replace("{error}", String(e)));
					return;
				}
			}
			onChanged();
			onSaved(t.settings.providerSaved.replace("{id}", id));
			onClose();
		} catch (e) {
			setError(String(e));
		} finally {
			setBusy(false);
		}
	};

	return (
		<Modal
			open
			onClose={onClose}
			title={idLocked ? t.settings.cpTitleEdit : t.settings.cpTitleAdd}
			closeLabel={t.app.close}
			className="custom-provider-dialog"
		>
			{!idLocked && (
				<div className="cp-field">
					<label className="cp-label">{t.settings.cpTemplate}</label>
					<Select value={templateKey} onValueChange={applyTemplate}>
						<SelectTrigger className="h-9 rounded-lg bg-input px-3 py-1.5 text-[13px]">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{PROVIDER_TEMPLATES.map((tpl) => (
								<SelectItem key={tpl.key} value={tpl.key} className="text-[13px]">
									{templateLabel(t, tpl.key)}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
			)}

			<div className="cp-grid">
				<div className="cp-field">
					<label className="cp-label">{t.settings.cpId}</label>
					<Input
						classNames={INPUT_CLS}
						value={form.id}
						disabled={idLocked}
						placeholder="volcengine"
						spellCheck={false}
						onChange={(v) => patch({ id: v })}
					/>
					{!idLocked && <p className="cp-note">{t.settings.cpIdHint}</p>}
				</div>
				<div className="cp-field">
					<label className="cp-label">{t.settings.cpApi}</label>
					<Select
						value={form.api}
						onValueChange={(v) => patch({ api: v as CustomProviderForm["api"] })}
					>
						<SelectTrigger className="h-9 rounded-lg bg-input px-3 py-1.5 text-[13px]">
							<SelectValue />
						</SelectTrigger>
						<SelectContent className="max-h-56 overflow-y-auto">
							{PROVIDER_APIS.map((api) => (
								<SelectItem key={api} value={api} className="text-[12.5px]">
									{api}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
			</div>

			<div className="cp-field">
				<label className="cp-label">{t.settings.cpBaseUrl}</label>
				<Input
					classNames={INPUT_CLS}
					value={form.baseUrl}
					placeholder="https://ark.cn-beijing.volces.com/api/v3"
					spellCheck={false}
					onChange={(v) => patch({ baseUrl: v })}
				/>
			</div>

			<div className="cp-field">
				<label className="cp-label">{t.settings.cpApiKey}</label>
				<Input
					type="password"
					classNames={INPUT_CLS}
					value={form.apiKey}
					onChange={(v) => patch({ apiKey: v })}
				/>
				{idLocked && <p className="cp-note">{t.settings.cpApiKeyEditNote}</p>}
			</div>

			<div className="cp-models-head">
				<span className="cp-label">{t.settings.cpModels}</span>
				<Button
					variant="secondary"
					size="sm"
					className="h-7 rounded-lg px-2.5 text-xs"
					onClick={() => setForm((prev) => ({ ...prev, models: [...prev.models, blankModel()] }))}
				>
					<PlusIcon size={12} /> {t.settings.cpAddModel}
				</Button>
			</div>
			<div className="cp-models">
				{form.models.map((m, i) => (
					<div className="cp-model-row" key={i}>
						<div className="cp-model-line">
							<Input
								className="cp-model-id"
								classNames={MONO_INPUT_CLS}
								value={m.id}
								placeholder={t.settings.cpModelId}
								spellCheck={false}
								onChange={(v) => patchModel(i, { id: v })}
							/>
							<Input
								className="cp-model-name"
								classNames={{ field: "h-8 rounded-lg bg-input", input: "text-xs leading-5" }}
								value={m.name}
								placeholder={t.settings.cpModelName}
								spellCheck={false}
								onChange={(v) => patchModel(i, { name: v })}
							/>
							<Button
								variant="ghost"
								size="icon"
								className="size-7 shrink-0"
								title={t.settings.deleteProvider}
								aria-label={t.settings.deleteProvider}
								onClick={() => removeModel(i)}
							>
								<TrashIcon size={13} />
							</Button>
						</div>
						<div className="cp-model-line cp-model-meta">
							<Checkbox
								checked={m.reasoning}
								onCheckedChange={(v) => patchModel(i, { reasoning: v })}
								label={t.settings.cpReasoning}
								className="gap-1.5 [&>span>span]:text-xs"
							/>
							<Checkbox
								checked={m.image}
								onCheckedChange={(v) => patchModel(i, { image: v })}
								label={t.settings.cpImage}
								className="gap-1.5 [&>span>span]:text-xs"
							/>
							<label className="cp-num">
								<span>{t.settings.cpContextWindow}</span>
								<Input
									type="number"
									min={1}
									className="w-24"
									classNames={{ field: "h-7 rounded-md bg-input", input: "px-2 text-xs" }}
									value={String(m.contextWindow)}
									onChange={(v) => patchModel(i, { contextWindow: Number(v) })}
								/>
							</label>
							<label className="cp-num">
								<span>{t.settings.cpMaxTokens}</span>
								<Input
									type="number"
									min={1}
									className="w-24"
									classNames={{ field: "h-7 rounded-md bg-input", input: "px-2 text-xs" }}
									value={String(m.maxTokens)}
									onChange={(v) => patchModel(i, { maxTokens: Number(v) })}
								/>
							</label>
						</div>
					</div>
				))}
			</div>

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
