# Hush corpus

Written by `tools/slice/check.py --write`; do not edit by hand. The files themselves are in
`corpus/hush/` and are not committed. Rebuild them with the commands in `README.md`.

- Slicer: Snapmaker Orca 2.4.3, Linux build `Snapmaker_Orca_Linux_ubuntu_V2.4.3_x86_64.AppImage`
- Build SHA-256: `6d87682e140862ebbcbb223d7854f3cc5919ba57d73f12ceeb57668d21407d94`
- Machine preset: Snapmaker U1 (0.4 nozzle), unless a job names another under Presets
- Set on every job: process `curr_bed_type = Textured PEI Plate`
- Slicer clock pinned to 2026-12-21 00:00:00, so the G-code is byte-identical on every run, except `mini-1t-pla-fuzzy`.

| File | Process | Filaments | Lines | Layers | Tools | Tool changes | Estimate | Filament |
|---|---|---|---:|---:|---|---:|---|---|
| `box-1t-pla.gcode` | 0.20mm Standard | PLA | 38367 | 130 | T0 | 0 | 18m 31s | 8.09 g |
| `boxes-1t-pla.gcode` | 0.20mm Standard | PLA | 72460 | 130 | T0 | 0 | 31m 57s | 15.92 g |
| `tower-1t-pla.gcode` | 0.20mm Standard | PLA | 59893 | 500 | T0 | 0 | 41m 50s | 7.77 g |
| `plate-1t-pla.gcode` | 0.20mm Standard | PLA | 49104 | 10 | T0 | 0 | 33m 25s | 18.18 g |
| `duo-2t-pla.gcode` | 0.20mm Standard | PLA, PLA | 68098 | 60 | T0 T1 | 60 | 33m 45s | 9.23, 4.85 g |
| `quad-4t-pla.gcode` | 0.20mm Standard | PLA, PLA, PLA, PLA | 97614 | 40 | T0 T1 T2 T3 | 120 | 1h 0m 23s | 6.98, 5.90, 3.39, 4.62 g |
| `duo-2t-pla-petg.gcode` | 0.20mm Standard | PLA, PETG | 77409 | 130 | T0 T1 | 10 | 34m 6s | 12.80, 0.64 g |
| `quad-4t-notower.gcode` | 0.20mm Standard | PLA, PLA, PLA, PLA | 69350 | 40 | T0 T1 T2 T3 | 120 | 32m 41s | 5.54, 2.66, 1.72, 0.84 g |
| `box-1t-pla-normalhop.gcode` | 0.20mm Standard | PLA | 38390 | 130 | T0 | 0 | 18m 31s | 8.09 g |
| `long-4t-pla.gcode` | 0.20mm Standard | PLA, PLA, PLA, PLA | 433328 | 180 | T0 T1 T2 T3 | 540 | 5h 12m 26s | 52.43, 39.27, 24.59, 23.85 g |
| `mini-1t-pla.gcode` | 0.20mm Standard | PLA | 15793 | 75 | T0 | 0 | 8m 20s | 2.64 g |
| `mini-1t-pla-arc.gcode` | 0.20mm Standard | PLA | 15625 | 75 | T0 | 0 | 8m 20s | 2.64 g |
| `mini-1t-pla-012.gcode` | 0.12mm Standard | PLA | 32202 | 124 | T0 | 0 | 14m 33s | 2.52 g |
| `mini-1t-pla-028.gcode` | 0.28mm Standard | PLA | 12760 | 54 | T0 | 0 | 6m 39s | 2.69 g |
| `mini-1t-pla-ironing.gcode` | 0.20mm Standard | PLA | 17042 | 75 | T0 | 0 | 10m 27s | 2.66 g |
| `mini-1t-pla-fuzzy.gcode` | 0.20mm Standard | PLA | 33918 | 75 | T0 | 0 | 9m 35s | 2.69 g |
| `cup-1t-pla-vase.gcode` | 0.20mm Standard | PLA | 14993 | 151 | T0 | 0 | 11m 14s | 1.97 g |
| `pair-1t-pla-byobject.gcode` | 0.20mm Standard | PLA | 12756 | 80 | T0 | 0 | 6m 52s | 1.94 g |
| `mini-1t-pla-timelapse.gcode` | 0.20mm Standard | PLA | 15913 | 75 | T0 | 0 | 8m 20s | 2.64 g |
| `tee-2t-pla-tree.gcode` | 0.20mm Standard | PLA, PLA | 36234 | 40 | T0 T1 | 2 | 11m 20s | 3.64, 0.15 g |
| `mini-1t-abs.gcode` | 0.20mm Standard | ABS | 15706 | 75 | T0 | 0 | 12m 56s | 2.02 g |
| `mini-1t-tpu.gcode` | 0.20mm Standard | TPU | 15756 | 75 | T0 | 0 | 14m 50s | 2.70 g |
| `mini-1t-asa.gcode` | 0.20mm Standard | ASA | 15525 | 75 | T0 | 0 | 12m 54s | 2.02 g |
| `mini-1t-pla-hq.gcode` | 0.20mm High Quality | PLA | 18124 | 75 | T0 | 0 | 9m 25s | 2.62 g |
| `mini-1t-pla-06nozzle.gcode` | 0.30mm Standard | PLA | 9294 | 50 | T0 | 0 | 5m 34s | 2.78 g |
| `pair-2t-pla-2plates.gcode.3mf` plate 1 | 0.20mm Standard | PLA, PLA | 15800 | 75 | T0 | 0 | 8m 20s | 2.64, 0.00 g |
| `pair-2t-pla-2plates.gcode.3mf` plate 2 | 0.20mm Standard | PLA, PLA | 33981 | 40 | T0 T1 | 40 | 17m 36s | 2.91, 2.87 g |

