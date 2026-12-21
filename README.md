# Hush: night mode for the Snapmaker U1

Quiet printing for the Snapmaker U1 that survives tool changes, follows your quiet hours, and tells you what it will cost in time before you print.

**Status: in active development.** This README will be replaced with full documentation, install steps and test results as the pieces land.

## What it is

- A G-code post-processor that turns any Snapmaker Orca print for the U1 into a quiet one, or a part-quiet one that follows quiet hours. Nothing is installed on the printer.
- A time simulator for U1 G-code, built to match the motion planner in Snapmaker's firmware, so the time cost of quiet printing is known before the print starts.
- An optional macro pack for switching quiet mode on and off from the printer during a print.
- A phone-based noise meter page so owners can measure the difference on their own machine.

## Licence

GPL-3.0-or-later. See [LICENSE](LICENSE).
