import { describe, expect, test } from "bun:test";
import {
	effectiveOutputShape,
	nextOutputShape,
	outputShapeAccessibilityLabel,
	outputShapeLabel,
} from "./output-shape";

describe("nextOutputShape", () => {
	test("cycles auto, portrait, landscape and back to auto", () => {
		expect(nextOutputShape("auto")).toBe("portrait");
		expect(nextOutputShape("portrait")).toBe("landscape");
		expect(nextOutputShape("landscape")).toBe("auto");
	});
});

describe("outputShapeLabel", () => {
	test("names each shape", () => {
		expect(outputShapeLabel("auto")).toBe("AUTO");
		expect(outputShapeLabel("portrait")).toBe("9:16");
		expect(outputShapeLabel("landscape")).toBe("16:9");
	});
});

describe("outputShapeAccessibilityLabel", () => {
	test("describes each shape", () => {
		expect(outputShapeAccessibilityLabel("auto")).toBe(
			"Stream shape: follows how the phone is held",
		);
		expect(outputShapeAccessibilityLabel("portrait")).toBe(
			"Stream shape: vertical 9:16",
		);
		expect(outputShapeAccessibilityLabel("landscape")).toBe(
			"Stream shape: horizontal 16:9",
		);
	});
});

describe("effectiveOutputShape", () => {
	test("the overlay layout sends auto", () => {
		expect(effectiveOutputShape("landscape", "overlay")).toBe("auto");
		expect(effectiveOutputShape("portrait", "overlay")).toBe("auto");
	});

	test("the panes layout, where the deck's button shows, sends the chosen shape", () => {
		expect(effectiveOutputShape("landscape", "panes")).toBe("landscape");
		expect(effectiveOutputShape("auto", "panes")).toBe("auto");
	});

	test("a session's shape wins in every layout, so the label and the prop match the stream", () => {
		for (const layout of ["panes", "overlay", "pocket"] as const) {
			expect(effectiveOutputShape("landscape", layout, "auto")).toBe("auto");
			expect(effectiveOutputShape("auto", layout, "landscape")).toBe(
				"landscape",
			);
			expect(effectiveOutputShape("auto", layout, "portrait")).toBe("portrait");
		}
	});

	test("with no session the shape follows the layout, as before", () => {
		expect(effectiveOutputShape("landscape", "overlay", undefined)).toBe(
			"auto",
		);
		expect(effectiveOutputShape("landscape", "panes", undefined)).toBe(
			"landscape",
		);
	});
});
