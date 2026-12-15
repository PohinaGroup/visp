# iPhone Duo phase 0 findings

## Summary for later tasks

- **F2:** Use the window size and reserved regions. The inner display is 951x669 or 669x951, the outer display is 678x466 or 466x678. A fold `division` region is reported only while the hinge is partiallyOpen.
- **F3:** `lockAsync` never rejects, but on the inner display PORTRAIT_UP resolves without rotating. A resolved lock does not prove a rotation happened, so check the window size afterwards.
- **F4:** Use the window scene's interface orientation, which always held a real value open and closed. Do not use `UIDevice.orientation`, which disagreed with the interface in most frames.
- **F5, resolution:** back and front each resolve to a device in every captured pose. This does not show which way the Front Camera faces when the phone is open (see F5).
- **F5, interruption on fold:** the front camera is not interrupted by a fold (phase 1 device round). A live rear-camera session was not interrupted by two folds and two unfolds in landscape (all counters 0).
- **F6:** In round 2, with the rear camera, fold and unfold neither detached the camera view nor triggered the background stop, idle or live. A live stream stayed live across two folds and two unfolds in landscape. This is not shown for the front camera or for live folds into portrait.
- **F7:** `ArrangementView` split works in the three poses captured. Each pane settles to one rect per pose. When closed only Primary is shown. When half-open in portrait, the split sits on the fold division, with Primary above and Secondary below at unequal sizes. That the split follows the fold is inferred from matching coordinates.
- **F8:** The app already uses the scene lifecycle.
- **F9:** On the outer display in portrait while live, the app's controls do not overlap each other (phase 1 device round). Chat and alerts were not on screen, so crowding with those is not checked. Whatever the label, system chrome already clips app controls on the outer display (D2, D3).

## Sources

The findings come from the task 2 debug spike, run twice on a real iPhone Duo with a Release build on 2026-12-14.

**Round 1** ran from 22:17 to 22:21 device time.

- Frame names such as `f03` refer to `.superpowers/sdd/2026-12-14-iphone-duo/duo-spike/`.
- The native tick rose without a reset from n3 (`f03`) to n189 (`f62`).

**Round 2** ran from 22:34 to 22:36 device time, with a header line that keeps the counters visible and a MINI strip.

- Frame names such as `r2-f12-d1` refer to `.superpowers/sdd/2026-12-14-iphone-duo/duo-spike2/`.
- Both displays were captured whenever both were lit.
- The native tick restarted at n2 (`r2-f01-d2`) and rose without a reset to n114 (`r2-f35-d2`). Each round therefore ran in a single app process.

**Reading the frames**

- **Displays:** `-d1` is the outer display and `-d2` the inner display.
- **Timeline values:** rotation and device orientation marked "timeline" come from the recording tool's `timeline.txt`. Every other value is copied from the on-screen readout.
- **Clock:** in round 2 the header clock stayed fixed for as long as one panel or strip was mounted. For example, it read 22:34:06 from `r2-f02-d2` to `r2-f22-d2`, while the status bar moved from 22.34 to 22.35. Order frames by the `#` and `n` ticks, not by that clock.
- **Controller facts:** facts marked "(controller, idle baseline on device, build d874dc9)" come from an earlier recording, not from these frames.
- **Pose names:** pose names use the readout's hinge status, for example `fullyOpen 180deg`, `partiallyOpen <angle>` and `closed 0deg`.

## F1 simulator camera

Not run. A real Duo is used for all live checks (controller, idle baseline on device, build d874dc9).

## F2 window sizes

All sizes are in points. "Rotation" is the display rotation from the timeline.

| Pose | Rotation | Display | Window | Screen | Safe insets (t b l r) | Reserved regions | Frames |
|---|---|---|---|---|---|---|---|
| fullyOpen 180deg | rot90, landscape | inner | 951x669 | 951x669 @3x | 0 34 0 84 | occ 867,0 84x124 | `f03` `f04` `f17` to `f19` `f22` to `f25` `f27` `f28` `f42` `r2-f01-d2` |
| fullyOpen 180deg | rot0, portrait | inner | 669x951 | 669x951 @3x | 82 34 0 0 | occ 525,0 144x82 | `f07` |
| partiallyOpen 107deg | rot0, portrait | inner | 669x951 | 669x951 @3x | 82 34 0 0 | div 0,455.5 669x40 occl=false; occ 525,0 144x82 | `f09` |
| partiallyOpen 95.9deg | rot0, portrait | inner | 669x951 | 669x951 @3x | 82 34 0 0 | div 0,455.5 669x40 occl=false; occ 525,0 144x82 | `f10` |
| partiallyOpen 109.8deg | rot90, landscape | inner | 951x669 | 951x669 @3x | 0 34 0 84 | div 455.5,0 40x669 occl=false; occ 867,0 84x124 | `f32` |
| closed 0deg | rot0, portrait | outer | 466x678 | 466x678 @3x | 0 34 0 84 | occ 399.7,29.3 37x37; occ 382,0 84x195.7 | `f11` `f53` `f55` `f57` `f60` to `f62` |
| closed 0deg | rot270, landscape | outer | 678x466 | 678x466 @3x | 0 34 84 0 | occ 29.3,29.3 37x37; occ 0,0 84x103.7 | `f12` `f13` `f33` `f34` `f36` `f38` `f49` `f50` |
| closed 45.1deg | rot270, landscape | outer | 678x466 | 678x466 @3x | 0 34 84 0 | occ 29.3,29.3 37x37; occ 0,0 84x103.7 | `r2-f32-d1` `r2-f33-d1` |
| fullyOpen 180deg, upside-down | rot180 | inner | 669x951 | 669x951 @3x | 82 34 0 0 | occ 525,0 144x82 | `r2-f34-d2` `r2-f35-d2` |

