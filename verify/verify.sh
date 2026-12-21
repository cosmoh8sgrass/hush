#!/usr/bin/env bash
# Run sliced U1 G-code files through Snapmaker's firmware code (Klipper batch mode, in Docker).
#
#   verify/verify.sh [options] <file.gcode>...
#
# Results go to verify/out/<file name>/ : accept.json, timeline.json,
# detail.json and the raw logs. The image is built on first use.
#
# Options:
#   --prove-passive   run each file a second time without the tracer and require identical motion
#   --moves           record every planned move in trace.jsonl (large)
#   --plate N         plate of a multi-plate .3mf
#   --timeout S       seconds klippy may take per file
#   --out DIR         write results under DIR instead of verify/out
#   --rebuild         rebuild the image even if it exists
#
# Environment:
#   U1_KLIPPER_REF      firmware commit to build (default ec74215 = firmware 2.2.0)
#   HUSH_VERIFY_IMAGE   image name (default u1-hush-verify, or u1-hush-verify:<ref> for another commit)
#
# Exit code: 0 every file accepted, otherwise the highest code run.py returned
# (2 rejected by the firmware, 3 harness failure, 4 tracer not passive).
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ref="${U1_KLIPPER_REF:-ec74215}"
default_image="u1-hush-verify"
[ "$ref" = "ec74215" ] || default_image="u1-hush-verify:$ref"
image="${HUSH_VERIFY_IMAGE:-$default_image}"
out_base="$here/out"
rebuild=0
run_args=()
files=()

while [ $# -gt 0 ]; do
  case "$1" in
    --prove-passive|--moves) run_args+=("$1") ;;
    --plate|--timeout) run_args+=("$1" "$2"); shift ;;
    --out) out_base="$2"; shift ;;
    --rebuild) rebuild=1 ;;
    -h|--help) sed -n '2,22p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) echo "verify.sh: unknown option $1" >&2; exit 64 ;;
    *) files+=("$1") ;;
  esac
  shift
done
if [ ${#files[@]} -eq 0 ]; then
  echo "usage: verify/verify.sh [--prove-passive] [--moves] <file.gcode>..." >&2
  exit 64
fi

# Docker Desktop on Windows needs D:/... paths; Git Bash would otherwise rewrite /in and /out.
native_dir() {
  (cd "$1" && { pwd -W 2>/dev/null || pwd; })
}

if [ "$rebuild" = 1 ] || ! docker image inspect "$image" >/dev/null 2>&1; then
  echo "building $image (u1-klipper $ref)" >&2
  docker build --build-arg "U1_KLIPPER_REF=$ref" -t "$image" "$(native_dir "$here")" >&2
fi

mkdir -p "$out_base"
status=0
for file in "${files[@]}"; do
  if [ ! -f "$file" ]; then
    echo "verify.sh: no such file: $file" >&2
    status=3
    continue
  fi
  name="$(basename "$file")"
  out="$out_base/$name"
  mkdir -p "$out"
  code=0
  MSYS_NO_PATHCONV=1 docker run --rm \
    -v "$(native_dir "$(dirname "$file")"):/in:ro" \
    -v "$(native_dir "$out"):/out" \
    "$image" "/in/$name" --out /out ${run_args[@]+"${run_args[@]}"} || code=$?
  [ "$code" -le "$status" ] || status=$code
done
exit "$status"
