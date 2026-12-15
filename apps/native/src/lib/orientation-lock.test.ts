import { beforeEach, describe, expect, mock, test } from "bun:test";

const Orientation = {
	UNKNOWN: 0,
	PORTRAIT_UP: 1,
	PORTRAIT_DOWN: 2,
	LANDSCAPE_LEFT: 3,
	LANDSCAPE_RIGHT: 4,
};
const OrientationLock = {
	DEFAULT: 0,
	ALL: 1,
	PORTRAIT: 2,
	PORTRAIT_UP: 3,
	PORTRAIT_DOWN: 4,
	LANDSCAPE: 5,
	LANDSCAPE_LEFT: 6,
	LANDSCAPE_RIGHT: 7,
};
const lockAsync = mock(async (_lock: number) => undefined);
const getOrientationAsync = mock(async () => Orientation.PORTRAIT_UP);
mock.module("expo-screen-orientation", () => ({
	Orientation,
	OrientationLock,
	lockAsync,
	getOrientationAsync,
}));
const { lockCurrentOrientation, restoreGeneralOrientationLock } = await import(
	"./orientation-lock"
);

beforeEach(() => {
	lockAsync.mockClear();
	getOrientationAsync.mockClear();
});

describe("lockCurrentOrientation", () => {
	test("resolves false when lockAsync rejects", async () => {
		lockAsync.mockRejectedValueOnce(new Error("refused"));
		expect(await lockCurrentOrientation()).toBe(false);
	});
	test("resolves false when getOrientationAsync rejects", async () => {
		getOrientationAsync.mockRejectedValueOnce(new Error("refused"));
		expect(await lockCurrentOrientation()).toBe(false);
	});
	test("locks LANDSCAPE_LEFT when held landscape left", async () => {
		getOrientationAsync.mockResolvedValueOnce(Orientation.LANDSCAPE_LEFT);
		expect(await lockCurrentOrientation()).toBe(true);
		expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.LANDSCAPE_LEFT);
	});
	test("locks LANDSCAPE_RIGHT when held landscape right", async () => {
		getOrientationAsync.mockResolvedValueOnce(Orientation.LANDSCAPE_RIGHT);
		expect(await lockCurrentOrientation()).toBe(true);
		expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.LANDSCAPE_RIGHT);
	});
	test("locks PORTRAIT_UP otherwise", async () => {
		getOrientationAsync.mockResolvedValueOnce(Orientation.PORTRAIT_DOWN);
		expect(await lockCurrentOrientation()).toBe(true);
		expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.PORTRAIT_UP);
	});
});

describe("restoreGeneralOrientationLock", () => {
	test("resolves false when getOrientationAsync rejects", async () => {
		getOrientationAsync.mockRejectedValueOnce(new Error("refused"));
		expect(await restoreGeneralOrientationLock()).toBe(false);
	});
	test("resolves false when lockAsync rejects", async () => {
		lockAsync.mockRejectedValueOnce(new Error("refused"));
		expect(await restoreGeneralOrientationLock()).toBe(false);
	});
	test("restores LANDSCAPE when held landscape", async () => {
		getOrientationAsync.mockResolvedValueOnce(Orientation.LANDSCAPE_RIGHT);
		expect(await restoreGeneralOrientationLock()).toBe(true);
		expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.LANDSCAPE);
	});
	test("restores PORTRAIT_UP when held portrait", async () => {
		expect(await restoreGeneralOrientationLock()).toBe(true);
		expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.PORTRAIT_UP);
	});
});
