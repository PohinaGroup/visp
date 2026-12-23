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
const unlockAsync = mock(async () => undefined);
const getOrientationAsync = mock(async () => Orientation.PORTRAIT_UP);
mock.module("expo-screen-orientation", () => ({
	Orientation,
	OrientationLock,
	lockAsync,
	unlockAsync,
	getOrientationAsync,
}));
const {
	applyHingeLockDecision,
	captureOrientationLock,
	hingeLockDecision,
	rotateOrientationLock,
	syncHingeLock,
	lockGoLiveOrientation,
	lockCurrentOrientation,
	restoreGeneralOrientationLock,
	restoreOrientationLockAfterStop,
	stopRestoreLock,
} = await import("./orientation-lock");

beforeEach(() => {
	lockAsync.mockClear();
	unlockAsync.mockClear();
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

describe("captureOrientationLock", () => {
	// AVCaptureVideoOrientation names the port's side; UIInterfaceOrientation
	// landscapeLeft is the home button (port) on the left too, and expo maps
	// LANDSCAPE_LEFT to UIInterfaceOrientationMask.landscapeLeft.
	test("maps each landscape capture orientation to the lock with the port on the same side", () => {
		expect(captureOrientationLock("landscapeLeft")).toBe(
			OrientationLock.LANDSCAPE_LEFT,
		);
		expect(captureOrientationLock("landscapeRight")).toBe(
			OrientationLock.LANDSCAPE_RIGHT,
		);
	});
	test("maps both portraits to PORTRAIT_UP, as lockCurrentOrientation does", () => {
		expect(captureOrientationLock("portrait")).toBe(
			OrientationLock.PORTRAIT_UP,
		);
		expect(captureOrientationLock("portraitUpsideDown")).toBe(
			OrientationLock.PORTRAIT_UP,
		);
	});
	test("gives nothing for an unknown or missing value", () => {
		expect(captureOrientationLock("sideways")).toBeUndefined();
		expect(captureOrientationLock(null)).toBeUndefined();
		expect(captureOrientationLock(undefined)).toBeUndefined();
	});
});

describe("lockGoLiveOrientation", () => {
	const cameraReporting = (value: unknown) => ({
		getCaptureOrientation: mock(async () => value as never),
	});

	test("without a hinge locks the current interface and never asks the camera", async () => {
		const camera = cameraReporting("portrait");
		getOrientationAsync.mockResolvedValueOnce(Orientation.LANDSCAPE_LEFT);
		expect((await lockGoLiveOrientation(false, camera)).locked).toBe(true);
		expect(camera.getCaptureOrientation).not.toHaveBeenCalled();
		expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.LANDSCAPE_LEFT);
	});
	test("on a hinge device locks to the capture orientation, not the interface", async () => {
		getOrientationAsync.mockResolvedValue(Orientation.LANDSCAPE_LEFT);
		expect(
			(await lockGoLiveOrientation(true, cameraReporting("portrait"))).locked,
		).toBe(true);
		expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.PORTRAIT_UP);
		expect(getOrientationAsync).not.toHaveBeenCalled();
		getOrientationAsync.mockResolvedValue(Orientation.PORTRAIT_UP);
	});
	test("on a hinge device locks a landscape capture orientation to the same side", async () => {
		expect(
			(await lockGoLiveOrientation(true, cameraReporting("landscapeRight")))
				.locked,
		).toBe(true);
		expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.LANDSCAPE_RIGHT);
	});
	test("falls back to the current interface when the camera call fails", async () => {
		const camera = {
			getCaptureOrientation: mock(async () => {
				throw new Error("no view");
			}),
		};
		getOrientationAsync.mockResolvedValueOnce(Orientation.LANDSCAPE_RIGHT);
		expect((await lockGoLiveOrientation(true, camera)).locked).toBe(true);
		expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.LANDSCAPE_RIGHT);
	});
	test("falls back when the camera reports nothing usable or is missing", async () => {
		getOrientationAsync.mockResolvedValueOnce(Orientation.LANDSCAPE_LEFT);
		expect(
			(await lockGoLiveOrientation(true, cameraReporting(null))).locked,
		).toBe(true);
		expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.LANDSCAPE_LEFT);
		getOrientationAsync.mockResolvedValueOnce(Orientation.LANDSCAPE_LEFT);
		expect((await lockGoLiveOrientation(true, {})).locked).toBe(true);
		expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.LANDSCAPE_LEFT);
		getOrientationAsync.mockResolvedValueOnce(Orientation.LANDSCAPE_RIGHT);
		expect((await lockGoLiveOrientation(true, null)).locked).toBe(true);
		expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.LANDSCAPE_RIGHT);
	});
	test("resolves false, never throws, when the system rejects the lock", async () => {
		lockAsync.mockRejectedValueOnce(new Error("refused"));
		expect(
			(await lockGoLiveOrientation(true, cameraReporting("portrait"))).locked,
		).toBe(false);
	});
});

