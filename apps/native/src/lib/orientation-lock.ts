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
 * What a hinge device does with an interface lock. The inner display is turned
 * 90 degrees against the phone's body, so no one lock suits both displays: the
 * app holds a lock only while the hinge is closed (the outer display), and
 * unlocks while it is open, so the inner display follows how the phone is held.
 */
export type HingeLockDecision =
	| { action: "unlock" }
	| { action: "lock"; lock: ScreenOrientation.OrientationLock }
	| { action: "nothing" };

/** Open: unlock. Closed: the wanted lock, or nothing when there is none. */
export function hingeLockDecision(
	hingeOpen: boolean,
	wanted: ScreenOrientation.OrientationLock | undefined,
): HingeLockDecision {
	if (hingeOpen) return { action: "unlock" };
	if (wanted === undefined) return { action: "nothing" };
	return { action: "lock", lock: wanted };
}

/** Carries a decision out. Resolves false, never throws, when the call is rejected. */
export async function applyHingeLockDecision(
	decision: HingeLockDecision,
): Promise<boolean> {
	try {
		if (decision.action === "unlock") {
			await ScreenOrientation.unlockAsync();
		} else if (decision.action === "lock") {
			await ScreenOrientation.lockAsync(decision.lock);
		}
		return true;
	} catch {
		return false;
	}
}

/** The hinge changed: unlock when open, lock the wanted lock when closed. */
export function syncHingeLock(
	hingeOpen: boolean,
	wanted: ScreenOrientation.OrientationLock | undefined,
): Promise<boolean> {
	return applyHingeLockDecision(hingeLockDecision(hingeOpen, wanted));
}

/**
 * What the go-live lock did: `locked` is whether a lock was sent, `from` the
 * capture orientation it was taken from, `wanted` the lock the outer display
 * should hold. `from` and `wanted` are set only when a hinge device read the
 * camera's capture orientation; `from` is what the stop restores from.
 */
export type GoLiveLock = {
	from: CaptureOrientation | undefined;
	locked: boolean;
	wanted: ScreenOrientation.OrientationLock | undefined;
};

/**
 * The go-live lock. On a hinge device the open inner display is turned 90
 * degrees against the phone's body, so its interface orientation is not how the
 * cameras are held: lock to the stream's capture orientation instead, so the
 * outer display after a fold shows the controls upright for the hold the stream
 * was started in. While the hinge is open (`hingeOpen`, asked after the camera
 * read, right before the call) nothing is locked: the interface is unlocked
 * and the lock is only remembered as `wanted`. Without a hinge, or when the
 * camera gives nothing usable, this is lockCurrentOrientation(), except that
 * with the hinge open the fallback unlocks rather than reading the inner
 * display. Never throws, like the other locks.
 */
export async function lockGoLiveOrientation(
	hinged: boolean,
	camera: Pick<VispSrtViewRef, "getCaptureOrientation"> | null | undefined,
	hingeOpen: () => boolean = () => false,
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
		const open = hingeOpen();
		if (lock !== undefined) {
			const done = await applyHingeLockDecision(hingeLockDecision(open, lock));
			return {
				from: done ? captured : undefined,
				locked: done && !open,
				wanted: lock,
			};
		}
		if (open) {
			await applyHingeLockDecision({ action: "unlock" });
			return { from: undefined, locked: false, wanted: undefined };
		}
	}
	return {
		from: undefined,
		locked: await lockCurrentOrientation(),
		wanted: undefined,
	};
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
 * The stop (and failed go-live) lock. With the hinge open nothing is locked:
 * unlock, and report the lock for the outer display as `wanted`. Closed, on a
 * hinge device restore from the orientation the go-live lock was taken from (the
 * interface orientation is the inner display's, 90 degrees off the body), with
 * no native read; with nothing remembered this is restoreGeneralOrientationLock().
 * `hingeOpen` is only ever true on a hinge device. Never throws.
 */
export async function restoreOrientationLockAfterStop(
	remembered: CaptureOrientation | undefined,
	hingeOpen = false,
): Promise<{
	locked: boolean;
	wanted: ScreenOrientation.OrientationLock | undefined;
}> {
	const wanted = stopRestoreLock(remembered);
	if (hingeOpen) {
		await applyHingeLockDecision({ action: "unlock" });
		return { locked: false, wanted };
	}
	if (wanted === undefined) {
		return { locked: await restoreGeneralOrientationLock(), wanted };
	}
	return {
		locked: await applyHingeLockDecision({ action: "lock", lock: wanted }),
		wanted,
	};
}

/**
 * The rotate button: lock the other axis, or unlock when the hinge is open (the
 * button is hidden then). Returns the lock for the outer display. Throws when
 * the system rejects, so the caller can say so.
 */
export async function rotateOrientationLock(
	hingeOpen = false,
): Promise<ScreenOrientation.OrientationLock> {
	const orientation = await ScreenOrientation.getOrientationAsync();
	const next = isLandscapeOrientation(orientation)
		? ScreenOrientation.OrientationLock.PORTRAIT_UP
		: ScreenOrientation.OrientationLock.LANDSCAPE;
	if (hingeOpen) await ScreenOrientation.unlockAsync();
	else await ScreenOrientation.lockAsync(next);
	return next;
}
