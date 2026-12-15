import type { StreamLayout } from "./stream-layout";

/**
 * The stream's shape on an open foldable. "auto" follows how the cameras are
 * held; the others force 9:16 or 16:9 by centre-cropping the camera frame.
 */
export type OutputShape = "auto" | "portrait" | "landscape";

const NEXT: Record<OutputShape, OutputShape> = {
	auto: "portrait",
	portrait: "landscape",
	landscape: "auto",
};

const LABEL: Record<OutputShape, string> = {
	auto: "AUTO",
	portrait: "9:16",
	landscape: "16:9",
};

const ACCESSIBILITY_LABEL: Record<OutputShape, string> = {
	auto: "Stream shape: follows how the phone is held",
	portrait: "Stream shape: vertical 9:16",
	landscape: "Stream shape: horizontal 16:9",
};

/** auto → portrait → landscape → auto */
export function nextOutputShape(shape: OutputShape): OutputShape {
	return NEXT[shape];
}

export function outputShapeLabel(shape: OutputShape): string {
	return LABEL[shape];
}

export function outputShapeAccessibilityLabel(shape: OutputShape): string {
	return ACCESSIBILITY_LABEL[shape];
}

/**
 * The shape sent to the camera view and shown on the deck. While a session is
 * active it is the shape the session started with (`sessionShape`), in every
 * layout: the native view locks the shape at start, so the label must keep
 * telling what the stream is, across folds and unfolds. With no session it is
 * the chosen shape in the panes layout, the only place its button shows, else
 * "auto", so no shape is in force without a button to see or change it. Takes
 * the layout pick, not whether the deck is drawn yet, so the shape does not
 * flip for a moment after each unfold.
 */
export function effectiveOutputShape(
	chosen: OutputShape,
	layout: StreamLayout,
	sessionShape?: OutputShape,
): OutputShape {
	if (sessionShape !== undefined) return sessionShape;
	return layout === "panes" ? chosen : "auto";
}
