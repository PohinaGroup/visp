# App and relay deployment

This guide is for production operators. The public docs version lives at
[`apps/fumadocs/content/docs/self-hosting.mdx`](../apps/fumadocs/content/docs/self-hosting.mdx).
For local development, use [`DEVELOPMENT.md`](../DEVELOPMENT.md).

This directory contains templates, not host-specific secrets. Keep `/etc/visp/*.env`
root-readable (`chmod 600`) and replace every example domain, IP, and Tailscale
address before enabling a service.

For a staging environment on the same hosts, see [`STAGING.md`](STAGING.md).
The app Caddyfile imports `/etc/caddy/staging/*.caddy`; hosts without staging
keep a `.empty.caddy` placeholder there, which `deploy/visp-release` creates
automatically before validating.

## 1. Prove the relay with static credentials

Install the MediaMTX version pinned in
[`relay/mediamtx.version`](relay/mediamtx.version). For Linux amd64, the current
archive SHA-256 is:

```text
a7ba21268fccda3ebc43fdad76b87fddb85ce77e725b5cb637bca724b5394fbe  mediamtx_v1.19.3_linux_amd64.tar.gz
```

Download both the archive and `checksums.sha256` from the official v1.19.3
release, then run:

```bash
grep 'mediamtx_v1.19.3_linux_amd64.tar.gz' checksums.sha256 | sha256sum --check
sudo install -m 0755 mediamtx /usr/local/bin/mediamtx
```

Start with `relay/mediamtx.static-auth.yml`, replace both bootstrap passwords,
and verify one real SRT publisher and reader against `bootstrap`. Confirm that
disconnecting either side behaves as expected. Only then install
`relay/mediamtx.yml` and enable HTTP authentication.

## 2. Relay box

1. Install Tailscale, Caddy, `curl`, `jq`, `ffmpeg`, CMake, a C compiler, mbedTLS
   development headers, and the pinned MediaMTX binary.
2. Install the snapshot hook and final config:

   ```bash
   sudo install -D -m 0755 deploy/relay/visp-snapshot \
     /usr/local/libexec/visp-snapshot
   sudo install -D -m 0644 deploy/relay/mediamtx.yml \
     /etc/mediamtx/mediamtx.yml
   ```

   RTSP binds only to `127.0.0.1`; do not expose TCP 8554.
