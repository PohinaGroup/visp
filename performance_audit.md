# VISP Performance Audit

Audit date: 2026-11-20  
Base commit: `fd4e8540825d114618fc537e0ab8155e1beef72a`  
Scope: full monorepo working tree (including existing local edits): `apps/server`, `packages/api`, `packages/db`, `packages/auth`, `packages/object-store`, `deploy/compositor`, `deploy/relay`, `deploy/app`, `deploy/systemd`, `apps/obs-plugin`, `apps/native`, `apps/obs-remote`, `apps/web`, `apps/admin`, `apps/multichat`, `apps/typography`, `apps/fumadocs`, and `packages/ui`. No application code was changed during this audit.

VISP relays live SRT/SRTLA/RTMP video and runs a control plane for publishing devices, Direct platform outputs, Cloud Studio compositing, chat, OBS control/backup, and caption export. Media encoding runs on relay hosts. PostgreSQL, Elysia/tRPC, Better Auth, provider integrations, and the Typography worker run on the app host.

The highest-leverage issue to fix first is **database connection ownership**: long-lived chat/bot advisory locks and `LISTEN` clients share the same 20-connection pool that serves authentication, hooks, and API requests, while `packages/auth` instantiates a second independent pool. Increasing `pool.max` delays exhaustion without fixing the ownership model. Right behind that are missing hot-path PostgreSQL indexes, unbounded FFmpeg threads and 30 fps static PNG re-decoding on relay/app hosts, and critical native mobile frame/audio hot paths on iOS and Android.

---

## Scope, Confidence, and Summary

The assumed deployment is one app host, one or more relay hosts, and tens of concurrent broadcasters, plus mobile IRL publishers and Typography uploads up to the permitted 1 GiB. Actual production concurrency, database settings, and host memory were not measured.

Three findings include isolated runtime probes executed against disposable PostgreSQL or stubbed handlers/storage writers. All remaining findings were verified by direct source inspection across the codebase and are explicitly labeled as static source analysis so production measurements can guide prioritization where load depends on live traffic or hardware.

| # | Finding | Domain | Priority | Evidence |
| --- | --- | --- | --- | --- |
| 1 | Chat locks and duplicate auth pool exhaust PostgreSQL connections | Backend / DB | **Must fix** | Runtime probe (disposable Postgres) + source |
| 2 | Unthrottled, uncached 64 MiB Argon2id on `/api/mediamtx/auth` | Backend / Auth | **Must fix** | Source analysis |
| 3 | Missing database indexes cause full-table scans on hot paths | Database | **Must fix** | Schema & query audit |
| 4 | Blocking PNG validation and multi-second S3/Polar I/O inside DB transactions | Backend / DB | **Must fix** | Source analysis |
| 5 | Unbounded `libx264` threads, 3× crossfade encodes & 30 fps static PNG re-decode | Media / Relay | **Must fix** | Source analysis |
| 6 | iOS full-frame CPU offscreen compositing on a fixed 720p ARGB canvas | Mobile (iOS) | **Must fix** | Source analysis |
| 7 | Android real-time audio thread runs O(N²) `ArrayList<Byte>.removeAt(0)` + WS send | Mobile (Android) | **Must fix** | Source analysis |
| 8 | iOS ~47 Hz `@MainActor` audio loop, unbounded isolation buffer & broken Watch dedup | Mobile (iOS) | **Must fix** | Source analysis |
| 9 | Studio polls reload unchanged scenes/assets + duplicate 1 s health writes | Media / API | **Should fix** | Runtime probe (stubbed DB) + source |
| 10 | Typography export copies full file twice in RAM and runs jobs strictly serially | Backend / Media | **Should fix** | Runtime probe (64 MiB buffer) + source |
| 11 | Static BRB cards re-blur/encode per target; highlights double-transcode & fork 8 `awk`/s | Media / Relay | **Should fix** | Source analysis |
| 12 | Double `getSession()`, 50-col `SELECT * FROM app_user` & inline `DELETE FROM auth_cache` | Backend / Auth | **Should fix** | Source analysis |
| 13 | Unbatched 60 s OBS WS revalidation, per-message `pg_notify`, uncached tokens & inline backup S3 sync | Backend / API | **Should fix** | Source analysis |
| 14 | Primary `{$APP_DOMAIN}` Caddy vhost omits `encode zstd gzip` & immutable asset caching | Infra / Edge | **Should fix** | Source analysis |
| 15 | Cold-spawning Chromium per text/alert, O(N²) CDP buffering & missing Direct encoder/probe caps | Media / Relay | **Should fix** | Source analysis |
| 16 | OBS Plugin blocks UI thread on multi-GB copies/hashes/disconnects; 5 s no-op DB heartbeats | OBS Plugin / API | **Should fix** | Source analysis |
| 17 | Studio drag/resize root re-renders, `iframe[srcDoc]` reload storm & WebRTC teardown | Web (Studio) | **Should fix** | Source analysis |
| 18 | Unbounded, uncancellable polling loops and stale-project race in Typography | Web (Typography) | **Should fix** | Source analysis |
| 19 | Android UI-thread 8–33 MB overlay bitmaps, uncached `MediaCodecList` & unpaused 3 s polls | Mobile | **Should fix** | Source analysis |
| 20 | SRTLA per-packet O(N) scans/allocs, sync Watch JPEG on `@ScreenActor` & HaishinKit frame churn | Mobile (Native) | **Should fix** | Source analysis |
| 21 | Admin alerts & KPIs repeatedly aggregate historical samples | Backend / Admin | **Measure & optimize** | Source & SQL trace |
| 22 | Caption playback rebuilds complete transcript and timeline word lists | Web (Typography) | **Measure & optimize** | Source trace |
| 23 | Web/Admin bundle bloat, cross-app Tailwind `@source`, blanket `invalidateQueries()` & `/overlay` auth | Web / UI | **Measure & optimize** | Source analysis |
| 24 | Secondary backend, relay, mobile, OBS plugin & UI hygiene items | Cross-stack | **Measure & optimize** | Source analysis |

---

## Part I — Must Fix

### 1. Chat locks and duplicate auth pool can exhaust PostgreSQL connections

**Priority: Must fix.** This is a hard availability cliff under default configuration.

`tryAdvisoryLock()` checks out a `pg.PoolClient` from the shared query pool (`DEFAULT_POOL_MAX = 20`) and holds it for the entire lifetime of the lock. Each running chat bot pins one connection, and each Twitch or YouTube connector pins another. Four baseline connections per server instance are also permanently pinned: one `visp:path-reconciler` lock, one `cache-bus` `LISTEN` client, and two separate `LISTEN` clients in `startChatFanout` (`visp_chat` and `visp_chat_refresh`).

With just 5–8 active broadcasters running bots and connectors, steady-state demand occupies every slot in the default 20-connection pool:

```text
3 notification listeners (cache-bus + visp_chat + visp_chat_refresh)
1 path reconciler advisory lock
8 bot locks (or 5–6 streamers with bot + Twitch + YouTube)
8 Twitch connector locks
────────────────────────
20 connections permanently held (0 left for requests)
```

In addition, `packages/auth/src/index.ts` (`createAuth()`) calls `createDb()` to construct a **second independent `pg.Pool`** (`max: 20`) rather than sharing `@VISP/db`'s pool, doubling per-process Postgres connections to up to 40. Neither pool configures `statement_timeout` or `idle_in_transaction_session_timeout`.

**Verified case.** A disposable PostgreSQL instance used the installed `pg` client with `max: 20`. The probe acquired the listeners and locks listed above, then submitted `select 1`. The pool reported `totalCount: 20` and `idleCount: 0`. The query failed with `timeout exceeded when trying to connect` after the probe's 200 ms checkout timeout (production configures 10,000 ms). The probe modeled the connection ownership pattern without starting the full VISP server.

**Impact.** Authentication, MediaMTX hooks, chat notifications, and API requests stall for 10 seconds and fail. Background jobs also depend on the same pool, so recovery can stall until existing streams disconnect. Horizontal scaling also hits PostgreSQL `max_connections` twice as early because of the duplicate auth pool.

**Smallest complete fix.**
1. Multiplex all session advisory locks onto **one dedicated `pg.Client`** outside `pool` (PostgreSQL allows one session to hold arbitrary advisory locks simultaneously, fanning out `onLost` if that client disconnects).
2. Multiplex all `LISTEN` channels (`cache-bus`, `visp_chat`, `visp_chat_refresh`) onto **one dedicated `pg.Client`** outside `pool`.
3. Pass the shared `db`/`pool` from `@VISP/db` into `createAuth()` instead of calling `createDb()`, and set `statement_timeout` (e.g., 15–30 s) and `idle_in_transaction_session_timeout` (10 s) on the application pool.

**Acceptance checks.** Run more concurrent bots and connectors than the old pool limit (e.g., 30 streamers) and confirm auth, hooks, and API queries complete immediately. Terminate the lock connection and verify ownership releases cleanly and reacquires without duplicate connectors. Verify total Postgres connections per API process stay bounded by one pool plus two dedicated clients.

Sources: [advisory-lock.ts](packages/api/src/advisory-lock.ts), [pool-config.ts](packages/db/src/pool-config.ts), [db index](packages/db/src/index.ts), [auth index](packages/auth/src/index.ts), [cache-bus.ts](packages/api/src/cache-bus.ts), [chat/hub.ts](packages/api/src/chat/hub.ts), [machine.ts](apps/server/src/machine.ts), [chat/bot.ts](packages/api/src/chat/bot.ts), [chat/twitch.ts](packages/api/src/chat/twitch.ts), and [chat/youtube.ts](packages/api/src/chat/youtube.ts).

---

### 2. Unthrottled, uncached 64 MiB Argon2id on `/api/mediamtx/auth`

**Priority: Must fix.** Trivial CPU and RAM exhaustion vector on a hot authentication endpoint.

`/api/mediamtx/auth` has no rate limiter. `verifyMediaSecret()` runs Argon2id with `memoryCost: 65536` (64 MiB), `timeCost: 2`, `parallelism: 1`, and caches only **successful** verifications in `credential.verified` (60 s TTL). Failed attempts are never cached or throttled. Additionally, `authCache` (`packages/api/src/relay.ts`) has no maximum size cap or periodic eviction—entries only expire when the same slug is requested again.

