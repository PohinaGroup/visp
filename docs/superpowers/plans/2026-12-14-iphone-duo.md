# iPhone Duo support implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A VISP stream survives every fold, unfold and rotation of an iPhone Duo, the open phone shows a picture pane and a control deck, the folded phone shows pocket controls while live, and the outer screen can show a monitor while the phone is open.

**Architecture:** Every Duo path is gated on a device with a hinge, so other devices render today's tree. The camera view stays a root-level sibling and takes its frame from a system-arranged picture pane. The outer screen is a Swift-only scene accessory fed by the mixer's frame tap and the snapshot JS already syncs for the Watch.

**Tech stack:** Expo SDK 58, React Native, `expo-hinge`, `@expo/ui` `ArrangementView` and `RNHostView`, `react-native-reserved-regions`, Swift, HaishinKit, UIKit `UISceneAccessory`, AVKit `AVCaptureDeviceDirectionCoordinator`.

**Spec:** `docs/superpowers/specs/2026-12-14-iphone-duo-design.md`

## Global constraints

- No layout change may touch the capture session or the encoder.
- A pose change never switches camera, restarts the encoder or reconnects.
- Every visible change applies on a device with a hinge only. Standard iPhones, Android and web stay exactly as they are.
- Hinge angle decides nothing about layout.
- No new settings visible by default. The outer screen switch is off by default.
- The deck and the outer screen use the existing identity: signal-state colors, Barlow and Plex Mono, no neon, no gradients.
- Native config lives in `app.json`, config plugins and `modules/visp-srt`. A native config change includes `bunx expo prebuild --platform ios --clean`, `pod install` and the committed `ios/` diff. `android/` is not committed.
- The deployment target follows SDK 58's minimum. If it rises above 16.4, stop and tell Joni.
- No database change. Never run migrations from a local checkout.
- Paths are relative to `apps/native/` unless they start with `docs/`.

## Commands

| Check | Command, run from `apps/native/` |
|---|---|
| JS tests | `bun test src/lib/<file>.test.ts` |
| Types | `bun run check-types` |
| Lint | `bun run lint` |
| Swift policy tests | `swift test --package-path modules/visp-srt` |
| iOS compile | `xcodebuild -workspace ios/VISP.xcworkspace -scheme VISP -destination 'generic/platform=iOS' build CODE_SIGNING_ALLOWED=NO` |
| Android compile | `bunx expo prebuild --platform android --no-install`, then `cd android && ANDROID_HOME=$HOME/Library/Android/sdk ./gradlew :app:compileDebugKotlin` |

The iOS compile needs `modules/visp-srt/vendor/haishinkit/Artifacts/libsrt.xcframework`. If it is missing, ask Joni to run `modules/visp-srt/scripts/build-libsrt.sh ios`. Do not run it yourself.

## Branches

One branch and pull request per phase, each cut from `main` after the previous phase merges: `duo/phase-0-sdk-58`, `duo/phase-1-continuity`, `duo/phase-2-layouts`, `duo/phase-3-outer-screen`.

## File map

| File | Responsibility | Phase |
|---|---|---|
| `docs/superpowers/specs/2026-12-14-iphone-duo-phase0-findings.md` | Answers F1 to F9 and the defect list | 0 |
| `src/lib/orientation-lock.ts` | Interface locks that never throw | 1 |
| `src/lib/hinge.ts` | `useHingeDevice()` | 1 |
| `src/lib/floating-position.ts` | Clamp for the floating chat | 1 |
| `modules/visp-srt/ios/OutputOrientationPolicy.swift` | Pure output-orientation decision | 1 |
| `src/lib/use-obs-control.ts` | OBS state lifted out of `ObsControls` | 2 |
| `src/lib/stream-layout.ts` | `pickStreamLayout()` | 2 |
| `src/components/stream-panes.tsx` | Arrangement wrapper that reports the picture frame | 2 |
| `src/components/stream-deck.tsx` | Deck pane | 2 |
| `src/components/pocket-controls.tsx` | Pocket overlay | 2 |
| `modules/visp-srt/ios/DisplayLayerFrameTap.swift` | Frame tap shared by picture-in-picture and the outer screen | 3 |
| `modules/visp-srt/ios/OuterScreenModel.swift` | Pure text model for the outer screen | 3 |
| `modules/visp-srt/ios/OuterScreenCoordinator.swift` | Accessory registration, scene delegate and view | 3 |
| `src/lib/use-outer-screen.ts` | Availability, preference and switch | 3 |

## Review focus

Each line names a condition no task's main test covers. The test that pins it sits in the named task.

1. A device with no hinge on iOS 27.1, or any device below 27.1. Nothing Duo-specific mounts, and `setOuterScreenEnabled` is a no-op. Task 10 and task 15.
2. The open phone in the 469 pt Split View window. It gets today's overlay tree, not two panes. Task 10.
3. A fold while `connecting` or `reconnecting`. The session keeps its pinned orientation and reaches `live`. Task 7.
4. The outer screen is on and the app goes to picture-in-picture. Both frame taps coexist and picture-in-picture still starts. Task 15.
5. A snapshot the native side cannot decode. The outer screen shows the picture alone and does not crash. Task 14.

---

## Phase 0: upgrade and baseline

### Task 1: upgrade to Expo SDK 58

