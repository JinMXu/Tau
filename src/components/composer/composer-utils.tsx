import type { Attachment } from "../../chat-types";
import { formatBytes } from "../../format";
import { PaperclipIcon, XIcon } from "../../icons";
import { EASE_OUT } from "@/lib/ease";

export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
export const MAX_TEXT_ATTACHMENT_BYTES = 300 * 1024;
export const LIST_IN = { duration: 0.18, ease: EASE_OUT } as const;
export const LIST_OUT = { duration: 0.12, ease: EASE_OUT } as const;

export const QUEUE_ACT_CLS = "size-[22px] rounded-[var(--r-sm)]";
export const QUEUE_ACT_EDITING_CLS = "queue-act-editing";

export function readFileAsDataUrl(file: File): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(file);
	});
}

export function AttachmentChip({
	attachment,
	onRemove,
}: {
	attachment: Attachment;
	onRemove: () => void;
}) {
	return (
		<div className="attachment-chip">
			{attachment.kind === "image" && attachment.dataUrl ? (
				<img className="attachment-thumb" src={attachment.dataUrl} alt="" />
			) : (
				<span className="attachment-file-icon">
					<PaperclipIcon size={12} />
				</span>
			)}
			<span className="attachment-name" title={attachment.path ?? attachment.name}>
				{attachment.name}
			</span>
			<span className="attachment-size">{formatBytes(attachment.size)}</span>
			<button className="icon-btn attachment-remove" onClick={onRemove}>
				<XIcon size={12} />
			</button>
		</div>
	);
}
