import type { MessageCatalog } from "../../i18n";
import type { AppSettings } from "../../settings";

export function PromptTab({
	t,
	settings,
	onChange,
}: {
	t: MessageCatalog;
	settings: AppSettings;
	onChange: (s: AppSettings) => void;
}) {
	return (
		<section className="settings-section">
			<h3>{t.settings.systemPrompt}</h3>
			<p className="settings-hint">{t.settings.systemPromptHint}</p>
			<textarea
				className="system-prompt-editor"
				rows={8}
				value={settings.systemPrompt}
				placeholder={t.settings.systemPromptPlaceholder}
				onChange={(e) => onChange({ ...settings, systemPrompt: e.target.value })}
			/>
			{settings.systemPrompt && (
				<button
					className="link-btn"
					onClick={() => onChange({ ...settings, systemPrompt: "" })}
				>
					{t.settings.reset}
				</button>
			)}
			<h4 className="settings-sub">{t.settings.appendSystemPrompt}</h4>
			<p className="settings-hint">{t.settings.appendSystemPromptHint}</p>
			<textarea
				className="system-prompt-editor"
				rows={4}
				value={settings.appendSystemPrompt}
				placeholder={t.settings.appendSystemPromptPlaceholder}
				onChange={(e) => onChange({ ...settings, appendSystemPrompt: e.target.value })}
			/>
			{settings.appendSystemPrompt && (
				<button
					className="link-btn"
					onClick={() => onChange({ ...settings, appendSystemPrompt: "" })}
				>
					{t.settings.reset}
				</button>
			)}
		</section>
	);
}
