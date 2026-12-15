import type { ReactElement } from "react";
import { StyleSheet, View } from "react-native";

/**
 * Off iOS there are no panes: a hinge is iOS only, so `pickStreamLayout` never
 * picks them, and `@expo/ui/swift-ui` throws when imported on web. This file
 * keeps that import out of the Android and web bundles; the real component is
 * `stream-panes.ios.tsx`. Should it ever be reached, it fails safe: the deck
 * fills the screen, so the controls are still there.
 */
export function StreamPanes({
	deck,
}: {
	deck: ReactElement | null;
	onPictureSize: (size: { height: number; width: number }) => void;
}): ReactElement {
	return <View style={StyleSheet.absoluteFill}>{deck}</View>;
}
