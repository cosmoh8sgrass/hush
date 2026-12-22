# Test harness for firmware/hush.cfg. A Klipper "extras" module, loaded only by firmware/test.
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Adapted from u1-dryrun (https://github.com/DesignMaster-Solutions/u1-dryrun), licence GPL-3.0,
# files dryrun/dryrun_tracer.py and dryrun/dryrun_ui.py.
#
# Kept from the original: the dock sensor simulation, the stand-in for G28, the list of commands
# that need hardware, telling the filament sensors a spool is loaded, and running a file as a
# real print through the firmware's own virtual_sdcard.
#
# Changed for Hush:
#  - moves are logged when the firmware has finished planning them (toolhead._process_moves), so
#    the log holds the acceleration and the start, cruise and end speed the motors would get,
#    not just what a G-code line asked for;
#  - every move carries the command that issued it and the limits in force when it was created;
#  - the full command table and the loaded settings are dumped before anything here touches
#    them, so a run with hush.cfg can be compared with a run without it;
#  - a small script plays the part of the person at the console: it starts prints, waits for
#    the file to reach a named gate line, types commands there, and takes snapshots. Console
#    commands go through gcode.run_script, the same call Moonraker makes for Fluidd's console.
#
# What this cannot show: anything a real sensor, motor or heater would do. No homing, probing,
# stall detection, filament cutting or fan noise happens here. It shows what the firmware's own
# planner decides, given the firmware's own macros and Python code.
import json
import logging
import os
import sys
import time

# Commands that wait on hardware or on-printer services absent in batch mode. They become no-ops
# and each one met is written to the trace, so a reader sees what was not exercised.
SKIPPED_COMMANDS = (
    "DEFECT_DETECTION_START", "DEFECT_DETECTION_STOP", "DEFECT_DETECTION_DETECT",
    "DEFECT_DETECTION_DETECT_BED", "DEFECT_DETECT_NOODLE_FIRST", "DETECT_BED_PLATE",
    "TIMELAPSE_START", "TIMELAPSE_STOP", "TIMELAPSE_TAKE_FRAME",
    "SM_PRINT_AUTO_FEED", "SM_PRINT_FLOW_CALIBRATE", "SM_PRINT_END_AUTO_UNLOAD_FILAMENT",
    "BED_MESH_CALIBRATE", "WAIT_CHAMBER_TEMP",
)

# Each call of these is written to the trace with its exact command line, so a test can check
# that the stock command received the line unchanged.
WATCHED_COMMANDS = (
    "SET_VELOCITY_LIMIT", "_HUSH_BASE_SET_VELOCITY_LIMIT", "M204", "M204.9",
    "SET_MAX_Z_ACCEL", "SET_MAX_Z_VELOCITY", "M106", "M106.9", "M107", "M107.9",
    "SET_PURIFIER_MODE", "SET_LED",
)

GATE_TIMEOUT = float(os.environ.get("HUSH_GATE_TIMEOUT", "600"))
PRINT_TIMEOUT = float(os.environ.get("HUSH_PRINT_TIMEOUT", "1800"))


def describe(func, gcode):
    """A stable name for a command handler, to compare two runs of klippy."""
    code = getattr(func, "__code__", None)
    if code is not None and code.co_name == "<lambda>" and func.__closure__:
        cells = dict(zip(code.co_freevars, [c.cell_contents for c in func.__closure__]))
        if "origfunc" in cells:  # gcode.register_command wraps extended commands
            return describe(cells["origfunc"], gcode)
        if "cmd" in cells:  # gcode.register_mux_command
            key, values = gcode.mux_commands.get(cells["cmd"], (None, {}))
            return {"mux": key, "values": {str(v): describe(f, gcode) for v, f in values.items()}}
    owner = getattr(func, "__self__", None)
    if owner is None:
        return getattr(func, "__qualname__", repr(func))
    label = "%s.%s.%s" % (type(owner).__module__, type(owner).__name__, func.__name__)
    for attr in ("alias", "name"):  # a gcode_macro, or a named object such as a fan
        value = getattr(owner, attr, None)
        if isinstance(value, str):
            return "%s[%s]" % (label, value)
    return label


class TestClock:
    """Stands in for the time module where hush.cfg reads the time of day (logging.time).

    Only localtime() without an argument is answered differently, and only after "@clock". The
    rest goes to the real module, because Python's logging uses it for its own time stamps."""

    def __init__(self):
        self.now = None

    def __getattr__(self, name):
        if name == "localtime":
            if self.now == "none":
                raise AttributeError(name)
            return self._localtime
        return getattr(time, name)

    def _localtime(self, *args):
        if args or self.now is None:
            return time.localtime(*args)
        year, day, hour, minute = self.now
        return time.struct_time((year, 1, 5, hour, minute, 0, day, 5, 0))


class HushHarness:
    def __init__(self, config):
        self.printer = config.get_printer()
        self.reactor = self.printer.get_reactor()
        self.out = open(os.environ["HUSH_TRACE"], "w", buffering=1 << 16)
        with open(os.environ["HUSH_SCRIPT"]) as f:
            self.script = [line.strip() for line in f if line.strip()]
        self.waited_gates = {line.split()[1] for line in self.script
                             if line.startswith(("@gate ", "@hold "))}
        self.stack = []        # names of the commands being executed, outermost first
        self.seq = 0           # moves created so far
        self.at_gate = None
        self.released = set()
        self.active = 0        # index of the tool on the carriage; T0 at boot like the printer
        self.prev_xy = (0.0, 0.0)
        self.skipped = set()
        self.cover_at = None   # the chamber temperature under a top cover, None without a cover
        self.clock = None
        self._set_clock(os.environ.get("HUSH_CLOCK", ""))
        self.printer.register_event_handler("klippy:connect", self._connect)
        self.printer.register_event_handler("klippy:ready", self._ready)
        self.printer.register_event_handler("klippy:disconnect", self._finish)

    def _write(self, record):
        self.out.write(json.dumps(record, default=str, sort_keys=True) + "\n")

    def _finish(self):
        self._write({"t": "end", "print_time": self.toolhead.get_last_move_time()})
        self.out.close()

    # ---- motion ---------------------------------------------------------------------------

    def _connect(self):
        self.toolhead = toolhead = self.printer.lookup_object("toolhead")
        self.kin = toolhead.get_kinematics()
        self.hush = self.printer.lookup_object("gcode_macro _HUSH", None)
        # The auto-feed startup check calls the RFID reader, which batch mode cannot load. Its timer
        # is armed as Klipper becomes ready and can fire at once on a busy computer, so it is
        # exchanged here, before that, for one that does nothing.
        if self.printer.lookup_object("filament_detect", None) is None:
            for _, feed in self.printer.lookup_objects("filament_feed"):
                feed._check_init_state_timer = self.reactor.register_timer(
                    lambda eventtime: self.reactor.NEVER)
        add_move = toolhead.lookahead.add_move
        process_moves = toolhead._process_moves

        def tagged_add_move(move):
            self.seq += 1
            move.hush_tag = (
                self.seq, self.stack[0] if self.stack else "", self.stack[-1] if self.stack else "",
                toolhead.max_velocity, toolhead.max_accel, toolhead.square_corner_velocity,
                self.kin.max_z_velocity, self.kin.max_z_accel,
                self.hush.variables.get("mode") if self.hush is not None else None)
            self._simulate_dock(move.end_pos)
            add_move(move)

        def logged_process_moves(moves):
            for move in moves:
                seq, top, inner, max_v, max_a, scv, max_zv, max_za, mode = move.hush_tag
                self._write({
                    "t": "move", "seq": seq, "line": move.line, "top": top, "inner": inner,
                    "kin": move.is_kinematic_move, "d": list(move.axes_d),
                    "y0": round(move.start_pos[1], 3),
                    "accel": move.accel, "start_v": move.start_v, "cruise_v": move.cruise_v,
                    "end_v": move.end_v,
                    "times": [move.accel_t, move.cruise_t, move.decel_t],
                    "lim": [max_v, max_a, scv, max_zv, max_za], "mode": mode})
            process_moves(moves)

        toolhead.lookahead.add_move = tagged_add_move
        toolhead._process_moves = logged_process_moves
        for i, ext in enumerate(self._extruders()):
            if ext.park_detector is not None:
                ext.park_detector.get_park_detector_status = self._dock_status(i)

    def _extruders(self):
        return self.printer.lookup_object("extruder_list", [])

    def _dock_status(self, index):
        def status():
            on_carriage = self.active == index
            return {"state": "ACTIVATE" if on_carriage else "PARKED",
                    "park_pin": not on_carriage, "active_pin": on_carriage,
                    "grab_valid_pin": on_carriage}
        return status

    def _simulate_dock(self, newpos):
        # There are no sensors in batch mode. The dock is purely mechanical: at the dock Y,
        # sliding X onto a tool's park X releases it; sliding X off that spot grabs it.
        x, y = newpos[0], newpos[1]
        px, py = self.prev_xy
        self.prev_xy = (x, y)
        for i, ext in enumerate(self._extruders()):
            park = ext.xy_park_position
            if park is None or abs(y - park[1]) > 0.01 or abs(py - park[1]) > 0.01:
                continue
            if self.active == i and abs(x - park[0]) < 0.01 and abs(px - park[0]) > 0.01:
                self.active = None
            elif self.active is None and abs(px - park[0]) < 0.01 and abs(x - park[0]) > 0.01:
                self.active = i

    # ---- commands -------------------------------------------------------------------------

    def _ready(self):
        self.gcode = gcode = self.printer.lookup_object("gcode")
        self.print_stats = self.printer.lookup_object("print_stats")
        # Before anything below changes the command table: what the firmware itself registered.
        import jinja2
        commit = ""
        try:
            with open(os.path.join(os.path.dirname(__file__), "..", "..", "COMMIT")) as f:
                commit = f.read().strip()
        except OSError:
            pass
        self._write({"t": "boot", "jinja2": jinja2.__version__, "python": sys.version.split()[0],
                     "firmware_commit": commit})
        settings = self.printer.lookup_object("configfile").get_status(None)["settings"]
        self._write({
            "t": "registry",
            "commands": {name: describe(func, gcode)
                         for name, func in gcode.ready_gcode_handlers.items()},
            "settings": {name: section for name, section in settings.items()
                         if name != "hush_harness"}})

        for cmd in SKIPPED_COMMANDS:
            gcode.register_command(cmd, None)
            gcode.register_command(cmd, self._skip)
        # A printer without a top cover: the firmware's own code only says so on the console.
        # @cover plugs one in, and the command then goes to the firmware.
        set_mode = gcode.register_command("SET_PURIFIER_MODE", None)
        gcode.register_command("SET_PURIFIER_MODE", lambda gcmd: (
            self._skip(gcmd) if self.cover_at is None else set_mode(gcmd)))
        # No endstops in batch mode: homing just declares the axis at its endstop.
        gcode.register_command("G28", None)
        gcode.register_command("G28", self._home)
        gcode.register_command("HUSH_TEST_GATE", self._gate)
        gcode.register_command("HUSH_TEST_NOP", lambda gcmd: None)
        for name, func in list(gcode.ready_gcode_handlers.items()):
            gcode.ready_gcode_handlers[name] = self._instrument(name, func)

        gcode.register_output_handler(lambda msg: self._write({"t": "say", "msg": msg}))
        respond_error = gcode._respond_error

        def logged_respond_error(msg):
            self._write({"t": "error", "msg": " ".join(msg.split()),
                         "line": self.toolhead.print_file_line})
            respond_error(msg)

        gcode._respond_error = logged_respond_error

        self.reactor.register_callback(self._play_script)

    def _instrument(self, name, func):
        watched = name in WATCHED_COMMANDS

        def handler(gcmd):
            if watched:
                self._write({"t": "cmd", "name": name, "text": gcmd.get_commandline(),
                             "depth": len(self.stack), "line": self.toolhead.print_file_line})
            self.stack.append(name)
            try:
                return func(gcmd)
            finally:
                self.stack.pop()
        return handler

    def _skip(self, gcmd):
        name = gcmd.get_command()
        if name not in self.skipped:
            self.skipped.add(name)
            self._write({"t": "skip", "name": name})

    def _home(self, gcmd):
        axes = [i for i, a in enumerate("XYZ") if gcmd.get(a, None) is not None]
        axes = axes or [0, 1, 2]
        pos = self.toolhead.get_position()
        for axis in axes:
            pos[axis] = self.kin.rails[axis].get_homing_info().position_endstop
        self.toolhead.set_position(pos, homing_axes=axes)

    def _gate(self, gcmd):
        # A line in the test file where the "person at the console" may act. The file waits here
        # only if the script asks for this gate. While it waits the G-code lock is held, exactly
        # as it is while any command runs, so a console command typed now is queued behind it and
        # runs before the next line of the file. That is how a console command lands in a real
        # print: between two lines.
        #
        # Every gate first drains the planner, as M400 does, whether or not the script waits
        # here. Otherwise the planner would run dry at a random move while the file waits, and
        # two runs of the same file would not plan the same motion.
        name = gcmd.get("NAME")
        self.toolhead.wait_moves()
        if name not in self.waited_gates or name in self.released:
            return
        self.at_gate = name
        deadline = self.reactor.monotonic() + GATE_TIMEOUT
        while name not in self.released and self.reactor.monotonic() < deadline:
            self.reactor.pause(self.reactor.monotonic() + 0.002)
        self.at_gate = None

    # ---- the top cover --------------------------------------------------------------------------

    def _set_cover(self, text):
        """"35": a top cover is plugged in and the chamber is at 35 degrees. "47 300": the chamber
        goes to 47 degrees over 300 seconds, and the firmware's own temperature check runs once for
        each of them, at once instead of in real time."""
        purifier = self.printer.lookup_object("purifier")
        sensor = purifier.external_temp_sensor
        target, _, seconds = text.partition(" ")
        target, seconds = float(target), int(seconds or 0)
        if self.cover_at is None:
            self.cover_at, self.cover_clock = target, self.reactor.monotonic()
            purifier._power_detected = True
            # Nothing spins in batch mode, which the firmware would take for a broken fan.
            purifier.fan_rpm_fault_threshold = 1 << 30
        start = self.cover_at
        for second in range(1, seconds + 1):
            self.cover_clock += 1.
            sensor.last_temp = start + (target - start) * second / seconds
            purifier._update_temperature_data(self.cover_clock)
            purifier._handle_cool_chamber_mode(self.cover_clock)
        self.cover_at = sensor.last_temp = target

    # ---- the time of day ----------------------------------------------------------------------

    def _set_clock(self, text):
        """"22:00" on a Saturday, "fri 22:00", "1970 22:00" for a clock that was never set, "none"
        for a firmware whose macros cannot reach the clock, "" for the computer's own clock."""
        if self.clock is None:
            if not text:
                return
            self.clock = logging.time = TestClock()
        if text == "none":
            self.clock.now = "none"
            return
        *front, clock = text.split()
        hour, minute = clock.split(":")
        days = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
        day = next((days.index(word) for word in front if word in days), 5)
        year = next((int(word) for word in front if word.isdigit()), 2026)
        self.clock.now = (year, day, int(hour), int(minute))

    # ---- the person at the console ----------------------------------------------------------

    def _snapshot(self, tag):
        toolhead = self.toolhead
        record = {
            "t": "mark", "tag": tag, "seq": self.seq, "line": toolhead.print_file_line,
            "clock": self.reactor.monotonic(),
            "max_velocity": toolhead.max_velocity, "max_accel": toolhead.max_accel,
            "min_cruise_ratio": toolhead.min_cruise_ratio,
            "max_accel_to_decel": toolhead.max_accel_to_decel,
            "square_corner_velocity": toolhead.square_corner_velocity,
            "max_z_velocity": self.kin.max_z_velocity, "max_z_accel": self.kin.max_z_accel,
            "position": list(toolhead.commanded_pos),
            "print_state": self.print_stats.state,
            "layer": self.print_stats.info_current_layer,
            "timers": {}, "due": {},
        }
        fans = self.printer.lookup_object("fan", None)
        if fans is not None:
            record["fans"] = fans.get_all_fan_speed()
        for section in ("gcode_macro _HUSH", "gcode_macro _HUSH_NIGHT", "gcode_macro _HUSH_AUX_FAN",
                        "gcode_macro _HUSH_COVER", "gcode_macro _HUSH_LIGHT"):
            macro = self.printer.lookup_object(section, None)
            if macro is not None:
                record[section.split()[1]] = dict(macro.variables)
        lamp = self.printer.lookup_object("led cavity_led", None)
        if lamp is not None:
            record["light"] = lamp.get_status()["color_data"][0][3]
        if self.cover_at is not None:
            status = self.printer.lookup_object("purifier").get_status(self.reactor.monotonic())
            record["cover"] = {
                "mode": status["mode"], "desired": status["desired_chamber_temp"],
                "critical": status["critical_chamber_temp"],
                "speed": status["exhaust_fan"]["speed"],
                "lowest": status["exhaust_fan"]["speed_threshold"],
                "inner": status["inner_fan"]["speed"], "delay": status["exhaust_fan"]["delay"]}
        machine = self.printer.lookup_object("machine_state_manager", None)
        if machine is not None:
            status = machine.get_status()
            record["machine"] = [int(status["main_state"]), int(status["action_code"])]
        # Whether each Hush timer is scheduled, read from the reactor and not from Hush's notes.
        for name, timer in self.printer.lookup_objects("delayed_gcode"):
            if "_HUSH" in name and timer.timer_handler is not None:
                due = timer.timer_handler.waketime
                record["timers"][name.split()[1]] = due < self.reactor.NEVER
                if due < self.reactor.NEVER:
                    record["due"][name.split()[1]] = due - self.reactor.monotonic()
        self._write(record)

    def _wait_gate(self, name):
        deadline = self.reactor.monotonic() + GATE_TIMEOUT
        while self.at_gate != name:
            if self.reactor.monotonic() > deadline or self.print_stats.state in (
                    "complete", "cancelled", "error"):
                self._write({"t": "problem", "msg": "gate %s was never reached" % name})
                return False
            self.reactor.pause(self.reactor.monotonic() + 0.002)
        return True

    def _wait_print(self):
        deadline = self.reactor.monotonic() + PRINT_TIMEOUT
        while self.print_stats.state not in ("complete", "cancelled", "error"):
            if self.reactor.monotonic() > deadline:
                self._write({"t": "problem", "msg": "the print did not finish"})
                break
            self.reactor.pause(self.reactor.monotonic() + 0.02)
        self._write({"t": "print_end", "state": self.print_stats.state, "seq": self.seq})

    def _play_script(self, eventtime):
        gcode = self.gcode
        while self.printer.get_state_message()[1] != "ready":
            self.reactor.pause(self.reactor.monotonic() + 0.05)
        # Loaded heads: batch mode has no pins, so each filament switch is told "present"
        # through the firmware's own pin-event entry point. No runout timer runs.
        now = self.reactor.monotonic()
        for _, sensor in self.printer.lookup_objects("filament_motion_sensor"):
            sensor.encoder_event(now, True)
        try:
            for line in self.script:
                word, _, rest = line.partition(" ")
                rest = rest.strip()
                if word == "@start":      # start a print and return while it runs
                    self.released.clear()
                    gcode.run_script("SDCARD_PRINT_FILE FILENAME=%s" % rest)
                elif word == "@gate":     # wait for the file to reach a gate, then let it go on
                    if self._wait_gate(rest):
                        self.released.add(rest)
                elif word == "@hold":     # the same, but first keep the file there for a while
                    name, seconds = rest.split()
                    if self._wait_gate(name):
                        self.reactor.pause(self.reactor.monotonic() + float(seconds))
                        self.released.add(name)
                elif word == "@finish":   # wait for the print to end
                    self._wait_print()
                elif word == "@wait":     # real seconds on the reactor clock
                    self.reactor.pause(self.reactor.monotonic() + float(rest))
                elif word == "@clock":    # the time of day hush.cfg will read from now on
                    self._set_clock(rest)
                elif word == "@cover":    # a top cover, and how warm the chamber under it is
                    self._set_cover(rest)
                elif word == "@mark":
                    self._snapshot(rest)
                elif word == "@errors_ok":
                    # Batch mode exits on the first G-code error. A test that expects the stock
                    # command to reject a line switches that off and reads the error instead.
                    gcode.is_fileinput = False
                else:
                    self._write({"t": "typed", "text": line})
                    try:
                        gcode.run_script(line)
                    except Exception as e:
                        self._write({"t": "raised", "text": line, "msg": " ".join(str(e).split())})
        except Exception as e:
            self._write({"t": "problem", "msg": "script stopped: %r" % (e,)})
            raise
        finally:
            self._write({"t": "done"})
            self.out.flush()
            self.printer.request_exit("exit")


def load_config(config):
    return HushHarness(config)