The readout showed `hingeApi isAvailable()` as `true` in every frame where it appears.

### Hinge status and angle

The hinge status `closed` covers more than 0deg. With the outer display in use and the phone partly opened, the readout showed `closed 45.1deg` (`r2-f32-d1`), and window, insets and regions were the same as at closed 0deg.

### Fold division

A `division` region appears only while the hinge is partiallyOpen (`f09`, `f10`, `f32`). With the hinge fullyOpen there is no division (`f03`, `f07`, `r2-f01-d2`), only the camera occlusion.

### Upside-down

Upside-down was captured once by chance (`r2-f34-d2`). It is out of scope by ruling. In that pose the insets and the occlusion stayed the same as in portrait, with top 82 and occ 525,0 144x82.

### Physical display size (controller)

devicectl reports the outer display as 1398x2034 px at 3x, and the inner display bounds as 2007x2853 px at 3x with nativeSize 1878x2670 (controller, idle baseline on device, build d874dc9).

## F3 lockAsync

No `lockAsync` call rejected in any captured pose. Each run calls PORTRAIT_UP, then LANDSCAPE, then restores the earlier lock. Every run read the earlier lock as LANDSCAPE, so every restore was `lock LANDSCAPE`. The value after "->" is `getOrientationAsync` and the window size, read 800 ms after the call. All runs are from round 1. Round 2 ran no LOCKS.

| Run | Time | Pose at start | PORTRAIT_UP | LANDSCAPE | Restore | Frames |
|---|---|---|---|---|---|---|
| 1 | 22:18:31 | fullyOpen, inner, 951x669 | ok -> LANDSCAPE_RIGHT 951x669 | ok -> LANDSCAPE_RIGHT 951x669 | lock LANDSCAPE ok | `f20` `f26` `f35` `f37` |
| 2 | 22:18:55 | fullyOpen, inner, 951x669 | ok -> LANDSCAPE_RIGHT 951x669 | ok -> LANDSCAPE_RIGHT 951x669 | lock LANDSCAPE ok | `f26` `f35` `f37` |
| 3 | 22:19:15 | partiallyOpen, inner, 951x669 | ok -> LANDSCAPE_RIGHT 951x669 | ok -> LANDSCAPE_RIGHT 951x669 | lock LANDSCAPE ok | `f35` `f37` |
| 4 | 22:19:33 | closed, outer, 678x466 | ok -> PORTRAIT_UP 466x678 | ok -> LANDSCAPE_RIGHT 678x466 | lock LANDSCAPE ok | `f37` |

### Inner display

PORTRAIT_UP resolved, but 800 ms later the window was still 951x669 and the orientation still LANDSCAPE_RIGHT (runs 1 to 3).

### Outer display

PORTRAIT_UP rotated the window to 466x678 (run 4). `f35` caught the outer UI mid-rotation while a later run was in progress.

### Expo and UIKit names differ

`getOrientationAsync` returned LANDSCAPE_RIGHT on the inner display while the native readout showed iface landscapeLeft just before and after (`f19`, `f22`). On the outer display it also returned LANDSCAPE_RIGHT, with native iface landscapeRight (`f38`). The two displays report the same Expo value for different UIKit interface orientations.

### A fifth run

A fifth run started in the closed pose (`f37` shows `LOCKS...` at 466x678), but its result never reached the screen. The panel was hidden at `f39`, and hiding cleared the history in that build.

## F4 interface orientation

