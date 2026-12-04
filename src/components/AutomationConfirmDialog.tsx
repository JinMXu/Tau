import { useState } from "react";
import { ShieldAlert } from "lucide-react";
import type { MessageCatalog } from "../i18n";
import type { AutomationInput } from "../pi";
import { scheduleSummary } from "../lib/automations";
import { projectLabel } from "../stores/project-store";
import { Modal } from "./Modal";
import { Button } from "./motion/button";

/**
 * Confirmation for an automation the agent proposed through the
 * `tau_create_automation` tool. The whole configuration is on screen — the
 * prompt in full, never truncated — because it is about to run unattended,
 * and nothing is written until the user answers.
 */
export function AutomationConfirmDialog({
	id,
	input,
	onConfirm,
	onRespond,
	t,
}: {
	id: string;
	input: AutomationInput;
	/** Writes the automation and returns the payload the tool receives. */
	onConfirm: (input: AutomationInput) => Promise<Record<string, unknown>>;
	onRespond: (id: string, payload: Record<string, unknown>) => void;
	t: MessageCatalog;
}) {
	const [busy, setBusy] = useState(false);
	const fullAccess = input.permissionMode === "fullAccess";

	// Escape and Cancel are ignored while the write is in flight: answering
	// "cancelled" after the automation was created would lie to the agent.
	const cancel = () => {
		if (!busy) onRespond(id, { cancelled: true });
	};

	const submit = async () => {
		setBusy(true);
		try {
			onRespond(id, await onConfirm(input));
		} catch (e) {
			// Never leave the tool waiting on a response.
			onRespond(id, { confirmed: false, error: String(e) });
		} finally {
			setBusy(false);
		}
	};

	return (
		<Modal
			open
			onClose={cancel}
			title={t.automations.agentConfirmTitle}
			closeLabel={t.extension.cancel}
			showClose={false}
			closeOnBackdrop={false}
			closeOnEscape={!busy}
			className="automation-confirm-dialog"
		>
			<p className="extension-message">{t.automations.agentConfirmBody}</p>

			<dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-[13px]">
				<dt className="text-muted-foreground">{t.automations.titleLabel}</dt>
				<dd className="m-0 min-w-0 break-words font-medium text-foreground">{input.title}</dd>

				<dt className="text-muted-foreground">{t.automations.scheduleLabel}</dt>
				<dd className="m-0 min-w-0 text-foreground">{scheduleSummary(input.schedule, t)}</dd>

				<dt className="text-muted-foreground">{t.automations.projectLabel}</dt>
				<dd className="m-0 min-w-0 break-words text-foreground">
					{input.project === null ? (
						t.automations.projectNone
					) : (
						<>
							{projectLabel(t, input.project)}
							<span className="block text-xs text-muted-foreground">{input.project}</span>
						</>
					)}
				</dd>

				<dt className="text-muted-foreground">{t.automations.timeoutLabel}</dt>
				<dd className="m-0 min-w-0 text-foreground">
					{`${input.timeoutMin}${t.automations.minutesUnit}`}
				</dd>

				<dt className="text-muted-foreground">{t.automations.permissionLabel}</dt>
				<dd className="m-0 min-w-0 font-medium text-foreground">
					{fullAccess ? t.automations.permissionFullAccess : t.automations.permissionReadOnly}
				</dd>
			</dl>

			<div className="mt-3 flex flex-col gap-1.5">
				<span className="text-[13px] text-muted-foreground">{t.automations.promptLabel}</span>
				<pre className="m-0 max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-input p-3 font-mono text-[12.5px] leading-5 text-foreground">
					{input.prompt}
				</pre>
			</div>

			{fullAccess ? (
				<div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
					<ShieldAlert size={14} className="mt-0.5 shrink-0" />
					<span>{t.automations.unattendedWarning}</span>
				</div>
			) : (
				<p className="mt-3 px-1 text-xs text-muted-foreground">
					{t.automations.unattendedReadOnlyHint}
				</p>
			)}

			<div className="extension-dialog-actions">
				<Button
					variant="secondary"
					size="sm"
					className="rounded-lg"
					disabled={busy}
					onClick={cancel}
				>
					{t.extension.cancel}
				</Button>
				<Button
					variant="primary"
					size="sm"
					className="rounded-lg"
					disabled={busy}
					onClick={() => void submit()}
				>
					{t.automations.agentCreate}
				</Button>
			</div>
		</Modal>
	);
}
