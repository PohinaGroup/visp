import { beforeEach, describe, expect, mock, test } from "bun:test";

let hinge: { angle: number; status: string } | null = null;
mock.module("expo-hinge", () => ({ useHinge: () => hinge }));
mock.module("./platform", () => ({ IS_IOS: true }));
const { useHingeDevice } = await import("./hinge");

describe("useHingeDevice", () => {
	beforeEach(() => {
		hinge = null;
		mock.module("./platform", () => ({ IS_IOS: true }));
	});

	test("is not hinged when there is no hinge", () => {
		expect(useHingeDevice()).toEqual({ hinged: false, status: null });
	});

	test("is hinged with the status on iOS", () => {
		hinge = { angle: 100, status: "partiallyOpen" };
		expect(useHingeDevice()).toEqual({ hinged: true, status: "partiallyOpen" });
	});

	test("is never hinged off iOS", () => {
		mock.module("./platform", () => ({ IS_IOS: false }));
		hinge = { angle: 100, status: "partiallyOpen" };
		expect(useHingeDevice()).toEqual({ hinged: false, status: null });
	});
});
