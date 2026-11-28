import { useRef, useState } from "react";
import type { MessageCatalog } from "../i18n";
import { Modal } from "./Modal";
import { Button } from "./motion/button";
import { Input } from "./motion/input";

const INPUT_CLS = {
	field: "h-9 rounded-lg bg-input",
	input: "text-[13px] leading-5",
};

/**
 * Inline API-key prompt shown when a send targets a provider with no key
 * configured — saving here avoids a detour through the settings page.
 */
export function ApiKeyDialog({
	provider,
	t,
	onSave,
	onCancel,
}: {
	provider: string;
	t: MessageCatalog;
	onSave: (provider: string, key: string) => Promise<void>;
	onCancel: () => void;
}) {
	const [key, setKey] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const inputRef = useRef<HTMLInputElement>(null);

	const save = async () => {
		if (!key.trim() || busy) return;
		setBusy(true);
		setError(null);
		try {
			await onSave(provider, key.trim());
		} catch (e) {
			setError(String(e));
			setBusy(false);
		}
	};

	return (
		<Modal
			open
			onClose={onCancel}
			title={t.keyDialog.title}
			closeLabel={t.app.close}
			showClose={false}
			initialFocusRef={inputRef}
		>
			<p className="extension-message">{t.keyDialog.body.replace("{provider}", provider)}</p>
			<Input
				ref={inputRef}
				type="password"
				value={key}
				placeholder={t.keyDialog.placeholder}
				error={error ?? undefined}
				classNames={INPUT_CLS}
				onChange={setKey}
				onKeyDown={(e) => {
					if (e.key === "Enter") void save();
				}}
			/>
			<div className="extension-dialog-actions">
				<Button variant="secondary" size="sm" className="rounded-lg" onClick={onCancel}>
					{t.keyDialog.cancelSend}
				</Button>
				<Button
					variant="primary"
					size="sm"
					className="rounded-lg"
					disabled={!key.trim() || busy}
					onClick={() => void save()}
				>
					{t.keyDialog.save}
				</Button>
			</div>
		</Modal>
	);
}
