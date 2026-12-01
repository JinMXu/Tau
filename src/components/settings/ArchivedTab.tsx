import { useState } from "react";
import { formatDateTime } from "../../format";
import type { Language, MessageCatalog } from "../../i18n";
import { BoltIcon, EyeIcon, FolderIcon, MoreIcon, SearchIcon, TrashIcon } from "../../icons";
import type { PiArchivedSession } from "../../pi";
import { useProjectLabeler } from "../../stores/project-store";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "../motion/dropdown-menu";
import { Input } from "../motion/input";
import { Tooltip } from "../motion/tooltip";
import { Btn, FilterSelect } from "./shared";

export function ArchivedTab({
	t,
	language,
	archived,
	onRestore,
	onPurge,
	onPurgeAll,
	onPurgeProject,
	onViewArchived,
	onCompactArchived,
}: {
	t: MessageCatalog;
	language: Language;
	archived: PiArchivedSession[];
	onRestore: (path: string) => void;
	onPurge: (path: string) => void;
	onPurgeAll: () => void;
	onPurgeProject: (project: string | null) => void;
	onViewArchived: (path: string, title: string) => void;
	onCompactArchived: (path: string) => void;
}) {
	const [archivedQuery, setArchivedQuery] = useState("");
	const [archivedSort, setArchivedSort] = useState<"newest" | "oldest">("newest");
	const [archivedProject, setArchivedProject] = useState("all");
	const labelFor = useProjectLabeler(t);
	// 无项目会话与旧的无 cwd 会话归入同一个 "" 分组（两者都未关联项目目录）。
	const projectKeyOf = (a: PiArchivedSession) => (a.noProject ? "" : (a.project ?? ""));

	const archivedProjects = [...new Set(archived.map(projectKeyOf))].sort();
	const archivedFiltered = (() => {
		const q = archivedQuery.trim().toLowerCase();
		const list = archived
			.filter((a) => archivedProject === "all" || projectKeyOf(a) === archivedProject)
			.filter((a) => !q || a.title.toLowerCase().includes(q));
		list.sort((a, b) =>
			archivedSort === "newest" ? b.mtimeMs - a.mtimeMs : a.mtimeMs - b.mtimeMs,
		);
		return list;
	})();
	const archivedGroups = new Map<string, PiArchivedSession[]>();
	for (const a of archivedFiltered) {
		const key = projectKeyOf(a);
		const list = archivedGroups.get(key);
		if (list) list.push(a);
		else archivedGroups.set(key, [a]);
	}

	return (
		<section className="settings-section">
			<div className="settings-section-title-row">
				<h3>{t.settings.archivedTitle}</h3>
				{archived.length > 0 && (
					<div className="settings-section-actions">
						<Btn kind="danger" small onClick={onPurgeAll}>
							<TrashIcon size={13} />
							{t.settings.deleteAllArchived}
						</Btn>
					</div>
				)}
			</div>
			{archived.length === 0 ? (
				<div className="settings-empty">{t.settings.emptyArchived}</div>
			) : (
				<>
					<div className="archived-toolbar">
						<Input
							className="flex-1 min-w-0"
							classNames={{ field: "h-8" }}
							leftIcon={<SearchIcon size={14} />}
							value={archivedQuery}
							onChange={setArchivedQuery}
							placeholder={t.settings.searchArchived}
						/>
						<FilterSelect
							value={archivedSort}
							options={[
								{ value: "newest", label: t.settings.sortNewest },
								{ value: "oldest", label: t.settings.sortOldest },
							]}
							onChange={(v) => setArchivedSort(v as "newest" | "oldest")}
						/>
						<FilterSelect
							icon={<FolderIcon size={13} />}
							value={archivedProject}
							options={[
								{ value: "all", label: t.settings.allProjects },
								...archivedProjects.map((p) => ({
									value: p,
									label: p === "" ? t.settings.noProject : labelFor(p),
								})),
							]}
							onChange={setArchivedProject}
						/>
					</div>
					{archivedFiltered.length === 0 ? (
						<div className="settings-empty">{t.settings.emptyArchived}</div>
					) : (
						[...archivedGroups].map(([project, list]) => (
							<div className="archived-group" key={project || "__none__"}>
								<div className="archived-group-header">
									<FolderIcon size={14} />
									<span className="archived-group-name">
										{project === "" ? t.settings.noProject : labelFor(project)}
									</span>
									<span className="archived-group-count">
										{t.settings.chatsCount.replace("{count}", String(list.length))}
									</span>
									<div className="archived-group-menu">
										<DropdownMenu>
											<DropdownMenuTrigger>
												<button
													type="button"
													className="icon-btn"
													aria-label={t.settings.deleteProjectArchived}
													title={t.settings.deleteProjectArchived}
												>
													<MoreIcon size={14} />
												</button>
											</DropdownMenuTrigger>
											<DropdownMenuContent align="end">
												<DropdownMenuItem
													className="text-[color:var(--status-err)]"
													onSelect={() => onPurgeProject(project === "" ? null : project)}
												>
													<TrashIcon size={13} />
													{t.settings.deleteProjectArchived}
												</DropdownMenuItem>
											</DropdownMenuContent>
										</DropdownMenu>
									</div>
								</div>
								<ul className="archived-list">
									{list.map((a) => (
										<li key={a.path} className="archived-row">
											<div className="archived-info">
												<button
													className="archived-title"
													title={a.title}
													onClick={() => onViewArchived(a.path, a.title)}
												>
													{a.title}
												</button>
												<span className="archived-path">
													{formatDateTime(a.mtimeMs, language)}
												</span>
											</div>
											<div className="archived-actions">
												<Tooltip content={t.sidebar.view} side="top">
													<button
														type="button"
														className="icon-btn"
														aria-label={t.sidebar.view}
														onClick={() => onViewArchived(a.path, a.title)}
													>
														<EyeIcon size={14} />
													</button>
												</Tooltip>
												<Tooltip content={t.chat.compactImages} side="top">
													<button
														type="button"
														className="icon-btn"
														aria-label={t.chat.compactImages}
														onClick={() => onCompactArchived(a.path)}
													>
														<BoltIcon size={14} />
													</button>
												</Tooltip>
												<Tooltip content={t.settings.deletePermanently} side="top">
													<button
														type="button"
														className="icon-btn danger"
														aria-label={t.settings.deletePermanently}
														onClick={() => onPurge(a.path)}
													>
														<TrashIcon size={14} />
													</button>
												</Tooltip>
												<Btn small onClick={() => onRestore(a.path)}>
													{t.settings.unarchive}
												</Btn>
											</div>
										</li>
									))}
								</ul>
							</div>
						))
					)}
				</>
			)}
		</section>
	);
}
