import { describe, expect, mock, test } from "bun:test";
import {
	type HingeDevice,
	hingeDeviceFrom,
	isHingeOpen,
	NO_HINGE_DEVICE,
	nextHingeDevice,
	showOrientationButton,
	watchHinge,
} from "./hinge-state";

describe("hingeDeviceFrom", () => {
	test("no hinge is not hinged", () => {
		expect(hingeDeviceFrom(null)).toEqual({ hinged: false, status: null });
		expect(hingeDeviceFrom(null)).toBe(NO_HINGE_DEVICE);
	});

	test("a hinge is hinged with its status and no angle", () => {
		expect(hingeDeviceFrom({ angle: 100, status: "partiallyOpen" })).toEqual({
			hinged: true,
			status: "partiallyOpen",
		});
	});
});

describe("nextHingeDevice", () => {
	test("a new angle with the same status keeps the same object", () => {
		const prev = hingeDeviceFrom({ angle: 100, status: "partiallyOpen" });
		expect(nextHingeDevice(prev, { angle: 101, status: "partiallyOpen" })).toBe(
			prev,
		);
	});

	test("a new status gives a new object", () => {
		const prev = hingeDeviceFrom({ angle: 100, status: "partiallyOpen" });
		const next = nextHingeDevice(prev, { angle: 180, status: "fullyOpen" });
		expect(next).not.toBe(prev);
		expect(next).toEqual({ hinged: true, status: "fullyOpen" });
	});

	test("losing the hinge gives the constant, and null twice keeps it", () => {
		const prev = hingeDeviceFrom({ angle: 100, status: "partiallyOpen" });
		const lost = nextHingeDevice(prev, null);
		expect(lost).toBe(NO_HINGE_DEVICE);
		expect(nextHingeDevice(lost, null)).toBe(lost);
	});
});

function fakeApi(initial: Parameters<typeof hingeDeviceFrom>[0]) {
	let listener: ((event: { hinge: typeof initial }) => void) | undefined;
	const remove = mock(() => {});
	return {
		addListener: mock((l: (event: { hinge: typeof initial }) => void) => {
			listener = l;
			return { remove };
		}),
		emit: (hinge: typeof initial) => listener?.({ hinge }),
		getHinge: mock(() => initial),
		remove,
	};
}

describe("watchHinge", () => {
	test("off iOS it never reads or subscribes", () => {
		const api = fakeApi({ angle: 100, status: "partiallyOpen" });
		const update = mock((_: (prev: HingeDevice) => HingeDevice) => {});
		const stop = watchHinge(false, api, update);
		stop();
		expect(api.getHinge).not.toHaveBeenCalled();
		expect(api.addListener).not.toHaveBeenCalled();
		expect(update).not.toHaveBeenCalled();
	});

	test("on iOS without a hinge it settles on not hinged", () => {
		const api = fakeApi(null);
		let state: HingeDevice = NO_HINGE_DEVICE;
		watchHinge(true, api, (fn) => {
			state = fn(state);
		});
		expect(state).toEqual({ hinged: false, status: null });
	});

	test("on iOS with a hinge it reads once, then follows status only", () => {
		const api = fakeApi({ angle: 100, status: "partiallyOpen" });
		let state: HingeDevice = NO_HINGE_DEVICE;
		let writes = 0;
		watchHinge(true, api, (fn) => {
			const next = fn(state);
			if (next !== state) writes += 1;
			state = next;
		});
		expect(state).toEqual({ hinged: true, status: "partiallyOpen" });
		expect(api.getHinge).toHaveBeenCalledTimes(1);
		const afterRead = state;
		api.emit({ angle: 110, status: "partiallyOpen" });
		expect(state).toBe(afterRead);
		api.emit({ angle: 180, status: "fullyOpen" });
		expect(state).toEqual({ hinged: true, status: "fullyOpen" });
		expect(writes).toBe(2);
	});

	test("the returned function removes the listener", () => {
		const api = fakeApi(null);
		const stop = watchHinge(true, api, () => {});
		expect(api.remove).not.toHaveBeenCalled();
		stop();
		expect(api.remove).toHaveBeenCalledTimes(1);
	});
});

describe("showOrientationButton", () => {
	test("without a hinge it shows for every status", () => {
		for (const status of [
			null,
			"closed",
			"fullyOpen",
			"partiallyOpen",
			"unknown",
		] as const) {
			expect(showOrientationButton(false, status)).toBe(true);
		}
	});

	test("on a hinge device it hides only on the inner display", () => {
		expect(showOrientationButton(true, "closed")).toBe(true);
		expect(showOrientationButton(true, "fullyOpen")).toBe(false);
		expect(showOrientationButton(true, "partiallyOpen")).toBe(false);
		expect(showOrientationButton(true, "unknown")).toBe(true);
		expect(showOrientationButton(true, null)).toBe(true);
	});
});

describe("isHingeOpen", () => {
	test("fullyOpen and partiallyOpen are open, everything else is not", () => {
		expect(isHingeOpen("fullyOpen")).toBe(true);
		expect(isHingeOpen("partiallyOpen")).toBe(true);
		expect(isHingeOpen("closed")).toBe(false);
		expect(isHingeOpen("unknown")).toBe(false);
		expect(isHingeOpen(null)).toBe(false);
	});
});
