# Media

- `hush-demo.mp4`: 1280 × 720, 25 fps, 67 s, with sound.
- `replay.gif`: the first 16 seconds of its replay, which play by themselves in a README or a forum post.

| Part of the video | Length | What it is |
|---|---:|---|
| Title, the problem | 3 s + 6 s | `cards.html` |
| Replay with sound: as sliced, then Night | 16 s + 13 s | The site's own player at every frame, with the site's own `motorSound`: tones worked out from the planned motor steps, not a recording |
| The result page | 10 s | The four-colour sample at Night, photographed from the site |
| Evidence, one print and one tap, try it | 6 s + 8 s + 5 s | `cards.html`; the phone shows the real meter page waiting for the tap, in a browser with a simulated microphone |

No U1 has been measured with Hush yet, and nothing in the video says otherwise.

Rebuild both files (needs Chrome and ffmpeg):

```
pnpm --filter @u1-hush/web build
bun docs/media/make-video.ts --work <empty folder>
```
