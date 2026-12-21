#!/bin/sh
# Rebuild the whole corpus: build the image if it is missing, slice every job, check the files
# and write the manifest. Run from the repository root:
#   sh tools/slice/run.sh
# Arguments are passed to slice.py (job names, --real-clock, ...); with any argument the
# manifest is left alone, because it describes the full set.
set -e
# Docker on Windows wants a drive path for the mount; pwd -W gives one under Git Bash.
repo=$(pwd -W 2>/dev/null || pwd)
[ -f "$repo/tools/slice/jobs.json" ] || { echo "run this from the repository root" >&2; exit 2; }
docker image inspect u1-hush-slice >/dev/null 2>&1 || docker build -t u1-hush-slice tools/slice
MSYS_NO_PATHCONV=1 docker run --rm -v "$repo:/work" u1-hush-slice "$@"
if [ $# -eq 0 ]; then
  MSYS_NO_PATHCONV=1 docker run --rm -v "$repo:/work" --entrypoint python3 u1-hush-slice \
    /work/tools/slice/check.py --write
fi
