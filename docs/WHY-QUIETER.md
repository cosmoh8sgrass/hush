# Why slower is quieter

Hush lowers top speeds, accelerations, corner speed, Z limits and the dock speed of a Snapmaker U1. This page explains why each of those should make the printer quieter, using the printer's own configuration and Snapmaker's own firmware code.

**What this page is not.** Nobody on this project has a U1, and no sound has been measured. So this page gives no decibel figure and no percentage of loudness. It gives the mechanisms, and the numbers that follow exactly from the firmware's configuration or from our own evidence files. How much quieter the printer sounds is a question for a measurement on a real printer. The last section says how to make one.

Every firmware reference is to [`Snapmaker/u1-klipper`][repo] at commit `ec74215` (firmware 2.2.0). `printer.cfg:139` means line 139 of `lava/printer.cfg`. Sources are listed at the end.

## The short version

| What changes | Stock | Evening | Night | Silent | Why it matters |
|---|---:|---:|---:|---:|---|
| Travel speed, mm/s | 500 | 300 | 200 | 120 | Sets how fast the motors turn |
| Motor full steps per second at travel speed, kHz (along X or Y – on a diagonal) | 2.5–3.5 | 1.5–2.1 | 1.0–1.4 | 0.60–0.85 | Pitch of every tone tied to the motor's turning |
| XY acceleration, mm/s² | 10,000 | 5,000 | 2,500 | 1,200 | |
| Hardest push on the frame at an XY start or stop, × stock | 1 | 0.5 | 0.25 | 0.12 | Force = mass × acceleration |
| Corner speed, mm/s | 8 | 8 | 6 | 5 | |
| Kick at a 90° corner, × stock | 1 | 1 | 0.75 | 0.63 | Velocity change is in proportion to corner speed |
| Z acceleration, mm/s² | 500 | 250 | 200 | 150 | |
| Push at each Z start and stop, × stock | 1 | 0.5 | 0.4 | 0.3 | Snapmaker blames the Z "thump" on this force |
| Dock fast moves, mm/s | 400 | 300 | 200 | 170 | Acceleration in the dock stays 5,000 unless the optional `hush_dock` extra is installed (section 5) |
| Motion time, four-colour sample | 56 min 55 s | +10.5 % | +29.9 % | +62.3 % | The cost |

The caps are the engine's `LEVELS` table (`packages/core/src/levels.ts`). The stock column is the printer's configuration and the U1 profile in our sample files. The last row is from [verify/EVIDENCE.md](../verify/EVIDENCE.md).

## The machine, from its own configuration

| Setting | Value | Source |
|---|---|---|
| Kinematics | CoreXY | `printer.cfg:139` |
| `max_velocity` | 500 mm/s | `printer.cfg:140` |
| `max_accel` | 20,000 mm/s² (the sliced file always sets a lower value; see section 2) | `printer.cfg:141` |
| `max_z_velocity`, `max_z_accel` | 30 mm/s, 500 mm/s² | `printer.cfg:142–143` |
| `square_corner_velocity` | 8 mm/s | `printer.cfg:144` |
| X and Y motors: `rotation_distance`, `microsteps` | 40 mm, 64 | `printer.cfg:156–157`, `177–178` |
| X and Y motors: `full_steps_per_rotation` | not set, so Klipper's default of 200 | `klippy/stepper.py:306` |
| Z motor: `rotation_distance`, `gear_ratio`, `microsteps` | 8 mm, 3:1, 16 | `printer.cfg:198–200` |
| Input shaper | `mzv` at 54 Hz (X) and 47.5 Hz (Y), as shipped | `printer.cfg:104–112` |
| Dock moves: `fast_move_speed`, `slow_move_speed`, `grab_speed` | 400, 60, 10 mm/s | `printer.cfg:648–650` (the same in all four `[extruder]` sections) |
| Dock acceleration: `switch_accel` | 5,000 mm/s² | `printer.cfg:651` |

