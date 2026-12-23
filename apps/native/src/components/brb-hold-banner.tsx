import type { DirectProvider } from "@VISP/api/direct";
import { useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { type Edge, SafeAreaView } from "react-native-safe-area-context";
import { streamScreenStyles } from "./stream-screen.styles";
import { providerLabel } from "./stream-settings-shared";

const POLL_INTERVAL_MS = 15_000;

/**
 * The card is raised on the relay, after this device has already stopped, so
 * there is no local event to render from — only the Direct states the app
 * reports back. Idle polling is deliberately narrow: it runs while the phone is
 * foregrounded and not streaming, which is exactly when a held card is either
 * appearing or waiting to be ended.
 */
export function useBrbHoldPolling(
	active: boolean,
	refresh: () => Promise<void>,
) {
	useEffect(() => {
		if (!active) return;
		let disposed = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const poll = async () => {
			await refresh().catch(() => undefined);
			if (!disposed) timer = setTimeout(() => void poll(), POLL_INTERVAL_MS);
		};
		void poll();
		return () => {
			disposed = true;
			clearTimeout(timer);
		};
	}, [active, refresh]);
}

const TOP_EDGES: Edge[] = ["top"];
const HINGED_EDGES: Edge[] = ["top", "left", "right"];

export function BrbHoldBanner({
	busy,
	hinged,
	onEnd,
	providers,
}: {
	busy: boolean;
	hinged: boolean;
	onEnd: () => void;
	providers: DirectProvider[];
}) {
	if (providers.length === 0) return null;

	return (
		<SafeAreaView
			edges={hinged ? HINGED_EDGES : TOP_EDGES}
			pointerEvents="box-none"
			style={styles.layer}
		>
			<BrbHoldCard busy={busy} onEnd={onEnd} providers={providers} />
		</SafeAreaView>
	);
}

/** The held card's notice and its End button, without the overlay layer. */
export function BrbHoldCard({
	busy,
	deck = false,
	onEnd,
	providers,
}: {
	busy: boolean;
	/** A visible surface for the open Duo's deck; the overlay omits it. */
	deck?: boolean;
	onEnd: () => void;
	providers: DirectProvider[];
}) {
	return (
		<View
			style={
				deck ? [styles.banner, streamScreenStyles.deckSurface] : styles.banner
			}
		>
			<View style={styles.copy}>
				<Text style={styles.title}>Your BRB card is live</Text>
				<Text style={styles.detail}>
					{`${providers.map(providerLabel).join(" · ")} · go live again to come back`}
				</Text>
			</View>
			<Pressable
				accessibilityRole="button"
				disabled={busy}
				style={({ pressed }) => [
					styles.button,
					pressed || busy ? styles.buttonPressed : null,
				]}
				onPress={onEnd}
			>
				<Text style={styles.buttonText}>End</Text>
			</Pressable>
		</View>
	);
}

const styles = StyleSheet.create({
	banner: {
		alignItems: "center",
		backgroundColor: "rgba(0,0,0,0.72)",
		borderRadius: 18,
		flexDirection: "row",
		gap: 12,
		paddingHorizontal: 14,
		paddingVertical: 10,
	},
	button: {
		backgroundColor: "#e5484d",
		borderRadius: 12,
		paddingHorizontal: 14,
		paddingVertical: 8,
	},
	buttonPressed: { opacity: 0.6 },
	buttonText: { color: "white", fontSize: 14, fontWeight: "800" },
	copy: { gap: 2 },
	detail: { color: "rgba(255,255,255,0.68)", fontSize: 12 },
	layer: {
		alignItems: "center",
		left: 0,
		paddingTop: 52,
		position: "absolute",
		right: 0,
		top: 0,
	},
	title: { color: "white", fontSize: 14, fontWeight: "800" },
});
