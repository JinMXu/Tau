import { useCallback, useEffect, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
	ArrowLeft,
	CalendarClock,
	ChevronDown,
	ChevronRight,
	Eye,
	Folder,
	Info,
	LoaderCircle,
	Pencil,
	Play,
	Plus,
	ShieldAlert,
	SlidersHorizontal,
	Square,
	Trash2,
} from "lucide-react";
import type { Language, MessageCatalog } from "../i18n";
import {
	automationDelete,
	automationRunNow,
	automationSetEnabled,
	automationStop,
	automationUpsert,
	automationsList,
	type Automation,
	type AutomationInput,
	type AutomationRun,
	type AutomationsSnapshot,
} from "../pi";
import {
	formatDuration,
	formatNextRun,
	formatRunTime,
	runStatusLabel,
	scheduleSummary,
	upsertErrorMessage,
	validateInput,
} from "../lib/automations";
import { useProjectLabeler } from "../stores/project-store";
import type { ModelEntry } from "./ModelPicker";
import { Modal } from "./Modal";
import { Button } from "./motion/button";
import { Input } from "./motion/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./motion/select";
import { Switch } from "./motion/switch";
import { Tooltip } from "./motion/tooltip";
import { cn } from "@/lib/utils";

const INPUT_CLS = { field: "h-9 rounded-lg bg-input", input: "text-[13px] leading-5" };
const PROJECT_NONE = "__none__";
const MODEL_DEFAULT = "__default__";
const INTERVAL_PRESETS = [15, 30, 60, 360] as const;

type OpenSelectId = "project" | "kind" | "weekday" | "model" | "missed" | null;

function emptyDraft(): AutomationInput {
	return {
		id: null,
		title: "",
		prompt: "",
		project: null,
		schedule: { kind: "daily", at: "09:00" },
		permissionMode: "readOnly",
		model: null,
		timeoutMin: 30,
		maxRuns: null,
		missed: "skip",
	};
}

function hasCustomAdvanced(automation: Automation): boolean {
	return (
		automation.model !== null ||
		automation.timeoutMin !== 30 ||
		automation.maxRuns !== null ||
		automation.missed !== "skip"
	);
}

