import { describe, expect, it } from 'vitest';
import { nowOf } from '../src/now.js';

/** As the live rig's Klipper and Moonraker answered in the middle of a print, with quiet mode off. */
const PRINTING = {
  toolhead: { position: [200, 10, 0, 13], max_velocity: 500, max_accel: 10000 },
  print_stats: { filename: 'lamps/shade.gcode', print_duration: 1500, state: 'printing', info: { total_layer: 240, current_layer: 13 } },
  virtual_sdcard: { progress: 0.25 },
  machine_state_manager: { main_state: 1, action_code: 0 },
  'gcode_macro _HUSH': { mode: 'off', level: 'night', forced: false, own_night: false, until: -1, loud_until: -1, loud_level: '', timer_start: -1, timer_stop: -1, asked_velocity: 0, asked_accel: 0 },
  'gcode_macro _HUSH_NIGHT': { hours: '', minute: 1230, day: 2, active: '', skip: false, change: -1, change_to: '', back: -1 },
  'gcode_macro _HUSH_SETTINGS': { own: {}, light_off: false, keep: false, service_zone_y: 285 },
};
type Changes = { hush?: object; night?: object; stats?: object; machine?: object; toolhead?: object; settings?: object };

const now = ({ hush, night, stats, machine, toolhead, settings }: Changes = {}) =>
  nowOf({
    ...PRINTING,
    toolhead: { ...PRINTING.toolhead, ...toolhead },
    print_stats: { ...PRINTING.print_stats, ...stats },
    machine_state_manager: { ...PRINTING.machine_state_manager, ...machine },
    'gcode_macro _HUSH': { ...PRINTING['gcode_macro _HUSH'], ...hush },
    'gcode_macro _HUSH_NIGHT': { ...PRINTING['gcode_macro _HUSH_NIGHT'], ...night },
    'gcode_macro _HUSH_SETTINGS': { ...PRINTING['gcode_macro _HUSH_SETTINGS'], ...settings },
  });

/** Wednesday 20:30 with hours from 22:00 to 07:00. */
const HOURS = { hours: '22:00-07:00=night', change: 2 * 1440 + 22 * 60, change_to: 'night', back: 2 * 1440 + 22 * 60 };
/** The same at 23:30. */
const NIGHT = { ...HOURS, minute: 1410, active: 'night', change: 3 * 1440 + 7 * 60, change_to: '', back: 3 * 1440 + 22 * 60 };

describe('why quiet mode is on, waiting or off', () => {
  it.each<[string, Changes]>([
    ['No night hours are set.', {}],
    ['The night hours start at 22:00.', { night: HOURS }],
    ["The printer's clock is not set, so the night hours cannot start.", { night: { ...HOURS, minute: -1 } }],
    ['Switched off for tonight. The night hours start again at 22:00.', { night: { ...NIGHT, skip: true } }],
    ['Loud until 22:00. Then the night hours decide again.', { night: HOURS, hush: { loud_until: 1320 } }],
    ['Loud until 22:00. Then quiet mode comes back on.', { hush: { loud_until: 1320, loud_level: 'night' } }],
    ['A HUSH_IN timer switches it on later.', { hush: { timer_start: 30 } }],
    ['Switched on by the night hours, until 07:00.', { night: NIGHT, hush: { mode: 'on', own_night: true } }],
    ['Switched on by the night hours. At 02:00 the level changes to silent.', { night: { ...NIGHT, change: 3 * 1440 + 120, change_to: 'silent' }, hush: { mode: 'on', own_night: true } }],
    ['It lasts until this print ends.', { hush: { mode: 'on' } }],
    ['It lasts until 07:00, for every print.', { hush: { mode: 'on', until: 420 } }],
    ['It lasts until its timer ends.', { hush: { mode: 'on', timer_stop: 60 } }],
    ['It lasts until you switch it off, for every print.', { hush: { mode: 'on' }, settings: { keep: true } }],
    ['It starts with the first layer of the next print. It lasts until that print ends.', { hush: { mode: 'armed' }, stats: { state: 'standby' }, machine: { main_state: 0 } }],
    ['It starts with the first layer. The start sequence always runs at full speed. It lasts until this print ends.', { hush: { mode: 'armed' }, stats: { info: { current_layer: 0 } } }],
    ['It starts when the paused print goes on. It lasts until this print ends.', { hush: { mode: 'armed' }, stats: { state: 'paused' } }],
    ['It starts when the printer is done with its own routine. It lasts until this print ends.', { hush: { mode: 'armed' }, toolhead: { position: [0, 300, 0, 0] } }],
    ['It starts within seconds. It lasts until this print ends.', { hush: { mode: 'armed' } }],
  ])('%s', (reason, changes) => {
    expect(now(changes).reason).toBe(reason);
  });
});

it('counts the time left from the pace so far, once the file is far enough in for that to mean something', () => {
  expect(now().print).toEqual({ state: 'printing', file: 'shade.gcode', layer: 13, layers: 240, progress: 0.25, secondsLeft: 4500, unloads: 0 });
  expect(nowOf({ ...PRINTING, virtual_sdcard: { progress: 0.02 } }).print.secondsLeft).toBeNull();
  expect(now({ stats: { state: 'complete' } }).print.secondsLeft).toBeNull();
});

it('counts the filaments that are pulled out at the end, by the rule of the firmware: used in this print, asked for, and not soft', () => {
  const print_task_config = { extruders_used: [true, true, true, false], end_unload_filament: [true, false, true, true], filament_soft: [false, false, true, false] };
  expect(nowOf({ ...PRINTING, print_task_config }).print.unloads).toBe(1);
  expect(nowOf({ ...PRINTING, print_task_config: { ...print_task_config, filament_soft: [false, false, false, false] } }).print.unloads).toBe(2);
  expect(nowOf({ ...PRINTING, print_task_config, print_stats: { ...PRINTING.print_stats, state: 'complete' } }).print.unloads).toBe(0);
});

it('says busy for a calibration, which is no print, and knows a printer without the extras', () => {
  const got = now({ stats: { state: 'standby', filename: '', info: { current_layer: null, total_layer: null } }, machine: { main_state: 3 } });
  expect(got.print).toMatchObject({ state: 'busy', file: null, layer: null });
  expect(got).toMatchObject({ chamber: null, coverFan: null, light: null });
  expect(nowOf({}).reason).toBe('Hush is not on this printer yet.');
});