| Pose | iface | device | current() | locked / applied | view, window, screen | Size class h/v | Frames |
|---|---|---|---|---|---|---|---|
| fullyOpen, inner landscape | landscapeLeft | portrait | landscapeLeft | nil / landscapeLeft | 0,0 951x669 (screen @3x) | regular/regular | `f03` `f04` `f17` to `f19` `f22` `f23` `f42` `r2-f01-d2` |
| fullyOpen, inner landscape | landscapeLeft | landscapeLeft | landscapeLeft | nil / landscapeLeft | 0,0 951x669 | regular/regular | `f24` `f25` `f27` `f28` |
| fullyOpen, inner portrait | portrait | landscapeLeft | portrait | nil / portrait | 0,0 669x951 | regular/regular | `f07` |
| partiallyOpen 107deg, inner portrait | portrait | landscapeLeft | portrait | nil / portrait | 0,0 669x951 | regular/regular | `f09` |
| partiallyOpen 95.9deg, inner portrait | portrait | faceUp | portrait | nil / portrait | 0,0 669x951 | regular/regular | `f10` |
| partiallyOpen 109.8deg, inner landscape | landscapeLeft | landscapeRight | landscapeLeft | nil / landscapeLeft | 0,0 951x669 | regular/regular | `f32` |
| closed, outer portrait, idle | portrait | portrait | portrait | nil / portrait | 0,0 466x678 | compact/regular | `f11` `f53` `f55` |
| closed, outer portrait, live | portrait | portrait | portrait | portrait / portrait | 0,0 466x678 | compact/regular | `f57` `f60` to `f62` |
| closed, outer landscape | landscapeRight | portrait | landscapeRight | nil / landscapeRight | 0,0 678x466 | compact/compact | `f12` `f13` `f33` `f34` `f36` `f38` `f49` `f50` |
| closed 45.1deg, outer landscape | landscapeRight | portrait | landscapeRight | nil / landscapeRight | 0,0 678x466 | compact/compact | `r2-f32-d1` `r2-f33-d1` |
| fullyOpen, inner upside-down | portraitUpsideDown | landscapeRight, then faceUp | portraitUpsideDown | nil / portraitUpsideDown | 0,0 669x951 | regular/regular | `r2-f34-d2` `r2-f35-d2` |

### Interface orientation is usable with the phone open

Yes. iface was never `unknown` or `nil`, open or closed, in either round. With the phone open it read:

- landscapeLeft (`f03`, `r2-f01-d2`)
- portrait (`f07`)
- portraitUpsideDown (`r2-f34-d2`)

The value read at the last `layoutSubviews` always matched the value read at poll time.

### UIDevice orientation does not track the interface

On the inner display:

- With the interface in landscape, `UIDevice.current.orientation` read `portrait` (`f03`, `r2-f01-d2`) or `landscapeLeft` (`f24`), while the timeline reported landscapeRight.
- With the interface in portrait, it read `landscapeLeft` (`f07`, `f09`), while the timeline reported portrait.

On the outer display in landscape, it read `portrait` (`f12`, `r2-f32-d1`) while the timeline reported landscapeLeft.

`current()` never fell back to the device value. The view bounds were never square, so it always resolved from the interface orientation.

### layoutSubviews count

The count changed with each pose change. In round 1 it rose from #1 (`f03`) to #47 (`f60`). In round 2 it rose from #1 (`r2-f01-d2`) to #24 (`r2-f34-d2`).

## F5 cameras

**Resolution:** back and front each resolve to a device in every captured pose.

**Facing:** not established.

- The direction coordinator lists three back cameras as backward-facing, and nothing as forward-facing, in every pose.
- The Front Camera is in neither list.
- No frame shows which physical side of the open phone the Front Camera is on.
- Resolving a device is not the same as knowing which way it faces.

**Interruption on fold:** unknown for the front camera. See "Interruptions" below for the weak evidence and the capture that would settle it.

### Resolved devices

These were the same in every captured pose, in both rounds:

- `back`: `Back Dual Wide Camera | BuiltInDualWideCamera | back` (`f03` `f07` `f09` `f10` `f11` `f32` `f53` `f60` `r2-f01-d2` `r2-f34-d2`).
- `front`: `Front Camera | BuiltInWideAngleCamera | front` (same frames).
- `active`:
  - Round 1: the back dual wide camera through `f42`, then the front camera from `f53` to `f62`.
  - Round 2: the back dual wide camera throughout. The header read `cam back` in every round-2 frame, from `r2-f01-d2` to `r2-f35-d2`.
- **Camera after a fold:** the active camera never changed on a fold. In round 2 `cam back` held across five folds and unfolds:
  - `r2-f10-d2` to `r2-f12-d1`, fold
  - `r2-f13-d1` to `r2-f14-d2`, unfold
  - `r2-f14-d2` to `r2-f16-d1`, fold
  - `r2-f21-d1` to `r2-f22-d2`, unfold
  - `r2-f31-d1` to `r2-f34-d2`, idle unfold

### Direction coordinator

The coordinator fired once at the start of each round and never again through any fold, unfold, rotation, camera switch or go-live:

