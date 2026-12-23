import type {
	ChatMessage,
	ChatProvider,
	ChatProviderStatus,
} from "@VISP/api/chat/contract";
import type { DirectProvider } from "@VISP/api/direct";
import type { StreamState, VideoConfiguration } from "../../modules/visp-srt";
import type { AudioTier } from "./audio-level";

export type WatchSnapshot = {
	version: 1;
	updatedAt: number;
	stream: {
		state: StreamState;
		liveStartedAt?: number;
		audioTier: AudioTier;
		width?: number;
		height?: number;
		fps?: number;
		message?: string;
		reconnectAttempt?: number;
	};
	chat: {
		/** The phone's chat overlay is hidden. The Watch ignores this. */
		hidden?: boolean;
		statuses: Partial<Record<ChatProvider, ChatProviderStatus["state"]>>;
		messages: Array<{
			id: string;
			provider: ChatProvider;
			senderName: string;
			senderColor: string;
			badges: string[];
			text: string;
		}>;
	};
	viewers?: Array<{ provider: DirectProvider; count: number | null }>;
	obs?: {
		configured: boolean;
		connected: boolean;
		pending: boolean;
		scenes: string[];
		currentScene: string | null;
		desiredScene: string | null;
	};
};

export function buildWatchSnapshot({
	audioTier,
	chatHidden = false,
	configuration,
	liveStartedAt,
	message,
	messages,
	obs,
	reconnectAttempt,
	state,
	statuses,
	viewers = [],
	updatedAt = Date.now(),
}: {
	audioTier: AudioTier;
	chatHidden?: boolean;
	configuration?: VideoConfiguration;
	liveStartedAt?: number;
	message?: string;
	messages: ChatMessage[];
	obs?: WatchSnapshot["obs"];
	reconnectAttempt?: number;
	state: StreamState;
	statuses: Partial<Record<ChatProvider, ChatProviderStatus["state"]>>;
	updatedAt?: number;
	viewers?: Array<{ provider: DirectProvider; count: number | null }>;
}): WatchSnapshot {
	return {
		version: 1,
		updatedAt,
		stream: {
			state,
			liveStartedAt,
			audioTier,
			width: configuration?.width,
			height: configuration?.height,
			fps: configuration?.fps,
			message,
			reconnectAttempt,
		},
		chat: {
			hidden: chatHidden,
			statuses,
			messages: messages.slice(-3).map((chatMessage) => ({
				id: chatMessage.id,
				provider: chatMessage.provider,
				senderName: chatMessage.sender.name,
				senderColor: chatMessage.sender.color,
				badges: chatMessage.sender.badges.map(({ label }) => label),
				text: chatMessage.fragments.map((fragment) => fragment.text).join(""),
			})),
		},
		viewers,
		obs,
	};
}
