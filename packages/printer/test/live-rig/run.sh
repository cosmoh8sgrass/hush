#!/usr/bin/env bash
# Start four live printers in Docker and run a command against them, in the folder it was called from.
#   bash test/live-rig/run.sh pnpm exec vitest run --config vitest.live.config.ts     (or: pnpm test:live)
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
package="$(cd "$here/../.." && pwd)"

docker image inspect u1-hush-moonraker >/dev/null 2>&1 \
  || docker build -q -t u1-hush-moonraker "$package/../cli/test/moonraker-rig" >/dev/null
docker build -q -t u1-hush-live "$here" >/dev/null

names=()
start() { # name, port, extra docker options
  names+=("$1-$$")
  docker run -d --rm --name "$1-$$" -p "127.0.0.1:$2:7125" "${@:3}" u1-hush-live >/dev/null
}
trap 'docker rm -f "${names[@]}" >/dev/null 2>&1 || true' EXIT
start hush-stock 17225 & start hush-locked 17226 -e HUSH_RIG_WRITABLE=0 & start hush-extended 17227 -e HUSH_RIG_EXTENDED=1 & start hush-now 17228 &
names=("hush-stock-$$" "hush-locked-$$" "hush-extended-$$" "hush-now-$$")
wait

is_ready() { curl -fsS "http://127.0.0.1:$1/server/info" 2>/dev/null | grep -q '"klippy_state": "ready"'; }
for i in 0 1 2 3; do
  port=$((17225 + i))
  for _ in $(seq 240); do is_ready "$port" && break; sleep 0.5; done
  is_ready "$port" || { echo "The printer on port $port did not start:" >&2; docker logs --tail 30 "${names[$i]}" >&2; exit 1; }
done

"$@"
