import * as UI from "@expo/ui";
import { useEffect, useState } from "react";
import { Linking, Pressable, ScrollView, Text, View } from "react-native";
import { type Edge, SafeAreaView } from "react-native-safe-area-context";
import type {
	BondingMode,
	CameraCapability,
	StreamState,
	VideoConfiguration,
} from "../../modules/visp-srt";
import {
	AUDIO_TIER_COLORS,
	AUDIO_TIER_LABELS,
	type AudioTier,
} from "../lib/audio-level";
import {
	formatLabel,
	supportsImageStabilization,
} from "../lib/camera-settings";
import {
	type OutputShape,
	outputShapeAccessibilityLabel,
	outputShapeLabel,
} from "../lib/output-shape";
import { IS_WEB } from "../lib/platform";
import type { ObsControl } from "../lib/use-obs-control";
import { LinkStatsHud } from "./link-stats-hud";
import { ObsControls } from "./obs-control-button";
import { streamScreenStyles as styles } from "./stream-screen.styles";
import { ZoomButton } from "./zoom-button";

const STATE_LABELS: Record<StreamState, string> = {
	connecting: "Connecting",
	error: "Offline",
	idle: "Ready",
	live: "Relay connected",
	preparing: "Starting camera",
	reconnecting: "Reconnecting",
	stopping: "Stopping",
};

function formatElapsed(milliseconds: number): string {
	const seconds = Math.max(0, Math.floor(milliseconds / 1_000));
	const minutes = Math.floor(seconds / 60);
	return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

const TOP_BOTTOM_EDGES: Edge[] = ["top", "bottom"];
const HINGED_EDGES: Edge[] = ["top", "bottom", "left", "right"];

export type StreamCameraControlsProps = {
	activeMicrophoneName: string;
	actionPending: boolean;
	audioMuted: boolean;
	audioTier: AudioTier;
	audioWarning?: string;
	bondingMode: BondingMode;
	cameraSwitchDisabled: boolean;
	cameras: CameraCapability[];
	chatVisible: boolean;
	configuration?: VideoConfiguration;
	destinationError?: string;
	/** Tappable nudge that opens Settings when no platform output exists. */
	destinationHint?: string;
	destinationStatus?: string;
	errorCode?: string;
	exposureBias: number;
	focusExposureLocked: boolean;
	hinged: boolean;
	imageStabilizationActive: boolean;
	linkStats: ReturnType<
		typeof import("../lib/use-link-stats-reporter").useLinkStatsReporter
	>["linkStats"];
	linkStatsFresh: boolean;
	message?: string;
	onEditUrl: () => void;
	onExitPreview: () => void;
	onFocusAt: (x: number, y: number) => void;
	onFlipCamera: () => void;
	onOpenInfo: () => void;
	onOpenSettings: () => void;
	onSelectZoom: (level: number) => void;
	onSetExposureBias: (bias: number) => void;
	onToggleFocusExposureLock: () => void;
	obsControl: ObsControl;
	onToggleMute: () => void;
	onToggleOrientation: () => void;
	onToggleStream: () => void;
	/** Steps the open Duo's stream shape; only the deck shows the button. */
	onCycleOutputShape: () => void;
	/** Keeps the button's slot but drops the button, so Go Live does not move. */
	orientationButtonHidden?: boolean;
	/** The stream shape chosen for the open Duo (the deck's button). */
	outputShape: OutputShape;
	qualityFallbackRecommended: boolean;
	reconnectStartedAt?: number;
	selectedZoom: number;
	signedIn: boolean;
	state: StreamState;
	streaming: boolean;
	streamUrl: string | null;
	streamStartedAt?: number;
	videoBitrateCeilingKbps: number | undefined;
};

/** Elapsed stream and reconnect time, ticking once a second while either runs. */
export function useStreamClock(
	streamStartedAt: number | undefined,
	reconnectStartedAt: number | undefined,
) {
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		if (!streamStartedAt && !reconnectStartedAt) return;
		setNow(Date.now());
		const interval = setInterval(() => setNow(Date.now()), 1_000);
		return () => clearInterval(interval);
	}, [reconnectStartedAt, streamStartedAt]);
	return {
		elapsed: streamStartedAt ? formatElapsed(now - streamStartedAt) : undefined,
		reconnectElapsed: reconnectStartedAt
			? formatElapsed(now - reconnectStartedAt)
			: undefined,
	};
}

