import { describe, expect, test } from "bun:test";

import {
	PANES_MIN_WIDTH,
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
			pickStreamLayout({ hinged: false, hingeStatus: null, windowWidth: 2000 }),
		).toBe("overlay");
	});

	test("open and half-open get panes in landscape and portrait", () => {
		for (const windowWidth of [OPEN, OPEN_PORTRAIT]) {
			for (const hingeStatus of ["fullyOpen", "partiallyOpen"] as const) {
				expect(
					pickStreamLayout({ hinged: true, hingeStatus, windowWidth }),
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
			}),
		).toBe("overlay");
	});

	test("folded gets the overlay, even in the wider landscape", () => {
		for (const windowWidth of [FOLDED, FOLDED_LANDSCAPE]) {
			expect(
				pickStreamLayout({ hinged: true, hingeStatus: "closed", windowWidth }),
			).toBe("overlay");
		}
	});

	test("hinge status alone never picks panes", () => {
		expect(
			pickStreamLayout({
				hinged: true,
				hingeStatus: "fullyOpen",
				windowWidth: FOLDED,
			}),
		).toBe("overlay");
	});

	test("an unknown or missing status gets the overlay", () => {
		for (const hingeStatus of ["unknown", null] as const) {
			expect(
				pickStreamLayout({ hinged: true, hingeStatus, windowWidth: OPEN }),
			).toBe("overlay");
		}
	});

	test("the width threshold is inclusive", () => {
		const at = { hinged: true, hingeStatus: "fullyOpen" } as const;
		expect(pickStreamLayout({ ...at, windowWidth: PANES_MIN_WIDTH })).toBe(
			"panes",
		);
		expect(pickStreamLayout({ ...at, windowWidth: PANES_MIN_WIDTH - 1 })).toBe(
			"overlay",
		);
	});
});

describe("pickStreamControls", () => {
	const FRAME = { height: 553, width: 591, x: 0, y: 82 };

	test("the overlay layout gets the overlay controls", () => {
		expect(pickStreamControls("overlay", null)).toBe("overlay");
		expect(pickStreamControls("overlay", FRAME)).toBe("overlay");
	});

	test("panes without a picture frame keep the overlay controls", () => {
		expect(pickStreamControls("panes", null)).toBe("overlay");
	});

	test("panes with a picture frame get the picture controls and the deck", () => {
		expect(pickStreamControls("panes", FRAME)).toBe("panes");
	});
});
