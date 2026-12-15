import type { ChatMessage } from "@VISP/api/chat/contract";
import { describe, expect, test } from "bun:test";

import { DOCKED_CHAT_LIMIT, dockedChatMessages } from "./chat-model";

function message(id: number, receivedAt = 0) {
	return {
		id: String(id),
		provider: "twitch",
		receivedAt,
	} as unknown as ChatMessage & { receivedAt: number };
}

describe("dockedChatMessages", () => {
	test("keeps the order, newest last, at full opacity", () => {
		const docked = dockedChatMessages([message(1), message(2), message(3)]);
		expect(docked.map(({ id }) => id)).toEqual(["1", "2", "3"]);
		expect(docked.every(({ opacity }) => opacity === 1)).toBe(true);
	});

	test("does not age messages out", () => {
		expect(dockedChatMessages([message(1, 0)])).toHaveLength(1);
	});

	test("caps the list at the most recent fifty", () => {
		const many = Array.from({ length: 60 }, (_, index) => message(index));
		const docked = dockedChatMessages(many);
		expect(DOCKED_CHAT_LIMIT).toBe(50);
		expect(docked).toHaveLength(50);
		expect(docked[0]?.id).toBe("10");
		expect(docked.at(-1)?.id).toBe("59");
	});
});