**Files:**
- Modify: `package.json`, `app.json`, `ios/` (regenerated), `../obs-remote/package.json` only if the workspace forces one Expo version

**Interfaces:**
- Produces: an SDK 58 app with `expo-hinge` and `react-native-reserved-regions` installed.

- [ ] **Step 1:** Load the `expo:expo-upgrade` skill and follow it for SDK 57 to 58.
- [ ] **Step 2:** Run `bunx expo install expo-hinge react-native-reserved-regions`.
- [ ] **Step 3:** Read `ios.deploymentTarget` after the upgrade. If SDK 58 requires more than `16.4`, stop and report to Joni before continuing.
- [ ] **Step 4:** Run `bunx expo prebuild --platform ios --clean`, then `cd ios && pod install`.
- [ ] **Step 5:** Run `bun run check-types`, `bun run lint`, `bun test src` and `swift test --package-path modules/visp-srt`. Expected: all pass.
- [ ] **Step 6:** Run the iOS compile command. Expected: `BUILD SUCCEEDED`.
- [ ] **Step 7:** Launch on a standard iPhone simulator and go to the stream screen. Expected: the screen looks as it did on SDK 57.
- [ ] **Step 8:** Commit `package.json`, the lockfile, `app.json` and `ios/` with message `chore(native): upgrade to Expo SDK 58`.

### Task 2: baseline and spikes

**Files:**
- Create: `docs/superpowers/specs/2026-12-14-iphone-duo-phase0-findings.md`

**Interfaces:**
- Produces: findings F1 to F9. Later tasks name the finding they depend on.

Spike code is throwaway. Do not commit it.

- [ ] **Step 1:** Create the findings file with these headings: `F1 simulator camera`, `F2 window sizes`, `F3 lockAsync`, `F4 interface orientation`, `F5 cameras`, `F6 detach and background stop`, `F7 pane frame`, `F8 scene lifecycle`, `F9 pocket crowding`, `Defects`.
- [ ] **Step 2 (F1):** Launch on the iPhone Duo simulator through Device Hub. Record whether `prepare()` succeeds or fails with `device-unavailable`. If it fails, write "live checks need a real Duo" under F1 and mark every live step below as device-only.
- [ ] **Step 3 (F2):** Log `useWindowDimensions()` in each of folded, half-open and open, both rotations, and in Split View. Record a table of width and height in points.
- [ ] **Step 4 (F3):** Call `ScreenOrientation.lockAsync` with `PORTRAIT_UP` and `LANDSCAPE` in each pose. Record which calls reject.
- [ ] **Step 5 (F4):** Log `window?.windowScene?.interfaceOrientation` from `VispSrtView.layoutSubviews` in each pose and rotation. Record the values.
- [ ] **Step 6 (F5):** Log `captureDevice(position: .back)` and `.front` in each pose, and what an `AVCaptureDeviceDirectionCoordinator` on the view reports. Start a front-camera session and fold. Record whether iOS interrupts it.
- [ ] **Step 7 (F6):** Log `didMoveToWindow` and `stopForBackgroundVideoUnavailable` while folding and unfolding, idle and live. Record whether either fires.
- [ ] **Step 8 (F7):** Mount an `ArrangementView` in `split` style with an `RNHostView` in each pane and log each host's `onLayout` through fold, unfold and rotation. Record whether the Primary frame settles to one value per pose. Answer yes or no.
- [ ] **Step 9 (F8):** Check `ios/VISP/Info.plist` for `UIApplicationSceneManifest`. Record whether the app uses the scene lifecycle.
- [ ] **Step 10 (F9):** Screenshot today's live overlay on the folded outer screen. Record whether any control overlaps or clips. Answer crowded or not crowded.
- [ ] **Step 11:** Walk every pose and rotation, idle and live, plus Split View. List each defect under `Defects` with the pose that produced it.
- [ ] **Step 12:** Commit the findings file with message `docs(native): iPhone Duo phase 0 findings`.

---

## Phase 1: the stream survives the fold

### Task 3: interface locks that never throw

**Files:**
- Create: `src/lib/orientation-lock.ts`, `src/lib/orientation-lock.test.ts`
- Modify: `src/app/index.tsx` (remove the two local functions at lines 103 to 124, import the new ones)

**Interfaces:**
- Produces: `lockCurrentOrientation(): Promise<boolean>` and `restoreGeneralOrientationLock(): Promise<boolean>`. Both resolve `false` when the system rejects and never throw.

- [ ] **Step 1: Write the failing test.** Mock `expo-screen-orientation` with `mock.module`, as `preference.test.ts` mocks `./storage`.

```ts
test("lockCurrentOrientation resolves false when lockAsync rejects", async () => {
	lockAsync.mockRejectedValueOnce(new Error("refused"));
	expect(await lockCurrentOrientation()).toBe(false);
});
test("lockCurrentOrientation locks LANDSCAPE_LEFT when held landscape left", async () => {
	getOrientationAsync.mockResolvedValueOnce(Orientation.LANDSCAPE_LEFT);
	expect(await lockCurrentOrientation()).toBe(true);
	expect(lockAsync).toHaveBeenLastCalledWith(OrientationLock.LANDSCAPE_LEFT);
});
test("restoreGeneralOrientationLock resolves false when getOrientationAsync rejects", async () => {
	getOrientationAsync.mockRejectedValueOnce(new Error("refused"));
	expect(await restoreGeneralOrientationLock()).toBe(false);
});
```

