# Security

## Report a problem

Privately, through GitHub: [report a vulnerability](https://github.com/cosmoh8sgrass/u1-hush/security/advisories/new). Only the maintainers can read it. Please do not open a public issue for something that could be used against other owners.

Say what somebody could do with it, and how to see it happen. A small file or a few commands are enough.

The latest release and the website are kept up to date. Older versions are not fixed; the fix comes with a new one.

**Replace 0.2.0.** Its stand-alone programs read `bunfig.toml` and `.env` in the folder they are started in, and run a script that the first one names. A folder with such a file next to a print could run a stranger's code. Fixed in 0.4.0. The website was not affected.

## A quiet file that could harm a printer

That is not a secret, and other owners should know. Stop using the file, and [open an issue](https://github.com/cosmoh8sgrass/u1-hush/issues/new?template=fault.yml) at once. Examples: a move faster than it was sliced, a heater that stays on, a toolhead that crashes.

## What Hush does with your files, your network and your printer

A fault is anything that breaks one of these.

| Part | What it may do |
|---|---|
| The website | Reads your print inside the browser. It connects only to its own site (`connect-src 'self'`), and there is no server code that could take a file. No analytics, no cookies. |
| The noise meter | Turns sound into levels on the phone and drops the sound. Nothing is sent. |
| `hush` | Reads and writes the files you name. It asks GitHub for a newer version only when you type `hush version --check`. |
| `hush send`, `hush night`, `hush on` and `off` | Talk to the one printer address you give, over plain http in your own network, as Fluidd does. `hush send` never starts a print. |
| `hush ui` | Answers this computer only (`127.0.0.1`), unless you start it with `--lan`. |
| `hush relay` | Answers this computer only, unless you start it with `--lan`. It turns away requests from web pages. |
| `hush.cfg` on the printer | Lowers limits and never raises one above what the print asked for. It keeps a copy of `printer.cfg` and puts it back if Klipper refuses the change. |

A U1 trusts every device in the home network, with or without Hush. That is Snapmaker's setting, not something Hush can change.

## Check a download

The programs are not signed by a developer account. Each release has a `SHA256SUMS` file: `sha256sum -c SHA256SUMS --ignore-missing`. They are built on GitHub from the tagged source, by [this workflow](.github/workflows/release.yml).
