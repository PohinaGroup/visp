import { useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import VispSrtModule from "../../modules/visp-srt";
import { booleanPreference } from "./preference";

export const outerScreenPreference = booleanPreference(
	"visp.duo.outer-screen",
	false,
);

export function nextOuterScreenEnabled({
	available,
	preferred,
}: {
	available: boolean;
	preferred: boolean;
}): boolean {
	return available && preferred;
}

/**
 * The iPhone Duo's outer-screen monitor. `available` is only ever true on an
 * open Duo, so elsewhere nothing shows and nothing turns on.
 */
export function useOuterScreen() {
	const [available, setAvailable] = useState(false);
	// Off until the stored preference has loaded.
	const [preferred, setPreferred] = useState(false);
	const chosen = useRef(false);

	useEffect(() => {
		if (Platform.OS !== "ios") return;
		const subscription = VispSrtModule.addListener(
			"onOuterScreenAvailability",
			(event) => setAvailable(event.available),
		);
		// Read only after subscribing: native sends no initial event to a late
		// listener, and a change between a read and a subscribe would be lost.
		setAvailable(VispSrtModule.isOuterScreenAvailable());
		return () => subscription.remove();
	}, []);

	useEffect(() => {
		let disposed = false;
		void outerScreenPreference.load().then((stored) => {
			// A switch press that beat the load wins.
			if (!disposed && !chosen.current) setPreferred(stored);
		});
		return () => {
			disposed = true;
		};
	}, []);

	useEffect(() => {
		VispSrtModule.setOuterScreenEnabled(
			nextOuterScreenEnabled({ available, preferred }),
		);
	}, [available, preferred]);

	return {
		available,
		enabled: nextOuterScreenEnabled({ available, preferred }),
		setEnabled(enabled: boolean) {
			chosen.current = true;
			setPreferred(enabled);
			void outerScreenPreference.save(enabled);
		},
	};
}
