import { useEffect, useState } from "react";
import type { MessageCatalog } from "../../i18n";
import { TerminalIcon } from "../../icons";
import { llamaHasKey, llamaSetKey } from "../../pi";
import { ALL_AGENT_TOOLS, type AppSettings } from "../../settings";
import { useProjectLabeler } from "../../stores/project-store";
import { Checkbox } from "../motion/checkbox";
import { Input } from "../motion/input";
import { Switch } from "../motion/switch";
import { Btn, Row, SettingSelect } from "./shared";

/**
 * llama.cpp router key: stored backend-side (llama-auth.json in the app
 * config dir) so the plaintext key never enters localStorage.
 */
function LlamaKeyField({ t }: { t: MessageCatalog }) {
	const [hasKey, setHasKey] = useState(false);
	const [value, setValue] = useState("");
	const [busy, setBusy] = useState(false);
	useEffect(() => {
		void llamaHasKey()
			.then(setHasKey)
			.catch(() => {});
	}, []);
	const save = async () => {
		if (busy) return;
		setBusy(true);
		try {
			await llamaSetKey(value.trim() ? value : null);
			setHasKey(Boolean(value.trim()));
			setValue("");
		} catch {
			/* persistence errors surface on the next llama call */
		} finally {
			setBusy(false);
		}
	};
	return (
		<div className="llama-key-wrap">
			<Input
				type="password"
				className="w-[180px]"
				classNames={{ field: "h-8", input: "mono" }}
				value={value}
				placeholder={hasKey ? t.keyDialog.saved : t.settings.llamaApiKeyPlaceholder}
				spellCheck={false}
				onChange={setValue}
				onKeyDown={(e) => {
					if (e.key === "Enter") void save();
				}}
				onBlur={() => {
					if (value.trim()) void save();
				}}
			/>
			{hasKey && (
				<button
					className="link-btn"
					onClick={() => {
						void llamaSetKey(null)
							.then(() => setHasKey(false))
							.catch(() => {});
					}}
				>
					{t.settings.clearKey}
				</button>
			)}
		</div>
	);
}

