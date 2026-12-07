import { listen } from "@tauri-apps/api/event";
import { RESPONSE_TIMEOUTS } from "../app-constants";
import { send, type PiEvent } from "../pi";

export type PendingRpcEntry = {
	chan: string | null;
	resolve: (e: PiEvent) => void;
	reject: (err: Error) => void;
};

export type PendingRpcMap = Map<string, PendingRpcEntry>;

/**
 * Dispatch an RPC command over `send` and await its correlated response event
 * from `pendingMap`, enforcing the command-specific timeout and binding `chan`
 * so a process exit rejects all in-flight RPCs belonging to that channel.
 */
export async function dispatchRpcCommand(args: {
	pending: PendingRpcMap;
	id: string;
	command: Record<string, unknown>;
	chan: string | null;
}): Promise<PiEvent> {
	const { pending, id, command, chan } = args;
	const timeoutMs = RESPONSE_TIMEOUTS[String(command.type)] ?? 60000;
	const event = await new Promise<PiEvent>((resolve, reject) => {
		const timer = setTimeout(() => {
			if (pending.delete(id)) reject(new Error("timeout waiting for pi response"));
		}, timeoutMs);
		pending.set(id, {
			chan,
			resolve: (e: PiEvent) => {
				clearTimeout(timer);
				resolve(e);
			},
			reject: (err: Error) => {
				clearTimeout(timer);
				reject(err);
			},
		});
		send(command, id, chan).catch((e) => {
			clearTimeout(timer);
			pending.delete(id);
			reject(e);
		});
	});
	if (!event.success) {
		throw new Error(event.error ?? "pi command failed");
	}
	return event;
}

/** Reject every pending RPC tied to `chan` (or all if `chan` is null). */
export function rejectPendingForChannel(
	pending: PendingRpcMap,
	chan: string | null,
	reason = "pi process exited",
): void {
	for (const [reqId, entry] of [...pending.entries()]) {
		if (!chan || entry.chan === chan) {
			pending.delete(reqId);
			entry.reject(new Error(reason));
		}
	}
}

/**
 * Subscribe once for the window lifetime to pi runtime backend events
 * (`pi://event`, `pi://stderr`, `pi://exit`). Returning the cleanup function
 * tears down all three listeners atomically on unmount.
 */
export function subscribePiWindowEvents(handlers: {
	onEvent: (ev: PiEvent, chan: string) => void;
	onStderr: (line: string) => void;
	onExit: (chan: string | null) => void;
}): () => void {
	const unlisteners: Promise<() => void>[] = [
		listen<{ chan?: string; ev?: PiEvent }>("pi://event", (e) => {
			const payload = e.payload;
			if (payload && typeof payload === "object" && payload.chan && payload.ev) {
				handlers.onEvent(payload.ev, payload.chan);
			}
		}),
		listen<{ chan?: string; line?: string }>("pi://stderr", (e) => {
			const line = e.payload?.line;
			if (typeof line === "string") handlers.onStderr(line);
		}),
		listen<{ chan?: string }>("pi://exit", (e) => {
			handlers.onExit(e.payload?.chan ?? null);
		}),
	];
	return () => {
		for (const p of unlisteners) {
			void p.then((fn) => fn());
		}
	};
}
