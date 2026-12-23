# Slicing a quieter print for the U1

Hush slows a print down after it is sliced. Two settings in Snapmaker Orca do something Hush cannot: they give the toolhead fewer starts and stops to make in the first place. Both also make the print a little faster, so the night costs you less.

| Where in Snapmaker Orca | Setting | From | To |
|---|---|---|---|
| Strength, Infill | Internal solid infill pattern | Monotonic line | **Concentric** |
| Strength, Advanced | Infill combination | off | **on** |

**Concentric solid infill** follows the outline of the part. The stock pattern goes back and forth, and every end of a line is a stop and a start. It is the infill under the top surfaces, so you do not see the difference from outside.

**Infill combination** prints sparse infill on every second layer, twice as thick. Walls keep their layer height. It only works while two layers together are no thicker than the nozzle: up to 0.20 mm layers with the 0.4 mm nozzle.

You do not have to remember this. Open a sliced file in Hush and it shows which part of your print makes the jolts and which of these settings are still off.

To see what a setting does for your own model, slice it both ways and [compare the two files](https://u1-hush.cosmocodm2518.workers.dev/#/two-files). The page says in one sentence which print is calmer and what it costs, with the figures under it. `hush compare first.gcode.3mf second.gcode.3mf` does the same in a terminal.

## What we measured

Seven test prints were sliced with Snapmaker Orca 2.4.3 at the stock 0.20 mm profile, each with one setting changed at a time, and planned move by move with the motion planner of the U1's firmware. A jolt is a start or stop that changes the head's speed by more than 100 mm/s at more than 5,000 mm/s². "Middle print" is the median of the seven.

<!-- table: tools/slice/try-settings.ts -->
| Setting changed | Jolts, middle print | Jolts, all prints | Time at Night, middle print | Time at Night, all prints |
|---|---|---|---|---|
| **Both of the next two** | −35 % | −72 % to −14 % | −6 % | −18 % to −2 % |
| **Internal solid infill pattern: Concentric** | −11 % | −67 % to +2 % | −1 % | −17 % to 0 % |
| **Infill combination: on** | −22 % | −37 % to −5 % | −4 % | −7 % to −1 % |
| Sparse infill pattern: Gyroid | −13 % | −36 % to −3 % | +2 % | 0 % to +6 % |
| Sparse infill pattern: Cubic | −5 % | −17 % to +4 % | 0 % | −2 % to 0 % |
| Sparse infill pattern: Adaptive Cubic | −9 % | −24 % to 0 % | −1 % | −5 % to −1 % |
| Sparse infill pattern: Rectilinear | +4 % | −21 % to +12 % | 0 % | −2 % to +1 % |
| Sparse infill pattern: Cross Hatch | −1 % | −21 % to +8 % | +1 % | 0 % to +4 % |
| Sparse infill pattern: Lightning | −5 % | −33 % to +11 % | −2 % | −8 % to 0 % |
| Sparse infill pattern: 3D Honeycomb | −4 % | −22 % to +11 % | +1 % | +1 % to +7 % |
| Sparse infill pattern: Honeycomb | +22 % | −17 % to +99 % | +4 % | +1 % to +14 % |
| Wall generator: Arachne | 0 % | −5 % to +1 % | 0 % | 0 % to +1 % |
| Apply gap fill: Nowhere | 0 % | −1 % to 0 % | 0 % | −1 % to 0 % |
| Avoid crossing walls: on | 0 % | 0 % to +8 % | +1 % | 0 % to +4 % |
| Three walls instead of two | +5 % | −4 % to +8 % | +2 % | +1 % to +6 % |
<!-- /table -->

What stands out:

- **Gyroid is not the quiet choice people take it for.** It does lower the jolts, and it makes the print longer. Combining infill lowers them more and saves time.
- **Honeycomb is the one to avoid** at night: up to twice the jolts of the stock Grid. Adaptive Cubic is never worse than Grid.
- Gap fill, the wall generator and avoiding wall crossings make next to no difference on most prints.

What this does not say: these are counts from planned motion, not sound levels, and nobody has measured the prints for strength. The stock Grid pattern also crosses its own lines within a layer. [The slicer's own documentation](https://github.com/OrcaSlicer/OrcaSlicer/wiki/strength_settings_patterns) says that "may cause noise or artifacts", which a motion planner cannot see.

## Do it again

```sh
docker build -t u1-hush-slice tools/slice   # Snapmaker Orca, once
bun tools/slice/try-settings.ts             # slices, plans, and rewrites the table above
```
