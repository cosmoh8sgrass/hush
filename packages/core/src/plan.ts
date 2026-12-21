/**
 * The plan as a timeline, so the noise meter on a phone knows when the print is meant to be
 * quiet. The meter's package (`@u1-hush/acoustics`) owns the text form of it for links and
 * QR codes; its `PlanTimeline` has the same shape as the one here.
 */
import type { HushReport, PlanSegment, PlanTimeline } from './types.js';

/**
 * When the print is quiet, in seconds from print start, taken from the final simulation in the
 * report. An A/B test lists its blocks and nothing else: the start routine, the two lead-in
 * layers and the end block print as sliced but heat, probe and park, so counting them as
 * normal printing would bias the comparison.
 */
export function planTimeline(report: HushReport): PlanTimeline {
  const { layers } = report;
  const segments: PlanSegment[] = [];
  const add = (level: string, from: number, to: number): void => {
    const first = layers[from] as HushReport['layers'][number];
    const last = layers[to] as HushReport['layers'][number];
    const start = Math.round(first.startTime);
    const end = Math.round(last.endTime);
    if (end > start) segments.push({ quiet: level !== 'normal', level, start, end, layer: from + 1 });
  };
  if (report.abBlocks) {
    for (const block of report.abBlocks) add(block.level, block.firstLayer, block.lastLayer);
  } else {
    let from = 0;
    layers.forEach((layer, i) => {
      if (layers[i + 1]?.level === layer.level) return;
      add(layer.level, from, i);
      from = i + 1;
    });
  }
  return {
    totalSeconds: Math.round(report.after.time),
    ...(layers[0] ? { firstLayerSeconds: Math.round(layers[0].startTime) } : {}),
    segments,
  };
}
