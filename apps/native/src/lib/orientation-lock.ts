import * as ScreenOrientation from "expo-screen-orientation";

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
