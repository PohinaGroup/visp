import { describe, expect, test } from "bun:test";

import { pictureFrame } from "./picture-frame";

// The inner display, status rail off: safe insets top 82, left 0.
const INSETS = { left: 0, top: 82 };

describe("pictureFrame", () => {
	test("no pane size yet gives no frame", () => {
		expect(pictureFrame(null, INSETS)).toBeNull();
	});

	test("a zero width or height gives no frame", () => {
		expect(pictureFrame({ height: 0, width: 591 }, INSETS)).toBeNull();
		expect(pictureFrame({ height: 553, width: 0 }, INSETS)).toBeNull();
	});

	test("a pane size gives the frame at the safe-area origin", () => {
		expect(pictureFrame({ height: 553, width: 591 }, INSETS)).toEqual({
			height: 553,
			width: 591,
			x: 0,
			y: 82,
		});
	});

	test("a left inset moves the origin right", () => {
		expect(
			pictureFrame({ height: 400, width: 500 }, { left: 44, top: 0 }),
		).toEqual({ height: 400, width: 500, x: 44, y: 0 });
	});

	test("a non-finite size gives no frame", () => {
		expect(pictureFrame({ height: Number.NaN, width: 591 }, INSETS)).toBeNull();
	});
});