- [ ] **Step 2:** Run `bun test src/lib/orientation-lock.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3:** Move both functions into `src/lib/orientation-lock.ts` with their current mapping and wrap each body in a try that returns `false`.
- [ ] **Step 4:** In `index.tsx`, import them. The awaits at lines 757, 819 and 829 keep their positions. The `.catch` at 829 can go.
- [ ] **Step 5:** Run the test and `bun run check-types`. Expected: PASS.
- [ ] **Step 6:** Commit with message `fix(native): go-live and stop no longer depend on the orientation lock`.

### Task 4: hinge gate

**Files:**
- Create: `src/lib/hinge.ts`
- Modify: `modules/visp-srt/src/VispSrt.types.ts`, `modules/visp-srt/ios/VispSrtModule.swift`, `modules/visp-srt/ios/VispSrtView.swift`, `src/app/index.tsx`

**Interfaces:**
- Produces, JS: `type HingeStatus = "closed" | "partiallyOpen" | "fullyOpen" | "unknown"` and `useHingeDevice(): { hinged: boolean; status: HingeStatus | null }`. `hinged` is true only on iOS when `useHinge()` returns a hinge. On Android and web it is always `false`.
- Produces, native: view prop `hinged: Bool` on `VispSrtView`, stored as `var hinged = false`. `VispSrtViewProps` gains `hinged?: boolean`.

- [ ] **Step 1:** Implement `useHingeDevice` over `useHinge` from `expo-hinge`, gated on `IS_IOS` from `src/lib/platform.ts`.
- [ ] **Step 2:** Add `Prop("hinged") { (view: VispSrtView, value: Bool) in view.hinged = value }` inside `View(VispSrtView.self)`.
- [ ] **Step 3:** In `index.tsx`, call `useHingeDevice()` once and pass `hinged` to `<VispSrtView>`.
- [ ] **Step 4:** Run `bun run check-types` and the iOS compile. Expected: both pass.
- [ ] **Step 5:** Commit with message `feat(native): hinge gate for Duo-only behaviour`.

### Task 5: output orientation follows how the device is held

**Files:**
- Create: `modules/visp-srt/ios/OutputOrientationPolicy.swift`, `modules/visp-srt/Tests/OutputOrientationPolicyTests.swift`
- Modify: `modules/visp-srt/Package.swift` (add the new file to `sources`), `modules/visp-srt/ios/VispSrtView.swift:1640`

**Interfaces:**
- Consumes: `hinged` from task 4, finding F4.
- Produces:

```swift
enum OutputOrientation: Equatable { case portrait, portraitUpsideDown, landscapeLeft, landscapeRight }
enum OutputOrientationPolicy {
  static func resolve(
    interface: OutputOrientation?,
    boundsLandscape: Bool,
    boundsPortrait: Bool,
    device: OutputOrientation?,
    hinged: Bool
  ) -> OutputOrientation
}
```

- [ ] **Step 1: Write the failing tests.** The first four pin today's behaviour, the last two the new rule.

```swift
@Test func keepsInterfaceOrientationWhenItMatchesTheLayout() {
  #expect(OutputOrientationPolicy.resolve(interface: .portrait, boundsLandscape: false, boundsPortrait: true, device: nil, hinged: false) == .portrait)
  #expect(OutputOrientationPolicy.resolve(interface: .landscapeLeft, boundsLandscape: true, boundsPortrait: false, device: nil, hinged: false) == .landscapeLeft)
}
@Test func landscapeBoundsOverrideAPortraitInterfaceOnDevicesWithoutAHinge() {
  #expect(OutputOrientationPolicy.resolve(interface: .portrait, boundsLandscape: true, boundsPortrait: false, device: nil, hinged: false) == .landscapeRight)
}
@Test func fallsBackToBoundsThenDeviceThenPortrait() {
  #expect(OutputOrientationPolicy.resolve(interface: nil, boundsLandscape: false, boundsPortrait: true, device: .landscapeLeft, hinged: false) == .portrait)
  #expect(OutputOrientationPolicy.resolve(interface: nil, boundsLandscape: false, boundsPortrait: false, device: .landscapeLeft, hinged: false) == .landscapeLeft)
  #expect(OutputOrientationPolicy.resolve(interface: nil, boundsLandscape: false, boundsPortrait: false, device: nil, hinged: false) == .portrait)
}
@Test func aLandscapePaneNeverOverridesAPortraitInterfaceOnAHingeDevice() {
  #expect(OutputOrientationPolicy.resolve(interface: .portrait, boundsLandscape: true, boundsPortrait: false, device: nil, hinged: true) == .portrait)
}
@Test func aPortraitPaneNeverOverridesALandscapeInterfaceOnAHingeDevice() {
  #expect(OutputOrientationPolicy.resolve(interface: .landscapeRight, boundsLandscape: false, boundsPortrait: true, device: nil, hinged: true) == .landscapeRight)
}
```

- [ ] **Step 2:** Run `swift test --package-path modules/visp-srt`. Expected: FAIL, `OutputOrientationPolicy` not found.
- [ ] **Step 3:** Implement `resolve`. With `hinged` true and a non-nil `interface`, return `interface`. Otherwise reproduce the body of `currentOrientation()` at `VispSrtView.swift:1640` exactly.
- [ ] **Step 4:** Rewrite `currentOrientation()` to map its inputs to `OutputOrientation`, call `resolve` and map back to `AVCaptureVideoOrientation`.
- [ ] **Step 5:** If F4 shows the interface orientation is wrong or `unknown` with the phone open, stop and report. The spec's rule needs a correction before this task can finish.
- [ ] **Step 6:** Run the Swift tests and the iOS compile. Expected: PASS and `BUILD SUCCEEDED`.
- [ ] **Step 7:** Commit with message `fix(native): output orientation ignores pane shape on hinge devices`.

### Task 6: cameras by facing

Skip this task if F5 shows `.back` and `.front` already resolve to "facing away" and "facing the streamer" in every pose. Record the skip in the findings file.

**Files:**
- Modify: `modules/visp-srt/ios/VispSrtView.swift` (`captureDevice(position:)`, `discoverCameraCapabilities()` at line 1553, `cameraCapabilityCache`)

**Interfaces:**
- Consumes: `hinged` from task 4, finding F5.
- Produces: no JS change. The camera ids stay `"back"` and `"front"`. On a hinge device `"front"` means the first device in `forwardFacingDeviceDescriptors` and `"back"` the first in `backwardFacingDeviceDescriptors`, read from an `AVCaptureDeviceDirectionCoordinator` created on the view.

- [ ] **Step 1:** Create the coordinator when `hinged` becomes true, under `if #available(iOS 27.1, *)`, with device types `[.builtInWideAngleCamera, .builtInDualWideCamera, .builtInTripleCamera]`.
- [ ] **Step 2:** Make `captureDevice(position:)` consult the coordinator's map first on a hinge device and fall back to today's lookup when the map is empty.
- [ ] **Step 3:** In the coordinator's change handler, rebuild `cameraCapabilityCache` only when `currentState` is `idle`, `preparing` or `error`. During a session do nothing, so a pose change never switches camera.
- [ ] **Step 4:** If F5 shows iOS interrupts a front-camera session on fold, add a note under the spec's phase 1 item 4 with what was observed and stop for Joni before going further.
- [ ] **Step 5:** Run the iOS compile. On a Duo, flip the camera in folded and open poses while idle. Expected: "front" always shows the streamer.
- [ ] **Step 6:** Commit with message `feat(native): pick cameras by facing on hinge devices`.

