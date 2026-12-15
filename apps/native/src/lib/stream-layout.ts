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

export type StreamLayout = "overlay" | "panes";

export function pickStreamLayout(input: {
	hinged: boolean;
	hingeStatus: HingeStatus | null;
	windowWidth: number;
}): StreamLayout {
	const open =
		input.hingeStatus === "fullyOpen" || input.hingeStatus === "partiallyOpen";
	return input.hinged && open && input.windowWidth >= PANES_MIN_WIDTH
		? "panes"
		: "overlay";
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
