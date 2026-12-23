import {
	BADGE_CHIP_COLOR,
	type ChatBadge,
	type ChatFragment,
	PROVIDER_CHIP,
	PROVIDER_PRESENTATION,
} from "@VISP/api/chat/contract";
import { Image } from "expo-image";
import { useEffect, useMemo, useState } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
	runOnJS,
	useAnimatedStyle,
	useSharedValue,
} from "react-native-reanimated";
import {
	ReservedRegionsProvider,
	useReservedRegions,
} from "react-native-reserved-regions";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { FloatingPosition, VisibleChatMessage } from "../lib/chat-model";
import { clampFloatingPosition } from "../lib/floating-position";

function Fragment({ fragment }: { fragment: ChatFragment }) {
	const [failed, setFailed] = useState(false);
	if (fragment.type === "text" || failed) {
		return (
			<Text style={{ color: "white", fontSize: 14 }}>{fragment.text}</Text>
		);
	}
	return (
		<Image
			onError={() => setFailed(true)}
			source={fragment.url}
			style={{ height: 22, width: 22 }}
		/>
	);
}

function Badge({ badge }: { badge: ChatBadge }) {
	const [failed, setFailed] = useState(false);
	if (badge.url && !failed) {
		return (
			<Image
				accessibilityLabel={badge.label}
				accessible
				onError={() => setFailed(true)}
				source={badge.url}
				style={{ height: 16, width: 16 }}
			/>
		);
	}
	return (
		<View
			accessibilityLabel={badge.label}
			accessible
			style={{
				alignItems: "center",
				backgroundColor:
					BADGE_CHIP_COLOR[
						badge.type as keyof Omit<typeof BADGE_CHIP_COLOR, "default">
					] ?? BADGE_CHIP_COLOR.default,
				borderRadius: 4,
				height: 16,
				justifyContent: "center",
				minWidth: 16,
				paddingHorizontal: 2,
			}}
		>
			<Text style={{ color: "white", fontSize: 7, fontWeight: "900" }}>
				{badge.label.slice(0, 3).toUpperCase()}
			</Text>
		</View>
	);
}

function keyedFragments(fragments: ChatFragment[]) {
	const occurrences = new Map<string, number>();
	return fragments.map((fragment) => {
		const value =
			fragment.type === "emote"
				? `${fragment.type}:${fragment.text}:${fragment.url}`
				: `${fragment.type}:${fragment.text}`;
		const occurrence = occurrences.get(value) ?? 0;
		occurrences.set(value, occurrence + 1);
		return { fragment, key: `${value}:${occurrence}` };
	});
}

function keyedBadges(badges: ChatBadge[]) {
	const occurrences = new Map<string, number>();
	return badges.map((badge) => {
		const value = `${badge.type}:${badge.label}:${badge.url ?? ""}`;
		const occurrence = occurrences.get(value) ?? 0;
		occurrences.set(value, occurrence + 1);
		return { badge, key: `${value}:${occurrence}` };
	});
}

/** One chat message: provider chip, badges, sender and fragments. */
export function ChatMessageRow({ message }: { message: VisibleChatMessage }) {
	return (
		<View style={{ opacity: message.opacity }}>
			<View
				style={{
					alignItems: "center",
					flexDirection: "row",
					gap: 4,
				}}
			>
				<View
					style={{
						alignItems: "center",
						backgroundColor: PROVIDER_CHIP[message.provider].background,
						borderRadius: 4,
						height: 14,
						justifyContent: "center",
						width: 14,
					}}
				>
					<Text
						style={{
							color: PROVIDER_CHIP[message.provider].foreground,
							fontSize: 8,
							fontWeight: "900",
						}}
					>
						{PROVIDER_PRESENTATION[message.provider].initial}
					</Text>
				</View>
				{keyedBadges(message.sender.badges).map(({ badge, key }) => (
					<Badge badge={badge} key={`${message.id}:${key}`} />
				))}
				<Text
					numberOfLines={1}
					style={{
						color: message.sender.color,
						flexShrink: 1,
						fontSize: 13,
						fontWeight: "800",
					}}
				>
					{message.sender.name}
				</Text>
			</View>
			<View
				style={{
					alignItems: "center",
					flexDirection: "row",
					flexWrap: "wrap",
				}}
			>
				{keyedFragments(message.fragments).map(({ fragment, key }) => (
					<Fragment fragment={fragment} key={`${message.id}:${key}`} />
				))}
			</View>
		</View>
	);
}

