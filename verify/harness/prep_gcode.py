"""Turn a sliced U1 file into the input the batch-mode firmware is given.

Adapted from dryrun/prep_gcode.py in u1-dryrun
(https://github.com/DesignMaster-Solutions/u1-dryrun, GPL-3.0). Kept: the start block before the
first ;LAYER_CHANGE is replaced by a stand-in, non-ASCII characters are replaced because
klippy decodes its input in 4096-byte reads, and .3mf / .gz reading. Changed: no line is tagged
(the tracer counts lines itself), every original line keeps its own line in the output, the
stand-in also keeps tool selection and pre-extrude, tells the firmware which toolheads the
print uses, and leaves the nozzle where the start block leaves it so the first layer starts
with the same travel it has on a printer.
"""
import gzip
import re
import zipfile

MOVE = re.compile(r"^\s*G[0123](?:\s|;|$)", re.I)
TOOL = re.compile(r"^\s*T(\d+)(?:\s|;|$)", re.I)
WORD = re.compile(r"([XYZEF])\s*(-?\d*\.?\d+)", re.I)
NON_ASCII = re.compile(r"[^\x00-\x7f]")

# Start-block lines that only set firmware state and need no hardware. Everything else in the
# start block (homing, probing, nozzle cleaning, bed mesh, purge line) is not run.
KEEP_IN_START_BLOCK = re.compile(
    r"^\s*(M82|M83|G90|G91|G92|G21|M204|M220|M221|EXCLUDE_OBJECT_DEFINE|SET_VELOCITY_LIMIT"
    r"|SET_PRESSURE_ADVANCE|SET_MAX_Z_ACCEL|SET_MAX_Z_VELOCITY|SM_PRINT_PREEXTRUDE_FILAMENT"
    r"|T\d+)(?:\s|;|$)", re.I)

PHYSICAL_TOOLS = 4


def plate_names(path):
    if not path.lower().endswith(".3mf"):
        return []
    with zipfile.ZipFile(path) as z:
        return sorted((n for n in z.namelist() if n.endswith(".gcode")), key=lambda n: (len(n), n))


def read_gcode(path, plate=None):
    """The G-code text of a .gcode, .gcode.gz or sliced .3mf file."""
    if path.lower().endswith(".3mf"):
        names = plate_names(path)
        name = "Metadata/plate_%d.gcode" % plate if plate else (names or [None])[0]
        if name not in names:
            raise ValueError("no sliced plate %s in %s" % (plate or "", path))
        with zipfile.ZipFile(path) as z:
            return z.read(name).decode("utf-8", "replace")
    opener = gzip.open if path.lower().endswith(".gz") else open
    with opener(path, "rt", encoding="utf-8", errors="replace", newline="") as f:
        return f.read()


def split_lines(text):
    """Lines as the firmware will count them. A final newline does not start a new line."""
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    if lines and lines[-1] == "":
        lines.pop()
    return lines


def first_layer_line(lines):
    """1-based line of the first ;LAYER_CHANGE, or None."""
    for i, line in enumerate(lines):
        if line.startswith(";LAYER_CHANGE"):
            return i + 1
    return None


def code_of(line):
    return line.split(";", 1)[0].strip()


def start_block_state(lines, first):
    """Where the start block leaves the nozzle and the modal feed rate.

    Read from the explicit coordinates of its G0/G1 lines: the last value given for each axis.
    A relative move is applied only when that axis is already known. Macros between two moves
    are ignored; the purge line that ends a U1 start block is plain G-code, so its end point
    is what the first layer starts from.
    """
    absolute, pos, feed = True, {"X": None, "Y": None, "Z": None}, None
    for line in lines[:first - 1]:
        code = code_of(line).upper()
        if code.startswith("G90"):
            absolute = True
        elif code.startswith("G91"):
            absolute = False
        elif re.match(r"^G[01](?:\s|$)", code):
            for axis, value in WORD.findall(code[2:]):
                axis, value = axis.upper(), float(value)
                if axis == "F":
                    feed = value
                elif axis == "E":
                    continue
                elif absolute:
                    pos[axis] = value
                elif pos[axis] is not None:
                    pos[axis] += value
    return {"x": pos["X"], "y": pos["Y"], "z": pos["Z"], "feed": feed, "absolute": absolute}


def tools_used(lines):
    """Physical toolheads the file selects. Filaments above T3 use the firmware's default
    table (print_task_config.py), which sends them to head 0 until the screen maps them."""
    used = set()
    for line in lines:
        m = TOOL.match(line)
        if m:
            index = int(m.group(1))
            used.add(index if index < PHYSICAL_TOOLS else 0)
    return sorted(used) or [0]


def prepare(text, settle_seconds=960):
    """Returns (input text for klippy, line map, facts for the report).

    line_map[i] is the 1-based line of the original file that input line i+1 came from, or 0 for
    a line the harness added. Original lines are never merged or dropped, only blanked.

    settle_seconds: length of the dwell the input starts with. It must be longer than the run
    may take in wall-clock time. klippy has two wall-clock timers (ToolHead._priming_handler and
    _flush_handler) that flush the look-ahead queue when the host falls behind the print; in
    batch mode the "MCU clock" stands at zero, so they are scheduled print_time seconds of wall
    clock ahead. Starting the print clock beyond the longest possible run puts every one of
    them after the end, and the planned motion no longer depends on how fast the PC is.
    """
    lines = split_lines(text)
    first = first_layer_line(lines)
    facts = {"lines": len(lines), "firstLayerLine": first, "toolsUsed": tools_used(lines),
             "startBlock": None, "settleSeconds": settle_seconds}
    out, line_map = [], []

    def add(line, original):
        out.append(line)
        line_map.append(original)

    add("G28", 0)
    add("G4 P%d" % (settle_seconds * 1000), 0)
    add("SET_PRINT_USED_EXTRUDERS EXTRUDERS=%s" % ",".join(str(t) for t in facts["toolsUsed"]), 0)

    body_from = 0
    if first is not None:
        kept, not_run = [], []
        for number, line in enumerate(lines[:first - 1], 1):
            code = code_of(line)
            if not code or KEEP_IN_START_BLOCK.match(code):
                if code:
                    kept.append(number)
                add(line, number)
            else:
                not_run.append(number)
                add("; [not run in batch mode] " + line, number)
        state = start_block_state(lines, first)
        placed = all(state[a] is not None for a in "xyz")
        if placed:
            add("G90", 0)
            add("G0 X%.3f Y%.3f Z%.3f F18000" % (state["x"], state["y"], state["z"]), 0)
            if state["feed"]:
                add("G1 F%g" % state["feed"], 0)
            if not state["absolute"]:
                add("G91", 0)
        facts["startBlock"] = {
            "lines": [1, first - 1], "notRun": len(not_run), "kept": len(kept),
            "notRunCommands": sorted({code_of(lines[n - 1]).split()[0].upper() for n in not_run}),
            "endPosition": {a: state[a] for a in "xyz"} if placed else None,
            "feed": state["feed"],
        }
        body_from = first - 1
    for number, line in enumerate(lines[body_from:], body_from + 1):
        add(line, number)

    # klippy decodes each 4096-byte read on its own and drops a read that cuts a multi-byte
    # character (the U1 start G-code has Chinese comments). One byte per character cannot be cut.
    prepared = NON_ASCII.sub("_", "\n".join(out)) + "\n"
    return prepared, line_map, facts
