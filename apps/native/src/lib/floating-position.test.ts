import { expect, test } from "bun:test";

import { clampFloatingPosition } from "./floating-position";

const base = {
	size: { width: 300, height: 180 },
	window: { width: 800, height: 700 },
	occlusions: [],
};
const none = { top: 0, right: 0, bottom: 0, left: 0 };

test("with no insets it clamps to the window, as today", () => {
	expect(
		clampFloatingPosition({
			...base,
			insets: none,
			position: { x: 900, y: -5 },
		}),
	).toEqual({ x: 500, y: 0 });
});

test("it keeps the box inside an 84 pt left rail", () => {
	expect(
		clampFloatingPosition({
			...base,
			insets: { ...none, left: 84 },
			position: { x: 0, y: 0 },
		}),
	).toEqual({ x: 84, y: 0 });
});

test("it keeps the box inside an 84 pt right rail", () => {
	expect(
		clampFloatingPosition({
			...base,
			insets: { ...none, right: 84 },
			position: { x: 900, y: 0 },
		}),
	).toEqual({ x: 416, y: 0 });
});

test("it keeps the box above a bottom inset", () => {
	expect(
		clampFloatingPosition({
			...base,
			insets: { ...none, bottom: 34 },
			position: { x: 0, y: 900 },
		}),
	).toEqual({ x: 0, y: 486 });
});

test("it moves the box below an occlusion it overlaps", () => {
	const occlusions = [{ x: 0, y: 0, width: 200, height: 60 }];
	expect(
		clampFloatingPosition({
			...base,
			insets: none,
			occlusions,
			position: { x: 0, y: 0 },
		}),
	).toEqual({ x: 0, y: 60 });
});

test("a box that overlaps no occlusion stays put", () => {
	const occlusions = [{ x: 600, y: 0, width: 200, height: 60 }];
	expect(
		clampFloatingPosition({
			...base,
			insets: none,
			occlusions,
			position: { x: 100, y: 10 },
		}),
	).toEqual({ x: 100, y: 10 });
});

test("it clears two stacked occlusions", () => {
	const occlusions = [
		{ x: 0, y: 60, width: 200, height: 60 },
		{ x: 0, y: 0, width: 200, height: 60 },
	];
	expect(
		clampFloatingPosition({
			...base,
			insets: none,
			occlusions,
			position: { x: 0, y: 0 },
		}),
	).toEqual({ x: 0, y: 120 });
});

test("when the occlusion cannot be cleared it stays inside the window", () => {
	const occlusions = [{ x: 0, y: 0, width: 200, height: 600 }];
	expect(
		clampFloatingPosition({
			...base,
			insets: none,
			occlusions,
			position: { x: 0, y: 0 },
		}),
	).toEqual({ x: 0, y: 520 });
});