- Round 1: `ok cb=1 @22:17:22` in every frame from `f03` to `f62`.
- Round 2: `cb=1` in every header from `r2-f01-d2` to `r2-f35-d2`, with `coord ok cb=1 @22:34:05` (`r2-f01-d2`, `r2-f34-d2`).

**Forward list:** `fwd (empty)` in every frame, including while the front camera was active (`f53`, `f55`, `f57`, `f60` to `f62`).

**Backward list:** the same in every frame that shows it in full (`f03`, `f07`, `f09`, `f32`, `r2-f01-d2`, `r2-f34-d2`):
- `Back Camera | BuiltInWideAngleCamera | back`
- `Back Ultra Wide Camera | BuiltInUltraWideCamera | back`
- `Back Dual Wide Camera | BuiltInDualWideCamera | back`

The Front Camera never appears in either list.

### Interruptions

**Rear-camera session, live, across fold and unfold: no interruption.** The header read `intr=0 end=0 rtErr=0` at every step, in round 2:

| Step | Pose | Frames |
|---|---|---|
| Before going live | inner landscape | `r2-f02-d2` to `r2-f08-d2` |
| Live, before folding | inner landscape | `r2-f09-d2`, `r2-f10-d2` |
| After the first fold | outer landscape | `r2-f12-d1`, `r2-f13-d1` |
| After unfolding | inner landscape | `r2-f14-d2` |
| After the second fold | outer landscape | `r2-f16-d1` to `r2-f21-d1` |
| After unfolding again | inner landscape | `r2-f22-d2` |

**Rear-camera session, idle, across fold and unfold: no interruption.**

- Round 1: `intr=0`, `intrEnd=0`, `rtErr=0` in `f07`, `f09` and `f10`; `intr=0` and `intrEnd=0` through `f42`.
- Round 2, idle: `intr=0 end=0 rtErr=0` closed at 45.1deg (`r2-f32-d1`, `r2-f33-d1`) and after unfolding (`r2-f34-d2`, `r2-f35-d2`).

**Does iOS interrupt a front-camera session on fold?** Unknown.

**Weak evidence from round 1:**

- The front camera was active, and the state read `live`, at `f57` and again at `f60` to `f62`.
- The timeline marks both displays lit at `f58` to `f60`.
- `f58` and `f59` show only system UI, so nothing about VISP is visible at those two ticks.
- The JS tick ran without a gap from #2 (`f57`) to #21 (`f62`), so the panel was not remounted.
- The counters were not on screen in any of these frames, because the panel cut off above them.

A brief interruption that recovered would therefore not show.

**Round 2:** the front camera was never selected; the header read `cam back` throughout.

**Capture that would settle it:**

1. Select the front camera and open the MINI strip, so the header shows `intr`, `end`, `rtErr` and `cam`.
2. Screenshot both displays with the phone open.
3. Fold, then screenshot the outer display.
4. Unfold, then screenshot the inner display.
5. Repeat steps 2 to 4 while live.

Any non-zero `intr` or `rtErr`, or a state other than `live`, settles it as interrupted.

## F6 detach and background stop

### Counters across fold and unfold

**Scope of the evidence.** Round 2 is the evidence for fold and unfold, with the rear camera only. Its live folds were into outer landscape. In round 1 the counters were seen only on the inner display, before the phone was first closed at `f11`.

**What round 2 shows.** `didMoveToWindow` fired exactly once, when the view first attached. It did not fire again on any captured fold or unfold, idle or live. The background stop was never called.

| State | Step | win+ | win- | bg calls/acted | Frames |
|---|---|---|---|---|---|
| idle | round 1, inner display, fully open and half-open (95.9 to 107deg), before the first close | 1 | 0 | 0/0 | `f07` `f09` `f10` |
| idle | open, before any fold (round 2) | 1 | 0 | 0/0 | `r2-f01-d2` to `r2-f08-d2` |
| live | open, just after going live | 1 | 0 | 0/0 | `r2-f09-d2` `r2-f10-d2` |
| live | folded | 1 | 0 | 0/0 | `r2-f12-d1` `r2-f13-d1` |
| live | unfolded | 1 | 0 | 0/0 | `r2-f14-d2` |
| live | folded again, held for about 20 s | 1 | 0 | 0/0 | `r2-f16-d1` to `r2-f21-d1` |
| live | unfolded again | 1 | 0 | 0/0 | `r2-f22-d2` |
| idle | after stopping, open | 1 | 0 | 0/0 | `r2-f23-d2` `r2-f24-d2` |
| idle | folded, closed 45.1deg | 1 | 0 | 0/0 | `r2-f32-d1` `r2-f33-d1` |
| idle | unfolded | 1 | 0 | 0/0 | `r2-f34-d2` `r2-f35-d2` |

