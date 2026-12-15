import { addHingeListener, getHinge, type HingeStatus } from "expo-hinge";
import { useEffect, useState } from "react";

import {
	type HingeDevice,
	hingeDeviceFrom,
	NO_HINGE_DEVICE,
	watchHinge,
} from "./hinge-state";
import { IS_IOS } from "./platform";

export type { HingeStatus };

/**
 * Whether this device has a hinge (iPhone Duo), and its coarse status. The
 * angle is deliberately not exposed: it decides nothing about layout.
 *
 * Built on the package's non-hook API so that an angle change with the same
 * status does not re-render, and so that off iOS nothing from expo-hinge is
 * called: no listener, and on Android no hinge-angle sensor. Duo behaviour is
 * iOS-only.
 */
export function useHingeDevice(): HingeDevice {
	const [device, setDevice] = useState<HingeDevice>(() =>
		IS_IOS ? hingeDeviceFrom(getHinge()) : NO_HINGE_DEVICE,
	);
	useEffect(
		() =>
			watchHinge(
				IS_IOS,
				{ addListener: addHingeListener, getHinge },
				setDevice,
			),
		[],
	);
	return device;
}
