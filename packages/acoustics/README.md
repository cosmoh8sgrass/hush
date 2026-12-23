# @u1-hush/acoustics

Measurement code for the Hush noise meter: turn a phone into an instrument that can say, with an error bar, how much quieter a print is in quiet mode than in normal mode.

It answers one question well: **by how many decibels did the level at the phone change between the normal and the quiet parts of one print?** It does not measure sound pressure level, and it says so wherever a number is shown.

- Zero runtime dependencies. The FFT, the filters and the statistics are in this package.
- Everything except `src/capture.ts` is pure and runs in Node, Bun or a browser.
- **Raw audio is never stored and never uploaded.** Samples are reduced to level values as they arrive and then dropped. See [Privacy](#privacy).

## Contents

- [How the measurement works](#how-the-measurement-works)
- [Using it](#using-it)
- [What the numbers mean](#what-the-numbers-mean)
- [The A/B analysis](#the-ab-analysis)
- [How to read a result](#how-to-read-a-result)
- [One tap](#one-tap)
- [Is the phone in the right place?](#is-the-phone-in-the-right-place)
- [Does the phone hear right?](#does-the-phone-hear-right)
- [The quick test](#the-quick-test)
- [The speed check](#the-speed-check)
- [The night log](#the-night-log)
- [What kind of sound](#what-kind-of-sound)
- [The picture to share](#the-picture-to-share)
- [The text to post](#the-text-to-post)
- [Two measurements side by side](#two-measurements-side-by-side)
- [Measured accuracy](#measured-accuracy)
- [Limits](#limits)
- [Privacy](#privacy)
- [Files](#files)
- [Demo page](#demo-page)
- [Tests](#tests)
- [API summary](#api-summary)

## How the measurement works

Hush makes one print file in which blocks of layers alternate between normal and quiet settings. The phone records the whole print from one fixed spot. The owner taps when the first layer starts, so the meter knows when each block printed, and the normal blocks are compared with the quiet blocks next to them.

Interleaving is the point. Normal and quiet blocks are minutes apart, in the same room, on the same phone, at the same distance, with the same microphone gain. Whatever the phone gets wrong, it gets wrong the same way in both, so it cancels in the difference. Two separate recordings on two evenings do not have that property (`compareTwoRecordings` exists for them, and never gives full confidence without a background level).

## Using it

```ts
import { MeterSession, acquireCheck, analyzeAB, decodePlan, summarise, exportRecording } from '@u1-hush/acoustics';

// 1. Five-second self-test. Call from a tap: browsers only open audio on a user gesture.
const check = await acquireCheck();
console.log(check.verdict); // "Ready: 48 kHz, microphone processing off, level -52.3 dBFS(A), no clipping."

// 2. Record the print.
const plan = decodePlan(planTextFromTheHushPage);
const session = new MeterSession({ plan });
session.on('level', ({ db }) => showLevel(db)); // every 125 ms
session.on('spectrum', ({ bandsDb, tone }) => drawBars(bandsDb)); // every second
session.on('warning', ({ message }) => show(message));
const info = await session.start(); // info.agcActive: false | true | 'unknown'
await session.requestWakeLock(); // phones stop the microphone when the screen locks
// … the owner taps when the first layer starts, and may tap again later:
const marks = [{ planSeconds: plan.firstLayerSeconds!, recordingSeconds: session.elapsedSeconds }];
// … with the printer idle, before the print starts:
session.setBackgroundFromLast(10);
// … when the print is done:
const recording = await session.stop();

// 3. Analyse.
recording.sync = marks;
const result = analyzeAB(recording, plan);
const { headline, lines, verdictLevel } = summarise(result);
// "Quiet blocks were 6.0 dB(A) lower (95 % interval 5.9 to 6.0, 11 block pairs)"

// 4. Keep or send the reduced data (about 60 bytes per second, no audio).
const json = exportRecording(recording);
```

The plan type is defined here and is all the analysis needs from the rest of Hush:

```ts
interface PlanTimeline {
  totalSeconds: number;
  segments: { quiet: boolean; level: string; start: number; end: number }[]; // seconds from print start
  switchedByHand?: boolean; // a record of a quick test, not a prediction
  progress?: { layer: number; start: number; toolChanges: number }[]; // for the night log: which layer when
}
```

`encodePlan(plan)` gives a short URL-safe text (167 characters for a 22-block plan, small enough for a QR code); `decodePlan` reads that, JSON, base64 of JSON, or a link with a `plan=` parameter.

## What the numbers mean

**dBFS(A)** is the A-weighted level relative to the phone's own digital full scale. A sine wave that just reaches full scale reads 0 dBFS (the AES17 convention), so real signals read negative. It is not dB SPL. To turn it into a sound pressure level you would need the sensitivity of that phone's microphone and the gain of its audio path, and neither is known. Two phones side by side will show different dBFS(A) for the same sound. What carries over from phone to phone is the **difference** between two levels measured by the same phone in the same session.

| Quantity | Definition used here |
| --- | --- |
| Fast level | LAeq over 125 ms frames. Frame *k* ends at sample `round((k+1) · 0.125 · fs)`, so frames stay on time at 44.1 kHz, where 125 ms is not a whole number of samples. |
| Leq | Energy average: `10·log10(mean(10^(L/10)))`. Never an average of decibel values. |
| L10, L50, L90 | Level exceeded 10 %, 50 % and 90 % of the time. L10 is the loud moments, L90 the quiet floor. |
| Background subtraction | `10·log10(10^(Ltotal/10) − 10^(Lbg/10))`, refused when the total is under 3 dB above the background, because there the result is mostly measurement error. |
| Spectrum | Welch average: 8192-point FFT, Hann window, 50 % overlap, bins scaled so they sum to the mean square of the signal. |
| Third-octave bands | 24 bands, 50 Hz to 10 kHz, base-10 centres `1000·10^(n/10)`, edges `fc·10^(±1/20)`. A bin that straddles an edge is split in proportion. Bands above Nyquist are reported as missing, not as a number. |
| Tone | A spectral peak whose power (5 bins, the Hann main lobe) is at least 8 dB above the noise that would fill the same 5 bins, taken as 5 times the median bin power within a sixth of an octave either side, the peak itself excluded (10 dB for the per-second tracker, whose spectra are noisier). Reported with frequency, level and prominence. This is a simple, documented criterion in the spirit of tone-to-noise ratio; it is not ISO 1996-2 or ECMA-74. |
| Impulse, or knock | A fast frame at least 6 dB above the median of the preceding 2 s that falls back by at least half of that rise (in dB) within 0.5 s, counted once, with 0.5 s before the next can count. Reported with time, peak level and rise. Clunks and thumps, not ticks shorter than a frame, and not a fan or a long move that starts and stays. |

### A-weighting filter

The filter is the IEC 61672 analogue prototype (double pole at 20.6 Hz, poles at 107.7 Hz and 737.9 Hz, double pole at 12 194 Hz, four zeros at 0 Hz) turned into three digital second-order sections. The low-frequency sections use the bilinear transform with pre-warping. The 12.2 kHz double pole lies above half of Nyquist at phone sample rates, where the bilinear transform bends the curve by several dB around 10 kHz, so that section is instead a squared first-order low-pass matched to the analogue magnitude at 0 Hz, at Nyquist and at one frequency in between, chosen per sample rate to minimise the worst deviation. Gain is set to exactly 0 dB at 1 kHz.

| Sample rate | Worst deviation from the analogue curve, 20 Hz to 12.5 kHz | At 4 kHz | At 10 kHz |
| --- | --- | --- | --- |
| 44.1 kHz | 0.23 dB | 0.13 dB | 0.11 dB |
| 48 kHz | 0.19 dB | 0.11 dB | 0.09 dB |

For scale, IEC 61672 class 1 allows ±1.0 dB at 4 kHz and +2.0/−3.0 dB at 10 kHz. `aWeightingDesignErrorDb(fs)` reports the figure for any rate. The filter is not the limit of this instrument; the microphone is.

## The A/B analysis

`analyzeAB(trace, plan, options)` works on the level trace alone.

1. **Reduce to one-second levels** (energy average of the fast frames).
2. **Set aside noise that is not the printer.** A second is discarded when it is more than `max(10 dB, 5 robust σ)` above the running median of the surrounding 61 s (shorter for plans with short blocks), together with its neighbours. A door, a voice or a dropped tool goes; a 6 dB block step never comes close. The rule does not look at the plan, so it cannot favour either condition. Its cost: a real printer event louder than 10 dB above its surroundings for a second or more is also left out of the level (knocks are counted apart, the loud ones too, see [what kind of sound](#what-kind-of-sound)). The number of seconds discarded is reported.
3. **Place the plan.** With `trace.sync`, the moments the owner marked, the time of every block is known: straight lines between the marks, their average pace beyond them, and the plan's own pace when there is one. Steps 4 and 5 are then skipped, because nothing was searched for. Marks that imply a pace outside the stretch range are refused (`marks-disagree`), and one mark with more than half an hour of print after it is a reservation (`single-mark`).

   Without marks, the plan is lined up by the sound. The printer does not start when the recording starts, and it does not run exactly at the planned pace. The model is `t = offset + stretch · p` (recording time `t`, plan time `p`), stretch from 0.9 to 1.15 by default. For a candidate alignment each block gets a mean level, leaving out a guard interval (default 8 s) after and before each switch, and each neighbouring normal/quiet pair gives a difference *d*. The score is `mean(d)·√n / √(var(d) + (2 dB)²)`, scaled by the share of the plan's pairs that the recording covers. A coarse grid (step one guard interval) finds the region; a fine stage with a 2 s guard and sub-frame block edges settles in the middle of the plateau where every switch sits inside the guard. Two details that matter and are easy to get wrong:
   - the fine stage scores a fixed set of blocks, so the fit is not rewarded for sliding a block that the recording cut short into view;
   - the outer quarter of the first and last block is left out of the search, because what comes before and after the print (usually a silent printer) would otherwise reward a fit that lets its last quiet block run on into the silence.
4. **Check that the fit means something.** The fitted pattern is subtracted from the trace and the whole search is run again on what is left. That second score is what this recording produces with no pattern in it: its own drift, its own noise, its own silent edges. The fit must score at least **twice** that (and the residual is never taken as less than 1) or the result is "no measurable difference". This is the step that stops the method from always finding something: a search over thousands of alignments will find a 1 dB "pattern" in pure noise.
5. **Check the direction.** The search is run for quiet-is-quieter and for quiet-is-louder. The expected direction is reported unless the other scores more than 10 % higher. If the two score within 30 % of each other, the block order is flagged as unconfirmed: the recording fits the plan nearly as well shifted by one block with the labels swapped.
6. **Compute the difference.** Every block is paired with each of its neighbours (21 pairs for 22 blocks) and the result is the mean of the pair differences. Pairing each block with both neighbours cancels any steady drift of the whole level. The pairs overlap, so the standard error uses the number of independent pairs (`floor(blocks/2)`, here 11): `SE = SD(pairs)/√n`, and the 95 % interval is Student's t with `n − 1` degrees of freedom. Block-to-block variation (different layers print different things) is what this interval is built from, which is why it is honest about a short test.

Also reported: Leq, L10/L50/L90 and their differences per condition; impulses per minute per condition (the switches themselves are excluded); how often a tone stood out; the long-term third-octave spectrum per condition and the bands with the largest reduction (among bands that carry sound, so a 30 dB drop in an inaudible band does not top the list); and the background level, given or taken from the recording before and after the print (which needs at least 20 s of it).

## How to read a result

`summarise(result)` gives a headline, supporting lines and one of three verdict levels.

| Verdict | Meaning |
| --- | --- |
| `good` | The plan was found in the recording, at least four independent block pairs were used, the whole 95 % interval is beyond 1 dB (about the smallest change most people hear), and none of the reservations below apply. |
| `weak` | A difference was measured, with at least one reservation. The reasons are listed in plain words. |
| `invalid` | No usable measurement: the recording is too short, or the plan could not be found in it. |

Reservations (`result.reasons`): `few-blocks`, `interval-includes-zero`, `below-audible`, `marginal-fit` (the fit only just passed), `order-unconfirmed`, `quiet-louder`, `near-background` (quiet blocks under 3 dB above the room), `clipping`, `agc-on`, `agc-suspected`, `many-outliers`, `marks-disagree`, `single-mark`, `phone-moved`, `step-wrong` (the phone failed the [speaker test](#does-the-phone-hear-right)).

Flags (`result.flags`): `aligned`, `enoughBlocks`, `aboveBackground` (`true`, `false` or `'unknown'`), `clipping`, `orderConfirmed`, `agcSuspected`, `quietLouder`.

`summarise` also splits `lines` into `notes` (what was measured) and `cautions` (why the result is weaker than a solid one).

**When a page may show a figure.** `judge(result, traces)` applies a stricter rule than the verdict levels, for a page that shows one number an owner will repeat. These reasons withhold the figure altogether: `too-short`, `not-aligned`, `few-blocks`, `order-unconfirmed`, `marginal-fit`, `marks-disagree`, `clipping`, `agc-on`, `agc-suspected`, `step-wrong`, `setup-differs`, and `gaps` (more than a tenth of a recording without audio). The result is `{ trust: 'solid' | 'reserved' | 'none', figure, blockers }`, with the figure stated as quiet minus normal (negative when quiet mode was quieter). A step of about 1 dB is always `marginal-fit` on a 22-block plan, so without a tap the meter page says "cannot tell" for it rather than showing a number. With a tap, an interval that includes zero is shown and called "no clear difference".

**Sharing a result.** There is no server. `shareResult` collects what is worth keeping (trust, reasons, difference and interval, block counts, levels, thumps per minute, duration, missing and clipped seconds, background, alignment, capture settings, platform, plan size, per-band difference, Hush version) and `encodeResult` packs it into a code of about 110 characters, `hr1~…`, made only of letters, digits, `-` and `_`, ending in a CRC-16. `decodeResult` finds the code in any pasted text, such as a whole forum post, and refuses a code that lost or changed a character. A result from a simulated recording keeps `capture.source: 'not-microphone'`.

Things worth knowing when reading the headline:

- **Without a tap, "no measurable difference" has two causes that the sound alone cannot tell apart:** quiet mode did nothing audible at the phone, or the recording is not of this plan. The text says so.
- **The interval is about this print on this phone in this spot.** It covers block-to-block variation. It does not cover a different model, a different room or a different microphone position.
- **Near the background, the figure understates the printer.** If the quiet blocks are close to the room noise, the room fills in what the printer stopped making. The corrected figure is shown only when the quiet blocks clear the background by 3 dB.
- **Loudness.** "10 dB is about half as loud" is a rule of thumb for mid-level, mid-frequency sound. The summary uses it, labelled as such, and only when the whole interval is above 1 dB.

## One tap

Why the meter asks for a tap. `bun packages/core/scripts/ab-study.ts` puts the real A/B plans of the three sample prints at Night through the real analysis and publication rule, 200 simulated recordings per row, with sound that is harder than the table in the next section: every layer has its own level (1.5 dB standard deviation), noise wanders by 2 dB inside a layer, heating takes 0.6 to 1.5 times the prediction, and taps are up to 6 s late.

| Print | Owner did | True difference | A figure is shown | Mean error | 95 % interval holds the truth | Says "quieter" |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| One colour, 18 min of printing, 11 blocks | nothing | 3 dB | 3 % | 1.00 dB | 80 % | 3 % |
| | tapped the first layer | 3 dB | 99 % | 0.55 dB | 96 % | 86 % |
| | tapped the first layer | none | 99 % | 0.54 dB | 97 % | 1 % |
| Two materials, 18 blocks | nothing | 3 dB | 5 % | 0.55 dB | 100 % | 5 % |
| | tapped the first layer | 3 dB | 100 % | 0.53 dB | 92 % | 99 % |
| | tapped the first layer | none | 100 % | 0.50 dB | 92 % | 3 % |
| Four colours, 19 blocks | nothing | 3 dB | 2 % | 0.72 dB | 67 % | 2 % |
| | tapped the first layer | 3 dB | 97 % | 0.52 dB | 94 % | 95 % |
| | tapped the first layer | none | 100 % | 0.44 dB | 97 % | 1 % |
| Four colours, pace up to 3 % off | tapped the first layer | 3 dB | 87 % | 1.09 dB | 62 % | 65 % |
| | tapped a late layer too | 3 dB | 100 % | 0.47 dB | 97 % | 100 % |

A pace that is off makes blocks blend and the figure too small, never too large on average; that is what the second tap is for. The noise figures in this study are assumptions, not measurements of a U1.

## Which level is enough?

A test print can try Evening, Night and Silent in turn. `compareLevels` holds every quiet block against the normal blocks next to it, takes the scatter from all levels together, because four blocks are too few to know it from, and names the first level that is quieter than normal printing and that no later one beats by 1 dB or more with 95 % certainty. The same study on the ready-made print, 24 blocks with 4 of each level, 200 simulated recordings per row, first layer tapped, pace up to 1 % off:

| Evening, Night, Silent take off | Right answer | Says Evening | Night | Silent | none is quieter | Mean error of a level | 95 % interval holds the truth |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 2, 5, 9 dB | Silent | 2 % | 22 % | 77 % | 0 % | 0.93 dB | 88 % |
| 2, 5, 5.5 dB | Night | 21 % | 73 % | 7 % | 0 % | 0.82 dB | 90 % |
| 4, 4.5, 5 dB | Evening | 86 % | 10 % | 4 % | 1 % | 0.80 dB | 90 % |
| 0, 0, 0 dB | none | 3 % | 2 % | 2 % | 93 % | 0.68 dB | 95 % |

One print is right about three times in four. The page therefore shows each level with its interval, and says when another print would narrow it down.

## Is the phone in the right place?

A measurement that went wrong should not take an hour to say so. The five-second check before it starts names what it finds, each with what to do:

| What it finds | From when | What the page says |
| --- | --- | --- |
| Nothing arrives | digital silence | Check the permission, the mute switch, other apps. Does not start |
| Too quiet | below −85 dBFS(A) | Take off the case, free the microphone, move closer. Does not start |
| Overloaded | any clipped sample | Move further from the printer. Does not start |
| Gain control on | the browser says so | It evens out loud and quiet: another browser or phone. Does not start |
| Little room for a knock | loudest instant within 12 dB of full scale | Move a little further away |
| Unsteady sound | loudest and quietest tenth more than 10 dB apart | Wait, if that was a voice, music or traffic |
| The phone shakes | motion sensor above 0.12 m/s² | Put it on something the printer does not stand on |
| Gain control or noise suppression unknown | the browser does not say | Offers the speaker test, below. Without it the result carries that reservation |
| The phone failed the speaker test | now or earlier, in this browser | Another browser or phone. Does not start |

"Does not start" is the page's advice; the owner can record anyway, and the result then says why it gives no figure.

**The room, once the print runs.** 45 s after the first layer was tapped, `aboveRoom` holds the usual level of the print against the quiet moments of the minute before it. Under 6 dB the page says that the difference will come out too small, while the owner can still do something about it.

**A phone that is moved.** From 1 m to 1.3 m a small source gets about 2 dB softer, and nothing in the sound tells that from a quiet mode. `StillnessWatch` reads the motion sensor: the phone was moved when it lies at another angle than before (4° or more) or was shaken for more than a second. A tap on the screen is neither. The recording then holds when it was moved (`moves`), and:

- the analysis leaves out the blocks in which it was moved, and compares no two blocks across a move. Blocks on either side still compare with their neighbours, so a move costs two or three pairs and not the measurement. The result carries the reservation `phone-moved`;
- the quick test goes back to an even number of stretches, so that all eight can still make the four pairs a figure needs;
- a night log leaves out moments in which the phone was in somebody's hand.

Android browsers give the motion sensor to a page without asking. An iPhone asks, so the page offers it as a choice after the check. Where there is none, the recording says nothing about moves, which is not the same as "not moved". The limits come from how large these motions are and from the precision browsers allow the sensor (0.1 m/s²); they have not been tried on real phones.

## Does the phone hear right?

The meter's one claim is a difference, and hidden gain control is the one thing that can quietly shrink it. Some browsers do not say whether it is on, and a fast one leaves no trace in the recording of a print. So the phone can be asked: it plays 28 seconds of noise through its own speaker, 4 s loud and 4 s soft in turns, exactly 12 dB apart, and listens (`stepTestSound`, `assessSteps`). Speaker, distance, room and microphone sensitivity are the same for both parts and cancel out. No printer is needed, so it is also the quickest thing to try.

| Answer | When | What follows |
| --- | --- | --- |
| `true` | 12 dB came back within 1.5 dB, and the levels held | The doubt about an unknown gain control becomes a note with the figure |
| `squeezed` | a smaller step, or loud and soft crept towards each other by more than 0.6 dB within a step | Gain control. No figure is shown from this phone (`step-wrong`) |
| `cleaned` | a larger step, or the noise faded by more than 0.6 dB | Noise suppression. No figure either |
| `too-soft`, `overloaded` | the soft part was less than 10 dB above the room, or samples clipped | No answer: change the volume and play it again |

On a simulated first-order gain control it finds one that evens out loud and quiet completely up to a time constant of 20 s, one half as strong up to 10 s, and one a quarter as strong up to 2 s. Slower ones pass; those are what the creep inside the blocks shows (`agc-suspected`, see [Limits](#limits)).

What it cannot do:

- it cannot tell the speaker's own limiter from the microphone's gain control. Both make the step smaller, so a phone may fail that would have measured well. The noise is 24 dB below full scale to keep the limiter out of it;
- it says nothing about how the microphone hears low notes: the noise lies between about 500 Hz and 4 kHz, where phone speakers work;
- a browser with echo cancellation takes its own sound out of the microphone. Then the phone does not hear itself and there is no answer;
- it has been tried in desktop Chrome with a loop from the page's sound to its microphone, clean and through a compressor. It has not been tried on a real phone.

The answer is kept on the phone, for the browser version that gave it, and goes into every recording made there (`stepTest`).

## The quick test

An A/B test print takes half an hour or more. An owner who can type into the printer's console can have an answer in about seven minutes, during a print that is running anyway: listen to normal printing, switch to quiet, listen, switch back, eight stretches in all. `planOfStretches(stretches, level)` turns the stretches into a plan and two marks, and `analyzeAB` compares each stretch with its neighbours exactly as it does the blocks of a test print. The plan carries `switchedByHand: true`, so the page, the summary and the result code all say what kind of test it was.

- **Two ways to switch.** With Hush's macros on the printer: `HUSH LEVEL=night` and `HUSH_OFF`. With nothing installed: `SET_VELOCITY_LIMIT VELOCITY=200` and `VELOCITY=500`. The second tests only the top speed, because the sliced file sets the acceleration again and again (see `firmware/README.md`, "Without installing anything"); the result then names the speed instead of a level.
- **8 s after each tap are left out.** The firmware finishes the moves it has already planned under the old limits first. `firmware/README.md` expects the change "within a few seconds"; how long it takes on a real U1 has not been measured.
- **Always eight stretches, never "until it looks clear".** Stopping when the figure looks good would make the interval mean less than it says. With fewer than four of each there is no figure.
- **It is about the part of the print that was running.** The interval covers how much stretches a minute apart differ. It does not cover other parts of the print, tool changes that did not happen in those minutes, or another model.

How well it works, from `bun scripts/quick-study.ts` (1000 simulated tests per row, each layer at its own level with 1.5 dB standard deviation, noise wandering by 2 dB; assumptions, not measurements of a U1):

| Layers | Each stretch | True difference | A figure is shown | Mean half-width of the interval | 95 % interval holds the truth | Says "quieter" |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 8 s | 30 s | 6 dB | 100 % | 3.0 dB | 96 % | 97 % |
| | 30 s | 3 dB | 100 % | 3.0 dB | 96 % | 50 % |
| | 30 s | none | 100 % | 3.0 dB | 96 % | 2 % |
| | 60 s | 3 dB | 99 % | 2.2 dB | 96 % | 75 % |
| 40 s | 30 s | 6 dB | 100 % | 3.5 dB | 97 % | 92 % |
| | 30 s | 3 dB | 100 % | 3.5 dB | 97 % | 40 % |
| | 60 s | 3 dB | 99 % | 2.9 dB | 97 % | 52 % |
| | 60 s | none | 99 % | 2.9 dB | 97 % | 2 % |

So a large change shows up in seven minutes, and a change of 3 dB is missed about half the time. Missing it reads "no clear difference", which is why the page says that a small difference can hide in a test this short and points to the A/B test print.

## The speed check

Which speeds are loud is a matter of the single printer: belts, rails and the panels around them ring at speeds of their own, and a slower move can be louder than a faster one. `speedCheckFile()` in `@u1-hush/core` makes a file of four minutes that drives the empty toolhead in squares over the middle of the plate, at 14 speeds from 60 to 500 mm/s and then at four accelerations, with 1.5 s of standing still after each. No filament, no heat, and no move that is faster or harder than a stock travel move. `readSpeedCheck(trace, plan)` reads the recording.

- **Nobody taps.** The recording is searched for the place where "moves" and "stands still" fit the schedule best, by correlation. The best of 600 made-up recordings of ordinary printing reached a fit of 0.39; the limit is 0.5; a clean recording fits at 0.8 to 1. While the check still runs, the schedule fits nearly as well one step too early, so a find has to lie 10 s behind the end of the recording.
- **Each step twice,** the second time in reverse order, so that a fan that slowly speeds up weighs on slow and fast moves alike. A noise from outside makes one of two runs louder and never quieter: where they differ by more than 4 dB, the quieter one counts and the step is marked as unsure.
- **Loud for its speed** is a speed that is at least 1.5 dB louder than a faster one.
- **The pick** is the fastest speed at least 10 dB below 500 mm/s, about half as loud. Where the room or the fans hide that, it is the fastest of the quietest, and there is none when nothing is 3 dB quieter. Never below 100 mm/s, because of what that costs in time.
- **What it finds goes into the file.** The button under the result opens the page with the pick as travel limit and the loud speeds as speeds to avoid (`avoidSpeeds` of a level in `@u1-hush/core`, `--avoid` on the command line): a move that would run between them runs at the slower end.
- **Nothing is advised** when gain control was on or the phone was moved while it ran.

**Did the mat help?** Two checks drive the same moves, so they can be held against each other: before and after a mat, a paver, other feet or grease. `contrastSpeedChecks(first, second)` takes the printer at rest off every step, by energy, so that a fan or a room that was louder in one of them does not count. A step that is less than 3 dB above rest in either check is left out. How sure the change is follows from the two runs of each step, which are the same move minutes apart. Over 1,500 simulated pairs with a true change of 3 dB the 95 % interval held it in 95 %; of 1,500 pairs without one, 4 % were called different. Each speed is judged too, more strictly because there are many: some speed was wrongly called different in 7 % of those pairs. What the arithmetic cannot see is a phone that was put back a little to the side, and the page says so.

The squares are planned as the firmware plans them: with Snapmaker's firmware code on a computer, every step began within a millionth of a second of the schedule. The check has not been run on a real U1. It hears the toolhead in the air: a print adds the extruder, the fans and the part.

## The night log

A phone by the bed writes down how loud the night is. `summariseNight(recording, plan?)` reads it in the morning:

- **Everything is given above the night's own quiet**, the level that the quietest tenth of the minutes stayed under. That is a difference between two levels of one phone in one place. The page never shows how loud the night was in decibels of sound pressure, because it does not know.
- **Minutes:** the average of each, its loudest eighth of a second, and its knocks. A minute that was less than half heard has no level.
- **Moments:** at most eight, loudest first. A moment stands at least 6 dB above the five minutes around it for a second, so a printer that is loud all night is a level and not a list of moments. The phone hears a level, not what made it: a car, a door and a voice count too, and the page says so.
- **What the print was doing then** (`moment.place`), when the recording has a plan and a mark. The link on Hush's result page brings both the plan and its `progress`: at most 40 points through which the layer number is interpolated, and the tool changes between them. The mark is a tap when the first layer starts, or the time typed in the morning, best with the time the print ended.
- **It says only as much as the clock allows.** A print can run up to 3 % off its predicted pace, so the place is given as a range of layers that widens with the distance to the nearest mark, and the level is named only when the whole range lies inside one. Six hours after a single tap that range is 11 minutes either way.
- **The first 60 s and the last 30 s are left out:** the owner putting the phone down and picking it up.
- **"How loud each part of the print was" is not a comparison.** Different parts print different layers. That is what the quick test and the A/B test print are for.

**A page that is closed.** The page saves what it heard every minute, and when it goes out of sight, in the browser's own database (`sliceRecording`, `joinRecordings`). When it is opened again it offers to show the unfinished log or to go on with it; the time between is a hole in the log, not silence. The A/B test saves its recording the same way.

**The screen has to stay on.** Phones stop the microphone when the screen locks, and a web page cannot change that. The page asks for a wake lock, says when the browser refuses it, warns when the phone is not charging (where the browser tells), and can turn itself black.

## What kind of sound

An owner who knows what is left in quiet mode knows which setting to try next. `soundKinds(trace)` splits the A-weighted energy of a recording into three kinds, by how the sound behaves in time, and `kindsOfConditions(trace, abResult)` does it for the normal and the quiet seconds of a test:

| Kind | Rule | What makes it on a U1 | What Hush does about it |
| --- | --- | --- | --- |
| Steady | In each third-octave band, the level that 95 % of the seconds stay above, corrected for how much a perfectly steady noise scatters in a band that narrow | Fans, and the room | Limits for the auxiliary fan and the top cover's fan. The hotend, mainboard and power supply fans are out of its reach |
| Knocks | The energy of every knock above the level it stands on | Z-hops (Snapmaker's own word is thump), tools being docked | Z acceleration, dock speed |
| Movement | The rest | Motors, belts, and the panels they shake | Speed, acceleration, corner speed |

It also gives the pitch: the range that eight in ten of the prominent tones fell into. The U1's X and Y motors make 5 full steps per mm of belt ([why quieter](../../docs/WHY-QUIETER.md#1-speed-sets-the-pitch)), so `speedsOfTone` can say at which head speeds they step at that rate. If the tone moves down with the speed limit it can be theirs. If it stays where it was, it is not from the moves.

How close the split comes, on made-up printers whose parts are known (`bun scripts/kinds-study.ts`; `printerSound` builds them from how such a printer moves, not from a recording of one):

| Made-up printer | Fan: true, heard as steady | Motors: true, heard as movement | Knocks: true, heard |
| --- | ---: | ---: | ---: |
| A fan alone | 100 %, 100 % | 0 %, 0 % | 0 %, 0 % |
| Fast motors over a soft fan | 7 %, 15 % | 93 %, 85 % | 0 %, 0 % |
| Slow motors under a fan | 85 %, 87 % | 15 %, 13 % | 0 %, 0 % |
| Knocks over soft motors | 1 %, 1 % | 0 %, 4 % | 99 %, 95 % |
| All three | 18 %, 19 % | 13 %, 15 % | 70 %, 66 % |
| Motors that never stop | 56 %, 73 % | 44 %, 27 % | 0 %, 0 % |

**What it cannot tell apart:**

- **A fan from a motor that hardly ever stops.** The last row shows it. Steady sound is therefore the most the fans can be, not what they are.
- **A fan from the room.** A fridge or a street is steady too. The room measured with the printer idle tells how much of it that is.
- **A motor from what it shakes.** A belt or a panel that hums along starts, stops and changes pitch with the motor.
- **A Z-hop from a tool being docked, or from a door.** All three are knocks. A fast move shorter than half a second can count as one as well.

The shares carry no interval, and the page says so. They are there to choose what to try next, and the quick test then shows whether it helped.

### Knocks

`compareKnocks(trace, abResult)` counts knocks a minute in every block and compares neighbouring blocks, as the level is compared, with a 95 % interval. In 300 simulated tests per case (random knocks, blocks that differ in how many they have) that interval held the truth in 95 to 98 %, and "fewer" was said for no change in 1 to 4 %.

- **Two counts.** A knock is found by how far it stands above the sound around it, and in quiet mode there is less sound around it: the same knock can go unnoticed at full speed and stand out at Night. The second count holds both to one line, the loudness from which a knock stands out in normal printing.
- **Fewer than ten knocks in the whole test compare nothing**, and the page says so.
- **Fewer a minute is not softer.** Quiet mode prints slower, so there are fewer Z-hops and tool changes in a minute even if every knock is the same. The page says that, and gives the change of the typical knock's level next to it, without an interval.
- **Loud knocks are not in the figure.** A knock that lifts a whole second 10 dB above its minute is set aside by the outlier rule. It is counted here all the same.
- While the meter listens, `KnockCounter` shows the knocks of the last minute.

## The picture to share

The page draws a result, or a night, as a PNG of 1080 px width, on the device (`apps/web/src/meter/picture.ts` decides what is in it, `drawPicture.ts` draws it). A picture is passed on without the page around it, so whatever limits the figure is in the picture too:

- the figure with its 95 % interval, on an axis that always shows zero;
- how it was measured, and every reservation the page lists;
- what the owner said about it: where the phone was, top cover, firmware, vibration compensation, phone, notes;
- **Not controlled**: what this kind of measurement leaves open, and which of those questions the owner did not answer;
- that the phone is not calibrated, and the result code, so that a reader can check the figure.

"Cannot tell" has no number and no axis. A simulated recording says so across the top.

## The text to post

"Copy result" puts the figure, its interval, the settings, what the owner said about the measurement, what was not said and the result code into one text (`apps/web/src/meter/send.ts`). The page shows the text before it is copied and says which field of the project's [noise result form](../../.github/ISSUE_TEMPLATE/noise-result.yml) it belongs in. The link opens the form empty: an address with the result in it would already have sent it. A night log has a text of its own, without a code.

What is posted is answered and collected by a program: `scripts/results.ts`, run by [results.yml](../../.github/workflows/results.yml). It decodes the code, answers with what it says and how it compares with the others at that level, and writes all of them into one table. Posts are written by strangers, so it repeats nothing of their text, not even the name of the level inside the code. A simulated or damaged code stays out, and the same code counts once. A level gets a line of its own from three results on.

## Two measurements side by side

Finished measurements stay in the browser of that device, with what the owner said about them. Two of them can be compared, Night against Silent for example. The page then answers two questions, which are not equally firm:

- **Did one take away more than the other?** `contrastFigures` compares the two figures. Each is a difference inside one recording, so phone, spot and room have cancelled out. The two intervals are combined (their distances to the figures add up as squares), because two intervals that overlap do not prove "no difference". Two simulated prints of the same setting were called different in fewer than 6 of 100 cases, from 4 pairs to 20.
- **Was one louder?** `contrastLevels` compares the levels of the normal blocks, and of the quiet blocks. This is what shows the effect of a top cover, which is in neither figure. It contains everything that changed between the recordings. The page gives no answer when the phone, the browser or its microphone settings differ, or when the owner named two different spots, and otherwise says that it holds only for the same spot.

When more than one thing changed between the two, the page names them and says that it cannot tell which one made the change.

## Measured accuracy

This section is about finding the plan by sound alone, without a tap. From `bun scripts/accuracy.ts`: synthetic traces built from a plan with a known difference, random offset (−60 to 240 s) and stretch (0.92 to 1.12). Plans have 22 blocks of 90 to 240 s (about an hour) unless stated. "Realistic" noise is 2 dB of frame noise correlated over 5 s, plus a 1 dB random level offset per block, plus 3 dB per hour of drift.

| Case | Runs | Reported a difference | High confidence | Offset error rms / worst | Timing error at mid-print, rms | Difference error rms / worst | Interval held the truth |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 6 dB, 1 dB independent noise, 1 s frames | 200 | 100 % | 200 | 0.29 s / 1.05 s | 0.23 s | 0.04 dB / 0.10 dB | 96.0 % |
| same, 125 ms frames (capture format) | 100 | 100 % | 100 | 0.11 s / 0.33 s | 0.05 s | 0.01 dB / 0.04 dB | 96.0 % |
| 6 dB, realistic noise | 200 | 100 % | 180 | 1.3 s / 3.0 s | 0.83 s | 0.48 dB / 1.29 dB | 95.0 % |
| 3 dB, realistic noise | 200 | 94 % | 94 | 3.0 s / 20 s | 1.8 s | 0.47 dB / 1.29 dB | 95.7 % |
| 1 dB, 2 dB independent noise | 200 | 76 % | 0 | 3.4 s / 22 s | 1.8 s | 0.07 dB / 0.20 dB | 97.4 % |
| 6 dB, realistic noise, 10 blocks | 200 | 100 % | 166 | 3.7 s / 30 s | 1.2 s | 0.80 dB / 2.59 dB | 92.5 % |
| 6 dB, realistic, only the middle 60 % of the print recorded | 200 | 99 % | 83 | 11 s / 55 s | 1.7 s | 0.65 dB / 1.91 dB | 94.9 % |
| quiet blocks 3 dB **louder**, realistic | 200 | 94 % | 0 | 12 s / 164 s | 9.5 s | 0.59 dB / 5.06 dB | 95.7 % |
| **no difference**, 1 dB independent noise | 400 | **0 %** | 0 | | | | |
| **no difference**, realistic noise | 400 | **0.8 %** | 0 | | | | |
| **no difference**, realistic noise, 10 blocks | 400 | **3.3 %** | 0 | | | | |

How to read the table:

- With realistic noise the difference error is mostly not the method's: the generator gives every block its own 1 dB offset, so the blocks really do differ from the nominal figure. The interval is built from that scatter and holds the truth about 95 % of the time, as it should.
- An offset and a stretch error trade against each other, so the offset column alone overstates the timing error. The mid-print column is the error that matters, and it stays well inside the 8 s guard.
- When nothing was there, the analysis reported a difference in 0 to 3.3 % of runs, and in none of 1200 with high confidence. Short plans are the weak spot: with 10 blocks, chance alone lines up a pattern of around 2 dB (2.6 dB at worst) about once in thirty tries. It comes out flagged `weak`.
- When the quiet blocks were in fact louder, one run in 200 got the direction wrong, and none is ever given high confidence.

**These figures bound what the arithmetic can do, not what a phone can do.** Synthetic traces are the method's best case: the timing really is one offset and one stretch, and the noise really is what the generator says. No measurement of a real printer went into this table.

Unit-level accuracy (see the tests): a full-scale 1 kHz sine reads 0 dBFS(A) within 0.02 dB at 44.1 and 48 kHz; halving the amplitude lowers it by 6.02 dB; two uncorrelated equal sources read 3.01 dB above one (within 0.05 dB); band levels sum to the signal's mean square.

## Limits

**The microphone is not calibrated.** Absolute levels mean nothing outside the session. Only differences within one recording are reported as findings.

**Phone microphones are not flat.** Most roll off below 100 to 200 Hz, many have a resonance of several dB between 5 and 10 kHz, and some apply a fixed high-pass filter. An A-weighted difference is therefore weighted by the phone's own response as well. If quiet mode mostly removes low-frequency rumble, a phone will under-report the change. The band table shows where the change was, as that phone heard it.

**Automatic gain control can erase the result.** AGC turns quiet sound up and loud sound down, which is the opposite of what a meter needs. The session asks for `echoCancellation: false`, `noiseSuppression: false` and `autoGainControl: false`, reads back `track.getSettings()`, and exposes `agcActive` as `false`, `true` or `'unknown'`. What this can and cannot catch:

| Situation | What happens |
| --- | --- |
| Browser reports AGC on | Warning at once; any result is `weak` with reason `agc-on`. |
| Browser does not report it | `'unknown'`; the result carries a caution, unless the phone passed the [speaker test](#does-the-phone-hear-right). |
| Browser reports off, system applies slow gain control anyway | Inside each block the level creeps back towards the other condition. The analysis compares the first and last third of every block, and flags `agc-suspected` when blocks converge. |
| Fast gain control | The blocks are flattened before the guard interval ends. The result is "no measurable difference". Nothing in the trace distinguishes this from a quiet mode that does nothing, and the summary says that. The speaker test finds it. |

How that plays out on a simulated first-order gain control (true difference 6 dB, three runs per time constant):

| Time constant | Outcome |
| --- | --- |
| 3 s | "No measurable difference", not flagged as gain control |
| 10 s, 20 s | "No measurable difference"; flagged `agc-suspected` in 2 of 3 runs |
| 40 s | No figure given; flagged `agc-suspected` in 3 of 3 |
| 80 s | 4.6 dB reported, `weak`, flagged `agc-suspected` |
| 160 s | 5.5 dB reported, `weak`, flagged `agc-suspected` |
| 400 s | 5.9 dB reported, `good`, not flagged (0.1 dB low) |

So gain control makes the method under-report or give up; on this model it never produced a confident wrong figure. A real phone's gain control is not a first-order model, and a fast one is invisible in the recording of a print. Before a result of "no measurable difference" is believed, a phone whose browser did not confirm that gain control is off should pass the speaker test, or the print be repeated on a second phone.

**Noise suppression** is worse than AGC for this purpose: it is designed to remove steady noise such as fans and motors. It is requested off and reported the same way. iOS Safari and some Android builds route the microphone through voice processing regardless of what a web page asks.

**A neighbour's room.** The phone can lie in the next room instead, where somebody sleeps. The result then says how far normal and quiet printing stood above that room's own noise. If the phone cannot find the print there, the answer is "cannot tell", which is not the same as "cannot be heard": people pick a tone or a low hum out of noise that is louder than it, and phones hear little below 100 to 200 Hz.

**Placement.** The difference depends on where the phone is. Close to the printer (under about half a metre) the phone hears mostly the nearest source, and a small move changes the level by several dB; on the same table it also picks up vibration through the surface. Across the room it hears the room's reverberant level, which is closer to what a person hears, but nearer the background. Put the phone where the listener would be, off the printer's table, on something soft, and do not touch it during the print. A result is for that spot.

**Background noise.** A quiet block can only be measured down to the room. Within 3 dB of the background the analysis says so and stops correcting. A refrigerator, traffic or a computer fan that changes during the print adds scatter; the interleaved design turns a slow change into noise instead of bias, but a change that happens to coincide with the blocks is indistinguishable from the printer. Measure at a quiet time, and set the background level from ten seconds with the printer idle.

**Clipping.** Samples at or above 0.99 of full scale are counted. More than 1 % of clipped seconds lowers confidence, because clipping flattens the loud condition and shrinks the difference.

**One offset and one stretch.** Without marks, the alignment assumes the print ran at a steady pace. A pause (filament change, door opened, a long purge) shifts everything after it; the fit then covers one side of the pause, the other side shows as smeared blocks, and confidence drops or alignment fails. A gap in capture (phone locked, tab suspended) is handled: the trace stays on the wall clock and the missing time is left out. So are the many losses of a few hundredths of a second that a busy phone can have: together they would put the trace seconds behind, so once it is half a second behind, half a second is left out.

**Without a tap, the plan must have uneven blocks.** If all blocks are about the same length, the recording fits nearly as well shifted by one block with normal and quiet swapped, and the analysis cannot tell which blocks were the quiet ones from the sound. A spread of 90 to 150 s is not enough; 90 to 240 s is. `planAmbiguity(plan)` rates a plan before it is printed; `regular: true` means change it. Starting the meter before the print begins also removes the doubt, because the first block is then unmistakable.

**What changes with the block may not be only the quiet settings.** If each block is one layer, alternate layers differ in infill direction, and that alone changes the sound. Block boundaries must not line up with a layer pattern of period two: Hush's plans mix blocks of one, two and three layers when layers are long, and a test holds the share of odd and even layers equal in both conditions.

**Low-frequency resolution.** At 48 kHz an 8192-point FFT has 5.9 Hz bins. The 50 Hz band is about 11.5 Hz wide, two bins, so levels in the lowest bands scatter more than the rest, especially in per-second spectra. Phones hear little there anyway.

**Short events.** The fast frame is 125 ms. A click of a few milliseconds is spread over that frame and needs to be loud to register as an impulse.

**Two separate recordings.** `compareTwoRecordings` compares two recordings made at different times. Its interval covers only the variation inside each recording. Anything that changed in between (the phone moved, a window opened, a different gain) goes straight into the result. It refuses full confidence unless a background level is given and lies at least 10 dB below the quieter recording. Prefer the interleaved test.

**Not tested on hardware.** Everything above is verified on synthetic signals and in desktop Chrome with a simulated microphone. No real phone and no real printer were available. See [Tests](#tests) for the list.

## Privacy

Audio samples exist only in the page's memory and only for a fraction of a second: they arrive in chunks of 2048 samples, are reduced to levels, and the longest-lived copy is the 8192-sample window the FFT is working on (0.17 s at 48 kHz). The package has no code that stores, encodes or sends audio, and makes no network requests at all.

What a `Recording` holds, and so what `exportRecording` writes:

| Field | Content |
| --- | --- |
| `levels` | One A-weighted level per 125 ms, stored to 0.01 dB |
| `bands` | 24 third-octave levels per second, stored to 0.5 dB |
| `tones` | Per second: frequency (to 1 Hz) and prominence of the strongest tone, if any |
| `clippedSeconds`, `clippedSamples`, `peak`, `gaps` | Overload and interruptions |
| `sampleRate`, `requested`, `granted`, `agcActive`, `processor` | How the browser captured |
| `startedAt`, `backgroundDb`, `note`, `plan` | When, the idle level, the owner's free text, the plan |
| `sync`, `moves`, `stepTest` | Times the owner tapped, when the phone was moved, the answer of the speaker test |
| `userAgent` | The browser's user agent string. Leave it out with `includeUserAgent: false`. |

That is about 60 characters per second: 0.7 MB for a three-hour print, 1.7 MB for a night of eight hours. Speech cannot be reconstructed from eight level values and one 24-band spectrum per second. The data does show when the room was loud, so it is still the owner's to share or not. A night log shows when somebody was awake.

The meter page keeps recordings in the browser's own database on that device (IndexedDB, `hush-meter`), and nowhere else. Deleting the site's data deletes them, a private window may refuse to keep them, and some browsers delete the data of a site that was not opened for a while (Safari after seven days of use without a visit). Download what you want to keep.

## Files

A recording can be saved in two forms. They hold the same numbers, both open on the meter page again, and a test holds them to the same result.

**JSON** (`exportRecording`, `importRecording`): small, with the levels packed. An `about` part at the top says in words how to unpack every field without this package.

**CSV** (`recordingToCsv`, `recordingFromCsv`): one row per second. The lines at the top, which begin with `#`, describe the columns (in pandas: `read_csv(file, comment='#')`):

| Column | What it holds |
| --- | --- |
| `second` | Seconds since the recording began |
| `time_utc` | Clock time of that second, in UTC |
| `printing` | What the plan had printing then: normal, or the name of the quiet level. Empty without a plan and a marked time |
| `level_dba` | Mean level of the second, dBFS(A) |
| `loudest_dba` | The loudest eighth of the second, dBFS(A) |
| `knocks` | Knocks that began in this second |
| `tone_hz`, `tone_db` | Pitch of the tone that stood out most, and how far it stood above the noise around it. Empty when none did |
| `overloaded` | 1 when the sound was too loud for the microphone |
| `dba_1` to `dba_8` | The eight eighths of the second, dBFS(A). Empty when the phone did not listen |
| `hz_50` to `hz_10000` | Third-octave levels, dBFS without weighting |

The line `# settings` carries what a table has no place for (start time, microphone settings, plan, marks), packed into one word so that a spreadsheet can save the file without breaking it. A table that lost a row, or whose numbers a spreadsheet rewrote with decimal commas, is refused with the reason instead of read wrongly.

## Demo page

`demo/` is one HTML file and one TypeScript entry, no framework. It runs the self-test, shows the live level and spectrum, records, takes a pasted plan or a built-in one, and shows the result with the fitted plan drawn over the trace. It can save and reload recordings.

```sh
pnpm exec vite demo            # serve on http://localhost:5173 (stop it with Ctrl+C)
bun build demo/index.html --outdir /some/folder   # or build static files
```

A microphone needs https or localhost. To try it without one, choose **Built-in test signal** and **Quick demo plan**: a Web Audio graph plays noise that follows the plan with an exact 6.02 dB step, starting 4 s late and running 3 % slow, through the same `MeterSession` a microphone would use. The quick plan (10 blocks of 8 to 22 s) is far too short to measure a printer with; it exists to watch the pipeline work in two and a half minutes.

`?auto=1&source=synthetic&plan=quick` runs the whole flow without clicks and leaves what happened in `window.__hush`. `processor=script` forces the ScriptProcessor fallback.

## Meter page end-to-end check

`scripts/meter-e2e.ts` builds the web app, writes sound files with a known difference and plays each into its own headless Chrome as the microphone (`--use-fake-device-for-media-stream --use-file-for-fake-audio-capture`), at 360 px wide. Cases, all run at once, or some with `--only`:

| Case | What must come out |
| --- | --- |
| `difference` | A 12-block plan with quiet blocks exactly 5 dB below normal: the 5 dB within 0.5 dB, timed by two taps, a copied result code that reads back to the shown figure, both downloaded files, and the table opened again to the same result |
| `none` | The same plan with no difference: "no clear difference". The phone is turned part-way, which the page notices, keeps in the file and names in the result |
| `quick` | The quick test, tapped through while the sound changes over every 42 s: the 5 dB within 0.5 dB, and the reminder to put the printer back to normal |
| `speeds` | The speed check with its real schedule, a sound 30 dB louder for ten times the speed and one speed that rings: found without a tap, all 14 levels within 1 dB, that speed and no other marked, 230 mm/s picked, the same shown again when opened later, and a button that opens the page with that limit. Five and a half minutes |
| `mat` | Two speed checks in one sitting, every move 5 dB quieter in the second and a fan louder: the 5 dB within 0.5 dB, the fan named and not counted, and the same when the two are chosen from the list later. Eleven minutes |
| `night` | A night of three minutes: the page is thrown away after its first save and opened again, the log is taken up where it was, the loud burst is named with its layer, the hole shows as missing, and a finished log is not offered again |
| `earlier` | Two measurements kept from before, 4 and 7 dB: compared to 3 dB within 0.5 dB, one shown again, described, drawn as a picture, and deleted from the disk. No sound, half a minute |
| `phone` | The phone hears its own speaker: 12 dB as 12 dB, and the answer is kept. Then through a compressor: it is found, the meter does not start, and a recording carries it. A minute and a half |
| `sample` | The labelled sample in dark and light, and two short recordings compared: "cannot tell" |

Screenshots stay in `<folder>/shots`.

```sh
pnpm --filter @u1-hush/acoustics e2e:meter -- --out <folder>    # about twelve minutes; needs Chrome
```

The plan's blocks are 8 to 22 s so that a run takes minutes. `abOptionsForPlan(plan)` scales the guard and the minimum block length to such short blocks; for Hush's real A/B plans (blocks of 50 s or more) it returns the defaults. What this run cannot show is listed under [Tests](#tests).

## Tests

```sh
pnpm exec vitest run            # from packages/acoustics
pnpm exec tsc -p tsconfig.json  # typecheck
bun scripts/accuracy.ts         # the accuracy table above, about two minutes
bun scripts/quick-study.ts      # the quick test's table, about a minute
bun scripts/kinds-study.ts      # how well the kinds of sound are told apart, about a minute
```

All tests use synthetic signals with known answers. They cover: the A-weighting curve against the IEC table at 44.1 and 48 kHz; level arithmetic (0 dBFS, −6.02 dB, +3.01 dB); FFT against a direct transform; third-octave band placement; tone detection and its absence in noise; impulse counting; the streaming analyzer against the one-shot functions; the audio-thread code, run with real buffer-transfer semantics; `analyzeAB` (6 dB recovered within 0.5 dB at offset +37 s and stretch 1.06, no-difference and too-short traces rejected, a 20 s burst survived, 1 dB under 2 dB of noise not trusted, quiet-louder, evenly spaced plans, drift, gaps, background, clipping, gain control); `compareTwoRecordings`; the publication rule (`judge`); the speed check (found without a tap, every level, the speed that rings, a voice in one of two runs, not found in ordinary printing nor before it has ended); the quick test (the difference from its stretches alone, no figure from fewer than four of each, the true difference from a phone that was moved half-way); the watch for a moved phone (taps are not moves, with readings rounded as browsers round them); the print against the room; the speaker test (a phone that changes nothing, near and far; gain control from 0.05 to 20 s; noise suppression; a phone that hardly hears itself); the night log (moments found and placed in the print, none made of a hand on the phone, no claim beyond what the clock allows, a steady loud print without moments, slices joined back to the same recording); the kinds of sound (fan, motors and knocks within 8 points of their true share, the pitch of the motors, what a loud moment sounded like); knocks (the interval holds the truth over simulated tests, softer knocks do not pass as more knocks, the live count of the last minute); two measurements held against each other (no difference made up between equal ones, a cover found in the levels); the result code (round trip, finding it in a pasted post, refusing a damaged code); simulated recordings and `planNoise`; `abOptionsForPlan`; export/import round trip, as JSON and as a table, also after a spreadsheet saved the table; plan text; the wording of summaries and self-test verdicts; Student's t against tabulated values.

Checked once in headless desktop Chrome, through the demo page, and not part of the automated tests:

| Run | Result |
| --- | --- |
| Microphone path with Chrome's simulated microphone, AudioWorklet | Constraints granted and read back (`autoGainControl`, `noiseSuppression`, `echoCancellation` all false), 95 level frames in 12 s, no gaps, clipping of the simulated beep detected, 1.7 kB export |
| Same, ScriptProcessor fallback forced | 63 frames in 8 s, no gaps, same level as the worklet path within 0.1 dB |
| Built-in test signal, quick plan, full A/B flow | 6.02 dB reported for a true 6.02 dB (interval 6.00 to 6.04), offset 3.9 s for a true 4 s, stretch 1.032 for a true 1.03, the 1180 Hz tone found |

That browser run found a bug the unit tests had missed (the audio-thread code reallocated its buffer from an array it had just transferred away); it is fixed and now has a test that fails without the fix.

**Not tested, because it needs hardware that was not available:**

- any real phone: whether iOS Safari and Android Chrome honour the three constraints, what `getSettings` reports there, whether capture survives an hour with the screen on, how often the system suspends the page;
- the AGC detection against a real phone's gain control (it is tuned on a first-order model);
- any real printer: how large the block-to-block scatter is, whether one offset and one stretch describe a real print, how the difference depends on placement;
- microphone response, and whether the tone and impulse criteria match what people hear from this machine.

## API summary

```ts
// Levels
frameLevels(pcm: Float32Array, sampleRate: number, frameSeconds?: number, weighting?: 'A' | 'Z'): Float32Array
leq(levelsDb): number
percentileLevels(levelsDb): { l10: number; l50: number; l90: number }
subtractBackground(totalDb, backgroundDb, minExcessDb?): { db: number | null; reliable: boolean; excessDb: number; upperBoundDb: number }
class AWeightingFilter { constructor(sampleRate); process(input, output?): Float32Array; reset(): void; responseDb(hz): number }
aWeightingDb(hz): number                       // the analogue curve
aWeightingFilterResponseDb(sampleRate, hz): number

// Spectrum
powerSpectrum(pcm, sampleRate, fftSize?): PowerSpectrum
thirdOctaveLevels(spectrum): Float32Array      // 24 bands, THIRD_OCTAVE_CENTRES_HZ
longTermSpectrum(pcm, sampleRate, fftSize?): LongTermSpectrum
findTones(spectrum, options?): { frequencyHz: number; levelDb: number; prominenceDb: number }[]
detectImpulses(levelsDb, frameSeconds, options?): { timeSeconds: number; peakDb: number; riseDb: number }[]

// Streaming reduction (what the capture controller runs)
class StreamAnalyzer { constructor(sampleRate, options?); push(block: Float32Array, wallMs?: number): void; insertGap(seconds): void; toTrace(): LevelTrace }

// A/B
readSpeedCheck(trace, plan): { speeds; accels; loud; pick; stillDb; fit } | null      // the speed check
planOfStretches(stretches, quietLevel): { plan: PlanTimeline; sync: SyncPoint[] }   // the quick test
analyzeAB(trace: LevelTrace, plan: PlanTimeline, options?: ABOptions): ABResult
stepTestSound(sampleRate): Float32Array                                         // the speaker test: what to play
assessSteps(levels, frameSeconds, clippedSamples?, lateSeconds?): StepTest       // { verdict, playedDb, heardDb }
aboveRoom(trace, printsFrom): number | null                                      // how far the print stands above the room
class StillnessWatch { push(x, y, z, seconds): void; moves: PhoneMove[]; shake: number }   // from the motion sensor
summariseNight(trace: LevelTrace, plan?: PlanTimeline): NightSummary
soundKinds(trace, include?): { seconds; leqDb; shares: { steady; movement; knocks }; tone } | null
compareKnocks(trace, result: ABResult): { normal; quiet; difference: { perMinute; ci95 } | null; loudDifference } | null
class KnockCounter { constructor(frameSeconds); push(levelDb): void; count(): number }   // the last minute, live
kindsOfConditions(trace, result: ABResult): { normal: KindSplit; quiet: KindSplit } | null
speedsOfTone(fromHz, toHz): [number, number]    // mm/s at which the U1's motors step at this rate
compareTwoRecordings(normal: LevelTrace, quiet: LevelTrace, options?: CompareOptions): ComparisonResult
contrastFigures(first: Figure, second: Figure): { db; ci95; apart }              // second minus first
contrastLevels(first: ABResult, second: ABResult, quiet: boolean): { db; ci95; apart } | null
summarise(result: ABResult | ComparisonResult): { headline: string; lines: string[]; notes: string[]; cautions: string[]; verdictLevel: 'good' | 'weak' | 'invalid' }

// Plans
encodePlan(plan): string
decodePlan(text): PlanTimeline
planAmbiguity(plan): { swapRisk: number; swapShiftSeconds: number; regular: boolean; blocks: number }
makeTestPlan(options?): PlanTimeline
planProgress(layerStarts, end, toolChanges?): PlanStep[]                 // for plan.progress
planPlace(plan, at, error): PlanPlace                                    // state, level, layers, tool changes
clockFromMarks(marks, paceRange): { recordingAt(plan): number; planAt(recording): number } | null

// Publication rule and sharing
judge(result, traces): { trust: 'solid' | 'reserved' | 'none'; figure: { quietMinusNormalDb; ci95 } | null; blockers; missingSeconds; missingShare }
shareResult({ result, verdict, recordings, hushVersion, plan? }): SharedResult
encodeResult(shared): string                   // "hr1~…"
decodeResult(textContainingACode): SharedResult
HUSH_VERSION: string

// Simulated data (tests, the labelled sample, the end-to-end check)
syntheticTrace(options): LevelTrace
syntheticRecording(options): Recording        // processor 'synthetic'
printerSound(options): { fan; motor; knocks }  // a made-up printer, its parts apart
planNoise(options): Generator<Float32Array>    // noise that follows a plan, for a sound file
abOptionsForPlan(plan): ABOptions              // {} for real plans; scaled guards for short demo plans

// Capture (browser only)
openMicrophone(options?: { deviceId? }): Promise<MediaStream>   // voice processing requested off
class MeterSession {
  constructor(options?: { stream?; audioContext?; deviceId?; plan?; stepTest?; note?; includeUserAgent?; forceScriptProcessor?; workletUrl?; analyzer? })
  static isSupported(): boolean
  on(event: 'level' | 'spectrum' | 'clipping' | 'elapsed' | 'gap' | 'warning' | 'state', handler): () => void
  start(): Promise<MeterInfo>
  requestWakeLock(): Promise<boolean>
  setBackgroundFromLast(seconds: number): number | null
  snapshot(): Recording
  stop(): Promise<Recording>
}
acquireCheck(options?: { seconds?; stream?; audioContext?; deviceId?; workletUrl?; onLevel? }): Promise<AcquireCheckResult>

// The audio-thread tap, as its own entry ("@u1-hush/acoustics/tap") so a page can bundle it as a
// same-origin worklet file when its content security policy refuses blob: scripts.
installMeterTap(name, chunkSamples): void

// Recordings
exportRecording(recording: Recording, options?: { about?: boolean }): string
importRecording(input: string | object): Recording
recordingToCsv(recording): string              // one row per second; CSV_COLUMNS describes them
recordingFromCsv(text): Recording
sliceRecording(recording, from, to): Recording
joinRecordings(parts: Recording[]): Recording    // placed by the time each began, with gaps between
```

`LevelTrace` is `{ frameSeconds, levels: Float32Array, impulses?, bands?, tones?, clippedSeconds?, backgroundDb?, agcActive?, sync?, moves?, stepTest? }`; a `Recording` is a `LevelTrace` with capture details, so `analyzeAB` takes either.

## Licence

GPL-3.0-or-later.
