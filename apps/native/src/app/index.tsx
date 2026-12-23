import type { DirectProvider } from "@VISP/api/direct";
import { videoBitrateCeilingKbps } from "@VISP/api/link-stats";
import type * as ScreenOrientation from "expo-screen-orientation";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	ActivityIndicator,
	Alert,
	AppState,
	type AppStateStatus,
	StyleSheet,
	Text,
	useWindowDimensions,
	View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type {
	AudioInputCapability,
	AudioLevelEvent,
	BondingMode,
	CameraCapability,
	CaptureOrientation,
	StreamState,
	StreamStateEvent,
	VideoConfiguration,
	VispSrtViewRef,
} from "../../modules/visp-srt";
import { VispSrtView } from "../../modules/visp-srt";
import { AlertBanner } from "../components/alert-banner";
import {
	BrbHoldBanner,
	useBrbHoldPolling,
} from "../components/brb-hold-banner";
import {
	DirectViewerOverlay,
	useDirectViewerCounts,
} from "../components/direct-viewer-overlay";
import { EmbeddedChatOverlayBridge } from "../components/embedded-chat-overlay-bridge";
import { FloatingChatLayer } from "../components/floating-chat-layer";
import {
	PocketCollapseButton,
	PocketControls,
} from "../components/pocket-controls";
import {
	StreamCameraControls,
	type StreamCameraControlsProps,
} from "../components/stream-camera-controls";
import {
	DeckChat,
	PictureControls,
	StreamDeck,
} from "../components/stream-deck";
import { StreamInfoSheet } from "../components/stream-info-sheet";
import { StreamPanes } from "../components/stream-panes";
import { streamScreenStyles as styles } from "../components/stream-screen.styles";
import {
	brbHoldingProviders,
	directFailureSummary,
	directStateSummary,
} from "../components/stream-settings-direct-section";
import { StreamSettingsSheet } from "../components/stream-settings-sheet";
import {
	type SignInProvider,
	StreamDestinationEditor,
	StreamLoading,
	StreamSignIn,
} from "../components/stream-setup";
import { appleIdToken, isAppleCancellation } from "../lib/apple-sign-in";
import { type AudioTier, audioTierForLevel } from "../lib/audio-level";
import { apiClient, authCallbackURL, authClient } from "../lib/backend";
import {
	hasSeenBondingWarning,
	loadBondingMode,
	markBondingWarningSeen,
	saveBondingMode,
} from "../lib/bonding-preferences";
import {
	loadImageStabilizationPreference,
	saveImageStabilizationPreference,
} from "../lib/camera-preferences";
import {
	configurationForCamera,
	configurationForLiveCamera,
	defaultZoomLevel,
} from "../lib/camera-settings";
import { setChatSpeechAudioOwner } from "../lib/chat-speech";
import {
	configureVideoCapture,
	resolvePublishPathId,
} from "../lib/configure-video-capture";
import { useHingeDevice } from "../lib/hinge";
import { isHingeOpen, showOrientationButton } from "../lib/hinge-state";
import { useLiveChat } from "../lib/live-chat";
import { lowLatencyStreamUrl } from "../lib/low-latency";
import { obsControlEnabled } from "../lib/obs-control-enabled";
import {
	lockGoLiveOrientation,
	restoreOrientationLockAfterStop,
	rotateOrientationLock,
	syncHingeLock,
} from "../lib/orientation-lock";
import {
	effectiveOutputShape,
	nextOutputShape,
	type OutputShape,
} from "../lib/output-shape";
import { keepPaneSize, pictureFrame } from "../lib/picture-frame";
import { IS_WEB } from "../lib/platform";
import {
	pickPocketView,
	pickStreamControls,
	pickStreamLayout,
} from "../lib/stream-layout";
import { isPublishing, isStreamSession } from "../lib/stream-state";
import {
	deleteStreamUrl,
	saveStreamUrl,
	streamOwnerId,
	validateStreamUrl,
} from "../lib/stream-url";
import {
	emptySavedStudioNeedsWarning,
	emptyStudioWarningDecision,
} from "../lib/studio-link";
import { useAfterMount } from "../lib/use-after-mount";
import { useFirstLiveTracking } from "../lib/use-first-live-tracking";
import { useLinkStatsReporter } from "../lib/use-link-stats-reporter";
import { useObsControl } from "../lib/use-obs-control";
import { useOuterScreen } from "../lib/use-outer-screen";
import { useStreamAccount } from "../lib/use-stream-account";
import { useStreamSettingsModel } from "../lib/use-stream-settings-model";
import { useStreamSpeechFeatures } from "../lib/use-stream-speech-features";
import { useWatchSnapshotSync } from "../lib/use-watch-snapshot-sync";
import { useWatermark } from "../lib/use-watermark";

const afterPaint = () =>
	new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

type StopChoice = "cancel" | "card" | "end";

/**
 * ponytail: the web build keeps the plain confirm and always ends the
 * broadcast — the dashboard is a tab away there, and stacking two confirms
 * reads worse than it helps. Give it the three-way prompt if the web app ever
 * ships as someone's only surface.
 */
function confirmStop(holdPossible: boolean): Promise<StopChoice> {
	if (IS_WEB) {
		return Promise.resolve(
			globalThis.confirm("Are you sure?") ? "end" : "cancel",
		);
	}
	if (!holdPossible) {
		return new Promise((resolve) => {
			Alert.alert("Are you sure?", undefined, [
				{ onPress: () => resolve("cancel"), style: "cancel", text: "Cancel" },
				{ onPress: () => resolve("end"), style: "destructive", text: "Stop" },
			]);
		});
	}
	return new Promise((resolve) => {
		Alert.alert(
			"Stop streaming?",
			"Your BRB card can hold the broadcast open until you come back.",
			[
				{ onPress: () => resolve("cancel"), style: "cancel", text: "Cancel" },
				{ onPress: () => resolve("card"), text: "Show BRB card" },
				{
					onPress: () => resolve("end"),
					style: "destructive",
					text: "End broadcast",
				},
			],
		);
	});
}