**Evidence.** Verified directly in `apps/server/src/machine.ts` (L429–505), `packages/api/src/relay.ts` (L64, L81–99), and `packages/api/src/password.ts` (L3–8).

**Impact.** Any misconfigured OBS/Larix encoder retrying every second after a secret rotation—or a deliberate flood against valid `(slug, handle)` pairs—triggers a full 64 MiB Argon2id hash per request. Sixteen concurrent bad attempts allocate ~1 GiB of native memory and saturate all CPU cores, starving or OOM-killing the API process.

**Smallest complete fix.** Add per-`(slug, ip)` rate limiting and a bounded short-TTL negative cache (keyed by `SHA-256(action, hash, password)` for 5–15 s), cap concurrent Argon2id verifications, and bound `authCache` with an LRU limit. Longer term, because generated publish/read secrets carry 192 bits of random entropy (`relay.ts:125–127`), keyed HMAC-SHA256 with a server pepper provides equivalent security at ~10,000× lower CPU and zero memory cost.

**Acceptance checks.** Send 50 rapid invalid credential attempts for a valid `(slug, handle)` and confirm requests after the first are rejected in <1 ms without triggering repeated Argon2id allocations; verify valid credentials still succeed immediately after rotation.

Sources: [mediamtx auth route](apps/server/src/machine.ts), [relay auth cache](packages/api/src/relay.ts), and [password hashing](packages/api/src/password.ts).

---

### 3. Missing database indexes cause full-table scans on hot paths

**Priority: Must fix.** Recurring 10-second loops, per-message webhooks, and global-lock operations currently execute sequential scans.

Direct audit of all Drizzle schemas against every query site identified the following missing indexes:

| Table & Missing Index | Schema | Hot Query Sites | Impact |
| --- | --- | --- | --- |
| `path(relay_id)` (partial `WHERE revoked_at IS NULL`) | [schema/relay.ts](packages/db/src/schema/relay.ts) | `path-hooks.ts:271,388` (every 10 s/relay), `relay-health.ts:79,83` (30 s/relay), `direct.ts:1202–1221`, `relays.ts:116` (under global lock) | Full scan every 10 s per relay and under global relay-assignment lock |
| `path_state(direct_handover_target_path_id)` & `(direct_source_path_id)` (partial `IS NOT NULL`) | [schema/relay.ts](packages/db/src/schema/relay.ts) | `path-hooks.ts:92,137,214,275,278,364`, `relay-move.ts:160–163`, FK `ON DELETE SET NULL` | Full scan on every MediaMTX ready/not-ready hook and 10 s reconciler |
| `path_state` partial indexes (`publishing = true`, `brb_since IS NOT NULL`, occupied Direct) | [schema/relay.ts](packages/db/src/schema/relay.ts) | `path-hooks.ts:274` (10 s), `chat/bot.ts:485` (10 s), `routers/live.ts:52–74` (15 s), `forwarder-sessions.ts:13–39,133–156` (holds exclusive global lock) | Full scan every 10 s across three loops, including under an exclusive global lock blocking all Direct hooks |
| `account(provider_id, account_id)` & `chat_connection(provider)` | [schema/auth.ts](packages/db/src/schema/auth.ts), [schema/chat.ts](packages/db/src/schema/chat.ts) | `chat/kick.ts:346–352` (**every incoming Kick webhook message/follow/sub**) | Full table scan on every Kick chat message |
| `multichat_source(provider, channel_id) WHERE enabled = true` | [schema/multichat.ts](packages/db/src/schema/multichat.ts) | `multichat/kick.ts:15–24` (**every incoming Kick webhook**) | Full table scan on every Kick chat message |
| `multichat_overlay(token_id) WHERE token_id IS NOT NULL` (unique) | [schema/multichat.ts](packages/db/src/schema/multichat.ts) | `multichat/overlay-token.ts:47` | Full scan on every `/api/multichat/overlay/ticket` auth |
| `relay_stream_session(started_at)` | [schema/relay.ts](packages/db/src/schema/relay.ts) | `daily-metrics.ts:137–138`, `admin/metrics-sql.ts:158–183` (all admin KPI/chart/funnel/retention queries) | Full history scan on every admin analytics request and daily rollup |
| `forwarder_session(started_at, ended_at)` & `(path_id)` | [schema/forwarder.ts](packages/db/src/schema/forwarder.ts) | `admin/usage.ts:118–128,455–459`, `ON DELETE CASCADE` from `path` | Full scan on encoder series, top users, feature adoption, and path delete |
| `rtt_sample(created_at)` & `relay_health_hourly(hour)` | [schema/relay.ts](packages/db/src/schema/relay.ts), [schema/relay-health-sample.ts](packages/db/src/schema/relay-health-sample.ts) | `relay-health-retention.ts:81–88` (hourly prune), `admin/reliability.ts:224–230`, `admin/relay-forecast.ts:90–92`, `admin/relay-history.ts:153–156` | Full scans on hourly retention deletion and fleet-wide charts |
| `studio_layer(asset_id)`, `custom_direct_output(destination_id)`, `app_user(plan, plan_period_end)` | [schema/studio.ts](packages/db/src/schema/studio.ts), [schema/relay.ts](packages/db/src/schema/relay.ts) | FK deletes, `billing.ts:120–121` | Full scans on deletes and periodic billing sweeps |

*(Note: `schema/studio.ts` also has three redundant leftmost-prefix indexes—`studio_scene_owner_idx`, `studio_layer_scene_idx`, and `studio_asset_owner_idx`—that are already covered by their corresponding unique indexes and can be dropped in the same migration.)*

**Smallest complete fix.** Add the missing indexes in a forward Drizzle migration (`CREATE INDEX CONCURRENTLY` for production zero-downtime rollout) and drop the three redundant prefix indexes in `studio`.

**Acceptance checks.** Run `EXPLAIN (ANALYZE, BUFFERS)` on representative populated tables for Kick webhook lookup, `path_state` reconciler, `reconcileForwarderSessions`, `relay_health_hourly` forecast, and `relay_stream_session` window queries; confirm index scans replace sequential scans.

---

### 4. Blocking PNG validation and multi-second S3/Polar I/O inside PostgreSQL transactions

**Priority: Must fix.** Freezes the single-threaded Node.js event loop and holds database locks/connections across multi-second external network I/O.

1. **`finalizeStudioAsset()`** opens `db.transaction` with `SELECT ... FOR UPDATE`, and **inside the transaction** downloads up to 10 MB from S3, runs a tableless bit-by-bit JavaScript `pngCrc32()` (~80 million loop iterations for a 10 MB PNG) plus synchronous `zlib.inflateSync()` (up to 64 MiB uncompressed) or up to 10 seconds of `sharp` animated GIF transcoding, uploads the result back to S3, and deletes the staging object.
2. **`confirmBrbHighlightUpload()`** inspects the up-to-25 MB MP4 before the transaction, then **inside `db.transaction` holding `pg_advisory_xact_lock`** executes `client.copy(uploadKey, key)` and calls `inspectUpload(key, client)` a **second time**—re-downloading 25 MB from S3 (with no timeout), buffering 25 MB in RAM, parsing MP4 boxes, and hashing 25 MB synchronously. Its `catch` block and `deleteBrbHighlight()` also perform S3 deletes inside transactions under advisory locks.
3. **`syncUserPlan()`** awaits an external Polar HTTP request (up to 10 s timeout) inside `db.transaction` under an advisory lock.

**Evidence.** Verified in `packages/api/src/studio.ts` (L82–90, L123, L197, L789–835), `packages/api/src/studio-media.ts` (L52–57), `packages/api/src/brb-highlights.ts` (L275–346, L420–445), and `packages/api/src/billing.ts` (L92–99).

**Impact.** Synchronous `pngCrc32` + `inflateSync` stalls the API event loop for hundreds of milliseconds per upload (delaying live WebSockets, audio isolation, and MediaMTX hooks). Long transactions starve the 20-connection pool and impede PostgreSQL autovacuum.

**Smallest complete fix.** Perform all S3 downloads, validation, `sharp` transcoding, uploads, and Polar API calls **outside** `db.transaction`; take the DB lock only briefly to commit verified metadata (cleaning up orphaned blobs asynchronously). Replace bit-by-bit `pngCrc32` with native `zlib.crc32()` (Node ≥ 22.2) or a 256-entry lookup table, and replace `inflateSync` with async `inflate` (with bounded output size).

**Acceptance checks.** Finalize a 10 MB PNG, a GIF, and a 25 MB BRB highlight while monitoring event-loop lag (`monitorEventLoopDelay`) and `pg_stat_activity` transaction duration; confirm transactions stay under 50 ms and event-loop lag stays under 20 ms.

Sources: [studio.ts](packages/api/src/studio.ts), [studio-media.ts](packages/api/src/studio-media.ts), [brb-highlights.ts](packages/api/src/brb-highlights.ts), and [billing.ts](packages/api/src/billing.ts).

---

### 5. Unbounded `libx264` threads, 3× crossfade encodes & 30 fps static PNG re-decoding in FFmpeg pipelines

**Priority: Must fix.** Severely limits concurrent streams per relay host and causes CPU contention on both relay and app servers.

1. **Unbounded `libx264` threads everywhere**: Neither `studioVideoArgs()` (compositor), `visp-snapshot` (`encode_command` / `prepare_highlights`), nor `typography.ts` passes `-threads`. By default `libx264` spawns `~1.5 × host_vCPUs` worker/lookahead threads per encoder instance.
2. **3× simultaneous 1080p x264 encodes during compositor crossfades**: During scene transitions, `previousRenderer`, `nextRenderer`, and `xfadeArgs` run three parallel 1080p `libx264` encodes alongside `publisher` (re-encoding AAC 192k), `relay`, and up to two Chromium instances—all inside a single `CPUQuota=300%`, `MemoryMax=2G`, `TasksMax=256` cgroup. On Direct output, `visp-snapshot` then fully decodes and re-encodes the compositor's 12 Mbps `studio/<slug>` stream down to 6 Mbps per destination (up to 4 generations of AAC audio encoding).
3. **30 fps disk reopen + PNG decode + software `scale` on static/5 s overlays**: `studioImageArgs()` passes `-f image2 -pattern_type none -loop 1 -framerate 30 -i <file>` into `scale=W:H` → `overlay`, even though Chromium only refreshes browser PNGs every **5 seconds** (`state.ts:83`). FFmpeg reopens, PNG-decodes, and software-scales the identical image **30 times/second** (150× redundant work per capture). Static text/alert/PNG layers also use `-loop 1 -i` (25 fps re-decode + crop/scale), and remote PNG layers pass presigned S3 HTTPS URLs directly into FFmpeg.
4. **Unconstrained Typography FFmpeg on the app server**: `visp-typography-worker.service` runs 1080×1920 `libx264 -preset veryfast -crf 18` on the **app host** alongside `visp-server` and `visp-web` with no `CPUQuota`, `Nice`, `IOSchedulingClass`, or `MemoryMax`.

