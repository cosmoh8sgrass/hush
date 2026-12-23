import type { TestTexts } from './en';

export const de: TestTexts = {
  title: 'Du hast einen U1? Miss nach.',
  lede: 'Wie viel leiser Hush einen echten U1 macht, hat noch niemand gemessen. Diese Drucke wechseln von selbst zwischen normal und leise, und dein Handy hört den Unterschied. Du brauchst ein Handy, etwas PLA und ein ruhiges Zimmer.',

  pick: 'Such dir einen Testdruck aus',
  prints: {
    one: { title: 'Eine Farbe', answers: 'Wie viel leiser ist Night?', needs: (grams) => `${grams}\u00a0g PLA in Werkzeugkopf 1` },
    four: { title: 'Vier Farben, mit Werkzeugwechseln', answers: 'Wie viel leiser ist Night, die Werkzeugwechsel eingeschlossen?', needs: (grams) => `${grams}\u00a0g PLA, verteilt auf alle vier Werkzeugköpfe` },
    levels: { title: 'Alle drei Stufen', answers: 'Reicht Evening, oder brauche ich Night oder Silent?', needs: (grams) => `${grams}\u00a0g PLA in Werkzeugkopf 1` },
  },
  about: (duration) => `Etwa ${duration}, mit Aufheizen`,
  failed: 'Der Testdruck ließ sich nicht erstellen.',

  file: {
    title: 'Bring die Datei auf den Drucker',
    download: 'Testdruck herunterladen',
    making: 'Die Datei entsteht',
    text: 'Geslict mit dem U1-Profil, das Snapmaker Orca mitbringt: 0,4-mm-Düse, PLA, texturierte PEI-Platte. Öffne die Adresse des Druckers in einem Browser (Fluidd) und lade die Datei dort hoch. Drücke noch nicht auf Start.',
  },
  meter: {
    title: 'Öffne den Geräuschmesser auf dem Handy',
    scan: (blocks) =>
      `Scanne den Code. Darin steckt der Zeitplan dieses Drucks${blocks === null ? '' : ` mit ${blocks} Blöcken`}, damit der Geräuschmesser weiß, wann der Druck leise ist. Leg das Handy etwa 1\u00a0m vom Drucker entfernt hin, nicht auf denselben Tisch, und folge den Schritten auf dem Bildschirm. Der Geräuschmesser spricht Englisch.`,
    here: (link) => <>{link('Oder öffne den Geräuschmesser hier')}, wenn du das gerade auf dem Handy liest.</>,
    code: 'QR-Code, der den Geräuschmesser für diesen Testdruck öffnet',
  },
  start: {
    title: 'Starte den Druck am Touchscreen',
    text: 'Der Drucker heizt auf und zieht vorn auf der Platte eine gerade Linie. Wenn er weiterfährt und die erste Schicht beginnt, tippe einmal auf das Handy. Lass das Zimmer dann in Ruhe, bis der Druck fertig ist.',
    colours: (forum) => <>Starte ihn am Touchscreen, nicht in Fluidd. Nur dann {forum('ordnet der Drucker deine Filamente zu')}.</>,
  },
  post: {
    title: 'Schreib uns, was herauskommt',
    difference: 'Der Geräuschmesser zeigt leise minus normal in dB und wie genau das ist, oder er sagt, dass kein klarer Unterschied zu hören ist.',
    levels: 'Der Geräuschmesser zeigt, wie viel jede Stufe bringt und wie genau das ist, und welche davon reicht.',
    how: (form) => (
      <>
        Jede Antwort hilft. Tippe auf <strong lang="en">Copy result</strong> und füge das Ergebnis in ein {form('Formular auf GitHub')} ein. Kein Ton verlässt das Handy.
      </>
    ),
  },
  before: {
    title: 'Bevor du druckst',
    text: 'Snapmakers eigene Firmware hat diese Datei auf einem PC angenommen. Auf einem echten U1 hat sie aber noch niemand gedruckt. Bleib bei den ersten Schichten in der Nähe, wie bei jeder neuen Datei. Wenn du den Druck mittendrin abbrichst, starte den Drucker vor dem nächsten Druck neu: Bis dahin gelten die leisen Grenzen weiter.',
  },
  own: (quiet) => <>Lieber mit einem Druck, den du sowieso brauchst? Schalte unter {quiet('Datei leise machen')} den A/B-Test ein. Der Druck braucht 40 Schichten und mindestens etwa 20 Minuten.</>,
};