3. Put the relay secret and deployment-specific addresses in
   `/etc/visp/relay.env`:

   ```text
   HOOK_SECRET=replace-with-a-random-secret
   STUDIO_MEDIA_PASSWORD=same-value-as-app-env
   APP_ORIGIN=https://app.example.com
   RELAY_NAME=relay-fi-1
   MTX_AUTHHTTPADDRESS=https://app.example.com/api/mediamtx/auth
   MTX_APIADDRESS=100.64.0.10:9997
   MTX_WEBRTCALLOWORIGINS=https://visp-stream.com,https://stream.visp-stream.com
   ```

   Replace the example origin and Tailscale address. `HOOK_SECRET` and
   `STUDIO_MEDIA_PASSWORD` must equal the app's values; the hook derives scoped
   local RTSP credentials from the latter. `RELAY_NAME` must match
   the relay name registered in VISP Admin: it is how the health report finds
   its row, and a mismatch shows the relay as reporting no host metrics. Set
	`MTX_WEBRTCADDITIONALHOSTS=relay.example.com` to the relay's public hostname.
	Keep `MTX_WEBRTCALLOWORIGINS` aligned with the deployed portal and native-web
	origins so authenticated WHEP previews can signal directly to the relay.
   MediaMTX maps the `MTX_*` variables to the matching YAML settings.

	VISP Direct is the default Twitch/Kick/YouTube output and uses distribution-encode
	knobs from the same file.
   Defaults are `libx264` at 6000 kbps and 30 fps; set them from a measured
   CPU-per-forwarder number on this box, not from a guess:

   ```text
	   DIRECT_VIDEO_ENCODER=libx264
	   DIRECT_VIDEO_BITRATE_KBPS=6000
	   DIRECT_VIDEO_FPS=30
	   ```

	Matching live outputs share one distribution encode through a local
	`direct/<path>/<rendition-hash>` RTSP path. MediaMTX starts the encoder on
	the first read and stops it five seconds after the final reader leaves.
	Destination retries and BRB output remain independent. Deploy the app's
	scoped Direct RTSP authentication before the relay; an older app or an
	unavailable local Control API causes fallback to dedicated encoding.
	Set `DIRECT_SHARED_ENCODING=0` in `relay.env` to disable sharing.
	The hook removes rendition configurations when ingest ends; after a hard
	process kill, unused configurations can remain until MediaMTX restarts.

	   Leave `STUDIO_COMPOSITOR_UNIT` unset while Cloud Studio is disabled.
	   Install the worker and hardened systemd template from
	   [`compositor/README.md`](compositor/README.md) before setting it. The relay
	   hook starts the unprivileged worker with an ingest and stops it when that
	   ingest ends; Direct falls back to camera passthrough when its heartbeat is
	   older than five seconds.
	   Once `CLOUD_STUDIO_ENABLED=true` on the app, add this to the relay file:

	   ```text
	   STUDIO_COMPOSITOR_UNIT=visp-compositor@
	   ```

	When a customer enables "never drop again", a dropped ingest keeps its
	forwarders running against the same destination and swaps the live encode
	for their BRB card. The defaults below need no changes; the font must exist
	or the card renders without its message:

   ```text
   BRB_WIDTH=1920
   BRB_HEIGHT=1080
   BRB_FONT=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf
   BRB_TICK_SECONDS=15
   BRB_MAX_SECONDS=21600
   ```

	`BRB_MAX_SECONDS` is a stuck-process ceiling, not a product limit: the app
	answers every tick and owns the stop decision. A held card occupies an
	encoder slot exactly like a live forwarder, so size the cap below with the
	worst case in mind. The forwarders keep their locks, the publisher marker
	and the card background in `/run/visp`, created by `RuntimeDirectory=visp`
	in the MediaMTX unit; restarting MediaMTX ends every held card. The
	directory is mode 0700: it also holds the per-path compositor credential
	files, which the `visp-compositor` user never reads itself (systemd loads
	its `EnvironmentFile` as root). BRB highlight clips are downloaded and
	re-encoded in `/var/cache/visp` (`CacheDirectory=visp`), not the `/run`
	tmpfs; the unit empties it on start.

	`visp-relay-release` refuses to restart MediaMTX, `srtla-rec` or
	`visp-bond` while the relay has live ingest paths or running forwarders
	and BRB holds, or while the MediaMTX API does not answer. It prints both
	counts and exits 75; the bootstrap then puts `/opt/visp` back on the
	previous commit. Pass `--force` (or set `VISP_RELAY_RELEASE_FORCE=1`) to
	restart anyway. From CI: put `[relay-force]` in the GitHub release notes,
	or tick **force** on a manual staging run.
	The [always-on showcase](#always-on-showcase-channel-optional) is not
	counted while its unit is running: it restarts with MediaMTX.

	Deploy this relay script before enabling the per-user **BRB highlights**
	flag. Roll back by disabling that flag: new holds use the still card, uploaded
	clips remain stored, and an in-flight highlights hold finishes normally.

	The matching per-relay cap is configured in the admin console. The
	bootstrap-only `DIRECT_MAX_FORWARDERS` value initializes the default relay.
	Twitch + Kick on one source counts as two.
	Set this cap from a real simultaneous-encode test. Direct admission reserves
	one slot per destination before the publisher is accepted; a full relay
	rejects the new publish instead of starting without a platform output.

   The bonded SRT gateway accepts these optional limits from the same file:

   ```text
   VISP_BOND_MAX_GROUPS=64
   VISP_BOND_MAX_LINKS=2
   VISP_BOND_IDLE_TIMEOUT_MS=15000
   ```

   **Direct puts platform stream keys in FFmpeg's argv.** FFmpeg has no
   environment or stdin form for an output URL, and `/proc/<pid>/cmdline` is
   world-readable by default. MediaMTX runs as root here, so `hidepid` keeps
   any *non-root* local process from reading the forwarders' command lines.
   Apply it live — running streams are unaffected — and persist it:

   ```bash
   sudo mount -o remount,hidepid=invisible /proc
   findmnt -no OPTIONS /proc   # expect hidepid=invisible

   printf 'proc /proc proc rw,nosuid,nodev,noexec,relatime,hidepid=invisible 0 0\n' \
     | sudo tee -a /etc/fstab
   sudo systemctl daemon-reload
   ```

   `visp-relay-release` warns on every run while `/proc` lacks `hidepid`.

   Do not add `gid=` unless that group already exists; the remount fails if it
   does not. This is defence in depth: with root as the only account on the
   box it changes little today, but it bounds the blast radius the moment any
   unprivileged service runs here.
4. Build libsrt 1.5.4 with bonding and mbedTLS, then build the gateway:

   ```bash
   cmake -S libsrt-1.5.4 -B libsrt-1.5.4/build \
     -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX=/usr/local \
     -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
     -DENABLE_APPS=OFF -DENABLE_BONDING=ON -DENABLE_ENCRYPTION=ON \
     -DUSE_ENCLIB=mbedtls
   cmake --build libsrt-1.5.4/build --target install
   sudo ldconfig

   cmake -S deploy/relay/visp-bond -B /tmp/visp-bond-build \
     -DCMAKE_BUILD_TYPE=Release
   cmake --build /tmp/visp-bond-build
   sudo install -m 0755 /tmp/visp-bond-build/visp-bond \
     /usr/local/bin/visp-bond
   ```

   Before enabling phone bonding, prove the group protocol with upstream's
   bench tool:

   ```bash
   srt-live-transmit \
     'srt://:8891?groupconnect=1&mode=listener' \
     'srt://127.0.0.1:8890?streamid=publish:SLUG:HANDLE:SECRET'
   ```

   Install and enable `systemd/mediamtx.service` and
   `systemd/visp-bond.service`. The gateway forwards the original stream ID,
   so MediaMTX HTTP authentication is unchanged. MediaMTX sees bonded
   publishers as `127.0.0.1`; use the gateway's client-address log for the
   real source.

   Use Caddy's packaged systemd unit with
   `relay/Caddyfile`; install `systemd/caddy-relay.conf` as the packaged unit's
   `caddy.service.d/visp.conf` drop-in and set `RELAY_DOMAIN` and `APP_DOMAIN` in
   `/etc/visp/caddy.env`.
5. Build the SRTLA receiver, which accepts BELABOX, Moblin, and other SRTLA
   senders on UDP 5000 and forwards the reassembled SRT session to MediaMTX:

   ```bash
   git clone https://github.com/BELABOX/srtla.git /tmp/srtla
   git -C /tmp/srtla checkout 37862da3d0c13b46956efd3f88877053293d97d6
   make -C /tmp/srtla srtla_rec
   sudo install -m 0755 /tmp/srtla/srtla_rec /usr/local/bin/srtla_rec
   ```

   Install and enable `systemd/srtla-rec.service`. It needs no libsrt: the
   receiver only shuffles UDP datagrams, and the SRT handshake — stream ID
   included — passes through to MediaMTX untouched, so HTTP authentication is
   unchanged here too. Like `visp-bond`, it publishes as `127.0.0.1`; read the
   real client address from its group log. `srtla_rec` is AGPL-3.0 and stays a
   separate binary; keep it out of any VISP build.
6. Permit public UDP 5000, UDP 8890, UDP 8891, TCP 1935, TCP 443, and both UDP
   and TCP
   8189. Permit
   TCP 9997 and SSH only on the Tailscale interface. Mirror the same rules in
   the UpCloud firewall. Port 8189 carries WebRTC media; TCP is the fallback
   when UDP is blocked.
7. In Tailscale ACLs, allow only the app box to reach relay TCP 9997.

The Control API deliberately excludes only the `api` action from HTTP auth. It
is still protected by its Tailscale bind, ACL, and host firewall. Metrics and
pprof stay disabled.

## 3. App box

1. Install PostgreSQL (or use a managed PostgreSQL database), Bun, Node.js 20+, Tailscale, Caddy, FFmpeg, and DejaVu fonts; clone `PohinaGroup/visp` as
   `root` into `/opt/visp`. The API runs under Node (`dist/index.mjs`); the portal
   and release tooling use Bun. Both services run as `root`.
2. Fill `/etc/visp/app.env` from `apps/server/.env.example`, including the
   Twitch, Kick, and Google application credentials and snapshot bucket settings. Use
   the relay's Tailscale address for `MEDIAMTX_API_URL`, generate
   `PUBLISH_URL_ENCRYPTION_KEY` with `openssl rand -base64 32`, back it up with
   the other application secrets, set `ADMIN_ORIGIN=https://admin.visp-stream.com`,
   `MULTICHAT_ORIGIN=https://multichat.visp-stream.com`, and `ADMIN_USER_IDS` to
   the comma-separated Better Auth user IDs that need
   break-glass access, set the per-user `MAX_PATHS_PER_USER` cap, and run
	   `bun run db:migrate`.
	   Keep `CLOUD_STUDIO_ENABLED=false` for the initial deploy. Enable it only
	   after compositor acceptance; `CLOUD_STUDIO_DEFAULT_ENABLED` separately
	   opts newly created Direct users into Cloud Studio. Existing users remain
	   in OBS mode.
3. Fill `/etc/visp/web.env` from `apps/web/.env.example`; `visp-web` reads it
   at runtime. Put the native web app's public build values in the
   root-owned, mode `0600` file `/etc/visp/native-web.env`:

   ```text
   EXPO_PUBLIC_SERVER_URL=https://app.example.com
   EXPO_PUBLIC_RELAY_WEBRTC_URL=https://relay.example.com
   ```

   Put the OBS Remote web app's public build value in
   `/etc/visp/obs-remote-web.env`:

   ```text
   EXPO_PUBLIC_SERVER_URL=https://app.example.com
   ```

   Put Typography's public API origin in `/etc/visp/typography-web.env`:

   ```text
   VITE_API_URL=https://visp-stream.com
   ```

   Releases do not build on this box. The sites arrive as a tarball compiled
   in CI from the GitHub production variables `APP_URL`, `RELAY_WEBRTC_URL`,
   and `RYBBIT_SITE_ID`; the release helper checks the compiled origins
   against these files and refuses a bundle that disagrees (see
   [`UPDATE.md`](UPDATE.md)).
4. Install and enable `visp-server.service` and `visp-web.service`. Use Caddy's
   packaged unit with `app/Caddyfile`; install `systemd/caddy-app.conf` as its
   `caddy.service.d/visp.conf` drop-in and set `APP_DOMAIN`,
   `ADMIN_DOMAIN=admin.visp-stream.com`,
   `MULTICHAT_DOMAIN=multichat.visp-stream.com`,
   `NATIVE_WEB_DOMAIN=stream.visp-stream.com`,
   `OBS_REMOTE_WEB_DOMAIN=remote.visp-stream.com`,
   `TYPOGRAPHY_DOMAIN=typography.visp-stream.com`,
   `DOCS_DOMAIN=docs.visp-stream.com`, and `RELAY_PUBLIC_IPS` in
   `/etc/visp/caddy.env`. `RELAY_PUBLIC_IPS` is the space-separated list of
   every relay's public IP. Caddy serves `apps/admin/dist`, `apps/multichat/dist`,
   `apps/native/dist`,
   `apps/obs-remote/dist`, `apps/typography/dist`, and `apps/fumadocs/.output/public` directly; these
   static sites need no runtime service. Add
   `NATIVE_WEB_ORIGIN=https://stream.visp-stream.com`,
   `OBS_REMOTE_WEB_ORIGIN=https://remote.visp-stream.com`,
   `TYPOGRAPHY_ORIGIN=https://typography.visp-stream.com`, and
   `MULTICHAT_ORIGIN=https://multichat.visp-stream.com` to
   `/etc/visp/app.env`.
5. Register `https://APP_DOMAIN/api/auth/callback/twitch` in the Twitch developer
   console. In the Kick developer dashboard, register
   `https://APP_DOMAIN/api/auth/oauth2/callback/kick` as the OAuth redirect URL
   and `https://APP_DOMAIN/api/webhooks/kick` as the webhook URL. The Kick app
   needs the `user:read` scope; chat delivery uses the server's app token and
   `chat.message.sent` webhook subscriptions. Expose only public TCP 443; allow
   SSH only over Tailscale. Mirror the rules in UpCloud. Add DNS for
   `admin.visp-stream.com`, `multichat.visp-stream.com`, `stream.visp-stream.com`,
   `remote.visp-stream.com`, `typography.visp-stream.com`, and `docs.visp-stream.com` before Caddy obtains
   their certificates.
6. Install the stable release bootstrap as a root-owned executable:

   ```bash
   sudo install -m 0755 deploy/visp-release-bootstrap /usr/local/sbin/visp-release
   ```

### Typography prerequisites

1. On the app box, install FFmpeg and DejaVu fonts, then confirm FFmpeg has
   `drawtext` available:

   ```bash
   sudo apt-get update
   sudo apt-get install -y ffmpeg fonts-dejavu-core
   ffmpeg -hide_banner -filters | grep drawtext
   ```

2. Add these values to the root-owned `/etc/visp/app.env`:

   ```text
   TYPOGRAPHY_ORIGIN=https://typography.visp-stream.com
   ELEVENLABS_API_KEY=...
   AI_GATEWAY_API_KEY=...
   POLAR_ACCESS_TOKEN=...
   POLAR_WEBHOOK_SECRET=...
   POLAR_PRODUCT_ID=...
   POLAR_SERVER=production
   ```

   Staging uses Polar's sandbox (`POLAR_SERVER=sandbox`) with its own token,
   product and webhook secret. Point the Polar webhook at
   `<app origin>/api/webhooks/polar`, raw format, event
   `customer.state_changed`.

3. The browser uploads directly to the signed object-storage URL: Typography
   source files, plus the dashboard's BRB images and Studio assets. Set
   `S3_UPLOAD_ENDPOINT` to a public HTTPS S3 endpoint, then allow this bucket
   CORS policy. Staging shares the production bucket, so its origins are
   listed too (replace them only if the deployed domains differ):

   ```json
   [{
     "AllowedOrigins": [
       "https://visp-stream.com",
       "https://typography.visp-stream.com",
       "https://staging.visp-stream.com",
       "https://typography.staging.visp-stream.com"
     ],
     "AllowedMethods": ["PUT", "GET", "HEAD"],
     "AllowedHeaders": ["Content-Type", "content-type"],
     "ExposeHeaders": ["ETag"],
     "MaxAgeSeconds": 3600
   }]
   ```

   Keep `S3_ENDPOINT` reachable from the app host. It may be an internal
   endpoint; only `S3_UPLOAD_ENDPOINT` must be reachable from the browser.

4. The release helper installs and enables `visp-typography-worker`. Check it
   after the first release with:

   ```bash
   sudo systemctl status visp-typography-worker
   sudo journalctl -u visp-typography-worker -f
   ```

   Configure root key authentication over Tailscale and the GitHub production
   environment described in [`UPDATE.md`](UPDATE.md).

### Google OAuth and YouTube Direct

Create one **Web application** OAuth client in the production Google Cloud
project:

1. Enable **YouTube Data API v3** under **APIs & Services → Library**.
2. Configure **Google Auth Platform → Branding**, choose the production
   **Audience**, and add `openid`, `email`, `profile`, and
   `https://www.googleapis.com/auth/youtube.force-ssl` under **Data Access**.
   An external public app must complete Google's verification for the YouTube
   scope. Keep named accounts under **Test users** until verification is done.
3. Under **Clients**, create a **Web application** client. For a deployment
   whose `APP_DOMAIN` is `visp-stream.com`, enter:

   ```text
   Authorized JavaScript origin:
   https://visp-stream.com

   Authorized redirect URI:
   https://visp-stream.com/api/auth/callback/google
   ```

   For another deployment replace `visp-stream.com` with the exact
   `APP_DOMAIN`. Origins never include a path or trailing callback. Better Auth
   handles OAuth server-side; the origin does not receive Google tokens.
4. Store the generated credentials only in `/etc/visp/app.env`:

   ```text
   GOOGLE_CLIENT_ID=...apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=...
   ```

   The web, native, OBS Remote, and admin clients all return through this one
   server callback. Do not create mobile OAuth clients and do not put the
   secret in Vite or Expo environment files.
5. Deploy, load `/etc/visp/app.env` into the shell, and run the token migration
   from `/opt/visp` before restarting `visp-server`:

   ```bash
   set -a
   . /etc/visp/app.env
   set +a
   bun apps/server/scripts/encrypt-oauth-tokens.ts --dry-run
   bun apps/server/scripts/encrypt-oauth-tokens.ts
   systemctl restart visp-server
   ```

   Better Auth encrypts all newly written access and refresh tokens; this one-time command
   encrypts older provider rows. Keep `BETTER_AUTH_SECRET` backed up because it
   is the encryption key.

VISP requests offline access and explicit consent. YouTube Direct creates a
public broadcast for each publishing session, binds it to a reusable managed
stream, and enables automatic start and stop. One enabled destination consumes
one relay forwarder slot; Twitch, Kick, and YouTube together require three free
slots in that relay's configured `maxForwarders`.

Do not put the MediaMTX auth or hook routes behind a CDN or WAF. Caddy accepts
them only from the relays' direct public IPs, and the hook endpoints additionally
require the shared secret. The public Kick webhook is a separate route protected
by Kick's RSA signature, timestamp window, and replay detection. Caddy proxies
the native chat WebSocket directly to the API; no special WebSocket directive is
needed.

## Always-on showcase channel (optional)

The VISP bot's own Twitch channel can stay live around the clock showing a
rendered status page, the way 24/7 bot channels do. Nothing new runs on the
app host: the bot account is an ordinary broadcaster, Cloud Studio renders the
page, and Direct forwards it. Requires `CLOUD_STUDIO_ENABLED=true` and a relay
with the compositor installed.

1. Sign in to the portal as the bot account (`VISP_CHAT_BOT_USER_ID`). Create a
   publishing device, enable Direct to Twitch and grant the stream-key scope,
   and set the title and category. In Studio, add one scene with a 1920x1080
   browser layer pointing at `https://<portal>/live`.
2. Reveal the device's SRT publish URL and put it on the relay in a root-only
   file:

   ```text
   # /etc/visp/always-on.env (mode 0600)
   ALWAYS_ON_PUBLISH_URL=srt://relay.example.com:8890?streamid=publish:...
   ```

3. Install the heartbeat unit. It publishes a silent black program forever;
   the compositor replaces the picture.

   ```bash
   sudo install -D -m 0644 deploy/systemd/visp-always-on.service \
     /etc/systemd/system/visp-always-on.service
   sudo systemctl daemon-reload
   sudo systemctl enable --now visp-always-on.service
   ```

4. Pin a "how to add VISP" message in the channel's chat by hand.

Cost: one compositor (Chromium plus two FFmpeg processes) and one Direct
encoder slot on that relay, permanently. Stop the unit to free them.

## Adding relay N

To add a relay in a new region (US East, Singapore, Tokyo, …), follow
[REGIONS.md](REGIONS.md), including how new devices pick a relay, sizing,
release targets, disabled registration, and moving existing devices.

Provision every additional relay from the same `relay/mediamtx.yml`, Caddyfile,
systemd units, firewall rules, and Tailscale ACLs described above. Give it a
distinct `RELAY_DOMAIN`, public IP, and `MTX_APIADDRESS`/`MTX_WEBRTCADDITIONALHOSTS`
values in `/etc/visp/relay.env`; keep the same `HOOK_SECRET` as the app and other
relays. Add its public IP to the space-separated `RELAY_PUBLIC_IPS` value on the
app host and reload Caddy.

Then register the relay in VISP Admin with its public host, Tailscale-only
Control API URL, `/ping` URL, region, path capacity, Direct forwarder capacity,
and public IP. Draining stops new assignments without moving existing paths;
disabling also removes the relay from reconciliation.

Relays are mutually trusted through the shared hook secret. Add per-relay hook
secrets only if that trust boundary changes.

### Relay health in Admin

The relay list shows two independent signals per relay. Either can fail alone,
so they are never merged into one light:

- **Control API** — the app calls MediaMTX `/v3/paths/list` over Tailscale when
  an admin loads the page. It reports reachability, response time, and the
  number of ready paths. Needs nothing installed on the relay.
- **Host metrics** — CPU load against core count, RAM, disk, and uptime, pushed
  every 30 seconds by `visp-relay-health.timer`. The script reads `/proc` and
  `df`, then posts to `/api/hooks/relay-health` with the shared hook secret, so
  no exporter runs and no extra port opens. `visp-relay-release production
  mediamtx` installs and enables it.

A sample older than two minutes turns red: the relay stopped reporting even if
its control API still answers. The app server reports its own CPU and RAM from
its own process, on the Overview card above the relay list.

## 4. Configure snapshot storage

Use a private UpCloud Managed Object Storage bucket with its public HTTPS S3
endpoint. The app credential needs GET, HEAD, PUT, and DELETE access only to the
`snapshots/`, `brb/`, `obs-backups/`, `typography/`, and (with Cloud Studio)
`studio-staging/` and `studio-verified/` object prefixes, plus bucket listing restricted to
`brb/*/highlights/uploads/` and `obs-backups/` so account deletion can remove abandoned
uploads and OBS backups, and pruning can remove old OBS backups.
Keep bucket versioning disabled so overwrites do not retain history.

> **Before deploying OBS backups:** grant the app credential LIST on
> `obs-backups/` first. Account deletion lists `obs-backups/<userId>/` and
> fails without it; backup pruning and expiry of abandoned uploads also list.

Do not add an expiration rule for `obs-backups/`: completed backups must stay.
The app keeps the newest 10 per account, and deletes unfinished backups once
they are 24 hours old (on that account's next backup list or create) and on
account deletion. As a safety net for interrupted uploads, add:

```json
{
  "Rules": [
    {
      "ID": "AbortVispObsBackupMultipart",
      "Status": "Enabled",
      "Prefix": "obs-backups/",
      "AbortIncompleteMultipartUpload": { "DaysAfterInitiation": 1 }
    }
  ]
}
```

Configure this lifecycle rule through the UpCloud control panel or a compatible
S3 client so stopped paths disappear from storage after one day:

```json
{
  "Rules": [
    {
      "ID": "ExpireVispSnapshots",
      "Status": "Enabled",
      "Prefix": "snapshots/",
      "Expiration": { "Days": 1 }
    }
  ]
}
```

Add a one-day expiration rule for each account-scoped temporary prefix (replace
`USER_ID` with the account id):

```json
{
  "Rules": [
    {
      "ID": "ExpireVispHighlightUploads",
      "Status": "Enabled",
      "Prefix": "brb/USER_ID/highlights/uploads/",
      "Expiration": { "Days": 1 }
    }
  ]
}
```

This is a safety net for presigned uploads abandoned before confirmation;
confirmed clips are copied outside the uploads directory and are unaffected.
The app deletes temporary uploads on every confirm outcome and when the account
is deleted.

If versioning was previously enabled, suspend it and add
`"NoncurrentVersionExpiration": { "NoncurrentDays": 1 }` to the rule. Verify
the rule and keep the bucket private before enabling the relay hook. The relay
receives only 60-second presigned PUT URLs; S3 access keys remain on the app box.

## 5. Install and pair the OBS plugin (optional)

Skip this section if nobody controls OBS through VISP; Direct output does not
need OBS.

Deploy the updated `app/Caddyfile` and apply the database migrations before
pairing OBS. `/api/obs/*` and `/api/auth/*` must be publicly reachable over
HTTPS, and the proxy must preserve WebSocket upgrades for `/api/obs/live`. The
plugin uses HTTPS for browser pairing, device setup, and a one-use socket ticket,
then authenticated outbound WSS for live control.

Build the plugin on the operating system that runs OBS. For a local macOS test:

```bash
cd apps/obs-plugin
cmake --preset macos
cmake --build --preset macos
ctest --test-dir build_macos -C RelWithDebInfo
mkdir -p "$HOME/Library/Application Support/obs-studio/plugins"
cp -R build_macos/RelWithDebInfo/visp-obs.plugin \
  "$HOME/Library/Application Support/obs-studio/plugins/"
```

Windows uses the `windows-x64` preset. After building, stage its OBS directory
with `cmake --install build_x64 --config RelWithDebInfo --prefix dist`, then copy
`dist/visp-obs` to
`C:\ProgramData\obs-studio\plugins\visp-obs`. On Linux, build with the
`ubuntu-x86_64` preset and copy `build_x86_64/visp-obs.so` to
`~/.config/obs-studio/plugins/visp-obs/bin/64bit/`; copy `data/` beside `bin/`.
These are the layouts from the [OBS plugin guide](https://obsproject.com/kb/plugins-guide).

Then pair one OBS installation:

1. In OBS, open **Tools → VISP Remote Control** and click **Sign in with
   browser**.
2. Sign in to VISP, approve the displayed code, then return to OBS. The plugin
   can now list devices, add Media Sources, and create an OBS publishing
   device.

For legacy recovery, generate a token in the VISP dashboard. Start OBS once so
its log reports the exact generated `config.ini` path, close OBS, and put the
downloaded values in that file:

```ini
[visp]
control_url=https://APP_DOMAIN/api/obs/control
token=the-token-shown-by-visp
```

Restart OBS after a manual import. The dashboard should show **Connected**
within a few seconds; test both start and stop from web or native.
The configured `control_url` remains an HTTPS API base; current plugins derive
`/api/obs/live-ticket` and `/api/obs/live` from it. `POST /api/obs/control`
remains only for older polling clients.

OBS must already have a working streaming service and stream key. The plugin
only invokes OBS's existing start and stop actions. Treat `config.ini` as a
machine credential and rotate the token if it is exposed. Local macOS builds
are ad-hoc signed; sign and notarize release builds before distributing them to
other users.

## 6. Maintenance and acceptance

Normal releases are published as stable `vX.Y.Z` GitHub Releases. The unified
workflow deploys the exact tag to this app box and relays, and attaches OBS
packages when the plugin changed. Mobile builds run from `.github/workflows/mobile.yml`. See [`UPDATE.md`](UPDATE.md) for configuration and the
release checklist.

Restart the API or portal at any time. Restart MediaMTX only in a maintenance
window because it ends active streams. The accepted app-outage behavior is:
existing streams continue, while new publish/read connections fail authentication.
Restart `visp-bond` only in a maintenance window because it ends bonded
publishers; ordinary UDP 8890 publishers are unaffected.

Deploy the API auth/CORS change first, then the static sites and Caddy rules.
Verify `admin.visp-stream.com` reuses the main login, permits an admin, and
denies an ordinary user. Apply the MediaMTX WebRTC configuration in a
maintenance window. Test current Chrome or Edge and Safari over HTTPS: OAuth
must return to `https://stream.visp-stream.com/`; camera and microphone
selection must work; Go Live must mark the path live and update its snapshot;
and OBS must continue to read that path over SRT with H.264/Opus. Stop must
release the publisher and media devices. Finally block UDP 8189 at the client
and prove TCP ICE fallback.

Before production, also run the acceptance sequence in
`apps/fumadocs/content/docs/self-hosting.mdx`: SRT publish/read, RTMP
publish/read, state reconciliation, app-outage behavior, independent secret
rotations, and an OBS scene import.

For snapshot acceptance, start two publishing paths and confirm that each keeps
one `snapshots/{pathId}.jpg` object whose modification time advances every
minute. Confirm the OBS remote-control card refreshes both images, stopping a
path hides its tile, and the lifecycle rule is scoped only to `snapshots/`.
