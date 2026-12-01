import type { MessageCatalog } from "../i18n";
import { useProjectLabeler } from "../stores/project-store";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "./motion/select";

const USER_SCOPE_SENTINEL = "__tau_user_scope__";

/**
 * Scope picker (用户 / 工作区) powered by beUI's Select component.
 */
export function ScopeSelect({
	value,
	options,
	disabled,
	fullWidth,
	allowEmpty = true,
	emptyLabel,
	t,
	onChange,
}: {
	/** "" = user scope, otherwise a project path. */
	value: string;
	/** Known workspace paths. */
	options: readonly string[];
	disabled?: boolean;
	/** Stretch the trigger to the container width (dialog layout). */
	fullWidth?: boolean;
	/** False hides the leading "" option — for pickers that must always name
	 *  a concrete project (e.g. the skills page's project switcher). */
	allowEmpty?: boolean;
	/** Label for the "" option; defaults to the MCP "user scope" string. */
	emptyLabel?: string;
	t: MessageCatalog;
	onChange: (value: string) => void;
}) {
	const userLabel = emptyLabel ?? t.settings.mcpScopeUser;
	const labelFor = useProjectLabeler(t);
	const selectValue = value === "" ? (allowEmpty ? USER_SCOPE_SENTINEL : undefined) : value;

	return (
		<Select
			value={selectValue}
			disabled={disabled}
			className={fullWidth ? "w-full" : "min-w-[168px]"}
			onValueChange={(next) => onChange(next === USER_SCOPE_SENTINEL ? "" : next)}
		>
			<SelectTrigger className="h-8 rounded-lg bg-input px-2.5 py-1 text-[12.5px]">
				<SelectValue placeholder={userLabel} />
			</SelectTrigger>
			<SelectContent className="max-h-60 overflow-y-auto">
				{allowEmpty && (
					<SelectItem value={USER_SCOPE_SENTINEL} className="text-[12.5px]">
						{userLabel}
					</SelectItem>
				)}
				{options.map((path) => (
					<SelectItem key={path} value={path} className="text-[12.5px]">
						{labelFor(path)}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}
