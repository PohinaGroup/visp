import type { HingeStatus } from "./hinge";
import type { PictureFrame } from "./picture-frame";

/**
 * Narrowest window that gets two panes. Measured on the Duo: folded outer
 * display 466 pt portrait and 678 pt landscape, open inner display 951 pt
 * landscape and 669 pt portrait, Split View 469 pt. Folded landscape is wider
 * than open portrait, so width alone cannot tell folded from open: the hinge
 * status gates it too.
 */
export const PANES_MIN_WIDTH = 600;

export type StreamLayout = "overlay" | "pocket" | "panes";

/**
 * Width and an open hinge pick panes. A closed hinge with a stream session
 * running picks pocket: the folded outer screen shows the reduced controls.
 * Folded and idle keeps the overlay, where the streamer sets things up.
 * Everything else, and every device without a hinge, is the overlay.
 */
export function pickStreamLayout(input: {
	hinged: boolean;
	hingeStatus: HingeStatus | null;
	windowWidth: number;
	inSession: boolean;
}): StreamLayout {
	if (!input.hinged) return "overlay";
	const open =
		input.hingeStatus === "fullyOpen" || input.hingeStatus === "partiallyOpen";
	if (open && input.windowWidth >= PANES_MIN_WIDTH) return "panes";
	if (input.hingeStatus === "closed" && input.inSession) return "pocket";
	return "overlay";
}

/** What the folded, live phone shows: the reduced set, or today's overlay with a collapse button. */
export function pickPocketView(
	layout: StreamLayout,
	expanded: boolean,
): "none" | "pocket" | "expanded" {
	if (layout !== "pocket") return "none";
	return expanded ? "expanded" : "pocket";
}

export type StreamControls = "overlay" | "panes";

/**
 * Which controls show. The panes' picture controls and deck only once the
 * picture pane has a frame: until then the camera is full screen over the
 * deck, so today's overlay stays, and Stop is always reachable.
 */
export function pickStreamControls(
	layout: StreamLayout,
	pictureFrame: PictureFrame | null,
): StreamControls {
	return layout === "panes" && pictureFrame ? "panes" : "overlay";
}
