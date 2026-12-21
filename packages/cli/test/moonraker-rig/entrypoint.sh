#!/bin/sh
set -e
mosquitto -d -p 1883
exec python3 /home/lava/moonraker/moonraker/moonraker.py -d /home/lava/printer_data
