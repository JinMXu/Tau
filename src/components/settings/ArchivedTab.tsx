import { useEffect, useRef, useState } from "react";
import { formatDateTime, projectNameFromPath } from "../../format";
import type { Language, MessageCatalog } from "../../i18n";
import { BoltIcon, EyeIcon, FolderIcon, MoreIcon, SearchIcon, TrashIcon } from "../../icons";
import type { PiArchivedSession } from "../../pi";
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
	const [archivedMenu, setArchivedMenu] = useState<string | null>(null);
	const archivedMenuRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (archivedMenu === null) return;
		const onDown = (e: MouseEvent) => {
			if (archivedMenuRef.current && !archivedMenuRef.current.contains(e.target as Node)) {
				setArchivedMenu(null);
			}
		};
		const onKey = (e: KeyboardEvent) => {
			e.stopPropagation();
			if (e.key === "Escape") setArchivedMenu(null);
		};
		document.addEventListener("mousedown", onDown);
		document.addEventListener("keydown", onKey);
		return () => {
			document.removeEventListener("mousedown", onDown);
			document.removeEventListener("keydown", onKey);
		};
	}, [archivedMenu]);

	const archivedProjects = [...new Set(archived.map((a) => a.project ?? ""))].sort();
	const archivedFiltered = (() => {
		const q = archivedQuery.trim().toLowerCase();
		const list = archived
			.filter((a) => archivedProject === "all" || (a.project ?? "") === archivedProject)
			.filter((a) => !q || a.title.toLowerCase().includes(q));
		list.sort((a, b) =>
			archivedSort === "newest" ? b.mtimeMs - a.mtimeMs : a.mtimeMs - b.mtimeMs,
		);
		return list;
	})();
	const archivedGroups = new Map<string, PiArchivedSession[]>();
	for (const a of archivedFiltered) {
		const key = a.project ?? "";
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
						<div className="archived-search">
							<SearchIcon size={14} />
							<input
								value={archivedQuery}
								onChange={(e) => setArchivedQuery(e.target.value)}
								placeholder={t.settings.searchArchived}
							/>
						</div>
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
									label: p === "" ? t.settings.noProject : projectNameFromPath(p),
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
										{project === "" ? t.settings.noProject : projectNameFromPath(project)}
									</span>
									<span className="archived-group-count">
										{t.settings.chatsCount.replace("{count}", String(list.length))}
									</span>
									<div
										className="archived-group-menu"
										ref={archivedMenu === project ? archivedMenuRef : undefined}
									>
										<button
											className="icon-btn"
											title={t.settings.deleteProjectArchived}
											onClick={() => setArchivedMenu(archivedMenu === project ? null : project)}
										>
											<MoreIcon size={14} />
										</button>
										{archivedMenu === project && (
											<div className="archived-group-dropdown">
												<button
													className="archived-group-dropdown-item danger"
													onClick={() => {
														setArchivedMenu(null);
														onPurgeProject(project === "" ? null : project);
													}}
												>
													<TrashIcon size={13} />
													{t.settings.deleteProjectArchived}
												</button>
											</div>
										)}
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
												<button
													className="icon-btn"
													title={t.sidebar.view}
													onClick={() => onViewArchived(a.path, a.title)}
												>
													<EyeIcon size={14} />
												</button>
												<button
													className="icon-btn"
													title={t.chat.compactImages}
													onClick={() => onCompactArchived(a.path)}
												>
													<BoltIcon size={14} />
												</button>
												<button
													className="icon-btn danger"
													title={t.settings.deletePermanently}
													onClick={() => onPurge(a.path)}
												>
													<TrashIcon size={14} />
												</button>
												<button
													className="archived-unarchive"
													onClick={() => onRestore(a.path)}
												>
													{t.settings.unarchive}
												</button>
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
