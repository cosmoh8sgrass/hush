# Kinematics for the live rig: Klipper's own "none" kinematics, plus the two bed limits that the
# firmware's SET_MAX_Z_VELOCITY and SET_MAX_Z_ACCEL commands write to.
from kinematics.none import NoneKinematics


class RigKinematics(NoneKinematics):
    def __init__(self, toolhead, config):
        NoneKinematics.__init__(self, toolhead, config)
        self.max_z_velocity = config.getfloat("max_z_velocity")
        self.max_z_accel = config.getfloat("max_z_accel")


def load_kinematics(toolhead, config):
    return RigKinematics(toolhead, config)
