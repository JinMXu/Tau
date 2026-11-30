import type { MessageCatalog } from "../../i18n";
import type { AppSettings, Density, Theme } from "../../settings";
import { Tabs, TabsList, TabsTrigger } from "../motion/tabs";
import { Row, SettingSelect } from "./shared";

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

	return (
		<section className="settings-section">
			<h3>{t.settings.appearance}</h3>
			<Row label={t.settings.theme}>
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
			<Row label={t.settings.fontSize}>
				<SettingSelect
					value={String(settings.fontSize)}
					onChange={(v) => onChange({ ...settings, fontSize: Number(v) })}
					options={[13, 14, 15, 16, 17].map((n) => ({
						value: String(n),
						label: `${n}px`,
					}))}
				/>
			</Row>
			<Row label={t.settings.density}>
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
			<Row label={t.settings.chatFontFamily} hint={t.settings.chatFontFamilyHint}>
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
						{ value: "lxgwWenkai", label: t.settings.fontLxgwWenkai },
						{ value: "zhuqueFangsong", label: t.settings.fontZhuqueFangsong },
					]}
				/>
			</Row>
			<Row label={t.settings.chatContentWidth}>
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
			<Row label={t.settings.chatLineSpacing}>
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
		</section>
	);
}
