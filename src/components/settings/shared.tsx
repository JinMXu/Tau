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
				"rounded-[var(--r-md)] text-[length:var(--fs-sm)] font-medium",
				small ? "h-7 px-2.5" : "h-auto px-4 py-2",
				kind === "secondary" &&
					"bg-[color:var(--hover)] text-[color:var(--app-fg)] hover:bg-[color:var(--active)] hover:text-[color:var(--app-fg)]",
				kind === "danger" &&
					"bg-[color:var(--err)] text-white hover:bg-[color:var(--err)] hover:text-white",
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
			<SelectTrigger className="settings-select h-auto w-auto rounded-[var(--r-md)] px-2.5 py-1.5 text-[length:var(--fs-sm)]">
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
			<SelectTrigger className="mcp-scope-btn h-auto w-auto rounded-full border-0 bg-[color:var(--hover)] px-2.5 py-1.5 text-[length:var(--fs-sm)] text-[color:var(--app-fg)] hover:bg-[color:var(--active)]">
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