function confirmEmptyStudio(): Promise<"cancel" | "continue" | "dismiss"> {
	if (IS_WEB) {
		return new Promise((resolve) => {
			const dialog = document.createElement("dialog");
			const title = document.createElement("h2");
			const description = document.createElement("p");
			const form = document.createElement("form");
			title.id = "empty-studio-title";
			title.textContent = "Empty Cloud Studio";
			description.textContent =
				"Your studio has no sources yet. Go live anyway?";
			form.method = "dialog";
			for (const [value, text] of [
				["cancel", "Cancel"],
				["continue", "Continue"],
				["dismiss", "Don't ask again"],
			] as const) {
				const button = document.createElement("button");
				button.value = value;
				button.textContent = text;
				form.append(button);
			}
			dialog.setAttribute("aria-labelledby", title.id);
			dialog.append(title, description, form);
			dialog.addEventListener(
				"close",
				() => {
					const choice = dialog.returnValue;
					dialog.remove();
					resolve(
						choice === "continue" || choice === "dismiss" ? choice : "cancel",
					);
				},
				{ once: true },
			);
			document.body.append(dialog);
			dialog.showModal();
		});
	}
	return new Promise((resolve) =>
		Alert.alert(
			"Empty Cloud Studio",
			"Your studio has no sources yet. Go live anyway?",
			[
				{ onPress: () => resolve("cancel"), style: "cancel", text: "Cancel" },
				{ onPress: () => resolve("continue"), text: "Go live" },
				{ onPress: () => resolve("dismiss"), text: "Don't ask again" },
			],
		),
	);
}

function confirmHandover(message: string) {
	const label = /^Stop (.+) before going live/.exec(message)?.[1];
	if (!label) return Promise.resolve(false);
	if (IS_WEB)
		return Promise.resolve(globalThis.confirm(`Take over from ${label}?`));
	return new Promise<boolean>((resolve) =>
		Alert.alert(`Take over from ${label}?`, undefined, [
			{ text: "Cancel", style: "cancel", onPress: () => resolve(false) },
			{ text: "Take over", onPress: () => resolve(true) },
		]),
	);
}

