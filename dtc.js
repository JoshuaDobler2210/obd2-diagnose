'use strict';
// Fehlercodes erklären: deutsche Datenbank (codes.js), englische Texte (dtc-en.js) mit deutscher
// Einordnung, UDS-Fehlerart, VAG-Fehlernummern.
(() => {
  const CODES = typeof DB !== 'undefined' ? { DB, F } : require('./codes.js');
  const EN = typeof DTC_EN !== 'undefined' ? DTC_EN : require('./dtc-en.js');

  const BRANDKEY = { ford: 'f', vw: 'v', mercedes: 'm' };
  const cache = {};
  function enTable(k) {
    if (!cache[k]) cache[k] = Object.fromEntries(EN[k].split('\n').map(l => { const i = l.indexOf('|'); return [l.slice(0, i), l.slice(i + 1)]; }));
    return cache[k];
  }

  // Reihenfolge zählt: Spezielles vor Allgemeinem. Familie = Ursachen und Prüfschritte aus codes.js.
  // Deutsche Texte für bekannte Markencodes (Familie aus codes.js)
  const GERMAN_BRAND = {
    ford: {
      P1000: ['OBD-Selbsttests noch nicht abgeschlossen (kein Defekt)', 'ecu', 1],
      P1299: ['Motor überhitzt – Leistung reduziert (Zylinderkopftemperatur)', 'temp', 3]
    },
    vw: {
      P17BF: ['DSG: Hydraulikpumpe läuft zu oft/lange (Druckspeicher oder Mechatronik)', 'trans', 3],
      P189C: ['DSG: Hydraulikdruck zu niedrig (Mechatronik)', 'trans', 3],
      P2015: ['Saugrohrklappe: Stellung unplausibel (bekannt beim 2.0 TDI)', 'egr', 2]
    },
    mercedes: {}
  };

  const COMPONENTS = [
    [/overheat|over ?temperature condition/i, 'Kühlsystem: Überhitzung', 'temp'],
    [/lost communication|can communication|communication bus|bus off|no communication|lost comm/i, 'Datenbus-Verbindung', 'net'],
    [/restraint|airbag|deployment|pretensioner|squib/i, 'Airbag/Gurtstraffer', null],
    [/(o2|oxygen|ho2s).*heater|heater.*(o2|oxygen)/i, 'Lambdasonden-Heizung', 'o2h'],
    [/o2 sensor|oxygen sensor|ho2s|lambda/i, 'Lambdasonde', 'o2'],
    [/nox|reductant|urea|adblue|selective catalytic|scr\b/i, 'AdBlue/NOx-System', 'scr'],
    [/particulate|dpf/i, 'Partikelfilter', 'dpf'],
    [/catalyst/i, 'Katalysator', 'cat'],
    [/evaporative|evap\b|purge|fuel cap|vent (valve|control)/i, 'Tankentlüftung', 'evap'],
    [/secondary air/i, 'Sekundärluftsystem', 'air'],
    [/exhaust gas recirculation|\begr\b/i, 'Abgasrückführung (AGR)', 'egr'],
    [/mass or volume air flow|mass air flow|\bmaf\b|air flow meter/i, 'Luftmassenmesser', 'maf'],
    [/manifold absolute pressure|\bmap\b|manifold pressure|barometric/i, 'Saugrohr-/Luftdrucksensor', 'map'],
    [/turbo|supercharger|boost|wastegate|charge air/i, 'Turbolader/Ladedruck', 'turbo'],
    [/glow ?plug/i, 'Glühanlage', 'glow'],
    [/misfire/i, 'Zündaussetzer', 'miss'],
    [/ignition coil/i, 'Zündspule', 'coil'],
    [/knock/i, 'Klopfsensor', 'knock'],
    [/crankshaft position|camshaft position|engine speed input|engine speed sensor/i, 'Kurbel-/Nockenwellensensor', 'crank'],
    [/camshaft|valve timing|variable valve|\bvvt\b|correlation|cylinder deactivation/i, 'Nockenwelle/Steuerzeiten', 'timing'],
    [/injector|injection valve/i, 'Einspritzventil', 'inj'],
    [/too lean/i, 'Gemisch zu mager', 'lean'],
    [/too rich/i, 'Gemisch zu fett', 'rich'],
    [/fuel (pump|rail|pressure|volume|metering|level|temperature)|fuel system|fuel quantity|rail pressure/i, 'Kraftstoffsystem', 'fuelp'],
    [/throttle|accelerator|pedal position/i, 'Drosselklappe/Gaspedal', 'tps'],
    [/coolant|thermostat/i, 'Kühlmittel/Thermostat', 'temp'],
    [/intake air temp|ambient air temp|oil temp|temperature sensor/i, 'Temperatursensor', 'temp'],
    [/idle/i, 'Leerlauf', 'idle'],
    [/system voltage|battery|charging system|generator|alternator/i, 'Bordspannung/Ladesystem', 'volt'],
    [/transmission|transfer case|gear|clutch|torque converter|shift|4wd|awd/i, 'Getriebe/Antrieb', 'trans'],
    [/vehicle speed|wheel speed/i, 'Geschwindigkeits-/Raddrehzahlsensor', 'speed'],
    [/brake|abs\b|traction|stability/i, 'Bremsen/ABS', null],
    [/steering/i, 'Lenkung', null],
    [/door|window|mirror|seat|wiper|lamp|light|horn|sunroof|lock/i, 'Karosserie/Komfort', null],
    [/control module|\becm\b|\bpcm\b|\btcm\b|eeprom|processor|internal control|programming|memory|checksum/i, 'Steuergerät', 'ecu']
  ];
  const FAULTS = [
    [/short(ed)? (circuit )?to (ground|gnd)/i, 'Kurzschluss nach Masse'],
    [/short(ed)? (circuit )?to (b\+|battery|power|vbatt|12v)/i, 'Kurzschluss nach Plus'],
    [/(circuit|input|voltage) (too )?low|low (input|voltage)|signal low/i, 'Signal zu niedrig'],
    [/(circuit|input|voltage) (too )?high|high (input|voltage)|signal high/i, 'Signal zu hoch'],
    [/range ?\/ ?performance|performance|rationality|plausib|correlation/i, 'unplausibler Wert'],
    [/intermittent|erratic/i, 'sporadischer Aussetzer'],
    [/open circuit|circuit open|\bopen\b/i, 'Unterbrechung'],
    [/short/i, 'Kurzschluss'],
    [/stuck|jammed/i, 'klemmt'],
    [/too low|below (minimum|threshold)|insufficient/i, 'zu niedrig'],
    [/too high|above (maximum|threshold)|excessive/i, 'zu hoch'],
    [/efficiency/i, 'Wirkung zu schwach'],
    [/leak/i, 'Undichtigkeit'],
    [/not programmed|not learned|not calibrated|calibration/i, 'nicht angelernt'],
    [/missing|no signal/i, 'kein Signal'],
    [/circuit|malfunction|failure|fault|error/i, 'Störung']
  ];

  function describeEnglish(en) {
    const comp = COMPONENTS.find(c => c[0].test(en));
    const fault = FAULTS.find(f => f[0].test(en));
    const where = [];
    const bank = en.match(/bank ([12])/i), sensor = en.match(/sensor ([1-4])\b/i), cyl = en.match(/cylinder (\d{1,2})/i);
    if (bank) where.push('Bank ' + bank[1]);
    if (sensor) where.push('Sensor ' + sensor[1]);
    if (cyl) where.push('Zylinder ' + cyl[1]);
    if (!comp) return null;
    return { title: comp[1] + (fault ? ': ' + fault[1] : '') + (where.length ? ' (' + where.join(', ') + ')' : ''), fam: comp[2] };
  }

  const AREA = { P: 'Motor/Getriebe', C: 'Fahrwerk', B: 'Karosserie', U: 'Netzwerk' };
  const isMakerCode = code => code[1] === '1' || (code[0] === 'P' && code[1] === '3' && code[2] < '4') || ('CBU'.includes(code[0]) && (code[1] === '1' || code[1] === '2'));

  // { code, title, sev, causes, steps, en, known }
  function explainCode(code, brand) {
    const maker = isMakerCode(code);
    const german = CODES.DB[code];
    const own = BRANDKEY[brand] ? enTable(BRANDKEY[brand])[code] : undefined;
    const gen = enTable('g')[code];
    const en = maker ? (own || gen) : (gen || own);
    const special = GERMAN_BRAND[brand]?.[code];
    if (special) {
      const f = CODES.F[special[1]];
      return { code, known: true, title: special[0], sev: special[2], causes: f.u, steps: f.c, en };
    }
    if (german && !(maker && own)) {
      const f = CODES.F[german.fam];
      return { code, known: true, title: german.t, sev: f.s, causes: f.u, steps: f.c, en };
    }
    if (en) {
      const d = describeEnglish(en);
      const f = d && d.fam ? CODES.F[d.fam] : null;
      const safety = /restraint|airbag|brake|abs\b|steering|deployment/i.test(en);
      return {
        code, known: true, en,
        title: d ? d.title : en,
        sev: safety ? 3 : f ? f.s : 2,
        causes: f ? f.u : safety ? ['Fehler in einem Sicherheitssystem'] : ['Siehe Originaltext; Ursache je nach Fahrzeug'],
        steps: f ? f.c : safety
          ? ['Kontrollleuchte beachten und zeitnah in die Werkstatt', 'Nicht selbst an Airbag- oder Bremsleitungen messen oder stecken']
          : ['Stecker und Kabel des betroffenen Bauteils prüfen', 'Code zusammen mit Modell und Motor nachschlagen']
      };
    }
    return {
      code, known: false, sev: 2,
      title: `${maker ? 'Herstellerspezifischer' : 'Genormter'} Code, Bereich ${AREA[code[0]] || 'unbekannt'} (ohne Beschreibung)`,
      causes: ['Bedeutung hängt von Marke und Modell ab'],
      steps: ['Code zusammen mit Marke, Modell und Motor nachschlagen', 'Nicht auf Verdacht Teile tauschen']
    };
  }

  // Fehlerart (drittes Byte bei UDS-Codes, SAE J2012)
  const FTB = {
    0x00: '', 0x01: 'elektrischer Fehler', 0x02: 'Signalfehler', 0x03: 'PWM-/Frequenzfehler', 0x04: 'interner Systemfehler',
    0x05: 'Programmierfehler', 0x07: 'mechanischer Fehler', 0x08: 'Bussignal fehlerhaft', 0x09: 'Bauteilfehler',
    0x11: 'Kurzschluss nach Masse', 0x12: 'Kurzschluss nach Plus', 0x13: 'Unterbrechung', 0x14: 'Kurzschluss nach Masse oder Unterbrechung',
    0x15: 'Kurzschluss nach Plus oder Unterbrechung', 0x16: 'Spannung zu niedrig', 0x17: 'Spannung zu hoch', 0x18: 'Strom zu niedrig',
    0x19: 'Strom zu hoch', 0x1A: 'Widerstand zu niedrig', 0x1B: 'Widerstand zu hoch', 0x1C: 'Spannung außerhalb des Bereichs',
    0x1D: 'Strom außerhalb des Bereichs', 0x1E: 'Widerstand außerhalb des Bereichs', 0x1F: 'sporadische Unterbrechung',
    0x21: 'Signal zu klein', 0x22: 'Signal zu groß', 0x23: 'Signal hängt unten', 0x24: 'Signal hängt oben', 0x29: 'ungültiges Signal',
    0x2F: 'sprunghaftes Signal', 0x31: 'kein Signal', 0x36: 'Frequenz zu niedrig', 0x37: 'Frequenz zu hoch', 0x38: 'falsche Frequenz',
    0x41: 'Prüfsummenfehler', 0x42: 'Speicherfehler', 0x44: 'Datenspeicherfehler', 0x45: 'Programmspeicherfehler',
    0x46: 'Kalibrierdaten fehlerhaft', 0x47: 'Überwachungsrechner-Fehler', 0x48: 'Softwareüberwachung', 0x49: 'interner elektronischer Fehler',
    0x4A: 'falsches Bauteil eingebaut', 0x4B: 'Übertemperatur', 0x51: 'nicht programmiert', 0x52: 'nicht aktiviert',
    0x53: 'deaktiviert', 0x54: 'Kalibrierung fehlt', 0x55: 'nicht codiert', 0x56: 'falsche Konfiguration', 0x57: 'falscher Softwarestand',
    0x61: 'Berechnungsfehler', 0x62: 'Signalvergleich unstimmig', 0x63: 'Schutzabschaltung', 0x64: 'unplausibles Signal',
    0x68: 'Ereignisinformation', 0x71: 'Stellmotor klemmt', 0x72: 'klemmt offen', 0x73: 'klemmt geschlossen', 0x74: 'Stellglied rutscht',
    0x77: 'Sollposition nicht erreichbar', 0x78: 'Grundeinstellung fehlerhaft', 0x79: 'Gestänge defekt', 0x7A: 'undicht',
    0x7B: 'Flüssigkeitsstand zu niedrig', 0x81: 'ungültige Daten empfangen', 0x82: 'Zähler im Signal falsch', 0x83: 'Prüfwert im Signal falsch',
    0x84: 'Signal unter dem erlaubten Bereich', 0x85: 'Signal über dem erlaubten Bereich', 0x86: 'ungültiges Signal', 0x87: 'Nachricht fehlt',
    0x88: 'Datenbus abgeschaltet', 0x91: 'Parameterfehler', 0x92: 'Funktion gestört', 0x93: 'keine Funktion', 0x94: 'unerwartete Funktion',
    0x95: 'falsch eingebaut', 0x96: 'Bauteil intern defekt', 0x97: 'blockiert', 0x98: 'Überhitzung'
  };
  const ftbText = b => b === 0 ? '' : FTB[b] ?? 'Fehlerart 0x' + b.toString(16).toUpperCase().padStart(2, '0');

  // UDS-Statusbyte
  function udsStatus(s) {
    const t = [];
    if (s & 0x01) t.push('aktiv');
    else if (s & 0x08) t.push('gespeichert, zurzeit nicht aktiv');
    else if (s & 0x04) t.push('vorläufig');
    else t.push('früher aufgetreten');
    if (s & 0x80) t.push('Warnlampe');
    return t;
  }

  // VAG KWP2000: Fehlernummern 16384+ sind P-Codes, darunter VAG-eigene 5-stellige Nummern.
  const VAG_TEXT = {
    283: 'Drehzahlfühler vorne links (G47)', 285: 'Drehzahlfühler vorne rechts (G45)', 287: 'Drehzahlfühler hinten rechts (G44)',
    290: 'Drehzahlfühler hinten links (G46)', 532: 'Versorgungsspannung (Klemme 30/15)', 588: 'Airbagzünder Fahrerseite',
    589: 'Airbagzünder Beifahrerseite', 668: 'Spannungsversorgung Klemme 30', 778: 'Lenkwinkelgeber (G85)',
    1044: 'Steuergerät falsch codiert', 1312: 'Antriebs-Datenbus defekt', 1314: 'Motorsteuergerät – keine Kommunikation',
    1315: 'Getriebesteuergerät – keine Kommunikation', 1316: 'ABS-Steuergerät – keine Kommunikation',
    1317: 'Kombiinstrument – keine Kommunikation', 1321: 'Airbag-Steuergerät – keine Kommunikation'
  };
  const KWP_SYMPTOM = ['', 'oberer Grenzwert überschritten', 'unterer Grenzwert unterschritten', 'mechanischer Fehler',
    'kein Signal/keine Kommunikation', 'keine oder falsche Grundeinstellung/Anpassung', 'Kurzschluss nach Plus',
    'Kurzschluss nach Masse', 'unplausibles Signal', 'Unterbrechung oder Kurzschluss nach Masse',
    'Unterbrechung oder Kurzschluss nach Plus', 'Unterbrechung', 'elektrischer Fehler', 'Fehlerspeicher auslesen', 'defekt', 'zurzeit nicht prüfbar'];
  function vagDtc(num) {
    const p = n => String(n).padStart(3, '0');
    if (num >= 16384 && num < 17408) return { code: 'P0' + p(num - 16384), sae: true };
    if (num >= 17408 && num < 18432) return { code: 'P1' + p(num - 17408), sae: true };
    if (num >= 18432 && num < 19456) return { code: 'P2' + p(num - 18432), sae: true };
    if (num >= 19456 && num < 20480) return { code: 'P3' + p(num - 19456), sae: true };
    return { code: String(num).padStart(5, '0'), sae: false, text: VAG_TEXT[num] };
  }
  function kwpStatus(s) {
    const t = [];
    const state = (s >> 5) & 3;
    t.push(state === 3 ? 'aktiv' : state === 2 ? 'sporadisch' : state === 1 ? 'gespeichert, zurzeit nicht aktiv' : 'Status unbekannt');
    if (KWP_SYMPTOM[s & 0x0F]) t.push(KWP_SYMPTOM[s & 0x0F]);
    if (s & 0x80) t.push('Warnlampe');
    return t;
  }

  const api = { explainCode, describeEnglish, ftbText, udsStatus, vagDtc, kwpStatus };
  if (typeof module !== 'undefined') module.exports = api;
  else Object.assign(window, api);
})();
