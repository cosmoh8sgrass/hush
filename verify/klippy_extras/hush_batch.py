# Klipper extras module: stands in for the hardware that batch mode does not have.
#
# Adapted from dryrun/dryrun_tracer.py in u1-dryrun
# (https://github.com/DesignMaster-Solutions/u1-dryrun, GPL-3.0). Kept from the original: the
# mechanical dock model that answers the park sensors, homing that declares the endstop
# position, and the idea of turning hardware-bound commands into listed no-ops.
# Changed: split away from all observation (that lives in hush_tracer.py) so a run can be made
# with this module alone, skips are counted per command with the file line, and the firmware's
# own end-of-run print time is recorded.
#
# This file may be distributed under the terms of the GNU GPLv3 license.
#
# Nothing in here touches the look-ahead queue or reads the clock while G-code is being
# processed. Every run of the harness loads this module, with or without the tracer, so it
# cannot be the cause of a timing difference between the two.
import json
import os
import time

# Ticks per wall-clock second that klippy's serial threads assume in file-output mode
# (clocksync.connect_file).
FILE_OUTPUT_CLOCK_RATE = 1e12

# Commands that wait on a sensor, a camera or an on-printer service. In batch mode there is no
# MCU to answer, so they would hang or fail for reasons that say nothing about the G-code.
# Value: why it is not run. Re-check this list on each firmware bump.
SKIPPED_COMMANDS = {
    "DEFECT_DETECTION_START": "camera service",
    "DEFECT_DETECTION_STOP": "camera service",
    "DEFECT_DETECTION_DETECT": "camera service",
    "DEFECT_DETECTION_DETECT_BED": "camera service",
    "DEFECT_DETECT_NOODLE_FIRST": "camera service",
    "DEFECT_DETECT_PRINT_TASK_STOP": "camera service",
    "DETECT_BED_PLATE": "bed plate sensor",
    "TIMELAPSE_START": "camera service",
    "TIMELAPSE_STOP": "camera service",
    "TIMELAPSE_TAKE_FRAME": "camera service",
    "SM_PRINT_AUTO_FEED": "filament feeder and sensors",
    "SM_PRINT_FLOW_CALIBRATE": "nozzle pressure sensing",
    "SM_PRINT_END_AUTO_UNLOAD_FILAMENT": "filament feeder and sensors",
    "BED_MESH_CALIBRATE": "bed probe",
    "WAIT_CHAMBER_TEMP": "chamber thermistor",
    "SET_PURIFIER_MODE": "air purifier",
}


