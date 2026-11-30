import type React from "react";
import { cn } from "@/lib/utils";
import { Button } from "../motion/button";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "../motion/select";

export function Row({
	label,
	hint,
	children,
	wrap,
}: {
	label: string;
	hint?: string;
	children: React.ReactNode;
	/** Allow the control column to wrap onto multiple lines and shrink. */
	wrap?: boolean;
}) {
	return (
		<div className={`settings-row${wrap ? " wrap" : ""}`}>
			<div className="settings-label">
				{label}
				{hint && <p className="settings-hint">{hint}</p>}
			</div>
			<div className="settings-control">{children}</div>
		</div>
	);
}

/**
 * Settings button backed by beUI Button (motion press/hover feedback).
 */
export function Btn({
	kind = "secondary",
	small,
	className,
	...props
}: React.ComponentProps<typeof Button> & {
	kind?: "primary" | "secondary" | "danger";
	small?: boolean;
}) {
	return (
		<Button
			variant={kind === "primary" ? "primary" : "ghost"}
			size={small ? "sm" : "md"}
			{...props}
			className={cn(
				"rounded-lg font-medium",
				small ? "h-7 px-2.5 text-xs" : "h-8 px-3.5 text-[12.5px]",
				kind === "secondary" &&
					"border border-border bg-card text-foreground hover:border-border-strong hover:bg-foreground/[0.04] hover:text-foreground",
				kind === "danger" &&
					"bg-destructive text-destructive-foreground hover:bg-destructive/90 hover:text-destructive-foreground",
				className,
			)}
		/>
	);
}

/**
 * Settings dropdown backed by beUI Select (sticky open + Escape/outside close).
 */
export function SettingSelect({
	value,
	onChange,
	options,
}: {
	value: string;
	onChange: (value: string) => void;
	options: { value: string; label: string }[];
}) {
	const safeValue = value ?? options[0]?.value ?? "";
	return (
		<Select value={safeValue} onValueChange={onChange}>
			<SelectTrigger className="settings-select h-8 w-auto rounded-lg border-border bg-card px-2.5 text-[12.5px]">
				<SelectValue />
			</SelectTrigger>
			<SelectContent className="left-auto right-0 w-auto min-w-full">
				{options.map((o) => (
					<SelectItem key={o.value} value={o.value} className="whitespace-nowrap">
						{o.label}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

/**
 * Pill-style dropdown for the archived-page toolbar.
 */
export function FilterSelect({
	value,
	options,
	icon,
	onChange,
}: {
	value: string;
	options: { value: string; label: string }[];
	icon?: React.ReactNode;
	onChange: (value: string) => void;
}) {
	const label = options.find((o) => o.value === value)?.label ?? value;
	return (
		<Select value={value} onValueChange={onChange}>
			<SelectTrigger className="mcp-scope-btn h-8 w-auto rounded-full border border-border bg-card px-3 text-xs text-foreground hover:border-border-strong hover:bg-foreground/[0.04]">
				{icon}
				<span className="mcp-scope-btn-label">{label}</span>
			</SelectTrigger>
			<SelectContent className="left-auto right-0 w-auto min-w-full">
				{options.map((o) => (
					<SelectItem key={o.value} value={o.value} className="whitespace-nowrap">
						{o.label}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}
