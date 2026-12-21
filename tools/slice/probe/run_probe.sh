#!/bin/sh
# Does the command-line slicer run post-processing scripts? Run from the repository root:
#   sh tools/slice/probe/run_probe.sh
# Prints what it found; exits 0 either way, 1 only if slicing itself failed.
set -e
repo=$(pwd -W 2>/dev/null || pwd)
out=$(mktemp -d)
out_host=$(cd "$out" && (pwd -W 2>/dev/null || pwd))
MSYS_NO_PATHCONV=1 docker run --rm -v "$repo:/work:ro" -v "$out_host:/out" \
  -e HUSH_PP_PROBE_LOG=/out/pp-probe-calls.log --entrypoint sh u1-hush-slice -c '
    chmod +x /work/tools/slice/probe/pp_probe.sh 2>/dev/null
    python3 /work/tools/slice/slice.py --jobs /work/tools/slice/probe/jobs.json --out /out
    echo "--- sanity: the probe script itself works when called the way the slicer would call it"
    cp /out/pp-probe.gcode /tmp/direct.gcode
    HUSH_PP_PROBE_LOG=/tmp/direct.log sh /work/tools/slice/probe/pp_probe.sh /tmp/direct.gcode
    tail -n 1 /tmp/direct.gcode
    echo "--- post_process as recorded in the sliced G-code"
    grep "^; post_process = " /out/pp-probe.gcode
    echo "--- probe comment lines in the .gcode: $(grep -c "hush-pp-probe" /out/pp-probe.gcode)"
    echo "--- probe comment lines in the G-code inside the .gcode.3mf: $(python3 -c "
import zipfile
print(zipfile.ZipFile(\"/out/pp-probe.gcode.3mf\").read(\"Metadata/plate_1.gcode\").count(b\"hush-pp-probe: post\"))")"
    if [ -f /out/pp-probe-calls.log ]; then echo "--- the slicer called the script:"; cat /out/pp-probe-calls.log
    else echo "--- the slicer never called the script (no call log)"; fi
  '
rm -rf "$out"
