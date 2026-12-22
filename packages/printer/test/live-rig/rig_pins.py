# Pins that lead nowhere, as "rig:<name>" in rig.cfg. With them the firmware's own code for the
# chamber light and the top cover runs live, and only the lamp and the fans are missing.
#
# An analog pin reads 0, which on the pin that looks for the top cover means that one is plugged in.
class Pin:
    def __init__(self, printer):
        self._printer = printer

    def get_mcu(self):
        return self._printer.lookup_object("mcu")

    def setup_adc_callback(self, report_time, callback):
        reactor = self._printer.get_reactor()

        def report(eventtime):
            callback(self.get_mcu().estimated_print_time(eventtime), 0.)
            return eventtime + report_time

        timer = reactor.register_timer(report)
        self._printer.register_event_handler(
            "klippy:ready", lambda: reactor.update_timer(timer, reactor.NOW))

    def _nothing(self, *args):
        pass

    setup_max_duration = setup_cycle_time = setup_start_value = setup_adc_sample = _nothing
    set_pwm = set_digital = _nothing


class RigPins:
    def __init__(self, config):
        self._printer = config.get_printer()
        self._printer.lookup_object("pins").register_chip("rig", self)

    def setup_pin(self, pin_type, pin_params):
        return Pin(self._printer)


def load_config(config):
    return RigPins(config)
