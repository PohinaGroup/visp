import * as ScreenOrientation from "expo-screen-orientation";
import type {
	CaptureOrientation,
	VispSrtViewRef,
} from "../../modules/visp-srt";

export const isLandscapeOrientation = (
	orientation: ScreenOrientation.Orientation,
) =>
	orientation === ScreenOrientation.Orientation.LANDSCAPE_LEFT ||
	orientation === ScreenOrientation.Orientation.LANDSCAPE_RIGHT;

/**
 * The system can refuse an interface lock (a foldable mid-fold, a scene that
 * is not active). Neither function throws: go-live and stop must not depend on
 * the lock succeeding. `true` means the request was sent, not that the
 * interface rotated: on SDK 58 a system refusal still resolves `true` (finding
 * F3). `false` only covers a rejected call (invalid or unsupported mask, module
 * error).
 */
export async function lockCurrentOrientation(): Promise<boolean> {
	try {
		const orientation = await ScreenOrientation.getOrientationAsync();
		await ScreenOrientation.lockAsync(
			orientation === ScreenOrientation.Orientation.LANDSCAPE_LEFT
				? ScreenOrientation.OrientationLock.LANDSCAPE_LEFT
				: orientation === ScreenOrientation.Orientation.LANDSCAPE_RIGHT
					? ScreenOrientation.OrientationLock.LANDSCAPE_RIGHT
					: ScreenOrientation.OrientationLock.PORTRAIT_UP,
		);
		return true;
	} catch {
		return false;
	}
}

export async function restoreGeneralOrientationLock(): Promise<boolean> {
	try {
		const orientation = await ScreenOrientation.getOrientationAsync();
		await ScreenOrientation.lockAsync(
			isLandscapeOrientation(orientation)
				? ScreenOrientation.OrientationLock.LANDSCAPE
				: ScreenOrientation.OrientationLock.PORTRAIT_UP,
		);
		return true;
	} catch {
		return false;
	}
}

/**
 * The interface lock matching the stream's capture orientation. Capture
 * orientations name the side the port is on (AVCaptureVideoOrientation), and so
 * does the interface: UIInterfaceOrientationLandscapeLeft is the home button
 * (port) on the left, and LANDSCAPE_LEFT locks UIInterfaceOrientationMask
 * .landscapeLeft. Both portraits lock PORTRAIT_UP, as lockCurrentOrientation
 * does. Undefined for anything else, so the caller falls back.
 */
export function captureOrientationLock(
	orientation: unknown,
): ScreenOrientation.OrientationLock | undefined {
	switch (orientation) {
		case "portrait":
		case "portraitUpsideDown":
			return ScreenOrientation.OrientationLock.PORTRAIT_UP;
		case "landscapeLeft":
			return ScreenOrientation.OrientationLock.LANDSCAPE_LEFT;
		case "landscapeRight":
			return ScreenOrientation.OrientationLock.LANDSCAPE_RIGHT;
		default:
			return undefined;
	}
}

/**
 * What the go-live lock did: `locked` is whether a lock was sent, `from` the
 * capture orientation it was locked from. `from` is set only when a hinge
 * device locked from the camera, and is what the stop restores from. Undefined
 * for every other path (no hinge, the fallback, a refused lock).
 */
export type GoLiveLock = {
	from: CaptureOrientation | undefined;
	locked: boolean;
};

/**
 * The go-live lock. On a hinge device the open inner display is turned 90
 * degrees against the phone's body, so its interface orientation is not how the
 * cameras are held: lock to the stream's capture orientation instead, so the
 * outer display after a fold shows the controls upright for the hold the stream
 * was started in. Without a hinge, or when the camera gives nothing usable,
 * this is lockCurrentOrientation(). Never throws, like the other locks.
 */
export async function lockGoLiveOrientation(
	hinged: boolean,
	camera: Pick<VispSrtViewRef, "getCaptureOrientation"> | null | undefined,
): Promise<GoLiveLock> {
	if (hinged) {
		let captured: CaptureOrientation | undefined;
		let lock: ScreenOrientation.OrientationLock | undefined;
		try {
			const value = await camera?.getCaptureOrientation?.();
			lock = captureOrientationLock(value);
			if (lock !== undefined) captured = value as CaptureOrientation;
		} catch {
			lock = undefined;
		}
		if (lock !== undefined) {
			try {
				await ScreenOrientation.lockAsync(lock);
				return { from: captured, locked: true };
			} catch {
				return { from: undefined, locked: false };
			}
		}
	}
	return { from: undefined, locked: await lockCurrentOrientation() };
}

/**
 * The general lock a stop restores, from the capture orientation the go-live
 * lock was taken from: either portrait is PORTRAIT_UP, either landscape is
 * LANDSCAPE. Undefined when nothing was remembered.
 */
export function stopRestoreLock(
	remembered: CaptureOrientation | undefined,
): ScreenOrientation.OrientationLock | undefined {
	switch (remembered) {
		case "portrait":
		case "portraitUpsideDown":
			return ScreenOrientation.OrientationLock.PORTRAIT_UP;
		case "landscapeLeft":
		case "landscapeRight":
			return ScreenOrientation.OrientationLock.LANDSCAPE;
		default:
			return undefined;
	}
}

/**
 * The stop (and failed go-live) lock. On a hinge device the interface
 * orientation read by restoreGeneralOrientationLock() is the inner display's,
 * 90 degrees off the body, so restore from the orientation the go-live lock was
 * taken from instead, with no native read. With nothing remembered this is
 * restoreGeneralOrientationLock(). Never throws.
 */
export async function restoreOrientationLockAfterStop(
	remembered: CaptureOrientation | undefined,
): Promise<boolean> {
	const lock = stopRestoreLock(remembered);
	if (lock === undefined) return restoreGeneralOrientationLock();
	try {
		await ScreenOrientation.lockAsync(lock);
		return true;
	} catch {
		return false;
	}
}