/** Tap to focus and expose; reports the tap as a fraction of its own size. */
export function FocusSurface({
	onFocusAt,
}: {
	onFocusAt: (x: number, y: number) => void;
}) {
	const [previewSize, setPreviewSize] = useState({ height: 0, width: 0 });
	return (
		<Pressable
			accessibilityHint="Tap to focus and expose at that point"
			accessibilityLabel="Camera preview"
			onLayout={({ nativeEvent }) => setPreviewSize(nativeEvent.layout)}
			onPress={({ nativeEvent }) => {
				if (!previewSize.width || !previewSize.height) return;
				onFocusAt(
					nativeEvent.locationX / previewSize.width,
					nativeEvent.locationY / previewSize.height,
				);
			}}
			style={styles.focusSurface}
		/>
	);
}

/** `deck` gives the open Duo's deck a visible surface; the overlay omits it. */
export function StatusPill({
	deck = false,
	state,
}: {
	deck?: boolean;
	state: StreamState;
}) {
	return (
		<View
			accessibilityLabel={STATE_LABELS[state]}
			style={deck ? [styles.statusPill, styles.deckSurface] : styles.statusPill}
		>
			<View style={[styles.statusDot, state === "live" && styles.liveDot]} />
			<Text style={styles.statusText}>{STATE_LABELS[state]}</Text>
		</View>
	);
}

export function IndicatorPill({
	audioMuted,
	audioTier,
	bondingMode,
	chatVisible,
	deck = false,
	errorCode,
	stabilized,
}: {
	audioMuted: boolean;
	audioTier: AudioTier;
	bondingMode: BondingMode;
	chatVisible: boolean;
	deck?: boolean;
	errorCode?: string;
	stabilized: boolean;
}) {
	return (
		<View
			style={
				deck ? [styles.indicatorPill, styles.deckSurface] : styles.indicatorPill
			}
		>
			<View
				accessibilityLabel={`Microphone ${AUDIO_TIER_LABELS[audioTier]}`}
				style={styles.micMeter}
			>
				{([1, 2, 3] as const).map((bar) => (
					<View
						key={bar}
						style={[
							styles.micBar,
							{
								backgroundColor:
									audioTier >= bar
										? AUDIO_TIER_COLORS[audioTier]
										: "rgba(255,255,255,0.28)",
								height: 3 + bar * 3,
							},
						]}
					/>
				))}
			</View>
			{stabilized ? <Text style={styles.featureBadge}>STAB</Text> : null}
			{chatVisible ? <Text style={styles.featureBadge}>CHAT</Text> : null}
			{audioMuted ? <Text style={styles.mutedBadge}>MUTED</Text> : null}
			{bondingMode !== "off" ? (
				<Text style={styles.featureBadge}>
					{errorCode === "link-degraded" ? "1 LINK" : "BOND"}
				</Text>
			) : null}
		</View>
	);
}

/** Info (signed in) and Settings, as siblings for the caller's row. */
export function SheetButtons({
	deck,
	onOpenInfo,
	onOpenSettings,
	signedIn,
}: {
	deck?: boolean;
	onOpenInfo: () => void;
	onOpenSettings: () => void;
	signedIn: boolean;
}) {
	return (
		<>
			{signedIn ? (
				<Pressable
					accessibilityRole="button"
					onPress={onOpenInfo}
					style={({ pressed }) => [
						styles.settingsButton,
						deck && styles.deckSurface,
						pressed && styles.buttonPressed,
					]}
				>
					<Text style={styles.settingsButtonText}>Info</Text>
				</Pressable>
			) : null}
			<Pressable
				accessibilityRole="button"
				onPress={onOpenSettings}
				style={({ pressed }) => [
					styles.settingsButton,
					deck && styles.deckSurface,
					pressed && styles.buttonPressed,
				]}
			>
				<Text style={styles.settingsButtonText}>Settings</Text>
			</Pressable>
		</>
	);
}