**Evidence.** Verified in `deploy/compositor/state.ts` (L83, L113–177), `deploy/compositor/pipeline.ts` (L49–86), `deploy/compositor/visp-compositor.ts` (L174–216, L341–421), `deploy/systemd/visp-compositor@.service` (L16–18), `deploy/relay/visp-snapshot` (L199–244, L564–574), `packages/api/src/typography.ts` (L445–464), and `deploy/systemd/visp-typography-worker.service` (L6–18).

**Impact.** Severe CFS throttling (`nr_throttled`), risk of hitting `TasksMax=256` on multi-core relay nodes during crossfades, >1 full CPU core wasted just re-decoding unchanging PNGs per Cloud Studio stream, 2×–4× redundant relay encode CPU, and API/SSR tail-latency spikes when Typography exports run on the app host.

**Smallest complete fix.**
1. Explicitly set `-threads` on every FFmpeg invocation (e.g., `-threads 4 -filter_threads 2` for 1080p live encodes, `-threads 2` for BRB/highlights/typography).
2. Download/cache remote PNGs locally and pre-scale static overlays; feed static text/alert/PNG layers without `-loop 1` using `overlay=...:eof_action=repeat:repeatlast=1` (decoded and scaled **once**), and feed 5 s browser layers at `-framerate 0.5` or `1` before `scale` with `repeatlast=1` (30×–60× CPU reduction).
3. For audio between renderer/xfade and publisher (where `state.ts:138` notes RTSP requires AAC global headers from the publisher encode), pass uncompressed PCM (`pcm_s16le`) on the local loopback pipe so AAC is encoded once at the publisher instead of 3–4 times; align compositor output bitrate/profile with Direct targets where possible to allow `-c copy` for unchanged framing.
4. Add `Nice=15`, `CPUQuota=200%`, `MemoryMax=2G`, and `IOSchedulingClass=idle` to `visp-typography-worker.service`.

**Acceptance checks.** Measure compositor cgroup CPU%, thread count (`pids.current`), and crossfade frame drops with 2 browser layers + 3 static layers before and after; confirm `visp-server` p99 latency stays flat during a Typography export.

Sources: [compositor state](deploy/compositor/state.ts), [compositor pipeline](deploy/compositor/pipeline.ts), [visp-compositor.ts](deploy/compositor/visp-compositor.ts), [compositor unit](deploy/systemd/visp-compositor@.service), [visp-snapshot](deploy/relay/visp-snapshot), [typography.ts](packages/api/src/typography.ts), and [typography worker unit](deploy/systemd/visp-typography-worker.service).

---

### 6. iOS runs full-frame CPU offscreen compositing on a fixed 1280×720 ARGB canvas

**Priority: Must fix.** Continuous GPU→CPU→GPU readbacks and 3.6 MB/frame heap churn on every camera frame cause thermal throttling and battery drain during IRL streams.

`VispSrtView.swift:307` unconditionally configures `await mixer.setVideoMixerSettings(.init(mode: .offscreen))` even when chat, captions, and watermark overlays are all hidden. In vendored HaishinKit (`Screen.swift:21, 47, 103`), `isGPURendererEnabled` defaults to `false` (`ScreenRendererByCPU`) and `screen.size` defaults to `1280×720`, and neither is ever updated by `VispSrtView`.

On **every video frame (30/60 fps)**, `ScreenRendererByCPU` executes:
1. CPU zero-fill (`vImageBufferFill_ARGB8888`) of a 3.6 MB ARGB canvas.
2. Synchronous GPU→CPU readback via `CIContext.createCGImage(...)` (`VideoTrackScreenObject.swift:80`).
3. Deallocation of the previous `vImage_Buffer` and allocation/copy of a new 3.6 MB `vImage_Buffer(cgImage:format:)`.
4. `vImageCopyBuffer` into the destination `CVPixelBuffer`, which `VTCompressionSession` must then convert back from `32ARGB` to YUV420 and rescale from 720p to the configured 1080p/portrait output while `MTHKView` uploads it back to Metal for preview.

**Evidence.** Verified in `apps/native/modules/visp-srt/ios/VispSrtView.swift` (L307, L1228–1235), `Screen.swift` (L21, L47, L103), `ScreenRendererByCPU.swift` (L84–180), `VideoTrackScreenObject.swift` (L76–103), and `MediaMixer.swift` (L500–515).

**Impact.** ~250 MB/s to >1 GB/s of unnecessary CPU memory bandwidth, heavy iOS thermal throttling and battery drain, and silent 720p downscaling/aspect mismatch on 1080p and portrait streams.

**Smallest complete fix.** Set `screen.isGPURendererEnabled = true` (`ScreenRendererByGPU`), keep `screen.size` synchronized with active stream dimensions and orientation, and switch `VideoMixerSettings.mode` to `.passthrough` whenever chat, captions, and watermark overlays are all inactive so `CMSampleBuffer`s pass zero-copy directly to `VTCompressionSession` and `MTHKView`.

**Acceptance checks.** Profile a 10-minute 1080p30/60 stream in Xcode Instruments (CPU, Allocations, Energy Log) with overlays off and on; verify zero `vImage` / `ScreenRendererByCPU` samples and true 1080p/portrait frame fidelity.

Sources: [VispSrtView.swift](apps/native/modules/visp-srt/ios/VispSrtView.swift), [Screen.swift](apps/native/modules/visp-srt/vendor/haishinkit/HaishinKit/Sources/Screen/Screen.swift), [ScreenRendererByCPU.swift](apps/native/modules/visp-srt/vendor/haishinkit/HaishinKit/Sources/Screen/ScreenRendererByCPU.swift), and [VideoTrackScreenObject.swift](apps/native/modules/visp-srt/vendor/haishinkit/HaishinKit/Sources/Screen/VideoTrackScreenObject.swift).

---

### 7. Android real-time audio thread runs O(N²) `ArrayList<Byte>.removeAt(0)` and synchronous Base64/WebSocket send

**Priority: Must fix.** Severe real-time audio thread stall (~102M shifts/s) whenever "Better subtitles" is enabled on Android.

`LiveCaptionsController.onPcm()` runs directly on RootEncoder's real-time audio thread (invoked from `PeakAmplitudeEffect.process()` at `VispSrt.kt:1417`). It stores PCM samples in a boxed `ArrayList<Byte>()` (~102 KB of boxed `java.lang.Byte` heap objects per 6,400-byte chunk). Every 200 ms (`chunkBytes = 6400`), inside `synchronized(pcmLock)`, it executes:

```kotlin
for (i in 0 until chunkBytes) payload[i] = pcmAccum.removeAt(0)
```

Removing index `0` 6,400 times performs ~20.5 million element shifts per chunk (~102 million shifts/second), immediately followed on the same real-time audio thread by `Base64.encodeToString()`, `JSONObject().toString()`, and `socket.send(...)`.

**Evidence.** Verified in `apps/native/modules/visp-srt/android/LiveCaptionsController.kt` (L40–96) and `apps/native/modules/visp-srt/android/VispSrt.kt` (L1417).

**Impact.** Real-time audio thread stalls, GC pauses, audio buffer underruns, and audio/video desync on Android streams with hosted live captions.

**Smallest complete fix.** Replace `ArrayList<Byte>` with a fixed primitive `ByteArray` ring buffer; copy each completed 6,400-byte chunk into a bounded drop-oldest queue consumed by a dedicated background executor that performs Base64 encoding, JSON serialization, and `socket.send(...)`.

**Acceptance checks.** Profile Android Studio CPU/Memory during a 5-minute stream with Better subtitles enabled; confirm `PeakAmplitudeEffect.process` stays under <1 ms per callback with zero audio underruns and flat boxed-`Byte` allocations.

Sources: [LiveCaptionsController.kt](apps/native/modules/visp-srt/android/LiveCaptionsController.kt) and [VispSrt.kt](apps/native/modules/visp-srt/android/VispSrt.kt).

---

### 8. iOS ~47 Hz `@MainActor` audio loop, unbounded `AudioIsolationProcessor` buffer, and broken WatchConnectivity deduplication

**Priority: Must fix.** Three compounding iOS native hot-path bugs that burn Main Thread CPU, leak memory on congested cellular links, and spam Bluetooth/Wi-Fi radios.

1. **Unconditional ~47 Hz `@MainActor` audio loop**: `VispSrtView` is `@MainActor` (`L151`). `startAudioIsolationInputLoop(for:)` (`L427–438`) spawns an unstructured `Task { ... }` inheriting `@MainActor`, waking the iOS Main Thread ~47×/sec (with unconditional `buffer.clone()` in `AudioCaptureUnit.swift:139–143`) even when both audio isolation and live captions are disabled. When enabled, `AVAudioConverter`, O(N) `pcmAccum.removeFirst`, Base64, and `JSONSerialization` run synchronously on the Main Thread.
2. **`AudioIsolationProcessor` unbounded growth, duplicate-feed bug & data race**: While an HTTP POST is in flight (8 s timeout), `pcmAccum` grows without bound whenever cellular RTT > 512 ms (drained via O(N) `removeFirst`). Both `AVAudioConverter` input blocks (`L135–139`, `L190–194`) return `.haveData` without tracking a `consumed` flag, re-feeding the same source buffer repeatedly. Converter properties are mutated under `lock` in `configure()` but accessed outside `lock` in `downsample()`/`upsample()`.
3. **Broken WatchConnectivity deduplication**: `index.tsx:447–461` passes an inline `directProviders.map(...)` array on every `Index` render (up to ~6.7 Hz during speech from 150 ms `onAudioLevel`), triggering `useWatchSnapshotSync`. `buildWatchSnapshot()` stamps `updatedAt: Date.now()` *before* `JSON.stringify()`, making `json === lastJsonRef.current` **always false**. Every `Index` render crosses the bridge into `WatchBridge.swift:83–89` and fires both `updateApplicationContext` and `sendMessageData`.