type Insets = { top: number; right: number; bottom: number; left: number };
type Rect = { x: number; y: number; width: number; height: number };
type FloatingChatProps = {
	messages: VisibleChatMessage[];
	onPositionChange: (position: FloatingPosition) => void;
	position: FloatingPosition;
};

const NO_INSETS: Insets = { bottom: 0, left: 0, right: 0, top: 0 };
const NO_OCCLUSIONS: Rect[] = [];
const BOX_SIZE = { height: 180, width: 300 };

export function FloatingChat({
	hinged,
	...props
}: FloatingChatProps & { hinged: boolean }) {
	if (!hinged) {
		return (
			<FloatingChatBox
				{...props}
				insets={NO_INSETS}
				occlusions={NO_OCCLUSIONS}
			/>
		);
	}
	// Reserved regions need a provider whose bounds are the window, so frames
	// match the coordinates the box is positioned in.
	return (
		<ReservedRegionsProvider
			pointerEvents="box-none"
			style={StyleSheet.absoluteFill}
		>
			<HingedFloatingChat {...props} />
		</ReservedRegionsProvider>
	);
}

function HingedFloatingChat(props: FloatingChatProps) {
	const insets = useSafeAreaInsets();
	const regions = useReservedRegions();
	const occlusions = useMemo(
		() =>
			regions
				.filter((region) => region.kind === "occlusion")
				.map((region) => region.frame),
		[regions],
	);
	return (
		<FloatingChatBox
			{...props}
			insets={{
				bottom: insets.bottom,
				left: insets.left,
				right: insets.right,
				top: insets.top,
			}}
			occlusions={occlusions}
		/>
	);
}

function FloatingChatBox({
	insets,
	messages,
	occlusions,
	onPositionChange,
	position,
}: FloatingChatProps & { insets: Insets; occlusions: Rect[] }) {
	const window = useWindowDimensions();
	const { bottom, left, right, top } = insets;
	const clamp = (candidate: FloatingPosition) => {
		"worklet";
		return clampFloatingPosition({
			insets: { bottom, left, right, top },
			occlusions,
			position: candidate,
			size: BOX_SIZE,
			window: { height: window.height, width: window.width },
		});
	};
	const start = clamp(position);
	const x = useSharedValue(start.x);
	const y = useSharedValue(start.y);
	const originX = useSharedValue(position.x);
	const originY = useSharedValue(position.y);

	// biome-ignore lint/correctness/useExhaustiveDependencies: clamp is rebuilt every render from the values listed here.
	useEffect(() => {
		const next = clamp(position);
		x.value = next.x;
		y.value = next.y;
	}, [
		bottom,
		left,
		right,
		top,
		occlusions,
		window.height,
		window.width,
		position.x,
		position.y,
		x,
		y,
	]);

	const pan = Gesture.Pan()
		.onBegin(() => {
			originX.value = x.value;
			originY.value = y.value;
		})
		.onUpdate(({ translationX, translationY }) => {
			const next = clamp({
				x: originX.value + translationX,
				y: originY.value + translationY,
			});
			x.value = next.x;
			y.value = next.y;
		})
		.onEnd(() => runOnJS(onPositionChange)({ x: x.value, y: y.value }));
	const animatedStyle = useAnimatedStyle(() => ({
		transform: [{ translateX: x.value }, { translateY: y.value }],
	}));

	if (messages.length === 0) return null;
	return (
		<GestureDetector gesture={pan}>
			<Animated.View
				style={[
					{
						backgroundColor: "rgba(0,0,0,0.64)",
						borderRadius: 14,
						gap: 6,
						left: 0,
						maxWidth: 300,
						padding: 10,
						position: "absolute",
						top: 0,
					},
					animatedStyle,
				]}
			>
				{messages.map((message) => (
					<ChatMessageRow
						key={`${message.provider}-${message.id}`}
						message={message}
					/>
				))}
			</Animated.View>
		</GestureDetector>
	);
}
