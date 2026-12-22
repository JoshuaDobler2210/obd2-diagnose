'use strict';
// Baut values-data.js aus den OBDb-Signalsätzen (CC BY-SA 4.0, https://github.com/OBDb).
// Aufruf: node tools/build-values.js <Ordner mit den geklonten OBDb-Repos> [--fehlende <Datei>]
// Die Repos sind Fremddaten: sie werden nur als JSON gelesen, nichts daraus wird ausgeführt.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const data = require(path.join(root, 'data.js'));

const SETS = {
  'vw-t6': ['volkswagen-t6-transporter', 'volkswagen-transporter'],
  vw: ['volkswagen-golf', 'volkswagen-passat'],
  citan: ['dacia-dokker'],
  ford: ['ford-focus', 'ford-transit', 'ford-fiesta'],
  mercedes: ['mercedes-benz-c-class']
};
const MODULES = { 'vw-t6': data.VW_UDS, vw: data.VW_UDS, citan: data.CITAN, ford: data.FORD, mercedes: data.MERCEDES };
const CATS = {
  Engine: 'Motor', Battery: 'Batterie & Strom', Transmission: 'Getriebe', Movement: 'Fahren', Fuel: 'Kraftstoff',
  Trips: 'Strecke & Zähler', Tires: 'Räder & Lenkung', Control: 'Assistenz', Climate: 'Klima', Doors: 'Türen',
  Drivetrain: 'Antrieb', Electrical: 'Elektrik', Lights: 'Licht', Windows: 'Fenster', Brakes: 'Bremsen',
  'Cruise control': 'Tempomat', DTCs: 'Zähler Steuergerät', Fluids: 'Flüssigkeiten'
};
// Quell-Einheit → [deutsche Einheit, Umrechnung]
const UNITS = {
  scalar: [''], celsius: ['°C'], fahrenheit: ['°C', 'F'], percent: ['%'], volts: ['V'], millivolts: ['mV'],
  amps: ['A'], milliamps: ['mA'], ampereHours: ['Ah'], kilowattHours: ['kWh'], kilowatts: ['kW'], watts: ['W'],
  newtonMeters: ['Nm'], rpm: ['U/min'], kilometersPerHour: ['km/h'], kilometers: ['km'], miles: ['km', 'mi'],
  meters: ['m'], centimeters: ['cm'], millimeters: ['mm'], bars: ['bar'], kilopascal: ['kPa'], psi: ['bar', 'psi'],
  degrees: ['°'], radians: ['rad'], liters: ['l'], seconds: ['s'], milliseconds: ['ms'], minutes: ['min'],
  hours: ['h'], metersPerSecondSquared: ['m/s²'], gravity: ['g'], gramsPerSecond: ['g/s'], hertz: ['Hz'],
  ohms: ['Ω'], kiloohms: ['kΩ'], offon: ['', 'offon'], noyes: ['', 'noyes']
};
// Texte aus Zustands-Tabellen
const STATES = {
  ON: 'an', OFF: 'aus', YES: 'ja', NO: 'nein', OPEN: 'offen', CLOSED: 'zu', CLOSE: 'zu', NORMAL: 'normal', CRITICAL: 'kritisch',
  ACTIVE: 'aktiv', INACTIVE: 'inaktiv', 'NOT ACTIVE': 'nicht aktiv', ENABLED: 'freigegeben', DISABLED: 'gesperrt',
  PARK: 'P', REVERSE: 'R', NEUTRAL: 'N', DRIVE: 'D', SPORT: 'S', MANUAL: 'M', AUTO: 'Auto', AUTOMATIC: 'Automatik',
  LOCKED: 'verriegelt', UNLOCKED: 'entriegelt', PRESSED: 'gedrückt', 'NOT PRESSED': 'nicht gedrückt', ERROR: 'Fehler',
  FAULT: 'Fehler', OK: 'ok', 'NO FAULT': 'kein Fehler', FAILED: 'fehlgeschlagen', SUCCESS: 'erfolgreich', NONE: 'keine',
  UNKNOWN: 'unbekannt', INVALID: 'ungültig', LOW: 'niedrig', HIGH: 'hoch', STOPPED: 'steht', RUNNING: 'läuft',
  CHARGING: 'lädt', DISCHARGING: 'entlädt', PRESENT: 'vorhanden', ABSENT: 'nicht vorhanden', 'NOT READY': 'nicht bereit', READY: 'bereit',
  WAIT: 'wartet', 'PRE COND': 'Vorkonditionierung', DONE: 'fertig', EXT: 'extern', INIT: 'Start', DEGRADED: 'eingeschränkt', SHUTDOWN: 'abgeschaltet',
  SHORT: 'Kurzschluss', 'NO RESPONSE': 'keine Antwort', STOP: 'Stopp', EQUALIZE: 'Ausgleich', 'COOLANT FLOW': 'Kühlmittelfluss',
  'COOLANT FAN': 'Kühlerlüfter', 'COOLANT MODERATE': 'Kühlung mittel', 'COOLANT MAX': 'Kühlung max', HEAT: 'Heizen'
};

