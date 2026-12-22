'use strict';
// Standard-OBD (SAE J1979) über ELM327. Steuergeräte-Zugriff: diag.js
const hexBytes = s => (s.match(/../g) || []).map(h => parseInt(h, 16));

// Antwort eines ELM327 (mit ATH1, ATS0) in Nachrichten je Steuergerät zerlegen.
function parseFrames(text, proto) {
  const can = proto >= 6, hdr = proto === 7 || proto === 9 ? 8 : can ? 3 : 6;
  const msgs = [], open = {};
  for (let line of text.split(/[\r\n]+/)) {
    line = line.replace(/\s/g, '').toUpperCase();
    if (!/^[0-9A-F]+$/.test(line) || line.length <= hdr + 2) continue;
    const ecu = line.slice(0, hdr);
    let b = hexBytes(line.slice(hdr));
    if (!can) { msgs.push({ ecu, data: b.slice(0, -1) }); continue; } // letztes Byte = Prüfsumme
    const type = b[0] >> 4;
    if (type === 0) msgs.push({ ecu, data: b.slice(1, 1 + (b[0] & 15)) });
    else if (type === 1) { const m = { ecu, len: ((b[0] & 15) << 8) | b[1], data: b.slice(2) }; open[ecu] = m; msgs.push(m); }
    else if (type === 2 && open[ecu]) open[ecu].data.push(...b.slice(1));
  }
  msgs.forEach(m => { if (m.len) m.data = m.data.slice(0, m.len); });
  return msgs;
}

function dtcName(a, b) {
  return 'PCBU'[a >> 6] + ((a >> 4) & 3) + (a & 15).toString(16).toUpperCase() + b.toString(16).toUpperCase().padStart(2, '0');
}

function parseDtcs(text, proto, mode) {
  const out = new Set();
  for (const m of parseFrames(text, proto)) {
    if (m.data[0] !== 0x40 + mode) continue;
    const d = m.data.slice(proto >= 6 ? 2 : 1); // CAN: zweites Byte ist die Anzahl
    for (let i = 0; i + 1 < d.length; i += 2) if (d[i] || d[i + 1]) out.add(dtcName(d[i], d[i + 1]));
  }
  return [...out];
}

function parseVin(text, proto) {
  const msgs = parseFrames(text, proto).filter(m => m.data[0] === 0x49 && m.data[1] === 0x02);
  const bytes = proto >= 6 ? (msgs[0]?.data.slice(3) || [])
    : msgs.sort((a, b) => a.data[2] - b.data[2]).flatMap(m => m.data.slice(3));
  const vin = String.fromCharCode(...bytes.filter(x => x > 32 && x < 127));
  return vin.length === 17 ? vin : '';
}

