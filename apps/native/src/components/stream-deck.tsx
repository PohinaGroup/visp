import type { ChatAlert, ChatMessage } from "@VISP/api/chat/contract";
import type { DirectProvider } from "@VISP/api/direct";
import type { ReactElement } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { supportsImageStabilization } from "../lib/camera-settings";
import { visibleChatMessages } from "../lib/chat-model";
import type { PictureFrame } from "../lib/picture-frame";
import { useChatFadeClock } from "../lib/use-chat-fade-clock";
import { AlertBanner } from "./alert-banner";
import { BrbHoldCard } from "./brb-hold-banner";
import { DirectViewerPill } from "./direct-viewer-overlay";
import { ChatMessageRow } from "./floating-chat";
import { LinkStatsHud } from "./link-stats-hud";
import { ObsControls } from "./obs-control-button";
import {
	CoreTransport,
	ExposureControls,
	FocusSurface,
	FormatLine,
	IndicatorPill,
	SheetButtons,
	StatusPill,
	type StreamCameraControlsProps,
	StreamNotices,
	UrlActions,
	useStreamClock,
	ZoomControls,
} from "./stream-camera-controls";
import { streamScreenStyles as styles } from "./stream-screen.styles";

export type StreamDeckProps = StreamCameraControlsProps & {
	/** Providers holding the BRB card; empty while streaming or with no hold. */
	brbHold: { busy: boolean; onEnd: () => void; providers: DirectProvider[] };
	/** The docked chat with its alerts, or null when both are off. */
	chat: ReactElement | null;
	viewers: {
		active: boolean;
		counts: Record<DirectProvider, number | null>;
		providers: DirectProvider[];
	};
};

/**
 * The open Duo's control pane, top to bottom: status strip, link stats and
 * the notices the overlay shows, the chat taking what height is left, and the
 * transport pinned to the bottom. Its pane already sits inside the safe area,
 * so nothing here pads for insets.
 */
export function StreamDeck({
	actionPending,
	audioMuted,
	audioTier,
	audioWarning,
	bondingMode,
	brbHold,
	cameraSwitchDisabled,
	cameras,
	chat,
	chatVisible,
	configuration,
	destinationError,
	destinationHint,
	destinationStatus,
	errorCode,
	exposureBias,
	focusExposureLocked,
	imageStabilizationActive,
	linkStats,
	linkStatsFresh,
	message,
	obsControl,
	onEditUrl,
	onExitPreview,
	onFlipCamera,
	onOpenInfo,
	onOpenSettings,
	onSetExposureBias,
	onToggleFocusExposureLock,
	onToggleMute,
	onToggleStream,
	qualityFallbackRecommended,
	reconnectStartedAt,
	signedIn,
	state,
	streamStartedAt,
	streamUrl,
	streaming,
	videoBitrateCeilingKbps,
	viewers,
}: StreamDeckProps) {
	const { elapsed, reconnectElapsed } = useStreamClock(
		streamStartedAt,
		reconnectStartedAt,
	);
	const currentCamera = cameras.find(
		({ id }) => id === configuration?.cameraId,
	);
	const stabilized =
		supportsImageStabilization(currentCamera, configuration) &&
		imageStabilizationActive;

	return (
		<View style={deckStyles.deck}>
			<View style={deckStyles.strip}>
				<StatusPill state={state} />
				{state === "live" || state === "reconnecting" ? (
					<Text style={styles.streamDuration}>
						{elapsed ? `Stream ${elapsed}` : "Starting stream"}
						{reconnectElapsed ? ` · Reconnecting ${reconnectElapsed}` : ""}
					</Text>
				) : null}
				<IndicatorPill
					audioMuted={audioMuted}
					audioTier={audioTier}
					bondingMode={bondingMode}
					chatVisible={chatVisible}
					errorCode={errorCode}
					stabilized={stabilized}
				/>
				{viewers.active && viewers.providers.length > 0 ? (
					<DirectViewerPill
						counts={viewers.counts}
						providers={viewers.providers}
					/>
				) : null}
			</View>
			<ScrollView
				contentContainerStyle={deckStyles.detailsContent}
				showsVerticalScrollIndicator={false}
				style={deckStyles.details}
			>
				<LinkStatsHud
					linkStats={linkStats}
					linkStatsFresh={linkStatsFresh}
					live={state === "live"}
					videoBitrateCeilingKbps={videoBitrateCeilingKbps}
				/>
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
				{configuration ? (
					<ExposureControls
						exposureBias={exposureBias}
						focusExposureLocked={focusExposureLocked}
						onSetExposureBias={onSetExposureBias}
						onToggleFocusExposureLock={onToggleFocusExposureLock}
					/>
				) : null}
			</ScrollView>
			{/* Without chat this is only the spacer that pins the transport down. */}
			<View style={chat ? deckStyles.chat : deckStyles.spacer}>{chat}</View>
			<View style={deckStyles.transport}>
				{brbHold.providers.length > 0 ? (
					<BrbHoldCard
						busy={brbHold.busy}
						onEnd={brbHold.onEnd}
						providers={brbHold.providers}
					/>
				) : null}
				{signedIn ? <ObsControls control={obsControl} /> : null}
				<View style={deckStyles.transportRow}>
					<CoreTransport
						actionPending={actionPending}
						audioMuted={audioMuted}
						cameraSwitchDisabled={cameraSwitchDisabled}
						cameras={cameras}
						liveButtonStyle={deckStyles.liveButton}
						onFlipCamera={onFlipCamera}
						onToggleMute={onToggleMute}
						onToggleStream={onToggleStream}
						state={state}
						streaming={streaming}
						streamUrl={streamUrl}
					/>
					<SheetButtons
						onOpenInfo={onOpenInfo}
						onOpenSettings={onOpenSettings}
						signedIn={signedIn}
					/>
				</View>
				{streamUrl ? null : (
					<UrlActions
						onEditUrl={onEditUrl}
						onExitPreview={onExitPreview}
						signedIn={signedIn}
					/>
				)}
			</View>
		</View>
	);
}

