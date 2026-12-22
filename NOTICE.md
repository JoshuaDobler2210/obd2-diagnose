# Quellen und Lizenzen

## Übernommene Daten

**Englische Fehlertexte** (`dtc-en.js`): [Wal33D/dtc-database](https://github.com/Wal33D/dtc-database), MIT-Lizenz.

**Herstellerwerte** (Abschnitte `LIVE` und `ODO` in `data.js`): [OBDb](https://github.com/OBDb)
(ford-focus, ford-transit, mercedes-benz-c-class, mercedes-benz-sprinter, volkswagen-golf, volkswagen-passat,
Renault, Dacia-Dokker),
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.de). Gekürzt, umbenannt und ins Deutsche übertragen.
Diese beiden Abschnitte stehen ebenfalls unter CC BY-SA 4.0.

**Messwert-Datenbank** (`values-data.js`): erzeugt mit `tools/build-values.js` aus den Signalbeschreibungen von
[OBDb](https://github.com/OBDb) (volkswagen-t6-transporter, volkswagen-transporter, volkswagen-golf, volkswagen-passat,
dacia-dokker, ford-focus, ford-transit, ford-fiesta, mercedes-benz-c-class),
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.de). Gefiltert, ins Deutsche übertragen und
Einheiten umgerechnet. `values-data.js` und `tools/namen-de.txt` stehen ebenfalls unter CC BY-SA 4.0.

**T6 Komfort-Schalter** (`T6_SWITCHES` in `data.js`): Kanalnummern und Werte aus den VCDS-Anleitungen auf
[vag-coding.net](https://vag-coding.net) (nur Fakten).

## Protokollwissen (nur Fakten, kein Programmcode übernommen)

- [TBK/vag-tool](https://github.com/TBK/vag-tool) (MIT): VW TP2.0, Steuergeräteadressen
- [gmenounos/kw1281test](https://github.com/gmenounos/kw1281test) (MIT, © 2021 Greg Menounos): VAG-KWP Anpassung und Codierung
- [cedricp/ddt4all](https://github.com/cedricp/ddt4all) (GPL-3.0): CAN-Adressen der Renault-Plattform (Citan)
- [jazdw/vag-blocks](https://github.com/jazdw/vag-blocks) (GPL-3.0): Abgleich der TP2.0-Zeiten
- [ebjerk01/opentune](https://github.com/ebjerk01/opentune) (GPL-3.0): Nachschlagen zur VAG-Anpassung

## Lizenztext Wal33D/dtc-database

```
MIT License

Copyright (c) 2024 Wal33D (Waleed Judah)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
