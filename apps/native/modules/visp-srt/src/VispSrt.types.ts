import type { LinkMetrics, SrtCongestionMetrics } from "@VISP/api/link-stats";
import type { ColorValue, StyleProp, ViewStyle } from "react-native";

export type StreamState =
	| "idle"
	| "preparing"
	| "connecting"
	| "live"
	| "reconnecting"
	| "stopping"
	| "error";

export type StreamStateEvent = {
	attempt?: number;
	code?: string;
	message?: string;
	state: StreamState;
};

export type BondingMode = "off" | "srtla" | "broadcast" | "backup";
export type LinkTransport = "wifi" | "cellular";
export type BondedLinkStats = {
	bitrateKbps: number;
	id: string;
	packetLossPct: number;
	rttMs: number;
	state: string;
	transport: LinkTransport;
};

/** Peak microphone level, 0 (silence) to 1 (full scale). */
export type AudioLevelEvent = {
	level: number;
};

/** Live outbound link / ABR sample (~1 Hz while publishing). */
export type StreamStatsEvent = LinkMetrics &
	SrtCongestionMetrics & {
		droppedVideoFrames?: number;
		encodedFps?: number;
		links?: BondedLinkStats[];
	};

export type VideoFormatCapability = {
	fps: number[];
	height: number;
	stabilizationFps: number[];
	width: number;
};

export type CameraCapability = {
	formats: VideoFormatCapability[];
	id: string;
	name: string;
	zoomLevels: number[];
};

export type AudioInputCapability = {
	id: string;
	name: string;
};

export type AudioOutputCapability = {
	id: string;
	name: string;
};

/** Whether the system can show the Duo's outer screen now. iOS only. */
export type OuterScreenAvailabilityEvent = {
	available: boolean;
};

export type VispRoutePickerProps = {
	accessibilityLabel?: string;
	activeTintColor?: ColorValue;
	style?: StyleProp<ViewStyle>;
	tintColor?: ColorValue;
};

export type VideoConfiguration = {
	cameraId: CameraCapability["id"];
	fps: number;
	height: number;
	width: number;
};

export type VideoCapabilities = {
	audioInputs: AudioInputCapability[];
	cameras: CameraCapability[];
	selectedAudioInputId: string;
	selectedZoom: number;
	selected: VideoConfiguration;
};

export type ChatOverlayCorner =
	| "top-left"
	| "top-right"
	| "bottom-left"
	| "bottom-right";

export type ChatOverlayMessage = {
	id: string;
	provider: "twitch" | "kick" | "youtube";
	sentAt: string;
	sender: {
		id: string;
		name: string;
		color: string;
		badges: Array<{ type: string; label: string; url?: string }>;
	};
	fragments: Array<
		| { type: "text"; text: string }
		| { type: "emote"; text: string; url: string }
	>;
	opacity?: number;
};

/** The output's orientation, named like AVCaptureVideoOrientation (port side). */
export type CaptureOrientation =
	| "portrait"
	| "portraitUpsideDown"
	| "landscapeLeft"
	| "landscapeRight";

export type VispSrtViewRef = {
	configure(
		cameraId: CameraCapability["id"],
		width: number,
		height: number,
		fps: number,
		maxVideoBitrateKbps: number,
		bondingMode?: BondingMode,
	): Promise<void>;
	configureAudioInput(audioInputId: string): Promise<void>;
	setAudioIsolation(
		mode: "off" | "native" | "better",
		serverUrl?: string,
		authCookie?: string,
	): Promise<void>;
	switchCamera(cameraId: CameraCapability["id"]): Promise<void>;
	setImageStabilization(enabled: boolean): Promise<void>;
	setMuted(muted: boolean): Promise<void>;
	setFocusPoint(x: number, y: number): Promise<void>;
	setFocusExposureLocked(locked: boolean): Promise<void>;
	setExposureBias(bias: number): Promise<void>;
	setVideoBitrate(bitrateKbps: number): Promise<void>;
	setZoom(level: number): Promise<void>;
	getCapabilities(): Promise<VideoCapabilities>;
	prepare(): Promise<boolean>;
	updateChatOverlay(
		messages: ChatOverlayMessage[],
		corner: ChatOverlayCorner,
	): Promise<void>;
	clearChatOverlay(): Promise<void>;
	updateCaptionsOverlay(text: string): Promise<void>;
	clearCaptionsOverlay(): Promise<void>;
	/** Burns the VISP mark into the outgoing video (free plan). */
	setWatermark(visible: boolean): Promise<void>;
	startLiveCaptions(
		language: string,
		better: boolean,
		wsUrl?: string,
	): Promise<boolean>;
	stopLiveCaptions(): Promise<void>;
	start(url: string): Promise<void>;
	stop(): Promise<void>;
	/**
	 * iOS only (absent on Android and web). The orientation the stream is locked
	 * to while live, or the one start() would lock to now. Reads state only.
	 */
	getCaptureOrientation?(): Promise<CaptureOrientation | null>;
};

export type VispSrtViewProps = {
	hinged?: boolean;
	onAudioLevel?: (event: { nativeEvent: AudioLevelEvent }) => void;
	onStateChange?: (event: { nativeEvent: StreamStateEvent }) => void;
	onStats?: (event: { nativeEvent: StreamStatsEvent }) => void;
	/**
	 * iOS, hinge devices only. The stream's shape: "auto" (absent) follows how
	 * the cameras are held; "portrait" and "landscape" force 9:16 or 16:9 by
	 * centre-cropping the camera frame. Ignored without a hinge and while live.
	 */
	outputShape?: "auto" | "portrait" | "landscape";
	/**
	 * iOS. True letterboxes the preview (aspect fit), false or absent fills the
	 * view (aspect fill). Display only; a tap-to-focus point follows it.
	 */
	previewFit?: boolean;
	style?: StyleProp<ViewStyle>;
};