The U1 profile in every sample print in `fixtures/corpus/` says, in its own header: `travel_speed = 500`, `travel_acceleration = 10000`, `default_acceleration = 10000`, `outer_wall_speed = 200`, `z_hop = 0.4`, `z_hop_types = Auto Lift`.

## 1. Speed sets the pitch

### Steps per millimetre

- One turn of an X or Y motor moves the belt `rotation_distance` = 40 mm.
- Klipper counts 200 full steps per turn, because the config does not set `full_steps_per_rotation` ([Klipper config reference][klipper-stepper]: 200 is the value for a 1.8° motor).
- So one full step moves the belt 40 / 200 = **0.2 mm**, and a motor makes **5 full steps per mm** of belt.

The 0.2 mm does not depend on which motor Snapmaker fitted. Klipper sends 200 × 64 / 40 = 320 step pulses per mm. The driver is set to 64 pulses per full step from the same `microsteps` setting (`klippy/extras/tmc.py:652–653`). The printer moves the distance it is told, so 64 pulses, one full step, must be 64 / 320 = 0.2 mm of belt.

### CoreXY: a diagonal turns one motor faster

On a CoreXY both motors drive the toolhead together. Klipper drives motor A with X + Y and motor B with X − Y (`klippy/chelper/kin_corexy.c:18` and `:26`, assigned in `klippy/kinematics/corexy.py:18–19`). For a move at speed v:

| Direction of the move | Motor A belt speed | Motor B belt speed | Busier motor |
|---|---|---|---|
| Along X | v | v | v |
| Along Y | v | −v | v |
| 45° diagonal | √2 × v = 1.414 v | 0 | 1.414 v |

The speed limit applies to the nozzle, not to each motor: every move is built with `min(speed, max_velocity)` over the nozzle's own path (`klippy/toolhead.py:28`). So a 500 mm/s diagonal turns one motor at 707 mm/s of belt.

### Three rates, all in proportion to speed

| Rate | Per mm of belt | At 500 mm/s along X or Y | In the audible band? |
|---|---:|---:|---|
| Step pulses from the mainboard | 320 | 160,000 per s | No. Hearing ends near 20 kHz ([TI SLVAES8][ti], section 3), and the pulses are above that for any move faster than 20,000 / 320 = 62.5 mm/s. The driver also splits each pulse into smaller ones by default (`interpolate`, `tmc.py:654`; the U1 config does not turn it off). |
| Full steps | 5 | 2,500 per s | Yes |
| Coil current cycles (one every 4 full steps; `tmc.py:349` counts 64 × 4 microsteps per cycle) | 1.25 | 625 per s | Yes |

Fine microstepping is quiet because it pushes the pulse rate out of the audio band: a stepper's step frequency and its harmonics show up as peaks in its sound spectrum, and a microstep level that puts the step frequency beyond the audio band gives quiet operation ([TI SLVAES8][ti], section 3.3.4). What is left in the audible band are things that repeat once per coil cycle or once per full step. Each is a fixed fraction of a motor turn, so its frequency rises and falls with speed.

Snapmaker's own firmware looks for the motors' vibration at exactly these frequencies. Its phase-stepping calibration measures the toolhead's accelerometer at 1, 2 and 4 times the coil-cycle rate (`klippy/extras/phase_stepping_calibrate.py:10`, `DEFAULT_HARMONICS = "1,2,4"`, and `:639`, `frequencies = n × motor turns per second × full_steps / 4`). Four times the coil-cycle rate is the full-step rate. The calibration scans speeds from 5 to 205 mm/s (`:306–308`). More on it [below](#snapmakers-own-compensation-and-the-speeds-it-is-tuned-at).

### Where each speed puts the full-step rate

Full steps per second of the busier motor = 5 × v along X or Y, up to 5 × √2 × v on a diagonal.

