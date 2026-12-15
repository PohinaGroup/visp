export type PictureFrame = {
	height: number;
	width: number;
	x: number;
	y: number;
};

/**
 * Where the open Duo's picture pane sits in the window, for the camera view
 * drawn above the pane host. The pane's own `onLayout` reports its size but an
 * origin of 0,0 (Yoga does not know where SwiftUI placed it), so the origin is
 * computed: the split arrangement starts its primary pane at the safe-area
 * top-left. No usable size yet means no frame, and the camera stays full
 * screen, so the preview never has a zero frame.
 *
 * ponytail: assumes a left-to-right layout, where the primary pane is leading
 * on the left (open) or on top (half-open). The app enables no right-to-left
 * layout; if it ever does, the primary pane moves to the right and this needs
 * the window width and the pane's trailing position.
 */
export function pictureFrame(
	paneSize: { height: number; width: number } | null,
	insets: { left: number; top: number },
): PictureFrame | null {
	if (!paneSize) return null;
	const { height, width } = paneSize;
	if (!(width > 0 && height > 0 && Number.isFinite(width + height))) {
		return null;
	}
	return { height, width, x: insets.left, y: insets.top };
}

type PaneSize = { height: number; width: number };

/** Keeps the stored size when a layout event repeats it, so it re-renders nothing. */
export function keepPaneSize(
	current: PaneSize | null,
	next: PaneSize,
): PaneSize {
	return current &&
		current.width === next.width &&
		current.height === next.height
		? current
		: next;
}
