import { AB_LEAD_LAYERS, AB_MAX_BLOCK_SECONDS, AB_SHORTEST_BLOCK_SECONDS } from '@u1-hush/core';
import type { PrintPause } from '@u1-hush/core';
import { levelNameIn } from '../../lib/levels';
import { de as common } from '../common/de';
import { de as format } from '../formats/de';
import type { ToolTexts } from './en';

const count = (number: number, one: string, many: string): string => `${format.number(number)} ${number === 1 ? one : many}`;
/** The names in a sentence of the engine: "PETG and TPU". */
const names = (list = ''): string => format.list(list.split(/, | and /));
/** Of the page's own limits there is no name to say. */
const onLevel = (level: string | null): string => (level === null ? 'mit deinen Grenzen' : `auf ${level}`);
const which = (days: string | null, number: number | null): string => `Ruhezeit${days ? `, ${days}` : ''}${number === null ? '' : ` ${number}`}`;

const START_ROUTINE = 'Die Startroutine des Druckers';
const PROTECT = 'Oberfläche schützen';
const AUX_FAN = 'Hilfslüfter begrenzen';
const COVER_FAN = 'Lüfter der Abdeckung drosseln';
const WHOLE = 'Der ganze Druck';
const IMPORT = 'Datei, Importieren, Konfigurationen importieren';

function pause(pauses: readonly PrintPause[], clock: (seconds: number) => string, timed: boolean): string | null {
  if (pauses.length === 0) return null;
  const quiet = timed ? pauses.filter((each) => each.quiet) : [];
  const told = quiet.length > 0 ? quiet : pauses;
  const named = told.slice(0, 3).map(({ layer, at }) => `Schicht ${layer + 1} (gegen ${clock(at)})`);
  const where = told.length > 3 ? `${named.join(', ')} und noch ${told.length - 3}-mal` : format.list(named);
  const hours = quiet.length === 0 ? '' : quiet.length === 1 ? ', in deiner Ruhezeit,' : ', jedes Mal in deiner Ruhezeit,';
  return `Dieser Druck pausiert bei ${where}${hours} und steht dann still, bis ihn jemand fortsetzt.${timed ? ' Die Ruhezeit danach ist so geplant, als ginge es sofort weiter.' : ''}`;
}