const h3 = /^[0-9A-F]{3}$/;
function defaultResp(repo, req) {
  if (req >= 0x7E0 && req <= 0x7E7) return req + 8;
  if (repo.startsWith('dacia')) return req + 0x20;
  if (repo.startsWith('volkswagen')) return req + 0x6A;
  return req + 8;
}
const moduleName = (set, req) => MODULES[set].find(m => m.req === req)?.name || `Steuergerät ${req.toString(16).toUpperCase()}`;
const template = name => name.replace(/[​‌‍﻿]/g, '').replace(/\s+/g, ' ').trim().replace(/#(?=\d)/g, '').replace(/\d+/g, '#');
const fill = (de, name) => { const nums = name.match(/\d+/g) || []; let i = 0; return de.replace(/#/g, () => nums[i++] ?? '?'); };

function readNames() {
  const file = path.join(__dirname, 'namen-de.txt');
  const map = new Map();
  if (!fs.existsSync(file)) return map;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const at = line.indexOf('|');
    if (at > 0) map.set(line.slice(0, at), line.slice(at + 1).trim());
  }
  return map;
}

function collect(base) {
  const sets = {};
  for (const [set, repos] of Object.entries(SETS)) {
    const commands = new Map(), seen = new Set();
    for (const repo of repos) {
      const file = path.join(base, repo, 'signalsets', 'v3', 'default.json');
      for (const cmd of JSON.parse(fs.readFileSync(file, 'utf8')).commands) {
        const [svc, did] = Object.entries(cmd.cmd)[0];
        if (!(svc === '22' ? /^[0-9A-F]{4}$/ : svc === '21' ? /^[0-9A-F]{2}$/ : null)?.test(did)) continue;
        if (!h3.test(cmd.hdr) || cmd.hdr === '7DF') continue;
        const req = parseInt(cmd.hdr, 16), resp = h3.test(cmd.rax || '') ? parseInt(cmd.rax, 16) : defaultResp(repo, req);
        const din = ['01', '03', '81', '89', 'C0'].includes(cmd.din) ? cmd.din : '';
        const key = `${cmd.hdr}-${svc}${did}`;
        for (const s of cmd.signals || []) {
          const f = s.fmt || {}, bix = f.bix || 0, len = f.len;
          if (!len || len > 32 || !s.name) continue;
          if (f.blsb && (len % 8 || bix % 8)) continue;
          const unit = UNITS[f.unit];
          if (!unit && !f.map) continue;
          const id = `${key}-${bix}-${len}`;
          if (seen.has(id)) continue;
          seen.add(id);
          if (!commands.has(key)) commands.set(key, { req, resp, svc, did, din, module: moduleName(set, req), signals: [] });
          const opt = {};
          if (f.mul != null) opt.m = f.mul;
          if (f.div != null) opt.d = f.div;
          if (f.add != null) opt.a = f.add;
          if (f.sign) opt.s = 1;
          if (f.blsb) opt.l = 1;
          if (f.min != null) opt.lo = f.min;
          if (f.max != null) opt.hi = f.max;
          if (f.nullmin != null) opt.nl = f.nullmin;
          if (f.nullmax != null) opt.nh = f.nullmax;
          if (unit?.[1]) opt.cv = unit[1];
          if (f.map) opt.map = Object.fromEntries(Object.entries(f.map).map(([k, v]) => {
            const text = String(v.value ?? v.description ?? v);
            return [k, STATES[text.toUpperCase().replace(/_/g, ' ')] || text.replace(/_/g, ' ')];
          }));
          commands.get(key).signals.push({ english: s.name.replace(/[​‌‍﻿]/g, '').replace(/\s+/g, ' ').trim(), cat: CATS[(s.path || '').split('.')[0]] || 'Sonstiges', unit: unit?.[0] || '', bix, len, opt });
        }
      }
    }
    sets[set] = [...commands.values()].sort((a, b) => a.req - b.req || (a.din > b.din ? 1 : a.din < b.din ? -1 : 0) || a.did.localeCompare(b.did));
  }
  return sets;
}

function main() {
  const [base, flag, out] = process.argv.slice(2);
  if (!base) throw new Error('Aufruf: node tools/build-values.js <OBDb-Ordner> [--fehlende <Datei>]');
  const sets = collect(base), german = readNames();
  const missing = [...new Set(Object.values(sets).flat().flatMap(c => c.signals.map(s => template(s.english))))].filter(t => !german.has(t)).sort((a, b) => a.localeCompare(b));
  if (flag === '--fehlende') { fs.writeFileSync(out, missing.map((t, i) => `${i + 1}|${t}`).join('\n') + '\n'); console.log(`${missing.length} Namen ohne Übersetzung → ${out}`); return; }
  if (missing.length) throw new Error(`${missing.length} Namen ohne Übersetzung, z. B. „${missing[0]}“`);

  const names = [], cats = [], units = [];
  const index = (list, v) => { const i = list.indexOf(v); return i >= 0 ? i : list.push(v) - 1; };
  const compact = {};
  for (const [set, commands] of Object.entries(sets)) {
    compact[set] = commands.map(c => [c.req, c.resp, c.svc, c.did, c.din, c.module,
      c.signals.map(s => [index(names, fill(german.get(template(s.english)), s.english)), index(cats, s.cat), index(units, s.unit), s.bix, s.len, s.opt])]);
  }
  const body = Object.entries(compact).map(([k, v]) => `${JSON.stringify(k)}:[\n${v.map(c => JSON.stringify(c)).join(',\n')}]`).join(',\n');
  fs.writeFileSync(path.join(root, 'values-data.js'), `'use strict';
// ERZEUGT von tools/build-values.js – nicht von Hand ändern.
// Messwert-Definitionen aus OBDb (https://github.com/OBDb), Lizenz CC BY-SA 4.0, Namen übersetzt. Siehe NOTICE.md.
(() => {
const data = { names: ${JSON.stringify(names)},
cats: ${JSON.stringify(cats)},
units: ${JSON.stringify(units)},
sets: {${body}} };
if (typeof module !== 'undefined') module.exports = data;
else window.VALUE_DATA = data;
})();
`);
  for (const [set, commands] of Object.entries(sets)) console.log(set.padEnd(9), commands.length, 'Abfragen,', commands.reduce((n, c) => n + c.signals.length, 0), 'Werte');
}
main();