export function GeneralTab({
	t,
	settings,
	onChange,
	onOpenScopedModels,
	onOpenLlama,
	workspace,
	noProject,
	trustDecision,
	trustDefault,
	onSetProjectTrust,
	onSetDefaultTrust,
}: {
	t: MessageCatalog;
	settings: AppSettings;
	onChange: (s: AppSettings) => void;
	onOpenScopedModels: () => void;
	onOpenLlama: () => void;
	workspace: string | null;
	/** True when the workspace is the internal no-project directory. */
	noProject?: boolean;
	trustDecision: boolean | null;
	trustDefault: string;
	onSetProjectTrust: (decision: boolean | null) => void;
	onSetDefaultTrust: (value: string) => void;
}) {
	const labelFor = useProjectLabeler(t);
	return (
		<section className="settings-section">
			<h3>{t.settings.general}</h3>
			<Row label={t.settings.language}>
				<SettingSelect
					value={settings.language}
					onChange={(v) => onChange({ ...settings, language: v as "zh" | "en" })}
					options={[
						{ value: "zh", label: "中文" },
						{ value: "en", label: "English" },
					]}
				/>
			</Row>
			<Row
				label={t.settings.continueQueuedAfterInterrupt}
				hint={t.settings.continueQueuedAfterInterruptHint}
			>
				<Switch
					checked={settings.continueQueuedAfterInterrupt}
					onCheckedChange={(v) => onChange({ ...settings, continueQueuedAfterInterrupt: v })}
					ariaLabel={t.settings.continueQueuedAfterInterrupt}
				/>
			</Row>
			<Row label={t.settings.sendDuringRunMode} hint={t.settings.sendDuringRunModeHint}>
				<SettingSelect
					value={settings.sendDuringRunMode}
					onChange={(v) => onChange({ ...settings, sendDuringRunMode: v as "steer" | "queue" })}
					options={[
						{ value: "steer", label: t.settings.modeSteer },
						{ value: "queue", label: t.settings.modeQueue },
					]}
				/>
			</Row>
			<Row label={t.settings.showContextUsage} hint={t.settings.showContextUsageHint}>
				<Switch
					checked={settings.showContextUsage}
					onCheckedChange={(v) => onChange({ ...settings, showContextUsage: v })}
					ariaLabel={t.settings.showContextUsage}
				/>
			</Row>
			<Row label={t.settings.autoRetryOnFailure} hint={t.settings.autoRetryOnFailureHint}>
				<Switch
					checked={settings.autoRetryOnFailure}
					onCheckedChange={(v) => onChange({ ...settings, autoRetryOnFailure: v })}
					ariaLabel={t.settings.autoRetryOnFailure}
				/>
			</Row>
			<Row label={t.settings.autoCompaction} hint={t.settings.autoCompactionHint}>
				<Switch
					checked={settings.autoCompaction}
					onCheckedChange={(v) => onChange({ ...settings, autoCompaction: v })}
					ariaLabel={t.settings.autoCompaction}
				/>
			</Row>
			<Row label={t.settings.steeringMode} hint={t.settings.steeringModeHint}>
				<SettingSelect
					value={settings.steeringMode}
					onChange={(v) => onChange({ ...settings, steeringMode: v as "all" | "one-at-a-time" })}
					options={[
						{ value: "all", label: t.settings.queueModeAll },
						{ value: "one-at-a-time", label: t.settings.queueModeOneAtATime },
					]}
				/>
			</Row>
			<Row label={t.settings.followUpMode} hint={t.settings.followUpModeHint}>
				<SettingSelect
					value={settings.followUpMode}
					onChange={(v) => onChange({ ...settings, followUpMode: v as "all" | "one-at-a-time" })}
					options={[
						{ value: "all", label: t.settings.queueModeAll },
						{ value: "one-at-a-time", label: t.settings.queueModeOneAtATime },
					]}
				/>
			</Row>
			<Row label={t.settings.scopedModels} hint={t.settings.scopedModelsHint}>
				<div className="scoped-models-row">
					<span className="scoped-models-count mono">
						{settings.scopedModels.length
							? settings.scopedModels.join(", ")
							: t.settings.scopedModelsEmpty}
					</span>
					<Btn onClick={onOpenScopedModels}>{t.settings.scopedModelsEdit}</Btn>
				</div>
			</Row>
			<Row label={t.settings.excludedTools} hint={t.settings.excludedToolsHint} wrap>
				<div className="excluded-tools">
					{ALL_AGENT_TOOLS.map((tool) => {
						const excluded = settings.excludedTools.includes(tool);
						return (
							<div key={tool} className={`excluded-tool-chip ${excluded ? "excluded" : ""}`}>
								<Checkbox
									checked={excluded}
									onCheckedChange={(checked) => {
										const next = new Set(settings.excludedTools);
										if (checked) next.add(tool);
										else next.delete(tool);
										onChange({
											...settings,
											excludedTools: ALL_AGENT_TOOLS.filter((x) => next.has(x)),
										});
									}}
									label={(t.chat.agentToolNames as Record<string, string>)[tool] ?? tool}
								/>
							</div>
						);
					})}
				</div>
			</Row>
			<Row label={t.settings.llama} hint={t.settings.llamaHint} wrap>
				<div className="llama-settings-row">
					<Input
						className="flex-1 min-w-[200px]"
						classNames={{ field: "h-8", input: "mono" }}
						value={settings.llamaServerUrl}
						placeholder="http://127.0.0.1:9931"
						spellCheck={false}
						onChange={(v) => onChange({ ...settings, llamaServerUrl: v })}
					/>
					<LlamaKeyField t={t} />
					<Btn onClick={onOpenLlama}>
						<TerminalIcon size={13} />
						<span>{t.settings.llamaManage}</span>
					</Btn>
				</div>
			</Row>
			<Row label={t.settings.trust} hint={t.settings.trustHint} wrap>
				<div className="trust-row">
					<span className="trust-project mono" title={noProject ? undefined : (workspace ?? undefined)}>
						{workspace && !noProject
							? t.settings.trustFor.replace("{project}", labelFor(workspace))
							: t.settings.trustNoProject}
					</span>
					<div className="trust-buttons">
						<Btn
							kind={trustDecision === true ? "primary" : "secondary"}
							small
							disabled={!workspace || noProject}
							onClick={() => onSetProjectTrust(trustDecision === true ? null : true)}
						>
							{t.settings.trustTrust}
						</Btn>
						<Btn
							kind={trustDecision === false ? "danger" : "secondary"}
							small
							disabled={!workspace || noProject}
							onClick={() => onSetProjectTrust(trustDecision === false ? null : false)}
						>
							{t.settings.trustDeny}
						</Btn>
					</div>
					<SettingSelect
						value={trustDefault}
						onChange={(v) => onSetDefaultTrust(v)}
						options={[
							{ value: "ask", label: t.settings.trustDefaultAsk },
							{ value: "always", label: t.settings.trustDefaultAlways },
							{ value: "never", label: t.settings.trustDefaultNever },
						]}
					/>
				</div>
			</Row>
		</section>
	);
}
