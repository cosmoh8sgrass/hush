# Hush dock, live: lower the acceleration of the U1's tool changes while the printer runs.
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Status: checked against Snapmaker's firmware source in simulation only (firmware/test/
# dock_tests.py). It has NOT been run on a physical U1. Read "Softer tool changes" in
# firmware/README.md before installing it. It needs root access to the printer.
#
# Why Python: the firmware takes the acceleration of every tool change from each toolhead's
# switch_accel, which it reads once from the config (u1-klipper klippy/kinematics/extruder.py,
# line 554) and applies in its own code just before the dock moves (lines 1578 and 1675). No
# G-code command writes switch_accel. firmware/hush_dock.cfg changes it for good; this module
# changes it for a while, so quiet mode can soften tool changes at night only.
#
# Rules it keeps, the same as hush.cfg's:
#  - It only lowers: a toolhead gets the lower of its configured value and the ceiling, never more.
#  - It never raises an error, because during a print an error cancels the print. A bad value is
#    refused with a message and nothing changes.
#  - Nothing is saved. A Klipper restart brings back the configured values.
#
# A change applies from the next tool change. One already running keeps its value, because the
# firmware holds the G-code lock for the whole change.

import math

# The firmware homes X and Y at M204 S1000 (lava/printer.cfg, homing_xyz_override) and moves the
# carriage at nothing lower. A tool change below that has not been looked at by anyone.
FLOOR = 1000.


class HushDock:
    def __init__(self, config):
        self.printer = config.get_printer()
        self.configured = {}
        self.ceiling = None
        # The extruders are built after the other config sections, so they are read at connect.
        self.printer.register_event_handler("klippy:connect", self._connect)
        self.printer.lookup_object("gcode").register_command(
            "HUSH_DOCK", self.cmd_HUSH_DOCK, desc=self.cmd_HUSH_DOCK_help)

    def _extruders(self):
        return [e for e in self.printer.lookup_object("extruder_list", [])
                if hasattr(e, "switch_accel")]

    def _connect(self):
        self.configured = {e.name: e.switch_accel for e in self._extruders()}

    def _apply(self, ceiling):
        self.ceiling = ceiling
        for e in self._extruders():
            mine = self.configured.get(e.name, e.switch_accel)
            e.switch_accel = mine if ceiling is None else min(mine, ceiling)

    def _number(self, text):
        try:
            value = float(text)
        except (TypeError, ValueError):
            return None
        return value if math.isfinite(value) else None

    def _describe(self):
        now = sorted({e.switch_accel for e in self._extruders()})
        stock = sorted(set(self.configured.values()))
        show = lambda values: "/".join("%g" % v for v in values) or "unknown"
        return ("Hush dock: tool changes at %s mm/s2 (configured: %s)%s." % (
            show(now), show(stock),
            "" if self.ceiling is None else ", ceiling %g" % self.ceiling))

    cmd_HUSH_DOCK_help = ("Tool change acceleration. HUSH_DOCK ACCEL=<mm/s2> lowers it, "
                          "HUSH_DOCK RESET=1 puts the configured value back")

    def cmd_HUSH_DOCK(self, gcmd):
        params = gcmd.get_command_parameters()
        if "RESET" in params:
            if self._number(params["RESET"]) != 1:
                gcmd.respond_info("Hush dock: use RESET=1. Nothing was changed.")
                return
            self._apply(None)
        elif "ACCEL" in params:
            accel = self._number(params["ACCEL"])
            if accel is None or accel <= 0 or accel >= 1000000:
                gcmd.respond_info("Hush dock: ACCEL must be a number of mm/s2 above 0. "
                                  "Nothing was changed.")
                return
            if accel < FLOOR:
                gcmd.respond_info("Hush dock: %g is below the floor of %g mm/s2. Using %g."
                                  % (accel, FLOOR, FLOOR))
            self._apply(max(accel, FLOOR))
        gcmd.respond_info(self._describe())

    def get_status(self, eventtime):
        return {"ceiling": self.ceiling or 0.,
                "switch_accel": {e.name: e.switch_accel for e in self._extruders()},
                "configured": dict(self.configured)}


def load_config(config):
    return HushDock(config)