/** Messages, destination state, warnings and recovery links, as siblings. */
export function StreamNotices({
	audioWarning,
	destinationError,
	destinationHint,
	destinationStatus,
	errorCode,
	message,
	onOpenSettings,
	qualityFallbackRecommended,
	warningsOnly = false,
}: Pick<
	StreamCameraControlsProps,
	| "audioWarning"
	| "destinationError"
	| "destinationHint"
	| "destinationStatus"
	| "errorCode"
	| "message"
	| "onOpenSettings"
	| "qualityFallbackRecommended"
> & {
	/** Only the warnings: the destination error, the microphone and the quality fallback. */
	warningsOnly?: boolean;
}) {
	return (
		<>
			{message && !warningsOnly ? (
				<Text style={styles.message}>{message}</Text>
			) : null}
			{destinationStatus && !warningsOnly ? (
				<Text style={styles.destinationStatus}>{destinationStatus}</Text>
			) : null}
			{destinationHint && !warningsOnly ? (
				<Pressable
					accessibilityHint="Open Settings to add Twitch, Kick, or YouTube"
					accessibilityRole="button"
					onPress={onOpenSettings}
				>
					<Text style={styles.destinationStatus}>{destinationHint}</Text>
				</Pressable>
			) : null}
			{destinationError ? (
				<Pressable
					accessibilityHint="Open destination settings to repair this output"
					accessibilityRole="button"
					onPress={onOpenSettings}
					style={styles.destinationError}
				>
					<Text style={styles.destinationErrorText}>
						Destination problem: {destinationError}. Stop, then open settings.
					</Text>
				</Pressable>
			) : null}
			{audioWarning ? (
				<Text style={styles.audioWarning}>{audioWarning}</Text>
			) : null}
			{qualityFallbackRecommended ? (
				<Pressable
					accessibilityRole="button"
					onPress={onOpenSettings}
					style={styles.qualityRecommendation}
				>
					<Text style={styles.qualityRecommendationText}>
						Connection cannot sustain this quality. Stop, then choose Reliable
						720p30.
					</Text>
				</Pressable>
			) : null}
			{errorCode === "permission-denied" && !IS_WEB && !warningsOnly ? (
				<Pressable
					onPress={() => void Linking.openSettings()}
					style={styles.settingsLink}
				>
					<Text style={styles.settingsLinkText}>Open Settings</Text>
				</Pressable>
			) : null}
		</>
	);
}

export function FormatLine({
	configuration,
	currentCamera,
	onOpenSettings,
}: {
	configuration: VideoConfiguration;
	currentCamera: CameraCapability | undefined;
	onOpenSettings: () => void;
}) {
	return (
		<Pressable
			accessibilityHint="Change camera, resolution, and frame rate"
			accessibilityRole="button"
			onPress={onOpenSettings}
		>
			<Text style={styles.format}>
				{currentCamera?.name ?? "Camera"} · {formatLabel(configuration)} ·{" "}
				{configuration.fps} fps · {IS_WEB ? "WebRTC" : "SRT"}
			</Text>
		</Pressable>
	);
}

export function ExposureControls({
	deck = false,
	exposureBias,
	focusExposureLocked,
	onSetExposureBias,
	onToggleFocusExposureLock,
	shape,
}: Pick<
	StreamCameraControlsProps,
	| "exposureBias"
	| "focusExposureLocked"
	| "onSetExposureBias"
	| "onToggleFocusExposureLock"
> & {
	deck?: boolean;
	/** The deck's stream-shape button beside the lock; the overlay passes none. */
	shape?: { onCycle: () => void; value: OutputShape };
}) {
	const pillStyle = deck
		? [styles.focusLockButton, styles.deckSurface]
		: styles.focusLockButton;
	const lockButton = (
		<Pressable
			accessibilityRole="button"
			onPress={onToggleFocusExposureLock}
			style={pillStyle}
		>
			<Text style={styles.focusLockText}>
				{focusExposureLocked ? "AE/AF LOCK" : "LOCK AE/AF"}
			</Text>
		</Pressable>
	);
	return (
		<View style={styles.exposureControls}>
			{shape ? (
				<View style={styles.exposureButtons}>
					{lockButton}
					<Pressable
						accessibilityLabel={outputShapeAccessibilityLabel(shape.value)}
						accessibilityRole="button"
						onPress={shape.onCycle}
						style={pillStyle}
					>
						<Text style={styles.focusLockText}>
							{outputShapeLabel(shape.value)}
						</Text>
					</Pressable>
				</View>
			) : (
				lockButton
			)}
			<UI.Host matchContents={{ vertical: true }} style={{ width: "100%" }}>
				<UI.Slider
					max={3}
					min={-3}
					step={0.1}
					value={exposureBias}
					onValueChange={onSetExposureBias}
				/>
			</UI.Host>
			<Text style={styles.exposureLabel}>
				Exposure {exposureBias > 0 ? "+" : ""}
				{exposureBias.toFixed(1)}
			</Text>
		</View>
	);
}

export function ZoomControls({
	camera,
	disabled,
	onSelectZoom,
	selectedZoom,
}: {
	camera: CameraCapability;
	disabled: boolean;
	onSelectZoom: (level: number) => void;
	selectedZoom: number;
}) {
	return (
		<View accessibilityRole="toolbar" style={styles.zoomControls}>
			{camera.zoomLevels.map((level) => (
				<ZoomButton
					disabled={disabled}
					key={level}
					level={level}
					onPress={() => onSelectZoom(level)}
					selected={Math.abs(level - selectedZoom) < 0.051}
				/>
			))}
		</View>
	);
}