| Speed, mm/s | Where it happens | Full steps per second | Coil cycles per second |
|---:|---|---:|---:|
| 500 | Stock travel (`travel_speed = 500`) | 2,500 – 3,536 | 625 – 884 |
| 400 | Stock dock fast moves (X or Y only, see section 5) | 2,000 | 500 |
| 300 | Evening travel; Evening dock cap | 1,500 – 2,121 | 375 – 530 |
| 250 | Fastest extruding move as sliced in the four-colour sample | 1,250 – 1,768 | 313 – 442 |
| 200 | Night travel; Evening print cap; Night dock cap | 1,000 – 1,414 | 250 – 354 |
| 170 | Silent dock cap (X or Y only) | 850 | 213 |
| 140 | Night print cap | 700 – 990 | 175 – 247 |
| 120 | Silent travel | 600 – 849 | 150 – 212 |
| 80 | Silent print cap | 400 – 566 | 100 – 141 |

The 250 mm/s figure: we read every XY move after the first layer change in `fixtures/corpus/quad-4t-pla.gcode` with the feed rate in force. The fastest extruding move asks for 250 mm/s, although the profile lists 300 mm/s for inner walls. 5,047 of its 8,739 non-extruding XY moves ask for 500 mm/s.

### How the ear weighs those pitches

The ear does not hear all pitches as equally loud. The equal-loudness contours, standardised in [ISO 226:2023][iso226], show the sound pressure that sounds equally loud at each frequency. The curves are lowest, meaning the ear is most sensitive, from about **1 to 5 kHz, with a dip near 4 kHz** ([Handbook for Acoustic Ecology, Simon Fraser University][sfu]).

- Stock travel puts the full-step rate at 2.5–3.5 kHz: inside that band, towards its most sensitive part.
- Evening: 1.5–2.1 kHz, still inside.
- Night: 1.0–1.4 kHz, at the band's lower edge.
- Silent: 0.60–0.85 kHz, below it.

The coil-cycle rate is below 1 kHz at every speed in the table.

What this does **not** say:

- Which of these lines is the loudest part of the whine owners describe. Nobody has recorded a U1's spectrum for this project.
- That the tone gets weaker. At the same sound pressure, a tone near 3 to 4 kHz sounds louder than one near 1 kHz; that is what the dip in the contours means. Whether the pressure itself also falls needs a measurement.
- Anything about tones that do not come from the motors turning: fans, the drivers' switching, a panel that rattles.

### Snapmaker's own compensation, and the speeds it is tuned at

Firmware 2.2.0 added Motor Vibration Compensation, which Snapmaker's notes say is ["enabled after calibration in Settings > Device Calibration"][notes-220]. It shifts the time of each X and Y motor step by a small amount from a table, to cancel the motors' own vibration. The code agrees with the notes: with no calibration on the printer there is no table and nothing is corrected, and after one it switches itself on at every homing (`klippy/extras/phase_stepping.py:12` and `:679`). [`HUSH_STATUS`](../firmware/README.md) says which of the two your printer is.

The calibration looks for the speeds where the motors shake most, between 5 and 205 mm/s (`phase_stepping_calibrate.py:306–308`), on the 45° diagonals (`:494`), where one motor does all the work at √2 times the speed. So it tests a motor at up to 205 × √2 = **290 mm/s** of belt. The one table it makes is then used at every speed (`src/stepper.c:117`).

How much of a print runs a motor faster than the calibration ever tested, from the second layer on:

| Sample | | As sliced | Evening | Night | Silent |
|---|---|---:|---:|---:|---:|
| One colour | share of the XY distance | 8.4 % | 4.2 % | 0 | 0 |
| | fastest motor, mm/s | 707 | 424 | 283 | 170 |
| Four colours | share of the XY distance | 34.4 % | 31.5 % | 0 | 0 |
| | fastest motor, mm/s | 707 | 424 | 283 | 170 |

`packages/core/test/motor-range.test.ts` works these out from the planned moves and fails if they change. So the two belong together: Night and Silent keep every move at speeds the calibration has tested. This does not say that the compensation fails above them, only that nobody tuned it there. The community's ["unlocked" calibration][ps-unlocked] for owners with root access raises the scan to 300 mm/s; Hush does not need it at Night or Silent.

