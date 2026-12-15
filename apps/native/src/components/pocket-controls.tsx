import type { DirectProvider } from "@VISP/api/direct";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
	SafeAreaView,
	useSafeAreaInsets,
} from "react-native-safe-area-context";
import type { StreamState } from "../../modules/visp-srt";
import type { AudioTier } from "../lib/audio-level";
import { DirectViewerPill } from "./direct-viewer-overlay";
import {
	CoreTransport,
	IndicatorPill,
	StatusPill,
	StreamNotices,
	useStreamClock,
} from "./stream-camera-controls";
import { streamScreenStyles as styles } from "./stream-screen.styles";

const ALL_EDGES = ["top", "bottom", "left", "right"] as const;
/** The pocket view has no camera flip; an empty list drops that button. */
const NO_CAMERAS: never[] = [];

export type PocketControlsProps = {
	actionPending: boolean;
	audioMuted: boolean;
	audioTier: AudioTier;
	audioWarning?: string;
	destinationError?: string;
	liveStartedAt?: number;
	obsScene: string | null;
	onExpand: () => void;
	onOpenSettings: () => void;
	onToggleMute: () => void;
	onToggleStream: () => void;
	qualityFallbackRecommended: boolean;
	reconnectStartedAt?: number;
	state: StreamState;
	streamUrl: string | null;
	viewers: {
		active: boolean;
		counts: Record<DirectProvider, number | null>;
		providers: DirectProvider[];
	};
};

/**
 * What the Watch shows, for the folded, live phone: state, elapsed time, audio
 * tier, viewers and the OBS scene, with mute, stop and one button for the full
 * overlay. Mute and stop are the overlay's own buttons and handlers.
 */
export function PocketControls({
	actionPending,
	audioMuted,
	audioTier,
	audioWarning,
	destinationError,
	liveStartedAt,
	obsScene,
	onExpand,
	onOpenSettings,
	onToggleMute,
	onToggleStream,
	qualityFallbackRecommended,
	reconnectStartedAt,
	state,
	streamUrl,
	viewers,
}: PocketControlsProps) {
	const { elapsed, reconnectElapsed } = useStreamClock(
		liveStartedAt,
		reconnectStartedAt,
	);
	return (
		<View pointerEvents="box-none" style={styles.scrim}>
			<SafeAreaView edges={ALL_EDGES} style={styles.controls}>
				<View style={local.top}>
					<View style={styles.statusCluster}>
						<StatusPill state={state} />
						<IndicatorPill
							audioMuted={audioMuted}
							audioTier={audioTier}
							bondingMode="off"
							chatVisible={false}
							stabilized={false}
						/>
					</View>
					{state === "live" || state === "reconnecting" ? (
						<View style={styles.indicatorPill}>
							<Text style={styles.streamDuration}>
								{elapsed ? `Stream ${elapsed}` : "Starting stream"}
								{reconnectElapsed ? ` · Reconnecting ${reconnectElapsed}` : ""}
							</Text>
						</View>
					) : null}
					<View style={local.facts}>
						{viewers.active && viewers.providers.length > 0 ? (
							<DirectViewerPill
								counts={viewers.counts}
								providers={viewers.providers}
							/>
						) : null}
						{obsScene ? (
							<View
								accessibilityLabel={`Current OBS scene: ${obsScene}`}
								style={styles.indicatorPill}
							>
								<Text numberOfLines={1} style={styles.statusText}>
									{obsScene}
								</Text>
							</View>
						) : null}
					</View>
					<View style={local.warnings}>
						<StreamNotices
							audioWarning={audioWarning}
							destinationError={destinationError}
							onOpenSettings={onOpenSettings}
							qualityFallbackRecommended={qualityFallbackRecommended}
							warningsOnly
						/>
					</View>
				</View>
				<View style={styles.mainActions}>
					<CoreTransport
						actionPending={actionPending}
						audioMuted={audioMuted}
						cameraSwitchDisabled={false}
						cameras={NO_CAMERAS}
						onFlipCamera={noop}
						onToggleMute={onToggleMute}
						onToggleStream={onToggleStream}
						state={state}
						streaming
						streamUrl={streamUrl}
					/>
					<Pressable
						accessibilityLabel="Show all controls"
						accessibilityRole="button"
						onPress={onExpand}
						style={({ pressed }) => [
							styles.roundButton,
							pressed && styles.buttonPressed,
						]}
					>
						<Text style={styles.roundButtonIcon}>⋯</Text>
					</Pressable>
				</View>
			</SafeAreaView>
		</View>
	);
}

function noop() {}

/**
 * Collapse button over today's overlay. Top right, below the overlay's
 * Info and Settings row, clear of the transport row at the bottom.
 */
export function PocketCollapseButton({ onPress }: { onPress: () => void }) {
	const insets = useSafeAreaInsets();
	return (
		<Pressable
			accessibilityLabel="Show fewer controls"
			accessibilityRole="button"
			onPress={onPress}
			style={({ pressed }) => [
				styles.roundButton,
				local.collapse,
				{ right: 20 + insets.right, top: insets.top + 72 },
				pressed && styles.buttonPressed,
			]}
		>
			<Text style={styles.roundButtonIcon}>×</Text>
		</Pressable>
	);
}

const local = StyleSheet.create({
	collapse: { height: 44, position: "absolute", width: 44 },
	facts: {
		alignItems: "center",
		flexDirection: "row",
		flexWrap: "wrap",
		gap: 8,
	},
	top: { alignItems: "flex-start", gap: 10, paddingTop: 8 },
	warnings: { alignSelf: "stretch", gap: 8 },
});