The F6 block in `r2-f34-d2` reads `state js=idle native=idle`, `win+ 1 win- 0`, `last attach in idle at 22:34:00`, `bgStop calls=0 acted=0`.

### Live state

**Round 2, rear camera:**

- **Throughout:** the state read `live` in every VISP frame from going live (`r2-f09-d2`, `Stream 0:00:00`) to the last live frame (`r2-f22-d2`, `Stream 0:00:53`). That span includes two folds and two unfolds.
- **Timer:** the on-screen stream timer kept counting without a reset (0:00:04, 0:00:12, 0:00:16, 0:00:21, 0:00:29 to 0:00:48, 0:00:53).
- **Other states:** no state other than `live` appeared in that span. No `reconnecting`, `error` or `idle` was seen.
- **Gaps:** two frames in that span show no readable state. `r2-f11-d2` is a blurred fold animation, and `r2-f15-d1` and `r2-f15-d2` are black. Frames are about 4 s apart, so a shorter state change would not show.
- **Stopped:** the stream was stopped between `r2-f22-d2` and `r2-f23-d2`, which reads `idle`.

**Round 1, front camera:** the state read `live` with `RELAY CONNECTED` on the outer display in portrait at `f57`, and again at `f60` to `f62`. `f58` and `f59` show only system UI. The timeline marks both displays lit at `f58` to `f60`. The F6 counters are not visible in any of these frames.

**Not shown:** a front-camera session, idle or live, across a fold with the counters visible, and a live fold into outer portrait.

## F7 pane frame

`ArrangementView` in `split` style mounted, and both `RNHostView` panes reported `onLayout`. The error boundary did not trigger.

### fullyOpen, inner landscape, 951x669

`f43`, `f44`, `r2-f25-d2`. The two panes sit side by side.

| Pane | Rect | Events | History |
|---|---|---|---|
| Primary (left) | 0,0 433.7x635 | 1 | 0,0 433.7x635 |
| Secondary (right) | 0,0 433.7x635 | 1 | 0,0 433.7x635 |

### partiallyOpen, inner portrait, 669x951

`r2-f26-d2`, `r2-f27-d2`, `r2-f28-d2`, at ticks #6, #10 and #14. The timeline puts the inner display at rot0. The PANES footer shows the status only, not the angle.

| Pane | Rect | Events | Distinct rects in order |
|---|---|---|---|
| Primary (top) | 0,0 669x373.7 | 4 | 0,0 433.7x635; 0,0 455.7x635; 0,0 585x373.7; 0,0 669x373.7 |
| Secondary (bottom) | 0,0 669x421.3 | 4 | 0,0 433.7x635; 0,0 371.7x635; 0,0 585x421.3; 0,0 669x421.3 |

### closed, outer landscape, 678x466

`f48`, `r2-f29-d1`, `r2-f30-d1`, `r2-f31-d1`. Only the Primary pane is on screen, and it fills the safe area. The Secondary pane is not visible, so its rect is not captured.

| Pane | Rect | Events | Distinct rects in order |
|---|---|---|---|
| Primary, round 1 | 0,0 594x432 | 5 | 0,0 433.7x635; 0,0 594x432; 0,0 433.7x635; 0,0 455.7x635; 0,0 594x432 |
| Primary, round 2 | 0,0 594x432 | 5 | 0,0 433.7x635; 0,0 455.7x635; 0,0 585x373.7; 0,0 669x373.7; 0,0 594x432 |

### Does Primary settle?

Yes, in every pose captured. Primary held one rect while each pose lasted, with no further events:

- 433.7x635 open in landscape
- 669x373.7 half-open in portrait, across three frames at ticks #6 to #14
- 594x432 closed in landscape

The in-between rects 455.7x635 and 585x373.7 appeared only between poses.

### Does the split follow the fold?

In half-open portrait, apparently yes. The PANES view does not show the reserved regions, so this is inferred from matching coordinates. The two panes are unequal, and the black band between them falls where round 1 measured the fold `division` region, `0,455.5 669x40` (`f09`, `f10`):

- **Primary:** starts at the top inset, 82, and is 373.7 tall, so it ends at 455.7.
- **Secondary:** 421.3 is 951 - 34 - 495.5. It runs from the end of the division, 495.5, to the bottom inset.

When fully open in landscape the split is even, at 433.7 each, and has no division.

### Fit to the safe area

The rects match the window minus the safe insets:

- 433.7 x 2 is about 951 - 84.
- 635 = 669 - 34.
- 669 = 669 - 0 - 0.
- 594 = 678 - 84.
- 432 = 466 - 34.

### Footer clock

The PANES footer clock stays fixed while it is mounted: 22:20:02 in round 1 and 22:35:43 in round 2. Order the PANES frames by tick.

