import { NativeModule, registerWebModule } from "expo";

class VispSrtModule extends NativeModule<Record<string, never>> {
	isOuterScreenAvailable(): boolean {
		return false;
	}

	setOuterScreenEnabled(_enabled: boolean): void {}
}

export default registerWebModule(VispSrtModule, "VispSrt");
