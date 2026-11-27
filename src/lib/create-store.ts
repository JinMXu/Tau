import { useSyncExternalStore } from "react";

export type StateUpdater<T> = Partial<T> | ((state: T) => Partial<T> | T);

export interface StoreApi<T> {
	getState: () => T;
	setState: (updater: StateUpdater<T>) => void;
	subscribe: (listener: () => void) => () => void;
}

/**
 * Tiny Zustand-compatible external store backed by React 19's
 * `useSyncExternalStore`. Zero third-party dependencies; supports fine-grained
 * selector subscriptions so unrelated state updates never re-render consumers.
 */
export function createStore<T extends object>(initial: T): StoreApi<T> {
	let state = initial;
	const listeners = new Set<() => void>();

	const getState = () => state;

	const setState = (updater: StateUpdater<T>) => {
		const patch = typeof updater === "function" ? updater(state) : updater;
		if (Object.is(patch, state)) return;
		const next = { ...state, ...patch };
		let changed = false;
		for (const key of Object.keys(next) as (keyof T)[]) {
			if (!Object.is(next[key], state[key])) {
				changed = true;
				break;
			}
		}
		if (!changed) return;
		state = next;
		for (const listener of listeners) listener();
	};

	const subscribe = (listener: () => void) => {
		listeners.add(listener);
		return () => {
			listeners.delete(listener);
		};
	};

	return { getState, setState, subscribe };
}

export function useStore<T extends object, S>(
	store: StoreApi<T>,
	selector: (state: T) => S,
): S {
	return useSyncExternalStore(
		store.subscribe,
		() => selector(store.getState()),
		() => selector(store.getState()),
	);
}
