/** What the page says about a night. Kept apart from the components so the claims can be read, and tested, in one place. */
import type { Moment, NightSummary, PlanPlace, Recording } from '@u1-hush/acoustics';
import { formatClock, formatDuration, runtimeUtcOffset } from '../lib/format';
import { levelName } from '../lib/levels';

/** Clock time at a second of the recording. */
export function clockAt(recording: Pick<Recording, 'startedAt'>, seconds: number): string {
  const at = Date.parse(recording.startedAt) + 1000 * seconds;
  return formatClock(at, runtimeUtcOffset(at));
}

const above = (db: number): string => `${Math.max(0, Math.round(db))} dB`;

/** Under this the median minute is as good as the quietest ones. */
const STILL_DB = 3;

export function nightHeadline(summary: NightSummary, recording: Pick<Recording, 'startedAt'>): string {
  const top = summary.moments[0];
  if (summary.quietDb !== summary.quietDb) return 'Nothing was heard.';
  if (!top) return 'Nothing stood out.';
  return `Loudest at ${clockAt(recording, top.at)}: ${above(top.aboveQuietDb)} above the quietest part of the night.`;
}

export function nightSentence(summary: NightSummary): string {
  const { medianAboveQuietDb: median } = summary;
  if (median !== median) return 'The phone did not hear enough to say more.';
  return median < STILL_DB
    ? `For at least half of the time it was within ${STILL_DB} dB of the quietest part.`
    : `Half of the time it was more than ${above(median)} above the quietest part. A print that runs all night sounds like that.`;
}

/** How long a moment lasted, and what that says about it. */
export function momentLength(moment: Moment): string {
  const seconds = moment.end - moment.start;
  return seconds <= 2 ? 'A short knock' : `For ${formatDuration(seconds)}`;
}

function layersText([from, to]: [number, number]): string {
  return from === to ? `layer ${from}` : `layers ${from} to ${to}`;
}

export function partName(name: string): string {
  return name === 'heating' ? 'Before the first layer' : name === 'over' ? 'After the print' : levelName(name);
}

/** What the print was doing, no more exactly than the clock allows. */
export function placeText(place: PlanPlace): string {
  if (place.state === 'heating') return 'before the first layer';
  if (place.state === 'over') return 'after the print had ended';
  const parts: string[] = [];
  if (place.level) parts.push(levelName(place.level));
  if (place.layers) parts.push(`around ${layersText(place.layers)}`);
  if (place.toolChangeEvery !== null) parts.push(`a tool change about every ${formatDuration(place.toolChangeEvery)} there`);
  return parts.length > 0 ? parts.join(', ') : 'during the print';
}
