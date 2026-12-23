import { describe, expect, mock, test } from "bun:test";

mock.module("react-native", () => ({ Platform: { OS: "ios" } }));
mock.module("../../modules/visp-srt", () => ({ default: {} }));
mock.module("./storage", () => ({ storage: {} }));
const { nextOuterScreenEnabled } = await import("./use-outer-screen");

describe("nextOuterScreenEnabled", () => {
	test("the outer screen is on only when available and preferred", () => {
		expect(nextOuterScreenEnabled({ available: true, preferred: true })).toBe(
			true,
		);
		expect(nextOuterScreenEnabled({ available: false, preferred: true })).toBe(
			false,
		);
		expect(nextOuterScreenEnabled({ available: true, preferred: false })).toBe(
			false,
		);
	});
});
