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

/** The shape sent to the camera view: the chosen one while the hinge is open, else "auto". */
export function effectiveOutputShape(
	chosen: OutputShape,
	hingeOpen: boolean,
): OutputShape {
	return hingeOpen ? chosen : "auto";
}