### Task 7: rail, insets and floating chat

**Files:**
- Create: `src/lib/floating-position.ts`, `src/lib/floating-position.test.ts`
- Modify: `src/app/index.tsx:1263`, `src/components/floating-chat.tsx`, `src/components/stream-camera-controls.tsx:173`, `src/components/alert-banner.tsx`, `src/components/direct-viewer-overlay.tsx`, `src/components/brb-hold-banner.tsx`

**Interfaces:**
- Consumes: `useHingeDevice()` from task 4.
- Produces:

```ts
type Rect = { x: number; y: number; width: number; height: number };
export function clampFloatingPosition(input: {
	position: { x: number; y: number };
	size: { width: number; height: number };
	window: { width: number; height: number };
	insets: { top: number; right: number; bottom: number; left: number };
	occlusions: Rect[];
}): { x: number; y: number };
```

- [ ] **Step 1: Write the failing tests.**

```ts
const base = { size: { width: 300, height: 180 }, window: { width: 800, height: 700 }, occlusions: [] };
const none = { top: 0, right: 0, bottom: 0, left: 0 };
test("with no insets it clamps to the window, as today", () => {
	expect(clampFloatingPosition({ ...base, insets: none, position: { x: 900, y: -5 } })).toEqual({ x: 500, y: 0 });
});
test("it keeps the box inside an 84 pt left rail", () => {
	expect(clampFloatingPosition({ ...base, insets: { ...none, left: 84 }, position: { x: 0, y: 0 } })).toEqual({ x: 84, y: 0 });
});
test("it moves the box below an occlusion it overlaps", () => {
	const occlusions = [{ x: 0, y: 0, width: 200, height: 60 }];
	expect(clampFloatingPosition({ ...base, insets: none, occlusions, position: { x: 0, y: 0 } })).toEqual({ x: 0, y: 60 });
});
```

