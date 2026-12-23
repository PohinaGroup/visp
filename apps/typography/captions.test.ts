import { expect, test } from "bun:test";
import {
	isEmphasized,
	joinCaption,
	splitCaption,
	startsCaption,
	videoType,
	type Word,
} from "./src/captions";

const words = [0, 0, 0, 1, 1].map(
	(group, index): Word => ({
		id: index + 1,
		text: "word",
		start: index,
		end: index + 1,
		emphasis: 0,
		group,
	}),
);
const groups = (input: Word[]) => input.map((word) => word.group);

test("captions split and join at the selected word", () => {
	const split = splitCaption(words, 2);
	expect(groups(split)).toEqual([0, 1, 1, 2, 2]);
	expect(groups(joinCaption(split, 2))).toEqual(groups(words));
	expect(groups(joinCaption(words, 4))).toEqual([0, 0, 0, 0, 0]);
	expect(words.map((word) => startsCaption(words, word.id))).toEqual([
		true,
		false,
		false,
		true,
		false,
	]);
});

test("intensity adds emphasis and never overrides an explicit choice", () => {
	const shown = (emphasis: number) =>
		[0, 50, 100].map((intensity) =>
			isEmphasized({ ...(words[0] as Word), emphasis }, intensity),
		);
	expect(shown(0)).toEqual([false, false, false]);
	expect(shown(60)).toEqual([false, true, true]);
	expect(shown(100)).toEqual([true, true, true]);
});

test("video types come from the file or its extension", () => {
	expect(videoType({ name: "a.m4v", type: "video/x-m4v" })).toBe("video/mp4");
	expect(videoType({ name: "a.MOV", type: "" })).toBe("video/quicktime");
	expect(videoType({ name: "a", type: "video/webm" })).toBe("video/webm");
	expect(videoType({ name: "a.avi", type: "video/x-msvideo" })).toBeNull();
});
