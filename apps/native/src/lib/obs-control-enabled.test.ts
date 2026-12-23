import { describe, expect, test } from "bun:test";
import { obsControlEnabled } from "./obs-control-enabled";

const ready = {
	awaitingAutoProvision: false,
	bondingModeReady: true,
	editing: false,
	imageStabilizationReady: true,
	previewing: false,
	provisioning: false,
	sessionPending: false,
	signedIn: true,
	streamUrl: "srt://example" as string | null | undefined,
};

describe("obsControlEnabled", () => {
	test("is on for a signed-in user on the camera screen", () => {
		expect(obsControlEnabled(ready)).toBe(true);
		expect(obsControlEnabled({ ...ready, streamUrl: null })).toBe(true);
	});

	test("is off when signed out", () => {
		expect(obsControlEnabled({ ...ready, signedIn: false })).toBe(false);
	});

	test("is off while the screen shows its loader", () => {
		expect(obsControlEnabled({ ...ready, sessionPending: true })).toBe(false);
		expect(obsControlEnabled({ ...ready, streamUrl: undefined })).toBe(false);
		expect(obsControlEnabled({ ...ready, bondingModeReady: false })).toBe(
			false,
		);
		expect(
			obsControlEnabled({ ...ready, imageStabilizationReady: false }),
		).toBe(false);
	});

	test("is off while provisioning a first destination", () => {
		expect(
			obsControlEnabled({ ...ready, provisioning: true, streamUrl: null }),
		).toBe(false);
		expect(
			obsControlEnabled({ ...ready, provisioning: true, streamUrl: "" }),
		).toBe(false);
		expect(
			obsControlEnabled({
				...ready,
				provisioning: true,
				streamUrl: "",
				previewing: true,
			}),
		).toBe(true);
		expect(
			obsControlEnabled({ ...ready, provisioning: true, streamUrl: "srt://x" }),
		).toBe(true);
	});

	test("is off while waiting for auto provisioning", () => {
		expect(
			obsControlEnabled({
				...ready,
				awaitingAutoProvision: true,
				streamUrl: null,
			}),
		).toBe(false);
		expect(obsControlEnabled({ ...ready, awaitingAutoProvision: true })).toBe(
			true,
		);
	});

	test("is off in the destination editor", () => {
		expect(obsControlEnabled({ ...ready, editing: true })).toBe(false);
	});
});