**Evidence.** Verified in `VispSrtView.swift` (L151, L340, L427–438), `AudioCaptureUnit.swift` (L139–143), `AudioIsolationProcessor.swift` (L45–198), `apps/native/src/app/index.tsx` (L447–461), `use-watch-snapshot-sync.ts` (L27–59), `watch-snapshot.ts` (L56, L72), and `WatchBridge.swift` (L79–91).

**Smallest complete fix.**
1. Only subscribe to `audioInputStream` (and only clone PCM buffers) when isolation or captions are active, and run the consumer on a dedicated background queue / `Task.detached`.
2. Cap `AudioIsolationProcessor.pcmAccum` to 2–3 chunks (drop oldest), add `var consumed = false` inside both `AVAudioConverterInputBlock` closures, and guard all converter state with a serial queue/lock.
3. Compare Watch snapshots without `updatedAt` (stamping `updatedAt` only after detecting a diff), memoize `viewers`, and throttle Watch pushes to ≤1 Hz.

**Acceptance checks.** Verify zero Main Thread audio wakeups when speech features are off; simulate 1,500 ms cellular RTT on `/api/audio-isolation` and confirm bounded memory; log `WatchBridge.pushSnapshot` calls during active speech and confirm calls fire only on semantic state changes (≤1 Hz).

Sources: [VispSrtView.swift](apps/native/modules/visp-srt/ios/VispSrtView.swift), [AudioCaptureUnit.swift](apps/native/modules/visp-srt/vendor/haishinkit/HaishinKit/Sources/Mixer/AudioCaptureUnit.swift), [AudioIsolationProcessor.swift](apps/native/modules/visp-srt/ios/AudioIsolationProcessor.swift), [index.tsx](apps/native/src/app/index.tsx), [use-watch-snapshot-sync.ts](apps/native/src/lib/use-watch-snapshot-sync.ts), [watch-snapshot.ts](apps/native/src/lib/watch-snapshot.ts), and [WatchBridge.swift](apps/native/modules/visp-srt/ios/WatchBridge.swift).

---

## Part II — Should Fix

### 9. Studio polls reload unchanged scenes and assets + duplicate 1 s health writes

**Priority: Should fix.** Repeated DB and S3 presigning work grows linearly with live streams and saved asset layers, even for OBS-mode broadcasters.

`visp-snapshot` starts a `visp-compositor@` systemd unit for every live ingest regardless of whether Cloud Studio is enabled. Each compositor polls `POST /api/hooks/studio/desired-state` every 1 s, and each Direct forwarder also polls `POST /api/hooks/source-plan` every 3 s (every 1 s during BRB highlights)—which calls the same `compositorDesiredState()` (`apps/server/src/machine.ts:653`).

`compositorDesiredState()` queries the path and owner, loads every scene and layer (including inactive scenes and hidden layers), and awaits `getStudioAssetUrl()` **separately per PNG/alert layer** (N+1 DB query + S3 presign)—all *before* checking whether the response is `passthrough` or whether `/api/hooks/source-plan` only needs `inputUrl`.

Program mode also sends **duplicate** 1 s health reports (`visp-compositor.ts`: once in the main loop at L579 and once via `setInterval` at L469–487), each executing an `UPDATE` on `relayPath`. (The timer exists to keep heartbeats alive during slow rendering, so removing overlap must preserve that protection.)

**Verified case.** The actual `compositorDesiredState()` handler ran with stubbed database results for one scene containing four PNG assets. It executed seven `SELECT` calls and generated four signed URLs, even though the response requested `passthrough`. This confirms the call amplification pattern (network and rendering latency make the real interval slightly over 1 s).

**Impact.** At 50 concurrent live broadcasters with 10 studio assets each, polling generates >1,000 DB queries/sec and ~100 health `UPDATE`s/sec—including for OBS-only accounts.

**Smallest complete fix.** Short-circuit `compositorDesiredState()` before loading scenes/assets when `mode !== "cloud_studio"` or `!CLOUD_STUDIO_ENABLED`, and give `/api/hooks/source-plan` a lightweight `getSourceMode()` query. Batch asset lookups with `inArray(studioAsset.id, assetIds)`, skip unchanged graph reloads via `version`/ETag (`304 Not Modified`), refresh presigned URLs only near expiry, keep one heartbeat owner that stays active during slow rendering (throttled to state change or 5–10 s), and only launch `visp-compositor@` when Cloud Studio is active.

**Acceptance checks.** Count DB queries across repeated polls for an unchanged graph (including an OBS-mode account with saved assets); confirm scene edits, active-scene switches, alerts, URL expiry, and slow-render heartbeats still work.

Sources: [studio.ts](packages/api/src/studio.ts), [machine.ts](apps/server/src/machine.ts), [visp-compositor.ts](deploy/compositor/visp-compositor.ts), and [visp-snapshot](deploy/relay/visp-snapshot).

---

### 10. Typography export uploads copy the complete file twice in RAM and run jobs strictly serially

**Priority: Should fix.** Memory demand scales to ~2–3× export size, and long ElevenLabs waits block all queued FFmpeg renders.

`renderTypographyExport()` reads the completed MP4 into memory via `readFile()`, copies it via `new Uint8Array(...)`, and `object-store`'s `write()` copies it **again** via `new Uint8Array(bytes).buffer` before calling `aws.fetch`. Additionally, `runTypographyWorker()` processes strictly one job at a time sequentially (`typography.ts:546–610`), so an ElevenLabs transcription/alignment wait (up to 30 min, `L265–270`) blocks all queued FFmpeg renders.

**Verified case.** A Node probe passed a synthetic 64 MiB buffer through the same conversion and the actual `object-store` writer with network upload stubbed and source buffers retained. The probe observed 192 MiB of additional `ArrayBuffer` storage, and the writer received a distinct backing buffer, confirming the second full-file copy. (This was an allocation probe rather than a full FFmpeg export; GC timing affects peak overlap.)

**Impact.** A 1 GiB export can spike worker RSS by ~2+ GiB and OOM-kill the worker; one stalled transcription halts the entire export queue.

**Smallest complete fix.** Remove both unnecessary copies while preserving exact typed-array byte ranges in `write()`, and stream large MP4 exports from disk (`createReadStream` / S3 multipart upload) for O(1) memory. Decouple I/O-bound transcription concurrency (e.g., 4–8 in-flight API waits) from a bounded CPU-bound FFmpeg semaphore (1–2 concurrent encodes).

**Acceptance checks.** Upload a large exported file through the real storage path and verify its checksum and peak RSS; test typed-array subrange uploads and interrupted-upload cleanup; confirm queued renders proceed while another job awaits ElevenLabs.

Sources: [typography.ts](packages/api/src/typography.ts) and [object-store](packages/object-store/src/index.ts).

---

### 11. Static BRB cards re-blur/encode per destination; highlights double-transcode and fork 8 `awk`/s

**Priority: Should fix.** Causes relay CPU spikes during network failovers (when multiple streams enter BRB simultaneously) and O(T²) log-scanning overhead.

1. **Per-destination static BRB blur + encode**: `visp-snapshot` (`L508–535`) runs `-loop 1` image decode + `scale` + `pad` + `boxblur=12:2` + `drawtext` at 30 fps into a 6 Mbps `libx264` encode **independently per destination** (Twitch + Kick + YouTube = 3 parallel 1080p30 blur+x264 pipelines rendering the same static frame).
2. **Double-transcoded highlights + 4 `ffprobe`s/clip**: `prepare_highlights()` (`L537–584`) spawns 4 separate `ffprobe` processes per clip and transcodes each to `.ts` with `libx264`; `brb_highlights_ffmpeg()` (`L695–709`) then decodes those `.ts` segments, re-applies `scale`/`pad`/`drawtext`, and re-encodes `libx264` a second time per destination.
3. **O(T²) `awk` log scanning**: `report_highlight_progress()` (`L676–693`) wakes every `0.25 s` per forwarder and forks **2 `awk` processes** (8 forks/s per destination) reading `$progress_file` from byte 0 to EOF as FFmpeg appends continuously for up to 6 hours.

**Evidence.** Verified in `deploy/relay/visp-snapshot` (L508–584, L676–709).

**Smallest complete fix.** Pre-render blurred+text static BRB cards once to a single PNG or short 2 s H.264/AAC loop segment and `-c copy` across destinations. Consolidate the 4 `ffprobe` calls into one `-show_entries` call and bake target scaling/text during `prepare_highlights()` so destination forwarders can `-c copy`. Stream `-progress pipe:1` into a single reader (or poll `tail -n 30` every 1–2 s) instead of re-reading `$progress_file` from byte 0.

**Acceptance checks.** Trigger BRB failover to 3 destinations simultaneously (both static card and highlights) and verify relay CPU drop, faster BRB startup, and flat I/O over a 30-minute highlight loop.

Source: [visp-snapshot](deploy/relay/visp-snapshot).

---

### 12. Double `auth.api.getSession()`, 50-column `SELECT * FROM app_user` & inline `DELETE FROM auth_cache`

**Priority: Should fix.** Multiplies baseline PostgreSQL QPS by >2× on nearly every authenticated request.

1. **Double session lookup**: Global `identifyUser` in `apps/server/src/app.ts` (L64–87) calls `auth.api.getSession()` on `/trpc/**`, `/api/audio-isolation`, `/api/tts`, `/api/subtitles/**`, `/api/typography/**`, `/api/seppo`, and `/api/multichat/**`; then `createContext()` or each REST handler calls `getUserSession()` a **second time** on the same request (including 2 Hz live-mic `/api/audio-isolation` chunks).
2. **Full 50-column `SELECT * FROM app_user` per `relayProcedure`**: `packages/api/src/routers/relay.ts` (L94–121) calls `ensureRelayUser()` → `db.query.appUser.findFirst()` (loading all ~50 columns, including `obsScenes` and encrypted secrets) before every `relay.*`, `studio.*`, `brb.*`, and `chat.*` procedure—including 120/min `reportLinkStats`—even when handlers only read `user.id`.
3. **Synchronous table-wide `DELETE` on every cache write**: `packages/auth/src/secondary-storage.ts` (L18–19, L45–46) runs `DELETE FROM auth_cache WHERE expires_at <= now()` synchronously before every `set()` and `increment()` (every session write, OAuth state, and rate-limit increment).

