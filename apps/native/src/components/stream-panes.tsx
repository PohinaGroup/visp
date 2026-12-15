import type { ReactElement } from "react";

/**
 * Off iOS there are no panes: a hinge is iOS only, so `pickStreamLayout` never
 * picks them, and `@expo/ui/swift-ui` throws when imported on web. This file
 * keeps that import out of the Android and web bundles; the real component is
 * `stream-panes.ios.tsx`.
 */
export function StreamPanes(_props: {
	deck: ReactElement;
	onPictureSize: (size: { height: number; width: number }) => void;
}): ReactElement | null {
	return null;
}
