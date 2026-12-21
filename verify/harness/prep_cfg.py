"""Build the batch-mode config from Snapmaker's own lava/printer.cfg.

Adapted from dryrun/prep_cfg.py in u1-dryrun
(https://github.com/DesignMaster-Solutions/u1-dryrun, GPL-3.0). Kept: the approach of commenting
out only the sections that are bound to hardware or on-printer services, and the list of those
sections. Changed: the harness sections are parameters (so a run without the tracer is
possible), and the removed sections are returned so they can be listed in the result.

Kinematics, limits, input shaper, macros and the tool-change settings stay exactly as shipped.
"""
import os
import re

# Sections that cannot come up in batch mode: they open a device, a socket or an MQTT link, or
# only exist to calibrate against a sensor. Found by running klippy until it loaded; re-check on
# each firmware bump. phase_stepping* arrived with firmware 2.2.0 and only corrects motor phase.
HARDWARE_SECTIONS = re.compile(
    r"^(phase_stepping .*|phase_stepping_calibrate|mqtt|timelapse|fm175xx_reader"
    r"|filament_detect|resonance_tester|sc7a20 .*|lis2dw .*"
    r"|sensor_accelerometer_identify .*|gcode_macro SHAPER_CALIBRATE"
    r"|homing_precise_corexy|homing_xyz_override)$"
)

SECTION = re.compile(r"^\[([^\]]+)\]")


def strip_sections(text):
    """Comment out the hardware-bound sections. Returns the new text and the section names."""
    out, removed, skipping = [], [], False
    for line in text.splitlines():
        m = SECTION.match(line)
        if m:
            skipping = bool(HARDWARE_SECTIONS.match(m.group(1)))
            if skipping:
                removed.append(m.group(1))
        out.append("#BATCH " + line if skipping else line)
    return "\n".join(out) + "\n", removed


def build(src_dir, dst_dir, harness_sections=("hush_batch", "hush_tracer")):
    """Write the batch config into dst_dir. Returns the removed section names."""
    os.makedirs(dst_dir, exist_ok=True)
    removed = []
    for name in sorted(os.listdir(src_dir)):
        if not name.endswith(".cfg"):
            continue
        with open(os.path.join(src_dir, name), encoding="utf-8") as f:
            text, gone = strip_sections(f.read())
        removed += gone
        if name == "printer.cfg":
            # First in the file, so their ready handlers run before any Snapmaker handler
            # that waits on an MCU answer which never comes in batch mode.
            text = "".join("[%s]\n\n" % s for s in harness_sections) + text
        with open(os.path.join(dst_dir, name), "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
    return removed
