# iPhone Duo support for the VISP native app

Date: 2026-12-14
Status: draft, waiting for approval
Sources: https://expo.dev/blog/supporting-iphone-duo, the Expo SDK docs for `expo-hinge`, `ArrangementView` and `RNHostView`, and the UIKit and AVKit headers in the iPhoneOS 27.2 SDK

## Why

A streamer with a Duo will fold it, open it and stand it on a table in the middle of a broadcast. The stream must not notice any of that. Once that holds, the open phone has room for two things a slab phone cannot do. The inner screen can show a clean picture on one side of the fold and the controls on the other. The outer screen can face the person in front of the lens and show them the picture and the chat.

This is my reading of the goal. Joni approved the idea set (stream continuity, pocket mode, control room, tabletop) and then asked for the option of using both screens at once in the first pass. They have not stated the why in their own words.

## What exists today

Paths are relative to `apps/native/`.

- The app is one screen, `src/app/index.tsx`. `VispSrtView` fills the window and React Native overlays float on top: camera controls, floating chat, link stats, alerts, the BRB banner, the viewer overlay and OBS control.
- The app runs Expo SDK 57. `expo-hinge`, `ArrangementView`, reserved regions and rail control need SDK 58 and iOS 27.1.
- JS locks the interface orientation at go-live (`lockCurrentOrientation`, `index.tsx:107`, awaited at `index.tsx:819`). A throw there aborts go-live. On stop, `restoreGeneralOrientationLock` is awaited uncaught at `index.tsx:757`, before `endBrb` at `index.tsx:759`. A throw there shows an error toast and never ends the BRB hold.
- Native pins the output orientation on its own. `start()` sets `lockedOrientation` (`VispSrtView.swift:1166`), the encoder size derives from it, and reconnects reuse it (`VispSrtView.swift:1225`). A fold during a stream should not rotate the outgoing video. Nobody has checked this on a Duo.
- Before go-live, `currentOrientation()` (`VispSrtView.swift:1640`) prefers the interface orientation. The view's bounds override it only when the view is landscape-shaped while the interface says portrait. That override is deliberate. It covers a layout race after `lockAsync`, and the orientation button (`toggleOrientation`, `index.tsx:860`) depends on it.
- The preview is aspect-fill (`VispSrtView.swift:221`), so it crops to fill the screen.
- `VispSrtView` suspends when it leaves its window, but only in `idle`, `preparing` and `error` (`VispSrtView.swift:262`). A live stream is exempt. After a suspend, JS prepares the camera again only when the camera node or the app state changes (`index.tsx:521`), so an idle detach leaves the preview black.
- The module knows two cameras by position, `back` and `front` (`VispSrtView.swift:1837`). It caches the list once, and the flip button picks the other one (`index.tsx:1089`).
- `prepare()` fails with `device-unavailable` when there is no camera (`VispSrtView.swift:287`). Without a camera the app cannot reach `connecting` or `live`.
- `ObsControls` owns the OBS status, its three-second poll, the scene sheet and the Watch scene-command listener (`src/components/obs-control-button.tsx`). It mounts inside the control tree (`stream-camera-controls.tsx:444`).
- Native already has a tap on the mixer's video output that feeds a display layer (`PictureInPictureFrameTap`), and JS already syncs a snapshot of stream state, viewers and recent chat to native for the Watch (`WatchBridge.sync`).
- The floating chat clamps to the window size, not the safe area (`floating-chat.tsx:104`). `StreamCameraControls` applies top and bottom safe-area edges only. The three banners apply top only.
- The dev machine has Xcode 27.2 and an iPhone Duo simulator.

## Goals

1. Folding, unfolding and rotating while live changes nothing in the outgoing video. Same resolution, same orientation, same camera, no reconnect, and the stream state never leaves `live`.
2. Go-live and stop work in every pose.
3. On the Duo, no control or readout sits under the vertical rail, the fold, the inner camera or the Dynamic Island.
4. Open and half-open show two panes, the picture and a control deck.
5. Folded while live shows a reduced control set, called pocket mode here.
6. With the phone open and one option switched on, the outer screen shows a monitor for the person in front of the lens.
7. Standard iPhones, Android phones and web look and behave exactly as they do now.

