import type { FollowTexts } from './en';

export const de: FollowTexts = {
  title: 'Druck verfolgen',
  lede: (quiet) => <>Mach zuerst einen Druck leise. Drücke dann auf „Am Handy verfolgen“ und scanne den Code. {quiet('Datei leise machen')}</>,

  done: (clock) => `Fertig um ${clock}.`,
  notStarted: 'Noch nicht gestartet.',
  quietToTheEnd: 'Leise, bis er fertig ist.',
  quietUntil: (clock) => `Leise bis ${clock}.`,
  fullToTheEnd: 'Volles Tempo bis zum Ende.',
  fullUntil: (clock, level) => `Volles Tempo bis ${clock}, dann ${level}.`,

  waiting: (name) => `${name ?? 'Dein Druck'} sollte auf dich warten.`,
  planned: (start, done) => `Geplant: Beginn um ${start}, fertig um ${done}.`,
  left: (duration, done) => `Noch ${duration}, fertig um ${done}.`,

  tonight: 'Heute Nacht',
  print: 'Druck',
  yours: 'Dein Druck',
  now: 'Jetzt',
  states: { done: 'Fertig', before: 'Wartet', full: 'Volles Tempo' },
  fullAgain: 'Wieder volles Tempo',
  begins: (level) => `${level} beginnt`,
  // The words come in the case that "noch" takes. After "in", one of them changes.
  in: (duration) => `in ${duration.replace('als eine ', 'als einer ')}`,

  right: 'Stimmt die Zeit?',
  heating: 'Das Aufheizen dauert ein paar Minuten länger oder kürzer als geplant. Tippe, wenn die erste Schicht beginnt. Danach stimmt hier jede Zeit auf Sekunden pro Stunde genau.',
  firstLayer: 'Die erste Schicht beginnt jetzt',
  startedAt: 'Oder er wurde gestartet um',
  awake: 'Bildschirm anlassen',
  offline: 'Diese Seite rechnet mit dem Plan deiner Datei. Sie ist nicht mit dem Drucker verbunden, und nichts über deinen Druck wird irgendwohin gesendet.',
};
