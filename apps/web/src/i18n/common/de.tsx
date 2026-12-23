import type { LinkTo } from '../en';
import { de as format } from '../formats/de';
import type { CommonTexts } from './en';

const damaged: ReadonlyArray<readonly [RegExp, (name: string) => string]> = [
  [/its end is missing/, () => 'Das Ende fehlt'],
  [/its directory cannot be read/, () => 'Das Inhaltsverzeichnis ist nicht lesbar'],
  [/"(.+)" cannot be read/, (name) => `„${name}“ ist nicht lesbar`],
  [/"(.+)" does not match its checksum/, (name) => `„${name}“ passt nicht zur Prüfsumme`],
  [/"(.+)" cannot be unpacked/, (name) => `„${name}“ lässt sich nicht entpacken`],
];

export const de: CommonTexts = {
  format,

  notice: { info: 'Hinweis', warning: 'Warnung', error: 'Fehler', good: 'OK' },
  copy: { link: 'Link kopieren', linkCopied: 'Link kopiert.', copied: 'Kopiert.', blocked: 'Kopieren ist in diesem Browser gesperrt.' },

  levels: {
    normal: 'Normal',
    own: 'Eigene Grenzen',
    asSliced: 'wie geslict',
    off: 'aus',
    atMost: (share) => `≤ ${share}`,
    travel: (speed) => `Leerfahrten ${speed}\u00a0mm/s`,
    print: (speed) => `Drucken ${speed}\u00a0mm/s`,
    accel: (accel) => `Beschleunigung ${accel}\u00a0mm/s²`,
    avoid: (bands) => `nicht ${bands}\u00a0mm/s`,
    auxFan: (share) => `Hilfslüfter ${share}`,
    partFan: (share) => `Bauteillüfter ${share}`,
    coverFan: (share) => `Lüfter der Abdeckung ${share}`,
    and: ', ',
    nothing: 'nichts begrenzt',
    caps: {
      travelSpeed: { label: 'Tempo der Leerfahrten', hint: 'Bewegungen, bei denen nichts extrudiert wird' },
      printSpeed: { label: 'Drucktempo', hint: 'Bewegungen, bei denen extrudiert wird' },
      accel: { label: 'Beschleunigung in XY', hint: 'Wie hart der Druckkopf anfährt und bremst' },
      squareCornerVelocity: { label: 'Tempo in Ecken', hint: 'So schnell geht es durch eine scharfe Ecke' },
      zAccel: { label: 'Beschleunigung in Z', hint: 'Wie hart das Bett bei einem Z-Hop umkehrt' },
      zVelocity: { label: 'Tempo in Z', hint: 'Tempo des Betts bei einem Z-Hop' },
      dockSpeed: { label: 'Tempo am Dock', hint: 'Tempo des Druckkopfs rund um einen Werkzeugwechsel' },
      auxFanMax: { label: 'Hilfslüfter', hint: 'Obergrenze für den Lüfter im Druckraum' },
      coverFanMax: { label: 'Lüfter der Abdeckung', hint: 'Seine niedrigste Drehzahl. Wird es im Druckraum warm, dreht der Drucker ihn trotzdem auf' },
      partFanMax: { label: 'Bauteillüfter', hint: 'Obergrenze für die Kühlung des Drucks' },
    },
  },

  chart: {
    showChart: 'Diagramm zeigen',
    showTable: 'Tabelle zeigen',
    legend: 'Legende',
    sliced: 'Original',
    total: 'Summe',
    above: (value, unit) => `über ${value} ${unit}`,
    fromTo: (from, to, unit) => `${from} bis ${to} ${unit}`,
    noTime: (name) => `${name}: keine Zeit erfasst.`,
    most: (name, most, highest) => `${name}: die meiste Zeit bei ${most}, höchster genutzter Bereich ${highest}.`,
    empty: 'Für diesen Abschnitt wurde keine Bewegung erfasst.',
    keys: (title) => `${title}. Mit den Pfeiltasten nach links und rechts gehst du die Bereiche durch.`,
    timeInBand: { s: 'Sekunden je Bereich', min: 'Minuten je Bereich', h: 'Stunden je Bereich' },
    band: (range, sliced, name, quiet) => `${range}: Original ${sliced}, ${name} ${quiet}.`,
  },

  days: ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'],

  sampleFailed: (status) => `Das Beispiel ließ sich nicht laden (Fehler ${status}).`,

  qr: {
    tooLong: 'Dieser Plan ist zu lang für einen QR-Code. Nimm stattdessen den Link.',
    dense: 'Ein langer Zeitplan ergibt einen feinen Code. Wenn dein Handy ihn nicht lesen kann, kopiere den Link oder nimm längere Blöcke.',
  },

  printSteps: {
    untested: 'Noch niemand hat eine Datei von Hush auf einem echten U1 gedruckt. Diese Schritte stammen aus der Druckersoftware von Snapmaker und aus dem, was Besitzer und Mitarbeiter von Snapmaker im Forum schreiben.',
    plain: (how) => (
      <>
        <strong>Halte die leise Datei als reinen G-Code bereit.</strong> Der Drucker zeigt nur reine <code>.gcode</code>-Dateien an. {how}
      </>
    ),
    open: (
      <>
        <strong>Öffne den Drucker im Browser.</strong> Tippe an einem Computer im selben Heimnetz die Adresse des Druckers in die Adresszeile. Dann öffnet sich die Webseite des Druckers. Sie heißt Fluidd.
      </>
    ),
    upload: (
      <>
        <strong>Lade die leise Datei dort hoch.</strong> Starte den Druck nicht aus Fluidd.
      </>
    ),
    start: (forum: LinkTo) => (
      <>
        <strong>Starte den Druck am Touchscreen des Druckers.</strong> Das ist wichtig, wenn ein Druck mehrere Farben hat. Am Touchscreen gestartet, ordnet der Drucker deine eingelegten Filamente den
        Werkzeugköpfen zu. Aus Fluidd gestartet, tut er das nicht: Dann gelten die Nummern der Werkzeugköpfe aus der Datei. {forum('Mitarbeiter von Snapmaker haben das im Forum bestätigt')}.
      </>
    ),
    waits: (howLong) => (
      <>
        <strong>Drücke so bald wie möglich auf Start und geh dann ins Bett.</strong> Der Drucker steht {howLong} still, mit ausgeschalteten Heizungen, gezählt ab deinem Druck auf Start, und zeigt an, wie lange
        noch. Abbrechen geht jederzeit.
      </>
    ),
    timed: (
      <>
        <strong>Starte möglichst zu der Zeit, die du angegeben hast.</strong> Danach richten sich die leisen Abschnitte. Wenn du viel später startest, lass die Datei noch einmal durch Hush laufen.
      </>
    ),
  },

  engine: {
    errors: {
      'not-u1': (said) => {
        const model = said.match(/sliced for "(.+)", not for/)?.[1];
        return `${model === undefined ? 'In dieser Datei steht nicht, für welchen Drucker sie geslict wurde.' : `Diese Datei wurde für „${model}“ geslict, nicht für einen Snapmaker U1.`} Hush verlässt sich auf die Firmware des U1 und könnte bei einem anderen Drucker nur raten.`;
      },
      'not-sliced': (said) => {
        const project = said.match(/^(.+) is a 3MF project/)?.[1];
        return project === undefined
          ? 'Das sieht nicht nach einem geslicten Druck aus: Es gibt weder Druckereinstellungen noch Schichten. Exportiere die Platte aus deinem Slicer als G-Code und versuche es noch einmal.'
          : `${project} ist ein 3MF-Projekt ohne geslicten G-Code. Slice es zuerst und exportiere es als .gcode.3mf.`;
      },
      'breaks-off': () =>
        'Dieser Druck ist nicht vollständig: Die Datei bricht ab, bevor die Zeilen kommen, die den Druck beenden und die Heizungen ausschalten. Exportiere sie noch einmal oder kopiere sie neu.',
      'edited-after-hush': (said) =>
        `Zeile ${said.match(/^Line (\d+)/)?.[1] ?? '?'} trägt einen Vermerk von Hush, der nicht mehr zu ihr passt. Die Datei wurde nach Hush noch geändert, deshalb lässt sich das Original nicht genau wiederherstellen.`,
      'already-hushed': () => 'Diese Datei trägt schon Vermerke von Hush. Stelle zuerst das Original wieder her.',
      damaged: (said) => {
        for (const [pattern, how] of damaged) {
          const found = said.match(pattern);
          if (found) return `Diese 3MF-Datei ist beschädigt oder nur zum Teil kopiert: ${how(found[1] ?? '')}. Exportiere sie noch einmal aus deinem Slicer.`;
        }
        return null;
      },
      'not-started': () => 'Das Rechenprogramm der Seite ließ sich nicht starten.',
      unreadable: () => 'Das Rechenprogramm der Seite hat ein Ergebnis geschickt, das nicht lesbar war.',
    },
  },

  printer: {
    untested: 'Noch nicht am Drucker getestet',
    yours: 'Deine Drucker',
    ready: 'Klipper ist bereit.',
    notReady: (state, message) => `Klipper ist nicht bereit (${state}${message ? `: ${message}` : ''}).`,
    find: 'Meinen Drucker suchen',
    findNote: 'Du kennst die Adresse nicht? Hush fragt jede Adresse in deinem Netzwerk. Das dauert etwa 3 Sekunden.',
    looking: 'Suche in deinem Netzwerk.',
    none: (where, others) =>
      `In ${where} hat kein Snapmaker U1 geantwortet. Ist er an und im selben Netzwerk wie dieser Computer?${others ? ' Diese anderen Drucker haben geantwortet:' : ''}`,
    foundOne: (where) => `Gefunden in ${where}.`,
    foundSome: (where) => `Gefunden in ${where}:`,
    another: 'Ein anderer Drucker mit Klipper',
    inUse: 'Ausgewählt',
    use: 'Diesen nehmen',
    useAt: (address) => `Den Drucker unter ${address} nehmen`,
    nameFirst: 'Ein Name, falls du mehrere Drucker hast',
    nameNext: 'Ein Name für diesen Drucker',
    nameExample: 'schlafzimmer',
    keep: 'Drucker merken',
    keepNote: 'Er kommt in deine Einstellungen von Hush. Dort finden ihn auch hush status, hush on und hush send.',
    address: 'Adresse des Druckers in deinem Netzwerk',
    test: 'Verbindung testen',
    addressNote: 'Sie bleibt in diesem Browser. Es ist dieselbe Adresse, unter der du den Drucker im Browser öffnest.',
    asking: 'Frage den Drucker.',
    connected: (base) => `Verbunden mit ${base}.`,
    macros: 'Die Makros von Hush sind installiert.',
    noMacros: 'Die Makros von Hush sind nicht installiert.',
    send: {
      title: 'Oder von hier aus schicken',
      about: 'Diese Seite läuft auf deinem eigenen Computer und kann die Datei deshalb für dich auf den Drucker legen. Sie lädt nur hoch. Den Druck startet sie nicht.',
      go: 'An den Drucker schicken',
      as: (name, plate) => (
        <>
          Kommt an als {name}
          {plate ? ', der reine G-Code der gezeigten Platte.' : '.'}
        </>
      ),
      sending: 'Wird gesendet. Bei einer großen Datei kann das ein paar Minuten dauern.',
      sent: (path) => (
        <>
          Gesendet. Die Datei liegt auf dem Drucker als {path}. Starte sie jetzt am Touchscreen des Druckers, nicht in Fluidd, damit der Drucker deine Filamente den Werkzeugköpfen zuordnet.
        </>
      ),
    },
  },
};