## F8 scene lifecycle

Yes. The app uses the scene lifecycle.

- **Scene delegate:** `ios/VISP/SceneDelegate.swift` subclasses ExpoAppSceneDelegate (controller, idle baseline on device, build d874dc9).
- **Info.plist:** in `apps/native/ios/VISP/Info.plist`, line 82 holds the `UIApplicationSceneManifest` key. Its configuration sets `UISceneDelegateClassName` to `$(PRODUCT_MODULE_NAME).SceneDelegate` (line 94) and `UIApplicationSupportsMultipleScenes` to `false` (line 85).
- **Generated file:** the `ios/` folder is regenerated at each build, so these values come from the Expo config, not from hand edits.

## F9 pocket crowding

**Verdict: Unresolved: live in portrait on the outer display was not captured.**

The pocket-controls decision cannot be taken from phase 0. It needs one capture of the live overlay on the outer display in portrait, with no debug panel and no MINI strip.

Known so far, none of which is a crowding verdict:

- **Clipping by system chrome.** System chrome clips app controls on the outer display in both orientations, idle and live:
  - D2, portrait: the cutout and status stack cut `Settings` off. It shows as "Sett..." in `f51`, `f57` and `f60`, the last two live.
  - D3, landscape: the top-left pill and the live notice start under the cutout.
- **App controls in landscape, live.** No app control covers another app control. This was judged with the MINI strip covering the zoom row, so the zoom row was not checked.
- **Idle.** Idle controls fit in both orientations apart from D2 and D3 (controller, idle baseline on device, build d874dc9). The round 1 idle frames agree: `f39` to `f41`, `f51`, `f52`, `f56`, `f63` and `f64`.

### Live, outer display, landscape

The live overlay was seen on the outer display, 678x466, with the MINI strip and the rear camera (`r2-f12-d1`, `r2-f13-d1`, `r2-f16-d1` to `r2-f21-d1`). From top to bottom:

1. The top row: `RELAY CONNECTED`, `STAB`, `Info`, `Settings`.
2. The two-line notice "Only VISP receives this stream...", full width.
3. The camera summary.
4. The `Stream` timer.
5. `LOCK AE/AF`, the exposure slider, and the exposure label.
6. The link stats row: bitrate, network RTT, loss.
7. The Stop row: flip, MIC, Stop, rotate.

No app control covers another app control.

**The cutout.** In these frames, at 2.36 px per point, the `RELAY CONNECTED` pill spans about x 20 to 175 and y 8 to 37. That puts its left end inside the reserved region `0,0 84x103.7`, and the camera cutout shows just below it. The notice's top-left corner, from y 80, also starts inside that region. This is D3 again, now with the live overlay.

**Not judged.** The zoom row is hidden under the MINI strip, which the spike placed there, so whether the zoom row fits was not checked. The overlay leaves little of the preview uncovered.

### Live, outer display, portrait: not captured

- **Round 1:** only the top row was visible (`f57`, `f60` to `f62`). `RELAY CONNECTED`, `STAB`, `Info` and `Settings` sit in one row without overlapping each other, and the system status stack covers `Settings` (D2). The rest of the overlay was hidden behind the full debug panel.
- **Round 2:** the outer display was never in portrait while live. The timeline reports the device landscapeLeft for `r2-f16` to `r2-f21`, and the window stayed 678x466.

## Outer display while open

While the phone is open and VISP runs on the inner display, the outer display sometimes lights. It then shows either the system "slide to show camera" control on black with a green dot near the top right, or black with only the green dot. VISP never rendered on the outer display while the inner display showed VISP.

**The camera control** appeared at these ticks. The inner display showed:

| Tick | Inner display |
|---|---|
| `r2-f09-d1` | VISP live, landscape, `Stream 0:00:00` (`r2-f09-d2`) |
| `r2-f14-d1` | VISP live, landscape, `Stream 0:00:21` (`r2-f14-d2`) |
| `r2-f23-d1` | VISP idle, landscape, just after stopping (`r2-f23-d2`) |
| `r2-f34-d1`, `r2-f35-d1` | VISP idle, upside-down, panel open (`r2-f34-d2`, `r2-f35-d2`) |

In round 1 the control appeared at `f05`, `f06`, `f15`, `f30`, `f31`, `f46`, `f54`, `f58` and `f59`. The inner display was not captured at those ticks.

**Black with only the green dot** appeared at:

- `r2-f08-d1`, while the inner display showed VISP idle in landscape (`r2-f08-d2`).
- `r2-f15-d1`, while the inner display was also black (`r2-f15-d2`), during a fold.

**The reverse case:** when the phone is closed and VISP runs on the outer display, the inner display is black with the green dot (`r2-f12-d2`, `r2-f16-d2`, `r2-f31-d2`).

## Defects

