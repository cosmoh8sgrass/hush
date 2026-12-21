#!/usr/bin/env bash
# Start Snapmaker's Moonraker fork for the U1 in Docker and run test/rig against it.
#   bash test/moonraker-rig/run.sh          (or: pnpm test:rig)
# HUSH_CLI works as for the other suites, to test a built file instead of the source.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
package="$(cd "$here/../.." && pwd)"
image="${HUSH_RIG_IMAGE:-u1-hush-moonraker}"
port="${HUSH_RIG_PORT:-17125}"
name="hush-rig-$$"

docker build -q -t "$image" "$here" >/dev/null
docker run -d --rm --name "$name" -p "127.0.0.1:$port:7125" "$image" >/dev/null
trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT

for _ in $(seq 60); do
  if curl -fsS "http://127.0.0.1:$port/server/info" >/dev/null 2>&1; then break; fi
  sleep 1
done
curl -fsS "http://127.0.0.1:$port/server/info" >/dev/null

cd "$package"
HUSH_RIG_URL="http://127.0.0.1:$port" npx vitest run --config vitest.rig.config.ts
