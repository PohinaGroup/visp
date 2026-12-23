#!/bin/sh
set -eu

bun apps/server/src/proxy-check.ts

compose_file="compose.test.yml"
compose_project="visp-test"
database_url="postgresql://visp:visp@127.0.0.1:55432/visp_test"

cleanup() {
	docker compose --project-name "$compose_project" -f "$compose_file" down --volumes
}
trap cleanup EXIT INT TERM

# The relay forwarder is bash, so its check is bash. No database needed.
./deploy/relay/visp-snapshot.test.sh
# Release helper reloads Caddy only after upstreams are ready.
./deploy/visp-release.test.sh
# Relay releases refuse to drop live broadcasters.
./deploy/visp-relay-release.test.sh
# The SRTLA receiver is an upstream binary; the check is the whole path through it.
./deploy/relay/srtla-rec.test.sh
# The bonded-SRT gateway must let systemd stop it without a forced kill.
./deploy/relay/visp-bond.test.sh

# Every *.integration.test.ts skips itself without TEST_DATABASE_URL, so the
# plain `bun test` in CI never runs them; this is the only place they execute.

docker compose --project-name "$compose_project" -f "$compose_file" up --detach --wait

(
	cd packages/db
	DATABASE_URL="$database_url" bun run db:migrate
)

DATABASE_URL="$database_url" \
	TEST_DATABASE_URL="$database_url" \
	CLOUD_STUDIO_ENABLED="true" \
	CLOUD_STUDIO_DEFAULT_ENABLED="false" \
	BETTER_AUTH_SECRET="integration-secret-that-is-at-least-32-characters" \
	BETTER_AUTH_URL="http://127.0.0.1:3000" \
	CORS_ORIGIN="http://127.0.0.1:3001" \
HOOK_SECRET="integration-hook-secret-at-least-32-characters" \
STUDIO_MEDIA_USER="studio-compositor" \
STUDIO_MEDIA_PASSWORD="integration-studio-media-password-32-chars" \
KICK_CLIENT_ID="integration-kick-client" \
KICK_CLIENT_SECRET="integration-kick-secret" \
MEDIAMTX_API_URL="http://127.0.0.1:9997" \
	NATIVE_WEB_ORIGIN="http://127.0.0.1:8081" \
	OBS_REMOTE_WEB_ORIGIN="http://localhost:8083" \
	RELAY_HOST="relay.test" \
	RELAY_PING_URL="https://relay.test/ping" \
	TWITCH_CLIENT_ID="integration-client" \
	TWITCH_CLIENT_SECRET="integration-secret" \
	NODE_ENV="test" \
	bun test $(git ls-files '*.integration.test.ts')
