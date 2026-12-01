import { useRef, useState } from "react";
import { FolderPlus, Monitor } from "lucide-react";
import type { MessageCatalog } from "../i18n";
import { projectNameFromPath } from "../format";
import { openWorkspace } from "../pi";
import { Modal } from "./Modal";
import { Button } from "./motion/button";
import { Input } from "./motion/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./motion/select";

const INPUT_CLS = {
	field: "h-9 rounded-lg bg-input",
	input: "text-[13px] leading-5",
};

/** Single fixed option today; the value only has to be distinct and stable. */
const LOCAL_DEVICE = "__local__";

/**
 * "Create project": bind a display name to an existing folder.
 *
 * Per the reference UI this does not create a directory — the "source folder"
 * picker selects a folder Tau may read and edit, and the name is a label on
 * top of the path (see project-store: paths stay the project identity).
 * The connection picker is deliberately local-only until remote connections
 * exist; showing disabled remote options now would promise a feature that
 * cannot run.
 */
export function CreateProjectDialog({
	t,
	onClose,
	onCreate,
}: {
	t: MessageCatalog;
	onClose: () => void;
	onCreate: ({ path, name }: { path: string; name: string }) => void;
}) {
	const [name, setName] = useState("");
	const [path, setPath] = useState<string | null>(null);
	const [picking, setPicking] = useState(false);
	const nameRef = useRef<HTMLInputElement>(null);

	const pickFolder = async () => {
		if (picking) return;
		setPicking(true);
		try {
			const picked = await openWorkspace();
			if (picked) setPath(picked);
		} finally {
			setPicking(false);
		}
	};

	const submit = () => {
		if (!path) return;
		onCreate({ path, name });
	};

	return (
		<Modal
			open
			onClose={onClose}
			title={t.projects.createTitle}
			closeLabel={t.app.close}
			className="create-project-dialog"
			initialFocusRef={nameRef}
		>
			<div className="create-project-body">
				<Input
					ref={nameRef}
					label={t.projects.nameLabel}
					placeholder={t.projects.namePlaceholder}
					classNames={INPUT_CLS}
					value={name}
					maxLength={64}
					onChange={setName}
					onKeyDown={(e) => {
						if (e.key === "Enter") submit();
					}}
				/>

				<div className="create-project-field">
					<span className="create-project-label">{t.projects.connectionLabel}</span>
					<Select value={LOCAL_DEVICE} onValueChange={() => {}}>
						<SelectTrigger className="h-9 w-full rounded-lg bg-input px-2.5 py-1 text-[12.5px]">
							<span className="inline-flex items-center gap-1.5">
								<Monitor className="size-3.5 text-muted-foreground" aria-hidden="true" />
								<SelectValue placeholder={t.projects.connectionLocal} />
							</span>
						</SelectTrigger>
						<SelectContent>
							<SelectItem value={LOCAL_DEVICE} className="text-[12.5px]">
								{t.projects.connectionLocal}
							</SelectItem>
						</SelectContent>
					</Select>
				</div>

				<div className="create-project-field">
					<span className="create-project-label">{t.projects.sourceFolderLabel}</span>
					<button
						type="button"
						className={`project-folder-picker${path ? " picked" : ""}`}
						disabled={picking}
						onClick={() => void pickFolder()}
					>
						{path ? (
							<>
								<FolderPlus size={18} aria-hidden="true" />
								<span className="project-folder-name">{projectNameFromPath(path)}</span>
								<span className="project-folder-path" title={path}>
									{path}
								</span>
								<span className="project-folder-hint">{t.projects.repick}</span>
							</>
						) : (
							<>
								<FolderPlus size={18} aria-hidden="true" />
								<span className="project-folder-name">{t.projects.pickFolder}</span>
								<span className="project-folder-hint">{t.projects.pickFolderHint}</span>
							</>
						)}
					</button>
				</div>
			</div>

			<div className="extension-dialog-actions">
				<Button variant="secondary" size="sm" className="rounded-lg" onClick={onClose}>
					{t.app.cancel}
				</Button>
				<Button
					variant="primary"
					size="sm"
					className="rounded-lg"
					disabled={!path}
					onClick={submit}
				>
					{t.projects.createAction}
				</Button>
			</div>
		</Modal>
	);
}