## Non-goals

- Fold to BRB, dual-output framing and a Split View companion layout. Split View only has to not break.
- Controls on the outer screen while the phone is open. The first pass is display only.
- Sending the monitor to an HDMI or AirPlay display. The same view could serve that later through the external-display accessory.
- Android foldables. `ArrangementView` and the scene accessory are iOS only, so Galaxy Fold and Pixel Fold keep today's layout.
- iPad. `supportsTablet` stays false.
- Any redesign of the layout a standard iPhone shows.

## Anti-goals

- A pose change that restarts the encoder, switches camera, reconnects or drops the session.
- A pose in which the streamer cannot reach stop or mute.
- A layout that switches on hinge angle. The Expo docs say hinge state is for interactions and effects, not layout, and an angle threshold flickers in a shaking hand.
- An outer screen that costs the outgoing stream frames.

## Constraints

- Stream continuity beats everything else here. No layout change may touch the capture session or the encoder.
- Every Duo-specific path is gated on a device with a hinge and falls back to today's behaviour everywhere else. That gate is what keeps goal 7 true.
- The deployment target follows SDK 58's minimum. If that is above 16.4, raise it and tell Joni, because it drops users on older systems.
- No new settings visible by default.
- The deck and the outer screen follow the existing visual identity: signal-state colors, Barlow and Plex Mono, no neon, no gradients. They reuse existing components before adding new ones.
- The source of truth for native config is `app.json`, the config plugins and `modules/visp-srt`. `ios/` is committed generated output, so a native config change includes a prebuild and the resulting `ios/` diff. `android/` is not committed.
- This work needs no database change. Do not run migrations from a local checkout.

## Approaches

### A. System-arranged panes (picked)

One `ArrangementView` in `split` style holds two panes. Primary is the picture, Secondary is the deck, and React Native content goes in through `RNHostView`. iOS decides whether the panes sit side by side or stacked and keeps them off the fold. Control room and tabletop become the same layout arranged two ways, so there is one layout to build and test instead of two.

The camera view stays out of the arrangement. It remains a root-level sibling, as it is today, and takes its frame from the picture pane's measured layout. Changing a view's frame does not re-parent it, so the view never leaves its window.

Risk: nobody has shown that `RNHostView` inside `ArrangementView` reports a stable pane frame through a fold. Phase 0 tests that.

### B. Manual split from reserved regions

Read the fold's `division` frame from `useReservedRegions()` and lay out two React Native panes ourselves. The camera view never moves in the tree and no SwiftUI hosting is involved. The Expo post marks this pattern as one to avoid, and we would own every pose, rotation and Split View case by hand.

### C. Insets only

Keep the floating overlay layout in every pose and fix the rail and fold insets. This is the cheapest option and delivers goals 1 to 3, but none of the pose layouts. It is phase 1 of approach A anyway.

### The pick

A, with B as the fallback if the phase 0 spike fails. Joni approved the idea set and left the build approach to me, so this pick is my call.

The outer screen has one supported route, described in phase 3, so it has no alternatives to weigh.

## Design

The work ships as four pull requests. Each one is shippable alone.

### Phase 0: upgrade and baseline

