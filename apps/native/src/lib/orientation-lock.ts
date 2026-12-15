import * as ScreenOrientation from "expo-screen-orientation";
import type { VispSrtViewRef } from "../../modules/visp-srt";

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
): Promise<boolean> {
	if (hinged) {
		let lock: ScreenOrientation.OrientationLock | undefined;
		try {
			lock = captureOrientationLock(await camera?.getCaptureOrientation?.());
		} catch {
			lock = undefined;
		}
		if (lock !== undefined) {
			try {
				await ScreenOrientation.lockAsync(lock);
				return true;
			} catch {
				return false;
			}
		}
	}
	return lockCurrentOrientation();
}
