#!/bin/sh
# HUSH_RIG_WRITABLE=0   the config folder is read-only, as on a U1 with Advanced Mode off
# HUSH_RIG_EXTENDED=1   the folder layout of the Extended Firmware
set -e
data=/home/lava/printer_data
cp /home/lava/klipper/lava/fluidd.cfg "$data/config/fluidd.cfg"
cp /rig/rig.cfg "$data/config/printer.cfg"
if [ "${HUSH_RIG_EXTENDED:-0}" = 1 ]; then
  mkdir -p "$data/config/extended/klipper"
  printf '\n[include extended/klipper/*.cfg]\n' >> "$data/config/printer.cfg"
fi
[ "${HUSH_RIG_WRITABLE:-1}" = 1 ] && touch "$data/.fluidd"
echo 31000 > /tmp/cavity
mosquitto -d -p 1883 > /dev/null 2>&1
(while true; do klipper_mcu -I /tmp/klipper_host_mcu > /tmp/mcu.log 2>&1 || true; sleep 0.2; done) &
sleep 0.5
(while true; do
  python3 /home/lava/klipper/klippy/klippy.py "$data/config/printer.cfg" \
    -l "$data/logs/klippy.log" -a "$data/comms/klippy.sock" -I /tmp/printer || true
  sleep 0.5
done) &
exec python3 /home/lava/moonraker/moonraker/moonraker.py -d "$data"