- [ ] **Step 2:** Run `bun test src/lib/floating-position.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement `clampFloatingPosition`. Clamp to the inset window first, then push the box down past any occlusion it still overlaps.
- [ ] **Step 4:** In `floating-chat.tsx`, replace the `maxX` and `maxY` maths at line 104 with `clampFloatingPosition`. Pass zero insets and no occlusions when `hinged` is false. On a hinge device pass `useSafeAreaInsets()` and the `occlusion` frames from `useReservedRegions()`.
- [ ] **Step 5:** On a hinge device only, add `"left"` and `"right"` to the `edges` of the `SafeAreaView` in the camera controls and the three banners, and pad the toast by the left and right insets.
- [ ] **Step 6:** Pass `verticalBarBehaviorIOS="disabled"` to the `StatusBar` at `index.tsx:1263`. If F3 recorded a rejected lock in any pose, also hide the orientation button in `StreamCameraControls` when `hinged` is true.
- [ ] **Step 7 (review focus 3):** On the Duo, start a stream against an unreachable relay so it sits in `reconnecting`, fold and unfold twice, then restore the relay. Expected: the stream reaches `live` in the orientation it started with.
- [ ] **Step 8:** Run the tests, `bun run check-types` and `bun run lint`. Screenshot the stream screen on a standard iPhone before and after. Expected: identical.
- [ ] **Step 9:** Commit with message `fix(native): keep stream overlays clear of the Duo rail and fold`.

### Task 8: idle fold keeps the preview

Skip this task if F6 shows no detach and no background stop on fold. Record the skip in the findings file.

**Files:**
- Modify: `modules/visp-srt/ios/VispSrtView.swift:288` (`didMoveToWindow`)

- [ ] **Step 1:** Track whether the last suspend came from a detach. When the view returns to a window after such a suspend, call `prepare()` again.
- [ ] **Step 2:** If F6 shows `stopForBackgroundVideoUnavailable` fires on a fold, guard it so a scene deactivation shorter than the fold transition does not stop the stream. Use the duration F6 recorded.
- [ ] **Step 3:** On the Duo simulator, fold and unfold five times while idle. Expected: the preview is live after each one.
- [ ] **Step 4:** Commit with message `fix(native): preview survives an idle fold`.

### Task 9: continuity check

- [ ] **Step 1:** On a real Duo, or the simulator if F1 allows, go live and run ten cycles of fold, half-open, open and rotate.
- [ ] **Step 2:** Confirm on the phone that `onStateChange` never emitted `reconnecting`, and on the relay that there is one continuous session of unchanged resolution. Read the relay only through the admin UI. Do not query the production database.
- [ ] **Step 3:** Append the result to the findings file under a new heading `Phase 1 continuity`. If it failed, stop and report.

---

## Phase 2: pose layouts

### Task 10: layout pick

**Files:**
- Create: `src/lib/stream-layout.ts`, `src/lib/stream-layout.test.ts`

**Interfaces:**
- Consumes: `HingeStatus` from task 4, findings F2 and F9.
- Produces:

```ts
export const PANES_MIN_WIDTH: number;
export type StreamLayout = "overlay" | "pocket" | "panes";
export function pickStreamLayout(input: {
	hinged: boolean;
	hingeStatus: HingeStatus | null;
	windowWidth: number;
	inSession: boolean;
}): StreamLayout;
```

Set `PANES_MIN_WIDTH` from F2. It must be above 469, above the folded width, and at or below the narrowest open or half-open width. If F9 says not crowded, `pickStreamLayout` never returns `"pocket"`, the pocket tests below are replaced by one asserting `"overlay"`, and task 12 is skipped.

- [ ] **Step 1: Write the failing tests.** Use the widths F2 recorded for `FOLDED` and `OPEN`.

```ts
test("a device without a hinge always gets the overlay", () => {
	expect(pickStreamLayout({ hinged: false, hingeStatus: null, windowWidth: 2000, inSession: true })).toBe("overlay");
});
test("an open hinge device gets panes", () => {
	expect(pickStreamLayout({ hinged: true, hingeStatus: "fullyOpen", windowWidth: OPEN, inSession: false })).toBe("panes");
	expect(pickStreamLayout({ hinged: true, hingeStatus: "partiallyOpen", windowWidth: OPEN, inSession: true })).toBe("panes");
});
test("the 469 pt Split View window gets the overlay", () => {
	expect(pickStreamLayout({ hinged: true, hingeStatus: "fullyOpen", windowWidth: 469, inSession: true })).toBe("overlay");
});
test("folded and live gets pocket, folded and idle gets the overlay", () => {
	expect(pickStreamLayout({ hinged: true, hingeStatus: "closed", windowWidth: FOLDED, inSession: true })).toBe("pocket");
	expect(pickStreamLayout({ hinged: true, hingeStatus: "closed", windowWidth: FOLDED, inSession: false })).toBe("overlay");
});
test("hinge status alone never picks panes", () => {
	expect(pickStreamLayout({ hinged: true, hingeStatus: "fullyOpen", windowWidth: FOLDED, inSession: false })).toBe("overlay");
});
```

- [ ] **Step 2:** Run `bun test src/lib/stream-layout.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement. Width picks panes. Status `closed` with a session picks pocket. Everything else is the overlay.
- [ ] **Step 4:** Run the test. Expected: PASS.
- [ ] **Step 5:** Commit with message `feat(native): pick the stream layout from hinge and window width`.

### Task 11: lift OBS state

**Files:**
- Create: `src/lib/use-obs-control.ts`
- Modify: `src/components/obs-control-button.tsx`, `src/components/stream-camera-controls.tsx:444`, `src/app/index.tsx`

**Interfaces:**
- Produces:

```ts
export type ObsControl = {
	status: ObsStatus | undefined;
	busy: boolean;
	scenesOpen: boolean;
	setScenesOpen(open: boolean): void;
	switchScene(scene: string, requestId?: string): void;
	toggleStreaming(): void;
};
export function useObsControl(input: { enabled: boolean; onError(message: string): void }): ObsControl;
```

`ObsControls` becomes `ObsControls({ control }: { control: ObsControl })` and holds no state.