## 2. Acceleration sets how hard the frame is pushed

### Force

A start or a stop pushes the moving parts with a force F = m × a. The motors push through the belts, and the frame takes the same push back through the motor mounts and pulleys. We found no published mass for the U1's toolhead or gantry that we could verify, so this page uses ratios. The mass is the same at every level, so it cancels:

| | Stock | Evening | Night | Silent |
|---|---:|---:|---:|---:|
| XY acceleration, mm/s² | 10,000 | 5,000 | 2,500 | 1,200 |
| Hardest push at a start or stop, × stock | 1 | 5,000 / 10,000 = 0.5 | 2,500 / 10,000 = 0.25 | 1,200 / 10,000 = 0.12 |
| Time to reach top travel speed from rest, v / a | 500 / 10,000 = 50 ms | 300 / 5,000 = 60 ms | 200 / 2,500 = 80 ms | 120 / 1,200 = 100 ms |
| Kinetic energy at top travel speed, (v / 500)², × stock | 1 | 0.36 | 0.16 | 0.058 |

So at Night a start to full travel speed pushes a quarter as hard and lasts 1.6 times as long. The last row is the energy the motors put in and take out on every travel move that reaches top speed. "Hardest" because the file also asks for lower values for some features (next table); those change only where they are above the cap.

### Why Hush rewrites the slicer's lines

The firmware's own limit is 20,000 mm/s² (`printer.cfg:141`), but it is never the one in force. The sliced file sets acceleration again at every change of feature with `SET_VELOCITY_LIMIT ACCEL=… ACCEL_TO_DECEL=…`, and the firmware plans every move with exactly that value ([EVIDENCE.md, section 3.1](../verify/EVIDENCE.md#31-the-slicers-lines-take-effect)). In `fixtures/corpus/quad-4t-pla.gcode`:

| `ACCEL=` on the slicer's line | Lines |
|---:|---:|
| 10,000 | 879 |
| 5,000 | 273 |
| 2,500 | 8 |
| 2,000 | 537 |
| 500 | 61 |
| 250 | 266 |
| **Total** | **2,024** |

Count them with `grep -o '^SET_VELOCITY_LIMIT ACCEL=[0-9]*' quad-4t-pla.gcode | sort | uniq -c`. Lines above the cap, which Hush lowers to the cap: 879 at Evening, 879 + 273 = 1,152 at Night, 879 + 273 + 8 + 537 = 1,697 at Silent. A single limit set at the start of the print would be undone by the next of these lines, which is why Hush rewrites each one, keeping its `ACCEL_TO_DECEL` ratio.

## 3. Corner speed sets how hard each corner kicks

Klipper's [kinematics document][klipper-lookahead] says: "junction speeds are configured by specifying the desired speed that a 90° corner should have (the 'square corner velocity'), and the junction speeds for other angles are derived from that." Its [config reference][klipper-printer] says the setting works "by enabling instantaneous velocity changes of the toolhead during cornering".

In the firmware code:

1. `junction_deviation = scv² × (√2 − 1) / accel` (`klippy/toolhead.py:712–714`).
2. The corner limit is `v² = R × junction_deviation × accel`, with `R = sin(θ/2) / (1 − sin(θ/2))` (`toolhead.py:110–111`, `120–121`). θ is the angle between the two moves as the code measures it: 180° for a straight line, 90° for a square corner. For a 90° corner sin(θ/2) = √0.5, so R = 1 / (√2 − 1) and v² = scv². A square corner is taken at exactly the square corner velocity.
3. The acceleration cancels out of that limit. At any angle the corner speed is in proportion to scv.

At the corner the speed stays the same but the direction changes at once. The size of that change is Δv = 2 × v × sin(φ/2) for a turn of φ, which is √2 × v for a square corner:

| | Stock | Evening | Night | Silent |
|---|---:|---:|---:|---:|
| Corner speed, mm/s | 8 | 8 | 6 | 5 |
| Velocity change at a 90° corner, mm/s | 11.3 | 11.3 | 8.5 | 7.1 |
| Kick (m × Δv), × stock | 1 | 1 | 0.75 | 0.63 |

