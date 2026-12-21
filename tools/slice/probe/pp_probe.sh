#!/bin/sh
# Stand-in for a real post-processing script. It does the least a post-processor can do, so a
# run of it is easy to see: one comment appended to the G-code, one log line about the call.
#
# The slicer calls a post-processing script with the G-code path as the last argument and
# expects the file to be changed in place.
gcode="$1"
echo "; hush-pp-probe: post-processing script ran" >> "$gcode"
{
  echo "argv: $*"
  echo "SLIC3R_PP_HOST=${SLIC3R_PP_HOST}"
  echo "SLIC3R_PP_OUTPUT_NAME=${SLIC3R_PP_OUTPUT_NAME}"
  echo "SLIC3R_ variables: $(env | grep -c '^SLIC3R_')"
} >> "${HUSH_PP_PROBE_LOG:-/tmp/hush-pp-probe.log}"
