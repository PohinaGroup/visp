import type { TypographyDocument } from "./typography";

function time(seconds: number) {
	const ticks = Math.max(0, Math.round(seconds * 100));
	return `${Math.floor(ticks / 360000)}:${String(Math.floor(ticks / 6000) % 60).padStart(2, "0")}:${String(Math.floor(ticks / 100) % 60).padStart(2, "0")}.${String(ticks % 100).padStart(2, "0")}`;
}

function literal(text: string) {
	// ASS braces and backslashes are executable formatting, not transcript text.
	return text
		.replaceAll("\\", "＼")
		.replaceAll("{", "｛")
		.replaceAll("}", "｝")
		.replace(/[\r\n]+/g, " ");
}

export function captionSubtitles(document: TypographyDocument) {
	const minimal = document.style === "Minimal";
	const size = minimal ? 60 : document.style === "TikTok Basic" ? 84 : 120;
	const font = minimal ? "Barlow" : "Barlow Condensed";
	const y = minimal ? 1690 : Math.round(document.captionY * 19.2);
	const words = [...document.words].sort((a, b) => a.start - b.start);
	const groups = new Map<number, typeof words>();
	for (const word of words) {
		const group = groups.get(word.group) ?? [];
		group.push(word);
		groups.set(word.group, group);
	}
	const end = words.reduce((last, word) => Math.max(last, word.end), 0);
	const lines = [
		"[Script Info]",
		"ScriptType: v4.00+",
		"PlayResX: 1080",
		"PlayResY: 1920",
		"WrapStyle: 0",
		"ScaledBorderAndShadow: yes",
		"[V4+ Styles]",
		"Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
		`Style: Caption,${font},${size},&H00FFFFFF,&H00FFFFFF,&H00080808,&H80000000,-1,0,0,0,100,100,0,0,1,${minimal ? 1 : 5},${minimal ? 2 : 0},${minimal ? 2 : 5},65,65,0,1`,
		"[Events]",
		"Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
	];
	// Match the preview: hold the active word through gaps until the next starts.
	for (let index = 0; index < words.length; index++) {
		const active = words[index];
		if (!active) continue;
		const stop = words[index + 1]?.start ?? end;
		if (stop <= active.start) continue;
		const phraseWords = groups.get(active.group);
		if (!phraseWords) continue;
		const phrase = phraseWords
			.map((word) => {
				const emphasized =
					word.emphasis > 0 &&
					Math.round(word.emphasis * 100) >= 100 - document.intensity;
				const yellow =
					emphasized || (document.style === "Karaoke" && word.id === active.id);
				return `{\\fs${Math.round(size * (emphasized ? 1.12 : 1))}\\1c&H${yellow ? "4EDBEC" : "FFFFFF"}&}${literal(minimal ? word.text : word.text.toUpperCase())}`;
			})
			.join(" ");
		lines.push(
			`Dialogue: 0,${time(active.start)},${time(stop)},Caption,,0,0,0,,{\\pos(540,${y})}${phrase}`,
		);
	}
	if (document.hook && end > 0) {
		lines.push(
			`Dialogue: 1,${time(0)},${time(end)},Caption,,86,86,0,,{\\an8\\pos(540,173)\\fnBarlow Condensed\\fs68\\1c&HFFFFFF&}${literal(document.hook.toUpperCase())}`,
		);
	}
	return `${lines.join("\n")}\n`;
}

/**
 * Frames the source as 9:16 and burns the captions in. HDR is mapped to SDR
 * first so colours and captions look the same everywhere; `yuv420p` keeps
 * 10-bit sources from producing H.264 that phones cannot decode.
 */
export function exportVideoFilter(
	transfer: string,
	subtitles: string,
	fonts: string,
) {
	const hdr = transfer === "arib-std-b67" || transfer === "smpte2084";
	return [
		"scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1",
		...(hdr
			? [
					"zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=mobius:desat=0,zscale=t=bt709:m=bt709:r=tv",
				]
			: []),
		"format=yuv420p",
		`ass=filename=${subtitles}:fontsdir=${fonts}`,
	].join(",");
}

const MAX_CAPTION_WORDS = 6;
const MAX_CAPTION_CHARACTERS = 32;

/**
 * Renumbers captions in speaking order and breaks up long ones. The design
 * model picks the groups, and nothing stops it from returning a single one.
 */
export function limitCaptions(words: TypographyDocument["words"]) {
	let group = -1;
	let count = 0;
	let characters = 0;
	return words.map((word, index) => {
		if (
			word.group !== words[index - 1]?.group ||
			count >= MAX_CAPTION_WORDS ||
			characters + word.text.length > MAX_CAPTION_CHARACTERS
		) {
			group++;
			count = 0;
			characters = 0;
		}
		count++;
		characters += word.text.length + 1;
		return { ...word, group };
	});
}
