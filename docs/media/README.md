# Media

- `hush-demo.mp4`: 1280 × 720, 25 fps, 78 s, with sound.
- `replay.gif`: the first 16 seconds of its replay, which play by themselves in a README or a forum post.
- `../images/cover.png`, `result.png` (also `result-de.png` and `result-zh.png`), `meter-sample.png`, and the site's link preview `apps/web/public/og.png`.
- `../../apps/web/src/pages/home/product/`: what the start page shows of Hush in use. Photographs of the product, not drawings: the printer page talks to Snapmaker's firmware, live in Docker, and `terminal.json` is what `hush watch` printed.

| Part of the video | Length | What it is |
|---|---:|---|
| Title, the problem | 5 s + 6 s | `cards.html`. Every hill is one layer of the four-colour sample, as high as its planned speed: the same landscape as on the site |
| Replay with sound: as sliced, then Night | 17 s + 13 s | The site's own player at every frame, with the site's own `motorSound`: tones worked out from the planned motor steps, not a recording |
| The tool | 12 s | The site with the four-colour sample: quiet hours on, their start dragged, another level picked. The page's clock is stopped at 21:18 |
| On the printer | 6 s | The page of `hush ui` as the start page shows it, connected to Snapmaker's firmware in Docker |
| Evidence, one print and one tap, try it | 6 s + 8 s + 5 s | `cards.html`; the phone shows the real meter page waiting for the tap, in a browser with a simulated microphone |

No U1 has been measured with Hush yet, and nothing in the video says otherwise.

Rebuild (needs Chrome, and ffmpeg for the video). The link preview is part of the site, so the pictures come before the site's last build:

```
pnpm --filter @u1-hush/web build
bun docs/media/make-pictures.ts --work <empty folder>
bun docs/media/make-video.ts --work <another empty folder>
bun docs/media/make-product.ts --work <a third one>     # needs Docker and the image that `pnpm test:live` in packages/printer builds
```
