# VISP security audit

Audit date: 2026-11-21  
Base commit: `fd4e8540825d114618fc537e0ab8155e1beef72a`  
Scope: the whole working tree, including the uncommitted admin forecast edits. No application code changed during this audit.

Two vulnerabilities passed verification. The more serious one lets an attacker attach a victim's Twitch or Google account to the attacker's VISP account, and then use that account to stream to the victim's channel. It needs one click and a consent approval from the victim, and nothing else. The second lets a Plus user make the Typography export worker send blind HTTP requests to internal addresses from the app host.

The rest of the codebase held up well. Tenant isolation in the API, secret handling, webhook verification, the compositor sandbox and the relay hook surface were all checked and found sound. Where a reviewer reported something that turned out to be a design decision or a hardening gap without a concrete exploit, it appears under [Hardening observations](#hardening-observations), not as a finding.

| Finding | Severity | Verifier confidence | Evidence |
| --- | --- | --- | --- |
| 1. Expo sign-in proxy lets an attacker link a victim's provider account to their own | High | 8/10 | Each step traced in the installed better-auth 1.7.7 and @better-auth/expo 1.7.7 source |
| 2. Typography export follows attacker-supplied HLS playlists to internal hosts | Medium | 8/10 | Code path traced; FFmpeg 9.0.1 behavior reproduced locally over loopback |

## Method

Five reviewers each covered one area: the HTTP entry points and authentication, tRPC authorization and tenant isolation, API sinks such as FFmpeg, object storage and outbound URLs, deployment configuration for the relays and compositor, and the client apps including the OBS plugin. Each reported only candidates it rated at least 7 out of 10 for exploitability.

A separate verifier then tried to disprove every candidate, with instructions to exclude denial of service, missing hardening, theoretical races, outdated dependencies and attacks that require control of environment variables. Only candidates the verifier rated 8 or above appear as findings. Three candidates were reported and two survived.

All review was static except one local FFmpeg probe on loopback. Nobody accessed production hosts, the production database or a running VISP server.

## Findings

### 1. The Expo sign-in proxy lets an attacker link a victim's Twitch or Google account to their own account

**Severity: High.** Fix this first. The impact for an affected user is control of their streaming channel through VISP.

The `expo()` plugin from @better-auth/expo is enabled for the native app's sign-in. It adds a public endpoint, `GET /api/auth/expo-authorization-proxy?authorizationURL=...`. The endpoint reads the `state` parameter from the URL it receives, writes that value into Better Auth's signed `state` cookie in the caller's browser, and redirects to the URL. It only checks that the URL uses https and is not on the API's own origin. It does not check that the state exists, which session created it, or that this browser started the flow.

With VISP's database-backed OAuth state, that signed cookie is the only thing that ties an OAuth callback to the browser that started it. Better Auth compares the cookie value with the `state` in the callback URL and nothing else. A state that the attacker created through `/link-social` carries `link.userId` set to the attacker. The callback then links the provider account to that user without checking who is signed in. VISP sets `accountLinking.allowDifferentEmails: true`, so the email comparison that would otherwise stop the link is skipped.

**Attack.**

1. The attacker signs in to VISP and calls `POST /api/auth/link-social` with `provider: "twitch"`, any scopes they want and `disableRedirect: true`. Better Auth stores a state row with `link.userId` set to the attacker and returns a Twitch authorize URL containing that state.
2. The attacker sends the victim a link to `https://<api host>/api/auth/expo-authorization-proxy?authorizationURL=<that Twitch URL>`. Caddy forwards `/api/auth/*` to the API unchanged.
3. The victim's browser receives the signed `state` cookie and lands on Twitch's genuine consent screen for VISP. Twitch may skip that screen if the victim has already authorized the same scopes. Google always shows it, because VISP sets `prompt: "select_account consent"`.
4. Twitch redirects to `/api/auth/callback/twitch`. The cookie matches the state, so Better Auth links the victim's Twitch account, including its access and refresh tokens, to the attacker's VISP user.
5. The attacker starts Direct to Twitch. `getProviderAccessToken` returns the victim's token for the attacker's user, and `streamKeyDestination` fetches the victim's stream key with it. The key stays on the server, but VISP now pushes the attacker's stream to the victim's channel.

The same token reaches the channel info, chat send and chat moderation code. Going by the module names, that probably also lets the attacker change the victim's title and category and chat or moderate as the victim. Those paths were not traced. Google and YouTube work the same way. Kick is not affected, because Better Auth reports Kick emails as unverified, which blocks the link.

**Preconditions.** The attacker needs any VISP account. The victim must open the link within the five-minute lifetime of the proxy cookie and approve consent if it appears. The attacker can create a fresh state just before sending the link. The victim's Twitch or Google account must not already be linked to a VISP user, because Better Auth refuses an account that another user has already linked. Active VISP streamers who already linked Twitch are safe. Exposed users are Twitch and YouTube users outside VISP, and VISP users who have not linked that provider yet.

The login CSRF variant follows from the same endpoint. An attacker can point `authorizationURL` at a host they control that redirects to the VISP callback with the attacker's own code, which signs the victim in as the attacker. That impact is lower, and the fix below closes the linking route either way.

**Why existing controls do not stop it.**

- `skipStateCookieCheck` is false in production, but the proxy itself supplies the matching cookie.
- PKCE does not help, because the code verifier lives in the attacker's server-side state.
- The VISP auth plugins (`obsPairingScope`, `reservedEmailDomains`, `routerOwnedAdminEndpoints`) do not cover either path, and `auth-handler.ts` passes both straight to Better Auth.
- The origin check in Better Auth does not run on GET requests.

**Smallest complete fix.** Simply removing `expo()` or `allowDifferentEmails` breaks real flows. The native app links Twitch through this proxy in `use-stream-account.ts`, and streamers commonly link a Twitch account whose email differs from their VISP email. Instead, require the proxy to carry proof that the signed-in native app started the flow:

1. Before the native app opens the proxy, it calls an authenticated endpoint that issues a single-use, short-lived ticket bound to the user and the state. `live-tickets.ts` already implements this pattern.
2. A Better Auth `before` hook on `/expo-authorization-proxy` loads the `auth-state:<state>` row. When that row contains `link`, the hook requires a valid ticket whose user equals `link.userId`.
3. The fallback is a hook on `/callback/:id` that rejects link states when the callback's session user differs from `link.userId`. That works only if native linking moves to a signed-in web page, so it is the larger change.

Because both options change the native linking flow, the team should agree on one before implementing it. The proxy's behavior is also worth reporting to the Better Auth maintainers, since any app that enables `expo()` together with explicit account linking is affected in the same way.

**Acceptance checks.** A proxy request with an attacker-made link state and no ticket fails. A ticket issued to user A does not authorize a link state for user B. Native Twitch, YouTube and Kick linking still works end to end, and native sign-in, which carries no link state, is unaffected.

Sources: [plugin and linking config](packages/auth/src/index.ts) (lines 158, 163 and 305), the proxy in `node_modules/.bun/@better-auth+expo@1.7.7+dc4e011c1806a3a5/node_modules/@better-auth/expo/dist/index.js` (lines 7 to 35), and in better-auth 1.7.7 the files `dist/state.mjs` (database state check at lines 122 to 143), `dist/api/routes/callback.mjs` (link branch at lines 155 to 162), `dist/oauth2/link-account.mjs` (lines 22 to 71) and `dist/api/routes/account.mjs` (link state at lines 237 and 250). VISP side: [auth routing](apps/server/src/auth-handler.ts), [Caddy route](deploy/app/Caddyfile) (lines 66 to 68), [token lookup](packages/auth/src/provider-token.ts), [stream key fetch](packages/api/src/direct.ts) (lines 205 to 236), and [native linking](apps/native/src/lib/use-stream-account.ts) (lines 449 to 460).

### 2. The Typography export follows attacker-supplied HLS playlists to internal hosts

**Severity: Medium.** This is a blind server-side request forgery from the app host, where the attacker controls host and protocol.

`createTypographyProject` gives the browser a presigned PUT URL for `typography/<user>/<project>/source` that stays valid for 15 minutes. The presigner signs only the `host` header, so the holder can PUT any body with any Content-Type as many times as they like until the URL expires. `finalizeTypographyUpload` checks the stored Content-Type and size once with a HEAD request. Nothing pins the object after that, with no copy, ETag or version ID, and nothing checks the content again later.

The export worker passes a presigned GET URL for the same key straight to FFmpeg as `-i <url>`. The call has no `-f`, no `-format_whitelist` and no `-protocol_whitelist`, so FFmpeg picks the demuxer from the content and the Content-Type the object store serves back. If the object is an HLS playlist, FFmpeg's HLS demuxer requests every segment URL in it, on any host, over http or https.

**Attack.**

1. A Plus user, or a comped user, creates a project and uploads a short real video. Finalize passes, and transcription through ElevenLabs marks the project ready.
2. Within the same 15 minutes, the attacker PUTs a playlist to the same URL with `Content-Type: application/vnd.apple.mpegurl`. Its segments point at internal targets, with a `?x=.ts` suffix so the `extension_picky` default in recent FFmpeg allows them.
3. The attacker requests an export. The worker, running as root on the app host, starts FFmpeg, and FFmpeg sends a GET to each segment URL.

**Verified case.** A local FFmpeg 9.0.1 read a playlist from a path ending in `/source?X-Amz-...` and served as `application/vnd.apple.mpegurl`. It detected the playlist as HLS and sent a GET to a second loopback server on another port. With `Content-Type: video/mp4`, FFmpeg refused to treat the same body as HLS, which is why the attacker sets the playlist type. The unsigned PUT allows that. The probe ran only on loopback and did not involve VISP code.

**Impact.** The request is blind. Output goes only into the encoded video, stderr is discarded, and the user sees a generic failure. Reachable targets from the app host include cloud metadata at 169.254.169.254, the Caddy admin API on localhost:2019, the relay MediaMTX control API on Tailscale port 9997, which has no authentication by design, loopback services and the internal S3 endpoint. The verifier found no GET endpoint among them that changes state, so today this is network probing and metadata reads whose responses the attacker does not see. Older FFmpeg builds may allow tricks that render responses into the output video. The production FFmpeg comes from apt and its version was not checked, so that possibility remains open.

**Smallest complete fix.**

1. At finalize, copy the source to a key the browser cannot write with the existing `objects.copy`, the same pattern Studio assets and BRB highlights use, and run transcription and export from that copy only.
2. Pass `-format_whitelist mov,mp4,m4a,3gp,3g2,mj2,matroska,webm` before `-i`, so FFmpeg refuses playlists and other container types even if a bad object gets through.

Either step alone closes the attack. Doing both protects against a future change that reopens one of them. As defense in depth, run the worker as a dedicated non-root user with an owner-matched nftables egress rule for loopback, link-local and 100.64.0.0/10, as the compositor already has.

**Acceptance checks.** Replace the source after finalize and confirm that the export still uses the original bytes. Upload a playlist with the HLS Content-Type and confirm that FFmpeg refuses it before opening any network connection. Confirm that MP4, MOV and WebM exports still work.

Sources: [project creation and upload URL](packages/api/src/typography.ts) (lines 125 to 176), finalize (lines 198 to 220), export request and render (lines 409 to 480, with FFmpeg's input at line 449), [presigner](packages/object-store/src/index.ts), and the [worker unit running as root](deploy/systemd/visp-typography-worker.service).

## Hardening observations

These items are not reportable vulnerabilities under the audit rules. Each either requires an attacker who already controls one of VISP's own servers, or has no working exploit today. They are listed so the team can decide deliberately rather than by default.

**Every relay shares one hook secret.** All relays authenticate to `/api/hooks/*` with the same `HOOK_SECRET`, and no hook handler checks that the path belongs to the calling relay. Root on one relay would expose live Direct stream keys and custom destinations for paths on every other relay, and would allow fake live or offline state and thumbnails for any path. `deploy/README.md` records this as an accepted trust model, and the verifier rated it 2/10 as a vulnerability. The risk rises if relays ever run on third-party infrastructure. MediaMTX and `srtla_rec` run as root and parse untrusted media, which makes a relay compromise more plausible. Per-relay credentials, and a `relayId` condition on every slug lookup, would limit the damage to one relay.

**Custom destinations can be rebound through DNS.** The API resolves a custom RTMP or SRT host and checks that it is public. The relay's FFmpeg then resolves the host again when it connects. An attacker's DNS server can return a public address to the app and a private one to the relay. The result is only a blind RTMP or SRT handshake, and the relay forwards only fixed error phrases, so the reviewer rated it 4/10. If this needs closing, have the app send the address it checked and have the relay connect to that address.

**Several services run as root.** `visp-server`, `visp-web`, the Typography worker, MediaMTX and the relay hooks have no dedicated user. A dedicated user would shrink the impact of finding 2 and of any future code execution bug.

**Compositor workers share one user.** All tenants' compositor workers run as `visp-compositor`. After a Chromium renderer escape, an attacker could read sibling workers' per-path tokens from `/proc/<pid>/environ`, because `ProtectProc` does not hide processes owned by the same user. Per-worker dynamic users would separate them.

**The media auth hook relies only on the network allowlist.** `/api/mediamtx/auth` has no `X-Hook-Secret` check and is protected only by Caddy's relay IP allowlist. Every other hook checks both.

**The compositor's address filter treats two IPv6 ranges as public.** `isPublicAddress` accepts 2002::/16 and 64:ff9b::/96, and WebSockets to IP literals bypass the CDP request interception. The nftables rules still block internal targets, and the hosts have no NAT64 or 6to4, so nothing is reachable today.

**Kick emails may arrive unverified.** If Kick ever reports an email it has not verified as verified, a Kick sign-in could create a VISP user with someone else's address, and that user would keep Kick access after the real owner reset the password. The reviewer rated this about 4/10, because Better Auth currently treats Kick emails as unverified.

## Controls verified

**Authorization and tenant isolation.** Only `healthCheck`, `live.summary` and `affiliate.submit` are public tRPC procedures. Every procedure that takes an ID reads the user from the session and filters by owner in the WHERE clause. That covers paths, destinations, outputs, OBS tiles, BRB highlights, Studio assets and agent actions. `adminProcedure` reads role and ban state from the database on every call, and no admin procedure is exposed through a weaker one. All `sql.raw` and `sql.identifier` calls take constants or zod enum values.

**Secrets and tokens.** Stream keys and read or publish secrets are returned only from reveal and rotate mutations on the caller's own rows. Lists show masked values. Stored secrets use AES-256-GCM with a random IV and owner-bound additional data. Overlay, OBS and agent tokens are 32 random bytes, stored as SHA-256 hashes and compared in constant time. Media secrets use Argon2id, and live tickets are single-use and expire after 30 seconds. A search of all tracked files found no live credentials. The only literal password is the local MinIO password in `compose.yml`.

**Authentication configuration.** Implicit linking requires a verified local email. Placeholder Kick emails are reserved. The Better Auth admin role cannot create, edit, impersonate or delete users. Cookies are httpOnly, SameSite=Lax and Secure in production. CORS is an exact-match allowlist. OBS pairing sessions are refused everywhere except the connect route.

**Webhooks and relay hooks.** Polar events are validated with the SDK and only trigger a fresh plan read from Polar. Kick webhooks check an RSA signature against a pinned key, a timestamp window and message-ID replay. Caddy allows hook and media auth routes only from relay IPs, and every hook checks the hook secret or a per-path HMAC token in constant time.

**Compositor isolation.** The headless browser pins the checked IP through `--host-resolver-rules`, intercepts every request through CDP, talks over pipes with no debugging port, and runs under nftables rules that block loopback, private, Tailscale and link-local ranges. The worker refuses to start if those rules are missing. User text reaches rendered HTML escaped, under a `default-src 'none'` CSP.

**Relay scripts.** Path names are restricted to `[A-Za-z0-9_-]` before use. Destination fields arrive as JSON, are checked against fixed lists and pass to FFmpeg as separate argv entries. User text reaches FFmpeg through `textfile=`. Release scripts pin commits and verify downloads with SHA-256, with no `curl | sh`.

**Clients.** The only `dangerouslySetInnerHTML` renders a constant theme script. Studio iframes get `allow-scripts` and `allow-same-origin` together only for VISP's own `/live` page. Overlay pages send their long-lived token in a POST body or URL fragment, never in a socket URL. Native deep-link sign-in requires a one-time, 256-bit state stored in SecureStore. The OBS plugin enforces HTTPS with certificate and hostname verification, stores its token with mode 0600 and guards backup restores against path traversal.

**Uncommitted changes.** The working-tree edits add a CPU forecast to the admin relay forecast. They sit behind `adminProcedure` and use parameterized SQL, so they add no attack surface.

## Limits

The audit read code and configuration. It did not test a running VISP server, a staging environment or production. The production FFmpeg version, Twitch's consent-skipping behavior for previously authorized scopes, and the cloud metadata service's responses were not observed. The reviewers covered every area of the repository, but not line by line. Generated native projects, third-party vendored binaries and dependency CVEs were out of scope.

The base commit identifies the checkout, not an immutable copy of its local edits. Line references may move once the forecast changes land.

Fix finding 1 first, because it gives an outside attacker control of a victim's channel. Finding 2's first fix step is small and reuses an existing helper, so it can ship alongside it. Then decide on the hardening items, starting with non-root service users, which also reduce the impact of finding 2.