/** Camera switch, mute and go live or stop, as siblings for the caller's row. */
export function CoreTransport({
	actionPending,
	audioMuted,
	cameraSwitchDisabled,
	cameras,
	deck,
	onFlipCamera,
	onToggleMute,
	onToggleStream,
	state,
	streaming,
	streamUrl,
}: Pick<
	StreamCameraControlsProps,
	| "actionPending"
	| "audioMuted"
	| "cameraSwitchDisabled"
	| "cameras"
	| "onFlipCamera"
	| "onToggleMute"
	| "onToggleStream"
	| "state"
	| "streaming"
	| "streamUrl"
> & { deck?: boolean }) {
	return (
		<>
			{cameras.length > 1 ? (
				<Pressable
					accessibilityLabel="Flip camera"
					accessibilityRole="button"
					disabled={cameraSwitchDisabled}
					onPress={onFlipCamera}
					style={({ pressed }) => [
						styles.roundButton,
						deck && styles.deckSurface,
						cameraSwitchDisabled && styles.actionDisabled,
						pressed && styles.buttonPressed,
					]}
				>
					<Text style={styles.roundButtonIcon}>⇄</Text>
				</Pressable>
			) : null}
			<Pressable
				accessibilityLabel={
					audioMuted ? "Unmute microphone" : "Mute microphone"
				}
				accessibilityRole="button"
				onPress={onToggleMute}
				style={({ pressed }) => [
					styles.roundButton,
					deck && styles.deckSurface,
					audioMuted && styles.mutedButton,
					pressed && styles.buttonPressed,
				]}
			>
				<Text style={styles.micButtonText}>{audioMuted ? "M" : "MIC"}</Text>
			</Pressable>
			<Pressable
				accessibilityHint={
					streamUrl ? undefined : "Add an SRT URL before going live"
				}
				accessibilityLabel={streaming ? "Stop streaming" : "Go live"}
				accessibilityRole="button"
				disabled={
					actionPending || state === "stopping" || state === "preparing"
				}
				onPress={onToggleStream}
				style={({ pressed }) => [
					styles.liveButton,
					deck && styles.deckLiveButton,
					actionPending && styles.actionDisabled,
					streaming && styles.stopButton,
					pressed && styles.buttonPressed,
				]}
			>
				<View
					style={[styles.liveButtonIcon, streaming && styles.stopButtonIcon]}
				/>
				<Text style={styles.liveButtonText}>
					{streaming ? "Stop" : "Go Live"}
				</Text>
			</Pressable>
		</>
	);
}

/** Add URL, and Exit preview when signed out. Shown only without a URL. */
export function UrlActions({
	onEditUrl,
	onExitPreview,
	signedIn,
}: {
	onEditUrl: () => void;
	onExitPreview: () => void;
	signedIn: boolean;
}) {
	return (
		<View style={styles.urlActions}>
			<Pressable accessibilityRole="button" onPress={onEditUrl}>
				<Text style={styles.urlAction}>Add URL</Text>
			</Pressable>
			{/* Signed in there is nothing to exit to: this screen is the app. */}
			{signedIn ? null : (
				<Pressable accessibilityRole="button" onPress={onExitPreview}>
					<Text style={styles.urlAction}>Exit preview</Text>
				</Pressable>
			)}
		</View>
	);
}

