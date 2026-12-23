import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import VispSrtModule from "../../modules/visp-srt/src/VispSrtModule";
import { apiClient } from "./backend";

export type ObsStatus = Awaited<ReturnType<typeof apiClient.obs.status.query>>;

export type ObsControl = {
	status: ObsStatus | undefined;
	busy: boolean;
	scenesOpen: boolean;
	setScenesOpen(open: boolean): void;
	switchScene(scene: string, requestId?: string): void;
	toggleStreaming(): void;
};

/**
 * OBS remote-control state. Lives above the stream screen's control tree so a
 * layout swap neither drops the status, closes the scene sheet nor loses a Watch
 * command. While `enabled` is false nothing polls or listens; busy and the
 * scene sheet reset, and the last status is kept until `enabled` turns on.
 */
export function useObsControl({
	enabled,
	onError,
}: {
	enabled: boolean;
	onError: (message: string) => void;
}): ObsControl {
	const [busy, setBusy] = useState(false);
	const [scenesOpen, setScenesOpen] = useState(false);
	const [status, setStatus] = useState<ObsStatus>();
	const inFlight = useRef(false);
	// Bumped whenever `enabled` turns off, so a mutation that settles afterwards
	// cannot write into the next enabled period.
	const generation = useRef(0);

	// The last status stays while disabled (the Watch snapshot kept it when the
	// controls unmounted). Enabling starts from undefined, as a fresh mount did;
	// done during render so a stale status never reaches the controls.
	const [wasEnabled, setWasEnabled] = useState(false);
	if (enabled !== wasEnabled) {
		setWasEnabled(enabled);
		if (enabled) setStatus(undefined);
	}

	// The 3s poll returns a fresh object every tick. Keeping the previous
	// identity when nothing changed stops a re-render of the whole stream screen,
	// a Watch snapshot push, and a native listener swap every 3 seconds.
	const updateStatus = useCallback((next: ObsStatus | undefined) => {
		setStatus((current) =>
			JSON.stringify(current) === JSON.stringify(next) ? current : next,
		);
	}, []);

	useEffect(() => {
		if (!enabled) return;
		let active = true;
		let appActive = AppState.currentState === "active";
		let timer: ReturnType<typeof setTimeout> | undefined;
		const refresh = async () => {
			if (!active || !appActive) return;
			let nextInterval = 3_000;
			try {
				const next = await apiClient.obs.status.query();
				if (active) {
					updateStatus(next);
					if (!next.configured) nextInterval = 30_000;
				}
			} catch {
				if (active) {
					updateStatus(undefined);
					nextInterval = 10_000;
				}
			} finally {
				if (active && appActive) {
					timer = setTimeout(() => void refresh(), nextInterval);
				}
			}
		};
		const subscription = AppState.addEventListener("change", (nextState) => {
			appActive = nextState === "active";
			clearTimeout(timer);
			timer = undefined;
			if (appActive && active) {
				void refresh();
			}
		});
		if (appActive) void refresh();
		return () => {
			active = false;
			clearTimeout(timer);
			subscription.remove();
			generation.current += 1;
			inFlight.current = false;
			setBusy(false);
			setScenesOpen(false);
		};
	}, [enabled, updateStatus]);

	const switchScene = useCallback(
		(scene: string, requestId?: string) => {
			if (inFlight.current || status?.pending || !status?.connected) {
				if (requestId) {
					VispSrtModule.replyToWatchSceneCommand(
						requestId,
						"OBS is busy or offline",
					);
				}
				return;
			}
			const mine = generation.current;
			inFlight.current = true;
			setBusy(true);
			apiClient.obs.setScene
				.mutate({ scene })
				.then((next) => {
					if (mine === generation.current) {
						updateStatus(next);
						setScenesOpen(false);
					}
					if (requestId)
						VispSrtModule.replyToWatchSceneCommand(requestId, null);
				})
				.catch((error) => {
					const message =
						error instanceof Error ? error.message : "OBS scene switch failed";
					onError(message);
					if (requestId)
						VispSrtModule.replyToWatchSceneCommand(requestId, message);
				})
				.finally(() => {
					if (mine !== generation.current) return;
					inFlight.current = false;
					setBusy(false);
				});
		},
		[onError, status, updateStatus],
	);

	const toggleStreaming = useCallback(() => {
		if (!status) return;
		const mine = generation.current;
		inFlight.current = true;
		setBusy(true);
		apiClient.obs.setStreaming
			.mutate({ streaming: !status.streaming })
			.then((next) => {
				if (mine === generation.current) updateStatus(next);
			})
			.catch((error) =>
				onError(error instanceof Error ? error.message : "OBS command failed"),
			)
			.finally(() => {
				if (mine !== generation.current) return;
				inFlight.current = false;
				setBusy(false);
			});
	}, [onError, status, updateStatus]);

	useEffect(() => {
		if (!enabled || Platform.OS !== "ios") return;
		const subscription = VispSrtModule.addListener(
			"onWatchSceneCommand",
			({ requestId, scene }) => switchScene(scene, requestId),
		);
		return () => subscription.remove();
	}, [enabled, switchScene]);

	return {
		busy,
		scenesOpen,
		setScenesOpen,
		status,
		switchScene,
		toggleStreaming,
	};
}
