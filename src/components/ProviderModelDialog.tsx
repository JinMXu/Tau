import { useState } from "react";
import type { MessageCatalog } from "../i18n";
import {
	piProviderModelOverrideUpsert,
	piProviderModelUpsert,
	type PiProviderModel,
	type PiProviderModelPatch,
	type PiProviderModelUpsert,
} from "../pi";
import { Modal } from "./Modal";
import { Button } from "./motion/button";
import { Checkbox } from "./motion/checkbox";
import { Input } from "./motion/input";
import { Loader } from "./motion/loader";

const INPUT_CLS = {
	field: "h-9 rounded-lg bg-input",
	input: "text-[13px] leading-5",
};

const MONO_INPUT_CLS = {
	field: "h-9 rounded-lg bg-input",
	input: "font-mono text-[12.5px] leading-5",
};

/**
 * Add/edit one model of a provider. Custom models are upserted into
 * models.json `models`; editing a built-in model writes a `modelOverrides`
 * metadata patch instead (the catalog entry itself stays untouched).
 */
export function ProviderModelDialog({
	t,
	provider,
	providerLabel,
	mode,
	initial,
	onSaved,
	onClose,
}: {
	t: MessageCatalog;
	provider: string;
	/** Display name used in the dialog title. */
	providerLabel: string;
	mode: "add-custom" | "edit-custom" | "edit-override";
	/** Current effective values; undefined in add mode. */
	initial?: PiProviderModel;
	onSaved: (msg: string) => void;
	onError?: (msg: string) => void;
	onClose: () => void;
}) {
	const idLocked = mode !== "add-custom";
	const [id, setId] = useState(initial?.id ?? "");
	const [name, setName] = useState(initial?.name ?? "");
	const [reasoning, setReasoning] = useState(initial?.reasoning ?? false);
	const [image, setImage] = useState(initial?.image ?? false);
	const [contextWindow, setContextWindow] = useState(
		initial?.contextWindow ? String(initial.contextWindow) : "",
	);
	const [maxTokens, setMaxTokens] = useState(initial?.maxTokens ? String(initial.maxTokens) : "");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	const save = async () => {
		const trimmedId = id.trim();
		if (!trimmedId) {
			setError(t.settings.cpErrModelIdRequired);
			return;
		}
		const cw = contextWindow.trim();
		const mt = maxTokens.trim();
		const cwNum = cw ? Number(cw) : undefined;
		const mtNum = mt ? Number(mt) : undefined;
		if (
			(cwNum !== undefined && (!Number.isInteger(cwNum) || cwNum <= 0)) ||
			(mtNum !== undefined && (!Number.isInteger(mtNum) || mtNum <= 0))
		) {
			setError(t.settings.cpErrPositiveInt);
			return;
		}
		setBusy(true);
		setError(null);
		try {
			if (mode === "edit-override") {
				const patch: PiProviderModelPatch = {
					reasoning,
					input: image ? ["text", "image"] : ["text"],
				};
				const trimmedName = name.trim();
				if (trimmedName) patch.name = trimmedName;
				if (cwNum !== undefined) patch.contextWindow = cwNum;
				if (mtNum !== undefined) patch.maxTokens = mtNum;
				await piProviderModelOverrideUpsert(provider, trimmedId, patch);
			} else {
				const model: PiProviderModelUpsert = {
					id: trimmedId,
					input: image ? ["text", "image"] : ["text"],
				};
				const trimmedName = name.trim();
				if (trimmedName) model.name = trimmedName;
				if (reasoning) model.reasoning = true;
				if (cwNum !== undefined) model.contextWindow = cwNum;
				if (mtNum !== undefined) model.maxTokens = mtNum;
				await piProviderModelUpsert(provider, model);
			}
			onSaved(t.settings.modelSaved);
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
			title={(mode === "add-custom" ? t.settings.pmTitleAdd : t.settings.pmTitleEdit).replace(
				"{provider}",
				providerLabel,
			)}
			closeLabel={t.app.close}
			className="provider-model-dialog"
		>
			{mode === "edit-override" && <p className="cp-note">{t.settings.pmOverrideNote}</p>}

			<div className="cp-grid">
				<div className="cp-field">
					<label className="cp-label">{t.settings.cpModelId}</label>
					<Input
						classNames={MONO_INPUT_CLS}
						value={id}
						disabled={idLocked}
						spellCheck={false}
						onChange={setId}
					/>
				</div>
				<div className="cp-field">
					<label className="cp-label">{t.settings.cpModelName}</label>
					<Input classNames={INPUT_CLS} value={name} spellCheck={false} onChange={setName} />
				</div>
			</div>

			<div className="cp-model-line cp-model-meta pm-form-meta">
				<Checkbox
					checked={reasoning}
					onCheckedChange={setReasoning}
					label={t.settings.cpReasoning}
					className="gap-2 [&>span>span]:text-xs"
				/>
				<Checkbox
					checked={image}
					onCheckedChange={setImage}
					label={t.settings.cpImage}
					className="gap-2 [&>span>span]:text-xs"
				/>
				<label className="cp-num">
					<span>{t.settings.cpContextWindow}</span>
					<Input
						type="number"
						min={1}
						className="w-24"
						classNames={{ field: "h-7 rounded-md bg-input", input: "px-2 text-xs" }}
						value={contextWindow}
						onChange={setContextWindow}
					/>
				</label>
				<label className="cp-num">
					<span>{t.settings.cpMaxTokens}</span>
					<Input
						type="number"
						min={1}
						className="w-24"
						classNames={{ field: "h-7 rounded-md bg-input", input: "px-2 text-xs" }}
						value={maxTokens}
						onChange={setMaxTokens}
					/>
				</label>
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
