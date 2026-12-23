import { ArrangementView, Group, Host, RNHostView } from "@expo/ui/swift-ui";
import {
	arrangementViewStyle,
	splitArrangementLayoutSize,
} from "@expo/ui/swift-ui/modifiers";
import type { ReactElement } from "react";
import { StyleSheet, View } from "react-native";

const SPLIT = [arrangementViewStyle("split")];
const DECK_SIZE = [
	splitArrangementLayoutSize({ idealWidth: 360, maxWidth: 420, minWidth: 300 }),
];

/**
 * The open Duo's two panes, arranged by the system so neither sits under the
 * fold: the picture pane (primary) and the deck (secondary). The picture pane
 * holds only a placeholder whose size is reported; the camera view and the
 * picture controls are drawn above this host by the caller, at a frame built
 * from that size, so the camera view never moves in the tree.
 */
export function StreamPanes({
	deck,
	onPictureSize,
}: {
	/** Null until the caller shows the deck; the pane still lays out. */
	deck: ReactElement | null;
	onPictureSize: (size: { height: number; width: number }) => void;
}) {
	return (
		<Host style={StyleSheet.absoluteFill}>
			<ArrangementView modifiers={SPLIT}>
				<ArrangementView.Primary>
					<RNHostView
						onLayout={({ nativeEvent }) =>
							onPictureSize({
								height: nativeEvent.layout.height,
								width: nativeEvent.layout.width,
							})
						}
					>
						{/* Not collapsable: a flattened view would leave the pane empty. */}
						<View
							collapsable={false}
							pointerEvents="none"
							style={styles.fill}
						/>
					</RNHostView>
				</ArrangementView.Primary>
				<ArrangementView.Secondary>
					<Group modifiers={DECK_SIZE}>
						<RNHostView>
							{/* Not collapsable: the pane keeps its content while `deck` is null. */}
							<View collapsable={false} style={styles.fill}>
								{deck}
							</View>
						</RNHostView>
					</Group>
				</ArrangementView.Secondary>
			</ArrangementView>
		</Host>
	);
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