const u16 = d => d[0] * 256 + d[1];
// [Name, Einheit, Umrechnung, live?]  live = false: nur für Prüfungen, nicht in der Live-Ansicht
const PIDS = {
  0x04: ['Motorlast', '%', d => d[0] / 2.55], 0x05: ['Kühlmittel', '°C', d => d[0] - 40],
  0x08: ['Trimm kurz B2', '%', d => d[0] / 1.28 - 100], 0x09: ['Trimm lang B2', '%', d => d[0] / 1.28 - 100],
  0x0A: ['Kraftstoffdruck', 'kPa', d => d[0] * 3], 0x22: ['Raildruck (relativ)', 'kPa', d => u16(d) * 0.079],
  0x2C: ['AGR Soll', '%', d => d[0] / 2.55], 0x2D: ['AGR Abweichung', '%', d => d[0] / 1.28 - 100],
  0x3D: ['Katalysatortemperatur B2 S1', '°C', d => u16(d) / 10 - 40], 0x3E: ['Katalysatortemperatur B1 S2', '°C', d => u16(d) / 10 - 40],
  0x43: ['Absolute Last', '%', d => u16(d) / 2.55], 0x44: ['Lambda Soll', '', d => u16(d) * 2 / 65536],
  0x45: ['Drosselklappe relativ', '%', d => d[0] / 2.55], 0x47: ['Drosselklappe B', '%', d => d[0] / 2.55],
  0x4A: ['Gaspedal E', '%', d => d[0] / 2.55], 0x4C: ['Drosselklappe Soll', '%', d => d[0] / 2.55],
  0x52: ['Ethanol im Kraftstoff', '%', d => d[0] / 2.55], 0x59: ['Raildruck absolut', 'bar', d => u16(d) / 10],
  0x5A: ['Gaspedal relativ', '%', d => d[0] / 2.55], 0x5B: ['Hybridbatterie Rest', '%', d => d[0] / 2.55],
  0x5D: ['Einspritzzeitpunkt', '°', d => u16(d) / 128 - 210], 0x61: ['Drehmoment gewünscht', '%', d => d[0] - 125],
  0x62: ['Drehmoment aktuell', '%', d => d[0] - 125], 0x63: ['Drehmoment Referenz', 'Nm', u16, false],
  0x84: ['Krümmer-Oberflächentemperatur', '°C', d => d[0] - 40],
  0x06: ['Trimm kurz B1', '%', d => d[0] / 1.28 - 100], 0x07: ['Trimm lang B1', '%', d => d[0] / 1.28 - 100],
  0x0B: ['Saugrohrdruck', 'kPa', d => d[0]], 0x0C: ['Drehzahl', '1/min', d => u16(d) / 4],
  0x0D: ['Tempo', 'km/h', d => d[0]], 0x0E: ['Zündwinkel', '°', d => d[0] / 2 - 64],
  0x0F: ['Ansaugluft', '°C', d => d[0] - 40], 0x10: ['Luftmasse', 'g/s', d => u16(d) / 100],
  0x11: ['Drosselklappe', '%', d => d[0] / 2.55], 0x1F: ['Laufzeit seit Start', 's', u16, false],
  0x21: ['Strecke mit Motorleuchte', 'km', u16, false], 0x23: ['Raildruck', 'bar', d => u16(d) / 10],
  0x2F: ['Tankfüllung', '%', d => d[0] / 2.55], 0x30: ['Warmstarts seit Löschen', '', d => d[0], false],
  0x31: ['Strecke seit Löschen', 'km', u16, false], 0x33: ['Luftdruck', 'kPa', d => d[0]],
  0x3C: ['Katalysatortemperatur', '°C', d => u16(d) / 10 - 40], 0x42: ['Bordspannung', 'V', d => u16(d) / 1000],
  0x46: ['Außentemperatur', '°C', d => d[0] - 40], 0x49: ['Gaspedal', '%', d => d[0] / 2.55],
  0x4D: ['Zeit mit Motorleuchte', 'min', u16, false], 0x4E: ['Zeit seit Löschen', 'min', u16, false],
  0x5C: ['Öltemperatur', '°C', d => d[0] - 40], 0x5E: ['Verbrauch', 'l/h', d => u16(d) / 20],
  0x78: ['Abgastemperatur vorne', '°C', d => egt(d)], 0x7C: ['Temperatur Partikelfilter', '°C', d => egt(d)],
  0xA6: ['Kilometerstand', 'km', d => ((d[0] * 16777216) + (d[1] << 16) + (d[2] << 8) + d[3]) / 10, false]
};
// PID 78/7C: Byte A = vorhandene Fühler, danach je 2 Byte Temperatur; erster vorhandener Fühler
function egt(d) {
  for (let i = 0; i < 4; i++) if (d[0] & (1 << i)) return u16(d.slice(1 + 2 * i)) / 10 - 40;
  return NaN;
}