**Smallest complete fix.** Resolve the session once in Elysia `.derive()` and pass it to both `evlog` and tRPC/REST handlers. Cache known provisioned `userId`s in memory for `ensureRelayUser()` and project only required columns. Remove the inline `DELETE` from `secondary-storage.ts` and sweep expired `auth_cache` rows on a 5–10 min background interval.

**Acceptance checks.** Count Postgres queries during a single authenticated `paths.reportLinkStats` and `/api/audio-isolation` request; confirm session lookup drops from 2→1, `app_user` read drops from 1→0 on cached users, and `auth_cache` writes execute 1 statement instead of 2.

Sources: [app.ts](apps/server/src/app.ts), [context.ts](packages/api/src/context.ts), [routers/relay.ts](packages/api/src/routers/relay.ts), [relay.ts](packages/api/src/relay.ts), and [secondary-storage.ts](packages/auth/src/secondary-storage.ts).

---

### 13. Unbatched 60 s OBS WS revalidation, per-message `pg_notify`, uncached OAuth tokens & inline backup S3 reconciliation

**Priority: Should fix.** Four API-layer amplification bottlenecks that degrade sharply as user and chat volume grow.

1. **Unbatched 60 s OBS WS revalidation**: `apps/server/src/obs-live.ts` (L45–79) runs an unbounded `Promise.all` firing 1 DB query per user socket plus 1 `SELECT * FROM app_user` per machine socket every 60 s with no overlap guard (unlike `apps/server/src/chat.ts:50–54`, which batches via `inArray`).
2. **Per-message `pg_notify` + YouTube status spam + `statuses` map leak**: `packages/api/src/chat/hub.ts` (L85–152) executes `pool.query("select pg_notify(...)")` on every single chat message. `chat/youtube.ts:216` emits `chatHub.status(..., "connected")` on every 1–5 s poll tick regardless of change. Both `ChatHub` and `MultiChatHub` store `statuses` for users with zero local listeners and never evict them.
3. **Uncached OAuth tokens with refresh races**: `packages/auth/src/provider-token.ts` (L5–20) executes 2 DB queries across 2 pools on every Twitch/Kick/YouTube API call (`multichat/connectors.ts:32–46` adds a 3rd) with no TTL cache or single-flight refresh dedup—risking concurrent refresh races on the shared bot account (`VISP_CHAT_BOT_USER_ID`).
4. **Inline S3 reconciliation & repeated 4 MB manifest downloads in OBS Backups**: `packages/api/src/obs-backup.ts` (L752–800) synchronously downloads manifests, runs `HEAD` on up to 10,000 S3 objects, and deletes expired objects inline during `GET /api/obs/backups`; `getObsBackupDownloadUrls()` downloads, parses, and Zod-validates the full up-to-4 MB `manifest.json` on every batch request (compounded by the OBS plugin requesting 1 file per HTTP call in Finding 16/24).

**Smallest complete fix.** Batch OBS WS revalidation with 1–2 `inArray` queries + overlap guard; deduplicate `chatHub.status()` emissions and micro-batch `pg_notify` (50–100 ms, or skip on single-instance); add a short-TTL in-memory provider token cache with single-flight refresh dedup; move OBS backup settlement/reconciliation to a background job and LRU-cache parsed manifests by `(backupId, etag)` for 5 min.

**Acceptance checks.** Verify 500 simulated OBS sockets revalidate in ≤2 queries; verify unchanged YouTube polls emit zero `pg_notify` calls; confirm concurrent `getProviderAccessToken` calls issue only 1 refresh; confirm `GET /api/obs/backups` makes zero S3 calls.

Sources: [obs-live.ts](apps/server/src/obs-live.ts), [chat/hub.ts](packages/api/src/chat/hub.ts), [chat/youtube.ts](packages/api/src/chat/youtube.ts), [multichat/hub.ts](packages/api/src/multichat/hub.ts), [provider-token.ts](packages/auth/src/provider-token.ts), and [obs-backup.ts](packages/api/src/obs-backup.ts).

---

### 14. Primary `{$APP_DOMAIN}` Caddy vhost omits `encode zstd gzip` & immutable static caching

**Priority: Should fix.** Trivial configuration fix with immediate 3×–5× payload reduction across the main portal and API.

All six secondary static vhosts in `deploy/app/Caddyfile` (L126, L135, L146, L155, L164, L173) enable `encode zstd gzip`, whereas the primary `{$APP_DOMAIN}` vhost (L37–120)—serving all TanStack Start SSR HTML, JS/CSS bundles from `:3001`, and tRPC/API JSON from `:3000` (which has no Elysia compression middleware in `apps/server/src/app.ts`)—has **no `encode` directive**. None of the static vhosts set `Cache-Control: public, max-age=31536000, immutable` on content-hashed `/assets/*` bundles.

**Smallest complete fix.** Add `encode zstd gzip` to `{$APP_DOMAIN}` (Caddy automatically skips WebSockets and incompressible MIME types) and add immutable `Cache-Control` headers for content-hashed static assets across vhosts.

**Acceptance checks.** `curl -H "Accept-Encoding: zstd, gzip" -I` against `/`, `/assets/*.js`, and `/trpc/*` on `{$APP_DOMAIN}` returns `Content-Encoding: zstd` or `gzip` and immutable cache headers on hashed assets.

Sources: [deploy/app/Caddyfile](deploy/app/Caddyfile) and [apps/server/src/app.ts](apps/server/src/app.ts).

---

### 15. Cold-spawning Chromium per text/alert, O(N²) CDP buffering & missing Direct encoder/probe caps

**Priority: Should fix.** Causes 1–2 s alert/text render spikes, 400–600 ms avoidable Direct glass-to-glass latency, and periodic 60 s snapshot CPU spikes.

1. **Compositor Chromium & CDP overhead**: `deploy/compositor/html.ts`, `text.ts`, and `alert.ts` cold-spawn a full headless Chromium binary for every uncached text layer or alert, re-read and base64-encode `.woff2` fonts every call, and re-download up to 10 MB alert media (`alertTextCache` holds 1 entry). `browser.ts` launches a separate Chromium per browser layer, omits `--disable-gpu`, `--disable-dev-shm-usage`, and `--mute-audio`, and hardcodes `await Bun.sleep(1_500)`. `cdp-pipe.ts` (L72–88, L121) accumulates multi-MB base64 PNGs via quadratic `buffer += decoder.decode(...)` string concatenation and uses synchronous `writeSync`.
2. **Direct FFmpeg latency & 60 s thumbnail probe**: `visp-snapshot` `encode_command()` (L203–212) omits `-tune zerolatency -bf 0 -sc_threshold 0` (adding B-frame/lookahead latency and extra encoder RAM/CPU). Local RTSP inputs (L242, L404–412) omit `-analyzeduration` / `-probesize` (up to 5 s startup probe). The 60 s thumbnail grab (L989–991) omits `-an -threads 1 -analyzeduration 500000 -probesize 500000 -skip_frame nokey`, probing the full stream and decoding audio + non-keyframes to capture one JPEG.

**Smallest complete fix.** Run one persistent Chromium per compositor (incognito contexts for browser layers + pooled page for text/alerts) with cached `.woff2` base64 and bounded alert-asset LRU; add missing headless flags; accumulate `Uint8Array` chunks in `cdp-pipe.ts` until `\0`. Add `-tune zerolatency -bf 0 -sc_threshold 0` to `encode_command()`, cap RTSP probe sizes, and add `-an -threads 1 -skip_frame nokey` to the 60 s thumbnail grab.

**Acceptance checks.** Measure compositor RAM and alert render latency under `MemoryMax=2G`; measure Direct end-to-end latency and 60 s snapshot CPU time before/after.

Sources: [html.ts](deploy/compositor/html.ts), [text.ts](deploy/compositor/text.ts), [alert.ts](deploy/compositor/alert.ts), [browser.ts](deploy/compositor/browser.ts), [cdp-pipe.ts](deploy/compositor/cdp-pipe.ts), and [visp-snapshot](deploy/relay/visp-snapshot).

---

### 16. OBS Plugin blocks UI thread on multi-GB copies/hashes/disconnects; 5 s no-op DB heartbeats

**Priority: Should fix.** Causes OBS Studio UI freezes ("Not Responding" / beachball) during backups/reconnects and unnecessary constant write amplification on `app_user`.

1. **OBS UI thread blocking**: In `apps/obs-plugin/src/plugin-main.cpp`, `import_restore()` (L2905) runs synchronous `QFile::copy()` on multi-GB backup assets directly on the OBS UI thread; `collect_backup_files()` (L2309–2420) synchronously scans/parses/redacts all scene JSONs on the UI thread; `hash_file_step()` (L2638–2649) hashes 8 MiB synchronously per `0 ms` timer tick on the UI thread; `~VispControl()` (L3592, L4157) calls `socket.waitForDisconnected(1000)` synchronously on retries, settings changes, and unload.
2. **5 s no-op DB writes & WS fanout**: Every 5 s (`L3537`, `L4017–4040`), the plugin enumerates up to 256 OBS scenes and sends the full scene list over WebSocket. `packages/api/src/obs-control.ts` (L337–409) unconditionally `UPDATE`s `app_user` (`RETURNING *`, ~50 columns), runs an extra `relayStreamSession JOIN relayPath` query whenever `streaming` is true (even hours after `firstLiveAt` was stamped), and broadcasts full status to all connected clients even with zero state change.

**Smallest complete fix.** Offload backup scanning, SHA-256 hashing, and restore file copies to a worker `QThread`; replace `waitForDisconnected(1000)` with async `close()`/`abort()`. Use lightweight WS Ping/Pong keepalives (15–30 s), emit `report_state()` only on state diffs, hold `obs_last_seen_at` in memory on `obsLiveHub` (persisting every ~60 s), project only needed `app_user` columns, and only stamp `firstLiveAt` on `false → true` streaming transitions.

