# Hush: Nachtmodus für den Snapmaker U1

[English](README.md) · **Deutsch** · [简体中文](README.zh-CN.md)

[![Nachtmodus für den Snapmaker U1. Hügel aus den geplanten Geschwindigkeiten eines Drucks: links hoch, wie gesliced mit 500 mm/s, rechts flach, auf Night mit 200 mm/s.](docs/images/cover.png)](https://u1-hush.cosmocodm2518.workers.dev/#/?lang=de)

**Hush schreibt deine geslicte Datei so um, dass sich der U1 sanft bewegt, während du schläfst.** Den ganzen Druck lang oder nur in den Schichten, die in deine Ruhezeit fallen. Was das an Zeit kostet, siehst du vor dem Druck. Mit der Firmware ab Werk, auf dem Drucker wird nichts installiert.

### [Im Browser ausprobieren](https://u1-hush.cosmocodm2518.workers.dev/#/?lang=de) · [Welcher Weg passt zu mir?](https://u1-hush.cosmocodm2518.workers.dev/#/?lang=de&ways)

Wenn du gerade keine Datei hast, nimm einen der Beispieldrucke. Deine eigene Datei verlässt den Browser nicht. Die Startseite, „Datei leise machen“, „Druck verfolgen“ und „Testdruck“ gibt es auf Deutsch. Die übrigen Seiten und die ausführlichen Dokumente sind auf Englisch.

![Dieselben Bewegungen eines vierfarbigen Drucks, wie gesliced und auf Night, nebeneinander in Echtzeit](docs/media/replay.gif)

*Sechzehn Sekunden aus einem vierfarbigen Druck mit einem Werkzeugwechsel, in Echtzeit: genau dieselben Bewegungen, links mit 500 mm/s, rechts mit 200.*

> **Du hast einen U1?** Bisher hat niemand gemessen, wie viel leiser er wird. Deshalb steht hier keine Dezibelzahl. Drucke den [fertigen Test](https://u1-hush.cosmocodm2518.workers.dev/#/test): 8 g PLA, 28 Minuten, einmal aufs Handy tippen.

## Warum

Besitzer berichten, dass der U1 laut ist: Leerfahrten mit 500 mm/s, ein dumpfer Schlag vom Druckbett bei jedem Z-Hop, ein Klacken am Dock bei jedem Werkzeugwechsel, dazu die Lüfter. Am Touchscreen gibt es keinen leisen Modus, und alle 18 Profile, die Snapmaker Orca für ihn mitbringt, fahren mit vollem Tempo.

Von Hand bremsen reicht nicht. Die geslicte Datei setzt die Beschleunigung bei jedem Wechsel zwischen Wand, Füllung und Leerfahrt neu, in unserem vierfarbigen Beispiel 2.024-mal. Hush ändert genau diese Zeilen.

## Was du bekommst

| | Original | Evening | Night | Silent |
|---|---:|---:|---:|---:|
| Tempo der Leerfahrten, mm/s | 500 | 300 | 200 | 120 |
| Härtester Stoß beim Anfahren und Bremsen, × Original | 1 | 0,5 | 0,25 | 0,12 |
| Tonhöhe der Motoren, kHz | 2,5–3,5 | 1,5–2,1 | 1,0–1,4 | 0,60–0,85 |
| Harte Stöße in einem vierfarbigen Druck | 16.093 | 209 | 60 | 60 |
| Derselbe Druck dauert | 1 h 16 min | 4–6 min länger | 11–17 min länger | 27–36 min länger |

Wie viel länger, hängt davon ab, wie schnell die Düsen heizen. Das kann ein PC nicht prüfen.

- **Ruhezeit.** Nur die Schichten zwischen zum Beispiel 22:00 und 07:00 werden langsamer. Der Rest druckt genau wie gesliced.
- **Fertig bis.** Du sagst, wann der Druck fertig sein muss. Hush lockert die Grenzen gerade so weit, dass es klappt.
- **Nicht nur der Druckkopf.** Auch das Druckbett, die Werkzeugwechsel und zwei der Lüfter werden ruhiger.
- **Nichts geht verloren.** Form, Materialmenge und Temperaturen bleiben gleich, und `hush undo` gibt dir deine Datei Byte für Byte zurück.

![Ein vierfarbiger Druck in der Web-App: ab wann er leise ist, wann er fertig ist, und darunter der Druck auf jeder Stufe an einer Uhr](docs/images/result-de.png)

## So fängst du an

**Einen Druck, jetzt:**

1. Slice wie immer und exportiere die Platte als G-Code, als `.gcode` oder `.gcode.3mf`.
2. Zieh die Datei auf [die Seite](https://u1-hush.cosmocodm2518.workers.dev/#/quiet). Wähle eine Stufe und, wenn du willst, deine Ruhezeit.
3. Lade die leise Datei in Fluidd hoch und **starte sie am Touchscreen**. Ein mehrfarbiger Druck, den du aus Fluidd startest, bekommt die automatische Zuordnung von Filament zu Werkzeugkopf nicht. Das liegt am U1, nicht an Hush.

**Jede Nacht, egal was du druckst:** Der Drucker kann selbst auf die Uhr achten. Dafür muss am Touchscreen der Advanced Mode an sein (Settings, Maintenance), Root brauchst du nicht. Hol dir die [Kommandozeile](https://github.com/cosmoh8sgrass/u1-hush/releases) und tippe einmal:

```
hush night 22:00-07:00 --printer 192.168.1.42
```

Statt `192.168.1.42` nimmst du die Adresse, unter der du Fluidd öffnest. Mit `hush night remove --printer …` ist alles wieder weg.

**Immer leise, von Anfang bis Ende:** Importiere die [leisen Profile](presets/README.md) in Snapmaker Orca oder OrcaSlicer (File, Import, Import Configs) und slice damit.

**Den Ordner überwachen, in den dein Slicer exportiert:** `hush watch prints --quiet-hours 22:00-07:00`

Hast du einen leisen Druck abgebrochen? Dann starte den Drucker vor dem nächsten neu. Er behält sonst die leisen Grenzen: Das ist langsamer, aber nie gefährlich.

## Kann ich dem trauen?

In diesem Projekt besitzt noch niemand einen U1. Alles wurde mit dem **Firmware-Code von Snapmaker** geprüft, Versionen 1.6.0 bis 2.2.0, auf einem PC. Das zeigt, was die Firmware des Druckers annimmt und wie sie jede Bewegung plant. Es zeigt nicht, wie es klingt.

| | |
|---|---|
| Leise Dateien, die die Firmware annimmt | 72 von 72 bei den Beispielen, auf jeder von vier Versionen; 696 von 696 in einer größeren Sammlung |
| Bewegungen über der Grenze in leisen Schichten | 0 von 1.836.663. Im Original sind es 1.601.817 davon |
| Vorhergesagte Zeit gegen die der Firmware | höchstens 0,42 s daneben, bei Drucken von bis zu 9 Stunden |
| `undo` gibt das Original zurück | Byte für Byte, 72 von 72 |

**Noch nicht getestet:** ein Druck auf einem echten U1, und damit auch keine Lautstärke. Das Hochladen auf einen echten Drucker. Der Geräuschmesser auf echten Handys. Die Restzeit am Touchscreen.

[Selbst im Browser nachprüfen](https://u1-hush.cosmocodm2518.workers.dev/#/proof) (auf Englisch).

## Was Hush nicht kann

- **Die Lüfter von Hotend, Mainboard und Netzteil** erreicht keine Druckdatei. Den Bauteillüfter lässt Hush in Ruhe, weil weniger Kühlung den Druck verändert.
- **Wie hart der Werkzeugkopf im Dock ankommt,** steht in der Konfiguration des Druckers. Mit Advanced Mode halbiert [eine zusätzliche Datei](firmware/README.md#softer-tool-changes-optional) die Beschleunigung.
- **Heizen, Referenzfahrt, Bettvermessung und das erste Spülen** laufen immer wie ab Werk.

Manchmal ist etwas anderes die bessere Wahl. [Hier stehen die Wege nebeneinander](https://u1-hush.cosmocodm2518.workers.dev/#/compare) (auf Englisch), auch die, bei denen Hush schlechter abschneidet.

## Weiterlesen, auf Englisch

[Anleitung](docs/GUIDE.md) · [Hilfe, wenn etwas nicht klappt](docs/HELP.md) · [Warum langsamer leiser ist](docs/WHY-QUIETER.md) · [Leiser slicen](docs/SLICE-QUIETER.md) · [Smart Home](docs/SMART-HOME.md) · [Wie es gebaut ist](docs/ARCHITECTURE.md)

Fragen und Messungen kannst du [auf GitHub](https://github.com/cosmoh8sgrass/u1-hush/issues/new/choose) auch auf Deutsch schreiben.

Hush gehört nicht zu Snapmaker. Snapmaker und U1 sind Marken ihres Inhabers. Freie Software unter GPL-3.0-or-later, siehe [LICENSE](LICENSE).
