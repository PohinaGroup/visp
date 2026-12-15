import type { Hinge, HingeStatus } from "expo-hinge";

export type HingeDevice = { hinged: boolean; status: HingeStatus | null };

/** The one value for "no hinge", so consumers can rely on its identity. */
export const NO_HINGE_DEVICE: HingeDevice = { hinged: false, status: null };

/** The angle is dropped on purpose: it decides nothing about layout. */
export function hingeDeviceFrom(hinge: Hinge | null): HingeDevice {
	return hinge ? { hinged: true, status: hinge.status } : NO_HINGE_DEVICE;
}

/** Returns `prev` itself when nothing a consumer can see has changed. */
export function nextHingeDevice(
	prev: HingeDevice,
	hinge: Hinge | null,
): HingeDevice {
	const next = hingeDeviceFrom(hinge);
	return next.hinged === prev.hinged && next.status === prev.status
		? prev
		: next;
}

type HingeApi = {
	addListener: (listener: (event: { hinge: Hinge | null }) => void) => {
		remove: () => void;
	};
	getHinge: () => Hinge | null;
};

/**
 * Reads the hinge once, then follows changes, handing `update` a state updater
 * each time. Off iOS it touches nothing. Returns the unsubscribe function.
 */
export function watchHinge(
	isIos: boolean,
	api: HingeApi,
	update: (apply: (prev: HingeDevice) => HingeDevice) => void,
): () => void {
	if (!isIos) return () => {};
	update((prev) => nextHingeDevice(prev, api.getHinge()));
	const subscription = api.addListener((event) =>
		update((prev) => nextHingeDevice(prev, event.hinge)),
	);
	return () => subscription.remove();
}

/**
 * The Duo's inner display refuses an interface lock without rotating (on SDK 58
 * `lockAsync` still resolves), so the rotate button does nothing there. Hide it
 * only on a hinge device with the hinge open; closed means the outer display,
 * where the lock is honoured.
 */
export function showOrientationButton(
	hinged: boolean,
	status: HingeStatus | null,
): boolean {
	if (!hinged) return true;
	return status !== "fullyOpen" && status !== "partiallyOpen";
}