describe("lockGoLiveOrientation remembers what it locked from", () => {
	const cameraReporting = (value: unknown) => ({
		getCaptureOrientation: mock(async () => value as never),
	});
	test("a hinge device that locked from the camera returns the capture orientation", async () => {
		expect(
			await lockGoLiveOrientation(true, cameraReporting("landscapeLeft")),
		).toMatchObject({ locked: true, from: "landscapeLeft" });
	});
	test("returns nothing to remember without a hinge, on a fallback or on a refused lock", async () => {
		expect(
			(await lockGoLiveOrientation(false, cameraReporting("portrait"))).from,
		).toBeUndefined();
		expect(
			(await lockGoLiveOrientation(true, cameraReporting(null))).from,
		).toBeUndefined();
		lockAsync.mockRejectedValueOnce(new Error("refused"));
		expect(
			await lockGoLiveOrientation(true, cameraReporting("portrait")),
		).toEqual({
			locked: false,
			from: undefined,
			wanted: OrientationLock.PORTRAIT_UP,
		});
	});
});

describe("stopRestoreLock", () => {
	test("maps both portraits to PORTRAIT_UP and both landscapes to LANDSCAPE", () => {
		expect(stopRestoreLock("portrait")).toBe(OrientationLock.PORTRAIT_UP);
		expect(stopRestoreLock("portraitUpsideDown")).toBe(
			OrientationLock.PORTRAIT_UP,
		);
		expect(stopRestoreLock("landscapeLeft")).toBe(OrientationLock.LANDSCAPE);
		expect(stopRestoreLock("landscapeRight")).toBe(OrientationLock.LANDSCAPE);
	});
	test("gives nothing when nothing was remembered", () => {
		expect(stopRestoreLock(undefined)).toBeUndefined();
	});
});

describe("restoreOrientationLockAfterStop", () => {
	test("restores from the remembered go-live orientation without reading the interface", async () => {
		getOrientationAsync.mockResolvedValue(Orientation.LANDSCAPE_LEFT);
		expect((await restoreOrientationLockAfterStop("portrait")).locked).toBe(
			true,
		);
		expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.PORTRAIT_UP);
		expect(getOrientationAsync).not.toHaveBeenCalled();
		expect(
			(await restoreOrientationLockAfterStop("landscapeRight")).locked,
		).toBe(true);
		expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.LANDSCAPE);
		getOrientationAsync.mockResolvedValue(Orientation.PORTRAIT_UP);
	});
	test("with nothing remembered it is restoreGeneralOrientationLock", async () => {
		getOrientationAsync.mockResolvedValueOnce(Orientation.LANDSCAPE_RIGHT);
		expect((await restoreOrientationLockAfterStop(undefined)).locked).toBe(
			true,
		);
		expect(getOrientationAsync).toHaveBeenCalledTimes(1);
		expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.LANDSCAPE);
	});
	test("resolves false, never throws, when the system rejects the lock", async () => {
		lockAsync.mockRejectedValueOnce(new Error("refused"));
		expect((await restoreOrientationLockAfterStop("portrait")).locked).toBe(
			false,
		);
	});
});

describe("hingeLockDecision", () => {
	test("open unlocks, whatever is wanted", () => {
		expect(hingeLockDecision(true, OrientationLock.PORTRAIT_UP)).toEqual({
			action: "unlock",
		});
		expect(hingeLockDecision(true, undefined)).toEqual({ action: "unlock" });
	});
	test("closed locks the wanted lock, or does nothing without one", () => {
		expect(hingeLockDecision(false, OrientationLock.LANDSCAPE)).toEqual({
			action: "lock",
			lock: OrientationLock.LANDSCAPE,
		});
		expect(hingeLockDecision(false, undefined)).toEqual({ action: "nothing" });
	});
});

describe("applyHingeLockDecision and syncHingeLock", () => {
	test("each decision makes its call, nothing makes none", async () => {
		expect(await applyHingeLockDecision({ action: "unlock" })).toBe(true);
		expect(unlockAsync).toHaveBeenCalledTimes(1);
		expect(
			await applyHingeLockDecision({
				action: "lock",
				lock: OrientationLock.PORTRAIT_UP,
			}),
		).toBe(true);
		expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.PORTRAIT_UP);
		expect(await applyHingeLockDecision({ action: "nothing" })).toBe(true);
		expect(unlockAsync).toHaveBeenCalledTimes(1);
		expect(lockAsync).toHaveBeenCalledTimes(1);
	});
	test("a rejected call resolves false and never throws", async () => {
		unlockAsync.mockRejectedValueOnce(new Error("refused"));
		expect(await syncHingeLock(true, undefined)).toBe(false);
		lockAsync.mockRejectedValueOnce(new Error("refused"));
		expect(await syncHingeLock(false, OrientationLock.PORTRAIT_UP)).toBe(false);
	});
	test("syncHingeLock follows the hinge", async () => {
		await syncHingeLock(true, OrientationLock.PORTRAIT_UP);
		expect(unlockAsync).toHaveBeenCalledTimes(1);
		await syncHingeLock(false, OrientationLock.PORTRAIT_UP);
		expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.PORTRAIT_UP);
	});
});