export function StreamCameraControls({
	activeMicrophoneName,
	actionPending,
	audioMuted,
	audioTier,
	audioWarning,
	bondingMode,
	cameraSwitchDisabled,
	cameras,
	chatVisible,
	configuration,
	destinationError,
	destinationHint,
	destinationStatus,
	errorCode,
	exposureBias,
	focusExposureLocked,
	hinged,
	imageStabilizationActive,
	linkStats,
	linkStatsFresh,
	message,
	onEditUrl,
	onExitPreview,
	onFocusAt,
	onFlipCamera,
	onOpenInfo,
	onOpenSettings,
	onSelectZoom,
	onSetExposureBias,
	onToggleFocusExposureLock,
	obsControl,
	onToggleMute,
	onToggleOrientation,
	onToggleStream,
	orientationButtonHidden = false,
	qualityFallbackRecommended,
	reconnectStartedAt,
	selectedZoom,
	signedIn,
	state,
	streaming,
	streamUrl,
	streamStartedAt,
	videoBitrateCeilingKbps,
}: StreamCameraControlsProps) {
	const { elapsed, reconnectElapsed } = useStreamClock(
		streamStartedAt,
		reconnectStartedAt,
	);
	const currentCamera = cameras.find(
		({ id }) => id === configuration?.cameraId,
	);
	const imageStabilizationSupported = supportsImageStabilization(
		currentCamera,
		configuration,
	);

	return (
		<View pointerEvents="box-none" style={styles.scrim}>
			{!IS_WEB && configuration ? <FocusSurface onFocusAt={onFocusAt} /> : null}
			<SafeAreaView
				edges={hinged ? HINGED_EDGES : TOP_BOTTOM_EDGES}
				style={styles.controls}
			>
				<View style={styles.topBar}>
					<View style={styles.statusCluster}>
						<StatusPill state={state} />
						<IndicatorPill
							audioMuted={audioMuted}
							audioTier={audioTier}
							bondingMode={bondingMode}
							chatVisible={chatVisible}
							errorCode={errorCode}
							stabilized={
								imageStabilizationSupported && imageStabilizationActive
							}
						/>
					</View>
					<View style={styles.topBarButtons}>
						<SheetButtons
							onOpenInfo={onOpenInfo}
							onOpenSettings={onOpenSettings}
							signedIn={signedIn}
						/>
					</View>
				</View>

				<View style={styles.bottomArea}>
					<ScrollView
						contentContainerStyle={styles.bottomPanel}
						showsVerticalScrollIndicator={false}
						style={styles.detailsScroll}
					>
						<StreamNotices
							audioWarning={audioWarning}
							destinationError={destinationError}
							destinationHint={destinationHint}
							destinationStatus={destinationStatus}
							errorCode={errorCode}
							message={message}
							onOpenSettings={onOpenSettings}
							qualityFallbackRecommended={qualityFallbackRecommended}
						/>
						{configuration ? (
							<FormatLine
								configuration={configuration}
								currentCamera={currentCamera}
								onOpenSettings={onOpenSettings}
							/>
						) : null}
						{state === "live" || state === "reconnecting" ? (
							<Text style={styles.streamDuration}>
								{elapsed ? `Stream ${elapsed}` : "Starting stream"}
								{reconnectElapsed ? ` · Reconnecting ${reconnectElapsed}` : ""}
							</Text>
						) : (
							<Text style={styles.microphoneName}>{activeMicrophoneName}</Text>
						)}
						{!IS_WEB && configuration ? (
							<ExposureControls
								exposureBias={exposureBias}
								focusExposureLocked={focusExposureLocked}
								onSetExposureBias={onSetExposureBias}
								onToggleFocusExposureLock={onToggleFocusExposureLock}
							/>
						) : null}
						<LinkStatsHud
							linkStats={linkStats}
							linkStatsFresh={linkStatsFresh}
							live={state === "live"}
							videoBitrateCeilingKbps={videoBitrateCeilingKbps}
						/>
						{currentCamera && !IS_WEB ? (
							<ZoomControls
								camera={currentCamera}
								disabled={cameraSwitchDisabled}
								onSelectZoom={onSelectZoom}
								selectedZoom={selectedZoom}
							/>
						) : null}
					</ScrollView>
					<View style={styles.mainActions}>
						<CoreTransport
							actionPending={actionPending}
							audioMuted={audioMuted}
							cameraSwitchDisabled={cameraSwitchDisabled}
							cameras={cameras}
							onFlipCamera={onFlipCamera}
							onToggleMute={onToggleMute}
							onToggleStream={onToggleStream}
							state={state}
							streaming={streaming}
							streamUrl={streamUrl}
						/>
						{!IS_WEB && orientationButtonHidden ? (
							<View
								accessibilityElementsHidden
								importantForAccessibility="no-hide-descendants"
								style={styles.roundButtonSpacer}
							/>
						) : null}
						{!IS_WEB && !orientationButtonHidden ? (
							<Pressable
								accessibilityLabel="Change orientation"
								accessibilityRole="button"
								onPress={onToggleOrientation}
								style={({ pressed }) => [
									styles.roundButton,
									pressed && styles.buttonPressed,
								]}
							>
								<Text style={styles.roundButtonIcon}>↻</Text>
							</Pressable>
						) : null}
					</View>
					{signedIn ? <ObsControls control={obsControl} /> : null}
					{streamUrl ? null : (
						<UrlActions
							onEditUrl={onEditUrl}
							onExitPreview={onExitPreview}
							signedIn={signedIn}
						/>
					)}
				</View>
			</SafeAreaView>
		</View>
	);
}
