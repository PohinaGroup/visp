import { type HingeStatus, useHinge } from "expo-hinge";

import { IS_IOS } from "./platform";

export type { HingeStatus };

/**
 * Whether this device has a hinge (iPhone Duo), and its coarse status. The
 * angle is deliberately not exposed: it decides nothing about layout.
 *
 * `useHinge` is called unconditionally to keep the rules of hooks. expo-hinge
 * loads its native module optionally, so on web it returns null and does not
 * throw. Android foldables can report a hinge too, but Duo behaviour is
 * iOS-only, so the result is gated on IS_IOS.
 */
export function useHingeDevice(): {
	hinged: boolean;
	status: HingeStatus | null;
} {
	const hinge = useHinge();
	if (!IS_IOS || !hinge) return { hinged: false, status: null };
	return { hinged: true, status: hinge.status };
}
