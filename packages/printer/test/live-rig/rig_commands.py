# The commands of parts the live rig does not have, which the shipped fluidd.cfg wraps and Klipper
# therefore insists on finding. They do nothing here.
MISSING = ("SHAPER_CALIBRATE",)


def load_config(config):
    gcode = config.get_printer().lookup_object("gcode")
    for name in MISSING:
        gcode.register_command(name, lambda gcmd: None)