**Acceptance checks.** Restore a 1 GiB OBS backup and confirm OBS UI remains interactive at 60 fps; keep 10 plugins idle-connected for 5 minutes and verify zero `app_user` writes or WS status broadcasts after initial connect.

Sources: [plugin-main.cpp](apps/obs-plugin/src/plugin-main.cpp) and [obs-control.ts](packages/api/src/obs-control.ts).

---

### 17. Studio drag/resize root re-renders, `iframe[srcDoc]` reload storm & WebRTC teardown

**Priority: Should fix.** Causes severe frame drops, visual flicker during layer editing, duplicate video decoding, and multi-second black flashes on scene switches.

1. **60–240 Hz root re-renders**: On every `pointermove`, `StudioCanvas.move` (`studio-canvas.tsx:300–335`) calls `history.edit(...)` in the 1,346-line root `StudioPage`, re-rendering the entire editor on every pointer pixel.
2. **Per-frame `iframe[srcDoc]` destroy/reload**: Both `studioTextHtml` and `studioAlertHtml` embed layer dimensions and colors inside `<iframe srcDoc={...} />`. Resizing, typing, or dragging `<input type="color">` in `AlertControls` mutates `srcDoc` on every event, tearing down and reloading the iframe document, CSS, `@font-face`, and alert media continuously.
3. **WebRTC teardown + duplicate `RTCPeerConnection`**: `StudioPage` keys `<StudioCanvas key={selectedScene?.id ?? "empty"} camera={<WhepPreview ... />} />` (`L1023–1053`), tearing down and renegotiating ICE/DTLS/WHEP for the same camera stream on every scene switch. Opening `monitorsOpen` (`L1128–1133`) mounts a **second simultaneous `<WhepPreview url={preview.camera.url} />`**, decoding the same WebRTC stream twice.

**Smallest complete fix.** Keep transient drag/resize geometry in local canvas state (or CSS transforms via ref) and commit to `StudioPage` history on `pointerup`. Render text/alert previews natively (or update via `postMessage` without changing `srcDoc`). Remove `key={selectedScene?.id}` from `StudioCanvas` and attach a single shared `MediaStream` to both canvas and monitor `<video>` elements.

**Acceptance checks.** Drag/resize a text and alert layer and scrub color picker while recording DevTools Performance; verify 0 iframe document reloads and smooth 60 fps. Switch scenes with live camera preview and verify zero WHEP reconnects; open Monitors and verify `chrome://webrtc-internals` shows 1 camera `RTCPeerConnection` instead of 2.

Sources: [studio-canvas.tsx](apps/web/src/components/studio/studio-canvas.tsx), [studio-page.tsx](apps/web/src/components/studio/studio-page.tsx), [alert-preview.tsx](apps/web/src/components/studio/alert-preview.tsx), [alert-controls.tsx](apps/web/src/components/studio/alert-controls.tsx), and [studio-text.ts](packages/api/src/studio-text.ts).

---

### 18. Unbounded, uncancellable polling loops and stale-project race in `apps/typography`

**Priority: Should fix.** Causes permanent background network drain on stuck exports and silent state corruption across uploads.

In `apps/typography/src/App.tsx` (L125–190), `waitForExport` runs an infinite `for (;;)` loop polling `/api/typography/projects/${id}/export` every 3 seconds with no max-attempts limit, no `AbortController`, no unmount cleanup, no tab-visibility pause, and no guard against switching projects. `waitForProject` (up to 120 × 2 s = 4 min) has the same omission: uploading a second video while an earlier project is transcribing leaves the older loop running, which can overwrite `words`, `style`, `intensity`, `hook`, and `captionY` of the new project.

**Smallest complete fix.** Track a per-project/export `AbortController` ref, abort on unmount and before starting any new upload or export, add bounded retries with backoff in `waitForExport`, and pause polling while `document.hidden` is true.

**Acceptance checks.** Start an upload, immediately switch/upload another project, and verify the first poll aborts cleanly in DevTools Network; simulate a stalled export and confirm polling stops after the configured cap.

Source: [apps/typography/src/App.tsx](apps/typography/src/App.tsx).

---

### 19. Android UI-thread 8–33 MB overlay bitmaps, uncached `MediaCodecList` & unpaused 3 s mobile RPC loops

**Priority: Should fix.** Major source of Android UI jank, LMK/OOM pressure, and mobile battery drain during IRL streams.

1. **Android full-frame UI-thread overlay bitmaps**: `VispSrt.kt` (`applyOverlays()`, L809–818, L861–865, L1496–1792) runs on the Android Main Thread and allocates a fresh full-frame `ARGB_8888` `Bitmap` (~8.3 MB at 1080p, ~33 MB at 4K) on every 500 ms chat fade tick and every live caption partial update (~5–10×/s), re-uploading the full GL texture each time. `renderChatOverlay` calls full-frame `canvas.saveLayerAlpha(...)` even when `opacity == 1f`, allocates `Paint`/`RectF` per chip, compiles a new `Regex` per hex color, and `loadChatImage` never calls `connection.disconnect()`.
2. **Android uncached `cameraCapabilities()` polled every 5 s**: Unlike iOS (`cameraCapabilityCache`), Android's `cameraCapabilities()` (`VispSrt.kt:1837–1900`) re-enumerates `MediaCodecList.ALL_CODECS` and all Camera2 profiles on every call. `apps/native/src/app/index.tsx:573–596` calls `getCapabilities()` every **5 seconds** while live whenever an external mic is selected, blocking the Android UI thread and serializing the full camera capability tree just to read `audioInputs`.
3. **Aggressive unpaused mobile polling & monolithic `Index` re-renders**: `obs-control-button.tsx` (L34–52) polls `obs.status` every **3 s** forever (even when `configured === false` and while backgrounded). `use-first-live-tracking.ts` + `use-stream-account.ts` poll **both** `direct.list` and unused `obs.snapshots` every **3 s** for the entire live stream (~4,000+ RPCs/hr), unconditionally setting fresh object references that re-render the 1,406-line `Index` component (including always-mounted `StreamSettingsSheet` / `StreamInfoSheet` and `useStreamSettingsModel`).

**Smallest complete fix.** Render Android overlays on a background thread into small bounding-box bitmaps (or reuse one pre-allocated bitmap/canvas), skip `saveLayerAlpha` at full opacity, hoist `Paint`/`Regex`, and `disconnect()` in `finally`. Cache `cameraCapabilities()` lazily on Android and expose `getAudioInputs()` / `AudioDeviceCallback`. Gate all mobile polls on `AppState === "active"`, stop/back off when unconfigured or live, remove `obs.snapshots` from live polling, lazily mount sheets, and isolate high-frequency `audioTier`/timer/stats UI into leaf components.

**Acceptance checks.** Measure Android UI frame times and native bitmap allocations during active chat+captions; verify zero background RPCs when app is backgrounded and zero `obs.snapshots` calls while streaming.

Sources: [VispSrt.kt](apps/native/modules/visp-srt/android/VispSrt.kt), [index.tsx](apps/native/src/app/index.tsx), [obs-control-button.tsx](apps/native/src/components/obs-control-button.tsx), [use-first-live-tracking.ts](apps/native/src/lib/use-first-live-tracking.ts), [use-stream-account.ts](apps/native/src/lib/use-stream-account.ts), [use-stream-settings-model.ts](apps/native/src/lib/use-stream-settings-model.ts), and [stream-camera-controls.tsx](apps/native/src/components/stream-camera-controls.tsx).

---

### 20. SRTLA per-packet O(N) scans/allocs, sync Watch JPEG on `@ScreenActor` & HaishinKit frame churn

**Priority: Should fix.** Direct transport-thread jitter, allocator pressure, and video-pipeline stalls on bonded mobile streams.

1. **SRTLA hot-path (400–800 packets/sec at 4–8 Mbps)**:
   - *Android C++* (`srtla_sender.cpp:188–447`): per-packet O(N) `packet_log.erase(remove_if)` over 256 entries, heap-allocated `unordered_set` nodes and control `std::vector`s, per-packet `data_mutex` lock/unlock, and reading only 1 datagram per `poll()` wakeup instead of draining with `MSG_DONTWAIT`.
   - *iOS Swift* (`SRTLAClient.swift:76–309`): per-packet `links.filter(\.registered)` array allocation and O(N) `packetLog.removeFirst()` shift of 256 elements, per-ACK `Set` allocation via `.filter`, and blocking `srtlaQueue.sync` in `stop()`/`statistics()`.
2. **iOS `PreviewFrameTap` stalls `@ScreenActor`**: `VispSrtView.swift` (L118–144) evaluates `WatchBridge.shared.isWatchReachable` and acquires `NSLock` on **every video frame** (30–60 Hz) before checking the 1 s cooldown, then runs `CIContext.jpegRepresentation` synchronously inside `@ScreenActor`, delaying frame delivery to `MTHKView` and `SRTStream`.
3. **Vendored HaishinKit per-frame `Task`s & `Data.subdata` copies**: `MTHKView.swift:162–183` spawns a `@MainActor` `Task` and schedules Metal redraws per frame even when backgrounded in PiP; `SRTStream.swift:205–211` spawns ~77–107 unstructured `Task`s/s; `Data+Extension.swift:13` copies every 1,316-byte SRT payload with `subdata(in:)` into an unbounded `SRTSocket.swift:376–386` `AsyncStream`.

**Smallest complete fix.** Replace `packetLog` with a fixed 256-slot ring buffer in both C++ and Swift; drain UDP sockets in a `MSG_DONTWAIT` loop; eliminate per-packet/per-ACK Swift allocations and expose lock-free/snapshot `statistics()`. In `PreviewFrameTap`, check elapsed timestamp first and dispatch JPEG encoding to a utility queue. Skip `MTHKView` drawing when `window == nil`/backgrounded, replace `subdata(in:)` with zero-copy `Data` slicing, and bound `SRTSocket`'s send buffer.

**Acceptance checks.** Benchmark bonded 6 Mbps streaming CPU/jitter on iOS and Android; verify zero `@ScreenActor` stalls when Apple Watch is connected; confirm zero `MTHKView` redraws while in background PiP.