/**
 * The deck's chat: alerts at the top, then the chat list docked to the
 * bottom of whatever height is left, newest last. Each part is omitted when
 * its preference is off.
 */
export function DeckChat({
	alerts,
	disappearingMessages,
	messages,
}: {
	alerts?: Array<ChatAlert & { receivedAt: number }>;
	disappearingMessages: boolean;
	messages?: Array<ChatMessage & { receivedAt: number }>;
}) {
	return (
		<>
			{alerts ? <AlertBanner alerts={alerts} docked hinged /> : null}
			{messages ? (
				<DockedChatList
					disappearingMessages={disappearingMessages}
					messages={messages}
				/>
			) : null}
		</>
	);
}

function DockedChatList({
	disappearingMessages,
	messages,
}: {
	disappearingMessages: boolean;
	messages: Array<ChatMessage & { receivedAt: number }>;
}) {
	const newestReceivedAt = messages.at(-1)?.receivedAt ?? 0;
	const now = useChatFadeClock(true, disappearingMessages, newestReceivedAt);
	const visible = visibleChatMessages(messages, disappearingMessages, now);
	return (
		<View style={deckStyles.chatList}>
			{visible.map((message) => (
				<ChatMessageRow
					key={`${message.provider}-${message.id}`}
					message={message}
				/>
			))}
		</View>
	);
}

/**
 * What sits on the open Duo's picture: tap to focus and expose, and zoom.
 * Drawn above the pane host at the camera view's own frame, so a tap maps to
 * the same view the native side converts from.
 */
export function PictureControls({
	cameraSwitchDisabled,
	cameras,
	configuration,
	frame,
	onFocusAt,
	onSelectZoom,
	selectedZoom,
}: Pick<
	StreamCameraControlsProps,
	| "cameraSwitchDisabled"
	| "cameras"
	| "configuration"
	| "onFocusAt"
	| "onSelectZoom"
	| "selectedZoom"
> & { frame: PictureFrame }) {
	const currentCamera = cameras.find(
		({ id }) => id === configuration?.cameraId,
	);
	return (
		<View
			pointerEvents="box-none"
			style={[
				deckStyles.picture,
				{
					height: frame.height,
					left: frame.x,
					top: frame.y,
					width: frame.width,
				},
			]}
		>
			{configuration ? <FocusSurface onFocusAt={onFocusAt} /> : null}
			{currentCamera ? (
				<View pointerEvents="box-none" style={deckStyles.pictureZoom}>
					<ZoomControls
						camera={currentCamera}
						disabled={cameraSwitchDisabled}
						onSelectZoom={onSelectZoom}
						selectedZoom={selectedZoom}
					/>
				</View>
			) : null}
		</View>
	);
}

const deckStyles = StyleSheet.create({
	chat: {
		flexBasis: 0,
		flexGrow: 1,
		flexShrink: 1,
		gap: 8,
		minHeight: 72,
	},
	chatList: {
		flex: 1,
		gap: 6,
		justifyContent: "flex-end",
		overflow: "hidden",
	},
	deck: {
		backgroundColor: "#07090d",
		flex: 1,
		gap: 12,
		padding: 12,
	},
	details: { flexGrow: 0, flexShrink: 1 },
	detailsContent: { alignItems: "center", gap: 10 },
	// Narrower than the overlay's 164 so flip, mute and go live share one line
	// in the narrowest deck the split gives (300 pt).
	liveButton: { minWidth: 136 },
	picture: { position: "absolute" },
	pictureZoom: { bottom: 16, left: 0, position: "absolute", right: 0 },
	spacer: { flexGrow: 1 },
	strip: {
		alignItems: "center",
		flexDirection: "row",
		flexWrap: "wrap",
		gap: 8,
	},
	transport: { alignItems: "center", gap: 10 },
	transportRow: {
		alignItems: "center",
		flexDirection: "row",
		flexWrap: "wrap",
		gap: 12,
		justifyContent: "center",
	},
});