const MONITORS = (mid) => {
  if (mid >= 0x01 && mid <= 0x10) return `Lambdasonde Bank ${((mid - 1) >> 2) + 1} Sensor ${((mid - 1) & 3) + 1}`;
  if (mid >= 0x21 && mid <= 0x24) return 'Katalysator Bank ' + (mid - 0x20);
  if (mid >= 0x31 && mid <= 0x34) return 'Abgasrückführung Bank ' + (mid - 0x30);
  if (mid >= 0x35 && mid <= 0x38) return 'Nockenwellenverstellung Bank ' + (mid - 0x34);
  if (mid >= 0x39 && mid <= 0x3D) return 'Tankentlüftung';
  if (mid >= 0x41 && mid <= 0x50) return 'Lambdasonden-Heizung';
  if (mid >= 0x71 && mid <= 0x74) return 'Sekundärluft';
  if (mid >= 0x81 && mid <= 0x84) return 'Kraftstoffsystem Bank ' + (mid - 0x80);
  if (mid >= 0x85 && mid <= 0x88) return 'Ladedruckregelung';
  if (mid >= 0x90 && mid <= 0x9F) return 'NOx-Katalysator/SCR';
  if (mid === 0xA1) return 'Zündaussetzer gesamt';
  if (mid >= 0xA2 && mid <= 0xAD) return 'Zündaussetzer Zylinder ' + (mid - 0xA1);
  if (mid >= 0xB0 && mid <= 0xBF) return 'Partikelfilter';
  return 'Monitor 0x' + mid.toString(16).toUpperCase();
};

// Mode 06: 46 (MID TID UAS Wert Min Max)*
function parseMode6(data) {
  const out = [];
  for (let i = 1; i + 8 < data.length; i += 9) {
    const [mid, tid, uas] = data.slice(i, i + 3);
    const num = k => { const v = data[i + k] * 256 + data[i + k + 1]; return uas >= 0x80 && v > 0x7FFF ? v - 0x10000 : v; };
    const value = num(3), min = num(5), max = num(7);
    out.push({ mid, tid, uas, value, min, max, pass: value >= min && value <= max, name: MONITORS(mid) });
  }
  return out;
}

function parseReadiness(d) { // d = Bytes A B C D aus PID 01
  const diesel = !!(d[1] & 8), list = [];
  ['Zündaussetzer', 'Kraftstoffsystem', 'Komponenten'].forEach((n, i) => {
    if (d[1] & (1 << i)) list.push([n, !(d[1] & (16 << i))]);
  });
  const names = diesel
    ? ['NMHC-Kat', 'NOx/SCR', null, 'Ladedruck', null, 'Abgassensor', 'Partikelfilter', 'AGR/VVT']
    : ['Katalysator', 'Katheizung', 'Tankentlüftung', 'Sekundärluft', null, 'Lambdasonde', 'Sondenheizung', 'AGR/VVT'];
  names.forEach((n, i) => { if (n && d[2] & (1 << i)) list.push([n, !(d[3] & (1 << i))]); });
  return { mil: !!(d[0] & 128), count: d[0] & 127, diesel, list };
}

