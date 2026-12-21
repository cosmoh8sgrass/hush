# Media

`hush-demo.mp4` (1280 × 720, 25 fps, 101 s, no sound): five title cards around a recorded tour of the web app with captions.

| Part | Length | Source |
|---|---|---|
| Title, the problem | 4 s + 7 s | `cards.html#intro`, `cards.html#problem` |
| Tour of the web app with the four-colour sample at Night | 68 s | Screen recording of the live site, captioned with ffmpeg `drawtext` |
| Why slower is quieter, evidence, help measure it | 8 s + 7 s + 7 s | `cards.html#physics`, `#evidence`, `#measure` |

The meter in the tour shows the built-in sample, which is simulated data and says so on screen and in the caption. No U1 has been measured with Hush yet.

## Rebuilding it

1. Open `cards.html#<card>` in Chrome at a 1280 × 720 viewport (device scale 1.5) and save a screenshot of each card as `<card>.png`.
2. Each card becomes a clip with a 0.4 s fade in and out (`intro` 4 s, `problem` 7 s, `physics` 8 s, `evidence` 7 s, `measure` 7 s):

   ```
   ffmpeg -loop 1 -t 7 -i problem.png -vf "scale=1280:720:flags=lanczos,fade=t=in:st=0:d=0.4,fade=t=out:st=6.6:d=0.4,format=yuv420p" -r 25 -c:v libx264 -crf 18 card_problem.mp4
   ```

3. The tour gets a caption bar (`drawbox` at the bottom, `drawtext` with Segoe UI Bold, 27 px) with these captions:

   | Seconds | Caption |
   |---|---|
   | 0–6 | Runs in the browser. Your print file never leaves it. |
   | 6–12 | Drop a sliced file or pick a sample, then choose a level and your quiet hours |
   | 12–18 | Before you print: the time it adds, and every limit it lowers |
   | 18–24 | What it could not change is listed too |
   | 24–42 | Where the time goes, what changed, and any warnings |
   | 42–48 | A/B test mode: one print switches between normal and quiet blocks |
   | 48–68 | Meter sample: SIMULATED data, labelled as such. No U1 has been measured yet. |

4. Join intro, problem, tour, physics, evidence, measure with the `concat` filter and encode with `-c:v libx264 -crf 30 -preset slow -tune stillimage -movflags +faststart`, which keeps the file under 3 MB for forum upload limits.
