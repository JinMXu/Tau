import type { RefObject } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { MessageCatalog } from "../../i18n";
import type { PiCommand } from "../../pi";
import { FileIcon, FolderIcon } from "../../icons";
import { ClipResizeFrame } from "../agents/clip-resize-frame";
import { MENU_ITEM_CLASS, MenuItemHighlight } from "../motion/menu/menu-item-highlight";
import { cn } from "@/lib/utils";
import { LIST_IN, LIST_OUT } from "./composer-utils";

export function AutocompletePopovers({
	baseId,
	reduce,
	atOpen,
	atFiltered,
	atIndex,
	atGlide,
	atListRef,
	onAtHover,
	onAtSelect,
	slashOpen,
	slashFiltered,
	slashIndex,
	slashGlide,
	slashListRef,
	onSlashHover,
	onSlashSelect,
	slashSourceLabel,
	t,
}: {
	baseId: string;
	reduce: boolean;
	atOpen: boolean;
	atFiltered: string[];
	atIndex: number;
	atGlide: boolean;
	atListRef: RefObject<HTMLDivElement | null>;
	onAtHover: (idx: number) => void;
	onAtSelect: (path: string) => void;
	slashOpen: boolean;
	slashFiltered: PiCommand[];
	slashIndex: number;
	slashGlide: boolean;
	slashListRef: RefObject<HTMLDivElement | null>;
	onSlashHover: (idx: number) => void;
	onSlashSelect: (cmd: PiCommand) => void;
	slashSourceLabel: (source: PiCommand["source"]) => string;
	t: MessageCatalog;
}) {
	return (
		<>
			<AnimatePresence>
				{atOpen ? (
					<motion.div
						key="at-menu"
						initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.98 }}
						animate={{ opacity: 1, y: 0, scale: 1 }}
						exit={
							reduce
								? { opacity: 0, pointerEvents: "none", transition: LIST_OUT }
								: { opacity: 0, y: 4, pointerEvents: "none", transition: LIST_OUT }
						}
						transition={LIST_IN}
						style={{ transformOrigin: "bottom left" }}
						className="absolute inset-x-0 bottom-full z-20 mb-2"
					>
						<ClipResizeFrame edge="top" contentClassName="p-1.5">
							<div className="px-2.5 pt-1 pb-1.5 text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
								{t.chat.referenceFile}
							</div>
							{atFiltered.length === 0 ? (
								<div className="px-3 py-3 text-center text-xs text-muted-foreground">
									{t.chat.slashNoCommands}
								</div>
							) : (
								<div
									ref={atListRef}
									role="listbox"
									aria-label={t.chat.referenceFile}
									className="relative max-h-60 overflow-y-auto overscroll-contain"
								>
									{atFiltered.map((f, i) => {
										const active = i === atIndex;
										return (
											<button
												key={f}
												type="button"
												role="option"
												aria-selected={active}
												data-active={active || undefined}
												tabIndex={-1}
												onPointerMove={() => {
													if (!active) onAtHover(i);
												}}
												onPointerDown={(e) => e.preventDefault()}
												onClick={() => onAtSelect(f)}
												className={cn(MENU_ITEM_CLASS, "cursor-default gap-2 py-1.5 text-xs text-foreground")}
											>
												{active ? (
													<MenuItemHighlight
														layoutId={`${baseId}-at-highlight`}
														reduce={reduce}
														instant={!atGlide}
													/>
												) : null}
												<span className="flex shrink-0 text-muted-foreground">
													{f.endsWith("/") ? <FolderIcon size={13} /> : <FileIcon size={13} />}
												</span>
												<span className="min-w-0 truncate font-mono text-xs">{f}</span>
											</button>
										);
									})}
								</div>
							)}
						</ClipResizeFrame>
					</motion.div>
				) : null}
			</AnimatePresence>
			<AnimatePresence>
				{slashOpen ? (
					<motion.div
						key="slash-menu"
						initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.98 }}
						animate={{ opacity: 1, y: 0, scale: 1 }}
						exit={
							reduce
								? { opacity: 0, pointerEvents: "none", transition: LIST_OUT }
								: { opacity: 0, y: 4, pointerEvents: "none", transition: LIST_OUT }
						}
						transition={LIST_IN}
						style={{ transformOrigin: "bottom left" }}
						className="absolute inset-x-0 bottom-full z-20 mb-2"
					>
						<ClipResizeFrame edge="top" contentClassName="p-1.5">
							<div className="px-2.5 pt-1 pb-1.5 text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
								{t.chat.slashCommands}
							</div>
							{slashFiltered.length === 0 ? (
								<div className="px-3 py-3 text-center text-xs text-muted-foreground">
									{t.chat.slashNoCommands}
								</div>
							) : (
								<div
									ref={slashListRef}
									role="listbox"
									aria-label={t.chat.slashCommands}
									className="relative max-h-60 overflow-y-auto overscroll-contain"
								>
									{slashFiltered.map((c, i) => {
										const active = i === slashIndex;
										return (
											<button
												key={`${c.source}:${c.name}`}
												type="button"
												role="option"
												aria-selected={active}
												data-active={active || undefined}
												tabIndex={-1}
												onPointerMove={() => {
													if (!active) onSlashHover(i);
												}}
												onPointerDown={(e) => e.preventDefault()}
												onClick={() => onSlashSelect(c)}
												className={cn(MENU_ITEM_CLASS, "cursor-default gap-2.5 py-1.5 text-xs text-foreground")}
											>
												{active ? (
													<MenuItemHighlight
														layoutId={`${baseId}-slash-highlight`}
														reduce={reduce}
														instant={!slashGlide}
													/>
												) : null}
												<span className="shrink-0 font-mono font-medium">/{c.name}</span>
												{c.description ? (
													<span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
														{c.description}
													</span>
												) : (
													<span className="flex-1" />
												)}
												<span className={`slash-source shrink-0 ${c.source}`}>
													{slashSourceLabel(c.source)}
												</span>
											</button>
										);
									})}
								</div>
							)}
						</ClipResizeFrame>
					</motion.div>
				) : null}
			</AnimatePresence>
		</>
	);
}