class Elm {
  constructor(transport, log = () => {}) {
    this.t = transport; this.log = log; this.buf = ''; this.wait = null; this.queue = Promise.resolve(); this.proto = 6;
    transport.onData = s => {
      this.buf += s.replace(/\0/g, ''); // manche Adapter streuen Nullbytes ein
      if (this.wait && this.buf.includes('>')) { const w = this.wait; this.wait = null; w(this.buf.replace('>', '')); }
    };
  }
  send(cmd, ms = 6000) { // immer nur ein Befehl gleichzeitig
    const run = async () => {
      this.buf = '';
      let timer;
      const reply = new Promise((res, rej) => {
        this.wait = res;
        timer = setTimeout(() => { this.wait = null; rej(new Error('Keine Antwort vom Adapter (' + cmd + ')')); }, ms);
      });
      try { await this.t.write(cmd + '\r'); const r = await reply; this.log(cmd + ' → ' + r.trim()); return r; }
      finally { clearTimeout(timer); }
    };
    const p = this.queue.then(run);
    this.queue = p.catch(() => {});
    return p;
  }
  async request(cmd, ms) { // Busfehler dürfen nie wie "keine Fehler" aussehen
    const r = await this.send(cmd, ms);
    const err = r.match(/UNABLE TO CONNECT|CAN ERROR|BUS ERROR|BUS BUSY|BUS INIT: ?\.*ERROR|BUFFER FULL|DATA ERROR|STOPPED|LV RESET|^\s*\?/m);
    if (err) throw new Error('Adapter meldet: ' + err[0].trim() + '. Zündung an?');
    return r;
  }
  async at(cmd) { return !/\?/.test(await this.send('AT' + cmd)); }
  async voltage() {
    const m = (await this.send('ATRV')).match(/(\d+(\.\d+)?)\s*V/i);
    return m ? parseFloat(m[1]) : null;
  }
  async mode6() {
    const mids = [];
    for (let base = 0; base <= 0xA0; base += 0x20) {
      const r = parseFrames(await this.request('06' + base.toString(16).padStart(2, '0').toUpperCase()), this.proto)
        .filter(m => m.data[0] === 0x46 && m.data[1] === base);
      if (!r.length) break;
      let next = false;
      for (const m of r) for (let i = 0; i < 32; i++) if (m.data[2 + (i >> 3)] & (0x80 >> (i & 7))) {
        const mid = base + i + 1;
        if (mid === base + 0x20) next = true; else if (!mids.includes(mid)) mids.push(mid);
      }
      if (!next) break;
    }
    const results = [];
    for (const mid of mids) {
      const r = parseFrames(await this.request('06' + mid.toString(16).padStart(2, '0').toUpperCase(), 10000), this.proto);
      for (const m of r) if (m.data[0] === 0x46) results.push(...parseMode6(m.data));
    }
    return results;
  }
  async init() {
    this.info = (await this.send('ATZ', 8000)).replace(/ATZ/i, '').trim();
    for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH1', 'ATSP0']) await this.send(c);
    const first = await this.request('0100', 20000);
    if (!/41\s*00/.test(first)) throw new Error('Kein Steuergerät antwortet. Zündung einschalten.');
    this.proto = parseInt((await this.send('ATDPN')).trim().replace(/^A(?=.)/, ''), 16);
    if (this.proto > 9) throw new Error('Nutzfahrzeug-Protokoll wird nicht unterstützt.');
    this.supported = new Set();
    for (const base of [0, 0x20, 0x40, 0x60, 0x80, 0xA0]) {
      if (base && !this.supported.has(base)) break;
      for (const d of await this.pid(base)) for (let i = 0; i < 32; i++)
        if (d[i >> 3] & (0x80 >> (i & 7))) this.supported.add(base + i + 1);
    }
  }
  async pid(n) {
    const r = await this.request('01' + n.toString(16).padStart(2, '0').toUpperCase());
    return parseFrames(r, this.proto).filter(m => m.data[0] === 0x41 && m.data[1] === n).map(m => m.data.slice(2));
  }
  async dtcs(mode) { return parseDtcs(await this.request('0' + mode.toString(16).toUpperCase().padStart(1, '0'), 10000), this.proto, mode); }
  async freeze() {
    const get = async n => parseFrames(await this.request('02' + n.toString(16).padStart(2, '0').toUpperCase() + '00'), this.proto)
      .find(m => m.data[0] === 0x42 && m.data[1] === n)?.data.slice(3);
    const dtc = await get(2);
    if (!dtc || !(dtc[0] || dtc[1])) return null;
    const values = [];
    for (const n of [0x0C, 0x0D, 0x05, 0x04]) { const d = await get(n); if (d) values.push([PIDS[n][0], Math.round(PIDS[n][2](d)), PIDS[n][1]]); }
    return { code: dtcName(dtc[0], dtc[1]), values };
  }
  async clear() {
    const r = await this.request('04', 10000);
    const msgs = parseFrames(r, this.proto);
    if (!msgs.some(m => m.data[0] === 0x44) || msgs.some(m => m.data[0] === 0x7F && m.data[2] !== 0x78))
      throw new Error('Löschen wurde nicht bestätigt. Zündung an, Motor aus, erneut versuchen.');
  }
}
if (typeof module !== 'undefined') module.exports = { hexBytes, parseFrames, parseDtcs, parseVin, parseReadiness, parseMode6, dtcName, PIDS, Elm };