- [ ] **Step 1:** Move the status state, the poll effect, `switchScene`, the streaming toggle and the `onWatchSceneCommand` listener from `ObsControls` into `useObsControl`. With `enabled` false the hook does not poll.
- [ ] **Step 2:** Call `useObsControl({ enabled: signedIn, onError: showToast })` in `index.tsx`. Feed `control.status` to what `onSetObsStatus` fed before, and remove the `onSetObsStatus` prop from `StreamCameraControls`.
- [ ] **Step 3:** Pass `control` down to `ObsControls`.
- [ ] **Step 4:** Run `bun run check-types`, `bun run lint` and `bun test src`. Expected: PASS.
- [ ] **Step 5:** On a standard iPhone with OBS configured, open the scene sheet and switch scene from the phone and from the Watch. Expected: both work as before.
- [ ] **Step 6:** Commit with message `refactor(native): lift OBS state above the control tree`.

### Task 12: pocket controls

Skip this task if F9 says not crowded.

**Files:**
- Create: `src/components/pocket-controls.tsx`
- Modify: `src/app/index.tsx`

**Interfaces:**
- Consumes: `pickStreamLayout` from task 10.
- Produces: `PocketControls({ state, liveStartedAt, audioTier, viewers, obsScene, audioMuted, onToggleMute, onToggleStream, onExpand })`. The prop types match the fields of the same names that `index.tsx` already passes to `StreamCameraControls` and `buildWatchSnapshot`.

- [ ] **Step 1:** Build `PocketControls` from the styles in `stream-screen.styles.ts`. It shows state, elapsed time, the audio tier, viewer counts and the current OBS scene, with mute, stop and one expand button. Use top, bottom, left and right safe-area edges.
- [ ] **Step 2:** In `index.tsx`, keep `const [pocketExpanded, setPocketExpanded] = useState(false)`. When the layout is `"pocket"` and `pocketExpanded` is false, render `PocketControls` in place of `StreamCameraControls`. When it is true, render `StreamCameraControls` plus one collapse button. Reset `pocketExpanded` to false when the layout leaves `"pocket"`.
- [ ] **Step 3:** On the Duo simulator, go live folded, or use a debug override of `inSession` if F1 says the simulator cannot go live. Expected: pocket shows, expand brings the full overlay back, collapse returns, and stop and mute work.
- [ ] **Step 4:** Commit with message `feat(native): pocket controls for a folded, live Duo`.

### Task 13: picture and deck

If F7 answered no, build `StreamPanes` from `useReservedRegions()` and the `division` frame, as two absolutely positioned React Native views on either side of the fold. The interface below stays the same.

**Files:**
- Create: `src/components/stream-panes.tsx`, `src/components/stream-deck.tsx`
- Modify: `src/app/index.tsx`, `modules/visp-srt/src/VispSrt.types.ts`, `modules/visp-srt/ios/VispSrtModule.swift`, `modules/visp-srt/ios/VispSrtView.swift:249`

**Interfaces:**
- Consumes: `pickStreamLayout` from task 10 and `ObsControl` from task 11.
- Produces:

```ts
export function StreamPanes(props: {
	picture: React.ReactElement;
	deck: React.ReactElement;
	onPictureFrame(frame: { x: number; y: number; width: number; height: number }): void;
}): React.ReactElement;
```

- Produces, native: view prop `previewFit: Bool`. True sets `preview.videoGravity = .resizeAspect`, false sets `.resizeAspectFill`. `VispSrtViewProps` gains `previewFit?: boolean`.
- Produces: `StreamDeck`, which takes the same props object `StreamCameraControls` takes today plus `control: ObsControl` and `chat: React.ReactElement`.

- [ ] **Step 1:** Add the `previewFit` prop in Swift and in the types.
- [ ] **Step 2:** Build `StreamPanes` as a `Host` with an `ArrangementView` in `split` style. Each pane holds one `RNHostView` without `matchContents`. The Secondary pane uses `splitArrangementLayoutSize({ minWidth: 300, idealWidth: 360, maxWidth: 420 })`. Report the Primary host's window-relative frame through `onPictureFrame`.
- [ ] **Step 3:** Build `StreamDeck` with four blocks, top to bottom: the status strip, `LinkStatsHud` always expanded, the `chat` element, and a transport row pinned to the bottom with go live or stop, mute, camera switch, end BRB while holding, `ObsControls` and settings. Reuse the existing sub-components and handlers. Extract from `StreamCameraControls` only what both need.
- [ ] **Step 4:** In `index.tsx`, when the layout is `"panes"`: keep `<VispSrtView>` where it is in the tree, change its style from `StyleSheet.absoluteFill` to the frame from `onPictureFrame`, pass `previewFit`, render `StreamPanes`, and do not render `FloatingChatLayer`. The picture element holds the zoom buttons and the tap-to-focus layer only. The chat element is the existing chat list rendered docked, with `AlertBanner` above it, and it is omitted when the chat preference is off.
- [ ] **Step 5:** Until the first `onPictureFrame` arrives, keep the camera view at `absoluteFill` so the preview never has a zero frame.
- [ ] **Step 6:** On the Duo simulator, check open in both rotations and half-open. Expected: the picture is on one side of the fold, the deck on the other, nothing under the fold, and the picture letterboxed.
- [ ] **Step 7:** Fold and unfold while a settings sheet is open. Expected: the sheet stays open.
- [ ] **Step 8:** Check a standard iPhone and an Android phone. Expected: unchanged.
- [ ] **Step 9:** Run `bun run check-types`, `bun run lint`, `bun test src` and the iOS compile. Expected: PASS.
- [ ] **Step 10:** Commit with message `feat(native): picture and deck panes on an open Duo`.

