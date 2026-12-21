# Klipper extras module: records what the firmware does with a G-code file, without changing it.
#
# The idea of observing a batch-mode run from an extras module comes from u1-dryrun
# (https://github.com/DesignMaster-Solutions/u1-dryrun, GPL-3.0, dryrun/dryrun_tracer.py). This
# file is written for Hush and shares no code with it: u1-dryrun reads toolhead.print_time when a
# move is queued and calls get_last_move_time() at the end; here every time comes from the
# planner itself, through the callbacks the firmware already runs when it commits a move.
#
# This file may be distributed under the terms of the GNU GPLv3 license.
#
# Rules this module keeps, so that a traced run plans exactly the motion an untraced run plans:
#   * It never calls get_last_move_time(), wait_moves(), dwell(), flush_step_generation() or
#     register_lookahead_callback() (which calls get_last_move_time() on an empty queue).
#   * A time is taken in one of two ways. If moves are waiting in the look-ahead queue, a
#     callback is appended to the last one; ToolHead._process_moves calls it with that move's
#     end time once the planner has committed it, which is the same hook the firmware uses to
#     time fan changes. If the queue is empty, everything is committed and toolhead.print_time
#     already is the end of the last move, so it is read as a plain attribute.
#   * It adds no G-code command, changes no limit and no position.
# run.py --prove-passive checks the result: same end print time and the same step commands for
# every board with this module loaded and without it.
import json
import os
import re
import weakref

TOOL = re.compile(r"^T(\d+)(?:\s|;|$)", re.I)
MARK = re.compile(r"^;\s*verify-mark:\s*(\S+)")
MOVE = re.compile(r"^G[0123](?:\s|;|$)", re.I)
# Top-level commands whose own motion and limit changes are recorded in full.
BLOCKS = ("SM_PRINT_PREEXTRUDE_FILAMENT", "PRINT_END")


class MoveNote:
    """Called by the planner when a move is committed. Holds the move weakly: klippy runs with
    the garbage collector off, and a move that pointed at a callback that pointed back at the
    move would never be freed."""

    def __init__(self, tracer, move, line, source, requested):
        self.tracer = tracer
        self.move = weakref.ref(move)
        self.line = line
        self.source = source
        self.requested = requested

    def __call__(self, end_time):
        move = self.move()
        if move is None:
            return
        # "d" is the planner's own X, Y, Z, E distance. "to" is rounded for reading, and a Z or E
        # share worked out from two rounded positions can be off by enough to fail a limit check.
        self.tracer.emit({
            "k": "move", "n": self.line, "src": self.source, "end": end_time,
            "dur": move.accel_t + move.cruise_t + move.decel_t,
            "to": [round(v, 4) for v in move.end_pos],
            "d": list(move.axes_d),
            "dist": move.move_d, "req": self.requested,
            "v0": move.start_v, "v": move.cruise_v, "v1": move.end_v, "a": move.accel,
        })


