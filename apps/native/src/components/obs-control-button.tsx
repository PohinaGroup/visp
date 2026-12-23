import * as UI from "@expo/ui";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { ObsControl } from "../lib/use-obs-control";

export function ObsControls({ control }: { control: ObsControl }) {
	const { busy, scenesOpen, setScenesOpen, status, switchScene } = control;
	if (!status?.configured) return null;
	const disabled = busy || status.pending || !status.connected;
	const streamLabel = !status.connected
		? "OBS offline"
		: status.pending
			? "Waiting for OBS…"
			: status.streaming
				? "Stop OBS"
				: "Start OBS";
	const sceneDisabled = disabled || status.scenes.length === 0;

	return (
		<>
			<View style={styles.controls}>
				<Pressable
					accessibilityLabel={
						status.streaming ? "Stop OBS stream" : "Start OBS stream"
					}
					accessibilityRole="button"
					accessibilityState={{ disabled }}
					disabled={disabled}
					onPress={control.toggleStreaming}
					style={({ pressed }) => [
						styles.button,
						status.streaming && styles.stopButton,
						disabled && styles.disabled,
						pressed && styles.pressed,
					]}
				>
					<Text style={styles.label}>{streamLabel}</Text>
				</Pressable>
				<Pressable
					accessibilityHint="Opens the OBS program scene list"
					accessibilityLabel={`Current OBS scene: ${status.currentScene ?? "unknown"}`}
					accessibilityRole="button"
					accessibilityState={{ disabled: sceneDisabled }}
					disabled={sceneDisabled}
					onPress={() => setScenesOpen(true)}
					style={({ pressed }) => [
						styles.button,
						sceneDisabled && styles.disabled,
						pressed && styles.pressed,
					]}
				>
					<Text numberOfLines={1} style={styles.label}>
						{status.currentScene ?? "OBS scenes"}
					</Text>
				</Pressable>
			</View>
			<UI.BottomSheet
				isPresented={scenesOpen}
				onDismiss={() => setScenesOpen(false)}
				snapPoints={["half", "full"]}
			>
				<UI.FieldGroup>
					<UI.FieldGroup.Section title="OBS program scene">
						{status.scenes.map((scene) => (
							<UI.Row
								alignment="center"
								key={scene}
								onPress={() => switchScene(scene)}
								spacing={12}
							>
								<UI.Text>{scene}</UI.Text>
								<UI.Spacer flexible />
								{scene === status.currentScene ? <UI.Text>✓</UI.Text> : null}
							</UI.Row>
						))}
					</UI.FieldGroup.Section>
				</UI.FieldGroup>
			</UI.BottomSheet>
		</>
	);
}

const styles = StyleSheet.create({
	button: {
		backgroundColor: "rgba(255,255,255,0.16)",
		borderColor: "rgba(255,255,255,0.24)",
		borderRadius: 18,
		borderWidth: 1,
		flex: 1,
		maxWidth: 180,
		paddingHorizontal: 16,
		paddingVertical: 9,
	},
	controls: {
		flexDirection: "row",
		gap: 8,
		justifyContent: "center",
		width: "100%",
	},
	disabled: { opacity: 0.45 },
	label: {
		color: "white",
		fontSize: 13,
		fontWeight: "800",
		textAlign: "center",
	},
	pressed: { transform: [{ scale: 0.98 }] },
	stopButton: { backgroundColor: "rgba(255,53,77,0.78)" },
});
