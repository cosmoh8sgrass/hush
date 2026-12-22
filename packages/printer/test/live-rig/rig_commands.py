# The commands of parts the live rig does not have, which the shipped fluidd.cfg wraps and Klipper
# therefore insists on finding. They do nothing here.
MISSING = ("SHAPER_CALIBRATE",)


def load_config(config):
    printer = config.get_printer()
    gcode = printer.lookup_object("gcode")
    for name in MISSING:
        gcode.register_command(name, lambda gcmd: None)

    # Without a toolhead Klipper refuses to extrude, and then its print clock never starts.
    def allow_extrusion():
        nobody = printer.lookup_object("toolhead").get_extruder()
        nobody.check_move = lambda move: None
        nobody.move = lambda print_time, move: None

    printer.register_event_handler("klippy:ready", allow_extrusion)
