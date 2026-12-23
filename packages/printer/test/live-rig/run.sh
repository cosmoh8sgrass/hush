#!/usr/bin/env bash
# Start eight live printers in Docker and run a command against them, in the folder it was called from.
#   bash test/live-rig/run.sh pnpm exec vitest run --config vitest.live.config.ts     (or: pnpm test:live)
# They answer on this computer only, on eight ports from HUSH_LIVE_PORT on. The fifth also has an
# address of its own, HUSH_LIVE_ALONE, with Moonraker's own port: "hush find" looks at no other.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
package="$(cd "$here/../.." && pwd)"
export HUSH_LIVE_PORT="${HUSH_LIVE_PORT:-17225}"
export HUSH_LIVE_ALONE="${HUSH_LIVE_ALONE:-127.0.0.77}"

docker image inspect u1-hush-moonraker >/dev/null 2>&1 \
  || docker build -q -t u1-hush-moonraker "$package/../cli/test/moonraker-rig" >/dev/null
docker build -q -t u1-hush-live "$here" >/dev/null

names=("hush-stock-$$" "hush-locked-$$" "hush-extended-$$" "hush-now-$$" "hush-prints-$$" "hush-limits-$$" "hush-trial-$$" "hush-nights-$$")
start() { # which one, extra docker options
  docker run -d --rm --name "${names[$1]}" -p "127.0.0.1:$((HUSH_LIVE_PORT + $1)):7125" "${@:2}" u1-hush-live >/dev/null
}
trap 'docker rm -f "${names[@]}" >/dev/null 2>&1 || true' EXIT
start 0 & start 1 -e HUSH_RIG_WRITABLE=0 & start 2 -e HUSH_RIG_EXTENDED=1 & start 3 & start 4 -p "$HUSH_LIVE_ALONE:7125:7125" & start 5 & start 6 & start 7 &
wait

is_ready() { curl -fsS "http://127.0.0.1:$1/server/info" 2>/dev/null | grep -q '"klippy_state": "ready"'; }
for i in 0 1 2 3 4 5 6 7; do
  port=$((HUSH_LIVE_PORT + i))
  for _ in $(seq 240); do is_ready "$port" && break; sleep 0.5; done
  is_ready "$port" || { echo "The printer on port $port did not start:" >&2; docker logs --tail 30 "${names[$i]}" >&2; exit 1; }
done

"$@"
