/**
 * @u1-hush/acoustics: signal processing and capture for the phone noise meter.
 *
 * Everything except `capture.ts` is pure and runs anywhere; `capture.ts` is
 * the only file that touches browser APIs, and it does so only when called.
 */

export type * from './types.js';

export {
  A_WEIGHTING_CORNERS_HZ,
  A_WEIGHTING_DESIGN_TOP_HZ,
  MIN_SAMPLE_RATE,
  AWeightingFilter,
  aWeight,
  aWeightingDb,
  aWeightingDesignErrorDb,
  aWeightingFilterResponseDb,
  cascadeResponseDb,
  designAWeighting,
  type Biquad,
} from './weighting.js';

export {
  FAST_FRAME_SECONDS,
  FULL_SCALE_SINE_OFFSET_DB,
  LEVEL_FLOOR_DB,
  MIN_BACKGROUND_EXCESS_DB,
  SLOW_FRAME_SECONDS,
  bufferLevel,
  dbToMeanSquare,
  energySum,
  frameLevels,
  leq,
  meanSquareToDb,
  percentileLevel,
  percentileLevels,
  subtractBackground,
  type BackgroundSubtraction,
  type PercentileLevels,
  type Weighting,
} from './levels.js';

export {
  DEFAULT_FFT_SIZE,
  RealFFT,
  WelchAccumulator,
  hannWindow,
  isPowerOfTwo,
  powerSpectrum,
  type PowerSpectrum,
} from './fft.js';

export {
  THIRD_OCTAVE_A_WEIGHTS_DB,
  THIRD_OCTAVE_BAND_COUNT,
  THIRD_OCTAVE_CENTRES_HZ,
  ThirdOctaveLayout,
  aWeightBandLevels,
  averageBandLevels,
  longTermSpectrum,
  thirdOctaveEdgesHz,
  thirdOctaveExactCentreHz,
  thirdOctaveLevels,
  type LongTermSpectrum,
} from './bands.js';

export { findTones, findTonesInSignal, type Tone, type ToneOptions } from './tonality.js';

export { MAX_IMPULSE_FRAME_SECONDS, detectImpulses, type ImpulseOptions } from './impulses.js';

export {
  CLIP_THRESHOLD,
  PER_SECOND_TONE_PROMINENCE_DB,
  StreamAnalyzer,
  analyzeBuffer,
  type AnalyzerOptions,
  type FastFrame,
  type SecondFrame,
} from './analyzer.js';

export {
  MAD_TO_SIGMA,
  gaussianFrom,
  mean,
  meanInterval,
  median,
  robustSigma,
  seededRandom,
  standardDeviation,
  studentTCdf,
  studentTQuantile,
  welchInterval,
  type MeanInterval,
} from './stats.js';

export {
  decodePlan,
  encodePlan,
  makeTestPlan,
  planAmbiguity,
  planBlocks,
  validatePlan,
  type PlanAmbiguity,
  type PlanBlock,
  type TestPlanOptions,
} from './plan.js';

export { QUICK_SETTLE_SECONDS, QUICK_STRETCHES, planOfStretches, type Stretch } from './stretches.js';

export { isSpeedCheck, readSpeedCheck, type CheckedStep, type SpeedCheckResult } from './speedcheck.js';
export { contrastSpeedChecks, type SpeedContrast, type StepChange } from './speedcontrast.js';

export { clockFromMarks, type PlanClock } from './clock.js';
export { clockError, planPlace, planProgress, type PlanPlace } from './progress.js';
export { joinRecordings, sliceRecording } from './join.js';
export { MIN_KIND_SECONDS, kindsOfConditions, soundKinds, speedsOfTone, type KindSplit, type SoundKind, type ToneRange } from './kinds.js';

export { CSV_COLUMNS, isRecordingCsv, recordingFromCsv, recordingToCsv, type CsvColumn } from './csv.js';

export { StillnessWatch, type PhoneMove } from './stillness.js';

export { STEP_DB, STEP_TEST_SECONDS, assessSteps, bendsLevels, readStepTest, stepTestSound, type StepTest, type StepVerdict } from './steptest.js';

export { KnockCounter, compareKnocks, type KnockComparison, type KnockRate } from './knocks.js';

export { NIGHT_HEAD_SECONDS, NIGHT_TAIL_SECONDS, summariseNight, type Moment, type MomentSound, type NightMinute, type NightPart, type NightSummary } from './night.js';

export {
  DEFAULT_OUTLIER_DB,
  DEFAULT_OUTLIER_WINDOW_SECONDS,
  applyMask,
  flagOutliers,
  toAnalysisSeries,
  traceImpulses,
  type AnalysisSeries,
  type ConditionStats,
  type OutlierScreen,
} from './frames.js';

export {
  MIN_SEARCH_PAIRS,
  SCORE_SIGMA_FLOOR_DB,
  BlockScorer,
  searchAlignment,
  type AlignFit,
  type AlignParams,
  type AlignSearch,
  type AlignSeries,
} from './align.js';

export {
  AUDIBLE_DIFFERENCE_DB,
  DEFAULT_ALIGNMENT_RATIO,
  DEFAULT_GUARD_SECONDS,
  DEFAULT_MIN_BLOCK_SECONDS,
  DEFAULT_MIN_PAIRS,
  DEFAULT_STRETCH_RANGE,
  abOptionsForPlan,
  analyzeAB,
  type ABAlignment,
  type ABBackground,
  type ABBlock,
  type ABDifference,
  type ABFlags,
  type ABOptions,
  type ABReason,
  type ABResult,
  type ABSpectra,
  type ABStatus,
  type Confidence,
} from './ab.js';

export { MIN_BLOCKS_OF_A_LEVEL, compareLevels, type LevelChange, type LevelResult, type LevelsResult } from './ablevels.js';

export { compareTwoRecordings, type CompareOptions, type CompareReason, type ComparisonResult } from './compare.js';

export { contrastFigures, contrastLevels, type MeasuredContrast } from './contrast.js';

export { aboveRoom } from './room.js';

export { base64ToBytes, bytesToBase64 } from './base64.js';

export {
  buildRecording,
  exportRecording,
  importRecording,
  interpretTrackSettings,
  type RecordingMeta,
  type TrackInterpretation,
} from './recording.js';

export { SILENT_DB, TOO_QUIET_DB, assessCheck, type AcquireCheckResult, type CheckMeasurement } from './check.js';

export { summarise, type Summary } from './summarise.js';

export { MAX_MISSING_SHARE, judge, measuredFigure, missingSeconds, type Blocker, type Figure, type Trust, type Verdict } from './verdict.js';

export {
  decodeResult,
  encodeResult,
  shareResult,
  type ProcessingState,
  type ShareInput,
  type SharedCondition,
  type SharedReason,
  type SharedResult,
} from './resultcode.js';

export { HUSH_VERSION } from './version.js';

export {
  SYNTHETIC_PROCESSOR,
  planNoise,
  printerSound,
  syntheticRecording,
  syntheticTrace,
  type PlanNoiseOptions,
  type PrinterSound,
  type PrinterSoundOptions,
  type SyntheticRecordingOptions,
  type SyntheticTraceOptions,
} from './synthetic.js';

export { METER_CHUNK_SAMPLES, METER_WORKLET_NAME, METER_WORKLET_SOURCE, installMeterTap } from './tap.js';

export {
  MeterSession,
  acquireCheck,
  openMicrophone,
  type AcquireCheckOptions,
  type MeterEvents,
  type MeterInfo,
  type MeterOptions,
  type MeterState,
} from './capture.js';
