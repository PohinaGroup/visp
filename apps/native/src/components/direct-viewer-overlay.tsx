import { PROVIDER_CHIP, PROVIDER_PRESENTATION } from "@VISP/api/chat/contract";
import type { DirectProvider } from "@VISP/api/direct";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { type Edge, SafeAreaView } from "react-native-safe-area-context";
import { apiClient } from "../lib/backend";
import { streamScreenStyles } from "./stream-screen.styles";

const POLL_INTERVAL_MS = 15_000;
const EMPTY_COUNTS: Record<DirectProvider, number | null> = {
	twitch: null,
	kick: null,
	youtube: null,
};

export function useDirectViewerCounts(
	active: boolean,
	providers: DirectProvider[],
) {
	const [counts, setCounts] = useState(EMPTY_COUNTS);

	useEffect(() => {
		if (!active || providers.length === 0) {
			setCounts(EMPTY_COUNTS);
			return;
		}
		let disposed = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const poll = async () => {
			try {
				const next = await apiClient.channel.viewerCounts.query({ providers });
				if (!disposed) setCounts(next);
			} catch {
				if (!disposed) setCounts(EMPTY_COUNTS);
			} finally {
				if (!disposed) timer = setTimeout(() => void poll(), POLL_INTERVAL_MS);
			}
		};
		void poll();
		return () => {
			disposed = true;
			clearTimeout(timer);
		};
	}, [active, providers]);

	return counts;
}

const TOP_EDGES: Edge[] = ["top"];
const HINGED_EDGES: Edge[] = ["top", "left", "right"];

export function DirectViewerOverlay({
	active,
	counts,
	hinged,
	providers,
}: {
	active: boolean;
	counts: Record<DirectProvider, number | null>;
	hinged: boolean;
	providers: DirectProvider[];
}) {
	if (!active || providers.length === 0) return null;

	return (
		<SafeAreaView
			edges={hinged ? HINGED_EDGES : TOP_EDGES}
			pointerEvents="none"
			style={styles.layer}
		>
			<DirectViewerPill counts={counts} providers={providers} />
		</SafeAreaView>
	);
}

/** Viewer counts per platform, without the overlay layer. */
export function DirectViewerPill({
	counts,
	deck = false,
	providers,
}: {
	counts: Record<DirectProvider, number | null>;
	/** A visible surface for the open Duo's deck; the overlay omits it. */
	deck?: boolean;
	providers: DirectProvider[];
}) {
	const accessibilityLabel = providers
		.map((provider) => {
			const count = counts[provider];
			return `${PROVIDER_PRESENTATION[provider].label} ${count ?? "unavailable"}${count === null ? "" : count === 1 ? " viewer" : " viewers"}`;
		})
		.join(", ");

	return (
		<View
			accessibilityLabel={accessibilityLabel}
			accessibilityLiveRegion="polite"
			accessible
			style={deck ? [styles.pill, streamScreenStyles.deckSurface] : styles.pill}
		>
			{providers.map((provider) => (
				<View key={provider} style={styles.provider}>
					<View
						style={[
							styles.providerChip,
							{ backgroundColor: PROVIDER_CHIP[provider].background },
						]}
					>
						<Text
							style={[
								styles.providerText,
								{ color: PROVIDER_CHIP[provider].foreground },
							]}
						>
							{PROVIDER_PRESENTATION[provider].initial}
						</Text>
					</View>
					<Text style={styles.count}>{counts[provider] ?? "—"}</Text>
				</View>
			))}
		</View>
	);
}

const styles = StyleSheet.create({
	count: {
		color: "white",
		fontSize: 13,
		fontVariant: ["tabular-nums"],
		fontWeight: "800",
	},
	layer: {
		alignItems: "center",
		bottom: 0,
		left: 0,
		paddingTop: 52,
		position: "absolute",
		right: 0,
		top: 0,
	},
	pill: {
		backgroundColor: "rgba(0,0,0,0.64)",
		borderRadius: 18,
		flexDirection: "row",
		gap: 12,
		paddingHorizontal: 12,
		paddingVertical: 8,
	},
	provider: { alignItems: "center", flexDirection: "row", gap: 5 },
	providerChip: {
		alignItems: "center",
		borderRadius: 4,
		height: 16,
		justifyContent: "center",
		width: 16,
	},
	providerText: { fontSize: 9, fontWeight: "900" },
});