Sources: [srtla_sender.cpp](apps/native/modules/visp-srt/jni/srtla_sender.cpp), [SRTLAClient.swift](apps/native/modules/visp-srt/vendor/haishinkit/SRTHaishinKit/Sources/SRT/SRTLAClient.swift), [VispSrtView.swift](apps/native/modules/visp-srt/ios/VispSrtView.swift), [MTHKView.swift](apps/native/modules/visp-srt/vendor/haishinkit/HaishinKit/Sources/View/MTHKView.swift), [SRTStream.swift](apps/native/modules/visp-srt/vendor/haishinkit/SRTHaishinKit/Sources/SRT/SRTStream.swift), [Data+Extension.swift](apps/native/modules/visp-srt/vendor/haishinkit/SRTHaishinKit/Sources/Extension/Data+Extension.swift), and [SRTSocket.swift](apps/native/modules/visp-srt/vendor/haishinkit/SRTHaishinKit/Sources/SRT/SRTSocket.swift).

---

## Part III — Measure and Optimize

### 21. Admin alerts and analytics repeatedly aggregate historical samples

**Priority: Measure and optimize.** Repeated heavy SQL work is confirmed; actual query time depends on retained history and admin session count.

The admin navigation badge polls `admin.alerts.list` every 60 seconds (shared with the Overview panel within one query client, but uncached across server sessions). Each request runs:
- The relay forecast procedure (`relay-forecast.ts`), aggregating raw 30-second `relay_health_sample` rows (retained 30 days) and `relay_health_hourly` rollups over a 28-day window excluding today—whose historical inputs do not change between 60 s refreshes.
- `budgets.status()` (`alerts.ts:108–156`), which scans 5 weeks of `hosted_usage` with `LEFT JOIN LATERAL unit_price`, then discards 4 of the 5 weeks and evaluates only `currentWeek`.

Elsewhere in admin analytics: `admin.metrics.kpis` executes **6 independent scans** of `relay_stream_session` per request (including 2 all-time `firstStreamSql()` scans); `activeStreamersSql` (`metrics.ts:116–124`) and `encoderSeries` (`usage.ts:313–369`) run correlated CTE scans per day/bucket (`O(buckets × events)`) and await `minutes`/`peaks` sequentially; `admin.users.list` uses leading-wildcard `ILIKE` + 5 correlated subqueries per row; `admin.overview` runs uncached correlated `EXISTS` subqueries across `"user"`.

**Evidence.** Traced from `apps/admin/src/components/alerts.tsx`, `packages/api/src/routers/admin/alerts.ts`, `relay-forecast.ts`, `relay-health-retention.ts`, `metrics-kpis.ts`, `metrics.ts`, `usage.ts`, and `routers/admin.ts`. `EXPLAIN ANALYZE` was not run against production-sized data.

**Smallest complete fix.** After adding the missing history indexes in Finding 3, cache the historical forecast peak by UTC day + window (reading current relay capacities separately), query only the current ISO week in `alerts.list`, share a materialized CTE in `sparklinesSql`, persist `first_streamed_at` on `app_user`, parallelize/window-function `encoderSeries`, and add a short 30–60 s server cache on `admin.overview` and `admin.alerts.list`.

**Acceptance checks.** Measure `EXPLAIN (ANALYZE, BUFFERS)` on representative 30-day history; verify repeated badge polls reuse cached historical results, UTC midnight rolls the window, and live capacity/health/spend changes remain immediate.

Sources: [alerts.tsx](apps/admin/src/components/alerts.tsx), [alerts.ts](packages/api/src/routers/admin/alerts.ts), [relay-forecast.ts](packages/api/src/routers/admin/relay-forecast.ts), [metrics-kpis.ts](packages/api/src/routers/admin/metrics-kpis.ts), [usage.ts](packages/api/src/routers/admin/usage.ts), and [routers/admin.ts](packages/api/src/routers/admin.ts).

---

### 22. Caption playback rebuilds the complete transcript and timeline

**Priority: Measure and optimize.** Rendering work scales linearly with transcript length (videos up to 1 GB); browser frame time is unmeasured.

`apps/typography/src/App.tsx` (1,009 lines) stores `playhead` at the root and updates it at 25 Hz (`setInterval` every 40 ms in preview mode, or on `<video onTimeUpdate>`). Every update executes:
- An O(N) `words.findLast(...)` scan (`L113`) and an O(N) `words.filter(...)` on every word change (`visible` depends on `[active, words]` rather than `[active?.group, words]`).
- Full unvirtualized `.map(...)` loops for both the transcript panel and the caption timeline (2×N buttons and callbacks allocated on every tick).
- Layout-triggering `style={{ left: `${pct}%` }}` updates on the timeline playhead (`L696–701`) instead of GPU-composited `transform`.

**Evidence.** Traced in `apps/typography/src/App.tsx` (L82–117, L269–275, L567–582, L623–625, L688–727). Browser profiling was not run to establish the exact word-count stutter threshold.

**Smallest complete fix.** Isolate `playhead` from the transcript editor (driving the playhead bar via `transform: translateX(...)` ref), binary-search sorted `words`, pre-group words in a `Map<number, Word[]>`, memoize unchanged lists, and add list virtualization (`@tanstack/react-virtual`) if browser profiles on long videos still show frame drops.

**Acceptance checks.** Profile playback and scrubbing in Chrome DevTools with short and long transcripts; verify offscreen word lists do not rerender during playback while preserving selection, timing edits, keyboard controls, and caption highlighting.

Source: [apps/typography/src/App.tsx](apps/typography/src/App.tsx).

---

### 23. Web/Admin bundle bloat, cross-app Tailwind `@source`, blanket `invalidateQueries()` & `/overlay` auth overhead

**Priority: Measure and optimize.** Measurable initial-load JS/CSS bloat and avoidable network storms across web surfaces.