## What each file is for

- **box-1t-pla**: Calibration-style block on one toolhead: holes, a bridge and two overhangs. Models: `models/box.stl`.
- **boxes-1t-pla**: Two of the blocks side by side, for the test print that tries every level. Models: `models/boxes.stl`.
- **tower-1t-pla**: Ladder 100 mm tall: 500 layers, two islands on most layers, so a Z-hop on every layer. Models: `models/tower.stl`.
- **plate-1t-pla**: 200 mm frame with nine pads: long fast travels on every layer. Models: `models/plate.stl`.
- **duo-2t-pla**: Two nested parts in two colours with the prime tower; both colours on every layer. Models: `models/duo_body.stl`, `models/duo_core.stl`.
- **quad-4t-pla**: Four nested parts in four colours with the prime tower; all four on every layer. Models: `models/quad_a.stl`, `models/quad_b.stl`, `models/quad_c.stl`, `models/quad_d.stl`.
- **duo-2t-pla-petg**: PLA block with supports whose interface layers are PETG: mixed material, few tool changes. Models: `models/box.stl`. Overrides: process `enable_support = 1`, `support_interface_filament = 2`.
- **quad-4t-notower**: The four-colour model with the prime tower switched off: tool changes without CP TOOLCHANGE markers. Models: `models/quad_a.stl`, `models/quad_b.stl`, `models/quad_c.stl`, `models/quad_d.stl`. Overrides: process `enable_prime_tower = 0`.
- **box-1t-pla-normalhop**: The block again with Z-hop type Normal instead of Auto, so both hop styles are in the corpus. Models: `models/box.stl`. Overrides: machine `z_hop_types = Normal Lift`.
- **long-4t-pla**: A larger four-colour model, several hours long, for quiet-hours demos. Models: `models/long_a.stl`, `models/long_b.stl`, `models/long_c.stl`, `models/long_d.stl`.
- **mini-1t-pla**: Small block with the stock 0.20 mm preset: the control for the jobs that change one setting each. Models: `models/mini.stl`.
- **mini-1t-pla-arc**: Arc fitting on: curved walls are written as G2/G3 moves that extrude. Models: `models/mini.stl`. Overrides: process `enable_arc_fitting = 1`.
- **mini-1t-pla-012**: The stock 0.12 mm preset: thin layers, and lower default acceleration and wall speeds than 0.20 mm. Models: `models/mini.stl`.
- **mini-1t-pla-028**: The stock 0.28 mm preset: thick layers, so more plastic per second at the same speed. Models: `models/mini.stl`.
- **mini-1t-pla-ironing**: Ironing on top surfaces: a slow second pass with its own feature type. Models: `models/mini.stl`. Overrides: process `ironing_type = top`.
- **mini-1t-pla-fuzzy**: Fuzzy skin on the outer walls: the outer wall becomes thousands of very short moves. Models: `models/mini.stl`. Overrides: process `fuzzy_skin = external`.
- **cup-1t-pla-vase**: Spiral vase: one wall that rises all the time, so every printing move also moves Z. Models: `models/cup.stl`. Overrides: process `spiral_mode = 1`.
- **pair-1t-pla-byobject**: Two objects printed one after the other: the layer height starts again for the second object. Models: `models/pair_a.stl`, `models/pair_b.stl`. Overrides: process `print_sequence = by object`.
- **mini-1t-pla-timelapse**: The slicer's timelapse setting on Smooth with the command line told a timelapse is wanted. Every U1 file has the firmware's timelapse commands whatever this is set to. Models: `models/mini.stl`. Overrides: process `timelapse_type = 1`. Slicer arguments: `--enable-timelapse`.
- **tee-2t-pla-tree**: Tree supports under an overhanging cap, with the support interface in a support filament on the second toolhead. Models: `models/tee.stl`. Overrides: process `enable_support = 1`, `support_interface_filament = 2`, `support_type = tree(auto)`.
- **mini-1t-abs**: ABS: nozzle 265 °C, bed 100 °C, a 60 °C chamber temperature in its preset, part fan at most 50 %. Models: `models/mini.stl`.
- **mini-1t-tpu**: TPU 95A: a flexible filament with a flow limit of 9 mm³/s against PLA's 15, so the slicer itself prints it slower. Models: `models/mini.stl`.
- **mini-1t-asa**: ASA: nozzle 270 °C, bed 100 °C, part fan at most 30 %. Models: `models/mini.stl`.
- **mini-1t-pla-hq**: The stock 0.20 mm High Quality preset: the slowest 0.20 mm process Snapmaker ships for the U1, with lower acceleration and wall speeds than Standard. No U1 process preset is named silent or quiet; this is the nearest one. Models: `models/mini.stl`.
- **mini-1t-pla-06nozzle**: The 0.6 mm nozzle: its own machine, process (0.30 mm layers) and filament presets. Models: `models/mini.stl`.
- **pair-2t-pla-2plates**: One package with two plates: the block in one colour on plate 1, two objects in two colours on plate 2. Models: `models/mini.stl` (plate 1), `models/pair_a.stl` (plate 2), `models/pair_b.stl` (plate 2).

