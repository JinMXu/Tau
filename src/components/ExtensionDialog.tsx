import { useEffect, useRef, useState } from "react";
import type { MessageCatalog } from "../i18n";
import type { AutomationInput } from "../pi";
import { Modal } from "./Modal";
import { Button } from "./motion/button";
import { Input } from "./motion/input";

export interface ExtensionRequest {
	id: string;
	/** `create_automation` is answered by AutomationConfirmDialog, not this one. */
	method: "select" | "confirm" | "input" | "editor" | "create_automation";
	title?: string;
	message?: string;
	options?: string[];
	placeholder?: string;
	prefill?: string;
	/** Validated draft for `create_automation` (see agentDraftToInput). */
	draft?: AutomationInput;
}

const INPUT_CLS = {
	field: "h-9 rounded-lg bg-input",
	input: "text-[13px] leading-5",
};

export function ExtensionDialog({
	request,
	onRespond,
	t,
}: {
	request: ExtensionRequest | null;
	onRespond: (id: string, payload: Record<string, unknown>) => void;
	t: MessageCatalog;
}) {
	const [value, setValue] = useState("");
	const inputRef = useRef<HTMLInputElement>(null);
	const editorRef = useRef<HTMLTextAreaElement>(null);

	useEffect(() => {
		if (request) {
			setValue(request.prefill ?? "");
		}
	}, [request]);

	if (!request) return null;

	const respond = (payload: Record<string, unknown>) => onRespond(request.id, payload);

	const cancel = () =>
		respond(request.method === "confirm" ? { confirmed: false } : { cancelled: true });

	const title = request.title || t.extension.confirm;

	return (
		<Modal
			open
			onClose={cancel}
			title={title}
			closeLabel={t.extension.cancel}
			showClose={false}
			closeOnBackdrop={false}
			initialFocusRef={request.method === "editor" ? editorRef : inputRef}
		>
			{request.method === "confirm" && <p className="extension-message">{request.message}</p>}
			{request.method === "select" && (
				<div className="extension-options">
					{(request.options ?? []).map((option) => (
						<Button
							key={option}
							variant="secondary"
							size="sm"
							className="w-full justify-start rounded-lg"
							onClick={() => respond({ value: option })}
						>
							{option}
						</Button>
					))}
				</div>
			)}
			{request.method === "input" && (
				<Input
					ref={inputRef}
					value={value}
					placeholder={request.placeholder}
					classNames={INPUT_CLS}
					onChange={setValue}
					onKeyDown={(e) => {
						if (e.key === "Enter") respond({ value });
					}}
				/>
			)}
			{request.method === "editor" && (
				<textarea
					ref={editorRef}
					className="compact-textarea"
					rows={8}
					value={value}
					placeholder={request.placeholder}
					onChange={(e) => setValue(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
							e.preventDefault();
							respond({ value });
						}
					}}
				/>
			)}
			<div className="extension-dialog-actions">
				<Button variant="secondary" size="sm" className="rounded-lg" onClick={cancel}>
					{t.extension.cancel}
				</Button>
				{(request.method === "confirm" || request.method === "editor") && (
					<Button
						variant="primary"
						size="sm"
						className="rounded-lg"
						onClick={() => respond(request.method === "confirm" ? { confirmed: true } : { value })}
					>
						{t.extension.ok}
					</Button>
				)}
				{request.method === "input" && (
					<Button
						variant="primary"
						size="sm"
						className="rounded-lg"
						disabled={!value.trim()}
						onClick={() => respond({ value })}
					>
						{t.extension.ok}
					</Button>
				)}
			</div>
		</Modal>
	);
}
