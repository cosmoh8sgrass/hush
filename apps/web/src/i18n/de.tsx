import { PATHS } from '../lib/route';
import follow from '../pages/home/product/follow-de.webp';
import resultPhone from '../pages/home/product/result-phone-de.webp';
import result from '../pages/home/product/result-de.webp';
import { pair, steps, type LinkTo, type Texts } from './en';
import { de as format } from './formats/de';

export const de: Texts = {
  number: format.number,
  duration: format.duration,
  percent: format.percent,

  titles: {
    [PATHS.home]: 'Hush: Nachtmodus für den Snapmaker U1',
    [PATHS.quiet]: 'Datei leise machen · Hush',
    [PATHS.follow]: 'Dein Druck · Hush',
    [PATHS.test]: 'Testdruck · Hush',
  },
  skip: 'Zum Inhalt springen',

  header: {
    main: 'Hauptmenü',
    how: 'So geht’s',
    proof: 'Nachweis',
    meter: 'Messen',
    printer: 'Am Drucker',
    test: 'Testdruck',
    quiet: 'Datei leise machen',
    toLight: 'Zur hellen Ansicht wechseln',
    toDark: 'Zur dunklen Ansicht wechseln',
    light: 'Helle Ansicht',
    dark: 'Dunkle Ansicht',
    openMenu: 'Menü öffnen',
    closeMenu: 'Menü schließen',
    language: 'Sprache',
  },

  footer: {
    about: 'Nachtmodus für den Snapmaker U1. Freie Software unter der GPL-3.0-or-later.',
    use: 'Benutzen',
    read: 'Nachlesen',
    source: 'Quellcode',
    check: 'Selbst nachprüfen',
    compare: 'Andere Wege zum leisen Druck',
    twoFiles: 'Zwei Dateien vergleichen',
    help: 'Wenn etwas nicht klappt',
    documents: 'Dokumente',
    downloads: 'Downloads',
    problem: 'Problem melden',
    privacy: 'Keine Statistik, keine Cookies, kein Hochladen.',
    hosted: 'Die Seite verbindet sich nur mit sich selbst.',
    local: 'Diese Kopie läuft bei dir zu Hause. Sie verbindet sich nur mit dem Rechner, auf dem sie läuft, und mit der Druckeradresse, die du angibst.',
    marks: 'Kein Produkt von Snapmaker. Snapmaker und U1 sind Marken ihres Inhabers.',
  },

  sliced: 'Original',

  hero: {
    title: <>Nachtmodus für deinen Snapmaker&nbsp;U1</>,
    lede: 'Hush schreibt deine geslicte Datei so um, dass der Drucker sich sanft bewegt, während du schläfst. Was das an Zeit kostet, siehst du vor dem Druck.',
    quiet: 'Datei leise machen',
    measure: 'Du hast einen U1? Miss nach',
    english: 'Diese Seite, „Datei leise machen“ und „Testdruck“ gibt es auf Deutsch. Was mit „EN“ markiert ist, ist auf Englisch.',
    show: 'Den Druck auf einer Stufe zeigen',
    travel: 'Leerfahrten bis',
    takes: 'Der Druck dauert',
    note: 'Jeder Hügel ist eine Schicht eines echten vierfarbigen Drucks, so hoch wie das geplante Tempo des Druckkopfs.',
  },

  replay: {
    title: 'Dieselben Wege, nur ohne Hetze',
    lede: 'Links das Original, rechts die Stufe Night: beide fahren denselben Weg. Wähle eine Seite, um ihre Motoren zu hören.',
    failed: 'Die Aufzeichnung konnte nicht geladen werden.',
    player: {
      sliced: 'Original',
      finished: 'fertig',
      motor: 'Motor',
      path: (side, seconds, speed) => `${side}: Der Weg dauert ${seconds} Sekunden, mit bis zu ${speed}\u00a0mm/s.`,
      hear: 'Motoren anhören',
      off: 'Aus',
      play: 'Start',
      pause: 'Pause',
      position: 'Stelle in Sekunden',
      travel: 'Dünne Linien: Leerfahrten',
      notRecorded: 'Keine Aufnahme.',
      tenths: (value) => format.decimal(value, 1),
      note: 'Die Töne sind aus den geplanten Motorschritten berechnet und auf beiden Seiten gleich laut. Tonhöhe und Rhythmus stimmen mit dem Plan überein, die Lautstärke sagt nichts aus.',
    },
    caption: (least, most, whole) =>
      `Sechzehn Sekunden eines vierfarbigen Drucks mit einem Werkzeugwechsel, in Echtzeit. Beide Seiten fahren exakt dieselben Wege. Über den ganzen Druck gerechnet kommen mit Night ${least} bis ${most} zu ${whole} dazu, je nachdem, wie schnell die Düsen heizen.`,
  },

  hours: {
    title: 'Nur in den Stunden, in denen es zählt',
    lede: 'Schichten in deiner Ruhezeit werden sanft gedruckt. Alle anderen genau so, wie du sie geslict hast.',
    quietHours: 'Ruhezeit',
    starts: 'Druckbeginn',
    takes: 'Dauer im Original',
    level: 'Stufe für die Ruhezeit',
    answer: (from, to, done, later) => (
      <>
        Leise von {from} bis {to}. Fertig um {done}, {later} als im Original.
      </>
    ),
    later: (time) => `${time} später`,
    nothing: (done) => `Fertig um ${done}, noch vor der Ruhezeit. Nichts wird langsamer.`,
    note: (adds, level) =>
      `Eine Skizze: Sie rechnet mit den ${adds}, die ${level} beim einfarbigen Beispiel dieses Projekts kostet. Für deine eigene Datei plant Hush jede Bewegung und nennt die echten Umschaltzeiten.`,
  },

  pictures: { result, resultPhone, follow },

  result: {
    title: 'Du weißt vorher, wann er fertig ist',
    lede: 'Zieh eine Datei auf die Seite. Zu jeder Stufe steht da, wann sie fertig wäre. Und Hush zählt die Stöße, die übrig bleiben: das harte Anfahren und Bremsen, das der Tisch weitergibt.',
    picture:
      'Die Ergebnisseite für einen Beispieldruck: leise ab 21:49, fertig um 22:41, 8 Minuten später als im Original, und aus 10.916 Stößen wird keiner. Darunter der Druck auf jeder Stufe an einer gemeinsamen Uhr.',
    more: 'Mit einem Beispiel ausprobieren',
  },

  printer: {
    title: 'Oder einmal am Drucker einstellen',
    lede: 'Gib dem U1 deine Nachtstunden. Ab 22:00 hält er sich zurück, egal was du druckst und aus welchem Slicer es kommt. Am Morgen lässt er wieder los. Keine Datei muss umgeschrieben werden.',
    picture:
      'Die Druckerseite während eines Drucks, auf Englisch: Der leise Modus ist bis 07:00 an, Höchsttempo 200\u00a0mm/s statt der verlangten 500, Beschleunigung 2.500\u00a0mm/s² statt 10.000.',
    caption: 'Die Seite von hush ui, verbunden mit der Firmware von Snapmaker auf einem PC. Auf einem echten U1 hat das noch niemand ausprobiert.',
    more: 'Was dabei auf den Drucker kommt',
  },

  phone: {
    title: 'Nimm den Druck mit ins Bett',
    follow: {
      title: 'Zusehen',
      text: 'Code scannen, und das Handy zählt bis zur nächsten Änderung und bis zum Ende. Es richtet sich nach dem Plan und braucht keine Verbindung zum Drucker.',
      picture: 'Ein Handy: Leise, bis er fertig ist. Noch 37 Minuten, fertig um 22:41.',
    },
    log: {
      title: 'Wie war die Nacht?',
      text: 'Leg das Handy ans Bett. Am Morgen zeigt es, wann es am lautesten war und welche Schicht gerade gedruckt wurde. Es speichert Pegel, nie Ton.',
      picture: 'Ein Handy mit dem Protokoll einer Nacht, auf Englisch: am lautesten um 22:24, ein Diagramm mit jeder Minute und was der Druck gerade tat.',
      caption: 'Die Aufnahme auf diesem Bild ist simuliert.',
    },
    more: 'Den Geräuschmesser öffnen',
  },

  terminal: {
    title: 'Jeder Export, ganz von allein',
    lede: 'Nenne den Ordner, in den dein Slicer exportiert. Jede Datei, die dort landet, bekommt eine leise Kopie. In Chrome oder Edge kann das auch die Webseite, und OrcaSlicer kann seine Drucke durch Hush hindurch schicken.',
    label: 'Was der Befehl ausgibt',
    more: 'Die Kommandozeile für Windows, macOS und Linux',
  },

  rest: {
    title: 'Und mehr, wenn du es brauchst',
    presets: pair('Leise Profile', 'Für Snapmaker Orca und OrcaSlicer, aus den mitgelieferten Profilen oder aus deinem eigenen.'),
    own: pair('Eigene Grenzen', 'Tempo, Beschleunigung und jeder Lüfter, statt einer Stufe.'),
    time: pair('Eine feste Zeit', 'Die Stufe gibt gerade so viel nach, dass der Druck rechtzeitig fertig ist.'),
    start: pair('Wann anfangen?', 'Der nächste Tag Stunde für Stunde, jeweils mit Ende und Stößen. Bei mehreren Drucken auch, welcher zuerst.'),
    undo: pair('Rückgängig', 'Aus der leisen Datei wird wieder das Original, Byte für Byte.'),
    home: pair('Smart Home', 'Ein Knopf auf dem Handy oder Home Assistant schaltet den leisen Modus.'),
    share: pair('Ergebnis behalten', 'Als Bild, als Text oder im Kalender.'),
    offline: pair('Ohne Internet', 'Die Seite einmal öffnen oder installieren, danach geht es offline.'),
  },

  changes: {
    title: 'Langsamer wird, was du hörst. Das Teil bleibt gleich.',
    lede: 'Night neben einem Standardprofil. Form, Extrusion und Temperaturen werden nie verändert.',
    travel: { title: 'Schnelle Fahrten', heard: 'Motoren und Riemen heulen', what: 'Leerfahrt' },
    accel: { title: 'Hartes Anfahren', heard: 'Ein Schubs für den Rahmen', what: 'Beschleunigung' },
    bed: { title: 'Z-Hops', heard: 'Ein dumpfer Schlag bei jedem', what: 'Beschleunigung des Betts' },
    dock: { title: 'Werkzeugwechsel', heard: 'Ein Klacken am Dock', what: 'Tempo am Dock' },
    fromTo: (what, from, to) => `${what} von ${from} auf ${to}`,
    from: (what, from) => `${what}, vorher ${from}`,
    more: 'Alle Regeln und der Firmware-Befehl dahinter',
  },

  evidence: {
    title: 'Bewegung für Bewegung geprüft, im Firmware-Code von Snapmaker',
    lede: 'Jedes Quadrat ist eine leise Datei, die die Firmware des U1 auf einem PC geplant hat. Sie hat alle angenommen, und in keiner leisen Schicht lag eine Bewegung über einer Grenze, die eine Datei setzen kann. Was ein PC nicht prüfen kann, ist der Klang.',
    picture: (accepted, runs) => `${accepted} von ${runs} Läufen angenommen`,
    accepted: (accepted, runs) => (
      <>
        {accepted} <span>von {runs}</span>
      </>
    ),
    acceptedWhat: (files) => `leise Dateien angenommen, aus ${files} geslicten Dateien auf drei Stufen`,
    moves: 'Bewegungen in leisen Schichten mit den Grenzen der Stufe verglichen',
    over: 'Bewegungen über einer Grenze, die eine Datei setzen kann',
    more: 'Selbst nachprüfen, hier im Browser',
  },

  chooser: {
    title: 'Was passt zu mir?',
    lede: 'Hush läuft auf dieser Seite, auf deinem Rechner, im Slicer oder auf dem Drucker. Zwei oder drei Antworten zeigen dir, wo.',
    often: { ask: 'Was soll leise werden?', once: 'Dieser eine Druck', nights: 'Jeder Druck in der Nacht', always: 'Jeder Druck, Tag und Nacht' },
    onPrinter: {
      ask: 'Darf Hush eine Datei auf den Drucker legen?',
      hint: 'Eine kleine Makrodatei. Sie braucht den Advanced Mode, aber keinen Root-Zugang, und ein Befehl nimmt sie wieder herunter.',
      yes: 'Ja',
      no: 'Nein, der Drucker bleibt, wie er ist',
    },
    slicer: { ask: 'Welchen Slicer benutzt du?', other: 'Einen anderen' },
    command: 'Was du eintippst',
    copying: { copy: 'Kopieren', copied: 'Kopiert', blocked: 'Kopieren ist gesperrt' },
    download: 'Kommandozeile holen',
    ways: {
      page: {
        title: 'Die Datei hier leise machen',
        steps: steps(
          'Slice wie immer und exportiere die Platte als G-Code.',
          'Zieh die Datei auf die Seite. Wähle eine Stufe und, wenn du willst, deine Ruhezeit.',
          'Lade die leise Datei in Fluidd hoch und starte sie am Touchscreen.',
        ),
        note: 'Nichts zu installieren, und deine Datei verlässt den Browser nicht.',
        go: 'Datei leise machen',
      },
      printer: {
        title: 'Nachtstunden im Drucker',
        steps: steps(
          'Schalte am Touchscreen den Advanced Mode ein (Settings, Maintenance).',
          'Tippe das hier einmal ein, mit deinen Stunden und der Adresse, unter der du Fluidd öffnest.',
          'Drucke wie immer, aus jedem Slicer. Der Drucker achtet auf die Uhr.',
        ),
        note: 'Beim ersten Mal startet die Firmware des Druckers neu. Getestet mit der Firmware von Snapmaker auf einem PC, noch nicht auf einem echten U1.',
        go: 'Ansehen, was es tut',
      },
      watch: {
        title: 'Ein Ordner, den Hush beobachtet',
        steps: steps(
          'Such dir einen Ordner für deine geslicten Dateien aus.',
          'Lass ihn von der Kommandozeile beobachten. In Chrome oder Edge macht „Ordner beobachten“ auf dieser Seite dasselbe.',
          'Exportiere wie immer dorthin und drucke die Kopie, die auf _hush endet.',
        ),
        note: 'Die Ruhezeit wird ab dem Export gerechnet. Starte den Druck also bald danach.',
        go: 'Ordner im Browser beobachten',
      },
      relay: {
        title: 'Ein Zwischenhalt auf dem Weg zum Drucker',
        steps: steps(
          'Starte das Relay auf deinem Rechner, mit der Adresse, unter der du Fluidd öffnest.',
          'Öffne in OrcaSlicer die Verbindungseinstellungen des Druckers: Host Type „Octo/Klipper“, Hostname http://127.0.0.1:4875.',
          'Schicke Drucke wie immer. Beim Drucker kommen sie leise an.',
        ),
        note: 'Getestet mit den Anfragen von OrcaSlicer und der Firmware von Snapmaker auf einem PC, noch nicht mit dem Programm selbst und einem Drucker.',
        go: 'Kommandozeile holen',
      },
      presets: {
        title: 'Leise Profile im Slicer',
        steps: steps(
          'Lade die Night-Profile herunter. Die ZIP-Datei nicht entpacken.',
          'In Snapmaker Orca: Datei, Importieren, Konfigurationen importieren (englisch: File, Import, Import Configs).',
          'Wähle unter Prozess den Zwilling deines Profils, etwa „Hush Night 0.20mm Standard“.',
        ),
        note: 'Profile bremsen nur den Druckkopf. Der Schlag des Betts und die Werkzeugwechsel bleiben. Eine leise Datei dämpft auch die.',
        go: 'Profile herunterladen',
      },
    },
  },

  measure: {
    title: 'Gemessen hat es noch niemand. Machst du den Anfang?',
    text: 'Code macht kein Geräusch, deshalb steht hier keine Dezibelzahl. Wenn du einen U1 hast, drucke den fertigen Test. Er wechselt von selbst zwischen normal und Night, und dein Handy hört den Unterschied.',
    needs: (grams) => `Einmal tippen, ${grams}\u00a0g PLA, etwa eine halbe Stunde.`,
    get: 'Testdruck holen',
    picture: 'Der Geräuschmesser auf einem Handy, während er einem Testdruck zuhört, auf Englisch, mit einem Knopf: Die erste Schicht beginnt.',
  },

  questions: {
    title: 'Fragen',
    list: {
      quieter: {
        question: 'Wie viel leiser wird es?',
        answer: (how: LinkTo, test: LinkTo) => (
          <>
            Das weiß noch niemand, deshalb steht hier keine Zahl. Hush senkt die Geschwindigkeiten und Beschleunigungen, bei denen Motoren heulen und Rahmen zittern. {how('So funktioniert es')} erklärt,
            warum das leiser sein sollte. Der {test('Testdruck')} und ein Handy sagen es dir für deinen Drucker und dein Zimmer.
          </>
        ),
      },
      longer: {
        question: 'Wie viel länger dauert ein Druck?',
        answer: (evening, night, silent) =>
          `Bei den zwei Beispielen dieses Projekts dauert ein durchgehend leiser Druck auf Evening ${evening} länger, auf Night ${night} und auf Silent ${silent}. Mit einer Ruhezeit werden nur die Schichten darin langsamer. Den Wert für deine eigene Datei siehst du vor dem Druck.`,
        range: (from, to) => `${from} bis ${to}`,
      },
      slider: {
        question: 'Kann ich nicht einfach das Tempo herunterdrehen?',
        answer: (longer, left, compare: LinkTo) => (
          <>
            Doch, und wenn der Druck schon läuft, hilft das am schnellsten. Die Beschleunigungen bleiben aber, wie sie sind: Bei halbem Tempo dauert das einfarbige Beispiel {longer} länger, und {left} der harten
            Stöße sind noch da. {compare('Alle Wege nebeneinander')}.
          </>
        ),
      },
      printer: {
        question: 'Muss ich am Drucker etwas ändern?',
        answer: (printer: LinkTo) => (
          <>
            Nein. Hush schreibt die geslicte Datei um und benutzt dabei nur Befehle, die die originale Firmware des U1 schon kennt. Wenn du es lieber einmal einstellst:{' '}
            {printer('Der Drucker kann die Nachtstunden auch selbst einhalten')}.
          </>
        ),
      },
      compensation: {
        question: 'Firmware 2.2.0 hat Motor Vibration Compensation. Brauche ich Hush dann noch?',
        answer: (printer: LinkTo) => (
          <>
            Nimm beides. Die Funktion von Snapmaker korrigiert die Schritte der Motoren und ist aus, bis du sie kalibrierst. Hush macht die Motoren langsamer und dämpft auch Anfahren, Bremsen,
            Ecken, das Bett und die Werkzeugwechsel. Auf Night bleibt ein Druck außerdem in dem Bereich, den die Kalibrierung prüft. {printer('So schaltest du sie ein')}.
          </>
        ),
      },
      uploaded: {
        question: 'Wird meine Datei hochgeladen?',
        answer:
          'Nein. Sie wird in deinem Browser gelesen und umgeschrieben. Hinter der Seite steht kein Programm, das eine Datei annehmen könnte, und ihre Sicherheitsregeln lassen den Browser Verbindungen zu anderen Adressen sperren.',
      },
      look: {
        question: 'Sieht das Teil anders aus?',
        answer:
          'Form, Extrusion und Temperaturen bleiben genau wie geslict. Eine langsamere Außenwand neben einer unveränderten kann man als Unterschied im Glanz sehen. Deshalb behalten die Außenwände mit einer Ruhezeit ihr Tempo, außer du schaltest das ab.',
      },
      real: {
        question: 'Lief es schon auf einem echten U1?',
        answer: (accepted, runs) =>
          `Noch nicht. ${accepted} von ${runs} leisen Dateien hat der Firmware-Code von Snapmaker auf einem PC angenommen, aber gedruckt hat noch niemand eine. Bleib bei den ersten Schichten in der Nähe, wie bei jeder neuen Datei.`,
      },
      cost: {
        question: 'Was kostet es?',
        answer: (source: LinkTo) => (
          <>Nichts. Hush ist freie Software unter der GPL. {source('Der Quellcode liegt auf GitHub')}, dazu eine Kommandozeilen-Version für Windows, macOS und Linux.</>
        ),
      },
    },
  },

  morning: { title: 'Aufwachen, und der Druck ist fertig' },
};
