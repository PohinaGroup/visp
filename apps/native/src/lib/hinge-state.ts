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

/** The hinge is open: the inner display is the one in use. */
export function isHingeOpen(status: HingeStatus | null): boolean {
	return status === "fullyOpen" || status === "partiallyOpen";
}

/**
 * Hide the rotate button on a hinge device with the hinge open. The app holds
 * an interface lock only while the hinge is closed (the outer display honours
 * it; a lock held on the inner display lies the panes on their side), so with
 * the hinge open there is no lock for the button to change.
 */
export function showOrientationButton(
	hinged: boolean,
	status: HingeStatus | null,
): boolean {
	if (!hinged) return true;
	return !isHingeOpen(status);
}