function msToDateTimeLocal(ms: number): string {
	const d = new Date(ms);
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function statusDotClass(status: Automation["lastStatus"], isRunning: boolean): string {
	if (isRunning || status === "running") return "bg-primary animate-pulse";
	if (status === "ok") return "bg-emerald-500";
	if (status === "failed") return "bg-destructive";
	if (status === "interrupted") return "bg-amber-500";
	return "bg-muted-foreground/35";
}

function runStatusPillClass(status: AutomationRun["status"]): string {
	switch (status) {
		case "running":
			return "bg-primary/12 text-primary";
		case "ok":
			return "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400";
		case "failed":
			return "bg-destructive/12 text-destructive";
		case "interrupted":
			return "bg-amber-500/12 text-amber-700 dark:text-amber-400";
	}
}

/**
 * The automations panel: list + editor + run history for scheduled
 * unattended sessions. Runs live in the sidebar as regular sessions; this
 * panel manages the definitions and shows what happened.
 */
export function AutomationsPanel({
	t,
	lang,
	projects,
	models,
	onClose,
	onOpenSession,
	confirm,
}: {
	t: MessageCatalog;
	lang: Language;
	projects: string[];
	models: ModelEntry[];
	onClose: () => void;
	onOpenSession: (path: string) => void;
	confirm: (state: {
		title: string;
		body: string;
		confirmLabel?: string;
		onConfirm: () => void;
	}) => void;
}) {
	const labelFor = useProjectLabeler(t);
	const [snapshot, setSnapshot] = useState<AutomationsSnapshot>({
		automations: [],
		runs: [],
	});
	const [draft, setDraft] = useState<AutomationInput | null>(null);
	const [editingEnabled, setEditingEnabled] = useState(true);
	const [advancedOpen, setAdvancedOpen] = useState(false);
	const [openSelect, setOpenSelect] = useState<OpenSelectId>(null);
	const [draftError, setDraftError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const [notice, setNotice] = useState<string | null>(null);
	const [busyId, setBusyId] = useState<string | null>(null);
	const [expanded, setExpanded] = useState<string | null>(null);

	const load = useCallback(async () => {
		try {
			setSnapshot(await automationsList());
		} catch {
			/* transient — the changed event retriggers a load */
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	useEffect(() => {
		const un1 = listen("automation://changed", () => {
			void load();
		});
		const un2 = listen("automation://run", () => {
			void load();
		});
		return () => {
			void Promise.all([un1, un2]).then((fns) => fns.forEach((f) => f()));
		};
	}, [load]);

	useEffect(() => {
		if (!notice) return;
		const timer = window.setTimeout(() => setNotice(null), 4000);
		return () => window.clearTimeout(timer);
	}, [notice]);

	// In editor mode, Escape returns to the list instead of dismissing the panel
	// (unless a nested Select consumed it via preventDefault).
	useEffect(() => {
		if (draft === null) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape" || e.defaultPrevented) return;
			e.stopPropagation();
			setDraft(null);
			setOpenSelect(null);
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [draft]);

	const runsFor = useCallback(
		(id: string): AutomationRun[] =>
			snapshot.runs
				.filter((r) => r.automationId === id)
				.sort((a, b) => b.startedAt - a.startedAt),
		[snapshot.runs],
	);

	const flash = useCallback((message: string) => setNotice(message), []);

	const openNewDraft = useCallback(() => {
		setDraftError(null);
		setEditingEnabled(true);
		setAdvancedOpen(false);
		setOpenSelect(null);
		setDraft(emptyDraft());
	}, []);

	const openEditDraft = useCallback((automation: Automation) => {
		setDraftError(null);
		setEditingEnabled(automation.enabled);
		setAdvancedOpen(hasCustomAdvanced(automation));
		setOpenSelect(null);
		setDraft({
			id: automation.id,
			title: automation.title,
			prompt: automation.prompt,
			project: automation.project,
			schedule: automation.schedule,
			permissionMode: automation.permissionMode,
			model: automation.model,
			timeoutMin: automation.timeoutMin,
			maxRuns: automation.maxRuns,
			missed: automation.missed,
		});
	}, []);

	const save = useCallback(async () => {
		if (!draft || saving) return;
		const invalid = validateInput(draft, Date.now(), !editingEnabled);
		if (invalid) {
			setDraftError(t.automations[invalid as keyof typeof t.automations] as string);
			return;
		}
		setDraftError(null);
		setSaving(true);
		try {
			await automationUpsert(draft);
			setDraft(null);
			setOpenSelect(null);
			await load();
		} catch (e) {
			setDraftError(upsertErrorMessage(String(e), t));
		} finally {
			setSaving(false);
		}
	}, [draft, editingEnabled, load, saving, t]);

	const toggleEnabled = useCallback(
		async (automation: Automation) => {
			setBusyId(automation.id);
			try {
				await automationSetEnabled(automation.id, !automation.enabled);
				await load();
			} catch (e) {
				flash(upsertErrorMessage(String(e), t));
			} finally {
				setBusyId(null);
			}
		},
		[flash, load, t],
	);

	const runNow = useCallback(
		async (automation: Automation) => {
			setBusyId(automation.id);
			try {
				await automationRunNow(automation.id);
				await load();
			} catch (e) {
				flash(upsertErrorMessage(String(e), t));
			} finally {
				setBusyId(null);
			}
		},
		[flash, load, t],
	);

	const remove = useCallback(
		(automation: Automation) => {
			confirm({
				title: t.automations.deleteTitle,
				body: t.automations.deleteBody.replace("{title}", automation.title),
				confirmLabel: t.app.delete,
				onConfirm: async () => {
					try {
						await automationDelete(automation.id);
						await load();
					} catch (e) {
						flash(upsertErrorMessage(String(e), t));
					}
				},
			});
		},
		[confirm, flash, load, t],
	);

	const stopRun = useCallback(
		async (run: AutomationRun) => {
			try {
				await automationStop(run.id);
				await load();
			} catch (e) {
				flash(upsertErrorMessage(String(e), t));
			}
		},
		[flash, load, t],
	);

	const patch = (updater: Partial<AutomationInput>) => {
		setDraft((prev) => (prev ? { ...prev, ...updater } : prev));
	};

	// Narrowed schedule views: JSX conditionals don't carry the narrowing into
	// nested callbacks, so bind the concrete variant once per render.
	const intervalSchedule = draft?.schedule.kind === "interval" ? draft.schedule : null;
	const dailySchedule = draft?.schedule.kind === "daily" ? draft.schedule : null;
	const weeklySchedule = draft?.schedule.kind === "weekly" ? draft.schedule : null;
	const onceSchedule = draft?.schedule.kind === "once" ? draft.schedule : null;

	const projectOptions = useMemo(() => {
		if (draft?.project && !projects.includes(draft.project)) {
			return [draft.project, ...projects];
		}
		return projects;
	}, [projects, draft?.project]);

	const modelOptions = useMemo(() => {
		const list = models.map((m) => ({
			value: `${m.provider}/${m.id}`,
			label: `${m.name ?? m.id} (${m.provider})`,
		}));
		if (draft?.model && !list.some((item) => item.value === draft.model)) {
			list.unshift({ value: draft.model, label: draft.model });
		}
		return list;
	}, [models, draft?.model]);

	const advancedSummary = useMemo(() => {
		if (!draft) return "";
		const parts: string[] = [];
		parts.push(draft.model ?? t.automations.modelDefault);
		parts.push(`${draft.timeoutMin}${t.automations.minutesUnit}`);
		if (draft.maxRuns !== null) {
			parts.push(`${draft.maxRuns}${lang === "zh" ? "次上限" : " max"}`);
		}
		parts.push(draft.missed === "runOnce" ? t.automations.missedRunOnce : t.automations.missedSkip);
		return parts.join(" · ");
	}, [draft, lang, t]);

	const modalTitle =
		draft === null ? (
			t.automations.title
		) : (
			<span className="flex items-center gap-2">
				<button
					type="button"
					className="icon-btn size-7 rounded-full"
					title={t.automations.back}
					aria-label={t.automations.back}
					onClick={() => {
						setDraft(null);
						setOpenSelect(null);
					}}
				>
					<ArrowLeft size={14} />
				</button>
				<span>{draft.id ? t.automations.editTitle : t.automations.createTitle}</span>
			</span>
		);

	const headerActions =
		draft === null && snapshot.automations.length > 0 ? (
			<Button variant="primary" size="sm" className="ml-auto h-7 rounded-lg px-2.5" onClick={openNewDraft}>
				<Plus size={13} />
				<span>{t.automations.new}</span>
			</Button>
		) : undefined;

	return (
		<Modal
			open
			onClose={onClose}
			title={modalTitle}
			headerActions={headerActions}
			closeLabel={t.app.close}
			closeOnEscape={draft === null}
			className="automations-dialog"
		>
			{notice && <div className="automations-notice">{notice}</div>}

			{draft === null ? (
				<div className="flex min-h-0 flex-1 flex-col gap-2">
					<div className="automations-list">
						{snapshot.automations.length === 0 ? (
							<div className="automations-empty">
								<div className="flex size-10 items-center justify-center rounded-xl bg-foreground/[0.04] text-muted-foreground">
									<CalendarClock size={20} />
								</div>
								<p className="text-[13.5px] font-medium text-foreground">
									{t.automations.empty}
								</p>
								<p className="max-w-xs text-xs text-muted-foreground">
									{t.automations.emptyHint}
								</p>
								<Button
									variant="primary"
									size="sm"
									className="mt-2 rounded-lg"
									onClick={openNewDraft}
								>
									<Plus size={13} />
									<span>{t.automations.new}</span>
								</Button>
							</div>
						) : (
							snapshot.automations.map((automation) => {
								const runs = runsFor(automation.id);
								const runningRun = runs.find((r) => r.status === "running");
								const isRunning = Boolean(runningRun);
								const expandedRow = expanded === automation.id;
								const projectName = automation.project
									? labelFor(automation.project)
									: t.automations.projectNone;
								const nextText = automation.enabled
									? formatNextRun(automation.nextRunAt, lang)
									: t.automations.disabled;
								const countText =
									automation.maxRuns != null
										? t.automations.runCountOf
												.replace("{n}", String(automation.runCount))
												.replace("{max}", String(automation.maxRuns))
										: automation.runCount > 0
											? t.automations.runCount.replace("{n}", String(automation.runCount))
											: t.automations.neverRun;

								return (
									<div key={automation.id} className="automations-card">
										<div className="flex items-start justify-between gap-3">
											<div className="min-w-0 flex-1">
												<div className="flex flex-wrap items-center gap-1.5">
													<span
														className={cn(
															"size-2 shrink-0 rounded-full",
															statusDotClass(automation.lastStatus, isRunning),
														)}
													/>
													<span className="truncate text-[13.5px] font-medium text-foreground">
														{automation.title}
													</span>
													<span
														className={cn(
															"inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-[10.5px] font-medium",
															automation.permissionMode === "fullAccess"
																? "bg-amber-500/12 text-amber-700 dark:text-amber-400"
																: "bg-foreground/[0.06] text-muted-foreground",
														)}
													>
														{automation.permissionMode === "fullAccess"
															? t.automations.permissionFullAccess
															: t.automations.permissionReadOnly}
													</span>
													<span
														className="inline-flex max-w-[160px] shrink-0 items-center gap-1 truncate rounded-md bg-foreground/[0.04] px-1.5 py-0.5 text-[10.5px] text-muted-foreground"
														title={automation.project ?? t.automations.projectNone}
													>
														<Folder size={10} className="shrink-0 opacity-70" />
														<span className="truncate">{projectName}</span>
													</span>
												</div>

												<div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-3.5 text-[11.5px] text-muted-foreground tabular-nums">
													<span>{scheduleSummary(automation.schedule, t)}</span>
													<span aria-hidden="true" className="opacity-40">
														·
													</span>
													<span>
														{automation.enabled
															? `${t.automations.nextRun} ${nextText}`
															: nextText}
													</span>
													<span aria-hidden="true" className="opacity-40">
														·
													</span>
													<span>{countText}</span>
												</div>
											</div>

											<div className="flex shrink-0 items-center gap-1">
												<Tooltip
													content={isRunning ? t.automations.stop : t.automations.runNow}
													side="top"
												>
													<Button
														variant="ghost"
														size="icon"
														className={cn(
															"size-7 rounded-lg",
															isRunning
																? "text-destructive hover:bg-destructive/10 hover:text-destructive"
																: "text-muted-foreground hover:text-foreground",
														)}
														aria-label={isRunning ? t.automations.stop : t.automations.runNow}
														disabled={busyId === automation.id}
														onClick={() =>
															runningRun
																? void stopRun(runningRun)
																: void runNow(automation)
														}
													>
														{busyId === automation.id ? (
															<LoaderCircle size={13} className="animate-spin" />
														) : isRunning ? (
															<Square size={12} className="fill-current" />
														) : (
															<Play size={13} />
														)}
													</Button>
												</Tooltip>
												<Tooltip content={t.automations.edit} side="top">
													<Button
														variant="ghost"
														size="icon"
														className="size-7 rounded-lg"
														aria-label={t.automations.edit}
														onClick={() => openEditDraft(automation)}
													>
														<Pencil size={13} />
													</Button>
												</Tooltip>
												<Tooltip content={t.automations.delete} side="top">
													<Button
														variant="ghost"
														size="icon"
														className="size-7 rounded-lg text-muted-foreground hover:text-destructive"
														aria-label={t.automations.delete}
														onClick={() => remove(automation)}
													>
														<Trash2 size={13} />
													</Button>
												</Tooltip>
												<div className="mx-0.5 flex items-center">
													<Switch
														checked={automation.enabled}
														disabled={busyId === automation.id}
														onCheckedChange={() => void toggleEnabled(automation)}
														aria-label={t.automations.enabled}
													/>
												</div>
												<Tooltip content={t.automations.historyTitle} side="top">
													<button
														type="button"
														className="inline-flex h-7 items-center gap-1 rounded-lg px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground tabular-nums"
														aria-label={t.automations.historyTitle}
														aria-expanded={expandedRow}
														onClick={() =>
															setExpanded(expandedRow ? null : automation.id)
														}
													>
														{runs.length > 0 && <span>{runs.length}</span>}
														{expandedRow ? (
															<ChevronDown size={13} />
														) : (
															<ChevronRight size={13} />
														)}
													</button>
												</Tooltip>
											</div>
										</div>

										{expandedRow && (
											<div className="automations-history">
												{runs.length === 0 ? (
													<p className="px-2 py-1.5 text-xs text-muted-foreground">
														{t.automations.historyEmpty}
													</p>
												) : (
													runs.map((run) => {
														const duration = formatDuration(
															run.startedAt,
															run.endedAt,
															lang,
														);
														const detail = run.error ?? run.summary ?? "";
														return (
															<div
																key={run.id}
																className="flex items-start gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-foreground/[0.03]"
															>
																<span
																	className={cn(
																		"shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium",
																		runStatusPillClass(run.status),
																	)}
																>
																	{runStatusLabel(run.status, t)}
																</span>
																<span className="shrink-0 pt-0.5 text-[11px] text-muted-foreground tabular-nums">
																	{formatRunTime(run.startedAt, lang)}
																	{duration ? ` · ${duration}` : ""}
																</span>
																<span
																	className="min-w-0 flex-1 truncate pt-0.5 text-foreground/80"
																	title={detail}
																>
																	{detail}
																</span>
																{run.deniedPrompts > 0 && (
																	<span className="shrink-0 rounded-md bg-amber-500/12 px-1.5 py-0.5 text-[10.5px] text-amber-700 dark:text-amber-400">
																		{t.automations.deniedPrompts.replace(
																			"{n}",
																			String(run.deniedPrompts),
																		)}
																	</span>
																)}
																{run.sessionFile && run.status !== "running" && (
																	<button
																		type="button"
																		className="link-btn shrink-0 pt-0.5 text-[11.5px]"
																		onClick={() => {
																			onOpenSession(run.sessionFile!);
																			onClose();
																		}}
																	>
																		{t.automations.openSession}
																	</button>
																)}
															</div>
														);
													})
												)}
											</div>
										)}
									</div>
								);
							})
						)}
					</div>

					<div className="automations-footer-note">
						<Info size={13} className="shrink-0 opacity-70" />
						<span>{t.automations.unattendedNotice}</span>
					</div>
				</div>
			) : (
				<>
					<div className="-mx-1.5 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-1.5 py-0.5">
						<Input
							label={t.automations.titleLabel}
							placeholder={t.automations.titleLabel}
							classNames={INPUT_CLS}
							value={draft.title}
							maxLength={80}
							onChange={(v) => patch({ title: v })}
						/>

						<label className="flex flex-col gap-1.5">
							<span className="px-1 text-sm font-medium text-foreground">
								{t.automations.promptLabel}
							</span>
							<textarea
								value={draft.prompt}
								onChange={(e) => patch({ prompt: e.target.value })}
								placeholder={t.automations.promptPlaceholder}
								rows={3}
								maxLength={30000}
								className="w-full resize-y rounded-lg border border-border bg-input px-3 py-2 text-[13px] leading-5 text-foreground outline-none transition-colors placeholder:text-muted-foreground/60 focus-visible:border-foreground/40 focus-visible:ring-2 focus-visible:ring-ring/40"
							/>
						</label>

						<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
							<div
								className={cn(
									"flex flex-col gap-1.5",
									openSelect === "project" && "relative z-30",
								)}
							>
								<span className="px-1 text-sm font-medium text-foreground">
									{t.automations.projectLabel}
								</span>
								<Select
									value={draft.project ?? PROJECT_NONE}
									open={openSelect === "project"}
									onOpenChange={(o) => setOpenSelect(o ? "project" : null)}
									onValueChange={(v) => patch({ project: v === PROJECT_NONE ? null : v })}
								>
									<SelectTrigger className="h-9 w-full rounded-lg bg-input px-2.5 py-1 text-[12.5px]">
										<SelectValue placeholder={t.automations.projectNone} />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value={PROJECT_NONE} className="text-[12.5px]">
											{t.automations.projectNone}
										</SelectItem>
										{projectOptions.map((path) => (
											<SelectItem key={path} value={path} className="text-[12.5px]">
												{labelFor(path)}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</div>

							<div className="flex flex-col gap-1.5">
								<span className="px-1 text-sm font-medium text-foreground">
									{t.automations.permissionLabel}
								</span>
								<div className="grid h-9 grid-cols-2 gap-1 rounded-lg border border-border bg-input p-1">
									<button
										type="button"
										onClick={() => patch({ permissionMode: "readOnly" })}
										className={cn(
											"inline-flex items-center justify-center gap-1.5 rounded-md text-[12.5px] font-medium transition-colors",
											draft.permissionMode === "readOnly"
												? "bg-primary text-primary-foreground shadow-xs"
												: "text-muted-foreground hover:text-foreground",
										)}
									>
										<Eye size={13} />
										<span>{t.automations.permissionReadOnly}</span>
									</button>
									<button
										type="button"
										onClick={() => patch({ permissionMode: "fullAccess" })}
										className={cn(
											"inline-flex items-center justify-center gap-1.5 rounded-md text-[12.5px] font-medium transition-colors",
											draft.permissionMode === "fullAccess"
												? "bg-primary text-primary-foreground shadow-xs"
												: "text-muted-foreground hover:text-foreground",
										)}
									>
										<ShieldAlert size={13} />
										<span>{t.automations.permissionFullAccess}</span>
									</button>
								</div>
							</div>
						</div>

						{draft.permissionMode === "fullAccess" ? (
							<div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
								<ShieldAlert size={14} className="mt-0.5 shrink-0" />
								<span>{t.automations.unattendedWarning}</span>
							</div>
						) : (
							<p className="px-1 text-xs text-muted-foreground">
								{t.automations.unattendedReadOnlyHint}
							</p>
						)}

						<div className="flex flex-col gap-1.5">
							<span className="px-1 text-sm font-medium text-foreground">
								{t.automations.scheduleLabel}
							</span>
							<div className="flex flex-wrap items-center gap-2">
								<div className={cn(openSelect === "kind" && "relative z-30")}>
									<Select
										value={draft.schedule.kind}
										open={openSelect === "kind"}
										onOpenChange={(o) => setOpenSelect(o ? "kind" : null)}
										onValueChange={(kind) => {
											const next: AutomationInput["schedule"] =
												kind === "interval"
													? { kind: "interval", everyMinutes: 30 }
													: kind === "daily"
														? { kind: "daily", at: "09:00" }
														: kind === "weekly"
															? { kind: "weekly", weekday: 1, at: "09:00" }
															: { kind: "once", atMs: Date.now() + 3_600_000 };
											patch({ schedule: next });
										}}
									>
										<SelectTrigger className="h-9 w-[152px] rounded-lg bg-input px-2.5 py-1 text-[12.5px]">
											<SelectValue />
										</SelectTrigger>
										<SelectContent>
											<SelectItem value="interval" className="text-[12.5px]">
												{t.automations.freqInterval}
											</SelectItem>
											<SelectItem value="daily" className="text-[12.5px]">
												{t.automations.freqDaily}
											</SelectItem>
											<SelectItem value="weekly" className="text-[12.5px]">
												{t.automations.freqWeekly}
											</SelectItem>
											<SelectItem value="once" className="text-[12.5px]">
												{t.automations.freqOnce}
											</SelectItem>
										</SelectContent>
									</Select>
								</div>

								{intervalSchedule && (
									<>
										<div className="flex items-center gap-1.5">
											<Input
												type="number"
												min={1}
												max={43200}
												classNames={{
													field: "h-9 w-24 rounded-lg bg-input",
													input: "text-[13px] tabular-nums",
												}}
												value={String(intervalSchedule.everyMinutes)}
												onChange={(v) =>
													patch({
														schedule: {
															kind: "interval",
															everyMinutes: Math.max(1, Math.round(Number(v) || 1)),
														},
													})
												}
											/>
											<span className="text-xs text-muted-foreground">
												{t.automations.minutesUnit}
											</span>
										</div>
										<div className="flex items-center gap-1">
											{INTERVAL_PRESETS.map((mins) => (
												<button
													key={mins}
													type="button"
													onClick={() =>
														patch({ schedule: { kind: "interval", everyMinutes: mins } })
													}
													className={cn(
														"h-7 rounded-md px-2 text-[11px] font-medium transition-colors tabular-nums",
														intervalSchedule.everyMinutes === mins
															? "bg-primary text-primary-foreground"
															: "bg-foreground/[0.05] text-muted-foreground hover:bg-foreground/[0.09] hover:text-foreground",
													)}
												>
													{mins >= 60 ? `${mins / 60}h` : `${mins}m`}
												</button>
											))}
										</div>
									</>
								)}
								{dailySchedule && (
									<input
										type="time"
										value={dailySchedule.at}
										onChange={(e) =>
											patch({ schedule: { kind: "daily", at: e.target.value } })
										}
										className="h-9 rounded-lg border border-border bg-input px-2.5 text-[13px] text-foreground outline-none transition-colors focus-visible:border-foreground/40 focus-visible:ring-2 focus-visible:ring-ring/40"
									/>
								)}
								{weeklySchedule && (
									<>
										<div className={cn(openSelect === "weekday" && "relative z-30")}>
											<Select
												value={String(weeklySchedule.weekday)}
												open={openSelect === "weekday"}
												onOpenChange={(o) => setOpenSelect(o ? "weekday" : null)}
												onValueChange={(v) =>
													patch({
														schedule: {
															kind: "weekly",
															weekday: Number(v),
															at: weeklySchedule.at,
														},
													})
												}
											>
												<SelectTrigger className="h-9 w-[112px] rounded-lg bg-input px-2.5 py-1 text-[12.5px]">
													<SelectValue />
												</SelectTrigger>
												<SelectContent>
													{[1, 2, 3, 4, 5, 6, 7].map((weekday) => (
														<SelectItem key={weekday} value={String(weekday)}>
															{(t.automations as unknown as Record<string, string>)[
																[
																	"weekdayMon",
																	"weekdayTue",
																	"weekdayWed",
																	"weekdayThu",
																	"weekdayFri",
																	"weekdaySat",
																	"weekdaySun",
																][weekday - 1]
															]}
														</SelectItem>
													))}
												</SelectContent>
											</Select>
										</div>
										<input
											type="time"
											value={weeklySchedule.at}
											onChange={(e) =>
												patch({
													schedule: {
														kind: "weekly",
														weekday: weeklySchedule.weekday,
														at: e.target.value,
													},
												})
											}
											className="h-9 rounded-lg border border-border bg-input px-2.5 text-[13px] text-foreground outline-none transition-colors focus-visible:border-foreground/40 focus-visible:ring-2 focus-visible:ring-ring/40"
										/>
									</>
								)}
								{onceSchedule && (
									<input
										type="datetime-local"
										value={msToDateTimeLocal(onceSchedule.atMs)}
										onChange={(e) =>
											patch({
												schedule: {
													kind: "once",
													atMs: new Date(e.target.value).getTime() || 0,
												},
											})
										}
										className="h-9 rounded-lg border border-border bg-input px-2.5 text-[13px] text-foreground outline-none transition-colors focus-visible:border-foreground/40 focus-visible:ring-2 focus-visible:ring-ring/40"
									/>
								)}
							</div>
						</div>

						<div className="automations-advanced-box">
							<button
								type="button"
								className="flex w-full items-center justify-between gap-2 text-left"
								aria-expanded={advancedOpen}
								onClick={() => setAdvancedOpen((prev) => !prev)}
							>
								<span className="flex items-center gap-1.5 text-[12.5px] font-medium text-foreground">
									<SlidersHorizontal size={13} className="text-muted-foreground" />
									<span>{t.automations.advanced}</span>
								</span>
								<span className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-muted-foreground">
									<span className="truncate">{advancedSummary}</span>
									{advancedOpen ? (
										<ChevronDown size={13} className="shrink-0" />
									) : (
										<ChevronRight size={13} className="shrink-0" />
									)}
								</span>
							</button>

							{advancedOpen && (
								<div className="mt-3 flex flex-col gap-3 border-t border-border/60 pt-3">
									<div
										className={cn(
											"flex flex-col gap-1.5",
											openSelect === "model" && "relative z-30",
										)}
									>
										<span className="px-1 text-xs font-medium text-foreground">
											{t.automations.modelLabel}
										</span>
										<Select
											value={draft.model ?? MODEL_DEFAULT}
											open={openSelect === "model"}
											onOpenChange={(o) => setOpenSelect(o ? "model" : null)}
											onValueChange={(v) =>
												patch({ model: v === MODEL_DEFAULT ? null : v })
											}
										>
											<SelectTrigger className="h-9 w-full rounded-lg bg-input px-2.5 py-1 text-[12.5px]">
												<SelectValue placeholder={t.automations.modelDefault} />
											</SelectTrigger>
											<SelectContent>
												<SelectItem value={MODEL_DEFAULT} className="text-[12.5px]">
													{t.automations.modelDefault}
												</SelectItem>
												{modelOptions.map((m) => (
													<SelectItem key={m.value} value={m.value} className="text-[12.5px]">
														{m.label}
													</SelectItem>
												))}
											</SelectContent>
										</Select>
									</div>

									<div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
										<Input
											label={t.automations.timeoutLabel}
											type="number"
											min={1}
											max={240}
											classNames={{
												label: "text-xs font-medium",
												field: "h-9 w-full rounded-lg bg-input",
												input: "text-[13px] tabular-nums",
											}}
											value={String(draft.timeoutMin)}
											onChange={(v) =>
												patch({
													timeoutMin: Math.min(240, Math.max(1, Math.round(Number(v) || 30))),
												})
											}
										/>
										<Input
											label={t.automations.maxRunsLabel}
											placeholder={t.automations.maxRunsPlaceholder}
											type="number"
											min={1}
											classNames={{
												label: "text-xs font-medium",
												field: "h-9 w-full rounded-lg bg-input",
												input: "text-[13px] tabular-nums",
											}}
											value={draft.maxRuns === null ? "" : String(draft.maxRuns)}
											onChange={(v) =>
												patch({
													maxRuns:
														v.trim() === "" ? null : Math.max(1, Math.round(Number(v) || 1)),
												})
											}
										/>
										<div
											className={cn(
												"flex flex-col gap-1.5",
												openSelect === "missed" && "relative z-30",
											)}
										>
											<span className="px-1 text-xs font-medium text-foreground">
												{t.automations.missedLabel}
											</span>
											<Select
												value={draft.missed}
												open={openSelect === "missed"}
												onOpenChange={(o) => setOpenSelect(o ? "missed" : null)}
												onValueChange={(v) =>
													patch({ missed: v as AutomationInput["missed"] })
												}
											>
												<SelectTrigger className="h-9 w-full rounded-lg bg-input px-2.5 py-1 text-[12.5px]">
													<SelectValue />
												</SelectTrigger>
												<SelectContent>
													<SelectItem value="skip" className="text-[12.5px]">
														{t.automations.missedSkip}
													</SelectItem>
													<SelectItem value="runOnce" className="text-[12.5px]">
														{t.automations.missedRunOnce}
													</SelectItem>
												</SelectContent>
											</Select>
										</div>
									</div>
								</div>
							)}
						</div>

						{draftError && <p className="px-1 text-xs text-destructive">{draftError}</p>}
					</div>

					<div className="extension-dialog-actions">
						<Button
							variant="secondary"
							size="sm"
							className="rounded-lg"
							disabled={saving}
							onClick={() => {
								setDraft(null);
								setOpenSelect(null);
							}}
						>
							{t.app.cancel}
						</Button>
						<Button
							variant="primary"
							size="sm"
							className="rounded-lg"
							disabled={saving}
							onClick={() => void save()}
						>
							{saving && <LoaderCircle size={13} className="animate-spin" />}
							<span>{t.automations.save}</span>
						</Button>
					</div>
				</>
			)}
		</Modal>
	);
}