export const de: ToolTexts = {
  page: {
    title: 'Datei leise machen',
    lede: 'Zieh eine geslicte Datei hierher und sieh sofort, was ein leiser Druck an Zeit kostet. Deine Datei verlässt diesen Browser nicht.',
    yours: 'Deine Datei',
    levels: 'Drei leise Stufen oder deine eigene',
    notSliced: (name) => `„${name}“ ist keine geslicte Datei. Hush liest .gcode und .gcode.3mf. Slice in Snapmaker Orca die Platte und exportiere den G-Code.`,
  },

  drop: {
    title: 'Zieh deine geslicte Datei hierher',
    hint: (
      <>
        Eine <code>.gcode</code>- oder <code>.gcode.3mf</code>-Datei aus Snapmaker Orca, oder gleich mehrere
      </>
    ),
    choose: 'Datei auswählen',
    watch: 'Ordner beobachten',
    watchAgain: (folder) => `${folder} wieder beobachten`,
    watchNote: 'In einem beobachteten Ordner bekommt jede Datei, die dein Slicer exportiert, eine leise Kopie daneben.',
    watchOther: (link) => <>{link('Einen anderen Ordner beobachten')}.</>,
    install: (link) => <>{link('Installiere Hush als App')}, dann öffnest du Druckdateien direkt damit, auch ohne Internet.</>,
    samples: 'Keine Datei zur Hand? Probier ein Beispiel aus.',
    sampleNames: { four: 'Vierfarbiges Beispiel', one: 'Einfarbiges Beispiel' },
    // The soft hyphens let the word break inside the narrow card of a small phone.
    sample: (layers, toolChanges) => `${layers} Schichten, ${toolChanges === 0 ? 'keine' : toolChanges} Werkzeug\u00adwechsel`,
    loading: 'Beispiel wird geladen',
    samplesNote: 'Testdrucke, die dieses Projekt mit Snapmaker Orca für den U1 geslict hat. Sie kommen von dieser Seite.',
  },

  file: {
    about: ({ sample, restored, size, plates }) =>
      `${sample ? 'Beispieldruck, ' : ''}${restored ? 'Eine leise Datei von Hush, hier wieder als Original. ' : ''}${size}${plates > 1 ? `, ${plates} Platten` : ''}`,
    saveSliced: 'Original speichern',
    another: 'Andere Datei',
  },

  open: {
    refused: 'Diese Datei kann Hush nicht leise machen.',
    planning: 'Dein Druck wird geplant.',
    stages: { reading: 'Datei wird gelesen', sliced: 'Das Original wird geplant', quiet: 'Der leise Druck wird geplant' },
    progress: 'Fortschritt',
    moment: 'Einen Moment',
    download: 'Leise Datei herunterladen',
    downloadWaiting: 'Wartende Datei herunterladen',
    unchanged: 'Es gibt nichts zu ändern: Drucke die Datei, die du hast.',
    saved: 'Gespeichert.',
    savedWaiting: (at) => `Gespeichert. Drücke jetzt auf Start, dann beginnt der Druck um ${at}.`,
    howToPrint: 'So druckst du sie',
    making: 'Die Datei wird geschrieben',
    notU1: 'Diese Datei wurde nicht für einen U1 geslict.',
    breaksOff: 'Ein Teil dieser Datei fehlt.',
    stopped: 'Die Berechnung ist abgebrochen.',
    anyway: 'Trotzdem verarbeiten',
    anywayNote: 'Wenn du weißt, dass die Datei für einen U1 ist, kannst du sie trotzdem verarbeiten.',
    missing: 'Eine Angabe fehlt noch',
    waitFailed: 'Die wartende Datei ließ sich nicht erstellen.',
    plates: 'Gezeigte Platte',
    plate: (name) => name.replace(/^plate\b/i, 'Platte'),
    onlyThis: 'Die anderen Platten im Original lassen',
    ready: 'Die leise Datei ist fertig.',
    howQuiet: 'Wie leise',
    fineTune: 'Feineinstellung',
    details: 'Deine leise Datei, Bewegung für Bewegung',
    howToPrintQuiet: 'So druckst du die leise Datei',
  },

  answer: {
    done: (at) => `fertig um ${at}.`,
    fullSpeed: 'Volles Tempo bis zum Ende,',
    tooShort: 'Dieser Druck ist zu kurz, um zwei Stufen zu vergleichen. Deshalb wurde nichts geändert.',
    neverQuiet: 'Der Druck reicht nicht in deine Ruhezeit. Deshalb wird nichts langsamer.',
    allLevels: 'Normal und drei Stufen im Wechsel,',
    inTurn: (level) => `Normal und ${level ?? 'deine Grenzen'} im Wechsel,`,
    whole: (level) => (level === null ? 'Durchgehend mit deinen Grenzen,' : `Durchgehend auf ${level},`),
    quietWhole: 'Durchgehend leise,',
    quietFrom: (from) => `Leise ab ${from},`,
    quietUntil: (to) => `Leise bis ${to},`,
    quietBetween: (from, to) => `Leise von ${from} bis ${to},`,
    quietFor: (time) => `${time} lang leise,`,
    sameTime: 'Zur selben Zeit wie im Original.',
    later: (time) => `${time.charAt(0).toUpperCase()}${time.slice(1)} später als im Original.`,
    earlier: (time) => `${time.charAt(0).toUpperCase()}${time.slice(1)} früher als im Original.`,
    atMost: (time) => `Bis zu ${time} später, falls deine Düsen schneller heizen, als Hush annimmt.`,
    levels: (first, next) => `${[first, ...next.map(({ level, from }) => `${level} ab ${from}`)].join(', dann ')}.`,
    jolts: {
      same: (before) => (before === '1' ? '1 Stoß, wie im Original.' : `${before} Stöße, so viele wie im Original.`),
      none: (before) => (before === '1' ? 'Der eine Stoß verschwindet.' : `Aus ${before} Stößen wird keiner.`),
      fewer: (before, after) => (after === '1' ? `Aus ${before} Stößen wird einer.` : `Aus ${before} Stößen werden ${after}.`),
    },
    tooLong: (by) => `Zu lang, um bis ${by} fertig zu sein, auch im Original.`,
    inTime: (by) => `Bis ${by} fertig, wie gewünscht.`,
    loosened: (level, by) =>
      level === null
        ? `Mit deinen Grenzen wäre er nicht bis ${by} fertig. Deshalb sind sie gelockert, gerade genug.`
        : `Auf ${level} wäre er nicht bis ${by} fertig. Deshalb ist die Stufe gelockert, gerade genug.`,
    loosenedToAdd: (level, time) =>
      level === null
        ? `Mit deinen Grenzen kämen mehr als ${time} dazu. Deshalb sind sie gelockert, gerade genug.`
        : `Auf ${level} kämen mehr als ${time} dazu. Deshalb ist die Stufe gelockert, gerade genug.`,
    pause,
  },

  missing: {
    start: 'Gib Tag und Uhrzeit des Druckbeginns an.',
    startPassed: 'Dieser Druckbeginn ist schon vorbei. Wähle einen späteren oder starte jetzt.',
    waitTooLong: (hours) => `Der Drucker kann bis zu ${hours} Stunden warten. Wähle einen früheren Beginn oder drücke selbst auf Start.`,
    windowTimes: (window) => `${window === null ? 'Die Ruhezeit' : `Ruhezeit ${window}`} braucht einen Anfang und ein Ende.`,
    windowEmpty: (window) => `${window === null ? 'Die Ruhezeit' : `Ruhezeit ${window}`} beginnt und endet zur selben Zeit. Wenn alles leise sein soll, wähle „${WHOLE}“.`,
    window: 'Füge mindestens eine Ruhezeit hinzu.',
    days: 'Wähle mindestens einen Tag für die anderen Zeiten oder entferne sie.',
    finish: 'Gib an, bis wann der Druck fertig sein soll, oder schalte die Option aus.',
    finishPassed: 'Der Druck soll fertig sein, bevor er beginnt. Wähle eine spätere Zeit.',
  },

  picker: {
    about: {
      evening: 'Nimmt den schnellsten Fahrten und dem härtesten Anfahren und Bremsen die Spitze und kostet wenig Druckzeit.',
      night: 'Langsamere Leerfahrten, sanftere Beschleunigung und ein ruhigerer Hilfslüfter, für Drucke, während nebenan jemand schläft.',
      silent: 'Die langsamste und sanfteste Stufe. Der Hilfslüfter ist aus, wo das Filament es erlaubt. Drucke dauern viel länger.',
    },
    travel: (speed) => `Leerfahrt ${speed}\u00a0mm/s`,
    accel: (accel) => `Beschl. ${accel}\u00a0mm/s²`,
    ownAbout: 'Tempo, Beschleunigung und Lüfter stellst du selbst ein.',
    joltNote: 'Ein Stoß ist ein Anfahren oder Bremsen, bei dem sich das Tempo des Druckkopfs um mehr als 100\u00a0mm/s ändert, mit mehr als 5.000\u00a0mm/s². Solche Stöße gibt ein Tisch weiter. Sanftere bleiben.',
    hills: 'Die Hügel zeigen das geplante Tempo eines Drucks auf jeder Stufe, alle im selben Maßstab.',
    noTime: 'Keine Zeit dazu',
    cost: (added, finish) => (
      <>
        {added} fertig {finish}
      </>
    ),
    jolts: (before) => `${before} Stöße`,
    become: 'werden',
    waiting: 'Wird berechnet',
    caps: 'Was jede Stufe begrenzt',
    capsCaption: 'Die Grenzen jeder Stufe, so wie Hush sie anwendet',
    limit: 'Grenze',
    selected: '(ausgewählt)',
    capsNote: '„Wie geslict“ heißt, dass Hush diese Einstellung in Ruhe lässt. Extrusion, Temperaturen und die Form des Teils werden nie verändert.',
  },

  own: {
    rows: {
      travelSpeed: { label: 'Tempo der Leerfahrten', hint: 'Wege zwischen den Linien und die Fahrten zum Dock' },
      printSpeed: { label: 'Drucktempo', hint: 'Bewegungen, die Kunststoff auftragen' },
      accel: { label: 'Beschleunigung', hint: 'Wie hart der Druckkopf anfährt und bremst: das meiste Klopfen' },
      auxFanMax: { label: 'Hilfslüfter', hint: 'Der Lüfter an der Seite des Druckraums' },
      coverFanMax: { label: 'Lüfter der Abdeckung', hint: 'Wird es im Druckraum warm, dreht der Drucker ihn trotzdem auf' },
      partFanMax: { label: 'Bauteillüfter', hint: 'Er kühlt den Druck: Senke ihn nur, wenn Überhänge leiden dürfen' },
    },
    follows: (level) => `Ecken und Z-Bewegungen richten sich nach ${level}.`,
    back: (level) => `Zurück zu den Zahlen von ${level}`,
    avoid: 'Tempo, das du meiden willst',
    avoidNone: 'keins',
    avoidWrong: 'Schreib das langsamere Tempo zuerst, etwa 120-180. Höchstens 500.',
    avoidHint: (check) => (
      <>
        Der Bereich, in dem dein Drucker laut ist. Bewegungen, die hineinfielen, fahren stattdessen mit seinem unteren Ende. Der {check('Tempotest')} findet ihn.
      </>
    ),
  },

  extras: {
    title: 'Extras',
    time: 'Eine feste Zeit einhalten',
    timeAbout: 'Wenn deine Stufe zu lange dauern würde, hebt Hush ihre Grenzen an, gerade so weit, dass der Druck rechtzeitig fertig ist.',
    which: 'Welche Zeit',
    doneBy: 'Fertig bis',
    addAtMost: 'Höchstens länger um',
    surface: PROTECT,
    surfaceAbout: 'Außenwände behalten ihr Tempo und ihre Beschleunigung. Dafür bleiben sie so laut wie im Original.',
    surfaceDefault: {
      whole: 'Bei einem ganzen Druck ist das am Anfang aus: Jede Schicht wird gleich gebremst, also gibt es keinen Übergang, den man sehen könnte.',
      hours: 'Bei einer Ruhezeit ist das am Anfang an: Eine gebremste Außenwand neben einer unveränderten kann anders glänzen.',
      ab: 'Beim A/B-Test ist das am Anfang aus: Der Test soll jede Bewegung hören, die die Stufe bremsen kann.',
    },
    auxFan: AUX_FAN,
    auxFanAbout: (level, share, partFanFree) => {
      if (share === null) return `${level} lässt den Hilfslüfter wie im Original. Auf dieser Stufe ändert das hier also nichts.`;
      const what = share <= 0 ? `${level} schaltet den Hilfslüfter aus, wo das Filament es erlaubt.` : `${level} begrenzt den Hilfslüfter auf ${share}\u00a0%.`;
      return partFanFree ? `${what} Der Bauteillüfter bleibt wie im Original.` : what;
    },
    coverFan: COVER_FAN,
    coverFanAbout: (level, share) =>
      share === null
        ? `${level} lässt ihn wie im Original. Auf dieser Stufe ändert das hier also nichts.`
        : `Wenn die obere Abdeckung drauf ist: Ihr Lüfter ${share <= 0 ? 'bleibt zuerst aus' : `beginnt mit ${share}\u00a0%`}. Jedes Profil von Snapmaker verlangt sonst 60\u00a0%. Wird es im Druckraum warm, dreht der Drucker ihn von selbst wieder auf.`,
    light: 'Licht im Druckraum aus, solange es leise ist',
    lightAbout: 'Für einen Drucker im Schlafzimmer. Die Kamera sieht dann nichts: Lass das Licht an, wenn du Zeitraffer aufnimmst oder der Drucker einen misslungenen Druck bemerken soll.',
    ab: 'A/B-Test (zum Messen mit dem Geräuschmesser)',
    abAbout: `Die ersten ${AB_LEAD_LAYERS} Schichten werden wie geslict gedruckt. Danach wechselt der Druck zwischen normal und der leisen Stufe, in Blöcken von etwa ${Math.round(AB_SHORTEST_BLOCK_SECONDS / 60)} bis ${AB_MAX_BLOCK_SECONDS / 60} Minuten. So vergleicht ein einziger Druck beides. Nimm einen Druck, der ruhig ungleichmäßig aussehen darf.`,
    abAll: 'Alle drei Stufen in diesem Druck testen',
    abAllAbout: 'Die leisen Blöcke sind abwechselnd Evening, Night und Silent, und der Geräuschmesser sagt, welche Stufe dir reicht. Am besten mit einem Druck ab 40 Minuten: Jede Stufe braucht eigene Blöcke.',
  },

  reuse: {
    remembers: 'Dieser Browser merkt sich deine Einstellungen für den nächsten Druck.',
    link: 'Link dazu kopieren',
    linkCopied: 'Link kopiert',
    startOver: 'Zurücksetzen',
    command: 'Dasselbe als Befehl',
    copy: 'Kopieren',
    copied: 'Kopiert',
    preset: 'Dasselbe als Slicer-Profil',
    presetAbout: (name) => (
      <>
        {name}: das Profil dieser Datei, aber jedes Tempo und jede Beschleunigung bleibt unter den Grenzen deiner Stufe. Es bremst den ganzen Druck. Für eine Ruhezeit ist eine leise Datei besser.
      </>
    ),
    savePreset: 'Profil speichern',
    presetNote: `Im Slicer: ${IMPORT}. Danach wählst du es unter Prozess aus.`,
  },

  presets: {
    title: 'Oder gleich leise slicen',
    lede: (number, slicer) => `Hol dir Hush in den Slicer und wähle es wie jeden anderen Prozess. Zu allen ${number} Profilen, die ${slicer} für den U1 mitbringt, gibt es einen leisen Zwilling.`,
    slicer: 'Dein Slicer',
    get: (level) => `${level}-Profile`,
    import: (slicer) => (
      <>
        Öffne in {slicer} <strong>{IMPORT}</strong> (englisch: File, Import, Import Configs) und wähle die ZIP-Datei, wie sie ist. „Zip-Archiv importieren“ ist nicht das richtige.
      </>
    ),
    pick: (example) => (
      <>
        Wähle unter <strong>Prozess</strong> (englisch: Process) den Zwilling deines Profils, etwa <strong>{example}</strong>. Slice und drucke wie immer.
      </>
    ),
    note: 'Ein Profil bremst den Druckkopf, und zwar den ganzen Druck lang. Eine leise Datei dämpft auch das Bett und die Werkzeugwechsel, kann sich an deine Ruhezeit halten und sagt dir vor dem Druck, wann er fertig ist.',
  },

  timing: {
    when: 'Wann',
    whenQuiet: 'Wann es leise sein soll',
    whole: WHOLE,
    hours: 'Nur in der Ruhezeit',
    starts: 'Beginn',
    now: 'Jetzt',
    later: 'Später',
    startAt: 'Tag und Uhrzeit des Druckbeginns',
    wait: 'Jetzt auf Start drücken und den Drucker warten lassen',
    waitAbout: (time, at) =>
      `Er steht ${time} mit ausgeschalteten Heizungen still und beginnt um ${at} von selbst. Drücke auf Start, sobald die Datei auf dem Drucker ist: Jede Minute später verschiebt den Druck um eine Minute. Wenn er beginnt, ist niemand dabei. Räum also vorher die Druckplatte frei, prüfe das Filament und schließ die Tür.`,
    abOn: 'Der A/B-Test ist an: Normal und leise wechseln sich den ganzen Druck lang ab. Eine Ruhezeit gilt deshalb nicht.',
    otherDays: 'Andere Zeiten an manchen Tagen',
    sameDays: 'Wie an den anderen Tagen',
    startOn: 'Wenn die Ruhezeit beginnt am',
    noDay: 'Kein Tag',
    window: which,
    remove: (days, number) => `${which(days, number)} entfernen`,
    between: ['Leise von', 'bis', ''],
    from: 'Von',
    to: 'Bis',
    level: 'Stufe für diese Zeit',
    asPicked: (level) => `${level}, wie gewählt`,
    none: 'Keine Ruhezeit',
    add: 'Ruhezeit hinzufügen',
    drag: (margin) => `Zieh an den weißen Balken und probiere einen anderen Beginn oder andere Zeiten aus. Leise ist es schon ${margin} Minuten vorher und noch ${margin} Minuten danach, falls der Druck vom Plan abweicht.`,
    fullSpeedBy: (by) => `Wenn du bis ${by} startest, ist er mit vollem Tempo vor deiner Ruhezeit fertig.`,
    useThat: 'So starten',
    morning: (at) => `${START_ROUTINE} ist laut, und Hush kann sie nicht dämpfen. Du kannst jetzt auf Start drücken und den Druck erst um ${at} beginnen lassen, wenn deine Ruhezeit vorbei ist.`,
    letWait: 'Warten lassen',
    goodTime: 'Wann anfangen?',
  },

  starts: {
    none: 'Egal wann du in den nächsten 24 Stunden startest, der Druck reicht in deine Ruhezeit.',
    all: 'Egal wann du in den nächsten 24 Stunden startest, der Druck dauert nicht länger.',
    free: (spans) => `Nicht länger dauert er, wenn du ${spans.map((span) => ('at' in span ? `um ${span.at}` : 'until' in span ? `bis ${span.until}` : `zwischen ${span.from} und ${span.to}`)).join(' oder ')} startest.`,
    chart: 'Zusätzliche Minuten je nach Beginn.',
    start: (at) => `Beginn ${at}`,
    done: (at, late) => `fertig ${at}${late ? ', zu spät' : ''}`,
  },

  timeline: {
    label: 'Der Druck auf der Uhr',
    sliced: 'Original',
    own: 'Eigene',
    quietHours: 'Ruhezeit',
    quiet: 'Leise',
    fromTo: (what, from, to) => `${what} ${from} bis ${to}`,
    pressStart: 'Start drücken',
    now: 'jetzt',
    begins: 'beginnt',
    start: 'Beginn',
    pauses: 'Pause',
    layer: (layer) => `Schicht ${layer}`,
    standsStill: (time) => `Steht ${time} still`,
    pausesAt: (layer) => `Pause bei Schicht ${layer}`,
    startUp: 'Startroutine: Aufheizen und Referenzfahrt',
    layers: (what, from, to) => `${what}, Schicht ${from} bis ${to}`,
    stretch: (what, from, to, time) => `${what}, ${from} bis ${to} (${time})`,
    finishBy: 'Fertig bis',
    hoursBegin: 'Beginn der Ruhezeit',
    hoursEnd: 'Ende der Ruhezeit',
    startsAt: 'Druckbeginn',
    nowAt: (at) => `jetzt, ${at}`,
  },

  many: {
    watching: (folder) => `${folder} wird beobachtet,`,
    files: (number, level) => `${count(number, 'Datei', 'Dateien')} ${onLevel(level)},`,
    makingOne: 'eine Datei entsteht gerade.',
    makingNumber: (number) => `Nummer ${number} entsteht gerade.`,
    nothingYet: 'noch nichts Neues.',
    made: (number) => `${count(number, 'leise Datei', 'leise Dateien')} fertig.`,
    allReady: 'alle fertig.',
    ready: (number) => `${format.number(number)} fertig.`,
    folderAbout: (level) => `Exportiere aus deinem Slicer in diesen Ordner, und neben der Datei erscheint eine leise Kopie ${onLevel(level)}. Das klappt, solange diese Seite offen ist.`,
    total: (time, less) => `Zusammen ${time} ${less ? 'weniger' : 'mehr'} als im Original.`,
    planning: 'Jede wird Bewegung für Bewegung geplant, eine nach der anderen.',
    saveAll: 'Alle speichern',
    stop: 'Nicht mehr beobachten',
    other: 'Andere Dateien',
    tell: 'Sag mir, wenn eine fertig ist',
    savedIn: (folder) => `Gespeichert in ${folder}.`,
    saved: 'Gespeichert.',
    notAllSaved: 'Nicht alles ließ sich speichern:',
    notSaved: (name) => `${name} ließ sich nicht speichern:`,
    fromExport: 'Die Ruhezeit ist so geplant, als begänne ein Druck gleich nach dem Export.',
    fromNow: 'Die Ruhezeit ist so geplant, als begänne jeder Druck jetzt.',
    fromThen: 'Die Ruhezeit ist so geplant, als begänne jeder Druck zu dieser Zeit.',
    unreadable: 'Der Ordner lässt sich nicht lesen.',
    yours: 'Deine Dateien',
    caption: 'Deine Dateien und wie lange jede dauert, im Original und leise',
    file: 'Datei',
    sliced: 'Original',
    quiet: 'Leise',
    jolts: 'Stöße',
    quietFile: 'Leise Datei',
    nothingExported: 'Seit du den Ordner beobachtest, wurde noch nichts exportiert.',
    before: (number) => `${count(number, 'Druckdatei war', 'Druckdateien waren')} schon vorher da.`,
    makeBefore: (number) => `Auch ${number === 1 ? 'die' : 'diese'} leise machen`,
    order: 'Welcher Druck zuerst?',
    changesCount: 'Änderungen gelten ab der nächsten Datei. Fertige Dateien bleiben, wie sie sind.',
    making: 'Entsteht gerade',
    done: 'Gespeichert',
    save: 'Speichern',
    waiting: 'Wartet',
    isReady: (name) => `${name} ist fertig`,
    noLonger: 'Der Druck dauert nicht länger als im Original.',
    longer: (time) => `Der Druck dauert ${time} länger als im Original.`,
    alreadyThere: (name) => `${name} gibt es schon, und die Datei ist nicht von Hush. Deshalb wurde sie nicht angerührt.`,
  },

  queue: {
    most: (number) => `Bis zu ${number} Drucke lassen sich ordnen.`,
    doneAt: (at, sooner) => (
      <>
        Alles ist um {at} fertig
        {sooner === null ? '. Keine andere Reihenfolge ist früher fertig als deine.' : `, ${sooner} früher als in deiner Reihenfolge.`} In der Ruhezeit muss niemand eine Platte wechseln.
      </>
    ),
    times: (from, to) => (
      <>
        {from} bis {to}
      </>
    ),
    about: ({ quiet, longer, pauses, loudStart }) =>
      `${quiet === null ? 'volles Tempo' : `${quiet} lang leise${longer === null ? '' : `, ${longer} länger`}`}${pauses ? ', und in der Nacht wartet er in einer Pause auf dich' : ''}${loudStart ? ', mit der lauten Startroutine in der Ruhezeit' : ''}`,
    numbered: 'Die Dateien sind für diese Zeiten gemacht und in dieser Reihenfolge nummeriert.',
    oneStart: 'Wieder alle für denselben Beginn machen',
    makeEach: 'Jede Datei für ihren Beginn machen',
    calendar: 'Die Startzeiten in den Kalender',
    left: (list) => `Nicht dabei: ${list}. Eine Datei mit mehreren Platten enthält mehrere Drucke. Öffne sie deshalb einzeln.`,
  },

  calendar: {
    done: (name) => `3D-Druck fertig: ${name}`,
    start: (name) => `3D-Druck starten: ${name}`,
    change: (off, on) => `Platte wechseln: ${off} runter, ${on} drauf`,
    printed: ({ start, finish, quiet }) => `Beginn ${start}, ${quiet.length > 0 ? `leise von ${format.list(quiet.map(([from, to]) => `${from} bis ${to}`))}, ` : ''}fertig um ${finish}. So sagt es Hush voraus.`,
    next: ({ name, start, finish, number, of }) => `${name} um ${start} starten. Laut Hush ist der Druck um ${finish} fertig. Druck ${number} von ${of}.`,
    last: ({ finish, of }) => `Der letzte von ${of} Drucken, laut Hush fertig um ${finish}.`,
  },

  tiles: {
    simulated: 'Simuliert',
    counted: 'Gezählt',
    speed: 'Höchsttempo',
    accel: 'Beschleunigung',
    zAccel: 'Beschleunigung in Z',
    toolChanges: 'Werkzeugwechsel',
    changed: (from, to) => `von ${from} auf ${to}`,
    unchanged: 'Ganzer Druck. Keine Schicht ist leise, also wurde nichts geändert.',
    scope: { whole: 'Höchstwert der Bewegungen, die Hush steuert.', quiet: 'Höchstwert der Bewegungen, die Hush steuert, in den leisen Abschnitten.' },
    notLowered: 'Diese Stufe senkt ihn nicht.',
    stillReached: (value, unit) => `Bewegungen, die Hush nicht ändern konnte, erreichen ${value} ${unit}: siehe die Liste unten.`,
    zReversals: (number) => `Gezählt über ${number} Umkehrungen in Z.`,
    of: (some, all) => `${some} von ${all}`,
    noToolChanges: 'Dieser Druck hat keine Werkzeugwechsel.',
    dock: (speeds) => `Gebremst, am Dock höchstens ${speeds.join(' und ')}\u00a0mm/s.`,
    dockFree: 'Diese Stufe lässt die Fahrten am Dock wie im Original.',
    avoided: (bands) => `Zeit bei ${bands}\u00a0mm/s, wo dein Drucker laut ist`,
    avoidedAbout: 'In den leisen Schichten. Übrig bleiben das Anfahren und Bremsen durch diesen Bereich hindurch und Bewegungen, deren Tempo Hush nicht bestimmt.',
  },

  replay: {
    title: 'Was du hören wirst',
    sliced: 'Original',
    hush: 'Mit Hush',
    jolts: (number) => (number === 1 ? 'Stoß' : 'Stöße'),
    where: { whole: 'In den Schichten dieses Drucks.', quiet: 'In den leisen Schichten.' },
    press: 'Drücke auf eine Schicht, um sie zu sehen und zu hören.',
    picture: { whole: 'Der ganze Druck ist leise', quiet: 'In voller Farbe: der leise Teil' },
    layer: (layer, of, at) => (
      <>
        Schicht {layer} von {of}, {at}
      </>
    ),
    layerSaid: (layer, at, sliced, quiet) => `Schicht ${layer}, ${at}: ${sliced} ${sliced === '1' ? 'Stoß' : 'Stöße'} im Original, ${quiet} mit Hush`,
    lines: 'Die Änderungen dieser Schicht, Zeile für Zeile',
    failed: 'Diese Schicht ließ sich nicht abspielen:',
    planning: 'Die Schicht wird geplant.',
    perMinute: 'Stöße pro Minute',
    layers: (from, to) => (from === to ? `Schicht ${from}` : `Schichten ${from}–${to}`),
    asSliced: 'im Original',
    leftAsSliced: 'wie im Original',
    withHush: 'mit Hush',
  },

  lines: {
    about: (changed, all, layer) =>
      `${changed} der ${all} Zeilen von Schicht ${layer}. Wohin die Düse fährt, wie viel sie extrudiert und wie heiß sie ist, bleibt genau wie geslict. In der Datei stehen die ursprünglichen Werte am Ende jeder geänderten Zeile. So gibt dir „Rückgängig“ das Original Byte für Byte zurück.`,
    show: 'Zeigen',
    all: (number) => `Alle ${number}`,
    label: 'Geänderte Zeilen',
    line: 'Zeile',
    sliced: 'Im Original',
    quiet: 'In der leisen Datei',
    words: 'In Worten',
    notThere: 'Gibt es dort nicht',
    showAll: (number) => `Alle ${number} zeigen`,
    kinds: { speed: 'Tempo', softness: 'Sanfteres Anfahren', bed: 'Bett', tool: 'Werkzeugwechsel', fan: 'Lüfter', light: 'Licht', screen: 'Anzeige' },
    edit: {
      ownSpeed: (speed) => `Wieder das eigene Tempo, ${speed}\u00a0mm/s`,
      speed: (change) => `Tempo ${change}`,
      accel: (change) => `Beschleunigung ${change}`,
      corners: (change) => `Tempo in Ecken ${change}`,
      topForToolChange: (change) => `Höchsttempo ${change}, für den Werkzeugwechsel`,
      topAsBefore: (change) => `Höchsttempo ${change}, wie davor`,
      smoothing: 'Glättung im gleichen Verhältnis',
      accelLowered: 'Beschleunigung gesenkt',
      bedAccel: (change) => `Beschleunigung des Betts ${change}`,
      bedSpeed: (change) => `Tempo des Betts ${change}`,
      sideFan: (change) => `Hilfslüfter ${change}`,
      partFan: (change) => `Bauteillüfter ${change}`,
      coverFan: (change) => `Lüfter der Abdeckung ${change}`,
      lightOff: 'Licht im Druckraum aus',
      lightOn: 'Licht im Druckraum wieder an',
      progress: 'Fortschritt und Restzeit auf der Anzeige',
    },
  },

  video: {
    save: 'Als Video speichern',
    silent: 'Ohne Ton. Wähle oben eine Seite, dann sind ihre Motoren zu hören.',
    heard: (side) => `Mit den Motoren von „${side}“.`,
    making: 'Das Video entsteht',
    takes: 'Das Video entsteht. Das dauert so lange, wie es läuft.',
    stop: 'Abbrechen',
    left: (seconds) => `noch ${seconds} s`,
    ready: (name) => `Das Video: ${name}`,
    keep: (bytes) => `Speichern, ${format.bytes(bytes)}`,
    discard: 'Verwerfen',
    failed: 'Das Video konnte nicht erstellt werden:',
    layer: (layer, of) => `Schicht ${layer} von ${of}`,
    partOfLayer: (layer, of) => `Teil der Schicht ${layer} von ${of}`,
    calculated: 'Aus der Druckdatei berechnet. Keine Aufnahme eines Druckers.',
    calculatedWithTones: 'Aus der Druckdatei berechnet, auch die Töne. Keine Aufnahme.',
    slow: 'langsam',
    fast: 'schnell',
    done: (seconds) => `fertig nach ${format.decimal(seconds, 1)} s`,
  },

  from: {
    title: 'Woher die Stöße kommen',
    whole: (jolts) => `Der ganze Druck im Original: ${jolts} ${jolts === '1' ? 'Stoß' : 'Stöße'}.`,
    sources: {
      'outer-wall': 'Außenwand',
      'inner-wall': 'Innere Wand',
      infill: 'Füllung',
      'solid-infill': 'Massive Füllung',
      'gap-infill': 'Lückenfüllung',
      'top-surface': 'Obere Oberfläche',
      'bottom-surface': 'Untere Fläche',
      bridge: 'Überbrückung',
      support: 'Stützen',
      'skirt-brim': 'Saum und Umrandung',
      'prime-tower': 'Reinigungsturm',
      travel: 'Leerfahrten',
      'tool-change': 'Werkzeugwechsel',
      other: 'Alles andere',
    },
    advice: 'Beim nächsten Slicen',
    noAdvice: 'Diese Datei hat schon die Slicer-Einstellungen, die bei unseren Testdrucken geholfen haben.',
    setting: ({ id }, hops) =>
      ({
        hops: {
          where: 'Drucker-Einstellungen, jeder Extruder.',
          setting: 'Z-Hop, Auf Oberflächen:',
          value: 'Nur Oben',
          why: `Das Bett fährt in diesem Druck ${format.number(hops)}-mal herunter und wieder hoch. So tut es das nur noch über oberen Flächen, wo man einen Kratzer sehen würde. Probiere es zuerst mit einem kleinen Druck: Ein Hop hält die Düse auch von einer Ecke fern, die sich hochgebogen hat.`,
        },
        solid: {
          where: 'Struktur, Füllung.',
          setting: 'Muster für das interne feste Füllmuster:',
          value: 'Konzentrisch',
          why: 'Linien, die dem Umriss folgen, kehren seltener um als Linien, die hin und her laufen.',
        },
        combined: {
          where: 'Struktur, Erweiterte Einstellungen.',
          setting: 'Kombinieren der Füllung:',
          value: 'An',
          why: 'Die Füllung wird nur in jeder zweiten Schicht gedruckt, dafür doppelt so dick. Die Wände bleiben, wie sie sind.',
        },
        honeycomb: {
          where: 'Struktur, Füllung.',
          setting: 'Füllmuster:',
          value: 'Adaptiv kubisch',
          why: 'Von den Mustern, die wir probiert haben, macht Bienenwabe die meisten Stöße: bis zu doppelt so viele wie Gitternetz.',
        },
      })[id],
    savePreset: 'Als Slicer-Profil speichern',
    zHopByHand: 'Z-Hop gehört zu den Drucker-Einstellungen. Stell das deshalb von Hand ein.',
    tried: (settings) => (
      <>
        Mit Hops nur über oberen Flächen bewegte sich das Bett bei unseren sieben Testdrucken 78 bis 100&nbsp;% seltener. Konzentrische und kombinierte Füllung zusammen ergaben 14 bis 72&nbsp;% weniger Stöße, und
        Night brauchte 2 bis 18&nbsp;% weniger Zeit. {settings('Alle Einstellungen, die wir probiert haben')}
      </>
    ),
    compare: 'Neu geslict? Vergleiche die beiden Dateien',
  },

  notChanged: {
    title: 'Was Hush nicht ändern konnte',
    none: 'In den leisen Abschnitten fand die Simulation keine Bewegung über den Grenzen dieser Stufe.',
    some: 'Diese Bewegungen liegen auch in den leisen Abschnitten über den Grenzen dieser Stufe.',
    why: (reason) =>
      ({
        'protected-surface': 'Die Außenwände haben ihr Tempo und ihre Beschleunigung behalten, damit die sichtbare Oberfläche von unten bis oben gleich aussieht.',
        'tool-change':
          'Der Drucker wechselt den Werkzeugkopf mit einer eigenen, festen Beschleunigung, die eine Druckdatei nicht ändern kann. Hush macht diese Fahrten langsamer, aber nicht ihr Anfahren und Bremsen sanfter.',
        'print-end-park':
          'Am Ende des Drucks parkt der Drucker den Druckkopf mit einer eigenen, festen Beschleunigung, die eine Druckdatei nicht ändern kann. Hush macht diese Fahrten langsamer, aber nicht ihr Anfahren und Bremsen sanfter.',
        'first-use-wipe':
          'Kommt ein Werkzeugkopf zum ersten Mal an die Reihe, spült und wischt der Drucker die Düse mit eigenem Tempo und eigener Beschleunigung. Das kann eine Druckdatei nicht ändern.',
        wipe: 'Beim Wischen lässt Hush das Tempo wie im Original, denn mit diesem Tempo wird auch das Filament zurückgezogen. Diese Wege sind so lang, dass sie über die Grenze für Leerfahrten kommen. Ein kürzerer Wischweg im Slicer hält sie darunter.',
        other: 'Einige Bewegungen, die Hush hätte bremsen sollen, liegen noch über der Grenze. Das ist ein Fehler in Hush. Bitte melde ihn und häng die Datei an.',
      })[reason],
    howMuch: (moves, time, speed, accel) => `${count(moves, 'Bewegung', 'Bewegungen')}, zusammen ${time}, mit bis zu ${speed}\u00a0mm/s und ${accel}\u00a0mm/s²`,
    fans: 'Auch an die Lüfter von Hotend, Mainboard und Netzteil kommt eine Datei nicht heran. Hush lässt sie in Ruhe.',
  },

  charts: {
    withHush: (level) => `Mit Hush (${level})`,
    scope: { quiet: 'Nur die leisen Abschnitte.', layers: 'Alle Schichten.', whole: 'Der ganze Druck.' },
    printCap: (speed) => `Drucken bis ${speed}`,
    travelCap: (speed) => `Leerfahrt bis ${speed}`,
    cap: (accel) => `Grenze ${accel}`,
    loud: 'Hier laut',
    speed: { title: 'Zeit bei jedem Tempo', about: 'Das simulierte Tempo des Druckkopfs bei jeder Bewegung, vorher und nachher.', quantity: 'Tempo' },
    accel: { title: 'Zeit bei jeder Beschleunigung', about: 'Die simulierte Zeit beim Anfahren und Bremsen, über jede Bewegung.', quantity: 'Beschleunigung' },
  },

  changes: {
    title: 'Was geändert wurde',
    nothing: 'Nichts. Die leise Datei ist dieselbe wie deine.',
    loosened: (level) => `${level}, gelockert`,
    edits: {
      feedRatesCapped: (number) => `${count(number, 'Bewegung', 'Bewegungen')} mit weniger Tempo`,
      accelLinesCapped: (number) => `${count(number, 'Beschleunigung', 'Beschleunigungen')} gesenkt`,
      toolChangesWrapped: (number) => `${format.number(number)} Werkzeugwechsel mit weniger Tempo am Dock`,
      fanLinesCapped: (number) => `${count(number, 'Lüftereinstellung', 'Lüftereinstellungen')} begrenzt`,
      coverFanLinesCapped: () => 'Lüfter der Abdeckung gedrosselt, falls der Drucker die Abdeckung hat',
      lightLinesAdded: (number) => `Licht im Druckraum ausgeschaltet${number > 1 ? ' und nach der Ruhezeit wieder an' : ''}`,
      linesInserted: (number) => `${count(number, 'Zeile', 'Zeilen')} eingefügt`,
      linesChanged: (number) => `Insgesamt ${count(number, 'Zeile', 'Zeilen')} geändert`,
    },
    settings: (surface, auxFan, coverFan) => `Gemacht mit: „${PROTECT}“ ${surface ? 'an' : 'aus'}, „${AUX_FAN}“ ${auxFan ? 'an' : 'aus'}, „${COVER_FAN}“ ${coverFan ? 'an' : 'aus'}.`,
    marked: (
      <>
        Form, Extrusion und Temperaturen bleiben unberührt. Jede geänderte oder eingefügte Zeile trägt einen Kommentar mit <code>; hush</code>. Du kannst in der Datei also danach suchen.
      </>
    ),
  },

  warnings: {
    title: 'Warnungen',
    none: 'Keine.',
    engine: {
      'aux-fan-kept': (said) => {
        const [, level, share] = said.match(/so (\S+) limits .+ fan to (\d+) %/) ?? [];
        const list = said.match(/^(.+) relies on the auxiliary fan/)?.[1];
        const why = list === undefined ? 'In der Datei steht nicht, welches Filament sie benutzt.' : `${names(list)} braucht den Hilfslüfter zum Kühlen.`;
        return level === undefined ? null : `${why} Deshalb begrenzt ${level} den Hilfslüfter auf ${share}\u00a0%, statt ihn auszuschalten.`;
      },
      'breaks-off': common.engine.errors['breaks-off'],
      'not-u1': (said) => {
        const model = said.match(/sliced for "(.+)", not for/)?.[1];
        return `${model === undefined ? 'In dieser Datei steht nicht, für welchen Drucker sie geslict wurde.' : `Diese Datei wurde für „${model}“ geslict, nicht für einen Snapmaker U1.`} Sie wurde trotzdem verarbeitet. Die Befehle, die Hush einfügt, und die berechneten Zeiten gehen von der Firmware des U1 aus.`;
      },
      'no-layers': () => 'In dieser Datei ist nicht markiert, wo eine Schicht beginnt (;LAYER_CHANGE). Hush weiß deshalb nicht, wo es das Tempo sicher ändern kann. Es wurde nichts geändert.',
      'quiet-hours-not-reached': (_said, { startAt, after, utcOffsetMinutes }) =>
        `Der Druck läuft von ${format.clock(startAt, utcOffsetMinutes)} bis ${format.clockWithDay(after.finishAt, startAt, utcOffsetMinutes)} und reicht nicht in die Ruhezeit. Deshalb wurde nichts geändert.`,
      'policy-changes-nothing': () => 'Die gewählten Grenzen begrenzen nichts. Deshalb wurde nichts geändert.',
      'light-off': () =>
        'Das Licht im Druckraum geht in den leisen Schichten aus. Die Kamera sieht dann nichts: Zeitrafferbilder werden dunkel, und der Drucker kann einen misslungenen Druck nicht bemerken.',
      'ab-test-too-short': () => 'Dieser Druck ist zu kurz für einen A/B-Test: Nach dem ersten normalen Block ist kein Platz für einen leisen. Es wurde nichts geändert.',
      'ab-test-few-blocks': (said) => {
        const [, room, enough, how] = said.match(/room for only (\d+) blocks .+ at least (\d+), (.+), to give/) ?? [];
        if (room === undefined) return null;
        return `In diesen Druck passen nur ${room} Blöcke des A/B-Tests. Der Geräuschmesser braucht mindestens ${enough}, ${how?.startsWith('four') ? 'vier leise auf jeder Stufe' : 'die Hälfte davon leise'}, um etwas sagen zu können. Blöcke können nur zwischen zwei Schichten wechseln. Nimm also einen Druck mit mehr Schichten.`;
      },
      'start-not-quiet': (_said, { layers }) =>
        `Der Druck beginnt in der Ruhezeit, aber die ersten ${format.durationWords(Math.max(60, layers[0]?.startTime ?? 0))} laufen wie im Original: ${START_ROUTINE} (Aufheizen, Referenzfahrt, Prüfungen und Kalibrierung) bleibt genau, wie sie ist. Leise wird es mit der ersten Schicht.`,
      'already-slower': (_said, { policies }) =>
        `Die Datei druckt in den leisen Schichten schon höchstens so schnell, wie ${format.list(policies.map(({ id }) => levelNameIn(common.levels, id)))} es erlaubt. Deshalb wurde kein Tempo geändert.`,
      'fan-cap-risk': (said) => {
        const list = said.match(/this print uses (.+), which relies on cooling/)?.[1];
        return list === undefined
          ? null
          : `In den leisen Schichten sind die Lüfter begrenzt, und dieser Druck benutzt ${names(list)}. Das Filament ist auf Kühlung angewiesen. Sieh dir beim ersten Druck Überhänge und kleine Schichten an. Eine Stufe ohne Grenze für die Lüfter vermeidet das.`;
      },
      pauses: (said, { pauses, startAt, utcOffsetMinutes }) => pause(pauses, (seconds) => format.clockWithDay(startAt + seconds * 1000, startAt, utcOffsetMinutes), said.includes('The quiet hours after it')),
    },
    simulator: {
      'no-layers': () => 'In der Datei fehlt jede Zeile ;LAYER_CHANGE. Deshalb wurde nichts simuliert.',
      'parse-error': (said) => {
        const line = said.match(/^Line (\d+) is not/)?.[1];
        return line === undefined
          ? 'Ein Wert einer Bewegung ist keine Zahl. Die Firmware lehnt die Zeile ab. Der Wert wurde hier ignoriert.'
          : `Zeile ${line} ist kein G-Code-Befehl. Sie wurde übersprungen.`;
      },
      'unmodelled-command': (said) =>
        said.startsWith('G28')
          ? 'G28 (Referenzfahrt) mitten im Druck wird nicht mitgerechnet. Es zählt mit 0 Sekunden.'
          : `${said.split(' ')[0]} ist eine Routine der Firmware, deren Zeit die Simulation nicht kennt. Sie zählt mit 0 Sekunden.`,
      'unknown-command': (said) => `${said.split(' ')[0]} ist kein Befehl, den die Simulation kennt. Er zählt mit 0 Sekunden.`,
      'invalid-speed': () => 'Bei einer Bewegung ist F nicht größer als 0. Die Firmware lehnt das ab. Hier gilt das Tempo davor weiter.',
      'arc-rejected': (said) =>
        said.includes('relative mode')
          ? 'G2/G3 im relativen Modus lehnt die Firmware ab. Der Bogen wurde übersprungen.'
          : said.includes('with R')
            ? 'G2/G3 mit R lehnt die Firmware ab. Der Bogen wurde übersprungen.'
            : 'G2/G3 ohne I, J oder K lehnt die Firmware ab. Der Bogen wurde übersprungen.',
      'unmodelled-wait': () => 'M190 (auf das Bett warten) mitten im Druck wird nicht mitgerechnet. Es zählt mit 0 Sekunden.',
      'invalid-m204': () => 'M204 ohne brauchbares S (oder P und T) ignoriert die Firmware.',
      'tool-not-mapped': (said) => {
        const tool = said.match(/^T(\d+)/)?.[1];
        return tool === undefined
          ? `Das Vorextrudieren für das logische Werkzeug ${said.match(/logical tool (\d+)/)?.[1] ?? '?'} hängt davon ab, wie der Druck die Werkzeuge zuordnet. Es zählt mit 0 Sekunden.`
          : `T${tool} ist ein logisches Werkzeug, das die Firmware erst beim Druck zuordnet. Die Simulation hat sich dafür nicht bewegt.`;
      },
      'invalid-preextrude': () => 'SM_PRINT_PREEXTRUDE_FILAMENT braucht INDEX. Die Firmware lehnt die Zeile ab.',
      'unknown-state': () => 'RESTORE_GCODE_STATE nennt einen Zustand, der nie gespeichert wurde. Die Firmware lehnt das ab.',
      'invalid-limit': () => 'SET_VELOCITY_LIMIT hat einen Wert, den die Firmware ablehnt. Die Zeile wurde ignoriert.',
    },
  },

  proof: {
    title: 'Immer noch dein Druck',
    lede: 'Die leise Datei wird Zeile für Zeile neben dein Original gehalten, von einem Teil von Hush, der keinen Code mit dem Teil gemeinsam hat, der sie geschrieben hat.',
    checking: 'Jede Zeile wird geprüft.',
    failed: 'Die Prüfung ging nicht:',
    broken: 'Drucke diese Datei nicht. Etwas darin ist nicht so, wie es sein soll:',
    noUndo: '„Rückgängig“ gibt dir das Original nicht zurück.',
    violations: {
      'limit-not-restored': 'Nach einem leisen Abschnitt gilt nicht wieder der Wert des Originals.',
      'limit-raised': 'Eine Grenze liegt höher als im Original.',
      'fan-raised': 'Ein Lüfter dreht schneller als im Original.',
      'cover-settings-changed': 'Die Einstellungen der oberen Abdeckung sind andere als im Original.',
      'header-misplaced': 'Der Kopf von Hush steht an der falschen Stelle.',
      'forbidden-insert': 'Eine eingefügte Zeile gehört nicht zu denen, die Hush einfügen darf.',
      'changed-outside-layers': 'Außerhalb der Schichten wurde etwas geändert.',
      'changed-after-print-end': 'Nach dem Ende des Drucks wurde etwas geändert.',
      'added-in-sliced-layer': 'In einer Schicht, die nicht leise ist, wurde eine Zeile eingefügt.',
      'dock-cap-not-lifted': 'Nach einem Werkzeugwechsel wird das Tempo nicht wieder freigegeben.',
      'dock-cap-misplaced': 'Die Grenze für einen Werkzeugwechsel steht an der falschen Stelle.',
      'dock-cap-leaked': 'Die Grenze für einen Werkzeugwechsel gilt auch noch danach.',
      'line-added': 'Es gibt eine Zeile, die das Original nicht hat.',
      'line-missing': 'Es fehlt eine Zeile des Originals.',
      'changed-in-sliced-layer': 'In einer Schicht, die nicht leise ist, wurde eine Zeile geändert.',
      'line-ending-changed': 'Ein Zeilenende wurde geändert.',
      'field-changed': 'Eine Angabe des Slicers in den Kommentaren wurde geändert.',
      'unmarked-change': 'Eine Zeile wurde geändert, ohne dass es dabei vermerkt ist.',
      sequence: 'Die Zeilen folgen nicht wie im Original aufeinander.',
      'forbidden-change': 'Eine Zeile wurde geändert, die Hush nicht ändern darf.',
      'value-invalid': 'Einen Wert würde die Firmware nicht annehmen.',
      'value-raised': 'Ein Wert liegt höher als im Original.',
      'not-restorable': 'Eine Zeile lässt sich nicht in die des Originals zurückverwandeln.',
      'record-wrong': 'Der Vermerk einer Zeile nennt nicht die Werte des Originals.',
      'accel-ratio-changed': 'Das Verhältnis zwischen Beschleunigung und Glättung ist ein anderes als im Original.',
      'accel-raised': 'Eine Beschleunigung liegt höher als im Original.',
      'corner-faster': 'Eine Bewegung nimmt ihre Ecken schneller als im Original.',
      'feed-invented': 'Eine Bewegung hat ein Tempo bekommen, das im Original keines hatte.',
      'feed-raised': 'Ein Tempo liegt höher als im Original.',
      'extrude-only-feed-changed': 'Das Tempo einer Bewegung, die nur Filament schiebt, wurde geändert.',
      'z-feed-changed': 'Das Tempo einer Bewegung, die nur in Z geht, wurde geändert.',
      'wipe-feed-changed': 'Das Tempo beim Wischen wurde geändert.',
      'wait-does-more': 'Das Warten vor dem Druck enthält eine Zeile, die mehr tut als warten.',
      'wait-length': 'Das Warten vor dem Druck dauert nicht so lange, wie die Datei sagt.',
    },
    lines: ({ waitSeconds, moves, changed, lines, added }, duration) => [
      ...(waitSeconds === null ? [] : [['Zuerst steht er still:', `${duration(waitSeconds)} lang mit ausgeschalteten Heizungen, und sonst passiert in dieser Zeit nichts.`] as const]),
      ['Dieselben Wege:', `Alle ${format.number(moves)} Bewegungen gehen in derselben Reihenfolge an dieselben Stellen.`],
      ['Dasselbe Material:', 'Jede von ihnen trägt so viel auf wie im Original.'],
      ['Dieselben Temperaturen,', 'dieselbe Flussrate, dieselben Werkzeuge und Pausen.'],
      ['Nie schneller:', 'Kein Tempo, keine Beschleunigung und kein Lüfter liegt über dem, was du geslict hast.'],
      ['Nach dem Druck gelten wieder die eigenen Grenzen des Druckers.', ''],
      ['„Rückgängig“ gibt dir das Original zurück,', `Byte für Byte. ${format.number(changed)} seiner ${format.number(lines)} Zeilen wurden geändert und ${format.number(added)} eingefügt.`],
    ],
    check: 'Jetzt prüfen',
  },

  switches: {
    title: (number) => `${number === 1 ? 'Der eine Wechsel der Stufe' : `Alle ${format.number(number)} Wechsel der Stufe`}, mit Schicht und Höhe`,
    caption: 'Wechsel der Stufe. Die Zeiten sind vorausberechnet.',
    clock: 'Uhrzeit',
    layer: 'Schicht',
    height: 'Höhe',
    change: 'Wechsel',
    fromTo: (from, to) => `von ${from} zu ${to}`,
    note: (margin) => `Die Stufe wechselt nur zwischen zwei Schichten. Leise wird jede Schicht gedruckt, die in die Ruhezeit reicht, mit ${margin} Minuten Zugabe davor und danach.`,
  },

  foot: {
    picture: 'Als Bild speichern',
    calendar: 'In den Kalender',
    follow: 'Am Handy verfolgen',
    report: 'Bericht als Text kopieren',
    about: (firmware) => `Simuliert mit der Bewegungsplanung aus Firmware ${firmware}. Die Zeiten fürs Aufheizen und Warten sind geschätzt. Wie laut es wird, sagt Hush nicht voraus. Bild, Kalendereintrag und Bericht sind auf Englisch.`,
    estimate: (slicer, hush) => `Der Slicer hat für diese Datei ${slicer} geschätzt. Hush kommt beim Original auf ${hush}, denn es plant jede Bewegung so wie die Firmware.`,
  },

  plain: {
    already: 'Deine leise Datei ist schon reiner G-Code.',
    plate: (several) => (several ? 'So speichert der Download-Knopf die gezeigte Platte.' : 'So speichert sie der Download-Knopf.'),
    whole: 'Auch die ganze .gcode.3mf speichern',
  },

  follow: {
    title: 'Diesen Druck am Handy verfolgen',
    about: 'Scanne den Code, wenn du den Druck startest. Die Seite sagt dann, wie lange es noch leise bleibt und wann er fertig ist, auch auf dem Nachttisch. Sie braucht keine Verbindung zum Drucker.',
    note: 'Der Plan steht in dem Teil des Links nach dem #. Den schicken Browser nicht an den Server.',
    code: 'QR-Code, der eine Seite zum Verfolgen dieses Drucks öffnet',
  },

  meter: {
    title: 'Diesen Druck mit dem Handy messen',
    open: (
      <>
        <strong>Öffne diesen Link auf dem Handy.</strong> Am schnellsten geht das mit dem Code. Er öffnet den Geräuschmesser mit dem Zeitplan dieses Drucks, damit er weiß, welche Blöcke leise sind und welche
        normal.
      </>
    ),
    tap: (
      <>
        <strong>Drucke die leise Datei und tippe einmal</strong> auf das Handy, wenn die Düse mit der ersten Schicht beginnt.
      </>
    ),
    leave: (
      <>
        <strong>Lass das Handy etwa 1&nbsp;m vom Drucker entfernt liegen,</strong> bis der Druck fertig ist, und ändere im Zimmer nichts.
      </>
    ),
    note: 'Der Zeitplan steht in dem Teil des Links nach dem #. Den behalten Browser für sich, er geht nicht an den Server.',
    plan: (normal, quiet, level) => `Der Plan der Blöcke: ${normal} normal und ${quiet} ${level}`,
    caption: 'Die Blöcke des A/B-Tests in der Reihenfolge des Drucks. Die Zeiten sind vorausberechnet.',
    block: 'Block',
    mode: 'Stufe',
    starts: 'Beginnt nach',
    lasts: 'Dauert',
    layers: 'Schichten',
    times: 'Vorausberechnete Zeiten ab dem Druckbeginn, in Stunden, Minuten und Sekunden. Die Schichten vor dem ersten Block werden wie im Original gedruckt.',
    code: 'QR-Code, der den Geräuschmesser mit dem Zeitplan dieses Drucks öffnet',
  },

  night: {
    title: 'Die Nacht mit dem Handy am Bett aufzeichnen',
    about: 'Öffne diesen Link auf dem Handy. Es schreibt mit, wie laut die Nacht ist, und zeigt am Morgen, wann es am lautesten war und welche Schicht dabei gedruckt wurde. Nur Pegel, kein Ton, und alles bleibt auf dem Handy.',
    code: 'Link zum Nachtprotokoll mit dem Zeitplan dieses Drucks',
  },
};
