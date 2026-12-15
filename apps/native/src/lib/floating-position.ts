type Rect = { x: number; y: number; width: number; height: number };

/**
 * Keeps the floating chat box inside the window minus the safe-area insets,
 * then pushes it down past any occluded region (camera cutout, status rail) it
 * still overlaps. If an occlusion cannot be cleared without leaving the inset
 * window, staying inside the window wins.
 *
 * With zero insets and no occlusions this is the plain clamp to
 * [0, window - size]. It runs as a worklet because the pan gesture calls it on
 * the UI thread.
 */
export function clampFloatingPosition(input: {
	position: { x: number; y: number };
	size: { width: number; height: number };
	window: { width: number; height: number };
	insets: { top: number; right: number; bottom: number; left: number };
	occlusions: Rect[];
}): { x: number; y: number } {
	"worklet";
	const { position, size, window, insets, occlusions } = input;
	const maxX = Math.max(insets.left, window.width - insets.right - size.width);
	const maxY = Math.max(
		insets.top,
		window.height - insets.bottom - size.height,
	);
	const x = Math.max(insets.left, Math.min(maxX, position.x));
	let y = Math.max(insets.top, Math.min(maxY, position.y));
	// Top to bottom, so clearing one occlusion can then be checked against the
	// next one below it.
	const ordered = [...occlusions].sort((a, b) => a.y - b.y);
	for (const occlusion of ordered) {
		const overlapsX =
			x < occlusion.x + occlusion.width && x + size.width > occlusion.x;
		const overlapsY =
			y < occlusion.y + occlusion.height && y + size.height > occlusion.y;
		if (overlapsX && overlapsY) y = occlusion.y + occlusion.height;
	}
	return { x, y: Math.min(y, maxY) };
}
