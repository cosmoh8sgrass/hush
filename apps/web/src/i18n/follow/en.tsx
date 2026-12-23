import type { ReactNode } from 'react';
import type { LinkTo } from '../en';

/** The page that follows a print, on the phone. */
export const en = {
  title: 'Follow a print',
  lede: (quiet: LinkTo): ReactNode => <>Make a print quiet first. Then press “Follow it on your phone” and scan the code. {quiet('Quiet a file')}</>,

  done: (clock: string) => `Done at ${clock}.`,
  notStarted: 'Not started yet.',
  quietToTheEnd: 'Quiet until it is done.',
  quietUntil: (clock: string) => `Quiet until ${clock}.`,
  fullToTheEnd: 'Full speed to the end.',
  fullUntil: (clock: string, level: string) => `Full speed until ${clock}, then ${level}.`,

  waiting: (name: string | null) => `${name ?? 'Your print'} should be waiting for you.`,
  planned: (start: string, done: string) => `It is planned to start at ${start} and to be done at ${done}.`,
  left: (duration: string, done: string) => `${duration} to go, done at ${done}.`,

  tonight: 'Tonight',
  print: 'Print',
  yours: 'Your print',
  now: 'Now',
  states: { done: 'Finished', before: 'Waiting', full: 'Full speed' },
  fullAgain: 'Full speed again',
  begins: (level: string) => `${level} begins`,
  in: (duration: string) => `in ${duration}`,

  right: 'Is the time right?',
  heating: 'Heating takes a few minutes more or less than planned. Tap when the first layer starts, and every time here is right to within seconds an hour.',
  firstLayer: 'The first layer starts now',
  startedAt: 'Or it was started at',
  awake: 'Keep this screen on',
  offline: 'This page counts from the plan of your file. It is not connected to the printer, and nothing about your print is sent anywhere.',
};

export type FollowTexts = typeof en;