1. Upgrade the native app from SDK 57 to SDK 58 in its own pull request, with the regenerated `ios/` diff. Check `apps/obs-remote` too, since it is the other Expo app in the repo.
2. Find out whether the Duo simulator has a camera feed. If it does not, the app cannot go live there, and every live check below needs a real Duo.
3. Run the app through every pose and rotation, idle and live, plus Split View. Record each defect with the pose that produced it. Measure the window size in each pose.
4. Answer these with throwaway code:
   - Does `lockAsync` reject in any pose?
   - What does `windowScene.interfaceOrientation` report with the phone open, in both rotations?
   - What do the `back` and `front` camera positions resolve to in each pose, and what does iOS do to a running front-camera session on fold?
   - Does a fold detach the camera view from its window or deactivate the scene long enough to trigger `stopForBackgroundVideoUnavailable`?
   - Does `RNHostView` inside `ArrangementView` report a stable pane frame through fold, unfold and rotation?
   - Does the SDK 58 app use the scene lifecycle, which the accessory in phase 3 needs?

Done when the defect list, the window sizes and the six answers are written down. If the pane-frame answer is no, phase 2 uses approach B.

### Phase 1: the stream survives the fold

Every visible change in this phase applies on a device with a hinge only.

1. Neither go-live nor stop depends on the interface lock. A rejected `lockAsync` is caught and ignored at `index.tsx:819` and `index.tsx:757`, and the native pin stays the source of truth.
2. Output orientation follows how the device is held and never the shape of the picture pane. `currentOrientation()` already prefers the interface orientation, so the change is narrow. On a hinge device the bounds override must not fire because of the pane's shape. The override stays as it is on every other device, because the orientation button depends on it.
3. If phase 0 shows the Duo refuses the orientation button's lock, hide that button on the Duo. The streamer rotates the phone instead.
4. A pose change never switches camera. On a hinge device the flip button offers the cameras facing the streamer and the cameras facing away, read from `AVCaptureDeviceDirectionCoordinator`, instead of the cached `back` and `front` pair. If phase 0 shows iOS itself interrupts a front-camera session on fold, the stream holds its last state and reconnects the camera without restarting the encoder, and this spec gets a note.
5. The stream screen turns the vertical rail off with `verticalBarBehaviorIOS="disabled"` on its `StatusBar` (`index.tsx:1263`). Sign-in and setup keep the rail.
6. Overlays respect left and right insets as well as top and bottom: camera controls, the three banners, the toast and the floating chat. The floating chat clamps to the safe area and stays out of `occlusion` regions.
7. An idle fold must not leave the preview black. If phase 0 shows a detach, the camera prepares again when the view returns to a window.

Done when ten cycles of fold, half-open, open and rotate during a live stream produce no `reconnecting` state on the phone and one continuous session of unchanged resolution on the relay.

### Phase 2: pose layouts

One rule picks the layout. A device with a hinge whose window is regular width shows two panes. Everything else renders today's tree. Folded and the narrow Split View window are compact width, so they get today's tree. The builder sets the width threshold from the phase 0 measurements. Hinge angle decides nothing.

Before any layout switch, lift the OBS state out of `ObsControls` to the screen, so swapping the control tree does not drop the OBS status, close the scene sheet or lose a Watch scene command. The rest of the stream state already lives in `index.tsx` above the layout.

#### Open and half-open: picture and deck

```
Open, held like a book           Half-open on a table

+-----------+-----------+        +-----------------------+
|           | LIVE 0:42 |        |                       |
|           | link stats|        |        picture        |
|  picture  | chat      |        |                       |
|           | chat      |        +------- fold ----------+
|           | chat      |        | LIVE 0:42  link stats |
|           | [stop][mic]|       | chat                  |
+-----------+-----------+        | [stop] [mic] [cam]    |
          fold                   +-----------------------+
```

The picture pane letterboxes the preview to the aspect the stream has, or would have if it started now, so the picture does not jump at go-live. It holds only what has to sit on the picture: zoom, tap to focus and expose, and the caption and watermark preview. The folded layout keeps today's aspect-fill.

The deck pane holds, top to bottom:

1. A status strip with stream state, elapsed time, the audio tier and viewer counts.
2. Link stats, always expanded. Reuse `LinkStatsHud`.
3. Chat as a docked list with alerts inline at the top. The floating chat does not render while the deck shows, and its saved position stays for the folded layout. The existing chat on/off preference still applies.
4. A transport row pinned to the bottom with go live or stop, mute, camera switch, end BRB while holding, OBS scenes, the outer screen switch from phase 3 and settings.