export default function Index() {
	const window = useWindowDimensions();
	const { hinged, status: hingeStatus } = useHingeDevice();
	const orientationButtonHidden = !showOrientationButton(hinged, hingeStatus);
	// The app holds an interface lock only while a hinge device is closed. The
	// lock wanted on the outer display is kept here while the hinge is open.
	const hingeOpen = hinged && isHingeOpen(hingeStatus);
	const hingeOpenRef = useRef(hingeOpen);
	hingeOpenRef.current = hingeOpen;
	const wantedLock = useRef<ScreenOrientation.OrientationLock | undefined>(
		undefined,
	);
	useEffect(() => {
		if (!hinged) return;
		void syncHingeLock(hingeOpen, wantedLock.current);
	}, [hinged, hingeOpen]);
	const insets = useSafeAreaInsets();
	const cameraRef = useRef<VispSrtViewRef>(null);
	const [cameraNode, setCameraNode] = useState<VispSrtViewRef | null>(null);
	const attachCamera = useCallback((node: VispSrtViewRef | null) => {
		cameraRef.current = node;
		setCameraNode(node);
	}, []);
	const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const lastAudibleAt = useRef(Date.now());
	const clippingSince = useRef<number | undefined>(undefined);
	const { data: session, isPending: sessionPending } = authClient.useSession();
	const userId = session?.user.id;
	const streamOwner = streamOwnerId(userId);
	const [appState, setAppState] = useState<AppStateStatus>(
		(AppState.currentState as AppStateStatus | null | undefined) ?? "active",
	);
	const [audioTier, setAudioTier] = useState<AudioTier>(0);
	const [audioMuted, setAudioMuted] = useState(false);
	const [audioWarning, setAudioWarning] = useState<string>();
	const [exposureBias, setExposureBias] = useState(0);
	const [focusExposureLocked, setFocusExposureLocked] = useState(false);
	const [bondingMode, setBondingMode] = useState<BondingMode>();
	const [audioInputs, setAudioInputs] = useState<AudioInputCapability[]>([]);
	const [cameras, setCameras] = useState<CameraCapability[]>([]);
	const [configuration, setConfiguration] = useState<VideoConfiguration>();
	const [draft, setDraft] = useState("");
	const [editing, setEditing] = useState(false);
	const [errorCode, setErrorCode] = useState<string>();
	const [imageStabilizationEnabled, setImageStabilizationEnabled] =
		useState<boolean>();
	const [message, setMessage] = useState<string>();
	const [liveStartedAt, setLiveStartedAt] = useState<number>();
	const [previewing, setPreviewing] = useState(false);
	// A manual-URL user is never routed back to the sign-in screen on its own:
	// having a destination is exactly what keeps them out of it. Settings asks.
	const [promptSignIn, setPromptSignIn] = useState(false);
	// Camera bring-up takes seconds and paints nothing but a black preview, so the
	// controls look frozen. Cover them until prepare() settles (success or failure).
	const [starting, setStarting] = useState(true);
	const [settingsOpen, setSettingsOpen] = useState(false);
	const [streamInfoOpen, setStreamInfoOpen] = useState(false);
	const [selectedAudioInputId, setSelectedAudioInputId] = useState("default");
	const [selectedZoom, setSelectedZoom] = useState(1);
	const [signingIn, setSigningIn] = useState<SignInProvider>();
	const [state, setState] = useState<StreamState>("idle");
	const layout = pickStreamLayout({
		hinged,
		hingeStatus,
		windowWidth: window.width,
		inSession: isStreamSession(state),
	});
	const panes = layout === "panes";
	// The picture pane's size from its own layout. Cleared on leaving the
	// panes, so a return never starts from a stale frame. A pose change inside
	// the panes keeps it: the old size shows for a moment and the pane's next
	// layout event replaces it, where clearing it could leave the overlay up
	// if that event came before the window size changed.
	const [picturePaneSize, setPicturePaneSize] = useState<{
		height: number;
		width: number;
	} | null>(null);
	if (!panes && picturePaneSize) setPicturePaneSize(null);
	const reportPictureSize = useCallback(
		(size: { height: number; width: number }) =>
			setPicturePaneSize((current) => keepPaneSize(current, size)),
		[],
	);
	// Folded and live: the reduced controls. Collapses on leaving the pocket
	// layout, so the next fold starts reduced.
	const [pocketExpanded, setPocketExpanded] = useState(false);
	if (layout !== "pocket" && pocketExpanded) setPocketExpanded(false);
	const pocketView = pickPocketView(layout, pocketExpanded);
	// The open Duo's stream shape. Kept across folds; sent only in the panes.
	const [outputShape, setOutputShape] = useState<OutputShape>("auto");
	// The shape the session started with: what the native view locked at start
	// and what the deck labels, in every layout, until the session ends.
	const [sessionShape, setSessionShape] = useState<OutputShape>();
	const sawSession = useRef(false);
	// The capture orientation the go-live lock was taken from, for the stop.
	const goLiveLockedFrom = useRef<CaptureOrientation | undefined>(undefined);
	const [preflighting, setPreflighting] = useState(false);
	const [reconnectAttempt, setReconnectAttempt] = useState<number>();
	const [reconnectStartedAt, setReconnectStartedAt] = useState<number>();
	const [toast, setToast] = useState<{ spinning: boolean; text: string }>();
	const showToast = useCallback((text: string, spinning = false) => {
		clearTimeout(toastTimer.current);
		setToast({ spinning, text });
		if (!spinning) {
			toastTimer.current = setTimeout(() => setToast(undefined), 2500);
		}
	}, []);
	const streamAccount = useStreamAccount({
		sessionPending,
		setMessage,
		showToast,
		userId,
	});
	const {
		awaitingAutoProvision,
		brb,
		chatBusy,
		chatConnections,
		chatPreferences,
		endBrb,
		installationId,
		linkChannelProvider,
		provisionDestination,
		provisioning,
		publishDevices,
		refreshChatConnections,
		refreshDirectOutputs,
		refreshPublishDevices,
		setStreamUrl,
		streamUrl,
		updateChatPreferences,
	} = streamAccount;
	const orientation = window.width > window.height ? "landscape" : "portrait";
	const settingsDisabled =
		preflighting || state === "preparing" || isStreamSession(state);
	// No linked and enabled provider means no messages, so the overlay stays off
	// regardless of the stored preference.
	const chatEnabled = chatConnections.some(
		(connection) => connection.linked && connection.enabled,
	);
	const chatOverlayMode = chatEnabled ? chatPreferences.mode : "hidden";
	const cameraSwitchDisabled =
		state === "preparing" ||
		state === "stopping" ||
		(IS_WEB && isStreamSession(state));
	const publishPathId = useMemo(
		() => resolvePublishPathId(streamUrl ?? undefined, publishDevices),
		[publishDevices, streamUrl],
	);
	const publishPath = publishDevices.find(({ id }) => id === publishPathId);
	// Low-latency OBS mode is a server-side device setting, so OBS reads it too.
	// It always sends on one link: bonding needs retransmit headroom.
	const lowLatency = !IS_WEB && Boolean(publishPath?.lowLatency);
	const effectiveBondingMode: BondingMode = lowLatency
		? "off"
		: (bondingMode ?? "off");
	const directProviders = useMemo(() => {
		const providers: DirectProvider[] = [];
		if (publishPath?.directTwitch) providers.push("twitch");
		if (publishPath?.directKick) providers.push("kick");
		if (publishPath?.directYoutube) providers.push("youtube");
		return providers;
	}, [
		publishPath?.directKick,
		publishPath?.directTwitch,
		publishPath?.directYoutube,
	]);
	const viewerActive = appState === "active" && isPublishing(state);
	const viewerCounts = useDirectViewerCounts(viewerActive, directProviders);
	const directContribution = Boolean(directProviders.length);
	const directPath = streamAccount.directOutputs?.paths.find(
		({ id }) => id === publishPathId,
	);
	// A signed-in phone streams to the relay and nowhere else until a platform is
	// added. Most first sessions ended within a minute with nothing telling the
	// user why their channel stayed offline.
	const directOutputs = streamAccount.directOutputs;
	const noPlatformOutput = Boolean(
		directOutputs &&
			!directContribution &&
			directOutputs.destinations.length === 0 &&
			directOutputs.customOutputs.length === 0,
	);
	const holdingProviders = useMemo(
		() => (directPath ? brbHoldingProviders(directPath) : []),
		[directPath],
	);
	// A hold can only appear once this device has stopped, and it has to be
	// visible until it is ended — so watch for one exactly while idle.
	useBrbHoldPolling(
		appState === "active" &&
			!isStreamSession(state) &&
			Boolean(userId) &&
			(holdingProviders.length > 0 ||
				Boolean(streamAccount.brb?.enabled && directProviders.length > 0)),
		refreshDirectOutputs,
	);
	const refreshDirectStatus = useCallback(
		() => refreshDirectOutputs({ includeSnapshots: false }),
		[refreshDirectOutputs],
	);
	useFirstLiveTracking(
		isStreamSession(state) && directProviders.length > 0,
		publishPathId,
		directPath,
		refreshDirectStatus,
	);
	const contributionMode = directContribution ? "direct" : "full";
	const videoBitrateCeiling = useMemo(
		() =>
			configuration
				? videoBitrateCeilingKbps(
						configuration.width,
						configuration.height,
						configuration.fps,
						contributionMode,
					)
				: undefined,
		[configuration, contributionMode],
	);
	const speechFeatures = useStreamSpeechFeatures(cameraNode, {
		appState,
		chatPreferences,
		configuration,
		onSpeechError: showToast,
		state,
		userId,
	});
	const {
		clearLinkStats,
		linkStats,
		linkStatsFresh,
		onStats: onStatsRaw,
		qualityFallbackRecommended,
	} = useLinkStatsReporter({
		live: state === "live",
		pathId: publishPathId,
		setVideoBitrate: IS_WEB
			? undefined
			: (bitrateKbps) => cameraRef.current?.setVideoBitrate(bitrateKbps),
		userId,
		videoBitrateCeilingKbps: videoBitrateCeiling,
	});
	const liveChat = useLiveChat(
		userId,
		appState === "active",
		speechFeatures.speech.onMessage,
		speechFeatures.speech.onAlert,
	);

	useEffect(() => {
		const captureOwnsAudio = Boolean(
			cameraNode && configuration && appState === "active",
		);
		setChatSpeechAudioOwner(captureOwnsAudio ? "capture" : "playback");
	}, [appState, cameraNode, configuration]);

	// The native side re-applies the mark after every prepare(), so only the
	// node and the plan answer matter here.
	const watermark = useWatermark(userId);
	useEffect(() => {
		void cameraNode?.setWatermark(watermark).catch(() => undefined);
	}, [cameraNode, watermark]);

	const watchViewers = useMemo(
		() =>
			directProviders.map((provider) => ({
				provider,
				count: viewerCounts[provider],
			})),
		[directProviders, viewerCounts],
	);

	// Above every early return and layout: the OBS poll, scene sheet and Watch
	// command listener must outlive the control tree. `enabled` is the condition
	// under which that tree rendered ObsControls.
	const obsControl = useObsControl({
		enabled: obsControlEnabled({
			awaitingAutoProvision,
			bondingModeReady: bondingMode !== undefined,
			editing,
			imageStabilizationReady: imageStabilizationEnabled !== undefined,
			previewing,
			provisioning,
			sessionPending,
			signedIn: Boolean(session),
			streamUrl,
		}),
		onError: showToast,
	});

	const outerScreen = useOuterScreen();

	useWatchSnapshotSync({
		audioTier,
		chatHidden: chatOverlayMode === "hidden",
		configuration,
		liveStartedAt,
		message,
		messages: liveChat.recentMessages,
		obs: session ? obsControl.status : undefined,
		reconnectAttempt,
		state,
		statuses: liveChat.statuses,
		viewers: watchViewers,
	});

	const prepare = useCallback(async () => {
		if (imageStabilizationEnabled === undefined) {
			return;
		}
		setStarting(true);
		try {
			await cameraRef.current?.setImageStabilization(imageStabilizationEnabled);
			const requestedPermissions = await cameraRef.current?.prepare();
			const capabilities = await cameraRef.current?.getCapabilities();
			if (capabilities) {
				const selected = capabilities.selected;
				await configureVideoCapture(
					cameraRef.current,
					selected,
					contributionMode,
					effectiveBondingMode,
				);
				setAudioInputs(capabilities.audioInputs);
				setCameras(capabilities.cameras);
				setConfiguration(selected);
				setSelectedAudioInputId(capabilities.selectedAudioInputId);
				setSelectedZoom(capabilities.selectedZoom);
				if (requestedPermissions) {
					setSettingsOpen(true);
				}
			}
		} catch {
			// The native module emits a sanitized error with the correct cause.
		} finally {
			setStarting(false);
		}
	}, [contributionMode, imageStabilizationEnabled, effectiveBondingMode]);

	const prepareRef = useRef(prepare);
	useEffect(() => {
		prepareRef.current = prepare;
	});

	useEffect(() => {
		void refreshDirectOutputs().catch(() => undefined);
	}, [refreshDirectOutputs]);

	useEffect(() => {
		loadImageStabilizationPreference()
			.then(setImageStabilizationEnabled)
			.catch(() => setImageStabilizationEnabled(true));
	}, []);

	useEffect(() => {
		loadBondingMode()
			.then(setBondingMode)
			.catch(() => setBondingMode("off"));
	}, []);

	// Prepare per native view instance, not per render state: any full-screen loader
	// (session refetch, destination reload) unmounts VispSrtView and mounts a fresh,
	// unprepared one, and re-preparing on unrelated state churn races the in-flight
	// prepare and leaves the capture session torn down.
	useEffect(() => {
		if (cameraNode && appState === "active") {
			const frame = requestAnimationFrame(() => void prepareRef.current());
			return () => cancelAnimationFrame(frame);
		}
	}, [appState, cameraNode]);

	useEffect(() => {
		const subscription = AppState.addEventListener("change", (nextState) => {
			setAppState(nextState);
		});
		return () => subscription.remove();
	}, []);

	useEffect(() => () => clearTimeout(toastTimer.current), []);

	const onAudioLevelRaw = useCallback(
		({ nativeEvent }: { nativeEvent: AudioLevelEvent }) => {
			const now = Date.now();
			if (nativeEvent.level >= 0.02) {
				lastAudibleAt.current = now;
				setAudioWarning((warning) =>
					warning === "No microphone signal" ? undefined : warning,
				);
			}
			if (nativeEvent.level >= 0.98) {
				clippingSince.current ??= now;
				if (now - clippingSince.current >= 2_000) {
					setAudioWarning("Microphone may be clipping");
				}
			} else {
				clippingSince.current = undefined;
			}
			setAudioTier(audioTierForLevel(nativeEvent.level));
		},
		[],
	);

	useEffect(() => {
		if (state !== "live" || audioMuted) {
			setAudioWarning(undefined);
			lastAudibleAt.current = Date.now();
			return;
		}
		const interval = setInterval(() => {
			if (Date.now() - lastAudibleAt.current >= 15_000) {
				setAudioWarning("No microphone signal");
			}
		}, 1_000);
		return () => clearInterval(interval);
	}, [audioMuted, state]);

	useEffect(() => {
		if (state !== "live" || selectedAudioInputId === "default") return;
		let cancelled = false;
		const checkInput = async () => {
			const capabilities = await cameraRef.current
				?.getCapabilities()
				.catch(() => undefined);
			if (
				!cancelled &&
				capabilities &&
				!capabilities.audioInputs.some(({ id }) => id === selectedAudioInputId)
			) {
				setAudioWarning(
					"Selected microphone disconnected. The phone may have switched audio routes.",
				);
			}
		};
		void checkInput();
		const interval = setInterval(() => void checkInput(), 5_000);
		return () => {
			cancelled = true;
			clearInterval(interval);
		};
	}, [selectedAudioInputId, state]);

	const onStateChangeRaw = useCallback(
		({ nativeEvent }: { nativeEvent: StreamStateEvent }) => {
			setState(nativeEvent.state);
			if (isStreamSession(nativeEvent.state)) {
				sawSession.current = true;
			} else if (sawSession.current) {
				sawSession.current = false;
				setSessionShape(undefined);
			}
			setErrorCode(nativeEvent.code);
			setReconnectAttempt(
				nativeEvent.state === "reconnecting" ? nativeEvent.attempt : undefined,
			);
			setReconnectStartedAt((current) =>
				nativeEvent.state === "reconnecting"
					? (current ?? Date.now())
					: undefined,
			);
			setLiveStartedAt((current) => {
				if (nativeEvent.state === "live") return current ?? Date.now();
				if (
					nativeEvent.state === "reconnecting" ||
					nativeEvent.state === "stopping"
				)
					return current;
				return undefined;
			});
			if (!isStreamSession(nativeEvent.state)) {
				setAudioTier(0);
				clearLinkStats();
			}
			if (nativeEvent.code === "link-degraded") {
				showToast("Network bonding is running on one link");
			} else if (nativeEvent.code === "links-restored") {
				showToast("Both bonded network links are active");
			} else if (nativeEvent.state === "live") {
				showToast(
					"Relay connected. Direct destinations report live separately.",
				);
			} else if (nativeEvent.state === "error") {
				setToast(undefined);
			}
			setMessage(
				nativeEvent.state === "reconnecting" && nativeEvent.attempt
					? `Reconnect attempt ${nativeEvent.attempt}`
					: nativeEvent.message,
			);
		},
		[clearLinkStats, showToast],
	);
	const onAudioLevel = useAfterMount(onAudioLevelRaw);
	const onStateChange = useAfterMount(onStateChangeRaw);
	const onStats = useAfterMount(onStatsRaw);

	const save = useCallback(async () => {
		try {
			const value = validateStreamUrl(draft);
			await saveStreamUrl(value, streamOwner);
			setStreamUrl(value);
			setDraft("");
			setEditing(false);
			setErrorCode(undefined);
			setMessage(undefined);
		} catch (error) {
			setMessage(
				error instanceof Error ? error.message : "The URL could not be saved.",
			);
		}
	}, [draft, setStreamUrl, streamOwner]);

	const signIn = useCallback(async (provider: SignInProvider) => {
		setSigningIn(provider);
		setMessage(undefined);
		try {
			// Apple never opens a browser: the identity token is verified inline, so
			// this result is the whole answer and the probe below does not apply.
			if (provider === "apple") {
				const { error } = await authClient.signIn.social({
					idToken: await appleIdToken(),
					provider,
				});
				if (error) setMessage(error.message ?? "Apple sign-in failed.");
				return;
			}
			const result =
				provider !== "kick"
					? await authClient.signIn.social({
							callbackURL: authCallbackURL(),
							errorCallbackURL: authCallbackURL(),
							provider,
						})
					: await authClient.signIn.social({
							callbackURL: authCallbackURL(),
							errorCallbackURL: authCallbackURL(),
							provider: provider,
						});
			if (result.error) {
				setMessage(result.error.message ?? `${provider} sign-in failed.`);
				return;
			}
			// A failed OAuth callback resolves this promise like a success: the
			// server redirects to errorCallbackURL and iOS hands that URL to the
			// auth session, not to the app, so the reason never reaches us. No
			// session after the browser closes is the only signal we get.
			const { data: signedIn } = await authClient.getSession();
			if (!signedIn) {
				setMessage(
					"Sign-in did not complete. If you already have a VISP account, sign in with the provider you used first, then connect this one from settings.",
				);
			}
		} catch (error) {
			if (isAppleCancellation(error)) return;
			setMessage(`${provider} sign-in failed.`);
		} finally {
			setSigningIn(undefined);
		}
	}, []);

	const confirmBondingDataUse = useCallback(async () => {
		if (
			IS_WEB ||
			effectiveBondingMode !== "broadcast" ||
			(await hasSeenBondingWarning())
		) {
			return true;
		}
		return new Promise<boolean>((resolve) => {
			Alert.alert(
				"Use Wi-Fi and cellular together?",
				"Network bonding sends the stream over both connections and can roughly double mobile data use.",
				[
					{ onPress: () => resolve(false), style: "cancel", text: "Cancel" },
					{
						onPress: () => {
							void markBondingWarningSeen();
							resolve(true);
						},
						text: "Go live",
					},
				],
			);
		});
	}, [effectiveBondingMode]);

	const toggleStream = useCallback(async () => {
		if (!streamUrl) {
			const reason =
				"To start streaming you need to either fill in the SRT URL or connect a streaming platform in Settings.";
			if (IS_WEB) globalThis.alert(reason);
			else Alert.alert("No destination yet", reason);
			return;
		}
		setMessage(undefined);
		let restoreOrientationOnFailure = false;
		try {
			if (isStreamSession(state)) {
				// With BRB armed, stopping is two intentions wearing one button: a
				// break, or the end of the stream. Only the person pressing it knows.
				const holdPossible = Boolean(
					brb?.enabled && directProviders.length > 0 && publishPathId,
				);
				const choice = await confirmStop(holdPossible);
				if (choice === "cancel") return;
				setToast(undefined);
				await cameraRef.current?.stop();
				wantedLock.current = (
					await restoreOrientationLockAfterStop(
						goLiveLockedFrom.current,
						hingeOpenRef.current,
					)
				).wanted;
				goLiveLockedFrom.current = undefined;
				setSessionShape(undefined);
				if (choice === "end" && holdPossible && publishPathId) {
					await endBrb(publishPathId);
				}
			} else {
				if (userId && publishPathId) {
					try {
						const currentStudio = await apiClient.studio.get.query();
						if (
							emptySavedStudioNeedsWarning(
								currentStudio.settings.mode,
								currentStudio.graph,
								currentStudio.settings.emptyWarningDismissed,
							)
						) {
							const choice = await confirmEmptyStudio();
							const decision = emptyStudioWarningDecision(choice);
							if (!decision.continue) return;
							if (decision.dismiss) {
								await apiClient.studio.emptyWarning.mutate({ dismissed: true });
							}
						}
					} catch {
						// New native clients remain publish-compatible with older servers.
					}
				}
				if (!(await confirmBondingDataUse())) return;
				showToast("Connecting to relay service…", true);
				setPreflighting(true);
				let prepared = null;
				if (userId && publishPathId) {
					try {
						prepared = await apiClient.direct.prepare.mutate({
							pathId: publishPathId,
						});
					} catch (error) {
						if (
							!(error instanceof Error) ||
							!(await confirmHandover(error.message))
						) {
							throw error;
						}
						prepared = await apiClient.direct.prepare.mutate({
							pathId: publishPathId,
							handover: true,
						});
					}
				}
				if (configuration) {
					await configureVideoCapture(
						cameraRef.current,
						configuration,
						prepared?.contributionMode ?? contributionMode,
						effectiveBondingMode,
					);
				}
				let startUrl = streamUrl;
				if (lowLatency) {
					startUrl = (
						await lowLatencyStreamUrl(streamUrl, publishPath?.relay.pingUrl)
					).url;
				}
				setSessionShape(effectiveOutputShape(outputShape, layout));
				const goLive = await lockGoLiveOrientation(
					hinged,
					cameraRef.current,
					() => hingeOpenRef.current,
				);
				goLiveLockedFrom.current = goLive.from;
				wantedLock.current = goLive.wanted;
				restoreOrientationOnFailure = true;
				await cameraRef.current?.start(startUrl);
				restoreOrientationOnFailure = false;
				if (prepared) {
					await Promise.all([refreshDirectOutputs(), refreshPublishDevices()]);
				}
			}
		} catch (error) {
			if (restoreOrientationOnFailure) {
				wantedLock.current = (
					await restoreOrientationLockAfterStop(
						goLiveLockedFrom.current,
						hingeOpenRef.current,
					)
				).wanted;
				goLiveLockedFrom.current = undefined;
				setSessionShape(undefined);
			}
			showToast(
				error instanceof Error
					? error.message
					: "Could not connect to the relay service.",
			);
		} finally {
			setPreflighting(false);
		}
	}, [
		brb?.enabled,
		confirmBondingDataUse,
		configuration,
		contributionMode,
		directProviders.length,
		effectiveBondingMode,
		endBrb,
		hinged,
		layout,
		lowLatency,
		outputShape,
		publishPath?.relay.pingUrl,
		publishPathId,
		refreshDirectOutputs,
		refreshPublishDevices,
		showToast,
		state,
		streamUrl,
		userId,
	]);

	const toggleOrientation = useCallback(async () => {
		if (isStreamSession(state)) {
			showToast("You cannot change orientation during stream");
			return;
		}
		try {
			wantedLock.current = await rotateOrientationLock(hingeOpenRef.current);
		} catch {
			showToast("Orientation could not be changed");
		}
	}, [showToast, state]);

	const cycleOutputShape = useCallback(() => {
		if (isStreamSession(state)) {
			showToast("You cannot change the stream shape during a stream");
			return;
		}
		setOutputShape(nextOutputShape);
	}, [showToast, state]);

	const applyConfiguration = useCallback(
		async (next: VideoConfiguration) => {
			const previous = configuration;
			setConfiguration(next);
			try {
				await afterPaint();
				await configureVideoCapture(
					cameraRef.current,
					next,
					contributionMode,
					effectiveBondingMode,
				);
				return true;
			} catch {
				setConfiguration((current) => (current === next ? previous : current));
				// The native module emits a sanitized error with the correct cause.
				return false;
			}
		},
		[configuration, contributionMode, effectiveBondingMode],
	);

	const updateBondingMode = useCallback(
		async (mode: BondingMode) => {
			if (configuration) {
				await configureVideoCapture(
					cameraRef.current,
					configuration,
					contributionMode,
					mode,
				);
			}
			setBondingMode(mode);
			await saveBondingMode(mode);
		},
		[configuration, contributionMode],
	);

	const updateLowLatency = useCallback(
		async (enabled: boolean) => {
			if (!publishPathId) return;
			await apiClient.paths.setLowLatency.mutate({
				pathId: publishPathId,
				enabled,
			});
			if (configuration) {
				// Bonding and single-link SRT are different native streams.
				await configureVideoCapture(
					cameraRef.current,
					configuration,
					contributionMode,
					enabled ? "off" : (bondingMode ?? "off"),
				);
			}
			await refreshPublishDevices();
		},
		[
			bondingMode,
			configuration,
			contributionMode,
			publishPathId,
			refreshPublishDevices,
		],
	);

	const applyAudioInput = useCallback(
		async (audioInputId: string) => {
			try {
				await cameraRef.current?.configureAudioInput(audioInputId);
				setSelectedAudioInputId(audioInputId);
			} catch {
				showToast("Microphone could not be changed");
			}
		},
		[showToast],
	);

	const selectCamera = useCallback(
		async (camera: CameraCapability) => {
			if (cameraSwitchDisabled) {
				return;
			}
			try {
				let compatible: VideoConfiguration | undefined;
				if (configuration) {
					try {
						compatible = configurationForLiveCamera(camera, configuration);
					} catch (error) {
						if (isPublishing(state)) throw error;
					}
				}
				if (compatible && configuration) {
					const next = compatible;
					setConfiguration(next);
					await afterPaint();
					try {
						await cameraRef.current?.switchCamera(camera.id);
					} catch (error) {
						setConfiguration((current) =>
							current === next ? configuration : current,
						);
						if (isPublishing(state)) throw error;
						if (
							!(await applyConfiguration(
								configurationForCamera(camera, configuration),
							))
						)
							return;
					}
					setSelectedZoom(defaultZoomLevel(camera));
				} else if (
					!isPublishing(state) &&
					(await applyConfiguration(
						configurationForCamera(camera, configuration),
					))
				) {
					setSelectedZoom(defaultZoomLevel(camera));
				}
			} catch (error) {
				showToast(
					error instanceof Error
						? error.message
						: "Camera could not be switched",
				);
			}
		},
		[applyConfiguration, cameraSwitchDisabled, configuration, showToast, state],
	);

	const selectZoom = useCallback(
		async (level: number) => {
			try {
				await cameraRef.current?.setZoom(level);
				setSelectedZoom(level);
			} catch {
				showToast("Zoom could not be changed");
			}
		},
		[showToast],
	);

	const toggleMute = useCallback(async () => {
		const next = !audioMuted;
		try {
			await cameraRef.current?.setMuted(next);
			setAudioMuted(next);
			setAudioWarning(undefined);
		} catch {
			showToast("Microphone could not be muted");
		}
	}, [audioMuted, showToast]);

	const focusAt = useCallback(
		async (x: number, y: number) => {
			try {
				await cameraRef.current?.setFocusPoint(x, y);
				setFocusExposureLocked(false);
			} catch {
				showToast("Tap focus is unavailable on this camera");
			}
		},
		[showToast],
	);

	const setCameraExposureBias = useCallback(
		async (bias: number) => {
			setExposureBias(bias);
			try {
				await cameraRef.current?.setExposureBias(bias);
			} catch {
				showToast("Exposure control is unavailable on this camera");
			}
		},
		[showToast],
	);

	const toggleFocusExposureLock = useCallback(async () => {
		const next = !focusExposureLocked;
		try {
			await cameraRef.current?.setFocusExposureLocked(next);
			setFocusExposureLocked(next);
		} catch {
			showToast("Focus and exposure lock are unavailable on this camera");
		}
	}, [focusExposureLocked, showToast]);

	const selectedAudioInputName =
		selectedAudioInputId === "default"
			? "System default microphone"
			: (audioInputs.find(({ id }) => id === selectedAudioInputId)?.name ??
				"Selected microphone");

	const updateImageStabilization = useCallback(
		async (enabled: boolean) => {
			try {
				await cameraRef.current?.setImageStabilization(enabled);
				setImageStabilizationEnabled(enabled);
				try {
					await saveImageStabilizationPreference(enabled);
				} catch {
					showToast("Stabilization changed but could not be remembered");
				}
			} catch {
				showToast("Image stabilization could not be changed");
			}
		},
		[showToast],
	);

	const flipCamera = useCallback(() => {
		if (cameraSwitchDisabled) {
			return;
		}
		const next = cameras.find(({ id }) => id !== configuration?.cameraId);
		if (!next) {
			return;
		}
		void selectCamera(next);
	}, [cameraSwitchDisabled, cameras, configuration?.cameraId, selectCamera]);

	const openSettings = useCallback(() => {
		setSettingsOpen(true);
		void cameraRef.current
			?.getCapabilities()
			.then((capabilities) => {
				setAudioInputs(capabilities.audioInputs);
				setSelectedAudioInputId(capabilities.selectedAudioInputId);
				setSelectedZoom(capabilities.selectedZoom);
			})
			.catch(() => undefined);
		void refreshChatConnections();
		void refreshPublishDevices();
		void refreshDirectOutputs();
		void speechFeatures.flags.refreshAvailability();
		void speechFeatures.speech.refreshOutputs();
	}, [
		refreshChatConnections,
		refreshPublishDevices,
		refreshDirectOutputs,
		speechFeatures.flags.refreshAvailability,
		speechFeatures.speech.refreshOutputs,
	]);

	const removeUrl = useCallback(() => {
		const remove = () => {
			void (async () => {
				await cameraRef.current?.stop();
				await deleteStreamUrl();
				setSettingsOpen(false);
				setStreamUrl(null);
				setMessage(undefined);
				// Without a session the sign-in screen is the only place left to go,
				// and preview mode would otherwise strand them on a dead camera.
				if (!session) setPreviewing(false);
			})();
		};
		if (IS_WEB) {
			if (globalThis.confirm("Delete VISP destination?")) remove();
			return;
		}
		Alert.alert(
			"Delete VISP destination?",
			session
				? "Your linked device stays on your account and can restore this URL later."
				: "This device forgets the SRT URL and returns to the sign-in screen.",
			[
				{ style: "cancel", text: "Cancel" },
				{
					style: "destructive",
					text: "Delete",
					onPress: remove,
				},
			],
		);
	}, [session, setStreamUrl]);

	const settingsModel = useStreamSettingsModel({
		audioInputs,
		bondingMode: effectiveBondingMode,
		camera: cameraNode,
		cameraSwitchDisabled,
		cameras,
		chatEnabled,
		chatErrors: liveChat.errors,
		chatStatuses: liveChat.statuses,
		configuration,
		directContribution,
		imageStabilizationEnabled: imageStabilizationEnabled ?? false,
		isPresented: settingsOpen,
		onApplyAudioInput: applyAudioInput,
		onApplyConfiguration: applyConfiguration,
		onRemoveDestination: removeUrl,
		onRetryCamera: prepare,
		onSelectCamera: selectCamera,
		onSignIn: () => {
			setSettingsOpen(false);
			setPromptSignIn(true);
		},
		lowLatency:
			!IS_WEB && publishPath && publishPathId ? lowLatency : undefined,
		lowLatencyHasDirect:
			directContribution ||
			Boolean(
				streamAccount.directOutputs?.customOutputs.some(
					(output) => output.pathId === publishPathId,
				),
			),
		onUpdateBondingMode: updateBondingMode,
		onUpdateImageStabilization: updateImageStabilization,
		onUpdateLowLatency: updateLowLatency,
		publishPathId,
		selectedAudioInputId,
		sessionUser: session?.user,
		setDraft,
		setEditing,
		setIsPresented: setSettingsOpen,
		settingsDisabled,
		showToast,
		speechFeatures,
		streamAccount,
		streamUrl: streamUrl ?? null,
	});

	if (
		sessionPending ||
		streamUrl === undefined ||
		imageStabilizationEnabled === undefined ||
		bondingMode === undefined
	) {
		return <StreamLoading />;
	}

	if (!session && (promptSignIn || (!editing && !streamUrl && !previewing))) {
		return (
			<StreamSignIn
				message={message}
				onManualSetup={() => {
					setPromptSignIn(false);
					setEditing(true);
				}}
				onPreview={() => {
					setPromptSignIn(false);
					setPreviewing(true);
				}}
				previewLabel={promptSignIn ? "Back to camera" : undefined}
				onSignIn={(provider) => void signIn(provider)}
				signingIn={signingIn}
			/>
		);
	}

	// Keep the camera mounted while refreshing an existing destination. Flipping to a
	// full-screen loader unmounts VispSrtView, cleanup() kills preview, and prepare()
	// does not re-run because streamUrl/appState deps are unchanged.
	if (
		(provisioning && !streamUrl && !previewing) ||
		(session && streamUrl === null && awaitingAutoProvision)
	) {
		return <StreamLoading />;
	}

	// A signed-in user without a destination lands in the app, not here: the Go Live
	// guard tells them to add a URL or link a platform. The editor is opt-in only.
	if (editing) {
		return (
			<StreamDestinationEditor
				draft={draft}
				hasInstallation={Boolean(installationId)}
				message={message}
				onCancel={() => {
					setDraft("");
					setEditing(false);
					setMessage(undefined);
				}}
				onChangeDraft={setDraft}
				onProvision={() => void provisionDestination(true)}
				onSave={() => void save()}
				provisioning={provisioning}
				signedIn={Boolean(session)}
				streamUrl={streamUrl}
			/>
		);
	}

	const streaming = isStreamSession(state);
	const controlProps: StreamCameraControlsProps = {
		actionPending: preflighting,
		audioMuted,
		activeMicrophoneName: selectedAudioInputName,
		audioTier,
		audioWarning,
		bondingMode: effectiveBondingMode,
		cameraSwitchDisabled,
		cameras,
		chatVisible: Boolean(session && chatOverlayMode !== "hidden"),
		configuration,
		destinationError: directPath ? directFailureSummary(directPath) : undefined,
		destinationHint: noPlatformOutput
			? state === "live"
				? "Only VISP receives this stream. To go live on Twitch, Kick, or YouTube, stop, then tap here and add it under Stream to. Streaming through OBS? Nothing to do."
				: "Not connected to Twitch, Kick, or YouTube yet. Tap to add one under Stream to. Streaming through OBS? Nothing to do."
			: undefined,
		destinationStatus:
			state === "live" && !noPlatformOutput
				? directPath && directStateSummary(directPath) !== "No direct output"
					? directStateSummary(directPath)
					: "Relay connected. Destination status unavailable."
				: undefined,
		errorCode,
		exposureBias,
		focusExposureLocked,
		hinged,
		imageStabilizationActive: imageStabilizationEnabled,
		linkStats,
		linkStatsFresh,
		message,
		obsControl,
		onEditUrl: () => {
			setDraft("");
			setEditing(true);
		},
		onCycleOutputShape: cycleOutputShape,
		onExitPreview: () => setPreviewing(false),
		onFocusAt: (x, y) => void focusAt(x, y),
		onFlipCamera: flipCamera,
		onOpenInfo: () => setStreamInfoOpen(true),
		onOpenSettings: openSettings,
		onSelectZoom: (level) => void selectZoom(level),
		onSetExposureBias: (bias) => void setCameraExposureBias(bias),
		onToggleFocusExposureLock: () => void toggleFocusExposureLock(),
		onToggleMute: () => void toggleMute(),
		onToggleOrientation: () => void toggleOrientation(),
		onToggleStream: () => void toggleStream(),
		orientationButtonHidden,
		outputShape: sessionShape ?? outputShape,
		qualityFallbackRecommended,
		reconnectStartedAt,
		selectedZoom,
		signedIn: Boolean(session),
		state,
		streaming,
		streamUrl,
		streamStartedAt: liveStartedAt,
		videoBitrateCeilingKbps: videoBitrateCeiling,
	};
	const brbHoldProviders = streaming ? [] : holdingProviders;
	const endBrbHold = () => {
		if (publishPathId) void endBrb(publishPathId);
	};
	// Null until the picture pane has a size: the camera stays full screen,
	// so the preview never has a zero frame. Always null off the panes.
	const cameraFrame = panes ? pictureFrame(picturePaneSize, insets) : null;
	// The overlay stays until the picture has a frame, so the controls (Stop
	// among them) never vanish while the pane host is still being measured.
	const deckShown = pickStreamControls(layout, cameraFrame) === "panes";
	const deckAlerts = chatEnabled && chatPreferences.alerts;
	const deckMessages = chatOverlayMode !== "hidden";
	return (
		<View style={styles.container}>
			<StatusBar
				style="light"
				verticalBarBehaviorIOS={hinged ? "disabled" : undefined}
			/>
			{/*
			 * The pane host's slot, before the camera so the camera draws above
			 * it. The wrapper exists for the whole life of a hinge device and is
			 * never flattened, so switching layouts changes only its children and
			 * never the camera view's siblings. Off a hinge device it is absent.
			 */}
			{hinged ? (
				<View
					collapsable={false}
					pointerEvents="box-none"
					style={StyleSheet.absoluteFill}
				>
					{panes ? (
						<StreamPanes
							deck={
								deckShown ? (
									<StreamDeck
										{...controlProps}
										brbHold={{
											busy: preflighting,
											onEnd: endBrbHold,
											providers: brbHoldProviders,
										}}
										chat={
											deckAlerts || deckMessages ? (
												<DeckChat
													alerts={deckAlerts ? liveChat.alerts : undefined}
													messages={
														deckMessages ? liveChat.messages : undefined
													}
												/>
											) : null
										}
										outerScreen={outerScreen}
										viewers={{
											active: viewerActive,
											counts: viewerCounts,
											providers: directProviders,
										}}
									/>
								) : null
							}
							onPictureSize={reportPictureSize}
						/>
					) : null}
				</View>
			) : null}
			<VispSrtView
				hinged={hinged}
				onAudioLevel={onAudioLevel}
				onStateChange={onStateChange}
				onStats={onStats}
				outputShape={effectiveOutputShape(outputShape, layout, sessionShape)}
				previewFit={cameraFrame !== null}
				ref={attachCamera}
				style={
					cameraFrame
						? {
								height: cameraFrame.height,
								left: cameraFrame.x,
								position: "absolute",
								top: cameraFrame.y,
								width: cameraFrame.width,
							}
						: StyleSheet.absoluteFill
				}
			/>
			{deckShown && cameraFrame ? (
				<PictureControls {...controlProps} frame={cameraFrame} />
			) : pocketView === "pocket" ? (
				<PocketControls
					actionPending={preflighting}
					audioMuted={audioMuted}
					audioTier={audioTier}
					audioWarning={controlProps.audioWarning}
					destinationError={controlProps.destinationError}
					liveStartedAt={liveStartedAt}
					obsScene={
						session && obsControl.status?.configured
							? obsControl.status.currentScene
							: null
					}
					onExpand={() => setPocketExpanded(true)}
					onOpenSettings={controlProps.onOpenSettings}
					onToggleMute={controlProps.onToggleMute}
					onToggleStream={controlProps.onToggleStream}
					qualityFallbackRecommended={controlProps.qualityFallbackRecommended}
					reconnectStartedAt={reconnectStartedAt}
					state={state}
					streamUrl={streamUrl}
					viewers={{
						active: viewerActive,
						counts: viewerCounts,
						providers: directProviders,
					}}
				/>
			) : (
				<StreamCameraControls {...controlProps} />
			)}
			{pocketView === "expanded" ? (
				<PocketCollapseButton onPress={() => setPocketExpanded(false)} />
			) : null}
			{deckShown || pocketView === "pocket" ? null : (
				<DirectViewerOverlay
					active={viewerActive}
					counts={viewerCounts}
					hinged={hinged}
					providers={directProviders}
				/>
			)}
			{deckShown ? null : (
				<BrbHoldBanner
					busy={preflighting}
					hinged={hinged}
					providers={brbHoldProviders}
					onEnd={endBrbHold}
				/>
			)}
			<EmbeddedChatOverlayBridge
				cameraRef={cameraRef}
				corner={chatPreferences.corner}
				disappearingMessages={chatPreferences.disappearingMessages}
				enabled={
					chatOverlayMode === "embedded" &&
					(orientation === "portrait" || orientation === "landscape")
				}
				messages={liveChat.messages}
			/>
			{chatOverlayMode === "floating" && !deckShown ? (
				<FloatingChatLayer
					disappearingMessages={chatPreferences.disappearingMessages}
					hinged={hinged}
					messages={liveChat.messages}
					onPositionChange={(position) =>
						updateChatPreferences((current) => ({
							...current,
							floating: { ...current.floating, [orientation]: position },
						}))
					}
					position={chatPreferences.floating[orientation]}
				/>
			) : null}
			{chatEnabled && chatPreferences.alerts && !deckShown ? (
				<AlertBanner alerts={liveChat.alerts} hinged={hinged} />
			) : null}
			{toast ? (
				<View
					accessibilityLiveRegion="polite"
					pointerEvents="none"
					style={
						hinged
							? [
									styles.toast,
									{
										left: styles.toast.left + insets.left,
										right: styles.toast.right + insets.right,
									},
								]
							: styles.toast
					}
				>
					<View style={styles.toastContent}>
						{toast.spinning ? (
							<ActivityIndicator color="white" size="small" />
						) : null}
						<Text style={styles.toastText}>{toast.text}</Text>
					</View>
				</View>
			) : null}
			{userId ? (
				<StreamInfoSheet
					authorizing={Boolean(chatBusy)}
					connections={chatConnections}
					isPresented={streamInfoOpen}
					onAuthorize={(provider) => void linkChannelProvider(provider)}
					onDismiss={() => setStreamInfoOpen(false)}
					showToast={showToast}
					userId={userId}
				/>
			) : null}
			<StreamSettingsSheet {...settingsModel} />
			{starting ? (
				<View style={StyleSheet.absoluteFill}>
					<StreamLoading label="Starting camera..." />
				</View>
			) : null}
		</View>
	);
}
