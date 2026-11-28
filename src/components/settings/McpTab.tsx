import { useCallback, useEffect, useState } from "react";
import type { MessageCatalog } from "../../i18n";
import { PlusIcon, RefreshIcon } from "../../icons";
import {
	piMcpRemoveServer,
	piMcpServers,
	piMcpSetDisabled,
	piPackageInstall,
	piPackages,
	type McpServerEntry,
} from "../../pi";
import { McpServerDialog } from "../McpServerDialog";
import { IconActionButton } from "../motion/button";
import { Input } from "../motion/input";
import { Switch } from "../motion/switch";
import { ScopeSelect } from "../ScopeSelect";
import { invalidateExtensionCache } from "./ExtensionsTab";
import { Btn } from "./shared";

export function McpTab({
	t,
	workspace,
	projects,
	onNotify,
	onNotifyError,
}: {
	t: MessageCatalog;
	workspace: string | null;
	projects: string[];
	onNotify: (msg: string) => void;
	onNotifyError: (msg: string) => void;
}) {
	const [mcpServers, setMcpServers] = useState<McpServerEntry[]>([]);
	const [mcpDialogOpen, setMcpDialogOpen] = useState(false);
	const [mcpEditing, setMcpEditing] = useState<McpServerEntry | null>(null);
	const [mcpConfirmDelete, setMcpConfirmDelete] = useState<string | null>(null);
	const [mcpScopeSel, setMcpScopeSel] = useState<string | null>(null);
	const [mcpQuery, setMcpQuery] = useState("");
	const [adapterCheckDone, setAdapterCheckDone] = useState(false);
	const [mcpAdapterInstalled, setMcpAdapterInstalled] = useState(true);
	const [installingAdapter, setInstallingAdapter] = useState(false);

	const mcpScope = mcpScopeSel ?? workspace ?? "";

	const refreshMcpServers = useCallback(async () => {
		try {
			setMcpServers(await piMcpServers(mcpScope || null));
		} catch {
			setMcpServers([]);
		}
	}, [mcpScope]);
	useEffect(() => {
		void refreshMcpServers();
	}, [refreshMcpServers]);

	const refreshAdapterStatus = useCallback(() => {
		piPackages()
			.then((pkgs) => {
				setMcpAdapterInstalled(pkgs.some((p) => p.packageName === "pi-mcp-adapter"));
			})
			.catch(() => {
				setMcpAdapterInstalled(true);
			})
			.finally(() => setAdapterCheckDone(true));
	}, []);
	useEffect(() => {
		refreshAdapterStatus();
	}, [refreshAdapterStatus]);

	useEffect(() => {
		if (!mcpConfirmDelete) return;
		const timer = window.setTimeout(() => setMcpConfirmDelete(null), 3000);
		return () => window.clearTimeout(timer);
	}, [mcpConfirmDelete]);

	const installAdapter = async () => {
		setInstallingAdapter(true);
		try {
			await piPackageInstall("npm:pi-mcp-adapter");
			invalidateExtensionCache();
			onNotify(t.settings.installSuccess);
			refreshAdapterStatus();
		} catch (e) {
			onNotifyError(String(e));
		} finally {
			setInstallingAdapter(false);
		}
	};

	const toggleMcpServer = async (entry: McpServerEntry) => {
		try {
			await piMcpSetDisabled(entry.name, !entry.disabled, mcpScope || null);
			void refreshMcpServers();
			onNotify(
				(entry.disabled ? t.settings.mcpEnabled : t.settings.mcpDisabled).replace(
					"{name}",
					entry.name,
				),
			);
		} catch (e) {
			onNotifyError(String(e));
		}
	};

	const deleteMcpServer = async (entry: McpServerEntry) => {
		if (mcpConfirmDelete !== entry.name) {
			setMcpConfirmDelete(entry.name);
			return;
		}
		setMcpConfirmDelete(null);
		try {
			await piMcpRemoveServer(
				entry.source === "shared-project" ? "project" : "global",
				mcpScope || null,
				entry.name,
			);
			void refreshMcpServers();
			onNotify(t.settings.mcpDeleted.replace("{name}", entry.name));
		} catch (e) {
			onNotifyError(String(e));
		}
	};

	const mcpSourceLabel = (source: McpServerEntry["source"]): string => {
		switch (source) {
			case "shared-global":
				return t.settings.mcpSourceSharedGlobal;
			case "agents-global":
			case "agents-nested-global":
				return t.settings.mcpSourceAgentsGlobal;
			case "shared-project":
				return t.settings.mcpSourceProject;
			case "pi-project":
				return t.settings.mcpSourcePiProject;
			default:
				return t.settings.mcpSourcePiGlobal;
		}
	};

	const mcpCommandPreview = (entry: McpServerEntry): string => {
		const c = entry.config;
		if (entry.transport === "http") return typeof c.url === "string" ? c.url : "";
		if (entry.transport === "socket") return typeof c.socket === "string" ? c.socket : "";
		const args = Array.isArray(c.args)
			? c.args.filter((a): a is string => typeof a === "string").join(" ")
			: "";
		return [typeof c.command === "string" ? c.command : "", args].filter(Boolean).join(" ");
	};

	const mcpScopeOptions = Array.from(new Set([...projects, ...(workspace ? [workspace] : [])]));
	const mcpFiltered = mcpServers.filter((s) => {
		const q = mcpQuery.trim().toLowerCase();
		if (!q) return true;
		return s.name.toLowerCase().includes(q) || mcpCommandPreview(s).toLowerCase().includes(q);
	});

	return (
		<section className="settings-section">
			<div className="settings-section-title-row">
				<h3>{t.settings.mcp}</h3>
				<div className="settings-section-actions">
					<IconActionButton icon={<RefreshIcon size={12} />} onClick={refreshMcpServers}>
						{t.sidebar.refresh}
					</IconActionButton>
					<Btn
						small
						onClick={() => {
							setMcpConfirmDelete(null);
							setMcpEditing(null);
							setMcpDialogOpen(true);
						}}
					>
						<PlusIcon size={12} /> {t.settings.mcpAdd}
					</Btn>
				</div>
			</div>
			<p className="settings-hint">{t.settings.mcpHint}</p>

			{adapterCheckDone && !mcpAdapterInstalled && (
				<div className="mcp-adapter-notice">
					<span>{t.settings.mcpAdapterMissing}</span>
					<Btn small disabled={installingAdapter} onClick={() => void installAdapter()}>
						{installingAdapter ? t.settings.packageBusy : t.settings.mcpAdapterInstall}
					</Btn>
				</div>
			)}

			<div className="mcp-toolbar">
				<ScopeSelect
					value={mcpScope}
					options={mcpScopeOptions}
					t={t}
					onChange={setMcpScopeSel}
				/>
				<Input
					className="flex-1 min-w-0"
					classNames={{ field: "h-8" }}
					value={mcpQuery}
					placeholder={t.settings.mcpSearchPlaceholder}
					spellCheck={false}
					onChange={setMcpQuery}
				/>
			</div>

			{mcpServers.length === 0 ? (
				<p className="settings-hint">{t.settings.mcpEmpty}</p>
			) : (
				<>
					<h4 className="settings-sub">
						{t.settings.mcpInstalled.replace("{count}", String(mcpFiltered.length))}
					</h4>
					<ul className="provider-list">
						{mcpFiltered.map((entry) => (
							<li className="mcp-row" key={entry.name}>
								<span className={`mcp-dot ${entry.disabled ? "off" : ""}`} />
								<div className="mcp-info">
									<div className="mcp-name-line">
										<span className="provider-name">{entry.name}</span>
										<span className="provider-status" title={entry.sourcePath}>
											{mcpSourceLabel(entry.source)}
										</span>
									</div>
									<span className="mcp-cmd mono">
										{entry.transport} · {mcpCommandPreview(entry)}
									</span>
								</div>
								<div className="mcp-actions">
									{entry.editable && (
										<>
											<Btn
												small
												onClick={() => {
													setMcpConfirmDelete(null);
													setMcpEditing(entry);
													setMcpDialogOpen(true);
												}}
											>
												{t.settings.editProvider}
											</Btn>
											<Btn
												kind={mcpConfirmDelete === entry.name ? "danger" : "secondary"}
												small
												onClick={() => void deleteMcpServer(entry)}
											>
												{mcpConfirmDelete === entry.name
													? t.settings.deleteProviderConfirm
													: t.settings.deleteProvider}
											</Btn>
										</>
									)}
									<Switch
										checked={!entry.disabled}
										onCheckedChange={() => void toggleMcpServer(entry)}
										ariaLabel={t.settings.mcpEnabled.replace("{name}", entry.name)}
									/>
								</div>
							</li>
						))}
					</ul>
					{mcpServers.some((e) => !e.editable) && (
						<p className="settings-hint">{t.settings.mcpReadonlyHint}</p>
					)}
				</>
			)}

			<McpServerDialog
				open={mcpDialogOpen}
				editing={mcpEditing}
				existingNames={mcpServers.map((s) => s.name)}
				projects={mcpScopeOptions}
				scopeProject={mcpScope || null}
				t={t}
				onClose={() => setMcpDialogOpen(false)}
				onSaved={onNotify}
				onError={onNotifyError}
				onChanged={refreshMcpServers}
			/>
		</section>
	);
}
