import { describe, expect, it, vi } from "vitest";
import { createStore } from "../lib/create-store";

describe("createStore", () => {
	it("returns initial state and updates shallowly via setState", () => {
		const store = createStore({ count: 0, label: "init" });
		expect(store.getState()).toEqual({ count: 0, label: "init" });

		store.setState({ count: 1 });
		expect(store.getState()).toEqual({ count: 1, label: "init" });

		store.setState((prev) => ({ count: prev.count + 2 }));
		expect(store.getState()).toEqual({ count: 3, label: "init" });
	});

	it("skips listener notification when all updated fields are Object.is equal", () => {
		const store = createStore({ count: 1, flag: false });
		const listener = vi.fn();
		const unsubscribe = store.subscribe(listener);

		store.setState({ count: 1 });
		expect(listener).not.toHaveBeenCalled();

		store.setState({ count: 2 });
		expect(listener).toHaveBeenCalledTimes(1);

		unsubscribe();
		store.setState({ count: 3 });
		expect(listener).toHaveBeenCalledTimes(1);
	});
});
