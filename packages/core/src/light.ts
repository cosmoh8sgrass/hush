/**
 * The chamber light, `[led cavity_led]` in lava/printer.cfg. The firmware switches it on when a
 * timelapse or its watch for failed prints starts (klippy/extras/timelapse.py,
 * defect_detection.py), and off at the end only for an owner who asked for that.
 */
import { asciiText } from './gline.js';

export const LIGHT_OFF = 'SET_LED LED=cavity_led WHITE=0';
export const LIGHT_ON = 'SET_LED LED=cavity_led WHITE=1';

const LIGHT = /^[ \t]*(?:(TIMELAPSE_START|DEFECT_DETECTION_START)\b|SET_LED[ \t]+LED=cavity_led\b[^\r\n;]*?\bWHITE=([\d.]+))/gim;

/** Whether the light is on after the bytes from `start` to `end` of the sliced file, when it was `on` before them. */
export function lightAfter(source: Uint8Array, start: number, end: number, on: boolean): boolean {
  for (const [, starts, white] of asciiText(source, start, end).matchAll(LIGHT)) on = starts !== undefined || Number(white) > 0;
  return on;
}
