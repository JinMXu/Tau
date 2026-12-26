import type { MessageCatalog } from "../../i18n";
import { MinusIcon, PlusIcon } from "../../icons";
import { DEFAULT_SETTINGS, type AppSettings, type Density, type Theme } from "../../settings";
import { Tabs, TabsList, TabsTrigger } from "../motion/tabs";
import { Btn, Row, SettingSelect, SettingsGroup } from "./shared";

const MIN_FONT_SIZE = 12;
const MAX_FONT_SIZE = 20;

export function AppearanceTab({
	t,
	settings,
	onChange,
}: {
	t: MessageCatalog;
	settings: AppSettings;
	onChange: (s: AppSettings) => void;
}) {
	const themeOptions: { id: Theme; label: string }[] = [
		{ id: "light", label: t.settings.themeLight },
		{ id: "dark", label: t.settings.themeDark },
		{ id: "system", label: t.settings.themeSystem },
	];
	const densityOptions: { id: Density; label: string }[] = [
		{ id: "compact", label: t.settings.densityCompact },
		{ id: "comfortable", label: t.settings.densityComfortable },
		{ id: "relaxed", label: t.settings.densityRelaxed },
	];

	const hasAppearanceChanges =
		settings.theme !== DEFAULT_SETTINGS.theme ||
		settings.fontSize !== DEFAULT_SETTINGS.fontSize ||
		settings.density !== DEFAULT_SETTINGS.density ||
		settings.chatFontFamily !== DEFAULT_SETTINGS.chatFontFamily ||
		settings.chatContentWidth !== DEFAULT_SETTINGS.chatContentWidth ||
		settings.chatLineSpacing !== DEFAULT_SETTINGS.chatLineSpacing;

	const resetAppearance = () => {
		onChange({
			...settings,
			theme: DEFAULT_SETTINGS.theme,
			fontSize: DEFAULT_SETTINGS.fontSize,
			density: DEFAULT_SETTINGS.density,
			chatFontFamily: DEFAULT_SETTINGS.chatFontFamily,
			chatContentWidth: DEFAULT_SETTINGS.chatContentWidth,
			chatLineSpacing: DEFAULT_SETTINGS.chatLineSpacing,
		});
	};

	const stepFontSize = (delta: number) => {
		const next = Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, settings.fontSize + delta));
		if (next !== settings.fontSize) {
			onChange({ ...settings, fontSize: next });
		}
	};

	return (
		<div className="settings-page-stack">
			<SettingsGroup
				title={t.settings.appearanceSectionPreview}
				action={
					hasAppearanceChanges ? (
						<Btn small onClick={resetAppearance}>
							{t.settings.appearanceResetDefaults}
						</Btn>
					) : undefined
				}
				bare
			>
				<div className="appearance-live-preview">
					<div className="appearance-preview-user">
						<span>{t.settings.appearancePreviewUser}</span>
					</div>
					<div className="appearance-preview-assistant">
						<span>{t.settings.appearancePreviewAssistantPrefix}</span>
						<code>{t.settings.appearancePreviewAssistantCode}</code>
						<span>{t.settings.appearancePreviewAssistantSuffix}</span>
					</div>
				</div>
			</SettingsGroup>

			<SettingsGroup title={t.settings.appearanceSectionInterface}>
				<Row label={t.settings.theme} settingId="theme" wrap>
					<div className="theme-preview-grid">
						{themeOptions.map((o) => (
							<button
								key={o.id}
								type="button"
								className={`theme-preview-card ${settings.theme === o.id ? "active" : ""}`}
								aria-pressed={settings.theme === o.id}
								onClick={() => onChange({ ...settings, theme: o.id })}
							>
								<span className={`theme-thumb ${o.id}`} aria-hidden="true">
									{o.id === "system" ? (
										<>
											<span className="theme-thumb-half light" />
											<span className="theme-thumb-half dark" />
										</>
									) : (
										<>
											<span className="theme-thumb-side" />
											<span className="theme-thumb-main">
												<span className="theme-thumb-line" />
												<span className="theme-thumb-dot" />
											</span>
										</>
									)}
								</span>
								<span className="theme-preview-label">{o.label}</span>
							</button>
						))}
					</div>
				</Row>
				<Row label={t.settings.fontSize} settingId="fontSize">
					<div className="font-size-stepper">
						<button
							type="button"
							className="font-size-step-btn"
							disabled={settings.fontSize <= MIN_FONT_SIZE}
							aria-label={t.settings.fontSizeDecrease}
							onClick={() => stepFontSize(-1)}
						>
							<MinusIcon size={13} />
						</button>
						<button
							type="button"
							className="font-size-readout mono"
							title={t.settings.reset}
							onClick={() => onChange({ ...settings, fontSize: DEFAULT_SETTINGS.fontSize })}
						>
							{settings.fontSize}px
						</button>
						<button
							type="button"
							className="font-size-step-btn"
							disabled={settings.fontSize >= MAX_FONT_SIZE}
							aria-label={t.settings.fontSizeIncrease}
							onClick={() => stepFontSize(1)}
						>
							<PlusIcon size={13} />
						</button>
					</div>
				</Row>
				<Row label={t.settings.density} settingId="density">
					<Tabs
						value={settings.density}
						onValueChange={(v) => onChange({ ...settings, density: v as Density })}
						variant="segment"
					>
						<TabsList className="border border-border bg-secondary/60 p-0.5">
							{densityOptions.map((o) => (
								<TabsTrigger key={o.id} value={o.id} className="px-2.5 py-1 text-xs">
									{o.label}
								</TabsTrigger>
							))}
						</TabsList>
					</Tabs>
				</Row>
			</SettingsGroup>

			<SettingsGroup title={t.settings.appearanceSectionTypography}>
				<Row
					label={t.settings.chatFontFamily}
					hint={t.settings.chatFontFamilyHint}
					settingId="chatFontFamily"
				>
					<SettingSelect
						value={settings.chatFontFamily}
						onChange={(v) =>
							onChange({
								...settings,
								chatFontFamily: v as typeof settings.chatFontFamily,
							})
						}
						options={[
							{ value: "system", label: t.settings.fontSystem },
							{ value: "openMono", label: t.settings.fontOpenMono },
							{ value: "lxgwWenkai", label: t.settings.fontLxgwWenkai },
							{ value: "zhuqueFangsong", label: t.settings.fontZhuqueFangsong },
						]}
					/>
				</Row>
				<Row label={t.settings.chatContentWidth} settingId="chatContentWidth">
					<Tabs
						value={settings.chatContentWidth}
						onValueChange={(v) =>
							onChange({
								...settings,
								chatContentWidth: v as typeof settings.chatContentWidth,
							})
						}
						variant="segment"
					>
						<TabsList className="border border-border bg-secondary/60 p-0.5">
							{[
								{ id: "standard", label: t.settings.chatWidthStandard },
								{ id: "wide", label: t.settings.chatWidthWide },
								{ id: "extraWide", label: t.settings.chatWidthExtraWide },
							].map((o) => (
								<TabsTrigger key={o.id} value={o.id} className="px-2.5 py-1 text-xs">
									{o.label}
								</TabsTrigger>
							))}
						</TabsList>
					</Tabs>
				</Row>
				<Row label={t.settings.chatLineSpacing} settingId="chatLineSpacing">
					<Tabs
						value={settings.chatLineSpacing}
						onValueChange={(v) =>
							onChange({
								...settings,
								chatLineSpacing: v as typeof settings.chatLineSpacing,
							})
						}
						variant="segment"
					>
						<TabsList className="border border-border bg-secondary/60 p-0.5">
							{[
								{ id: "compact", label: t.settings.lineSpacingCompact },
								{ id: "standard", label: t.settings.lineSpacingStandard },
								{ id: "relaxed", label: t.settings.lineSpacingRelaxed },
							].map((o) => (
								<TabsTrigger key={o.id} value={o.id} className="px-2.5 py-1 text-xs">
									{o.label}
								</TabsTrigger>
							))}
						</TabsList>
					</Tabs>
				</Row>
			</SettingsGroup>
		</div>
	);
}