## SHA-256

The `.gcode.3mf` column is a digest of the package's member names and contents. The zip
container itself differs by one timestamp from run to run (see README).

| File | `.gcode` | `.gcode.3mf` members | G-code MD5 in the package |
|---|---|---|---|
| box-1t-pla | `2bdff02b3fbb91a830c149de5b85670d322cb21054fb4e863f5340c022840459` | `1b56b3f76ba837774f5bbdf3d2f10612a80e02d61ccc6794e559a9428553c9d9` | `E47DED0951E4E74D8BE088DABAAF8A36` |
| boxes-1t-pla | `de6bd3923d413937882f1b2dd660ff5f1e9a110d5cb1fe0ed2f6aa639d2b3aa3` | `85742d87c06a8d5954a768ce15d1e451c56c77018e2ea44d140d64594f7685d8` | `AB591304622BC5A65FD4F17519FDFB4A` |
| tower-1t-pla | `9ca82a9dd13e7a650a164dcff8b9f1edf59f579d1830fb6971351eb36c1877da` | `660d40d73ac2056f2c55a443ae4bb403ea18f74023578d793b97b14bc0fd8c3b` | `D81B23E61F4708538AF052B9D07CAE17` |
| plate-1t-pla | `f3e995e5c2c0c2dd20ae1872fa4fe843261c8d16fb87f75ed180105fe9a15085` | `b7cd08c239987813bd93276fec947bd0d8c90f6f33e67648c3bddceef967336b` | `B7BA7FB87B5086A574FE48BFB9B7D68F` |
| duo-2t-pla | `33aec41a2a42cffdc595edcf0fdde21e7f37f0f622dab875c5a1ea769ecbe3d9` | `30eb9dc27ba19a76a297c4edc5f9e4b9ea34c878cd0383e055b43c952eddaf5e` | `2D08950D3079FE34A79893BD226A9345` |
| quad-4t-pla | `a05d1534f4b20c2fbbf843679b618292e277b06b5112615595e82d8de70574c9` | `a3dc2c41649942362c56eb43596e42d157c32cd47d680b829559d4fb582f12a5` | `0DCC5AF0C9AC2FE8240DC52FF641A4F2` |
| duo-2t-pla-petg | `c45e28b491e68a22ed30fe561d4380cab8433fd06c3da6e438feb9cdf6d3a951` | `54ccead3b814964073d22809e9748dd16fc318b56dbcebabef9d31fe2dea80d7` | `DAB93209B8608DD9DDD6AD57E47AE6F0` |
| quad-4t-notower | `90abe0e1654b0d367491169269820048aef1b4089181db07ea1fde6ee3366e00` | `0b4726b955e274f998dfb8bf5e265d68d502af80b27adebff34a304da1e12b02` | `BC4D6FCA2AFA83984A05254BCA3057B0` |
| box-1t-pla-normalhop | `1b45f5a5f72af17b3502e947f7708c8479bdc19b8eba5590b07f973467c40353` | `c1a8a882d343153ebb27c5fbd62a06e1d98577b00287f1623926a3c29fa7d9ec` | `D09DAC81B934DF5EA34EE4633E165CF9` |
| long-4t-pla | `0810b1c726ee2cbf8e845b01226b8228f53d898d31ac6e97f811751692130db0` | `4d23494c254cbed8e6518ecdb53e7fe30839ab41e2e3ee478f2e6826bd65c47d` | `8DAD201691A698541287E4D6C9128B8F` |
| mini-1t-pla | `128b80586bdcd25a34ee1737714b0aa6776b3a81a83c709fc3e0e2b6e1638b71` | `3908a7ea5dc95581c72f77110a5bf469c5389f83f28a89b23d3373dbd11d1bbf` | `6DF28D069AA2566CABFA92F8E93B0A99` |
| mini-1t-pla-arc | `6df00c96330668c07f1eeb07c3edccf819c16979f6bd615e01dd2979856dddc8` | `bc07d62d6fbb7969ba707842954644426e1965aca4018ed3e5c7cc886a6e4412` | `C2D9CAB4BFED209CCBFF6541A030C1AB` |
| mini-1t-pla-012 | `e1b04f72a5cdb52630edbec394d184dc29fa8c5e472bebba86dc187a1bfa6f94` | `24ee0a884640a11bd149f3d9d8c44df3a1a274e9e45a1682bdfcecaab6c279c4` | `DFF2F556E60DBA65EDFECA1F3C62CA62` |
| mini-1t-pla-028 | `8079d66d1fc8d4a05f84a7de3135971c89ba4e7e8161e78eb867fcf94d2c9e4b` | `3352a218b315ee18b08399ab12abb570514f76b4c4eaf345e3abebc73af6e914` | `1AB2FA58D9E82F276C60162279109C17` |
| mini-1t-pla-ironing | `1ba791e9ae0ecb53ac7d535df3796da79aac7af1bd9844cf1a6ad3d76e204ad5` | `0f986449707daa8ef6b05e15f2715c63b1711cdf4c440c3a0d8e98d4792bfaa6` | `7FB4BAB52185912857A5AD719220C2BA` |
| mini-1t-pla-fuzzy | `2ebaaea8e4520f9c005ff3a394640038ab45c6f0081f2616bfa3aafac058e9ff` | `23958c647f1e52435e2df4cd03d10fc434b60cd952a14ea87b46051b48f9e90f` | `30DDDA7F589CD76884F60F53812CBB39` |
| cup-1t-pla-vase | `90178e081e7d04b2e57e38ddef0c1d290344f365ec584d10457ad0557d1ac570` | `aa7c3dba73935c2517b01159fa68a269765d6775581187e307077abcf7a00cfe` | `C00D07998CE4E458E2C593070DC53534` |
| pair-1t-pla-byobject | `bf2bf9376f4b6eea3f013f76475af6f892db3799ae7aa6fda25c1371d0d1083a` | `0bbbf98ed0067a46bcf0923ff3ed2969cee3956e7a187b2c0c0ad0ca8574f034` | `71A75828A7DB60436E186E164F347F8C` |
| mini-1t-pla-timelapse | `1a2a715a0643b0679d257293578c611fc9ca84742535c5627c9f95403b8f8534` | `4ebb9aa4699b278238371101332ef12b6d38fd52b2a04ab84bd670a9f25061b7` | `BB6C637664316AA51E35F762E7EF95E4` |
| tee-2t-pla-tree | `70852ebdd2e06161579a13a030c6ef7f51793f99b0ed4301515799d778da9991` | `bc0501edae3ea8a7900123e975df376dcad48c4e3f4fb89268bb365875668b3d` | `B7225BDB813DED0D93879382188E7EAD` |
| mini-1t-abs | `4f6e22e3fdd84046cac762cb466b5c595e750c6d09fc00ae24e33334baa148b3` | `b00ed2541bbd1e8ec9acd8a3cbccae20b26bde71cd526b666612ac36c607bb0f` | `AFF0F77194481A5874383C7798B1CE24` |
| mini-1t-tpu | `5b0f6434459470cec3cd239bdc37b40a717f26cda7c10c1ee876d845f8f32882` | `ef7bf81416614a69ecf7c0bc4c5d03f8a7e7f4c6d97e53dcf0d2b4929fcaeba1` | `FDD78C1E531A3AEED6477C8DB4CB172F` |
| mini-1t-asa | `49ab69e46551b2173fb5ea6857d421ee0157fbe3762c074da9476a471920ab2f` | `a54ff0e8285b41c6b875859183f1d32a82f9f642a290f6f19f949975714bcc71` | `C51C9DEDE73FB3DABAEB1AE55FD95B6F` |
| mini-1t-pla-hq | `b6ad89baf845629d85533946175e3a002d04b2747e73ca8defef6d3bd65d62dc` | `b6e6a9cf2ad977f6d9c6a86ca0de827fe7881f36b0fc8f2f55c4f56cf1853bdf` | `09DDF8CECAEFE97D23BBEAC494812B04` |
| mini-1t-pla-06nozzle | `6535d69fa977a27ebec82a5a0a15c207126db30a0fb5607078f18ad070f46b6d` | `d236b6f453fcffe6ffb74ba1932072ce5d73028e57048674e03a9a7545f572b0` | `697EA3D72C8B58C9F81AAED3EFC772C3` |
| pair-2t-pla-2plates | only in the package | `a783f6729c7700c1c81aa759b093d4b6611ff2aefa68cc4704ed4352bbfa96df` | `3B27A1318E17F65769FA9EF9AA81652B`, `DEB5B3088B30FDDE6EF96BB42E54D72F` |

