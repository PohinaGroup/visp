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
	test("a closed hinge sends auto", () => {
		expect(effectiveOutputShape("landscape", false)).toBe("auto");
	});

	test("an open hinge sends the chosen shape", () => {
		expect(effectiveOutputShape("landscape", true)).toBe("landscape");
		expect(effectiveOutputShape("auto", true)).toBe("auto");
	});
});
