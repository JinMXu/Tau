import type { MessageCatalog } from "../../i18n";
import type { AppSettings, ColorScale, Density, Theme } from "../../settings";
import { Row, SettingSelect } from "./shared";

const COLOR_SCALES: { id: ColorScale; label: string; swatch: string[] }[] = [
	{ id: "mist", label: "Mist", swatch: ["#efece6", "#faf8f5", "#c85a32"] },
	{ id: "paper", label: "Paper", swatch: ["#eeeee5", "#fbfbf5", "#c85a32"] },
	{ id: "sand", label: "Sand", swatch: ["#ebe5dc", "#faf6f0", "#c85a32"] },
	{ id: "gray", label: "Gray", swatch: ["#ececec", "#fafafa", "#c85a32"] },
	{ id: "forest", label: "Forest", swatch: ["#e8eee6", "#f8faf7", "#2f734b"] },
	{ id: "ocean", label: "Ocean", swatch: ["#e7edf1", "#f7fafc", "#2f6b94"] },
];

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
			<Row label={t.settings.colorScale}>
				<div className="color-scale-grid">
					{COLOR_SCALES.map((c) => (
						<button
							key={c.id}
							className={`color-scale ${settings.colorScale === c.id ? "active" : ""}`}
							title={c.label}
							onClick={() => onChange({ ...settings, colorScale: c.id })}
						>
							<span className="swatches">
								{c.swatch.map((color, i) => (
									<span key={i} style={{ background: color }} />
								))}
							</span>
							<span className="scale-name">{c.label}</span>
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
				<div className="segmented">
					{densityOptions.map((o) => (
						<button
							key={o.id}
							className={settings.density === o.id ? "active" : ""}
							onClick={() => onChange({ ...settings, density: o.id })}
						>
							{o.label}
						</button>
					))}
				</div>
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
				<div className="segmented">
					{[
						{ id: "standard", label: t.settings.chatWidthStandard },
						{ id: "wide", label: t.settings.chatWidthWide },
						{ id: "extraWide", label: t.settings.chatWidthExtraWide },
					].map((o) => (
						<button
							key={o.id}
							className={settings.chatContentWidth === o.id ? "active" : ""}
							onClick={() =>
								onChange({
									...settings,
									chatContentWidth: o.id as typeof settings.chatContentWidth,
								})
							}
						>
							{o.label}
						</button>
					))}
				</div>
			</Row>
			<Row label={t.settings.chatLineSpacing}>
				<div className="segmented">
					{[
						{ id: "compact", label: t.settings.lineSpacingCompact },
						{ id: "standard", label: t.settings.lineSpacingStandard },
						{ id: "relaxed", label: t.settings.lineSpacingRelaxed },
					].map((o) => (
						<button
							key={o.id}
							className={settings.chatLineSpacing === o.id ? "active" : ""}
							onClick={() =>
								onChange({
									...settings,
									chatLineSpacing: o.id as typeof settings.chatLineSpacing,
								})
							}
						>
							{o.label}
						</button>
					))}
				</div>
			</Row>
		</section>
	);
}