### Known from the baseline

- **D1. Inner display, landscape:** the vertical status rail covers the Settings button (controller, idle baseline on device, build d874dc9).
  - Seen again in `f01` and `f02`, and in every inner-landscape VISP frame from `r2-f00-d2` to `r2-f24-d2`, both idle and live.
  - The readout puts the occlusion at 867,0 84x124 (`f03`, `r2-f01-d2`).
- **D2. Outer display, portrait:** the camera cutout and status stack cover Settings (controller, idle baseline on device, build d874dc9).
  - Seen again in `f51`, `f52`, `f56` and `f63`, idle, and in `f57` and `f60` to `f62`, live.
  - The readout puts the occlusions at 399.7,29.3 37x37 and 382,0 84x195.7 (`f11`).
- **D3. Outer display, landscape:** the camera cutout sits at the left edge under the status pill, and the top-left controls are not inset for it (controller, idle baseline on device, build d874dc9).
  - Seen again idle in `f39` to `f41`.
  - Seen live in `r2-f12-d1`, `r2-f13-d1` and `r2-f16-d1` to `r2-f21-d1`, where both `RELAY CONNECTED` and the live notice start inside the region.
  - The readout puts the occlusions at 29.3,29.3 37x37 and 0,0 84x103.7 (`f12`, `r2-f32-d1`), with a left safe inset of 84 that the top-left pill ignores.
- **Inner display, portrait:** fine (controller, idle baseline on device, build d874dc9).

### New, observed in these frames

None. Neither round shows a black preview, a wrong rotation, clipping, or an overlap beyond D1 to D3, other than what the debug panel or the MINI strip caused.

### C1. Inner display, rotate button: still a candidate

The rotate button calls `lockAsync(PORTRAIT_UP)` when the app is in landscape. On the inner display, PORTRAIT_UP resolved without rotating (F3, runs 1 to 3), so the button may do nothing there and show no error.

In round 2 the window stayed 951x669 landscape from `r2-f02-d2` to `r2-f08-d2`, when the person was asked to tap the button. No frame shows the tap itself or a toast, so it is not known whether the button was pressed.

### C2. Inner display, Go Live locks the wrong landscape direction: not reproduced

The stream went live from the inner display in landscape between `r2-f08-d2` (idle) and `r2-f09-d2` (live).

- The window stayed 951x669 in the same direction, with the status rail still at the right (`r2-f09-d2`, `r2-f10-d2`, `r2-f14-d2`, `r2-f22-d2`).
- A lock to the opposite landscape direction would have turned the UI 180 degrees, and it did not.
- The `locked` value itself was not on screen while live from the inner display, because only the MINI strip was shown.

## Not captured

- **Front camera on fold (F5).** No frame shows the front camera with the interruption counters visible across a fold or unfold, idle or live.
- **lockAsync in portrait (F3).** lockAsync was never run in fullyOpen inner portrait or in closed outer portrait.
- **More pane poses (F7).** PANES was not captured half-open in landscape, closed in portrait, or fully open in inner portrait. The Secondary rect on the outer display was not captured either.
- **Live portrait overlay (F9).** No frame shows the live overlay on the outer display in portrait with the panel out of the way.
- **Rotate button (C1).** No frame shows the rotate button tap on the inner display.
- **Live lock value (C2).** No frame shows the `locked` value while live from the inner display.
- **Out of scope by ruling:** Split View, upside-down portrait, and the opposite landscape direction on each display are not captured. Upside-down appears once by chance, in `r2-f34-d2`.

## Phase 1 device round (2026-12-15)

One recording on the real Duo, 11:42:11 to 11:43:27, with the phase 1 build at `1728ce6` plus the measuring panel, built on Xcode 27.3. Frames are named `p1-fNN-d1` (outer display) and `p1-fNN-d2` (inner display). This round closes two items from "Not captured" and checks the task 7 fix.

The rotate button is hidden on the inner display from this branch on, because the lock resolves without rotating there (F3); the tap itself was never observed (C1).

### Front camera across a fold (closes F5)

- The front camera was active from `p1-f10-d2` to `p1-f20-d1`: open, folded, open, folded, then live while folded.
- The counters read `intr=1 end=1 rtErr=0 | win+1 win-0` in every one of those frames. They read the same in the rear-camera frames before the switch (`p1-f04-d2`, `bg 1/0`), so the one interruption came from an earlier trip to the background, not from a fold.
- The preview kept showing a picture in every front-camera frame.
- iOS does not interrupt a front-camera session on fold or unfold. The task 6 stop gate is cleared and task 8 stays skipped.

### Cameras by facing: task 6 skipped

