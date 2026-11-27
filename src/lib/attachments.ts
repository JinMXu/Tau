import type { Attachment } from "../chat-types";

/** Serialize image attachments into pi's ImageContent RPC payload. */
export function attachmentsToImages(attachments: Attachment[]) {
	return attachments
		.filter((a) => a.kind === "image" && a.dataUrl)
		.map((a) => {
			const parts = a.dataUrl!.split(",");
			const mimeType = a.dataUrl!.split(";")[0].split(":").slice(1).join(":") || "image/png";
			return { type: "image", mimeType, data: parts[1] ?? "" };
		});
}

/** Inline text file attachments as `<file>` blocks appended to the prompt text. */
export function attachmentsToText(attachments: Attachment[]) {
	let fullText = "";
	for (const a of attachments.filter((x) => x.kind === "file")) {
		if (a.text != null) {
			fullText += `\n<file name="${a.name}">\n${a.text}\n</file>`;
		} else {
			fullText += `\n<file name="${a.path ?? a.name}"></file>`;
		}
	}
	return fullText;
}
