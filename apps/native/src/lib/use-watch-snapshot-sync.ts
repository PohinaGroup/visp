import { useEffect, useRef } from "react";
import VispSrtModule from "../../modules/visp-srt";
import { IS_IOS } from "./platform";
import { buildWatchSnapshot, type WatchSnapshot } from "./watch-snapshot";

type WatchSnapshotInput = Parameters<typeof buildWatchSnapshot>[0];

const WATCH_SYNC_MIN_INTERVAL_MS = 1_000;

/**
 * Syncs the Apple Watch snapshot only when the semantic payload changes,
 * throttled to at most 1 Hz so high-frequency audioTier updates don't spam
 * WatchConnectivity.
 */
export function useWatchSnapshotSync({
	audioTier,
	chatHidden,
	configuration,
	liveStartedAt,
	message,
	messages,
	obs,
	reconnectAttempt,
	state,
	statuses,
	viewers,
}: WatchSnapshotInput) {
	const lastFingerprintRef = useRef("");
	const lastSentAtRef = useRef(0);
	const pendingSnapshotRef = useRef<WatchSnapshot | null>(null);
	const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

	useEffect(() => {
		if (!IS_IOS) return;
		const snapshot = buildWatchSnapshot({
			audioTier,
			chatHidden,
			configuration,
			liveStartedAt,
			message,
			messages,
			obs,
			reconnectAttempt,
			state,
			statuses,
			updatedAt: 0,
			viewers,
		}) satisfies WatchSnapshot;
		const fingerprint = JSON.stringify(snapshot);
		if (fingerprint === lastFingerprintRef.current) {
			return;
		}
		lastFingerprintRef.current = fingerprint;

		const flush = (target: WatchSnapshot) => {
			lastSentAtRef.current = Date.now();
			pendingSnapshotRef.current = null;
			VispSrtModule.syncWatchSnapshot(
				JSON.stringify({ ...target, updatedAt: lastSentAtRef.current }),
			);
		};

		const elapsed = Date.now() - lastSentAtRef.current;
		if (elapsed >= WATCH_SYNC_MIN_INTERVAL_MS) {
			clearTimeout(timerRef.current);
			timerRef.current = undefined;
			flush(snapshot);
			return;
		}

		pendingSnapshotRef.current = snapshot;
		if (!timerRef.current) {
			timerRef.current = setTimeout(() => {
				timerRef.current = undefined;
				if (pendingSnapshotRef.current) {
					flush(pendingSnapshotRef.current);
				}
			}, WATCH_SYNC_MIN_INTERVAL_MS - elapsed);
		}
	}, [
		audioTier,
		chatHidden,
		configuration,
		liveStartedAt,
		message,
		messages,
		obs,
		reconnectAttempt,
		state,
		statuses,
		viewers,
	]);

	useEffect(
		() => () => {
			clearTimeout(timerRef.current);
			timerRef.current = undefined;
		},
		[],
	);
}
