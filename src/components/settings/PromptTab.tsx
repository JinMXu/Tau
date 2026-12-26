import { useEffect, useMemo, useState } from "react";
import type { MessageCatalog } from "../../i18n";
import { CheckIcon, ChevronDownIcon, ChevronRightIcon } from "../../icons";
import { ALL_AGENT_TOOLS, DEFAULT_SETTINGS, type AppSettings } from "../../settings";
import { Switch } from "../motion/switch";
import { Btn, Row, SettingSelect, SettingsGroup } from "./shared";

export function AgentTab({
	t,
	settings,
	onChange,
}: {
	t: MessageCatalog;
	settings: AppSettings;
	onChange: (s: AppSettings) => void;
}) {
	const [overrideOpen, setOverrideOpen] = useState(() => Boolean(settings.systemPrompt.trim()));
	const hasCustomQueueRules =
		settings.steeringMode !== DEFAULT_SETTINGS.steeringMode ||
		settings.followUpMode !== DEFAULT_SETTINGS.followUpMode;
	const [queueAdvancedOpen, setQueueAdvancedOpen] = useState(() => hasCustomQueueRules);

	useEffect(() => {
		if (settings.systemPrompt.trim()) setOverrideOpen(true);
	}, [settings.systemPrompt]);

	const excludedSet = useMemo(() => new Set(settings.excludedTools), [settings.excludedTools]);
	const enabledCount = ALL_AGENT_TOOLS.length - excludedSet.size;

	const toggleTool = (tool: (typeof ALL_AGENT_TOOLS)[number]) => {
		const nextExcluded = new Set(settings.excludedTools);
		if (nextExcluded.has(tool)) {
			nextExcluded.delete(tool);
		} else {
			nextExcluded.add(tool);
		}
		onChange({
			...settings,
			excludedTools: ALL_AGENT_TOOLS.filter((x) => nextExcluded.has(x)),
		});
	};

	return (
		<div className="settings-page-stack">
			<SettingsGroup
				title={t.settings.agentSectionInstructions}
				description={t.settings.agentCustomInstructionsHint}
				settingId="append-prompt"
				action={
					settings.appendSystemPrompt ? (
						<button
							type="button"
							className="link-btn text-xs"
							onClick={() => onChange({ ...settings, appendSystemPrompt: "" })}
						>
							{t.settings.reset}
						</button>
					) : undefined
				}
				bare
			>
				<div className="settings-prompt-card">
					<textarea
						className="system-prompt-editor"
						rows={5}
						value={settings.appendSystemPrompt}
						placeholder={t.settings.appendSystemPromptPlaceholder}
						onChange={(e) => onChange({ ...settings, appendSystemPrompt: e.target.value })}
					/>

					<div className="agent-disclosure" data-setting-id="system-prompt">
						<button
							type="button"
							className="agent-disclosure-trigger"
							aria-expanded={overrideOpen}
							onClick={() => setOverrideOpen((v) => !v)}
						>
							{overrideOpen ? <ChevronDownIcon size={13} /> : <ChevronRightIcon size={13} />}
							<span>{t.settings.agentOverridePromptToggle}</span>
							{settings.systemPrompt.trim() && (
								<span className="agent-disclosure-dot" aria-hidden="true" />
							)}
						</button>

						{overrideOpen && (
							<div className="agent-disclosure-body">
								<p className="agent-warn-note">{t.settings.agentOverridePromptWarn}</p>
								<textarea
									className="system-prompt-editor"
									rows={6}
									value={settings.systemPrompt}
									placeholder={t.settings.systemPromptPlaceholder}
									onChange={(e) => onChange({ ...settings, systemPrompt: e.target.value })}
								/>
								{settings.systemPrompt && (
									<div className="mt-2 flex justify-end">
										<button
											type="button"
											className="link-btn text-xs"
											onClick={() => onChange({ ...settings, systemPrompt: "" })}
										>
											{t.settings.reset}
										</button>
									</div>
								)}
							</div>
						)}
					</div>
				</div>
			</SettingsGroup>

			<SettingsGroup
				title={t.settings.agentSectionTools}
				description={t.settings.agentBuiltinToolsHint}
				settingId="builtin-tools"
				action={
					<div className="flex items-center gap-2.5">
						<span className="text-xs text-muted-foreground tabular-nums">
							{t.settings.agentToolsEnabledCount
								.replace("{enabled}", String(enabledCount))
								.replace("{total}", String(ALL_AGENT_TOOLS.length))}
						</span>
						{excludedSet.size > 0 && (
							<Btn small onClick={() => onChange({ ...settings, excludedTools: [] })}>
								{t.settings.agentEnableAllTools}
							</Btn>
						)}
					</div>
				}
				bare
			>
				<div className="agent-tool-grid">
					{ALL_AGENT_TOOLS.map((tool) => {
						const enabled = !excludedSet.has(tool);
						const label = (t.chat.agentToolNames as Record<string, string>)[tool] ?? tool;
						return (
							<button
								key={tool}
								type="button"
								aria-pressed={enabled}
								onClick={() => toggleTool(tool)}
								className={`agent-tool-pill ${enabled ? "enabled" : "disabled"}`}
							>
								<span className="agent-tool-check" aria-hidden="true">
									{enabled && <CheckIcon size={11} />}
								</span>
								<span className="agent-tool-label">{label}</span>
								<span className="agent-tool-id mono">{tool}</span>
							</button>
						);
					})}
				</div>
			</SettingsGroup>

			<SettingsGroup title={t.settings.agentSectionQueue} settingId="send-during-run">
				<Row
					label={t.settings.sendDuringRunMode}
					hint={t.settings.sendDuringRunModeHint}
					settingId="sendDuringRunMode"
				>
					<SettingSelect
						value={settings.sendDuringRunMode}
						onChange={(v) => onChange({ ...settings, sendDuringRunMode: v as "steer" | "queue" })}
						options={[
							{ value: "steer", label: t.settings.modeSteer },
							{ value: "queue", label: t.settings.modeQueue },
						]}
					/>
				</Row>
				<Row
					label={t.settings.continueQueuedAfterInterrupt}
					hint={t.settings.continueQueuedAfterInterruptHint}
					settingId="continue-queued"
				>
					<Switch
						checked={settings.continueQueuedAfterInterrupt}
						onCheckedChange={(v) => onChange({ ...settings, continueQueuedAfterInterrupt: v })}
						ariaLabel={t.settings.continueQueuedAfterInterrupt}
					/>
				</Row>
				<div className="settings-inline-disclosure" data-setting-id="queue-delivery">
					<button
						type="button"
						className="agent-disclosure-trigger"
						aria-expanded={queueAdvancedOpen}
						onClick={() => setQueueAdvancedOpen((v) => !v)}
					>
						{queueAdvancedOpen ? <ChevronDownIcon size={13} /> : <ChevronRightIcon size={13} />}
						<span>{t.settings.agentQueueAdvancedToggle}</span>
						{hasCustomQueueRules && <span className="agent-disclosure-dot" aria-hidden="true" />}
					</button>
					{queueAdvancedOpen && (
						<div className="settings-inline-disclosure-rows">
							<Row label={t.settings.steeringMode} hint={t.settings.steeringModeHint}>
								<SettingSelect
									value={settings.steeringMode}
									onChange={(v) =>
										onChange({ ...settings, steeringMode: v as "all" | "one-at-a-time" })
									}
									options={[
										{ value: "all", label: t.settings.queueModeAll },
										{ value: "one-at-a-time", label: t.settings.queueModeOneAtATime },
									]}
								/>
							</Row>
							<Row label={t.settings.followUpMode} hint={t.settings.followUpModeHint}>
								<SettingSelect
									value={settings.followUpMode}
									onChange={(v) =>
										onChange({ ...settings, followUpMode: v as "all" | "one-at-a-time" })
									}
									options={[
										{ value: "all", label: t.settings.queueModeAll },
										{ value: "one-at-a-time", label: t.settings.queueModeOneAtATime },
									]}
								/>
							</Row>
						</div>
					)}
				</div>
			</SettingsGroup>
		</div>
	);
}

export { AgentTab as PromptTab };
