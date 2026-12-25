import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.fn((...args: unknown[]) => {
	void args;
	return Promise.resolve({ ok: true });
});

vi.mock("@tauri-apps/api/core", () => ({
	invoke: (...args: unknown[]) => invokeMock(...args),
}));

import { send } from "../pi";

describe("send()", () => {
	beforeEach(() => {
		invokeMock.mockClear();
	});

	it("preserves command.id when optional id parameter is omitted", async () => {
		await send({ type: "extension_ui_response", id: "req-123", value: "Trust" }, undefined, "c1");
		expect(invokeMock).toHaveBeenCalledWith("pi_send", {
			command: { type: "extension_ui_response", id: "req-123", value: "Trust" },
			chan: "c1",
		});
	});

	it("applies explicit id parameter when provided", async () => {
		await send({ type: "get_state" }, "rpc-7", "c2");
		expect(invokeMock).toHaveBeenCalledWith("pi_send", {
			command: { type: "get_state", id: "rpc-7" },
			chan: "c2",
		});
	});
});