1. **Monorepo-wide Tailwind `@source` + heavy root assets on `/overlay`**: `packages/ui/src/styles/globals.css:4` declares `@source "../../../apps/**/*.{ts,tsx}";`, causing both `apps/web` and `apps/admin` CSS bundles to emit utility classes from every sibling app. `apps/web/src/routes/__root.tsx` barrel-imports `@astryxdesign/core` and ships 7 `@fontsource` weights + full CSS (including `streamdown`) even to chromeless OBS `/overlay`.
2. **Eager AI chat stack on public landing pages**: `SeppoWidget` statically bundles `ai`, `@ai-sdk/react`, and `streamdown` and mounts `useChat` inside a hidden dialog on every marketing page, Dashboard, and Setup route (`landing-page.tsx`, `seppo-widget.tsx`).
3. **Blanket `invalidateQueries()` & eager tabs in Dashboard**: Over 25 mutations across `apps/web/src/components/dashboard/*` and `setup.tsx` call unscoped `queryClient.invalidateQueries()`, refetching every active query on any toggle/save. `dashboard.tsx` prefetches `studio.get()` without `{ previewPathId }` (missing `DashboardPage`'s cache key); `DirectCard` and `DirectCustomDestinations` fetch `obs.snapshots` even when the framing modal is closed; all 6 dashboard views are statically bundled.
4. **Admin eager single-bundle SPA & duplicate `admin.overview` waterfall**: `apps/admin` statically imports all 7 pages and `recharts` (`import * as RechartsPrimitive` in `packages/ui/src/components/chart.tsx:11`) before login. `AuthGate` (`["admin-access", userId]`) and `OverviewPage` (`["admin-overview"]`) sequentially run the exact same `admin.overview` query under two different keys, and the Refresh button invalidates both.
5. **`apps/multichat` OBS `/overlay` runs `useSession()`**: `apps/multichat/src/App.tsx:327` calls `authClient.useSession()` before checking `/overlay`, bundling `better-auth` + `@trpc/client` and firing a wasted `/api/auth/get-session` request on every OBS scene load.

**Smallest complete fix.** Remove `@source "../../../apps/**/*.{ts,tsx}";` from `packages/ui/src/styles/globals.css` (let each app scan its own `src/`); lazy-load `SeppoWidget`, secondary Dashboard tabs, Admin routes, and `fumadocs` `@orama/orama` search; scope every `invalidateQueries({ queryKey })` and gate `obs.snapshots` on modal/tab visibility; share the `admin.overview` query key (or add lightweight `admin.whoami`); branch `/overlay` in `apps/multichat/src/main.tsx` before importing auth/tRPC.

**Acceptance checks.** Compare Vite production bundle sizes (`vite-bundle-visualizer`) and Lighthouse/Network waterfalls on `/`, `/dashboard`, `/overlay`, and `admin` before and after; confirm zero `/api/auth/get-session` calls on `multichat/overlay` and single `admin.overview` fetch on admin boot.

Sources: [globals.css](packages/ui/src/styles/globals.css), [web __root.tsx](apps/web/src/routes/__root.tsx), [seppo-widget.tsx](apps/web/src/components/seppo-widget.tsx), [dashboard-page.tsx](apps/web/src/components/dashboard/dashboard-page.tsx), [admin auth-gate.tsx](apps/admin/src/app/auth-gate.tsx), [chart.tsx](packages/ui/src/components/chart.tsx), and [multichat App.tsx](apps/multichat/src/App.tsx).

---

### 24. Secondary backend, relay, mobile, OBS plugin & UI hygiene items

The items below were verified in source and are worth bundling opportunistically when touching their respective subsystems:

| Area | Issue & Source | Smallest Complete Fix |
| --- | --- | --- |
| **HTTP clients** | Missing `AbortSignal.timeout` and undrained Undici `response.body` (breaking keep-alive reuse) across [object-store](packages/object-store/src/index.ts), [chat/twitch.ts](packages/api/src/chat/twitch.ts), [chat/kick.ts](packages/api/src/chat/kick.ts), [chat/youtube.ts](packages/api/src/chat/youtube.ts), [chat/moderator.ts](packages/api/src/chat/moderator.ts), [chat/send.ts](packages/api/src/chat/send.ts) (also `.clone().json()`), [stream-info.ts](packages/api/src/channel/stream-info.ts), and [brb-highlights.ts](packages/api/src/brb-highlights.ts). | Wrap with `withProviderTimeout()`, cancel unused bodies (`await res.body?.cancel()`), remove `.clone()`, hoist `createAnthropic()`. |
| **AI Moderator** | [chat/moderator.ts](packages/api/src/chat/moderator.ts) queries `deps.path()` every 10 s for every live bot before checking if moderation is enabled; compiles 2 `RegExp`s per Twitch message; unbounded `buffer`/`flushing`/`timedOut`/`cooldowns`. | Short-circuit before DB query, precompile mention regexes in `loadContext()`, cap buffer/flush depth, prune maps. |
| **In-memory Maps & leaks** | Unpruned Maps in [audio-isolation.ts](apps/server/src/audio-isolation.ts), [chat/bot.ts](packages/api/src/chat/bot.ts), [chat/send.ts](packages/api/src/chat/send.ts); O(N) per-webhook scans on `replayIds`/`seen` in [chat/kick.ts](packages/api/src/chat/kick.ts) (plus dynamic `import()` per message) & [multichat/kick.ts](packages/api/src/multichat/kick.ts); leaked prior `TikTokLiveConnection` on reconnect in [multichat/connectors.ts](packages/api/src/multichat/connectors.ts). | Insertion-order early-break TTL pruning (O(1) amortized), static import, clean disconnect before recreating TikTok client. |
| **Core endpoint waterfalls** | [apps/server/src/typography.ts](apps/server/src/typography.ts) fetches all user projects + JSONB `document` blobs to `.find()` one by ID; [routers/studio.ts](packages/api/src/routers/studio.ts), [brb.ts](packages/api/src/brb.ts), [direct.ts](packages/api/src/direct.ts), and [chat/twitch.ts](packages/api/src/chat/twitch.ts) (7 sequential Helix POSTs) await independent work serially; `getViewerCounts()` in [stream-info.ts](packages/api/src/channel/stream-info.ts) has no cache; [obs-tiles.ts](packages/api/src/obs-tiles.ts) runs up to 200 loop `UPDATE`s; [report-link-stats.ts](packages/api/src/report-link-stats.ts) does 2 round-trips at 120/min/user; [routers/live.ts](packages/api/src/routers/live.ts) calls `helixUser` 1-by-1; [chat.ts](apps/server/src/chat.ts)/[multichat.ts](apps/server/src/multichat.ts) re-`JSON.stringify` per WS socket. | Single-row `getTypographyProject`, `Promise.all`/`Promise.allSettled`, 10–15 s viewer-count cache, `UPDATE ... FROM unnest(...)`, single conditional `UPDATE`, batched Helix `?id=`, serialize WS event once. |
| **Relay (`visp-bond` / MediaMTX / systemd)** | [visp-bond.c](deploy/relay/visp-bond/visp-bond.c) calls `group_links()` (libsrt lock) + `time(NULL)` per 1,316-byte packet and keeps 120 ms loopback `SRTO_LATENCY`; [mediamtx.yml](deploy/relay/mediamtx.yml) leaves `writeQueueSize` at 512 and forks `curl` hooks on internal RTSP reads; [visp-server.service](deploy/systemd/visp-server.service) & [visp-typography-worker.service](deploy/systemd/visp-typography-worker.service) lack `LimitNOFILE=65536` and place `StartLimitInterval=0` in `[Service]`; [browser-security.ts](deploy/compositor/browser-security.ts) does uncached `dns.lookup` per subresource; [snapshots.ts](packages/api/src/snapshots.ts) fans out S3 `HEAD` per path. | Poll `group_links` every 256 packets / 1 s, set loopback `SRTO_LATENCY=20` ms; raise `writeQueueSize: 2048`+ and filter loopback readers; set `LimitNOFILE=65536` and move `StartLimitIntervalSec=0` to `[Unit]`; short-TTL DNS cache; store `lastSnapshotAt` in Postgres. |
| **OBS Plugin transfers** | [plugin-main.cpp](apps/obs-plugin/src/plugin-main.cpp) requests restore download URLs **1 file per HTTP call** (server batches 100), runs transfers serially, calls `fstat` per chunk, polls dialog UI at 250 ms, and uses `QByteArray::remove(0, n)` / uncapped `write_buffer`. | Batch download URL requests (100/call), 4 parallel transfers, in-memory byte counter, signal-driven UI, read-cursor buffer + size cap. |
| **Mobile & OBS Remote** | Android `BondedSrtNative.stop()`/`stats()` blocks UI thread on mutex + 1 Hz JSON ([bonded_srt.cpp](apps/native/modules/visp-srt/jni/bonded_srt.cpp)); per-message Android `TextToSpeech` bind/shutdown ([VispSrt.kt](apps/native/modules/visp-srt/android/VispSrt.kt)) + unbounded JS speech queue ([chat-speech.ts](apps/native/src/lib/chat-speech.ts)); `obs-remote` `Animated.spring` uses `useNativeDriver: false` & leaks deleted tile values ([deck-grid.tsx](apps/obs-remote/src/lib/deck-grid.tsx)); iOS chat/caption overlay rendering on `@MainActor` + redundant `applyWatermark()` every 500 ms ([VispSrtView.swift](apps/native/modules/visp-srt/ios/VispSrtView.swift)); `DirectPortraitFraming` recreates `PanResponder`s per frame; fixed 5 s chat reconnect without backoff ([live-chat.ts](apps/native/src/lib/live-chat.ts)); idle 1 Hz WatchOS `TimelineView` ([ContentView.swift](apps/native/targets/watch/ContentView.swift)); `SecureStore` read on every tRPC batch ([native backend.ts](apps/native/src/lib/backend.ts), [obs-remote backend.ts](apps/obs-remote/src/lib/backend.ts)). | Move JNI stop/stats off UI thread; reuse one `TextToSpeech` + cap JS queue; enable `useNativeDriver: true` + prune map; render iOS overlays off-main & guard watermark diff; memoize `PanResponder`s; add exponential backoff + offline pause; pause idle `TimelineView`; cache session cookie in memory. |
| **Web & UI polish** | Main-thread 25 MB byte-by-byte MP4 scan + `<video>` without `preload="metadata"` in [brb-card.tsx](apps/web/src/components/dashboard/brb-card.tsx); uncached `/api/auth/get-session` on anonymous marketing pages ([header.tsx](apps/web/src/components/header.tsx)); blocking GitHub fetch without timeout/dedup in [get-obs-releases.ts](apps/web/src/functions/get-obs-releases.ts); sequential fetches in [apps/typography/src/App.tsx](apps/typography/src/App.tsx) & [reliability.tsx](apps/admin/src/pages/reliability.tsx); per-call `new Intl.NumberFormat` & Recharts wrapper churn in [chart-format.ts](packages/ui/src/lib/chart-format.ts) & [charts.tsx](packages/ui/src/components/charts.tsx); unbatched per-message WS commits & fade-timer thrashing in [overlay.tsx](apps/web/src/routes/overlay.tsx) & [multichat App.tsx](apps/multichat/src/App.tsx); root 1 s `useNow` on `/live` ([live.tsx](apps/web/src/routes/live.tsx)); uncoalesced Typography autosave queue. | Parse MP4 box headers (skip `mdat`) + `preload="metadata"`; signed-in hint cookie; `AbortSignal.timeout(3_000)` + SWR; `Promise.all` & static `METRICS_DATA_START`; cache `Intl.NumberFormat` in `Map` + memoize chart config; rAF-batch WS chat messages; isolate `/live` clock; coalesce latest pending autosave. |

---

## Verified Healthy Patterns

These areas were explicitly audited and confirmed sound (no action needed):
- **OBS chat overlay memory bounds**: Both [apps/multichat/src/App.tsx](apps/multichat/src/App.tsx) (`.slice(0, 8)`) and [apps/web/src/routes/overlay.tsx](apps/web/src/routes/overlay.tsx) (`.slice(-rows)`, max 20) strictly cap message arrays—no multi-hour DOM or memory leak.
- **`WhepPreview` resource cleanup**: [whep-preview.tsx](apps/web/src/components/studio/whep-preview.tsx) cleanly closes `RTCPeerConnection`, clears `video.srcObject`, aborts in-flight fetches, and clears retry timers on unmount.
- **Production devtools stripping & query defaults**: TanStack Router/Query devtools are stripped in production builds; `apps/web` sets `staleTime: 60_000` and error backoff (`query-resilience.ts`).
- **Marketing scroll & media handling**: Sticky CTA uses `IntersectionObserver` rather than scroll listeners, and story images use `loading="lazy"` with explicit dimensions.

---

## Verification Limits & Execution Order

- The three runtime probes (Findings 1, 9, and 10) used disposable PostgreSQL or stubbed dependencies and did not access production data. Probe scripts were not committed.
- This audit did not run `EXPLAIN ANALYZE` against production-sized tables, sustained relay encoder benchmarks, iOS/Android hardware profiling (Instruments / Android Studio), OBS Studio runtime traces, or Chrome DevTools flamegraphs. No full build or test suite was executed.
- The base commit (`fd4e8540825d114618fc537e0ab8155e1beef72a`) includes existing local edits (notably in `relay-forecast.ts` and `alerts-rules.ts`); re-verify line references in those files once committed.

**Recommended execution sequence:**
1. **Unblock app-host scaling first**: Finding 1 (connection ownership + single pool), Finding 3 (concurrent index migration), Finding 4 (move S3/PNG/Polar I/O out of DB transactions), and Finding 2 (throttle/negative-cache `/api/mediamtx/auth`).
2. **Cut baseline DB/bandwidth waste**: Finding 9 (`compositorDesiredState` short-circuit + batching + single health owner), Finding 12 (single `getSession()` + `auth_cache` sweep + `relayProcedure`), and Finding 14 (Caddy `encode zstd gzip`).
3. **Stabilize relay & export media pipelines**: Finding 5 (FFmpeg `-threads`, static PNG decode fix, `visp-typography-worker` cgroup limits), Finding 10 (streaming MP4 export upload), and Finding 11 (BRB card & highlight optimization).
4. **Fix mobile real-time hot paths**: Finding 6 (iOS GPU renderer + `.passthrough`), Finding 7 (Android audio ring buffer), Finding 8 (iOS `@MainActor` audio loop, isolation cap, WatchConnectivity dedup), and Findings 19–20.
5. **Eliminate editor/plugin freezes & measure Part III**: Findings 16–18 (OBS Plugin UI thread, Studio `iframe[srcDoc]`/WebRTC, Typography polling), then profile Findings 21–24 on representative data/devices before optimizing further.
