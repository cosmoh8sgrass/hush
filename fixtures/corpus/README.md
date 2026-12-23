# Sample print files

Sliced files for the Snapmaker U1 that the tests and the CI run on. They are byte-exact output of
Snapmaker Orca 2.4.3 with the stock U1 profiles, sliced headless by `tools/slice` from the models that
`tools/slice/models/make_models.py` generates. Nothing here comes from someone else's print.

| File | Toolheads | Filament | Notes |
|---|---|---|---|
| `box-1t-pla.gcode`, `.gcode.3mf` | 1 | PLA | 40 mm box, 130 layers, spiral Z-hop |
| `box-1t-pla-normalhop.gcode` | 1 | PLA | same box with a straight Z-hop |
| `duo-2t-pla-petg.gcode` | 2 | PLA + PETG | two materials, prime tower |
| `quad-4t-pla.gcode`, `.gcode.3mf` | 4 | PLA | four colours, 120 tool changes, prime tower |

`../orcaslicer` has two of these prints sliced with OrcaSlicer 2.5.4 and its own U1 profiles, which writes some
things another way: a value for each toolhead, and other preset names. `tools/slice/orcaslicer.Dockerfile` and
`orcaslicer-jobs.json` make them again.

`../settings` has the box sliced once more with two settings changed, concentric solid infill and infill combination
(`tools/slice/pair-jobs.json`).

`tools/slice/CORPUS.md` lists the exact slicer settings and how to slice them again. A larger set is
made the same way into `corpus/`, which git ignores.

Git must not change a byte of these (`*.gcode -text` in `.gitattributes`): a `.gcode.3mf` stores an MD5 of
its G-code, and the tests compare output byte for byte.
