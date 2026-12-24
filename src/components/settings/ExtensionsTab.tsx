import { useCallback, useEffect, useState } from "react";
import type { MessageCatalog } from "../../i18n";
import { RefreshIcon } from "../../icons";
import { formatDownloads, loadPackagesCatalog, type CatalogPackage } from "../../packages-catalog";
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
import { Input } from "../motion/input";
import { Loader } from "../motion/loader";
import { Tabs, TabsList, TabsTrigger } from "../motion/tabs";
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
	const [packageScope, setPackageScope] = useState<string>("");
	const skillProject = skillProjectSel ?? workspace ?? null;
	const activePackageWorkspace = packageScope || skillProject;
	const cacheHit = extensionCache && extensionCache.workspace === activePackageWorkspace;
	const [packages, setPackages] = useState<PiPackageEntry[]>(() =>
		cacheHit ? (extensionCache?.packages ?? []) : [],
	);
	const [skills, setSkills] = useState<PiSkillEntry[]>(() =>
		cacheHit ? (extensionCache?.skills ?? []) : [],
	);
	const [packagesLoading, setPackagesLoading] = useState(!cacheHit);
	const [skillsLoading, setSkillsLoading] = useState(!cacheHit);
	const [customSource, setCustomSource] = useState("");
	const [busySource, setBusySource] = useState<string | null>(null);
	const [pendingRemove, setPendingRemove] = useState<{ source: string; local: boolean } | null>(
		null,
	);
	const [catalog, setCatalog] = useState<CatalogPackage[]>([]);
	useEffect(() => {
		if (extTab !== "packages" || catalog.length > 0) return;
		let cancelled = false;
		void loadPackagesCatalog().then((items) => {
			if (!cancelled) setCatalog(items);
		});
		return () => {
			cancelled = true;
		};
	}, [extTab, catalog.length]);

	const refreshPackages = useCallback(async () => {
		if (!extensionCache) {
			setPackagesLoading(true);
			setSkillsLoading(true);
		} else if (extensionCache.workspace !== activePackageWorkspace) {
			setPackagesLoading(true);
			setSkillsLoading(true);
		}
		try {
			const pkgs = await piPackages(activePackageWorkspace);
			const skillList = await piInstalledSkills(pkgs, skillProject);
			setPackages(pkgs);
			setSkills(skillList);
			extensionCache = { packages: pkgs, skills: skillList, workspace: activePackageWorkspace };
		} catch {
			if (!extensionCache) {
				setPackages([]);
				setSkills([]);
			}
		} finally {
			setPackagesLoading(false);
			setSkillsLoading(false);
		}
	}, [activePackageWorkspace, skillProject]);
	useEffect(() => {
		void refreshPackages();
	}, [refreshPackages]);

	const targetInstallLocal = Boolean(packageScope);
	const targetInstallScope = targetInstallLocal ? "project" : "user";
	const installedNamesInTargetScope = new Set(
		packages
			.filter((p) => p.packageName && p.scope === targetInstallScope)
			.map((p) => p.packageName as string),
	);
	const installedSources = new Set(packages.map((p) => `${p.scope}:${p.source}`));
	const scopeOptions = Array.from(new Set([...projects, ...(workspace ? [workspace] : [])]));

	const handleInstall = async (source: string) => {
		const local = Boolean(packageScope);
		const targetWorkspace = local ? packageScope : activePackageWorkspace;
		setBusySource(`${local ? "project" : "user"}:${source}`);
		try {
			await piPackageInstall(source, targetWorkspace, local);
			onNotify(t.settings.installSuccess);
			void refreshPackages();
		} catch (e) {
			onNotifyError(String(e));
		} finally {
			setBusySource(null);
		}
	};

	const handleRemove = async (source: string, local: boolean) => {
		const targetWorkspace = local ? packageScope || activePackageWorkspace : activePackageWorkspace;
		setBusySource(`${local ? "project" : "user"}:${source}`);
		try {
			await piPackageRemove(source, targetWorkspace, local);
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
						body: t.settings.removeConfirmBody.replace("{name}", pendingRemove.source),
						confirmLabel: t.settings.remove,
						onConfirm: () => void handleRemove(pendingRemove.source, pendingRemove.local),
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

			<Tabs
				value={extTab}
				onValueChange={(v) => setExtTab(v as "skills" | "packages")}
				variant="segment"
				className="ext-tabs"
			>
				<TabsList className="h-8 p-0.5 text-[12px]" aria-label={t.settings.extensions}>
					<TabsTrigger value="skills" className="h-7 px-3 text-[12px]">
						{t.settings.skillsTab}
					</TabsTrigger>
					<TabsTrigger value="packages" className="h-7 px-3 text-[12px]">
						{t.settings.packagesTab}
					</TabsTrigger>
				</TabsList>
			</Tabs>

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
							<Input
								className="flex-1 min-w-0"
								classNames={{ field: "h-8" }}
								value={skillQuery}
								placeholder={t.settings.searchSkills}
								spellCheck={false}
								onChange={setSkillQuery}
							/>
						</div>
					)}
					{skillsLoading ? (
						<div className="settings-loading">
							<Loader variant="spinner" size={16} />
							<span>{t.settings.loading}</span>
						</div>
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
						<div className="settings-loading">
							<Loader variant="spinner" size={16} />
							<span>{t.settings.loading}</span>
						</div>
					) : (
						<>
							<div className="mcp-toolbar">
								{scopeOptions.length > 0 && (
									<ScopeSelect
										value={packageScope}
										options={scopeOptions}
										allowEmpty={true}
										t={t}
										onChange={setPackageScope}
									/>
								)}
								<Input
									className="flex-1 min-w-0"
									classNames={{ field: "h-8" }}
									value={packageQuery}
									placeholder={t.settings.searchPackages}
									onChange={setPackageQuery}
								/>
							</div>
							<ul className="package-list">
								{catalog.filter((pkg) =>
									`${pkg.name} ${pkg.description} ${pkg.author}`
										.toLowerCase()
										.includes(packageQuery.trim().toLowerCase()),
								).map((pkg) => {
									const installed = installedNamesInTargetScope.has(pkg.name);
									const source = `npm:${pkg.name}`;
									const busy = busySource === `${targetInstallScope}:${source}`;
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
												<Btn
													small
													disabled={busy}
													onClick={() => void handleRemove(source, targetInstallLocal)}
												>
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
						<Input
							className="flex-1 min-w-0"
							classNames={{ field: "h-8" }}
							value={customSource}
							placeholder={t.settings.customSourcePlaceholder}
							onChange={setCustomSource}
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
							disabled={
								!customSource.trim() ||
								busySource === `${targetInstallScope}:${customSource.trim()}`
							}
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
								{packages.map((p) => {
									const isLocalPkg = p.scope === "project";
									const rowBusy = busySource === `${p.scope}:${p.source}`;
									return (
										<li key={`${p.scope}:${p.source}`}>
											<span className="installed-source" title={p.installedPath ?? undefined}>
												{p.source}
											</span>
											<span className={`skill-location ${isLocalPkg ? "project" : "user"}`}>
												{isLocalPkg
													? t.settings.packageScopeProject
													: t.settings.packageScopeUser}
											</span>
											<Btn
												kind="danger"
												small
												disabled={rowBusy}
												onClick={() =>
													setPendingRemove({
														source: p.source,
														local: isLocalPkg,
													})
												}
											>
												{t.settings.remove}
											</Btn>
										</li>
									);
								})}
							</ul>
						</>
					)}
				</>
			)}
		</section>
	);
}