Silent's 5 mm/s is Klipper's own default (`toolhead.py:279–280`). Evening leaves cornering alone.

Two limits on this:

- The corner limit is one of several, and the lowest wins (`toolhead.py:119–124`). On curves made of many short segments a second limit, `0.5 × move length × tan(θ/2) × accel` (`toolhead.py:114`), is lower. It is in proportion to acceleration, so the XY cap slows those corners too.
- The firmware smooths every change of velocity with its input shaper (`printer.cfg:104–112`). An `mzv` shaper spreads each change over 0.75 / (f × √(1 − 0.1²)), with Klipper's default damping of 0.1 (`klippy/extras/shaper_defs.py:9`, `:33–44`): about 14 ms in X (54 Hz) and 16 ms in Y (47.5 Hz). It does not change the total size of the change.

## 4. Z: the thump

Snapmaker's wiki page on the U1's Z noise ([z_hop_noise][wiki-z], announced in [forum t/41107][forum-41107]) says:

> "Under the current load and acceleration parameters, the Z motor generates an instantaneous reverse force during fast direction changes. This force is transmitted through the mechanical structure to the plastic base, producing a certain level of noise."

It recommends changing `max_z_accel: 500` to `max_z_accel: 200`, switching the Z-hop type from Auto to Normal, tightening the Z timing belt and greasing the lead screw.

What moves: on the U1 the Z axis moves the bed on lead screws (Snapmaker's [maintenance guide][wiki-maint] gives the lead screw's job as "smooth transmission and stable bed movement"). One Z motor drives it: `[stepper_z]` is the only Z stepper in `printer.cfg` (`printer.cfg:194–200`), with a 3:1 reduction. We found no published mass for the bed, so again ratios only. Each hop starts and stops the bed twice, up and then down, and each start and stop pushes with the bed's mass × Z acceleration:

| | Stock | Evening | Night | Silent |
|---|---:|---:|---:|---:|
| Z acceleration, mm/s² | 500 | 250 | 200 | 150 |
| Push at each Z start and stop, × stock | 1 | 0.5 | 0.4 | 0.3 |
| Peak Z speed in a 0.4 mm hop, √(a × d), mm/s | 14.1 | 10.0 | 8.9 | 7.7 |
| Z speed cap, mm/s | 30 | 20 | 15 | 10 |

