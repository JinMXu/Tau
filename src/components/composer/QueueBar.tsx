import { useState } from "react";
import type { QueuedChatMessage } from "../../chat-types";
import type { MessageCatalog } from "../../i18n";
import { EditIcon, GripVerticalIcon, SendIcon, TrashIcon } from "../../icons";
import { Button } from "../motion/button";
import { QUEUE_ACT_CLS, QUEUE_ACT_EDITING_CLS } from "./composer-utils";

export function QueueBar({
	queuedMessages,
	queuePaused,
	editingQueueId,
	onQueueSendNow,
	onQueueDelete,
	onQueueReorder,
	onStartEdit,
	t,
}: {
	queuedMessages: QueuedChatMessage[];
	queuePaused: boolean;
	editingQueueId: string | null;
	onQueueSendNow: (id: string) => void;
	onQueueDelete: (id: string) => void;
	onQueueReorder: (fromId: string, toId: string) => void;
	onStartEdit: (item: QueuedChatMessage) => void;
	t: MessageCatalog;
}) {
	const [dragQueueId, setDragQueueId] = useState<string | null>(null);
	if (queuedMessages.length === 0) return null;

	return (
		<div className="queue-list-wrap">
			<div className="queue-list">
				{queuedMessages.map((item) => (
					<div
						key={item.id}
						className={`queue-item ${editingQueueId === item.id ? "editing" : ""} ${dragQueueId === item.id ? "dragging" : ""}`}
						draggable
						onDragStart={(e) => {
							e.dataTransfer.effectAllowed = "move";
							e.dataTransfer.setData("text/plain", item.id);
							setDragQueueId(item.id);
						}}
						onDragOver={(e) => {
							e.preventDefault();
							const activeId = dragQueueId ?? e.dataTransfer.getData("text/plain");
							if (activeId) onQueueReorder(activeId, item.id);
						}}
						onDragEnd={() => setDragQueueId(null)}
					>
						<GripVerticalIcon size={13} className="queue-grip" />
						<span className={`queue-mode ${item.mode}`}>
							{item.mode === "steer" ? t.chat.queueSteerBadge : t.chat.queueFollowUpBadge}
						</span>
						<span className="queue-text" title={item.text}>
							{item.text}
						</span>
						{item.attachments.length > 0 && (
							<span className="queue-attachments">
								{item.attachments.length} {t.chat.attachments}
							</span>
						)}
						<span className="queue-actions">
							<Button
								variant="ghost"
								size="icon"
								title={t.chat.queueSendNow}
								aria-label={t.chat.queueSendNow}
								onClick={() => onQueueSendNow(item.id)}
								className={`${QUEUE_ACT_CLS} ${editingQueueId === item.id ? QUEUE_ACT_EDITING_CLS : ""}`}
							>
								<SendIcon size={12} />
							</Button>
							<Button
								variant="ghost"
								size="icon"
								title={t.chat.queueEdit}
								aria-label={t.chat.queueEdit}
								onClick={() => onStartEdit(item)}
								className={`${QUEUE_ACT_CLS} ${editingQueueId === item.id ? QUEUE_ACT_EDITING_CLS : ""}`}
							>
								<EditIcon size={12} />
							</Button>
							<Button
								variant="ghost"
								size="icon"
								title={t.chat.queueDelete}
								aria-label={t.chat.queueDelete}
								onClick={() => onQueueDelete(item.id)}
								className={`${QUEUE_ACT_CLS} ${editingQueueId === item.id ? QUEUE_ACT_EDITING_CLS : ""}`}
							>
								<TrashIcon size={12} />
							</Button>
						</span>
					</div>
				))}
			</div>
			{queuePaused && <div className="queue-paused-hint">{t.chat.queuePaused}</div>}
		</div>
	);
}