class HushTracer:
    def __init__(self, config):
        self.printer = config.get_printer()
        self.out = open(os.environ.get("HUSH_TRACE", "/tmp/hush-trace.jsonl"), "w")
        self.all_moves = os.environ.get("HUSH_TRACE_MOVES", "") == "1"
        # 1-based line of the input file being executed; hush_batch reads it for its skip list.
        self.line = 0
        self.failed = False
        self.marks = 0
        self.open_marks = 0
        self.source = None
        self.record_moves = self.all_moves
        self.limits = None
        self.toolhead = None
        self.printer.register_event_handler("klippy:connect", self._connect)
        self.printer.register_event_handler("klippy:ready", self._ready)
        self.printer.register_event_handler("gcode:request_restart", self._note_end)
        self.printer.register_event_handler("klippy:disconnect", self._close)

    def emit(self, record):
        self.out.write(json.dumps(record, separators=(",", ":")) + "\n")

    # --- time -------------------------------------------------------------------------------

    def _mark(self):
        mark = self.marks
        self.marks += 1
        last = self.toolhead.lookahead.get_last()
        if last is None:
            self.emit({"k": "mark", "id": mark, "t": self.toolhead.print_time})
        else:
            self.open_marks += 1
            last.timing_callbacks.append(lambda t, mark=mark: self._resolve(mark, t))
        return mark

    def _resolve(self, mark, print_time):
        self.open_marks -= 1
        self.emit({"k": "mark", "id": mark, "t": print_time})

    # --- moves ------------------------------------------------------------------------------

    def _connect(self):
        self.toolhead = toolhead = self.printer.lookup_object("toolhead")
        lookahead = toolhead.lookahead
        firmware_move = toolhead.move

        def move(newpos, speed, *args, **kwargs):
            if not self.record_moves:
                return firmware_move(newpos, speed, *args, **kwargs)
            before = lookahead.get_last()
            firmware_move(newpos, speed, *args, **kwargs)
            queued = lookahead.get_last()
            # A zero-length request queues nothing, so the last move is still the old one.
            if queued is not None and queued is not before:
                queued.timing_callbacks.append(
                    MoveNote(self, queued, self.line, self.source or "firmware", speed))

        toolhead.move = move

    # --- limits -----------------------------------------------------------------------------

    def _read_limits(self):
        toolhead = self.toolhead
        kin = toolhead.get_kinematics()
        return (toolhead.max_velocity, toolhead.max_accel, toolhead.max_accel_to_decel,
                toolhead.square_corner_velocity, kin.max_z_velocity, kin.max_z_accel)

    def _note_limits(self, text):
        limits = self._read_limits()
        if limits != self.limits:
            self.limits = limits
            self.emit({"k": "limits", "n": self.line, "cmd": text[:120],
                       "max_velocity": limits[0], "max_accel": limits[1],
                       "max_accel_to_decel": limits[2], "square_corner_velocity": limits[3],
                       "max_z_velocity": limits[4], "max_z_accel": limits[5]})

    # --- input ------------------------------------------------------------------------------

    def _ready(self):
        gcode = self.printer.lookup_object("gcode")
        dispatch = gcode._process_commands
        report_error = gcode._respond_error
        respond_info = gcode.respond_info

        def process_commands(commands, need_ack=True):
            if not need_ack:
                # A macro or firmware routine running its own script: not a line of the file.
                return dispatch(commands, need_ack)
            for text in commands:
                self._run_line(dispatch, text)

        def error(msg):
            self.failed = True
            self.emit({"k": "error", "n": self.line, "msg": " ".join(str(msg).split())})
            self.out.flush()
            report_error(msg)

        def info(msg, log=True):
            # Klipper only prints a notice for a command it does not know and carries on.
            # For acceptance that is a line the printer would silently drop.
            if msg.startswith("Unknown command:"):
                self.emit({"k": "unknown", "n": self.line, "msg": msg})
            respond_info(msg, log)

        gcode._process_commands = process_commands
        gcode._respond_error = error
        gcode.respond_info = info
        self._note_limits("(firmware defaults)")

    def _run_line(self, dispatch, raw):
        self.line += 1
        if self.failed:
            # A print stops at its first error (virtual_sdcard cancels it). Batch mode would
            # still run the rest of the 4 kB block it has already read; those lines are skipped.
            return
        text = raw.strip()
        if not text or text[0] == ";":
            if text.startswith(";LAYER_CHANGE"):
                self.emit({"k": "layer", "n": self.line, "m": self._mark()})
            else:
                named = MARK.match(text)
                if named:
                    self.emit({"k": "named", "n": self.line, "name": named.group(1),
                               "m": self._mark(), "limits": list(self._read_limits())})
            # Comments and blank lines still go to the firmware, exactly as without the tracer.
            dispatch([raw])
            return
        if MOVE.match(text):
            self.source = "gcode"
            dispatch([raw])
            self.source = None
            return
        tool = TOOL.match(text)
        if tool or text.split(None, 1)[0].upper() in BLOCKS:
            self._run_block(dispatch, raw, text, tool)
        else:
            dispatch([raw])
        self._note_limits(text)

    def _run_block(self, dispatch, raw, text, tool):
        toolhead = self.toolhead
        record = {"k": "tool" if tool else "block", "n": self.line, "cmd": text[:120],
                  "from_extruder": toolhead.get_extruder().get_name(),
                  "limits_before": list(self._read_limits())}
        if tool:
            record["to"] = int(tool.group(1))
        record["m0"] = self._mark()
        self.record_moves = True
        try:
            dispatch([raw])
        finally:
            self.record_moves = self.all_moves
        record["m1"] = self._mark()
        record["to_extruder"] = toolhead.get_extruder().get_name()
        record["limits_after"] = list(self._read_limits())
        self.emit(record)
        # If a later command hangs and the run is killed, this is how far the trace shows it got.
        self.out.flush()

    # --- end --------------------------------------------------------------------------------

    def _note_end(self, print_time):
        self.emit({"k": "end", "n": self.line, "t": print_time})

    def _close(self):
        if self.open_marks and self.failed:
            # The run already failed; committing what is queued only lets the pending times
            # be written. On a clean run klippy has flushed everything before this point.
            try:
                self.toolhead.lookahead.flush()
            except Exception:
                pass
        self.emit({"k": "closed", "n": self.line, "open_marks": self.open_marks,
                   "failed": self.failed})
        self.out.close()


def load_config(config):
    return HushTracer(config)