Not the same bytes on the next run, so these rows describe the last run only:

- **mini-1t-pla-fuzzy**: fuzzy skin moves each wall point by a random amount, and the slicer draws new numbers on every run.

## Presets

- **box-1t-pla**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle
- **boxes-1t-pla**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle
- **tower-1t-pla**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle
- **plate-1t-pla**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle
- **duo-2t-pla**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle; T1 Snapmaker PLA Basic @U1 0.4 nozzle
- **quad-4t-pla**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle; T1 Snapmaker PLA Basic @U1 0.4 nozzle; T2 Snapmaker PLA Basic @U1 0.4 nozzle; T3 Snapmaker PLA Basic @U1 0.4 nozzle
- **duo-2t-pla-petg**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle; T1 Snapmaker PETG @U1 0.4 nozzle
- **quad-4t-notower**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle; T1 Snapmaker PLA Basic @U1 0.4 nozzle; T2 Snapmaker PLA Basic @U1 0.4 nozzle; T3 Snapmaker PLA Basic @U1 0.4 nozzle
- **box-1t-pla-normalhop**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle
- **long-4t-pla**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle; T1 Snapmaker PLA Basic @U1 0.4 nozzle; T2 Snapmaker PLA Basic @U1 0.4 nozzle; T3 Snapmaker PLA Basic @U1 0.4 nozzle
- **mini-1t-pla**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle
- **mini-1t-pla-arc**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle
- **mini-1t-pla-012**: 0.12mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle
- **mini-1t-pla-028**: 0.28mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle
- **mini-1t-pla-ironing**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle
- **mini-1t-pla-fuzzy**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle
- **cup-1t-pla-vase**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle
- **pair-1t-pla-byobject**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle
- **mini-1t-pla-timelapse**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle
- **tee-2t-pla-tree**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle; T1 Snapmaker Support For PLA @U1 0.4 nozzle
- **mini-1t-abs**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker ABS @U1 0.4 nozzle
- **mini-1t-tpu**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker TPU 95A HF @U1 0.4 nozzle
- **mini-1t-asa**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker ASA @U1 0.4 nozzle
- **mini-1t-pla-hq**: 0.20mm High Quality @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle
- **mini-1t-pla-06nozzle**: Snapmaker U1 (0.6 nozzle); 0.30mm Standard @Snapmaker U1 (0.6 nozzle); T0 Snapmaker PLA Matte @U1 0.6 nozzle
- **pair-2t-pla-2plates**: 0.20mm Standard @Snapmaker U1 (0.4 nozzle); T0 Snapmaker PLA Basic @U1 0.4 nozzle; T1 Snapmaker PLA Basic @U1 0.4 nozzle
