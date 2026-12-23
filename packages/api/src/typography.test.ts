import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { TypographyDocument } from "./typography";
import {
	captionSubtitles,
	exportVideoFilter,
	limitCaptions,
} from "./typography-captions";

const document: TypographyDocument = {
	version: 1,
	style: "Hormozi",
	intensity: 50,
	hook: "WATCH THIS",
	captionY: 40,
	words: [
		{ id: "1", text: "big", start: 0, end: 0.4, emphasis: 1, group: 0 },
		{ id: "2", text: "idea", start: 0.5, end: 1, emphasis: 0, group: 0 },
	],
};

test("export honors caption design and preserves word timing", () => {
	const output = captionSubtitles(document);
	expect(output).toContain("Barlow Condensed,120");
	expect(output).toContain(String.raw`\pos(540,768)`);
	expect(output).toContain(String.raw`\fs134\1c&H4EDBEC&}BIG`);
	expect(output).toContain("WATCH THIS");
	expect(output).toContain("0:00:00.00,0:00:00.50");
	expect(output).toContain("0:00:00.50,0:00:01.00");
	const minimal = captionSubtitles({ ...document, style: "Minimal", hook: "" });
	expect(minimal).toContain("Barlow,60");
	expect(minimal).toContain("}big");
	expect(minimal).not.toContain("WATCH THIS");
	expect(minimal).not.toEqual(output);
	const karaoke = captionSubtitles({ ...document, style: "Karaoke" });
	expect(karaoke).toContain(String.raw`\fs120\1c&H4EDBEC&}IDEA`);
	const hostile = captionSubtitles({
		...document,
		hook: String.raw`{\pos(0,0)}\N`,
	});
	expect(hostile).not.toContain(String.raw`{\pos(0,0)}\N`);
});

const hasAss =
	spawnSync("ffmpeg", ["-hide_banner", "-filters"])
		.stdout?.toString()
		.includes(" ass ") ?? false;
