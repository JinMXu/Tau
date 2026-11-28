import type { MessageCatalog } from "../i18n";
import { Modal } from "./Modal";
import { Button } from "./motion/button";

export interface ConfirmState {
	title: string;
	body: string;
	confirmLabel?: string;
	onConfirm: () => void;
}

/**
 * Shared destructive-action confirmation (delete session, purge, remove
 * project, …).
 *
 * Focus starts on the dialog panel rather than on a button, so a stray Enter
 * cannot trigger the danger action — the user has to Tab (or click) to it
 * first.
 */
export function ConfirmDialog({
	state,
	t,
	onClose,
}: {
	state: ConfirmState;
	t: MessageCatalog;
	onClose: () => void;
}) {
	return (
		<Modal
			open
			onClose={onClose}
			title={state.title}
			closeLabel={t.app.close}
			className="confirm-dialog"
			showClose={false}
		>
			<p className="extension-message">{state.body}</p>
			<div className="extension-dialog-actions">
				<Button variant="secondary" size="sm" className="rounded-lg" onClick={onClose}>
					{t.app.cancel}
				</Button>
				<Button
					variant="primary"
					size="sm"
					className="rounded-lg bg-destructive text-destructive-foreground hover:bg-destructive/90"
					onClick={() => {
						const fn = state.onConfirm;
						onClose();
						void fn();
					}}
				>
					{state.confirmLabel ?? t.app.confirm}
				</Button>
			</div>
		</Modal>
	);
}
