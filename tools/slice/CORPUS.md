# Hush corpus

Written by `tools/slice/check.py --write`; do not edit by hand. The files themselves are in
`corpus/hush/` and are not committed. Rebuild them with the commands in `README.md`.

- Slicer: Snapmaker Orca 2.4.3, Linux build `Snapmaker_Orca_Linux_ubuntu_V2.4.3_x86_64.AppImage`
- Build SHA-256: `6d87682e140862ebbcbb223d7854f3cc5919ba57d73f12ceeb57668d21407d94`
- Machine preset: Snapmaker U1 (0.4 nozzle)
- Set on every job: process `curr_bed_type = Textured PEI Plate`
- Slicer clock pinned to 2026-12-21 00:00:00, so the G-code is byte-identical on every run.

| File | Process | Filaments | Lines | Layers | Tools | Tool changes | Estimate | Filament |
|---|---|---|---:|---:|---|---:|---|---|
| `box-1t-pla.gcode` | 0.20mm Standard | PLA | 38367 | 130 | T0 | 0 | 18m 31s | 8.09 g |
| `tower-1t-pla.gcode` | 0.20mm Standard | PLA | 59893 | 500 | T0 | 0 | 41m 50s | 7.77 g |
| `plate-1t-pla.gcode` | 0.20mm Standard | PLA | 49104 | 10 | T0 | 0 | 33m 26s | 18.18 g |
| `duo-2t-pla.gcode` | 0.20mm Standard | PLA, PLA | 68098 | 60 | T0 T1 | 60 | 33m 45s | 9.23, 4.85 g |
| `quad-4t-pla.gcode` | 0.20mm Standard | PLA, PLA, PLA, PLA | 97614 | 40 | T0 T1 T2 T3 | 120 | 1h 0m 23s | 6.98, 5.90, 3.39, 4.62 g |
| `duo-2t-pla-petg.gcode` | 0.20mm Standard | PLA, PETG | 77409 | 130 | T0 T1 | 10 | 34m 6s | 12.80, 0.64 g |
| `quad-4t-notower.gcode` | 0.20mm Standard | PLA, PLA, PLA, PLA | 69350 | 40 | T0 T1 T2 T3 | 120 | 32m 41s | 5.54, 2.66, 1.72, 0.84 g |
| `box-1t-pla-normalhop.gcode` | 0.20mm Standard | PLA | 38390 | 130 | T0 | 0 | 18m 31s | 8.09 g |
| `long-4t-pla.gcode` | 0.20mm Standard | PLA, PLA, PLA, PLA | 433328 | 180 | T0 T1 T2 T3 | 540 | 5h 12m 26s | 52.43, 39.27, 24.59, 23.85 g |

## What each file is for

- **box-1t-pla**: Calibration-style block on one toolhead: holes, a bridge and two overhangs. Models: `models/box.stl`.
- **tower-1t-pla**: Ladder 100 mm tall: 500 layers, two islands on most layers, so a Z-hop on every layer. Models: `models/tower.stl`.
- **plate-1t-pla**: 200 mm frame with nine pads: long fast travels on every layer. Models: `models/plate.stl`.
- **duo-2t-pla**: Two nested parts in two colours with the prime tower; both colours on every layer. Models: `models/duo_body.stl`, `models/duo_core.stl`.
- **quad-4t-pla**: Four nested parts in four colours with the prime tower; all four on every layer. Models: `models/quad_a.stl`, `models/quad_b.stl`, `models/quad_c.stl`, `models/quad_d.stl`.
- **duo-2t-pla-petg**: PLA block with supports whose interface layers are PETG: mixed material, few tool changes. Models: `models/box.stl`. Overrides: process `enable_support = 1`, `support_interface_filament = 2`.
- **quad-4t-notower**: The four-colour model with the prime tower switched off: tool changes without CP TOOLCHANGE markers. Models: `models/quad_a.stl`, `models/quad_b.stl`, `models/quad_c.stl`, `models/quad_d.stl`. Overrides: process `enable_prime_tower = 0`.
- **box-1t-pla-normalhop**: The block again with Z-hop type Normal instead of Auto, so both hop styles are in the corpus. Models: `models/box.stl`. Overrides: machine `z_hop_types = Normal Lift`.
- **long-4t-pla**: A larger four-colour model, several hours long, for quiet-hours demos. Models: `models/long_a.stl`, `models/long_b.stl`, `models/long_c.stl`, `models/long_d.stl`.

