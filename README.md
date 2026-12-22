# OBD2 Diagnose

Web-App, die über einen OBD2-Adapter Fehlercodes liest, erklärt und löscht, Messwerte zeigt und bei manchen
Autos Einstellungen ändert – jede Änderung mit Sicherung zum Zurücksetzen. Privates Projekt.

**Öffnen:** https://joshuadobler2210.github.io/obd2-diagnose/

## Start am iPhone

1. Adapter mit **Bluetooth LE** besorgen, z. B. *Vgate iCar Pro BLE 4.0* oder *OBDLink CX*.
   WLAN-Adapter und „klassisches“ Bluetooth gehen am iPhone nicht.
2. App **Bluefy** aus dem App Store laden und die Adresse darin öffnen (Safari kann kein Bluetooth).
3. Adapter in die OBD-Buchse (meist unter dem Lenkrad), Zündung an, Motor aus.
4. „Adapter verbinden (Bluetooth)“. Den Adapter vorher nicht in den iPhone-Einstellungen koppeln.

Android und PC: Chrome oder Edge. Am PC geht auch USB, und ein Adapter mit klassischem Bluetooth (erst koppeln,
dann „USB / COM“). Beim Verbinden prüft die App, ob der Adapter alle nötigen Befehle kennt („Adapter-Check“);
billige Nachbauten können oft nur die Motor-Funktionen.

## Funktionen

| Tab | Inhalt |
|---|---|
| Start | Verbinden, **Auto-Check** (ein Knopf, Ampel-Ergebnis) |
| Fehler | Codes mit deutscher Erklärung und Prüfschritten, Zustand beim Fehler, HU/AU-Bereitschaft, Selbsttest-Werte, alle Steuergeräte (VW, Ford, Mercedes, Citan), Tiefensuche, Löschen, Bericht teilen |
| Live | **Cockpit** (eigene Werte groß, mit Verlauf und Diagramm), eigene Warnschwellen, **Alle Werte deines Autos** (Datenbank-Suchlauf mit Suche und Kategorien), Messwerte inkl. Herstellerwerte (VW, Ford, Mercedes; Citan aus Renault-Daten), Ladedruck und Leistung, Sprit-Coach, Sprachwarnungen, HUD, Aufzeichnung (CSV), 0–100, Batterietest |
| Codieren | T6 Start-Stopp und Komfort-Schalter, VW-Anpassung und Codierung, UDS-Werte, „Meine Änderungen“ mit Zurücksetzen |
| Mehr | Gebrauchtwagen-Check, Datenforscher und Komplettsicherung, Expertenkonsole, Neustart, Schwachstellen, Service, Protokoll |

## Schutzregeln

- Airbag, Bremsen, Lenkung und nicht zugeordnete Steuergeräte sind schreibgeschützt.
- Vor jeder Änderung: Motor aus und Stillstand, alter Wert wird gesichert, danach Gegenprüfung.
- Flashen, Speicher schreiben und Eingriffe in den Datenbus sind gesperrt.
- Änderungen am Fahrzeug auf eigene Verantwortung.

## Stand

**Noch nicht mit echtem Adapter oder Auto getestet**, nur gegen den eingebauten Simulator (`sim.js`).
Die Messwert-Datenbank stammt von Freiwilligen: Welche Werte ein Auto wirklich beantwortet, zeigt erst „Prüfen,
was mein Auto liefert“, und ob jeder Wert stimmt, sollte man an bekannten Größen gegenprüfen.
Besonders die *lange Anpassung* (T6 Start-Stopp) ist experimentell: Sie speichert nur, wenn Lesen und Test
genau zum erwarteten Wert passen. Wenn etwas nicht klappt: „Mehr → Protokoll → Kopieren“.

## Entwickeln

`node test.js` (keine Abhängigkeiten). Die Datenbank neu bauen: OBDb-Repositorys nebeneinander klonen, dann
`node tools/build-values.js <Ordner>`. Quellen und Lizenzen: [NOTICE.md](NOTICE.md)
