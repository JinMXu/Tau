import { memo, useEffect, useMemo, useState } from "react";
import type { MessageCatalog } from "../i18n";
import type { TodoItem } from "./chat-rows";
import { TodoList, type TodoItem as BeuiTodoItem } from "./agents/todo-list";

const COLLAPSED_KEY = "pi-gui.todoCollapsed.v1";

/**
 * TodoPanel — floating agent task-list card powered by beUI's TodoList.
 * Hidden entirely when the session never used the todo tool.
 */
export const TodoPanel = memo(function TodoPanel({
	todos,
	agentActive,
	t,
}: {
	todos: TodoItem[];
	/** Whether the agent is mid-run — pauses the in-progress spinner when idle. */
	agentActive: boolean;
	t: MessageCatalog;
}) {
	const [expanded, setExpanded] = useState(() => localStorage.getItem(COLLAPSED_KEY) !== "1");
	useEffect(() => {
		localStorage.setItem(COLLAPSED_KEY, expanded ? "0" : "1");
	}, [expanded]);

	const labels = useMemo(() => ({ title: t.todo.title }), [t.todo.title]);
	const items = useMemo<BeuiTodoItem[]>(
		() =>
			todos.map((todo, i) => ({
				id: `todo-${i}`,
				title: todo.content,
				status:
					todo.status === "in_progress"
						? "in-progress"
						: todo.status === "completed"
							? "completed"
							: "pending",
				// Hold a steady arc when the agent isn't actively mid-run.
				progress: todo.status === "in_progress" && !agentActive ? 60 : undefined,
			})),
		[todos, agentActive],
	);

	if (items.length === 0) return null;

	return (
		<div className="todo-panel-beui">
			<TodoList
				items={items}
				title={t.todo.title}
				open={expanded}
				onOpenChange={setExpanded}
				collapseOnComplete={false}
				maxHeight={220}
				labels={labels}
			/>
		</div>
	);
});
