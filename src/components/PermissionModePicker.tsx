import { memo, useCallback } from "react";
import { Check, Hand, Lightbulb, ShieldCheck } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { MessageCatalog } from "../i18n";
import {
	PERMISSION_MODES,
	type PermissionMode,
} from "../stores/chat-store";
import { Button } from "./motion/button";
import {
	MorphPopover,
	MorphPopoverContent,
	MorphPopoverTrigger,
} from "./motion/popover-morph";
import { SPRING_SWAP } from "@/lib/ease";
import { cn } from "@/lib/utils";

const MODE_ICONS: Record<PermissionMode, typeof ShieldCheck> = {
	fullAccess: ShieldCheck,
	confirmChanges: Hand,
	readOnly: Lightbulb,
};

/** Trigger icon tone: neutral while unrestricted, warm once the gate is on. */
const MODE_TRIGGER_TONE: Record<PermissionMode, string> = {
	fullAccess: "text-muted-foreground",
	confirmChanges: "text-amber-600 dark:text-amber-400",
	readOnly: "text-violet-600 dark:text-violet-400",
};

const MODE_ROW_TONE: Record<PermissionMode, string> = {
	fullAccess: "text-emerald-600 dark:text-emerald-400",
	confirmChanges: "text-amber-600 dark:text-amber-400",
	readOnly: "text-violet-600 dark:text-violet-400",
};

const MODE_LABEL_KEY: Record<PermissionMode, keyof MessageCatalog["permission"]> = {
	fullAccess: "fullAccess",
	confirmChanges: "confirmChanges",
	readOnly: "planMode",
};

const MODE_DESC_KEY: Record<PermissionMode, keyof MessageCatalog["permission"]> = {
	fullAccess: "fullAccessDesc",
	confirmChanges: "confirmChangesDesc",
	readOnly: "planModeDesc",
};

export const PermissionModePicker = memo(function PermissionModePicker({
	mode,
	onModeChange,
	t,
}: {
	mode: PermissionMode;
	onModeChange: (mode: PermissionMode) => void;
	t: MessageCatalog;
}) {
	const reduce = useReducedMotion() ?? false;
	const permission = t.permission;

	const select = useCallback(
		(next: PermissionMode) => {
			if (next !== mode) onModeChange(next);
		},
		[mode, onModeChange],
	);

	const ActiveIcon = MODE_ICONS[mode];

	return (
		<MorphPopover>
			<MorphPopoverTrigger>
				<Button
					variant="ghost"
					size="icon"
					title={permission.label}
					aria-label={permission.label}
					className="size-8 rounded-full text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
				>
						<AnimatePresence initial={false} mode="popLayout">
							<motion.span
								key={mode}
								initial={reduce ? { opacity: 1 } : { opacity: 0, scale: 0.7 }}
								animate={{ opacity: 1, scale: 1 }}
								exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.7 }}
								transition={reduce ? { duration: 0 } : SPRING_SWAP}
								className={cn("grid place-items-center", MODE_TRIGGER_TONE[mode])}
							>
								<ActiveIcon className="size-4" aria-hidden="true" />
							</motion.span>
						</AnimatePresence>
						</Button>
			</MorphPopoverTrigger>
			<MorphPopoverContent
				side="top"
				align="start"
				sideOffset={8}
				radius={14}
				className="w-[264px] border-border bg-popover p-1.5 text-popover-foreground"
			>
				<p className="px-2.5 pt-1 pb-1.5 text-xs font-medium text-muted-foreground">
					{permission.label}
				</p>
				<div role="radiogroup" aria-label={permission.label}>
					{PERMISSION_MODES.map((candidate) => {
						const Icon = MODE_ICONS[candidate];
						const active = candidate === mode;
						return (
							<button
								key={candidate}
								type="button"
								role="radio"
								aria-checked={active}
								onClick={() => select(candidate)}
								className={cn(
									"flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left outline-none transition-colors hover:bg-foreground/[0.06] focus-visible:bg-foreground/[0.06]",
									active && "bg-foreground/[0.04]",
								)}
							>
								<Icon
									aria-hidden="true"
									className={cn("mt-0.5 size-4 shrink-0", MODE_ROW_TONE[candidate])}
								/>
								<span className="min-w-0 flex-1">
									<span className="block text-[13px] leading-5 font-medium text-foreground">
										{permission[MODE_LABEL_KEY[candidate]]}
									</span>
									<span className="mt-0.5 block text-xs leading-4 text-muted-foreground">
										{permission[MODE_DESC_KEY[candidate]]}
									</span>
								</span>
								{active ? (
									<Check aria-hidden="true" className="mt-1 size-3.5 shrink-0 text-foreground" />
								) : null}
							</button>
						);
					})}
				</div>
			</MorphPopoverContent>
		</MorphPopover>
	);
});
