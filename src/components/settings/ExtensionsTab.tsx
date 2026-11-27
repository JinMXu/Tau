import { useCallback, useEffect, useState } from "react";
import type { MessageCatalog } from "../../i18n";
import { RefreshIcon } from "../../icons";
import { formatDownloads, PACKAGES_CATALOG } from "../../packages-catalog";
import {
	piInstalledSkills,
	piPackageInstall,
	piPackageRemove,
	piPackages,
	type PiPackageEntry,
	type PiSkillEntry,
} from "../../pi";
import { ConfirmDialog } from "../ConfirmDialog";
import { IconActionButton } from "../motion/button";
import { ScopeSelect } from "../ScopeSelect";
import { Btn } from "./shared";

// Session-scoped cache so re-entering Extensions renders immediately.
let extensionCache: {
	packages: PiPackageEntry[];
	skills: PiSkillEntry[];
	workspace: string | null;
} | null = null;

export function invalidateExtensionCache() {
	extensionCache = null;
}

function SkillsList({
	skills,
	skillQuery,
	workspace,
	t,
}: {
	skills: PiSkillEntry[];
	skillQuery: string;
	workspace: string | null;
	t: MessageCatalog;
}) {
	const q = skillQuery.trim().toLowerCase();
	const match = (s: PiSkillEntry) =>
		!q || `${s.name} ${s.description ?? ""}`.toLowerCase().includes(q);
	const groups = [
		{ id: "user", label: t.settings.skillsUser, items: skills.filter((s) => s.location === "user") },
		{
			id: "project",
			label: t.settings.skillsProject,
			items: skills.filter((s) => s.location === "project"),
		},
		{
			id: "package",
			label: t.settings.skillsPackage,
			items: skills.filter((s) => s.location === "package"),
		},
	];
	const visible = groups.filter((g) => g.items.length > 0);
	if (visible.length === 0) {
		return <div className="settings-empty">{t.settings.skillsNoMatches}</div>;
	}
	const shorten = (p?: string | null) => {
		if (!p) return "";
		if (workspace) {
			const norm = p.split("\\").join("/");
			const wsNorm = workspace.split("\\").join("/").replace(/\/$/, "");
			if (norm.toLowerCase().startsWith(`${wsNorm.toLowerCase()}/`)) {
				return norm.slice(wsNorm.length + 1);
			}
		}
		return p;
	};
	return (
		<>
			{visible.map((g) => (
				<div key={g.id} className="skill-group">
					<h4 className="settings-sub">
						{g.label}
						<span className="skill-group-count">{g.items.length}</span>
					</h4>
					<ul className="skill-list">
						{g.items.filter(match).map((s) => (
							<li key={`${s.location}-${s.name}`}>
								<div className="skill-name">{s.name}</div>
								{s.description && <div className="skill-desc">{s.description}</div>}
								{s.path && (
									<div className="skill-path" title={s.path}>
										{shorten(s.path)}
									</div>
								)}
								<span className={`skill-location ${s.location}`}>{s.location}</span>
							</li>
						))}
					</ul>
				</div>
			))}
		</>
	);
}

