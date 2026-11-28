import { useEffect, useRef, useState } from "react";
import type { MessageCatalog } from "../i18n";
import { PlusIcon, TrashIcon } from "../icons";
import { Modal } from "./Modal";
import { Button } from "./motion/button";
import { Input } from "./motion/input";

const INPUT_CLS = {
	field: "h-9 rounded-lg bg-input",
	input: "text-[13px] leading-5",
};

/**
 * `/scoped-models` equivalent: model patterns used for Ctrl+P cycling
 * (`--models` flag, passed at pi spawn). Takes effect on the next connect.
 */
export function ScopedModelsDialog({
	open,
	models,
	t,
	onClose,
	onSave,
}: {
	open: boolean;
	models: string[];
	t: MessageCatalog;
	onClose: () => void;
	onSave: (patterns: string[]) => void;
}) {
	const [patterns, setPatterns] = useState<string[]>(models);
	const [draft, setDraft] = useState("");
	const inputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		if (open) {
			setPatterns(models);
			setDraft("");
		}
	}, [open, models]);

	if (!open) return null;

	const add = () => {
		const p = draft.trim();
		if (!p) return;
		setPatterns((prev) => (prev.includes(p) ? prev : [...prev, p]));
		setDraft("");
		inputRef.current?.focus();
	};

	const remove = (p: string) => setPatterns((prev) => prev.filter((x) => x !== p));

	return (
		<Modal
			open
			onClose={onClose}
			title={t.scopedModels.title}
			closeLabel={t.app.close}
			className="scoped-models-dialog"
			initialFocusRef={inputRef}
		>
			<p className="extension-message">{t.scopedModels.hint}</p>
			<div className="scoped-models-input">
				<Input
					ref={inputRef}
					className="flex-1"
					classNames={INPUT_CLS}
					value={draft}
					placeholder={t.scopedModels.placeholder}
					onChange={setDraft}
					onKeyDown={(e) => {
						if (e.key === "Enter") {
							e.preventDefault();
							add();
						}
					}}
				/>
				<Button
					variant="secondary"
					size="sm"
					className="h-9 rounded-lg"
					onClick={add}
					disabled={!draft.trim()}
				>
					<PlusIcon size={13} />
					<span>{t.scopedModels.add}</span>
				</Button>
			</div>
			<div className="scoped-models-list">
				{patterns.length === 0 && <div className="menu-empty">{t.scopedModels.empty}</div>}
				{patterns.map((p) => (
					<div className="scoped-models-item" key={p}>
						<span className="mono">{p}</span>
						<Button
							variant="ghost"
							size="icon"
							className="size-6"
							title={t.scopedModels.remove}
							aria-label={t.scopedModels.remove}
							onClick={() => remove(p)}
						>
							<TrashIcon size={12} />
						</Button>
					</div>
				))}
			</div>
			<div className="extension-dialog-actions">
				<Button variant="secondary" size="sm" className="rounded-lg" onClick={onClose}>
					{t.app.cancel}
				</Button>
				<Button
					variant="primary"
					size="sm"
					className="rounded-lg"
					onClick={() => {
						onSave(patterns);
						onClose();
					}}
				>
					{t.app.confirm}
				</Button>
			</div>
		</Modal>
	);
}