---

## Phase 3: both screens at once

Everything in this phase is verified on a real Duo. If Joni has none, stop after task 14's unit tests and report.

### Task 14: outer screen model

**Files:**
- Create: `modules/visp-srt/ios/OuterScreenModel.swift`, `modules/visp-srt/Tests/OuterScreenModelTests.swift`
- Modify: `modules/visp-srt/Package.swift` (add the file to `sources`)

**Interfaces:**
- Consumes: `WatchSnapshot` from `WatchSnapshot.swift`.
- Produces:

```swift
struct OuterScreenModel: Equatable {
  let stateLabel: String      // "LIVE", "RECONNECTING" or "OFF AIR"
  let elapsed: String?        // "0:42:07" while live, nil otherwise
  let audioTier: Int
  let messages: [WatchChatMessage]   // newest last, at most 5
  static let empty: OuterScreenModel // "OFF AIR", nil, 0, []
  static func make(from data: Data?, now: Date) -> OuterScreenModel
}
```

- [ ] **Step 1: Write the failing tests.**

```swift
@Test func showsLiveWithElapsedTime() throws {
  let data = try snapshot(state: "live", liveStartedAt: 1_000_000, messages: 0)
  let model = OuterScreenModel.make(from: data, now: Date(timeIntervalSince1970: 1_000 + 2_527))
  #expect(model.stateLabel == "LIVE")
  #expect(model.elapsed == "0:42:07")
}
@Test func keepsTheNewestFiveMessages() throws {
  let model = OuterScreenModel.make(from: try snapshot(state: "live", liveStartedAt: 0, messages: 8), now: .now)
  #expect(model.messages.map(\.id) == ["3", "4", "5", "6", "7"])
}
@Test func reconnectingAndIdleLabels() throws {
  #expect(OuterScreenModel.make(from: try snapshot(state: "reconnecting", liveStartedAt: 0, messages: 0), now: .now).stateLabel == "RECONNECTING")
  #expect(OuterScreenModel.make(from: try snapshot(state: "idle", liveStartedAt: nil, messages: 0), now: .now).stateLabel == "OFF AIR")
}
@Test func undecodableOrMissingSnapshotsGiveTheEmptyModel() {
  #expect(OuterScreenModel.make(from: nil, now: .now) == .empty)
  #expect(OuterScreenModel.make(from: Data("{\"version\":2}".utf8), now: .now) == .empty)
}
```

`liveStartedAt` in the snapshot is milliseconds since 1970, as JS `Date.now()` writes it. `snapshot(state:liveStartedAt:messages:)` is a test helper that encodes a `WatchSnapshot` with message ids `"0"` upward.

- [ ] **Step 2:** Run `swift test --package-path modules/visp-srt`. Expected: FAIL, `OuterScreenModel` not found.
- [ ] **Step 3:** Implement `make`. Decode with `WatchSnapshot.decode`, return `.empty` on any error, and format elapsed time as hours, two-digit minutes and two-digit seconds, the same as `formatElapsed` in `stream-camera-controls.tsx`.
- [ ] **Step 4:** Run the Swift tests. Expected: PASS.
- [ ] **Step 5:** Commit with message `feat(native): text model for the Duo outer screen`.

### Task 15: outer screen scene

**Files:**
- Create: `modules/visp-srt/ios/DisplayLayerFrameTap.swift`, `modules/visp-srt/ios/OuterScreenCoordinator.swift`
- Modify: `modules/visp-srt/ios/PictureInPictureCoordinator.swift` (use the shared tap), `modules/visp-srt/ios/WatchBridge.swift`, `modules/visp-srt/ios/VispSrtView.swift`, `modules/visp-srt/ios/VispSrtModule.swift`, `modules/visp-srt/Package.swift` (add both new files to `exclude`), `modules/visp-srt/src/VispSrt.types.ts`, `modules/visp-srt/src/VispSrtModule.web.ts`, `modules/visp-srt/android/VispSrt.kt`

**Interfaces:**
- Consumes: `OuterScreenModel` from task 14, finding F8.
- Produces, native:

```swift
final class DisplayLayerFrameTap: MediaMixerOutput, @unchecked Sendable { init(layer: AVSampleBufferDisplayLayer) }

extension WatchBridge {
  var latestSnapshotData: Data? { get }
  var onSnapshot: ((Data) -> Void)? { get set }   // called from sync(_:)
}

@MainActor final class OuterScreenCoordinator {
  static let shared: OuterScreenCoordinator
  var onAvailabilityChange: ((Bool) -> Void)?
  var isAvailable: Bool { get }
  func attach(host: UIView, mixer: MediaMixer, activeCameraID: @escaping () -> String?)
  func detach() async
  func setEnabled(_ enabled: Bool)
}
```

