import { describe, expect, test } from "bun:test";

import {
	PANES_MIN_WIDTH,
	pickPocketView,
	pickStreamControls,
	pickStreamLayout,
} from "./stream-layout";

const FOLDED = 466;
const FOLDED_LANDSCAPE = 678;
const OPEN = 951;
const OPEN_PORTRAIT = 669;
const SPLIT_VIEW = 469;

describe("pickStreamLayout", () => {
	test("a device without a hinge always gets the overlay", () => {
		expect(
			pickStreamLayout({
				hinged: false,
				hingeStatus: null,
				windowWidth: 2000,
				inSession: false,
			}),
		).toBe("overlay");
	});

	test("a device without a hinge gets the overlay in a wide window with an open status, in or out of a session", () => {
		for (const inSession of [false, true]) {
			expect(
				pickStreamLayout({
					hinged: false,
					hingeStatus: "fullyOpen",
					windowWidth: OPEN,
					inSession,
				}),
			).toBe("overlay");
		}
	});

	test("open and half-open get panes in landscape and portrait", () => {
		for (const windowWidth of [OPEN, OPEN_PORTRAIT]) {
			for (const hingeStatus of ["fullyOpen", "partiallyOpen"] as const) {
				expect(
					pickStreamLayout({
						hinged: true,
						hingeStatus,
						windowWidth,
						inSession: false,
					}),
				).toBe("panes");
			}
		}
	});

	test("the 469 pt Split View window gets the overlay when fully open", () => {
		expect(
			pickStreamLayout({
				hinged: true,
				hingeStatus: "fullyOpen",
				windowWidth: SPLIT_VIEW,
				inSession: false,
			}),
		).toBe("overlay");
	});

	test("folded gets the overlay, even in the wider landscape", () => {
		for (const windowWidth of [FOLDED, FOLDED_LANDSCAPE]) {
			expect(
				pickStreamLayout({
					hinged: true,
					hingeStatus: "closed",
					windowWidth,
					inSession: false,
				}),
			).toBe("overlay");
		}
	});

	test("hinge status alone never picks panes", () => {
		expect(
			pickStreamLayout({
				hinged: true,
				hingeStatus: "fullyOpen",
				windowWidth: FOLDED,
				inSession: false,
			}),
		).toBe("overlay");
	});

	test("an unknown or missing status gets the overlay", () => {
		for (const hingeStatus of ["unknown", null] as const) {
			expect(
				pickStreamLayout({
					hinged: true,
					hingeStatus,
					windowWidth: OPEN,
					inSession: false,
				}),
			).toBe("overlay");
		}
	});

	test("the width threshold is inclusive", () => {
		const at = {
			hinged: true,
			hingeStatus: "fullyOpen",
			inSession: false,
		} as const;
		expect(pickStreamLayout({ ...at, windowWidth: PANES_MIN_WIDTH })).toBe(
			"panes",
		);
		expect(pickStreamLayout({ ...at, windowWidth: PANES_MIN_WIDTH - 1 })).toBe(
			"overlay",
		);
	});

	test("folded and live gets pocket, folded and idle gets the overlay", () => {
		expect(
			pickStreamLayout({
				hinged: true,
				hingeStatus: "closed",
				windowWidth: FOLDED,
				inSession: true,
			}),
		).toBe("pocket");
		expect(
			pickStreamLayout({
				hinged: true,
				hingeStatus: "closed",
				windowWidth: FOLDED_LANDSCAPE,
				inSession: true,
			}),
		).toBe("pocket");
		expect(
			pickStreamLayout({
				hinged: true,
				hingeStatus: "closed",
				windowWidth: FOLDED,
				inSession: false,
			}),
		).toBe("overlay");
	});

	test("a device without a hinge never gets pocket", () => {
		expect(
			pickStreamLayout({
				hinged: false,
				hingeStatus: null,
				windowWidth: FOLDED,
				inSession: true,
			}),
		).toBe("overlay");
		expect(
			pickStreamLayout({
				hinged: false,
				hingeStatus: "closed",
				windowWidth: FOLDED,
				inSession: true,
			}),
		).toBe("overlay");
	});

	test("an open hinge device that is live still gets panes", () => {
		expect(
			pickStreamLayout({
				hinged: true,
				hingeStatus: "fullyOpen",
				windowWidth: OPEN,
				inSession: true,
			}),
		).toBe("panes");
	});
});

describe("pickPocketView", () => {
	test("any layout but pocket shows none", () => {
		for (const expanded of [false, true]) {
			expect(pickPocketView("overlay", expanded)).toBe("none");
			expect(pickPocketView("panes", expanded)).toBe("none");
		}
	});

	test("pocket shows the reduced set until expanded", () => {
		expect(pickPocketView("pocket", false)).toBe("pocket");
	});

	test("expanded pocket shows today's overlay with a collapse button", () => {
		expect(pickPocketView("pocket", true)).toBe("expanded");
	});
});

describe("pickStreamControls", () => {
	const FRAME = { height: 553, width: 591, x: 0, y: 82 };

	test("the overlay layout gets the overlay controls", () => {
		expect(pickStreamControls("overlay", null)).toBe("overlay");
		expect(pickStreamControls("pocket", FRAME)).toBe("overlay");
		expect(pickStreamControls("overlay", FRAME)).toBe("overlay");
	});

	test("panes without a picture frame keep the overlay controls", () => {
		expect(pickStreamControls("panes", null)).toBe("overlay");
	});

	test("panes with a picture frame get the picture controls and the deck", () => {
		expect(pickStreamControls("panes", FRAME)).toBe("panes");
	});
});
