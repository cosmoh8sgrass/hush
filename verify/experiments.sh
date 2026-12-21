#!/usr/bin/env bash
# Measure what the lines Hush writes do inside Snapmaker's firmware code.
#
#   verify/experiments.sh [--check | --update] [sliced.gcode]
#
# Runs variants of the fixtures in verify/fixtures/ through the harness and prints the tables
# kept in verify/EVIDENCE.md: dock speed under SET_VELOCITY_LIMIT VELOCITY=, Z-hop time under
# SET_MAX_Z_ACCEL and SET_MAX_Z_VELOCITY, and what happens to acceleration around a tool change.
# Every variant is run twice, with and without the tracer, and has to plan identical motion.
#
#   --check        fail if the tables in EVIDENCE.md differ from what was just measured
#   --update       rewrite the tables in EVIDENCE.md
#   sliced.gcode   also run the dock speed experiment on this file (table "dock-real")
#
# Results and every variant file go to verify/out/experiments/. The image is built on first use;
# U1_KLIPPER_REF and HUSH_VERIFY_IMAGE work as in verify.sh.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ref="${U1_KLIPPER_REF:-ec74215}"
default_image="u1-hush-verify"
[ "$ref" = "ec74215" ] || default_image="u1-hush-verify:$ref"
image="${HUSH_VERIFY_IMAGE:-$default_image}"
mode=()
access="ro"
real=""

while [ $# -gt 0 ]; do
  case "$1" in
    --check) mode=(--check) ;;
    --update) mode=(--update); access="rw" ;;
    -h|--help) sed -n '2,16p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) echo "experiments.sh: unknown option $1" >&2; exit 64 ;;
    *) real="$1" ;;
  esac
  shift
done

# Docker Desktop on Windows needs D:/... paths; Git Bash would otherwise rewrite /verify and /out.
native_dir() {
  (cd "$1" && { pwd -W 2>/dev/null || pwd; })
}

if ! docker image inspect "$image" >/dev/null 2>&1; then
  echo "building $image (u1-klipper $ref)" >&2
  docker build --build-arg "U1_KLIPPER_REF=$ref" -t "$image" "$(native_dir "$here")" >&2
fi

mounts=(-v "$(native_dir "$here"):/verify:$access")
args=()
if [ -n "$real" ]; then
  if [ ! -f "$real" ]; then
    echo "experiments.sh: no such file: $real" >&2
    exit 3
  fi
  mounts+=(-v "$(native_dir "$(dirname "$real")"):/real:ro")
  args+=(--real "/real/$(basename "$real")")
fi
mkdir -p "$here/out/experiments"
mounts+=(-v "$(native_dir "$here/out/experiments"):/out")

MSYS_NO_PATHCONV=1 docker run --rm --entrypoint python3 "${mounts[@]}" "$image" \
  /verify/experiments.py ${mode[@]+"${mode[@]}"} ${args[@]+"${args[@]}"}