## SHA-256

The `.gcode.3mf` column is a digest of the package's member names and contents. The zip
container itself differs by one timestamp from run to run (see README).

| File | `.gcode` | `.gcode.3mf` members | G-code MD5 in the package |
|---|---|---|---|
| box-1t-pla | `2bdff02b3fbb91a830c149de5b85670d322cb21054fb4e863f5340c022840459` | `1b56b3f76ba837774f5bbdf3d2f10612a80e02d61ccc6794e559a9428553c9d9` | `E47DED0951E4E74D8BE088DABAAF8A36` |
| tower-1t-pla | `9ca82a9dd13e7a650a164dcff8b9f1edf59f579d1830fb6971351eb36c1877da` | `660d40d73ac2056f2c55a443ae4bb403ea18f74023578d793b97b14bc0fd8c3b` | `D81B23E61F4708538AF052B9D07CAE17` |
| plate-1t-pla | `21ddf954614fbee3d030f1ad1ece72f08e978b392dba74b7cedd09e9cba2b019` | `942395f5690ffdd1fc25ac22c9ffeaebdc949b865c6750c729f1f71bb8fc286b` | `49B06DC3B9883F402F65A8F4CC1ECD09` |
| duo-2t-pla | `33aec41a2a42cffdc595edcf0fdde21e7f37f0f622dab875c5a1ea769ecbe3d9` | `30eb9dc27ba19a76a297c4edc5f9e4b9ea34c878cd0383e055b43c952eddaf5e` | `2D08950D3079FE34A79893BD226A9345` |
| quad-4t-pla | `a05d1534f4b20c2fbbf843679b618292e277b06b5112615595e82d8de70574c9` | `a3dc2c41649942362c56eb43596e42d157c32cd47d680b829559d4fb582f12a5` | `0DCC5AF0C9AC2FE8240DC52FF641A4F2` |
| duo-2t-pla-petg | `c45e28b491e68a22ed30fe561d4380cab8433fd06c3da6e438feb9cdf6d3a951` | `54ccead3b814964073d22809e9748dd16fc318b56dbcebabef9d31fe2dea80d7` | `DAB93209B8608DD9DDD6AD57E47AE6F0` |
| quad-4t-notower | `90abe0e1654b0d367491169269820048aef1b4089181db07ea1fde6ee3366e00` | `0b4726b955e274f998dfb8bf5e265d68d502af80b27adebff34a304da1e12b02` | `BC4D6FCA2AFA83984A05254BCA3057B0` |
| box-1t-pla-normalhop | `1b45f5a5f72af17b3502e947f7708c8479bdc19b8eba5590b07f973467c40353` | `c1a8a882d343153ebb27c5fbd62a06e1d98577b00287f1623926a3c29fa7d9ec` | `D09DAC81B934DF5EA34EE4633E165CF9` |
| long-4t-pla | `0810b1c726ee2cbf8e845b01226b8228f53d898d31ac6e97f811751692130db0` | `4d23494c254cbed8e6518ecdb53e7fe30839ab41e2e3ee478f2e6826bd65c47d` | `8DAD201691A698541287E4D6C9128B8F` |

## Presets

- **box-1t-pla**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle
- **tower-1t-pla**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle
- **plate-1t-pla**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle
- **duo-2t-pla**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle; T1 Snapmaker PLA Basic @U1 0.4 nozzle
- **quad-4t-pla**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle; T1 Snapmaker PLA Basic @U1 0.4 nozzle; T2 Snapmaker PLA Basic @U1 0.4 nozzle; T3 Snapmaker PLA Basic @U1 0.4 nozzle
- **duo-2t-pla-petg**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle; T1 Snapmaker PETG @U1 0.4 nozzle
- **quad-4t-notower**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle; T1 Snapmaker PLA Basic @U1 0.4 nozzle; T2 Snapmaker PLA Basic @U1 0.4 nozzle; T3 Snapmaker PLA Basic @U1 0.4 nozzle
- **box-1t-pla-normalhop**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle
- **long-4t-pla**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle; T1 Snapmaker PLA Basic @U1 0.4 nozzle; T2 Snapmaker PLA Basic @U1 0.4 nozzle; T3 Snapmaker PLA Basic @U1 0.4 nozzle
