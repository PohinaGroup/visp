#!/usr/bin/env bash
# The relay release gate: a real broadcaster blocks a restart, VISP's own
# always-on showcase does not. Runs the gate's functions with a stubbed relay.
set -Eeuo pipefail

here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

gate=$(sed -n '/^# VISP.s own always-on channel/,/^if \$restarts; then$/p' "$here/visp-relay-release" | sed '$d')
[[ $gate == *'occupancy_gate()'* ]] || { echo "FAIL: gate not found" >&2; exit 1; }

# usage: check <pass|refuse> <name> <showcase: active|inactive> <live paths> [held locks]
check() {
	local want=$1 name=$2 stub_unit=$3 stub_live=$4 locks=${5:-} got=pass lock
	rm -rf "$work/run"
	mkdir "$work/run"
	for lock in $locks; do
		mkdir "$work/run/fwd-$lock.lock"
		echo "$$" >"$work/run/fwd-$lock.lock/pid"
	done
	(
		api_address=relay run_dir=$work/run suffix='' environment=production force=0
		showcase_env=$work/always-on.env
		refuse() { exit 75; }
		systemctl() {
			[[ ${*: -1} != visp-always-on || $stub_unit == active ]]
		}
		curl() {
			# shellcheck disable=SC2086
			printf '%s\n' $stub_live | jq -Rn '{pageCount: 1, items: [inputs | select(. != "") | {name: ., ready: true}]}'
		}
		eval "$gate"
		occupancy_gate
	) >"$work/out" 2>&1 || got=refuse
	[[ $got == "$want" ]] || {
		echo "FAIL: $name: expected $want, got $got" >&2
		cat "$work/out" >&2
		exit 1
	}
}

# systemd reads this file, not a shell: the "&" is part of the value.
echo 'ALWAYS_ON_PUBLISH_URL=srt://relay.test:8890?streamid=publish:show-2:user:secret&pkt_size=1316' \
	>"$work/always-on.env"
twitch=managed-twitch-landscape

check pass "an empty relay" active ""
check pass "only the showcase" active "show-2 studio/show-2" "show-2-$twitch"
check refuse "a broadcaster" active "alice-1"
check refuse "a broadcaster next to the showcase" active "show-2 alice-1" "show-2-$twitch"
check refuse "a held broadcast" active "show-2" "alice-1-$twitch"
check refuse "a device whose name extends the showcase's" active "show-2 show-2-1"
check refuse "a held broadcast whose name extends the showcase's" active "show-2" "show-2-1-$twitch"
check refuse "the showcase device used by hand" inactive "show-2"
echo 'ALWAYS_ON_PUBLISH_URL=srt://relay.test:8890' >"$work/always-on.env"
check refuse "an address without a path" active "show-2"
rm "$work/always-on.env"
check refuse "a relay without a showcase" active "alice-1"
check pass "an empty relay without a showcase" inactive ""

echo "ok: relay releases refuse to drop broadcasters and ignore only the showcase"
