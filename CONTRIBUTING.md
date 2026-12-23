# Helping with Hush

## If you have a U1

This helps most, and needs no code. Nobody on the project has the printer.

1. **Measure it.** [The test print](https://u1-hush.cosmocodm2518.workers.dev/#/test) takes 28 minutes and 8 g of PLA, your phone listens, and the result is one paste into [this form](https://github.com/cosmoh8sgrass/u1-hush/issues/new?template=noise-result.yml). "No clear difference" helps as much as a big number. The levels are guesses until measurements come in.
2. **Try what nobody has tried.** Every one of these has been checked in Snapmaker's firmware on a PC and never on a printer. Tell us how it went, also when it just worked:
   - a quiet file from start to end, and one with quiet hours
   - `hush send` to your printer
   - `hush night`, and the first night after it ([a ten-minute test](firmware/README.md#ten-minute-owner-test) comes first)
   - the noise meter on an iPhone
   - the time left on the touchscreen during a quiet print
3. **Report what went wrong.** [Help](docs/HELP.md) first, then [the form for a fault](https://github.com/cosmoh8sgrass/u1-hush/issues/new?template=fault.yml).

## If you write code

You need Node 20 or newer, pnpm and [Bun](https://bun.sh) 1.3. Docker only for what runs Snapmaker's firmware.

```
pnpm install
pnpm -r run typecheck
pnpm -r run test
pnpm --filter @u1-hush/web dev        # the site, on your computer
```

| To check | Run | Needs |
|---|---|---|
| One package | `pnpm --filter @u1-hush/core test` | |
| Quiet files in Snapmaker's firmware, about four minutes | `bash verify/matrix.sh` | Docker |
| One file of yours in the firmware | `verify/verify.sh my-print.gcode` | Docker |
| Files nobody sliced | the command in [ARCHITECTURE.md](docs/ARCHITECTURE.md#files-nobody-sliced) | |
| Night hours on a live printer without a machine | `pnpm --filter @u1-hush/printer test:live` | Docker |
| The macros | [firmware/README.md](firmware/README.md#running-the-tests) | Docker |

Where things are: [ARCHITECTURE.md](docs/ARCHITECTURE.md#packages).

### What a change has to keep

- **Safe first.** Hush only lowers limits. No change may let a move run faster or harder than the slicer or the firmware asked for. `checkInvariants` in `packages/core` holds every file to that.
- **`undo` gives the sliced file back byte for byte.** Always.
- **Nothing invented.** A firmware command, limit or behaviour comes from the firmware's source, and the code names the file. If you do not know, write that you do not know.
- **No sound claims without a measurement.** No decibels, no "half as loud".
- **A print file never leaves the browser.** The site has no server and connects only to itself.
- **A test that would fail without your change.** No test is skipped or loosened to make a change pass.
- **As few dependencies as possible.** `packages/sim` has none.

### Style

TypeScript, strict, no `any`. Small modules and plain names. Comments say why, never what. Files can be 100 MB, so the engine reads bytes and never splits a print into lines of text. On the site, colours and sizes come from `apps/web/src/styles/tokens.css`, and a change has to work on a phone, with the keyboard, in light and dark, and with reduced motion. Words are short and plain English.

### Pull requests

One thing per pull request. Say what an owner gets from it, how you tested it, and what you did not test. Pictures before and after for anything you can see.

## If you speak another language

The start page, the page that quiets a file, the one that follows a print and the test prints are in English, German and Chinese. The texts are in [`apps/web/src/i18n`](apps/web/src/i18n): the start page's in its own folder, those of the other pages in `tool/`, `follow/` and `test/`, what they share in `common/`, numbers and times in `formats/`. A text that is missing does not compile. To add a language, copy the six files named `de`, translate them, and add the language to `LANGUAGES` and `load` in `language.ts`. A correction to a sentence that sounds wrong is just as welcome. The names Evening, Night and Silent stay, because they are the same on the printer and in the file.

## Licence

By contributing you agree that your work is under [GPL-3.0-or-later](LICENSE), like the rest.
