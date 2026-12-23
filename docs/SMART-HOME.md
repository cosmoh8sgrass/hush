# Quiet mode from your phone or your smart home

One web address switches quiet mode on the printer. Anything on your home network that can open an address can use it: a phone, a button, Home Assistant.

You need two things:

- **Hush on the printer.** `hush night 22:00-07:00 --printer 192.168.1.42` puts it there, or the "On the printer" page of `hush ui`. See [firmware](../firmware/README.md).
- **The printer's IP address**, in place of `192.168.1.42` below. Give the printer a fixed address in your router, or the recipe stops working when the address changes.

There is no password. The U1's web interface answers every device with a home network address (10.x, 172.16 to 172.31 and 192.168.x) and turns others away. Never open port 7125 to the internet: whoever reaches it controls the whole printer.

## The commands

| You want | Command |
|---|---|
| Quiet until this print ends | `HUSH` |
| The same, at another level | `HUSH LEVEL=silent` |
| Quiet until 7 in the morning, for every print | `HUSH UNTIL=07:00` |
| Quiet for the next hour, for a call or a film | `HUSH_IN MINUTES=0 FOR=60` |
| Loud again | `HUSH_OFF` |
| Loud until 10 in the evening, then as before | `HUSH_OFF UNTIL=22:00` |
| Whichever it is not now | `HUSH_TOGGLE` |

The address for a command, with `%20` for each space:

```
http://192.168.1.42:7125/printer/gcode/script?script=HUSH_TOGGLE
http://192.168.1.42:7125/printer/gcode/script?script=HUSH%20UNTIL=07:00
```

Times are by the printer's own clock.

## A button on your phone

**iPhone**, in the Shortcuts app:

1. Make a new shortcut and add the action **Get Contents of URL**.
2. Enter the address with `HUSH_TOGGLE`.
3. Open the action's options and set **Method** to **POST**.
4. Add the shortcut to the home screen, or ask Siri for it by its name. The first time, allow it to use your local network.

**Android**: an app that sends web requests from the home screen, such as the free [HTTP Shortcuts](https://http-shortcuts.rmy.ch/), takes the same address and method.

A plain link or a bookmark works too. Use one with `HUSH` or `HUSH_OFF` then, not `HUSH_TOGGLE`: a browser may open a page a second time by itself.

## Home Assistant

Put this in `configuration.yaml`, change the address in both places, and restart Home Assistant:

```yaml
rest_command:
  hush:
    url: "http://192.168.1.42:7125/printer/gcode/script?script={{ command | urlencode }}"
    method: post
    timeout: 60

rest:
  - resource: "http://192.168.1.42:7125/printer/objects/query?gcode_macro%20_HUSH=mode,level"
    scan_interval: 10
    sensor:
      - name: Printer quiet mode
        unique_id: hush_quiet_mode
        icon: mdi:weather-night
        availability: "{{ value_json.result is defined and value_json.result.status['gcode_macro _HUSH'].mode is string }}"
        value_template: >-
          {% set hush = value_json.result.status['gcode_macro _HUSH'] %}
          {{ {'off': 'off', 'armed': 'waiting'}.get(hush.mode, hush.level) }}

template:
  - switch:
      - name: Quiet printer
        unique_id: hush_quiet_printer
        icon: mdi:printer-3d
        availability: "{{ has_value('sensor.printer_quiet_mode') }}"
        state: "{{ states('sensor.printer_quiet_mode') != 'off' }}"
        optimistic: true
        turn_on:
          - action: rest_command.hush
            data:
              command: HUSH
          - action: homeassistant.update_entity
            target:
              entity_id: sensor.printer_quiet_mode
        turn_off:
          - action: rest_command.hush
            data:
              command: HUSH_OFF
          - action: homeassistant.update_entity
            target:
              entity_id: sensor.printer_quiet_mode
```

You get:

- `switch.quiet_printer`, for a dashboard, a voice assistant or a wall button.
- `sensor.printer_quiet_mode`, which says `off`, `waiting` (switched on, but no print has reached its first layer), or the level in force, such as `night`. It asks the printer every 10 seconds. While the printer is off, restarting or without Hush, both this and the switch say `unavailable`.
- `rest_command.hush`, which sends any command from the table above. Use it in your own automations.

For example, quiet for the rest of the night when the bedroom light goes out:

```yaml
automation:
  - alias: Quiet printer at bedtime
    triggers:
      - trigger: state
        entity_id: light.bedroom
        to: "off"
    conditions:
      - condition: time
        after: "20:00:00"
        before: "06:00:00"
    actions:
      - action: rest_command.hush
        data:
          command: HUSH UNTIL=07:00
```

## Good to know

- **A late answer is normal.** The printer takes commands in turn, so while it heats or homes the answer can take minutes. Your phone or Home Assistant may give up and report an error. The command is not lost: it runs when its turn comes.
- **"ok" means the printer took the command**, not that it did what you meant. A mistake in it, such as a level that does not exist, never stops a print. The printer's console says what was wrong, and nothing changes.
- **A switch does not end your night hours.** `HUSH_OFF` during them is for that night only.

## What was tested

- The addresses were sent to Snapmaker's own Moonraker and Klipper for the U1, in Docker, with no machine behind them. A command also ran after the sender had given up waiting.
- The Home Assistant part ran in the code of Home Assistant 2026.12.3, against a small stand-in for the printer that gives the same answers: the switch both ways, the sensor, a command, the example automation, quiet mode switched at the printer itself, and a printer that is restarting or has no Hush.
- That only home network addresses get in was read in the `moonraker.conf` Snapmaker ships.
- Not tested: a phone, a complete Home Assistant installation, and a real printer.
