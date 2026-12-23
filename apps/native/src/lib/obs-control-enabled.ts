/**
 * Whether the stream screen shows the camera controls with a signed-in user,
 * which is the only place the OBS remote control is rendered. The OBS poll and
 * the Watch scene listener run exactly then. It mirrors the early returns in
 * `app/index.tsx` (loading, sign-in, provisioning, destination editor) and the
 * `signedIn` gate around `ObsControls`.
 */
export function obsControlEnabled(input: {
	awaitingAutoProvision: boolean;
	bondingModeReady: boolean;
	editing: boolean;
	imageStabilizationReady: boolean;
	previewing: boolean;
	provisioning: boolean;
	sessionPending: boolean;
	signedIn: boolean;
	streamUrl: string | null | undefined;
}): boolean {
	if (!input.signedIn) return false;
	if (
		input.sessionPending ||
		input.streamUrl === undefined ||
		!input.imageStabilizationReady ||
		!input.bondingModeReady
	) {
		return false;
	}
	if (
		(input.provisioning && !input.streamUrl && !input.previewing) ||
		(input.streamUrl === null && input.awaitingAutoProvision)
	) {
		return false;
	}
	return !input.editing;
}
