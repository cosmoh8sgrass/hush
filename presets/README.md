# Quiet presets for Snapmaker Orca and OrcaSlicer

A quiet twin of every process preset the slicer ships for the U1, 18 in Snapmaker Orca and 37 in OrcaSlicer, at three levels: Evening, Night and Silent. Slice with one and the whole print is slowed from the slicer, with no file to process afterwards.

| | | | |
|---|---|---|---|
| Snapmaker Orca | [Evening](https://u1-hush.cosmocodm2518.workers.dev/presets/hush-evening-snapmaker-orca.zip) | [Night](https://u1-hush.cosmocodm2518.workers.dev/presets/hush-night-snapmaker-orca.zip) | [Silent](https://u1-hush.cosmocodm2518.workers.dev/presets/hush-silent-snapmaker-orca.zip) |
| OrcaSlicer | [Evening](https://u1-hush.cosmocodm2518.workers.dev/presets/hush-evening-orcaslicer.zip) | [Night](https://u1-hush.cosmocodm2518.workers.dev/presets/hush-night-orcaslicer.zip) | [Silent](https://u1-hush.cosmocodm2518.workers.dev/presets/hush-silent-orcaslicer.zip) |

The two slicers have different names for their U1 presets, and a preset only loads where the one it builds on is. Take the set of your slicer.

1. In the slicer, open **File, Import, Import Configs** and choose the ZIP as it is. ("Import Zip Archive", just above it, is for models.)
2. Under **Process**, pick the twin of the preset you use, such as "Hush Night 0.20mm Standard @Snapmaker U1 (0.4 nozzle)", or "Hush Night 0.20 Standard @Snapmaker U1 (0.4 nozzle)" in OrcaSlicer.

To remove one, pick it and press the minus button next to its name.

With the [command line tool](../packages/cli/README.md), `hush slicer install` puts the set of the slicer it finds into that slicer's folder without a download, and `hush slicer remove` takes them out. It keeps a copy of your process presets first. Nobody has looked in the slicer yet whether presets put there that way show up; the menu above has been tried.

![Snapmaker Orca's Process list with the Hush Night presets above the stock ones](../docs/images/orca-presets.png)

## What a preset can and cannot do

Each preset names its stock parent and holds only the settings that are above the level's caps: print and travel speeds, accelerations, and the speed of the bed. Everything else keeps following Snapmaker's own preset, so walls, infill and temperatures stay as they were.

A slicer preset does not reach everything Hush does. For these, use a [quiet file](../docs/GUIDE.md#four-ways-to-use-it) instead:

- **The bed on a Z-hop.** The slicer has no setting for its acceleration, and it runs a sloped Z-hop at the travel speed.
- **The tool change.** The dock moves come from the printer's firmware.
- **The prime tower's purge lines.** The slicer works out their speed from the filament.
- **Quiet hours.** A preset is for the whole print.

## Checked in the real slicers

Imported through that menu in Snapmaker Orca 2.4.3, set up for a U1: "There are 18 configs imported", each tied to its stock parent.

Snapmaker Orca 2.4.3 sliced the prints below with these presets, and Hush's simulator, which matches the firmware's planner, planned every move of the result. "Above the caps" counts moves faster or harder than the level allows in X and Y.

<!-- table snapmaker-orca -->
| Print | Preset | Moves above the caps, stock preset | Hush preset | Above the Z caps still | Time, stock | Hush preset | Hush file |
|---|---|---:|---:|---:|---:|---:|---:|
| One colour, 130 layers | Evening | 64 % | 0 | 1,184 | 25 min 24 s | +7.4 % | +8.4 % |
| One colour, 130 layers | Night | 83 % | 0 | 792 | 25 min 24 s | +22.8 % | +25.4 % |
| One colour, 130 layers | Silent | 88 % | 0 | 723 | 25 min 24 s | +53.3 % | +57.8 % |
| Four colours, 120 tool changes | Evening | 56 % | 0 | 1,938 | 75 min 48 s | +5.0 % | +4.8 % |
| Four colours, 120 tool changes | Night | 76 % | 0 | 1,454 | 75 min 48 s | +15.9 % | +14.0 % |
| Four colours, 120 tool changes | Silent | 94 % | 120 | 1,398 | 75 min 48 s | +49.2 % | +35.2 % |
<!-- /table -->

The moves left at Silent are the prime tower's purge lines.

OrcaSlicer 2.5.4 sliced these with its own set:

<!-- table orcaslicer -->
| Print | Preset | Moves above the caps, stock preset | Hush preset | Above the Z caps still | Time, stock | Hush preset | Hush file |
|---|---|---:|---:|---:|---:|---:|---:|
| One colour, 130 layers | Evening | 73 % | 0 | 1,215 | 25 min 33 s | +9.3 % | +8.9 % |
| One colour, 130 layers | Night | 90 % | 0 | 826 | 25 min 33 s | +25.8 % | +27.1 % |
| One colour, 130 layers | Silent | 95 % | 150 | 767 | 25 min 33 s | +57.3 % | +59.9 % |
| Two colours, 60 tool changes | Evening | 50 % | 0 | 1,050 | 38 min 23 s | +10.0 % | +9.4 % |
| Two colours, 60 tool changes | Night | 62 % | 0 | 562 | 38 min 23 s | +25.4 % | +28.4 % |
| Two colours, 60 tool changes | Silent | 92 % | 7,498 | 560 | 38 min 23 s | +57.0 % | +60.6 % |
<!-- /table -->

At Silent, OrcaSlicer runs the outer walls at 90 mm/s and not at 80: its profile of the U1 keeps them out of 40 to 90 mm/s, where it says they ring, and a process preset cannot change that. A quiet file holds them to 80. The import menu was not tried in OrcaSlicer: how it reads a preset was read in its source, and the prints above were sliced with the presets laid over their parents the way it does that.

## Make them again

They are written by [`tools/slice/quiet-presets.ts`](../tools/slice/quiet-presets.ts) from the slicer's own profiles and Hush's levels, and checked by [`tools/slice/check-presets.ts`](../tools/slice/check-presets.ts). The commands are at the top of each file.