Tabletop is the same two panes. iOS stacks them across the fold when the phone is half-open, so it needs no layout of its own.

#### Folded and live: pocket mode

When the hinge reports `closed` and a stream session is running, the overlay shrinks to what the Watch already shows, which is stream state, elapsed time, audio tier, viewers and the current OBS scene, plus mute and stop. One more button brings today's full overlay back, and the same button collapses it again. Nothing moves into the settings sheet. Folded and idle keeps today's full layout, because that is when the streamer sets things up.

If phase 0 shows today's full control set already fits the outer screen without crowding, skip pocket mode and say so. That is my call, and Joni can overrule it.

### Phase 3: both screens at once

With the phone open, the outer screen faces the same way as the rear cameras. It becomes a monitor for whoever is in front of the lens. That is the guest when someone else holds the phone, and the streamer when they film themselves with the rear cameras.

The mechanism is `UISceneAccessory.cameraCapture(sceneConfiguration:)`, registered on the view controller that hosts `VispSrtView` with `registerSceneAccessory`. Both are in the iPhoneOS 27.2 SDK from iOS 27.1. The header says the system may present the content while the app is in the foreground with an active capture session, and that the system decides whether and where. That the Duo presents it on the outer screen while open comes from third-party write-ups of Apple's tech talk, not from the header. Those write-ups also say this is the only supported way to use both screens, and that it needs real hardware to test.

The option is one switch in the deck's transport row, labelled "Outer screen". It is off by default, persists like the other preferences, and only shows while the registration's `isAvailable` is true. The switch sets the registration's `isEnabled`.

The outer screen is display only and built in Swift inside `modules/visp-srt`, with no second React Native surface. It shows:

1. The program picture, from a second tap on the mixer like the one `PictureInPictureFrameTap` uses. It is mirrored when `AVCaptureDeviceDirectionCoordinator` says the active camera faces the outer screen's viewer.
2. Stream state, elapsed time and the audio tier.
3. The most recent chat messages, when the chat preference is on.

Items 2 and 3 come from the snapshot JS already syncs to native for the Watch. If that sync only runs with a paired Watch, it runs for the outer screen too.

Enabling the switch must not touch the capture session or the encoder. Compare encoded frames per second with the outer screen on and off. If the tap costs the stream anything, the outer screen drops its own frames first.

Folding the phone ends the accessory, and the app's main window moves to the outer screen as usual. Nothing in the app has to handle that.

Done when, on a real Duo, switching the option on while live shows the monitor on the outer screen with no change in the outgoing video, and switching it off or folding the phone removes it cleanly.

## Testing

- The output-orientation decision is a pure function with a Swift test next to `RetryPolicyTests` and `PreviewFramePolicyTests`.
- The layout pick is a pure function in `src/lib` with a `bun test`.
- A manual pass on the Duo simulator covers folded, half-open and open, both rotations, idle, live and reconnecting, and Split View, as far as the simulator's camera allows.
- A regression pass covers one standard iPhone and one Android phone. Both must be unchanged.
- The continuity check and all of phase 3 need a real Duo.

## Left to the builder

- How the picture pane's frame reaches the camera view.
- How much of `index.tsx` to pull out to make the deck. Extract what the deck needs and no more.
- Deck and outer screen spacing and type sizes within the visual identity.
- The exact inset fix per overlay.
- The regular-width threshold.
- Where the scene delegate for the accessory lives and how it finds the mixer and the snapshot.

## Open questions for Joni

1. Is there a real Duo to test on? Phase 3 cannot be verified without one, and phases 1 and 2 can only be checked while idle if the simulator has no camera.
2. Is display only acceptable for the outer screen in the first pass? A streamer filming themselves with the rear cameras would have to turn the phone around to mute or stop.
3. Is leaving Android foldables on today's layout acceptable for this round?