describe("hinge open: no lock is held", () => {
	const camera = (value: unknown) => ({
		getCaptureOrientation: mock(async () => value as never),
	});
	test("go-live open unlocks, remembers what it wanted, and reads no interface", async () => {
		const result = await lockGoLiveOrientation(
			true,
			camera("portrait"),
			() => true,
		);
		expect(unlockAsync).toHaveBeenCalledTimes(1);
		expect(lockAsync).not.toHaveBeenCalled();
		expect(getOrientationAsync).not.toHaveBeenCalled();
		expect(result).toEqual({
			from: "portrait",
			locked: false,
			wanted: OrientationLock.PORTRAIT_UP,
		});
	});
	test("go-live closed locks and reports the wanted lock", async () => {
		const result = await lockGoLiveOrientation(
			true,
			camera("landscapeLeft"),
			() => false,
		);
		expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.LANDSCAPE_LEFT);
		expect(result.wanted).toBe(OrientationLock.LANDSCAPE_LEFT);
		expect(unlockAsync).not.toHaveBeenCalled();
	});
	test("go-live open with an unusable camera unlocks and does not read the interface", async () => {
		const result = await lockGoLiveOrientation(true, camera(null), () => true);
		expect(unlockAsync).toHaveBeenCalledTimes(1);
		expect(lockAsync).not.toHaveBeenCalled();
		expect(getOrientationAsync).not.toHaveBeenCalled();
		expect(result.from).toBeUndefined();
		expect(result.wanted).toBeUndefined();
	});
	test("go-live asks whether the hinge is open only after the camera read", async () => {
		let open = false;
		const slow = {
			getCaptureOrientation: mock(async () => {
				open = true;
				return "portrait" as never;
			}),
		};
		await lockGoLiveOrientation(true, slow, () => open);
		expect(unlockAsync).toHaveBeenCalledTimes(1);
		expect(lockAsync).not.toHaveBeenCalled();
	});
	test("a device without a hinge never unlocks, whatever the open flag says", async () => {
		await lockGoLiveOrientation(false, camera("portrait"), () => true);
		expect(unlockAsync).not.toHaveBeenCalled();
		expect(lockAsync).toHaveBeenCalledTimes(1);
	});
	test("stop open unlocks, with or without a remembered orientation", async () => {
		expect(await restoreOrientationLockAfterStop("portrait", true)).toEqual({
			locked: false,
			wanted: OrientationLock.PORTRAIT_UP,
		});
		expect(await restoreOrientationLockAfterStop(undefined, true)).toEqual({
			locked: false,
			wanted: undefined,
		});
		expect(unlockAsync).toHaveBeenCalledTimes(2);
		expect(lockAsync).not.toHaveBeenCalled();
		expect(getOrientationAsync).not.toHaveBeenCalled();
	});
	test("stop closed with a remembered orientation locks it and reports it as wanted", async () => {
		expect(
			await restoreOrientationLockAfterStop("landscapeLeft", false),
		).toEqual({
			locked: true,
			wanted: OrientationLock.LANDSCAPE,
		});
	});
	test("rotate locks the other axis and returns it, or unlocks when open", async () => {
		getOrientationAsync.mockResolvedValueOnce(Orientation.PORTRAIT_UP);
		expect(await rotateOrientationLock(false)).toBe(OrientationLock.LANDSCAPE);
		expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.LANDSCAPE);
		getOrientationAsync.mockResolvedValueOnce(Orientation.LANDSCAPE_LEFT);
		expect(await rotateOrientationLock(false)).toBe(
			OrientationLock.PORTRAIT_UP,
		);
		getOrientationAsync.mockResolvedValueOnce(Orientation.PORTRAIT_UP);
		await rotateOrientationLock(true);
		expect(unlockAsync).toHaveBeenCalledTimes(1);
	});
	test("rotate rejects when the system rejects, so the caller can toast", async () => {
		lockAsync.mockRejectedValueOnce(new Error("refused"));
		await expect(rotateOrientationLock(false)).rejects.toThrow("refused");
	});
});
