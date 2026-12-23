export type Word = {
	id: number;
	text: string;
	start: number;
	end: number;
	emphasis: number;
	group: number;
};

/** Mirrors `captionSubtitles` on the server. 0 is always off, 100 always on. */
export function isEmphasized(word: Word, intensity: number) {
	return word.emphasis > 0 && Math.round(word.emphasis) >= 100 - intensity;
}

/** Renumbers captions, starting a new one wherever `starts` says so. */
function regroup(
	words: Word[],
	starts: (word: Word, previous: Word) => boolean,
) {
	let group = 0;
	return words.map((word, index) => {
		const previous = words[index - 1];
		if (previous && starts(word, previous)) group++;
		return { ...word, group };
	});
}

export function startsCaption(words: Word[], id: number) {
	const index = words.findIndex((word) => word.id === id);
	return index <= 0 || words[index - 1]?.group !== words[index]?.group;
}

/** Starts a new caption at this word. */
export function splitCaption(words: Word[], id: number) {
	return regroup(
		words,
		(word, previous) => word.id === id || word.group !== previous.group,
	);
}

/** Joins the caption that begins at this word to the one before it. */
export function joinCaption(words: Word[], id: number) {
	return regroup(
		words,
		(word, previous) => word.id !== id && word.group !== previous.group,
	);
}

const videoTypes: Record<string, string> = {
	mp4: "video/mp4",
	// The same container under Apple's extension.
	m4v: "video/mp4",
	mov: "video/quicktime",
	webm: "video/webm",
};

/** The upload type for a supported video. Browsers often leave `type` empty. */
export function videoType(file: { name: string; type: string }) {
	if (Object.values(videoTypes).includes(file.type)) return file.type;
	return videoTypes[file.name.split(".").pop()?.toLowerCase() ?? ""] ?? null;
}