The peak speed comes from accelerating over half the hop and braking over the other half: v² = 2 × a × (d / 2) = a × d. The firmware agrees: it planned 24 straight 0.4 mm hops with a peak of 14.2 mm/s at 500 mm/s² and 9.0 mm/s at 200 ([EVIDENCE.md, section 2](../verify/EVIDENCE.md#2-z-acceleration-and-z-speed)).

So for the profile's 0.4 mm hop, **only the Z acceleration cap changes anything**. At every level the hop peaks below that level's Z speed cap. The speed cap is a guard for longer Z moves. Measured in the firmware, the 200 mm/s² cap adds about 63 ms per hop (2.590 s → 4.095 s of Z moves for 24 hops). Moves that combine Z with X and Y get the Z limits scaled to their share of Z (`klippy/kinematics/corexy.py:95–97`).

## 5. Tool changes: what Hush can and cannot slow

The dock sequence moves the toolhead along X or along Y only, never on a diagonal (`klippy/kinematics/extruder.py:1586–1612` and `1681–1712`). So its full-step rate is exactly 5 × v.

Hush writes `SET_VELOCITY_LIMIT VELOCITY=<cap>` before each `T<n>`. The firmware builds every move with `min(speed, max_velocity)` (`toolhead.py:28`), so the dock's own 400 mm/s moves cruise at the cap. Measured in the firmware ([EVIDENCE.md, section 1](../verify/EVIDENCE.md#1-dock-speed)):

| Dock cap, mm/s | Level | Full steps per second | Kinetic energy at the end of a fast move, (v / 400)², × stock | Mean dock motion per tool change, measured |
|---:|---|---:|---:|---:|
| 400 (stock) | | 2,000 | 1 | 3.041 s |
| 300 | Evening | 1,500 | 0.56 | 3.287 s |
| 200 | Night | 1,000 | 0.25 | 3.893 s |
| 170 | Silent | 850 | 0.18 | not run; between the 200 and 150 rows |
| 150 | measured only | 750 | 0.14 | 4.552 s |

Silent's dock cap is 170, not lower, because the cap would also slow the firmware's own nozzle wipe, which runs at 166.7 mm/s (`MIN_DOCK_SPEED` in `packages/core/src/levels.ts`).

What Hush cannot change, and why:

| Not changed | Value | Why a print file cannot change it |
|---|---|---|
| Acceleration of every dock move | `switch_accel` 5,000 mm/s² | Read once from the config (`extruder.py:554`) and set on the toolhead for each dock sequence (`extruder.py:1578–1579`, `1675–1676`). No G-code command sets it. So the push at each dock start and stop stays the same; only the top speed falls. |
| The grab and slow dock moves | 10 and 60 mm/s | Already below every cap. If the clunk is the latch engaging, Hush does not change it. |
| XY moves in a toolhead's first purge | 10,000 mm/s² | `SM_PRINT_PREEXTRUDE_FILAMENT` runs `M204 S10000` (`lava/fluidd.cfg:1274`) between `SAVE_GCODE_STATE` (`:1271`) and `RESTORE_GCODE_STATE` (`:1290`). It is a macro in the printer's own config, and it runs once per toolhead per print (`klippy/extras/print_stats.py:225–229`; 30 of 733 calls in 15 real files, [EVIDENCE.md, section 3.2](../verify/EVIDENCE.md#32-after-a-tool-change-the-acceleration-is-not-reset-to-10000)). Changing it means editing the printer's config, and Hush's quiet files are made for stock firmware. |
| Hotend, mainboard and power-supply fans | | Not under the file's control. The part fan is left as sliced on purpose, because less cooling changes print quality. |

Owners who can edit the printer's configuration (Advanced Mode or the Extended Firmware) can lower the first of these. `firmware/hush_dock.cfg` sets `switch_accel: 2500` for the four toolheads; the optional live module `firmware/extras/hush_dock.py` lets the macro pack set it per level (Night 2,500, Silent 1,200) and puts it back afterwards. In the firmware's own planner every tool-change move then runs at the lower acceleration and nothing else changes; a tool change takes about 0.6 s longer at 2,500, or 0.25 s when Night has already slowed the dock moves. The push at each dock start and stop falls to the same fraction: 0.5 at 2,500, 0.24 at 1,200. Details, risks and tests: [firmware/README.md, Softer tool changes](../firmware/README.md#softer-tool-changes-optional). Not run on a printer.

## 6. The cost: time

Firmware planner time from the first layer to `PRINT_END`, heating not counted ([EVIDENCE.md, section 4](../verify/EVIDENCE.md#4-hushs-own-output-run-through-the-firmware)):

| Sample | As sliced | Evening | Night | Silent |
|---|---:|---:|---:|---:|
| One colour, 130 layers | 18 min 11 s | +11.5 % | +34.9 % | +79.5 % |
| Two materials, PLA + PETG | 33 min 36 s | +9.8 % | +28.7 % | +65.8 % |
| Four colours, 120 tool changes | 56 min 55 s | +10.5 % | +29.9 % | +62.3 % |

Night cuts travel speed to 0.4 times stock, but the four-colour print takes only 1.3 times as long. Much of a print never reaches the caps: short moves spend their time accelerating, outer walls already print at 200 mm/s or less, and tool-change waits do not change. On a whole print with heating, Hush predicts that Night takes the four-colour sample 11 minutes longer than the 1 h 16 min it takes as sliced, and up to 17 if the nozzles heat faster than Hush assumes. Batch mode cannot check heating.

## 7. What would prove it

Nothing above is a measurement of sound. These are the causes, sized exactly. Whether the printer sounds quieter, and by how much, needs a real U1. Hush has a way to measure it with one ordinary print and a phone:

1. **A test print.** Download the [ready-made one](https://u1-hush.cosmocodm2518.workers.dev/#/test), or turn on A/B test mode and quiet a print of your own. After the first two layers, the print alternates normal and quiet blocks of one to four minutes, switching only at layer boundaries. Same printer, same room, same phone position, so the difference between the two kinds of block comes from the caps.
2. **The phone meter.** Open the meter link (or scan the QR code) from the result on a phone, and put the phone about 1 m from the printer. Tap once when the first layer starts, so it knows when each block prints. It weights the sound roughly the way the ear does (A-weighting) and reports quiet minus normal with a 95 % interval, also when that interval includes zero. The phone does the analysis; no audio is stored or sent.
3. **Post the result** in a [noise result issue](https://github.com/cosmoh8sgrass/u1-hush/issues/new?template=noise-result.yml).

Three predictions a measurement can prove wrong. The meter's result speaks to each of them:

- **Level.** Quiet blocks read lower than normal blocks on the meter.
- **Pitch.** The meter names the tone that stood out most in normal and in quiet blocks; a spectrum analyser app shows it live. If the whine comes from the motors turning, it moves down in proportion to travel speed in the quiet blocks: at Night, to 0.4 times its stock frequency. If it is the full-step line, it sits between 2.5 and 3.5 kHz during stock travel, depending on the direction of the move. A tone that does not move with speed is not from motion, and Hush will change it little.
- **Z.** The thump on each hop is softer in quiet blocks. The meter counts knocks in both and says how much softer the typical one was, though it cannot tell a hop from another knock. Night uses the 200 mm/s² Snapmaker's own wiki recommends.

## Left out, because we could not verify it

- Any decibel figure or percentage of loudness.
- The mass of the toolhead, the gantry or the bed. Only ratios are given; the mass cancels from each of them.
- Which frequency is the loudest part of the U1's whine.
- How much vibration Snapmaker's Motor Vibration Compensation removes, at any speed, and what that does to the sound.
- The motors' make, step angle and current curves. The 0.2 mm full step follows from the config whatever the motor (section 1).

## Sources

Snapmaker firmware, `Snapmaker/u1-klipper` at `ec74215dee209a47fcde0f5db42894fd1d4f2532` (firmware 2.2.0):

- [`lava/printer.cfg`][cfg]: `[printer]` 138–144, `[input_shaper]` 104–112, `[stepper_x]` 151–157, `[stepper_y]` 173–178, `[stepper_z]` 194–200, `[extruder]` dock settings 648–651.
- [`lava/fluidd.cfg`][fluidd]: pre-extrude macro, 1271–1290.
- [`klippy/stepper.py`][stepper-py] 304–312, [`klippy/extras/tmc.py`][tmc-py] 348–349 and 652–654, [`klippy/chelper/kin_corexy.c`][kin-corexy] 14–26, [`klippy/kinematics/corexy.py`][corexy-py] 18–19 and 95–97, [`klippy/toolhead.py`][toolhead-py] 28, 104–124, 279–280, 712–714, [`klippy/extras/shaper_defs.py`][shaper-defs] 9 and 33–44, [`klippy/extras/phase_stepping_calibrate.py`][phase-cal] 10, 306–308, 638–640, [`klippy/kinematics/extruder.py`][extruder-py] 554, 1578–1612, 1675–1712, [`klippy/extras/print_stats.py`][print-stats] 225–229.

Klipper documentation:

- [Kinematics: look-ahead][klipper-lookahead]; [Config reference: `[printer]`][klipper-printer]; [Config reference: `[stepper]`][klipper-stepper].

Snapmaker:

- [U1 z-axis noise (thumping sound) explanation and temporary solutions][wiki-z] (Snapmaker wiki); [forum announcement, t/41107][forum-41107]; [Core components maintenance guide][wiki-maint].

Hearing and motors:

- [ISO 226:2023, Acoustics: Normal equal-loudness-level contours][iso226].
- [Equal loudness contours, Handbook for Acoustic Ecology][sfu], World Soundscape Project, Simon Fraser University.
- [How to Reduce Audible Noise in Stepper Motors][ti], Texas Instruments application note SLVAES8A.

This project:

- [verify/EVIDENCE.md](../verify/EVIDENCE.md): every firmware measurement quoted here.
- `fixtures/corpus/quad-4t-pla.gcode`: the acceleration lines and speeds counted here.

[repo]: https://github.com/Snapmaker/u1-klipper/tree/ec74215dee209a47fcde0f5db42894fd1d4f2532
[cfg]: https://github.com/Snapmaker/u1-klipper/blob/ec74215dee209a47fcde0f5db42894fd1d4f2532/lava/printer.cfg
[fluidd]: https://github.com/Snapmaker/u1-klipper/blob/ec74215dee209a47fcde0f5db42894fd1d4f2532/lava/fluidd.cfg#L1271-L1290
[stepper-py]: https://github.com/Snapmaker/u1-klipper/blob/ec74215dee209a47fcde0f5db42894fd1d4f2532/klippy/stepper.py#L304-L312
[tmc-py]: https://github.com/Snapmaker/u1-klipper/blob/ec74215dee209a47fcde0f5db42894fd1d4f2532/klippy/extras/tmc.py#L348-L349
[kin-corexy]: https://github.com/Snapmaker/u1-klipper/blob/ec74215dee209a47fcde0f5db42894fd1d4f2532/klippy/chelper/kin_corexy.c#L14-L26
[shaper-defs]: https://github.com/Snapmaker/u1-klipper/blob/ec74215dee209a47fcde0f5db42894fd1d4f2532/klippy/extras/shaper_defs.py#L33-L44
[notes-220]: https://wiki.snapmaker.com/en/snapmaker_u1/firmware/release_notes/v220
[ps-unlocked]: https://github.com/SNAPMAKERU1PS/SnapmakerU1-Unlocked-PhaseStepping-Calibration
[phase-cal]: https://github.com/Snapmaker/u1-klipper/blob/ec74215dee209a47fcde0f5db42894fd1d4f2532/klippy/extras/phase_stepping_calibrate.py#L638-L640
[corexy-py]: https://github.com/Snapmaker/u1-klipper/blob/ec74215dee209a47fcde0f5db42894fd1d4f2532/klippy/kinematics/corexy.py#L18-L19
[toolhead-py]: https://github.com/Snapmaker/u1-klipper/blob/ec74215dee209a47fcde0f5db42894fd1d4f2532/klippy/toolhead.py#L104-L124
[extruder-py]: https://github.com/Snapmaker/u1-klipper/blob/ec74215dee209a47fcde0f5db42894fd1d4f2532/klippy/kinematics/extruder.py#L1675-L1712
[print-stats]: https://github.com/Snapmaker/u1-klipper/blob/ec74215dee209a47fcde0f5db42894fd1d4f2532/klippy/extras/print_stats.py#L225-L229
[klipper-lookahead]: https://www.klipper3d.org/Kinematics.html#look-ahead
[klipper-printer]: https://www.klipper3d.org/Config_Reference.html#printer
[klipper-stepper]: https://www.klipper3d.org/Config_Reference.html#stepper
[wiki-z]: https://wiki.snapmaker.com/en/snapmaker_u1/troubleshooting/z_hop_noise
[forum-41107]: https://forum.snapmaker.com/t/41107
[wiki-maint]: https://wiki.snapmaker.com/en/snapmaker_u1/troubleshooting/Core_Components_Maintenance_Guide
[iso226]: https://www.iso.org/standard/83117.html
[sfu]: https://www.sfu.ca/sonic-studio-webdav/handbook/Equal_Loudness_Contours.html
[ti]: https://www.ti.com/lit/pdf/slvaes8
