import type { MessageCatalog } from "../../i18n";
import type { AppSettings } from "../../settings";
import { useProjectLabeler } from "../../stores/project-store";
import { Switch } from "../motion/switch";
import { Tabs, TabsList, TabsTrigger } from "../motion/tabs";
import { Row, SettingSelect, SettingsGroup } from "./shared";

export function GeneralTab({
	t,
	settings,
	onChange,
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
	workspace: string | null;
	/** True when the workspace is the internal no-project directory. */
	noProject?: boolean;
	trustDecision: boolean | null;
	trustDefault: string;
	onSetProjectTrust: (decision: boolean | null) => void;
	onSetDefaultTrust: (value: string) => void;
}) {
	const labelFor = useProjectLabeler(t);
	const hasActiveProject = Boolean(workspace && !noProject);
	const trustTabValue =
		trustDecision === true ? "trust" : trustDecision === false ? "deny" : "inherit";

	return (
		<div className="settings-page-stack">
			<SettingsGroup title={t.settings.generalSectionInterface}>
				<Row label={t.settings.language} settingId="language">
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
					label={t.settings.showContextUsage}
					hint={t.settings.showContextUsageHint}
					settingId="showContextUsage"
				>
					<Switch
						checked={settings.showContextUsage}
						onCheckedChange={(v) => onChange({ ...settings, showContextUsage: v })}
						ariaLabel={t.settings.showContextUsage}
					/>
				</Row>
			</SettingsGroup>

			<SettingsGroup
				title={t.settings.generalSectionTrust}
				description={t.settings.trustHint}
				settingId="trust"
			>
				<Row
					label={t.settings.trustCurrentProject}
					hint={
						hasActiveProject && workspace
							? `${labelFor(workspace)} (${workspace})`
							: t.settings.trustNoProject
					}
					wrap
				>
					<Tabs
						value={trustTabValue}
						onValueChange={(v) => {
							if (!hasActiveProject) return;
							if (v === "trust") onSetProjectTrust(true);
							else if (v === "deny") onSetProjectTrust(false);
							else onSetProjectTrust(null);
						}}
						variant="segment"
					>
						<TabsList
							className={`border border-border bg-secondary/60 p-0.5 ${!hasActiveProject ? "pointer-events-none opacity-45" : ""}`}
							aria-disabled={!hasActiveProject}
						>
							<TabsTrigger value="inherit" className="px-2.5 py-1 text-xs">
								{t.settings.trustInheritDefault}
							</TabsTrigger>
							<TabsTrigger value="trust" className="px-2.5 py-1 text-xs">
								{t.settings.trustTrust}
							</TabsTrigger>
							<TabsTrigger value="deny" className="px-2.5 py-1 text-xs">
								{t.settings.trustDeny}
							</TabsTrigger>
						</TabsList>
					</Tabs>
				</Row>
				<Row label={t.settings.trustDefaultPolicy} hint={t.settings.trustDefaultPolicyHint}>
					<SettingSelect
						value={trustDefault}
						onChange={(v) => onSetDefaultTrust(v)}
						options={[
							{ value: "ask", label: t.settings.trustAskShort },
							{ value: "always", label: t.settings.trustAlwaysShort },
							{ value: "never", label: t.settings.trustNeverShort },
						]}
					/>
				</Row>
			</SettingsGroup>

			<SettingsGroup title={t.settings.generalSectionReliability}>
				<Row
					label={t.settings.autoRetryOnFailure}
					hint={t.settings.autoRetryOnFailureHint}
					settingId="autoRetryOnFailure"
				>
					<Switch
						checked={settings.autoRetryOnFailure}
						onCheckedChange={(v) => onChange({ ...settings, autoRetryOnFailure: v })}
						ariaLabel={t.settings.autoRetryOnFailure}
					/>
				</Row>
				<Row
					label={t.settings.autoCompaction}
					hint={t.settings.autoCompactionHint}
					settingId="autoCompaction"
				>
					<Switch
						checked={settings.autoCompaction}
						onCheckedChange={(v) => onChange({ ...settings, autoCompaction: v })}
						ariaLabel={t.settings.autoCompaction}
					/>
				</Row>
			</SettingsGroup>
		</div>
	);
}