test.skipIf(!hasAss)(
	"FFmpeg renders emphasis, style, and position into actual pixels",
	() => {
		const directory = mkdtempSync(join(tmpdir(), "typography-render-test-"));
		const fonts =
			process.env.TYPOGRAPHY_TEST_FONTS ??
			resolve(import.meta.dir, "../../../apps/typography/dist/assets");
		const render = (input: TypographyDocument) => {
			const path = join(directory, "captions.ass");
			writeFileSync(path, captionSubtitles(input));
			const result = spawnSync(
				"ffmpeg",
				[
					"-hide_banner",
					"-loglevel",
					"error",
					"-f",
					"lavfi",
					"-i",
					"color=s=540x960:d=1",
					"-vf",
					`ass=filename=${path}:fontsdir=${fonts}`,
					"-frames:v",
					"1",
					"-pix_fmt",
					"rgb24",
					"-f",
					"rawvideo",
					"-",
				],
				{ maxBuffer: 4 * 1024 * 1024 },
			);
			expect(result.status).toBe(0);
			expect(result.stderr.toString()).toBe("");
			return result.stdout;
		};
		try {
			const styled = render(document);
			let yellow = 0;
			for (let i = 0; i < styled.length; i += 3) {
				const red = styled[i];
				const green = styled[i + 1];
				const blue = styled[i + 2];
				if (red === undefined || green === undefined || blue === undefined)
					continue;
				if (red > 150 && green > 150 && blue < 130) yellow++;
			}
			expect(yellow).toBeGreaterThan(100);
			expect(render({ ...document, style: "Minimal" })).not.toEqual(styled);
			expect(render({ ...document, captionY: 80 })).not.toEqual(styled);
			expect(render({ ...document, hook: "" })).not.toEqual(styled);
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	},
);

test("only HDR sources are tone-mapped", () => {
	for (const transfer of ["bt709", "unknown", ""])
		expect(exportVideoFilter(transfer, "c.ass", "fonts")).not.toContain(
			"tonemap",
		);
	for (const transfer of ["arib-std-b67", "smpte2084"])
		expect(exportVideoFilter(transfer, "c.ass", "fonts")).toContain("tonemap");
});

// Phones and most players only decode 8-bit H.264; iPhones record 10-bit HDR.
test.skipIf(!hasAss)(
	"10-bit and HDR sources export as 8-bit SDR",
	() => {
		const directory = mkdtempSync(join(tmpdir(), "typography-export-test-"));
		const captions = join(directory, "captions.ass");
		const output = join(directory, "export.mp4");
		writeFileSync(captions, captionSubtitles(document));
		try {
			for (const transfer of ["bt709", "arib-std-b67", "smpte2084"]) {
				const color = transfer === "bt709" ? "bt709" : "bt2020";
				const matrix = transfer === "bt709" ? "bt709" : "bt2020nc";
				const result = spawnSync("ffmpeg", [
					"-y",
					"-loglevel",
					"error",
					"-f",
					"lavfi",
					"-i",
					"testsrc2=s=360x640:r=5:d=1",
					"-vf",
					`format=yuv420p10le,setparams=color_primaries=${color}:color_trc=${transfer}:colorspace=${matrix}:range=tv,${exportVideoFilter(transfer, captions, directory)}`,
					"-c:v",
					"libx264",
					"-preset",
					"ultrafast",
					output,
				]);
				expect(result.stderr.toString()).toBe("");
				const probe = spawnSync("ffprobe", [
					"-v",
					"error",
					"-show_entries",
					"stream=pix_fmt,color_transfer",
					"-of",
					"csv=p=0",
					output,
				]);
				expect(probe.stdout.toString().trim()).toBe("yuv420p,bt709");
			}
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	},
	60_000,
);

test.skipIf(!hasAss)("HDR sources keep their brightness", () => {
	const directory = mkdtempSync(join(tmpdir(), "typography-tone-test-"));
	const captions = join(directory, "captions.ass");
	writeFileSync(captions, captionSubtitles(document));
	try {
		const frame = spawnSync(
			"ffmpeg",
			[
				"-loglevel",
				"error",
				"-f",
				"lavfi",
				"-i",
				"color=0xBDBDBD:s=360x640:d=1",
				"-vf",
				`format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv,zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt2020:t=arib-std-b67:m=bt2020nc:r=tv:npl=203,format=yuv420p10le,${exportVideoFilter("arib-std-b67", captions, directory)}`,
				"-frames:v",
				"1",
				"-pix_fmt",
				"gray",
				"-f",
				"rawvideo",
				"-",
			],
			{ maxBuffer: 4 * 1024 * 1024 },
		);
		expect(frame.stderr.toString()).toBe("");
		expect(Math.abs((frame.stdout[0] ?? 0) - 0xbd)).toBeLessThan(20);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test("a higher intensity emphasises more words", () => {
	const words = [0, 0.2, 0.5, 0.8, 1].map((emphasis, index) => ({
		id: String(index),
		text: "word",
		start: index,
		end: index + 1,
		emphasis,
		group: index,
	}));
	const highlighted = (intensity: number) =>
		captionSubtitles({ ...document, hook: "", words, intensity })
			.split("\n")
			.filter((line) => line.includes("4EDBEC")).length;
	// 0 and 1 are the editor's explicit off and on, at any intensity.
	expect([0, 20, 50, 80, 100].map(highlighted)).toEqual([1, 2, 3, 4, 4]);
});

test("captions stay short whatever groups the design returns", () => {
	const words = (groups: number[], text = "word") =>
		groups.map((group, index) => ({
			id: String(index),
			text,
			start: index,
			end: index + 1,
			emphasis: 0,
			group,
		}));
	const groups = (input: ReturnType<typeof words>) =>
		limitCaptions(input).map((word) => word.group);
	expect(groups(words(Array(14).fill(0)))).toEqual([
		0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 2, 2,
	]);
	expect(groups(words([0, 0, 0], "neljätoista-kirj"))).toEqual([0, 1, 2]);
	// A group number that comes back later is a new caption, not the old one.
	expect(groups(words([4, 4, 7, 4]))).toEqual([0, 0, 1, 2]);
});
