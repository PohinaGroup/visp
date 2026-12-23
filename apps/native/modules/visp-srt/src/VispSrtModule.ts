import { NativeModule, requireNativeModule } from "expo";
import type {
	AudioOutputCapability,
	OuterScreenAvailabilityEvent,
} from "./VispSrt.types";

type VispSrtEvents = {
	onAudioRouteChange(event: { name?: string }): void;
	onOuterScreenAvailability(event: OuterScreenAvailabilityEvent): void;
	onWatchSceneCommand(event: { requestId: string; scene: string }): void;
};

declare class VispSrtModule extends NativeModule<VispSrtEvents> {
	audioOutputs(): Promise<AudioOutputCapability[]>;
	currentAudioOutput(): string | null;
	/** Always false without a hinge, below iOS 27.1, on Android and on web. */
	isOuterScreenAvailable(): boolean;
	playAudioFile(uri: string, outputDeviceId: string): Promise<void>;
	/** Does nothing where `isOuterScreenAvailable()` can never be true. */
	setOuterScreenEnabled(enabled: boolean): void;
	syncWatchSnapshot(json: string): void;
	replyToWatchSceneCommand(requestId: string, error: string | null): void;
	speakToDevice(
		text: string,
		language: string,
		outputDeviceId: string,
	): Promise<void>;
}

export default requireNativeModule<VispSrtModule>("VispSrt");
