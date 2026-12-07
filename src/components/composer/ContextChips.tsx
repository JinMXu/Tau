import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Ban, FolderPlus, Network } from "lucide-react";
import type { MessageCatalog } from "../../i18n";
import type { GitBranchState } from "../../pi";
import { isNoProjectPath } from "../../lib/no-project";
import { useProjectLabeler } from "../../stores/project-store";
import {
	BranchIcon,
	CheckIcon,
	ChevronDownIcon,
	FolderIcon,
	FolderOpenIcon,
	PlusIcon,
	SearchIcon,
} from "../../icons";
import { MorphPopover, MorphPopoverContent, MorphPopoverTrigger } from "../motion/popover-morph";

export function ContextChips({
	workspace,
	workspaces,
	gitState,
	onPickWorkspace,
	onSelectWorkspace,
	onCreateProject,
	onStartNoProject,
	onCheckoutBranch,
	onCreateBranch,
	onOpenGitGraph,
	t,
}: {
	workspace: string | null;
	workspaces: string[];
	gitState: GitBranchState | null;
	onPickWorkspace: () => void;
	onSelectWorkspace: (path: string) => void;
	onCreateProject: () => void;
	onStartNoProject: () => void;
	onCheckoutBranch: (name: string) => void;
	onCreateBranch: (name: string) => void;
	onOpenGitGraph: () => void;
	t: MessageCatalog;
}) {
	const workspaceLabel = useProjectLabeler(t);
	const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
	const [workspaceQuery, setWorkspaceQuery] = useState("");
	const [branchMenuOpen, setBranchMenuOpen] = useState(false);
	const [branchCreating, setBranchCreating] = useState(false);
	const [newBranchName, setNewBranchName] = useState("");
	const [branchQuery, setBranchQuery] = useState("");
	const workspaceMenuRef = useRef<HTMLButtonElement>(null);
	const branchMenuRef = useRef<HTMLButtonElement>(null);
	const [workspaceMenuSide, setWorkspaceMenuSide] = useState<"top" | "bottom">("top");
	const [branchMenuSide, setBranchMenuSide] = useState<"top" | "bottom">("top");

	const computeMenuSide = useCallback((el: HTMLElement | null): "top" | "bottom" => {
		if (!el) return "top";
		const rect = el.getBoundingClientRect();
		const below = window.innerHeight - rect.bottom;
		const above = rect.top;
		return below >= 320 || above <= below ? "bottom" : "top";
	}, []);

	const handleWorkspaceOpen = useCallback(
		(open: boolean) => {
			setWorkspaceMenuOpen(open);
			if (open) {
				setWorkspaceQuery("");
				setBranchMenuOpen(false);
				setBranchCreating(false);
				setWorkspaceMenuSide(computeMenuSide(workspaceMenuRef.current));
			}
		},
		[computeMenuSide],
	);

	const handleBranchOpen = useCallback(
		(open: boolean) => {
			setBranchMenuOpen(open);
			if (open) {
				setBranchQuery("");
				setWorkspaceMenuOpen(false);
				setBranchMenuSide(computeMenuSide(branchMenuRef.current));
			} else {
				setBranchCreating(false);
			}
		},
		[computeMenuSide],
	);

	useEffect(() => {
		if (!workspaceMenuOpen && !branchMenuOpen) return;
		const update = () => {
			if (workspaceMenuOpen) setWorkspaceMenuSide(computeMenuSide(workspaceMenuRef.current));
			if (branchMenuOpen) setBranchMenuSide(computeMenuSide(branchMenuRef.current));
		};
		update();
		window.addEventListener("resize", update);
		return () => window.removeEventListener("resize", update);
	}, [workspaceMenuOpen, branchMenuOpen, computeMenuSide]);

	const normalizedWorkspaceQuery = workspaceQuery.trim().toLowerCase();
	const visibleWorkspaces = useMemo(
		() =>
			normalizedWorkspaceQuery
				? workspaces.filter((w) =>
						`${workspaceLabel(w)} ${w}`.toLowerCase().includes(normalizedWorkspaceQuery),
					)
				: workspaces,
		[workspaces, normalizedWorkspaceQuery, workspaceLabel],
	);

	const normalizedBranchQuery = branchQuery.trim().toLowerCase();
	const visibleBranches = useMemo(
		() =>
			gitState
				? normalizedBranchQuery
					? gitState.branches.filter((b) => b.toLowerCase().includes(normalizedBranchQuery))
					: gitState.branches
				: [],
		[gitState, normalizedBranchQuery],
	);

	const submitBranchCreate = useCallback(() => {
		const name = newBranchName.trim();
		if (!name) return;
		onCreateBranch(name);
		setNewBranchName("");
		setBranchCreating(false);
		setBranchMenuOpen(false);
	}, [newBranchName, onCreateBranch]);

	return (
		<div className="composer-context">
			<MorphPopover open={workspaceMenuOpen} onOpenChange={handleWorkspaceOpen}>
				<MorphPopoverTrigger>
					<button
						className="composer-chip"
						ref={workspaceMenuRef}
						title={workspace ?? t.sidebar.workspaceHint}
					>
						<FolderIcon size={13} />
						<span className="composer-chip-name">
							{workspace ? workspaceLabel(workspace) : t.app.pickWorkspace}
						</span>
						<ChevronDownIcon size={12} />
					</button>
				</MorphPopoverTrigger>
				<MorphPopoverContent
					side={workspaceMenuSide}
					align="start"
					radius={14}
					className="workspace-menu"
				>
					<div className="menu-search">
						<SearchIcon size={13} />
						<input
							autoFocus
							value={workspaceQuery}
							placeholder={t.chat.searchWorkspace}
							onChange={(e) => setWorkspaceQuery(e.target.value)}
							onKeyDown={(e) => {
								e.stopPropagation();
								if (e.key === "Escape") setWorkspaceMenuOpen(false);
								if (e.key === "Enter" && visibleWorkspaces.length > 0) {
									const target = visibleWorkspaces[0];
									if (target !== workspace) onSelectWorkspace(target);
									setWorkspaceMenuOpen(false);
								}
							}}
						/>
					</div>
					<div className="workspace-menu-list">
						{visibleWorkspaces.length === 0 && (
							<div className="menu-empty">{t.chat.noWorkspaces}</div>
						)}
						{visibleWorkspaces.map((w) => {
							const active = w === workspace;
							return (
								<button
									key={w}
									className={`workspace-item ${active ? "active" : ""}`}
									title={w}
									onClick={() => {
										if (!active) onSelectWorkspace(w);
										setWorkspaceMenuOpen(false);
									}}
								>
									<FolderIcon size={13} />
									<span className="workspace-item-name">{workspaceLabel(w)}</span>
									{active && <CheckIcon size={13} />}
								</button>
							);
						})}
					</div>
					<div className="menu-sep" />
					<div className="workspace-menu-actions">
						<button
							className="workspace-open-btn"
							onClick={() => {
								setWorkspaceMenuOpen(false);
								onPickWorkspace();
							}}
						>
							<FolderOpenIcon size={13} />
							<span>{t.chat.openFolder}</span>
						</button>
						<button
							className="workspace-open-btn"
							onClick={() => {
								setWorkspaceMenuOpen(false);
								onCreateProject();
							}}
						>
							<FolderPlus size={13} />
							<span>{t.projects.createMenuAction}</span>
						</button>
						<button
							className={`workspace-open-btn${isNoProjectPath(workspace) ? " active" : ""}`}
							onClick={() => {
								setWorkspaceMenuOpen(false);
								onStartNoProject();
							}}
						>
							<Ban size={13} />
							<span>{t.projects.noProjectAction}</span>
						</button>
					</div>
				</MorphPopoverContent>
			</MorphPopover>
			{gitState?.isRepository && (
				<MorphPopover open={branchMenuOpen} onOpenChange={handleBranchOpen}>
					<MorphPopoverTrigger>
						<button
							className="composer-chip"
							ref={branchMenuRef}
							disabled={!workspace}
							title={`${t.chat.gitBranch}: ${gitState.currentBranch ?? ""}${gitState.dirtyFileCount > 0 ? ` · ${t.chat.gitDirty.replace("{count}", String(gitState.dirtyFileCount))}` : ""}`}
						>
							<BranchIcon size={13} />
							<span className="composer-chip-name mono">
								{gitState.currentBranch ?? t.chat.gitNotRepo}
							</span>
							<ChevronDownIcon size={12} />
						</button>
					</MorphPopoverTrigger>
					<MorphPopoverContent
						side={branchMenuSide}
						align="start"
						radius={14}
						className="branch-menu"
					>
						<div className="menu-search">
							<SearchIcon size={13} />
							<input
								autoFocus
								value={branchQuery}
								placeholder={t.chat.searchBranch}
								onChange={(e) => setBranchQuery(e.target.value)}
								onKeyDown={(e) => {
									e.stopPropagation();
									if (e.key === "Escape") {
										setBranchMenuOpen(false);
										setBranchCreating(false);
									}
									if (e.key === "Enter") {
										const target = visibleBranches.find((b) => b !== gitState.currentBranch);
										if (target) {
											onCheckoutBranch(target);
											setBranchMenuOpen(false);
										}
									}
								}}
							/>
						</div>
						<div className="menu-label">{t.chat.branches}</div>
						<div className="branch-menu-list">
							{visibleBranches.length === 0 && (
								<div className="menu-empty">{t.chat.noBranches}</div>
							)}
							{visibleBranches.map((name) => {
								const active = name === gitState.currentBranch;
								return (
									<button
										key={name}
										className={`branch-item ${active ? "active" : ""}`}
										title={t.chat.checkoutBranch}
										onClick={() => {
											if (!active) onCheckoutBranch(name);
											setBranchMenuOpen(false);
										}}
									>
										<BranchIcon size={13} />
										<span className="branch-item-text">
											<span className="branch-item-name">{name}</span>
											{active && gitState.dirtyFileCount > 0 && (
												<span className="branch-item-sub">
													{t.chat.gitDirtyDetail.replace(
														"{count}",
														String(gitState.dirtyFileCount),
													)}
												</span>
											)}
										</span>
										{active && <CheckIcon size={13} />}
									</button>
								);
							})}
						</div>
						{branchCreating ? (
							<div className="branch-create">
								<input
									autoFocus
									value={newBranchName}
									placeholder={t.chat.newBranchPlaceholder}
									onChange={(e) => setNewBranchName(e.target.value)}
									onKeyDown={(e) => {
										e.stopPropagation();
										if (e.key === "Enter") submitBranchCreate();
										if (e.key === "Escape") setBranchCreating(false);
									}}
								/>
							</div>
						) : (
							<button className="branch-create-btn" onClick={() => setBranchCreating(true)}>
								<PlusIcon size={13} />
								<span>{t.chat.createCheckoutBranch}</span>
							</button>
						)}
						<div className="menu-sep" />
						<button
							className="workspace-open-btn"
							onClick={() => {
								setBranchMenuOpen(false);
								onOpenGitGraph();
							}}
						>
							<Network size={13} />
							<span>{t.chat.gitGraph}</span>
						</button>
					</MorphPopoverContent>
				</MorphPopover>
			)}
		</div>
	);
}
