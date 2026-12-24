import { useCallback, useEffect, useRef, useState } from "react";
import type { MessageCatalog } from "../i18n";
import {
	ArchiveIcon,
	BarChartIcon,
	BoltIcon,
	ChevronLeftIcon,
	EditIcon,
	GridIcon,
	InfoIcon,
	SettingsIcon,
	SparkleIcon,
	WrenchIcon,
} from "../icons";
import type {
	PiArchivedSession,
	UpdateInfo,
	UpdateInstallResult,
	UpdateProgress,
} from "../pi";
import type { AppSettings } from "../settings";
import { UsageStats } from "./UsageStats";
import { Button } from "./motion/button";
import { SharedLayoutBg } from "./motion/shared-layout-bg";
import { AboutTab } from "./settings/AboutTab";
import { AppearanceTab } from "./settings/AppearanceTab";
import { ArchivedTab } from "./settings/ArchivedTab";
import { ExtensionsTab } from "./settings/ExtensionsTab";
import { GeneralTab } from "./settings/GeneralTab";
import { McpTab } from "./settings/McpTab";
import { PromptTab } from "./settings/PromptTab";
import { ProvidersTab } from "./settings/ProvidersTab";
import { WindowControls, windowDragProps } from "./TitleBar";
import { isWin } from "../platform";
import { cn } from "@/lib/utils";

export type SettingsPage =
	| "general"
	| "appearance"
	| "providers"
	| "mcp"
	| "prompt"
	| "extensions"
	| "archived"
	| "usage"
	| "about";