- Produces, module: `Function("setOuterScreenEnabled") { (enabled: Bool) in ... }`, `Function("isOuterScreenAvailable") -> Bool`, and event `onOuterScreenAvailability` with payload `{ available: Bool }`. The web and Android modules implement both functions as a no-op and `false`.

- [ ] **Step 1:** If F8 says the app does not use the scene lifecycle, stop and report. The accessory needs it.
- [ ] **Step 2:** Move `PictureInPictureFrameTap` into `DisplayLayerFrameTap.swift` under the new name and use it from `PictureInPictureCoordinator`. Run the iOS compile. Expected: `BUILD SUCCEEDED`.
- [ ] **Step 3:** Add `latestSnapshotData` and `onSnapshot` to `WatchBridge`. `sync(_:)` already stores the snapshot whether or not a Watch is paired.
- [ ] **Step 4:** Implement `OuterScreenCoordinator`. All accessory code sits under `if #available(iOS 27.1, *)`. `attach` finds the view controller that owns `host` and calls `registerSceneAccessory(.cameraCapture(sceneConfiguration:))` with a configuration whose delegate class is an `OuterScreenSceneDelegate` defined in the same file. The registration starts with `isEnabled = false`. Observe the registration's `isAvailable` and forward changes through `onAvailabilityChange`.
- [ ] **Step 5:** `OuterScreenSceneDelegate` creates a window with one view: an `AVSampleBufferDisplayLayer` in `.resizeAspect` filling the view, a top row with the state label, elapsed time and audio tier, and up to five chat lines at the bottom. On connect it adds a `DisplayLayerFrameTap` to the mixer. On disconnect it removes it.
- [ ] **Step 6:** Re-render the text from `OuterScreenModel.make(from: WatchBridge.shared.latestSnapshotData, now: .now)` on every `onSnapshot` and once a second while the label is `"LIVE"`.
- [ ] **Step 7:** Create an `AVCaptureDeviceDirectionCoordinator` on the outer view. Mirror the display layer horizontally when the active camera's `uniqueID` is among `forwardFacingDeviceDescriptors`.
- [ ] **Step 8:** In `VispSrtView`, call `OuterScreenCoordinator.shared.attach` when `prepare()` succeeds and `hinged` is true, and `detach()` from `suspend()`.
- [ ] **Step 9:** Add the two functions and the event to `VispSrtModule.swift` and to the TypeScript module type, and the no-ops to web and Android.
- [ ] **Step 10:** Run the Swift tests, `bun run check-types`, the iOS compile and the Android compile. Expected: all pass.
- [ ] **Step 11 (review focus 1):** Launch on a standard iPhone simulator on iOS 27.1 and on the oldest supported simulator. Call `setOuterScreenEnabled(true)` from a debug button. Expected: no crash, `isOuterScreenAvailable()` is `false`.
- [ ] **Step 12 (review focus 4):** On a Duo with the outer screen on and live, send the app to the background. Expected: picture-in-picture starts and the stream stays `live`.
- [ ] **Step 13:** Commit with message `feat(native): camera-capture scene accessory for the Duo outer screen`.

### Task 16: outer screen switch

**Files:**
- Create: `src/lib/use-outer-screen.ts`, `src/lib/use-outer-screen.test.ts`
- Modify: `src/components/stream-deck.tsx`, `src/app/index.tsx`

**Interfaces:**
- Consumes: the module functions and event from task 15, `booleanPreference` from `src/lib/preference.ts`.
- Produces:

```ts
export const outerScreenPreference: ReturnType<typeof booleanPreference>; // key "visp.duo.outer-screen", fallback false
export function nextOuterScreenEnabled(input: { available: boolean; preferred: boolean }): boolean;
export function useOuterScreen(): { available: boolean; enabled: boolean; setEnabled(enabled: boolean): void };
```

- [ ] **Step 1: Write the failing test.**

```ts
test("the outer screen is on only when available and preferred", () => {
	expect(nextOuterScreenEnabled({ available: true, preferred: true })).toBe(true);
	expect(nextOuterScreenEnabled({ available: false, preferred: true })).toBe(false);
	expect(nextOuterScreenEnabled({ available: true, preferred: false })).toBe(false);
});
```

- [ ] **Step 2:** Run `bun test src/lib/use-outer-screen.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement. `useOuterScreen` loads the preference, reads `isOuterScreenAvailable()` once, listens to `onOuterScreenAvailability`, and calls `VispSrtModule.setOuterScreenEnabled(nextOuterScreenEnabled(...))` whenever either input changes. `setEnabled` saves the preference.
- [ ] **Step 4:** Add a switch labelled `Outer screen` to the deck's transport row. Render it only while `available` is true.
- [ ] **Step 5:** Run the test, `bun run check-types` and `bun run lint`. Expected: PASS.
- [ ] **Step 6:** On a real Duo, open the phone, go live and turn the switch on. Expected: the outer screen shows the picture, `LIVE`, elapsed time and chat.
- [ ] **Step 7:** Compare `encodedFps` from the link stats with the switch on and off for one minute each. Expected: no drop. If there is one, throttle the outer screen's tap until there is none.
- [ ] **Step 8:** Turn the switch off, then on, then fold the phone. Expected: the monitor disappears each time, the stream stays `live`, and the outgoing resolution does not change.
- [ ] **Step 9:** Commit with message `feat(native): outer screen switch in the Duo deck`.