class HushBatch:
    def __init__(self, config):
        self.printer = config.get_printer()
        self.report_path = os.environ.get("HUSH_BATCH_REPORT", "/tmp/hush-batch.json")
        # Index of the toolhead on the carriage. A U1 boots with head 0 picked up.
        self.on_carriage = 0
        self.prev_xy = (0.0, 0.0)
        self.skipped = {}
        self.heating_waits = {"count": 0, "lines": []}
        self.heating_slots = None
        self.homing_calls = 0
        self.end_print_time = None
        self.exit_requested = False
        self.print_time_at_exit = None
        self.toolhead = None
        self.printer.register_event_handler("klippy:connect", self._connect)
        self.printer.register_event_handler("klippy:ready", self._ready)
        self.printer.register_event_handler("gcode:request_restart", self._note_end)
        self.printer.register_event_handler("klippy:disconnect", self._write_report)

    # --- dock sensors -------------------------------------------------------------------

    def _extruders(self):
        return self.printer.lookup_object("extruder_list", [])

    def _connect(self):
        self.toolhead = toolhead = self.printer.lookup_object("toolhead")
        firmware_move = toolhead.move

        def move(newpos, speed, *args, **kwargs):
            firmware_move(newpos, speed, *args, **kwargs)
            self._follow_dock(newpos)

        toolhead.move = move
        for index, extruder in enumerate(self._extruders()):
            if extruder.park_detector is not None:
                extruder.park_detector.get_park_detector_status = self._sensor(index)
        firmware_exit = self.printer.request_exit

        def request_exit(result):
            firmware_exit(result)
            self._let_serial_threads_finish()

        self.printer.request_exit = request_exit

    def _let_serial_threads_finish(self):
        # klippy's serial threads hold each message until their estimate of the board's clock
        # reaches it, and in file-output mode that estimate advances with wall time. A short
        # input is planned faster than that, and teardown would then drop the tail of the step
        # stream from the MCU output, by a different amount on every run. Called only after
        # klippy has planned its last move and asked to exit, so no motion can depend on it.
        if self.exit_requested:
            return
        self.exit_requested = True
        self.print_time_at_exit = self.toolhead.print_time
        boards = [mcu for _name, mcu in self.printer.lookup_objects(module="mcu")]
        fastest = max(mcu.get_constant_float("CLOCK_FREQ") for mcu in boards)
        time.sleep((self.print_time_at_exit + 5.0) * fastest / FILE_OUTPUT_CLOCK_RATE + 0.2)

    def _sensor(self, index):
        def status():
            held = self.on_carriage == index
            return {"state": "ACTIVATE" if held else "PARKED", "park_pin": not held,
                    "active_pin": held, "grab_valid_pin": held}
        return status

    def _follow_dock(self, newpos):
        # The dock is purely mechanical: at the dock Y, sliding X onto a head's park X leaves
        # the head there; sliding X off that spot with an empty carriage takes it along.
        x, y = newpos[0], newpos[1]
        px, py = self.prev_xy
        self.prev_xy = (x, y)
        for index, extruder in enumerate(self._extruders()):
            park = extruder.xy_park_position
            if park is None or abs(y - park[1]) > 0.01 or abs(py - park[1]) > 0.01:
                continue
            arrives = abs(x - park[0]) < 0.01 and abs(px - park[0]) > 0.01
            leaves = abs(px - park[0]) < 0.01 and abs(x - park[0]) > 0.01
            if self.on_carriage == index and arrives:
                self.on_carriage = None
            elif self.on_carriage is None and leaves:
                self.on_carriage = index

    # --- commands -----------------------------------------------------------------------

    def _ready(self):
        gcode = self.printer.lookup_object("gcode")
        for name in SKIPPED_COMMANDS:
            gcode.register_command(name, None)
            gcode.register_command(name, self._skip)
        # No endstops and no probe in batch mode.
        gcode.register_command("G28", None)
        gcode.register_command("G28", self._home)
        # klippy itself returns from a heating wait at once in batch mode (heaters.py checks
        # for debugoutput). Counted here so every result can say how many waits took no time.
        heaters = self.printer.lookup_object("heaters", None)
        if heaters is not None:
            firmware_wait = heaters._wait_for_temperature

            def wait(heater):
                self._count(self.heating_waits)
                return firmware_wait(heater)

            heaters._wait_for_temperature = wait
            # Snapmaker's heaters module lets two nozzles heat at once and makes a third wait
            # for a slot. A slot frees when a thermistor reports its nozzle near the target,
            # which never happens without boards: a file with three toolheads would wait for
            # ever. Heating takes no time in batch mode, so there is no order to preserve.
            self.heating_slots = getattr(heaters, "max_heating_extruders", None)
            if self.heating_slots is not None:
                heaters.max_heating_extruders = float("inf")

    def _current_line(self):
        tracer = self.printer.lookup_object("hush_tracer", None)
        return tracer.line if tracer is not None else None

    def _count(self, entry):
        entry["count"] += 1
        line = self._current_line()
        if line is not None and len(entry["lines"]) < 20 and line not in entry["lines"]:
            entry["lines"].append(line)

    def _skip(self, gcmd):
        self._count(self.skipped.setdefault(gcmd.get_command(), {"count": 0, "lines": []}))

    def _home(self, gcmd):
        self.homing_calls += 1
        toolhead = self.toolhead
        rails = toolhead.get_kinematics().rails
        axes = [i for i, name in enumerate("XYZ") if gcmd.get(name, None) is not None]
        axes = axes or [0, 1, 2]
        pos = toolhead.get_position()
        for axis in axes:
            pos[axis] = rails[axis].get_homing_info().position_endstop
        toolhead.set_position(pos, homing_axes=axes)

    # --- report -------------------------------------------------------------------------

    def _note_end(self, print_time):
        # The value klippy itself logs as "Exiting (print time ...)" when the input ends.
        self.end_print_time = print_time

    def _write_report(self):
        with open(self.report_path, "w") as f:
            json.dump({
                "end_print_time": self.end_print_time,
                "print_time_at_exit": self.print_time_at_exit,
                "homing_calls": self.homing_calls,
                "heating_waits": self.heating_waits,
                "firmware_heating_slots": self.heating_slots,
                "skipped": [dict(command=name, why=SKIPPED_COMMANDS[name], **entry)
                            for name, entry in sorted(self.skipped.items())],
            }, f, indent=2)
            f.write("\n")


def load_config(config):
    return HushBatch(config)