export function SettingsPanel({
	t,
	settings,
	onChange,
	sessionDir,
	archived,
	onRestore,
	onPurge,
	onPurgeAll,
	onPurgeProject,
	onViewArchived,
	onCompactArchived,
	onClose,
	onOpenSessionDir,
	onOpenScopedModels,
	onReload,
	onOpenLlama,
	workspace,
	noProject,
	trustDecision,
	trustDefault,
	onSetProjectTrust,
	onSetDefaultTrust,
	projects,
	onCustomProvidersChanged,
	initialPage,
	updateInfo,
	checkingUpdates,
	updateProgress,
	updateInstallResult,
	updateError,
	onCheckUpdates,
	onInstallUpdate,
	onCancelUpdate,
}: {
	t: MessageCatalog;
	settings: AppSettings;
	onChange: (s: AppSettings) => void;
	sessionDir: string;
	archived: PiArchivedSession[];
	onRestore: (path: string) => void;
	onPurge: (path: string) => void;
	onPurgeAll: () => void;
	onPurgeProject: (project: string | null) => void;
	onViewArchived: (path: string, title: string) => void;
	onCompactArchived: (path: string) => void;
	onClose: () => void;
	onOpenSessionDir: () => void;
	onOpenScopedModels: () => void;
	onReload: () => void;
	onOpenLlama: () => void;
	workspace: string | null;
	/** True when the workspace is the internal no-project directory. */
	noProject?: boolean;
	trustDecision: boolean | null;
	trustDefault: string;
	onSetProjectTrust: (decision: boolean | null) => void;
	onSetDefaultTrust: (value: string) => void;
	/** Known workspace paths (from sessions), for scope dropdowns. */
	projects: string[];
	/** Fired after custom providers / models.json change so host can reconnect. */
	onCustomProvidersChanged?: () => void;
	/** Page to open on mount (menu commands jump straight to About). */
	initialPage?: SettingsPage | null;
	/** Latest known update state, owned by the host. */
	updateInfo?: UpdateInfo | null;
	checkingUpdates?: boolean;
	updateProgress?: UpdateProgress | null;
	updateInstallResult?: UpdateInstallResult | null;
	updateError?: string | null;
	onCheckUpdates?: () => void;
	onInstallUpdate?: () => void;
	onCancelUpdate?: () => void;
}) {
	const [page, setPage] = useState<SettingsPage>(initialPage ?? "general");
	const [toastMsg, setToastMsg] = useState<string | null>(null);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);
	const toastTimerRef = useRef<number>(0);
	const errorTimerRef = useRef<number>(0);

	useEffect(
		() => () => {
			window.clearTimeout(toastTimerRef.current);
			window.clearTimeout(errorTimerRef.current);
		},
		[],
	);

	const notify = useCallback((msg: string) => {
		setToastMsg(msg);
		window.clearTimeout(toastTimerRef.current);
		toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 2200);
	}, []);
	const notifyError = useCallback((msg: string) => {
		setErrorMsg(msg);
		window.clearTimeout(errorTimerRef.current);
		errorTimerRef.current = window.setTimeout(() => setErrorMsg(null), 4000);
	}, []);

	const navGroups: {
		label: string;
		items: { id: SettingsPage; label: string; icon: React.ReactNode }[];
	}[] = [
		{
			label: t.settings.groupBasic,
			items: [
				{ id: "general", label: t.settings.general, icon: <SettingsIcon size={15} /> },
				{ id: "appearance", label: t.settings.appearance, icon: <SparkleIcon size={15} /> },
			],
		},
		{
			label: t.settings.groupAgent,
			items: [
				{ id: "providers", label: t.settings.providers, icon: <BoltIcon size={15} /> },
				{ id: "mcp", label: t.settings.mcp, icon: <WrenchIcon size={15} /> },
				{ id: "prompt", label: t.settings.systemPrompt, icon: <EditIcon size={15} /> },
				{ id: "extensions", label: t.settings.extensions, icon: <GridIcon size={15} /> },
			],
		},
		{
			label: t.settings.groupData,
			items: [
				{ id: "usage", label: t.settings.usage, icon: <BarChartIcon size={15} /> },
				{ id: "archived", label: t.sidebar.archived, icon: <ArchiveIcon size={15} /> },
				{ id: "about", label: t.settings.about, icon: <InfoIcon size={15} /> },
			],
		},
	];
	const activePageLabel =
		navGroups.flatMap((g) => g.items).find((i) => i.id === page)?.label ?? t.settings.title;

	return (
		<div className="settings-panel">
			<nav className="settings-nav">
				<div className="settings-nav-top" {...windowDragProps}>
					<Button
						variant="ghost"
						size="sm"
						className="settings-back justify-start rounded-lg"
						onClick={onClose}
					>
						<ChevronLeftIcon size={15} />
						<span>{t.settings.back}</span>
					</Button>
				</div>
				<div className="settings-nav-scroll">
					{navGroups.map((group) => (
						<div className="settings-nav-group" key={group.label}>
							<div className="settings-nav-group-label">{group.label}</div>
							<SharedLayoutBg
								inset={0}
								pillClassName="rounded-lg bg-foreground/[0.055]"
								className="gap-0.5"
							>
								{group.items.map((item) => (
									<div key={item.id}>
										<button
											type="button"
											className={`settings-nav-item ${page === item.id ? "active" : ""}`}
											onClick={() => setPage(item.id)}
										>
											{item.icon}
											<span>{item.label}</span>
										</button>
									</div>
								))}
							</SharedLayoutBg>
						</div>
					))}
				</div>
			</nav>

			<div className="settings-content">
				<header
					className={cn("settings-topbar", isWin && "has-win-controls")}
					{...windowDragProps}
				>
					<h2>{activePageLabel}</h2>
					<WindowControls t={t} />
				</header>

				<div className="settings-canvas">
				<div className="settings-body">
					{(toastMsg || errorMsg) && (
						<div className={`settings-flash ${errorMsg ? "error" : ""}`}>
							{errorMsg ?? toastMsg}
						</div>
					)}

					{page === "appearance" && (
						<AppearanceTab t={t} settings={settings} onChange={onChange} />
					)}

					{page === "general" && (
						<GeneralTab
							t={t}
							settings={settings}
							onChange={onChange}
							onOpenScopedModels={onOpenScopedModels}
							onOpenLlama={onOpenLlama}
							workspace={workspace}
							noProject={noProject}
							trustDecision={trustDecision}
							trustDefault={trustDefault}
							onSetProjectTrust={onSetProjectTrust}
							onSetDefaultTrust={onSetDefaultTrust}
						/>
					)}

					{page === "providers" && (
						<ProvidersTab
							t={t}
							onNotify={notify}
							onNotifyError={notifyError}
							onCustomProvidersChanged={onCustomProvidersChanged}
						/>
					)}

					{page === "mcp" && (
						<McpTab
							t={t}
							workspace={workspace}
							projects={projects}
							onNotify={notify}
							onNotifyError={notifyError}
						/>
					)}

					{page === "prompt" && <PromptTab t={t} settings={settings} onChange={onChange} />}

					{page === "extensions" && (
						<ExtensionsTab
							t={t}
							workspace={workspace}
							projects={projects}
							onReload={onReload}
							onNotify={notify}
							onNotifyError={notifyError}
						/>
					)}

					{page === "about" && (
						<AboutTab
							t={t}
							sessionDir={sessionDir}
							onOpenSessionDir={onOpenSessionDir}
							updateInfo={updateInfo}
							checkingUpdates={checkingUpdates}
							updateProgress={updateProgress}
							updateInstallResult={updateInstallResult}
							updateError={updateError}
							onCheckUpdates={onCheckUpdates}
							onInstallUpdate={onInstallUpdate}
							onCancelUpdate={onCancelUpdate}
							onNotify={notify}
							onNotifyError={notifyError}
						/>
					)}

					{page === "usage" && (
						<section className="settings-section">
							<h3>{t.settings.usage}</h3>
							<UsageStats t={t} lang={settings.language} />
						</section>
					)}

					{page === "archived" && (
						<ArchivedTab
							t={t}
							language={settings.language}
							archived={archived}
							onRestore={onRestore}
							onPurge={onPurge}
							onPurgeAll={onPurgeAll}
							onPurgeProject={onPurgeProject}
							onViewArchived={onViewArchived}
							onCompactArchived={onCompactArchived}
						/>
					)}
				</div>
				</div>
			</div>
		</div>
	);
}
