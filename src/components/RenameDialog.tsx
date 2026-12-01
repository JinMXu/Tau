import { useRef, useState } from "react";
import type { MessageCatalog } from "../i18n";
import { Modal } from "./Modal";
import { Button } from "./motion/button";
import { Input } from "./motion/input";

export interface RenameState {
	title: string;
	initial: string;
	/** Set when renaming a project (binds a display name) instead of a session. */
	project?: string;
}

const INPUT_CLS = {
	field: "h-9 rounded-lg bg-input",
	input: "text-[13px] leading-5",
};

/**
 * Session-rename prompt (also used for the initial naming of a new session).
 */
export function RenameDialog({
	state,
	t,
	onClose,
	onConfirm,
}: {
	state: RenameState;
	t: MessageCatalog;
	onClose: () => void;
	onConfirm: (name: string) => void;
}) {
	const [value, setValue] = useState(state.initial);
	const inputRef = useRef<HTMLInputElement>(null);

	return (
		<Modal
			open
			onClose={onClose}
			title={state.title}
			closeLabel={t.app.close}
			showClose={false}
			initialFocusRef={inputRef}
		>
			<Input
				ref={inputRef}
				classNames={INPUT_CLS}
				onFocus={(e) => e.currentTarget.select()}
				value={value}
				onChange={setValue}
				onKeyDown={(e) => {
					if (e.key === "Enter" && value.trim()) onConfirm(value.trim());
				}}
			/>
			<div className="extension-dialog-actions">
				<Button variant="secondary" size="sm" className="rounded-lg" onClick={onClose}>
					{t.app.cancel}
				</Button>
				<Button
					variant="primary"
					size="sm"
					className="rounded-lg"
					disabled={!value.trim()}
					onClick={() => onConfirm(value.trim())}
				>
					{t.app.confirm}
				</Button>
			</div>
		</Modal>
	);
}