export function ExtensionsTab({
	t,
	workspace,
	projects,
	onReload,
	onNotify,
	onNotifyError,
}: {
	t: MessageCatalog;
	workspace: string | null;
	projects: string[];
	onReload: () => void;
	onNotify: (msg: string) => void;
	onNotifyError: (msg: string) => void;
}) {
	const [packageQuery, setPackageQuery] = useState("");
	const [skillQuery, setSkillQuery] = useState("");
	const [extTab, setExtTab] = useState<"skills" | "packages">("skills");
	const [skillProjectSel, setSkillProjectSel] = useState<string | null>(null);
	const skillProject = skillProjectSel ?? workspace ?? null;
	const cacheHit = extensionCache && extensionCache.workspace === skillProject;
	const [packages, setPackages] = useState<PiPackageEntry[]>(() => extensionCache?.packages ?? []);
	const [skills, setSkills] = useState<PiSkillEntry[]>(() =>
		cacheHit ? (extensionCache?.skills ?? []) : [],
	);
	const [packagesLoading, setPackagesLoading] = useState(!extensionCache);
	const [skillsLoading, setSkillsLoading] = useState(!cacheHit);
	const [customSource, setCustomSource] = useState("");
	const [busySource, setBusySource] = useState<string | null>(null);
	const [pendingRemove, setPendingRemove] = useState<string | null>(null);

	const refreshPackages = useCallback(async () => {
		if (!extensionCache) {
			setPackagesLoading(true);
			setSkillsLoading(true);
		} else if (extensionCache.workspace !== skillProject) {
			setSkillsLoading(true);
		}
		try {
			const pkgs = await piPackages();
			const skillList = await piInstalledSkills(pkgs, skillProject);
			setPackages(pkgs);
			setSkills(skillList);
			extensionCache = { packages: pkgs, skills: skillList, workspace: skillProject };
		} catch {
			if (!extensionCache) {
				setPackages([]);
				setSkills([]);
			}
		} finally {
			setPackagesLoading(false);
			setSkillsLoading(false);
		}
	}, [skillProject]);
	useEffect(() => {
		void refreshPackages();
	}, [refreshPackages]);

	const installedNames = new Set(
		packages.filter((p) => p.packageName).map((p) => p.packageName as string),
	);
	const installedSources = new Set(packages.map((p) => p.source));
	const scopeOptions = Array.from(new Set([...projects, ...(workspace ? [workspace] : [])]));

	const handleInstall = async (source: string) => {
		setBusySource(source);
		try {
			await piPackageInstall(source);
			onNotify(t.settings.installSuccess);
			void refreshPackages();
		} catch (e) {
			onNotifyError(String(e));
		} finally {
			setBusySource(null);
		}
	};

	const handleRemove = async (source: string) => {
		setBusySource(source);
		try {
			await piPackageRemove(source);
			onNotify(t.settings.removeSuccess);
			void refreshPackages();
		} catch (e) {
			onNotifyError(String(e));
		} finally {
			setBusySource(null);
		}
	};

	return (
		<section className="settings-section">
			{pendingRemove && (
				<ConfirmDialog
					t={t}
					state={{
						title: t.settings.removeConfirmTitle,
						body: t.settings.removeConfirmBody.replace("{name}", pendingRemove),
						confirmLabel: t.settings.remove,
						onConfirm: () => void handleRemove(pendingRemove),
					}}
					onClose={() => setPendingRemove(null)}
				/>
			)}
			<div className="settings-section-title-row">
				<h3>{t.settings.extensions}</h3>
				<div className="settings-section-actions">
					<IconActionButton icon={<RefreshIcon size={12} />} onClick={onReload}>
						{t.settings.reload}
					</IconActionButton>
					<IconActionButton icon={<RefreshIcon size={12} />} onClick={refreshPackages}>
						{t.sidebar.refresh}
					</IconActionButton>
				</div>
			</div>
			<p className="settings-hint">{t.settings.extensionsHint}</p>

			<div className="usage-toggle ext-tabs" role="tablist" aria-label={t.settings.extensions}>
				<button
					role="tab"
					aria-selected={extTab === "skills"}
					className={extTab === "skills" ? "active" : ""}
					onClick={() => setExtTab("skills")}
				>
					{t.settings.skillsTab}
				</button>
				<button
					role="tab"
					aria-selected={extTab === "packages"}
					className={extTab === "packages" ? "active" : ""}
					onClick={() => setExtTab("packages")}
				>
					{t.settings.packagesTab}
				</button>
			</div>

			{extTab === "skills" ? (
				<>
					<p className="settings-hint">{t.settings.skillsHint}</p>
					{scopeOptions.length > 0 && (
						<div className="mcp-toolbar">
							<ScopeSelect
								value={skillProject ?? ""}
								options={scopeOptions}
								allowEmpty={false}
								t={t}
								onChange={setSkillProjectSel}
							/>
							<input
								className="mcp-search"
								value={skillQuery}
								placeholder={t.settings.searchSkills}
								spellCheck={false}
								onChange={(e) => setSkillQuery(e.target.value)}
							/>
						</div>
					)}
					{skillsLoading ? (
						<div className="settings-loading">{t.settings.loading}</div>
					) : skills.length === 0 ? (
						<div className="settings-empty">{t.settings.emptySkills}</div>
					) : (
						<SkillsList
							skills={skills}
							skillQuery={skillQuery}
							workspace={skillProject}
							t={t}
						/>
					)}
				</>
			) : null}

			{extTab === "packages" && (
				<>
					<h4 className="settings-sub">{t.settings.packages}</h4>
					{packagesLoading ? (
						<div className="settings-loading">{t.settings.loading}</div>
					) : (
						<>
							<div className="package-search-row">
								<input
									value={packageQuery}
									placeholder={t.settings.searchPackages}
									onChange={(e) => setPackageQuery(e.target.value)}
								/>
							</div>
							<ul className="package-list">
								{PACKAGES_CATALOG.filter((pkg) =>
									`${pkg.name} ${pkg.description} ${pkg.author}`
										.toLowerCase()
										.includes(packageQuery.trim().toLowerCase()),
								).map((pkg) => {
									const installed = installedNames.has(pkg.name);
									const source = `npm:${pkg.name}`;
									const busy = busySource === source;
									return (
										<li
											key={pkg.name}
											className={`package-item ${installed ? "installed" : ""}`}
										>
											<div className="package-info">
												<div className="package-name">
													{pkg.name}
													{installed && (
														<span className="package-badge">{t.settings.installed}</span>
													)}
												</div>
												<div className="package-desc">{pkg.description}</div>
												<div className="package-meta">
													<span>{formatDownloads(pkg.downloads)}/mo</span>
													{pkg.types.map((ty) => (
														<span key={ty} className="package-type">
															{ty}
														</span>
													))}
													<span>{pkg.author}</span>
												</div>
											</div>
											{installed ? (
												<Btn small disabled={busy} onClick={() => void handleRemove(source)}>
													{busy ? t.settings.packageBusy : t.settings.remove}
												</Btn>
											) : (
												<Btn
													kind="primary"
													small
													disabled={busy}
													onClick={() => void handleInstall(source)}
												>
													{busy ? t.settings.packageBusy : t.settings.install}
												</Btn>
											)}
										</li>
									);
								})}
							</ul>
						</>
					)}

					<h4 className="settings-sub">{t.settings.customSource}</h4>
					<p className="settings-hint">{t.settings.customSourceHint}</p>
					<div className="custom-source-row">
						<input
							value={customSource}
							placeholder={t.settings.customSourcePlaceholder}
							onChange={(e) => setCustomSource(e.target.value)}
							onKeyDown={(e) => {
								if (e.key === "Enter" && customSource.trim()) {
									void handleInstall(customSource.trim());
									setCustomSource("");
								}
							}}
						/>
						<Btn
							kind="primary"
							small
							disabled={!customSource.trim() || busySource === customSource.trim()}
							onClick={() => {
								void handleInstall(customSource.trim());
								setCustomSource("");
							}}
						>
							{t.settings.installSource}
						</Btn>
					</div>
					{installedSources.size > 0 && (
						<>
							<h4 className="settings-sub">{t.settings.installed}</h4>
							<ul className="installed-source-list">
								{packages.map((p) => (
									<li key={p.source}>
										<span className="installed-source" title={p.installedPath ?? undefined}>
											{p.source}
										</span>
										<Btn
											kind="danger"
											small
											disabled={busySource === p.source}
											onClick={() => setPendingRemove(p.source)}
										>
											{t.settings.remove}
										</Btn>
									</li>
								))}
							</ul>
						</>
					)}
				</>
			)}
		</section>
	);
}