- `front` resolved to `Front Camera | BuiltInWideAngleCamera` and showed the person holding the phone on the inner display (`p1-f10-d2`, `p1-f12-d2`) and on the outer display (`p1-f11-d1`, `p1-f15-d1`).
- `back` resolved to `Back Dual Wide Camera` and showed the room in every pose, here and in phase 0.
- The direction coordinator still reports an empty forward list (`p1-f15-d1`), so it would add nothing.
- This meets the plan's skip condition for task 6. Not checked: the front camera in the half-open pose.

### Task 8: skipped

Task 8 is skipped: there is no detach and no background stop across folds (F6), and the front camera now shows the same (see "Front camera across a fold").

### Insets with the vertical status rail turned off

Task 7 sets `verticalBarBehaviorIOS="disabled"` on hinge devices. With it, the status bar runs along the top in every pose captured and the side insets are zero.

| Pose | Safe insets | Occlusions | Frames |
|---|---|---|---|
| Open, inner, landscape 951x669 | t82 b34 l0 r0 | 807,0 144x82 | `p1-f04-d2`, `p1-f07-d2` |
| Open, inner, portrait 669x951 | t82 b34 l0 r0 | 525,0 144x82 | `p1-f05-d2`, `p1-f06-d2` |
| Folded, outer, portrait 466x678 | t82 b34 l0 r0 | 399.7,29.3 37x37 and 244.3,0 221.7x82 | `p1-f15-d1`, `p1-f16-d1` |

- The fix works through the top inset, not the side insets. The `left` and `right` safe-area edges that task 7 adds are inert while the rail is off.
- D1 is fixed: Settings sits below the status area on the inner display in landscape (`p1-f01-d2` to `p1-f03-d2`).
- D2 is fixed: the whole top row is below the cutout and status bar on the outer display in portrait (`p1-f11-d1`, `p1-f15-d1` to `p1-f20-d1`).
- D3 is not checked: no frame shows the outer display in landscape.

### Live on the outer display in portrait (closes the F9 gap)

Live with the front camera while folded, `Stream 0:00:02` to `0:00:10`, state `RELAY CONNECTED` (`p1-f17-d1` to `p1-f19-d1`).

- The top row, the destination banner, the info line, the stats HUD, the zoom chip and the bottom row do not overlap each other, and nothing is under the cutout.
- The only overlap is the measuring panel's own DBG button over the banner, which does not ship.
- No chat or alerts were on screen, so crowding with those is still unknown.

### Still not captured

- The rotate button tap on the inner display (C1). The window turned to portrait and back between `p1-f04-d2` and `p1-f07-d2`, but no frame shows whether a tap or a physical turn caused it.
- The outer display in landscape with the rail off (D3).
- A stream sitting in `reconnecting` across folds (plan review focus 3).

## Phase 1 continuity

One live stream on the real Duo to staging on 2026-12-15, with the phase 1 build at `1728ce6` plus the measuring panel. Frames are named `c-fNN-d1` (outer display) and `c-fNN-d2` (inner display).

**Result: passed for three fold cycles. The plan asked for ten cycles and a rotation, which this run does not cover.**

| Check | Evidence |
|---|---|
| The phone never left the live state | State pill `RELAY CONNECTED` in every frame from `c-f06-d2` (11:50:50) to `c-f21-d2` (11:51:50) |
| One unbroken stream | Stream timer runs from 0:00:03 to 0:01:02 with no reset; clock minus timer stays at 47 to 48 s |
| No interruption, runtime error or detach | `intr=2 end=2 rtErr=0 | win+1 win-0 | bg 2/0` before going live (`c-f04-d2`) and in every later frame |
| Format unchanged | `Front camera · 1080p · 30 fps · SRT` in every legible frame |
| One session on the relay | Staging `relay_stream_session`: one row, 11:50:48.006 to 11:51:52.206, 64 s, `srtConn`. Read by Joni with a read-only query |

Poses reached while live, from the panel's hinge status: `closed` three times, `partiallyOpen` four times, `fullyOpen` four times.

### Not covered

- **Ten cycles.** Three were run here. Phase 0 added two folds and two unfolds on the rear camera (F6).
- **Rotation while live.** The window stayed 669x951 on the inner display and 466x678 on the outer display.
- **Resolution on the relay.** The database does not store it. The phone's info line is the only evidence.
- **A stream in `reconnecting` across folds** (plan review focus 3). Not run.
- **Outer display in landscape with the rail off (D3).** The phone was held sideways while folded (`c-f00-d1` to `c-f02-d1`), but the app stayed in portrait. The likely cause is the orientation lock the app sets when a stream stops, left from the 11:43 test. Not verified.

### Microphone warning

The app showed "No microphone signal" from `c-f10-d2` (0:00:19) until the stream stopped. It appears when the microphone level stays under 0.02 for 15 s while live (`src/app/index.tsx`). Joni reports the room was silent. The microphone was not tested with sound across a fold.
