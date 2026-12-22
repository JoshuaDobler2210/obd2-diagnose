'use strict';
// Zugriff auf einzelne Steuergeräte: UDS und KWP2000 über ISO-TP, VW TP2.0, Ändern nur mit Sicherung.
// Protokollfakten: ISO 14229/14230/15765; TP2.0 nach TBK/vag-tool (MIT); VAG-KWP-Anpassung und
// Codierung nach gmenounos/kw1281test (MIT) – siehe NOTICE.md.
(() => {
const O = typeof parseFrames === 'function' ? { parseFrames, dtcName } : require('./obd.js');
const h2 = n => n.toString(16).toUpperCase().padStart(2, '0');
const h3 = n => n.toString(16).toUpperCase().padStart(3, '0');
const hex = a => a.map(h2).join('');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ascii = b => String.fromCharCode(...b.map((x, i) => i ? x : x & 0x7F).filter(x => x >= 32 && x < 127)).trim();

const NRC = {
  0x10: 'allgemein abgelehnt', 0x11: 'Funktion wird nicht unterstützt', 0x12: 'Unterfunktion nicht unterstützt',
  0x13: 'falsches Format', 0x21: 'Steuergerät beschäftigt', 0x22: 'Bedingungen nicht erfüllt (Zündung an, Motor aus, Stillstand?)',
  0x24: 'falsche Reihenfolge', 0x31: 'Kennung oder Wert gibt es nicht', 0x33: 'Zugriff gesperrt – Freischaltung (Login) nötig',
  0x35: 'falscher Login-Code', 0x36: 'zu viele Fehlversuche', 0x37: 'Wartezeit läuft noch – später erneut', 0x72: 'Speichern fehlgeschlagen',
  0x78: 'Antwort folgt', 0x7E: 'in dieser Sitzung nicht erlaubt', 0x7F: 'in dieser Sitzung nicht erlaubt', 0x80: 'in dieser Sitzung nicht erlaubt'
};

class Aborted extends Error {}
class NoAnswer extends Error {}
class Blocked extends Error {}
class Nrc extends Error {
  constructor(sid, nrc) { super(`Steuergerät lehnt ab: ${NRC[nrc] || 'Grund 0x' + h2(nrc)} (Dienst ${h2(sid)}, Code ${h2(nrc)})`); this.sid = sid; this.nrc = nrc; }
}

// ---------- Schutzregeln: gelten für jede Anfrage an ein Steuergerät ----------
const SAFETY_NAME = /air ?bag|\bsrs\b|restraint|\brcm\b|\babs\b|\besp\b|brems|brake|servolenk|lenkhilfe|lenkunterst|power steering|steering assist|\beps\b|\bpscm\b|feststellbremse/i;
// Schreibgeschützt: Airbag, Bremsen, Lenkung – und jedes Gerät, das die App nicht sicher zuordnen kann
const isSafetyModule = m => !!m.safety || !!m.unknown || SAFETY_NAME.test(m.name || '') || SAFETY_NAME.test(m.system || '');
const lockedText = m => m.unknown ? 'Unbekanntes Steuergerät: Die App ändert dort nichts. Lesen geht.' : 'Airbag, Bremsen und Lenkung: Die App ändert dort nichts. Lesen und Fehler löschen geht.';
const ALLOWED = [0x10, 0x11, 0x14, 0x17, 0x18, 0x19, 0x1A, 0x21, 0x22, 0x23, 0x24, 0x27, 0x2A, 0x2C, 0x2E, 0x2F, 0x30, 0x31, 0x32, 0x3B, 0x3E, 0x85];

function checkRequest(bytes, mod, save = false) {
  const [sid, a] = bytes;
  if (!ALLOWED.includes(sid)) throw new Blocked(`Dienst ${h2(sid)} ist gesperrt. Flashen, Speicher schreiben und Bus-Eingriffe lassen sich nicht sicher zurücknehmen.`);
  if (sid === 0x10 && ((a & 0x7F) === 0x02 || a === 0x85)) throw new Blocked('Programmiersitzung ist gesperrt (nur zum Flashen nötig).');
  if ((sid === 0x31 || sid === 0x32) && !(a === 0xB8 || a === 0xB9 || a === 0xBA || (a === 0xBB && save)))
    throw new Blocked('Diese Routine ist gesperrt: Routinen lassen sich nicht zurücknehmen.');
  if (isSafetyModule(mod)) {
    const readOnly = sid === 0x14 || sid === 0x17 || sid === 0x18 || sid === 0x19 || sid === 0x1A || sid === 0x21 || sid === 0x22 || sid === 0x3E
      || (sid === 0x10 && [0x01, 0x03, 0x81, 0x89, 0xC0].includes(a));
    if (!readOnly) throw new Blocked(lockedText(mod));
  }
}

// Rohzeilen (ATH1, ATS0) in CAN-Nachrichten zerlegen
function rawFrames(text) {
  return text.split(/[\r\n]+/).map(l => l.replace(/\s/g, '').toUpperCase())
    .filter(l => /^[0-9A-F]{5,}$/.test(l) && l.length % 2 === 1)
    .map(l => ({ id: parseInt(l.slice(0, 3), 16), data: l.slice(3).match(/../g).map(x => parseInt(x, 16)) }));
}

// ---------- Antworten auswerten ----------
function parseKwpIdent(r) {
  if (r[0] !== 0x5A || r[1] !== 0x9B) return {};
  const d = r.slice(2), out = { part: ascii(d.slice(0, 12)), sw: ascii(d.slice(12, 16)), swRaw: d.slice(12, 16) };
  if (d.length > 16) {
    out.codingLen = d[16];
    if (d[16] === 3 && d.length >= 26) {
      out.codingRaw = d.slice(17, 20);
      out.coding = ((d[17] << 16) | (d[18] << 8) | d[19]) & 0x7FFFFF;
    }
  }
  // Werkstattcode steht im festen Feld dahinter – auch bei Geräten mit langer Codierung
  if (d.length >= 26) out.wsc = d.slice(20, 26);
  out.system = ascii(d.slice(26, 46));
  return out;
}
function parseKwpDtcs(r) {
  const out = [];
  for (let i = 2; i + 2 < r.length; i += 3) { const num = (r[i] << 8) | r[i + 1]; if (num && num !== 0xFFFF) out.push({ num, status: r[i + 2] }); }
  return out;
}
function parseUdsDtcs(r) {
  const out = [];
  for (let i = 3; i + 3 < r.length; i += 4) if (r[i] || r[i + 1]) out.push({ code: O.dtcName(r[i], r[i + 1]), ftb: r[i + 2], status: r[i + 3] });
  return out;
}

const failStatus = (e, sent) => e instanceof Nrc ? 'abgelehnt, nichts geändert' : sent ? 'unklar – bitte prüfen' : 'abgebrochen, nichts gespeichert';

// ---------- Verbindungen zu einem Steuergerät ----------
class Link {
  constructor(diag, mod) { this.diag = diag; this.mod = mod; }
  get kwp() { return this.mod.bus === 'tp20' || !!this.mod.kwp; }
  async request(data, opts = {}) {
    this.diag.check();
    checkRequest(data, this.mod, opts.save);
    return this.exchange(data, opts);
  }
  async open() {}
  async close() {}
}

class IsoLink extends Link {
  async open() { await this.diag.isoMode(this.mod); }
  async exchange(data, { timeout = 6000, slow = false } = {}) {
    await this.open();
    const e = this.diag.elm;
    if (slow) await e.send('ATSTFF');
    try {
      let text = data.length <= 7 ? await e.request(hex(data), timeout) : await this.long(data, timeout);
      let pending = false;
      for (let i = 0; ; i++) {
        const msgs = O.parseFrames(text, 6).filter(m => m.ecu === h3(this.mod.resp)).map(m => m.data)
          .filter(d => d[0] === data[0] + 0x40 || (d[0] === 0x7F && d[1] === data[0]));
        if (msgs.some(d => d[0] === 0x7F && d[2] === 0x78)) pending = true;
        const final = msgs.filter(d => !(d[0] === 0x7F && d[2] === 0x78)).pop();
        if (final) { if (final[0] === 0x7F) throw new Nrc(data[0], final[2]); return final; }
        if (!pending || i >= 30) throw new NoAnswer(`${this.mod.name}: keine Antwort`);
        this.diag.check();
        text = await e.request('3E80', timeout); // "Antwort folgt": weiter zuhören
      }
    } finally { if (slow) await e.send('ATST32'); }
  }
  // Anfragen über 7 Byte selbst in ISO-TP-Teile zerlegen
  async long(data, timeout) {
    const e = this.diag.elm;
    const first = [0x10 | (data.length >> 8), data.length & 255, ...data.slice(0, 6)];
    const rest = [];
    for (let i = 6, n = 1; i < data.length; i += 7, n++) { const f = [0x20 | (n & 15), ...data.slice(i, i + 7)]; while (f.length < 8) f.push(0); rest.push(f); }
    const flow = t => { const f = rawFrames(t).find(x => x.id === this.mod.resp && x.data[0] >> 4 === 3)?.data; if (!f || (f[0] & 15) !== 0) throw new NoAnswer(`${this.mod.name}: Steuergerät nimmt die lange Anfrage nicht an`); return f; };
    let quiet = false, text = '';
    await e.send('ATCAF0');
    try {
      let fc = flow(await e.request(hex(first), timeout));
      const block = fc[1], st = fc[2] <= 0x7F ? fc[2] : 1;
      for (let i = 0; i < rest.length; i++) {
        this.diag.check();
        const last = i === rest.length - 1, blockEnd = block > 0 && (i + 1) % block === 0 && !last;
        const want = !last && !blockEnd;
        if (want !== quiet) { await e.send(want ? 'ATR0' : 'ATR1'); quiet = want; }
        text = await e.request(hex(rest[i]), timeout);
        if (blockEnd) fc = flow(text);
        if (st) await sleep(st);
      }
      return text;
    } finally {
      if (quiet) await e.send('ATR1');
      await e.send('ATCAF1');
    }
  }
}

// VW Transportprotokoll 2.0 (ältere VW/Audi, z. B. T6-Karosseriesteuergeräte)
class Tp20Link extends Link {
  async open() {
    if (this.opened) return;
    const d = this.diag, e = d.elm, addr = this.mod.addr;
    await d.rawMode();
    await e.send('ATSH200');
    await e.send('ATCRA' + h3(0x200 + addr));
    const s = rawFrames(await e.request(hex([addr, 0xC0, 0x00, 0x10, 0x00, 0x03, 0x01]))).find(f => f.id === 0x200 + addr && f.data.length >= 7);
    if (!s) throw new NoAnswer(`${this.mod.name}: keine Antwort`);
    if (s.data[1] !== 0xD0) throw new NoAnswer(`${this.mod.name}: Verbindung abgelehnt`);
    this.rx = s.data[2] | (s.data[3] << 8);
    this.tx = s.data[4] | (s.data[5] << 8);
    await e.send('ATSH' + h3(this.tx));
    await e.send('ATCRA' + h3(this.rx));
    if (!rawFrames(await e.request('A00FCAFF32FF')).some(f => f.id === this.rx && f.data[0] === 0xA1))
      throw new NoAnswer(`${this.mod.name}: Verbindungsaufbau fehlgeschlagen`);
    this.txSeq = 0; this.rxSeq = 0; this.opened = true;
  }
  async exchange(data, { timeout = 6000 } = {}) {
    await this.open();
    const e = this.diag.elm, queue = [];
    const put = async bytes => queue.push(...rawFrames(await e.request(hex(bytes), timeout)).filter(f => f.id === this.rx).map(f => f.data));
    const body = [data.length >> 8, data.length & 255, ...data];
    let quiet = false;
    try {
      for (let i = 0; i < body.length; i += 7) {
        const last = i + 7 >= body.length;
        if (!last !== quiet) { await e.send(last ? 'ATR1' : 'ATR0'); quiet = !last; }
        await put([(last ? 0x10 : 0x20) | this.txSeq, ...body.slice(i, i + 7)]);
        this.txSeq = (this.txSeq + 1) & 15;
      }
    } finally { if (quiet) await e.send('ATR1'); }
    let msg = [], idle = 0, pending = false;
    for (;;) {
      this.diag.check();
      const f = queue.shift();
      if (!f) {
        if (++idle > (pending ? 40 : 10)) { this.opened = false; throw new NoAnswer(`${this.mod.name}: keine Antwort`); }
        await put([0xA3]); // Kanaltest: hält die Verbindung und holt Nachzügler ab
        continue;
      }
      const op = f[0], kind = op >> 4;
      if (kind === 0xB) continue;
      if (kind === 0x9) { await sleep(100); continue; }
      if (op === 0xA3) { await put([0xA1, 0x0F, 0xCA, 0xFF, 0x32, 0xFF]); continue; }
      if (op === 0xA1) continue;
      if (op === 0xA8) { this.opened = false; throw new NoAnswer(`${this.mod.name} hat die Verbindung beendet`); }
      if (kind > 3) continue;
      const seq = op & 15;
      if (seq !== this.rxSeq) { // Wiederholung: erneut bestätigen
        if (seq === ((this.rxSeq - 1) & 15) && kind <= 1) await put([0xB0 | this.rxSeq]);
        continue;
      }
      idle = 0;
      msg.push(...f.slice(1));
      this.rxSeq = (seq + 1) & 15;
      if (kind <= 1) await put([0xB0 | this.rxSeq]);
      if (kind === 1 || kind === 3) {
        const len = (msg[0] << 8) | msg[1], resp = msg.slice(2, 2 + len);
        msg = [];
        if (resp.length < len) throw new Error(`${this.mod.name}: Antwort unvollständig`);
        if (resp[0] === 0x7F && resp[2] === 0x78) { pending = true; continue; }
        if (resp[0] === 0x7F) throw new Nrc(data[0], resp[2]);
        if (resp[0] !== data[0] + 0x40) continue;
        return resp;
      }
    }
  }
  async close() {
    if (!this.opened) return;
    this.opened = false;
    await this.diag.elm.send('A8').catch(() => {});
  }
}

const pickMod = m => ({ name: m.name, system: m.system, bus: m.bus, addr: m.addr, req: m.req, resp: m.resp, kwp: m.kwp, safety: m.safety, unknown: m.unknown, renault: m.renault });

// ---------- Änderungsprotokoll mit Sicherungen ----------
class Journal {
  constructor(store) {
    const mem = {};
    this.store = store || { getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; } };
    this.key = 'obd-aenderungen';
  }
  all() { try { return JSON.parse(this.store.getItem(this.key)) || []; } catch { return []; } }
  save(list) { this.store.setItem(this.key, JSON.stringify(list)); }
  // Einträge, bei denen am Auto etwas geändert sein kann
  open() { return this.all().filter(e => !/^(zurückgesetzt|abgebrochen|abgelehnt)/.test(e.status)); }
  add(entry) {
    const e = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), time: new Date().toISOString(), status: 'läuft', ...entry };
    this.save([...this.all(), e]);
    return e;
  }
  update(id, patch) { this.save(this.all().map(e => (e.id === id ? { ...e, ...patch } : e))); }
  merge(list) {
    if (!Array.isArray(list)) throw new Error('Keine gültige Sicherungsdatei.');
    const have = new Set(this.all().map(e => e.id));
    this.save([...this.all(), ...list.filter(e => e && e.id && e.type && !have.has(e.id))]);
  }
}

// ---------- Diagnose ----------
class Diag {
  constructor(elm, { say = () => {}, journal = new Journal(), wait = sleep } = {}) {
    this.elm = elm; this.say = say; this.journal = journal; this.wait = wait;
    this.abort = false; this.mode = null; this.current = null; this.forced = false;
  }
  stop() { this.abort = true; }
  check() { if (this.abort) throw new Aborted('Abgebrochen (Stopp).'); }
  link(mod) { return mod.bus === 'tp20' ? new Tp20Link(this, mod) : new IsoLink(this, mod); }
  async run(fn) {
    this.abort = false;
    try { return await fn(); } finally { await this.restore(); }
  }

  // Adapter umschalten
  async can11() {
    const p = this.elm.proto;
    if (p === 6 || p === 8) return;
    if (p !== 7 && p !== 9) throw new Error('Steuergeräte-Zugriff braucht CAN-Bus. Dieses Fahrzeug nutzt ein älteres Protokoll.');
    if (!this.forced) { await this.elm.send(p === 9 ? 'ATSP8' : 'ATSP6'); this.forced = true; }
  }
  async isoMode(mod) {
    await this.can11();
    if (this.mode !== 'iso') {
      this.mode = 'wechsel'; // auch bei Abbruch mittendrin wird zurückgestellt
      for (const c of ['ATCAF1', 'ATCFC1', 'ATV0', 'ATR1', 'ATAT1', 'ATST32']) await this.elm.send(c);
      this.mode = 'iso'; this.current = null;
    }
    const key = mod.req + ':' + mod.resp;
    if (this.current === key) return;
    for (const c of ['ATSH' + h3(mod.req), 'ATCRA' + h3(mod.resp), 'ATFCSH' + h3(mod.req), 'ATFCSD300000', 'ATFCSM1']) await this.elm.send(c);
    this.current = key;
  }
  async rawMode() {
    await this.can11();
    if (this.mode === 'raw') return;
    this.mode = 'wechsel';
    if (!(await this.elm.at('CAF0'))) throw new Error('Adapter kann keine Rohdaten senden.');
    if (!(await this.elm.at('V1'))) { // Nachbau ohne ATV1: eigenes CAN-Protokoll mit variabler Länge
      if (!(await this.elm.at('PBC001')) || !(await this.elm.at('SPB')))
        throw new Error('Adapter unterstützt VW-TP2.0 nicht. Empfohlen: Vgate iCar Pro BLE oder OBDLink.');
      this.forced = true;
    }
    // CFC0: sonst funkt der Adapter eigene Pakete in die VW-Verbindung.
    // Kurze Wartezeit (100 ms): VW-Geräte erwarten die Bestätigung schnell
    for (const c of ['ATCFC0', 'ATFCSM0', 'ATST19', 'ATAT0', 'ATR1']) await this.elm.send(c);
    this.mode = 'raw'; this.current = null;
  }
  async restore() {
    if (!this.mode && !this.forced) return;
    const p = this.elm.proto;
    const cmds = ['ATCAF1', 'ATCFC1', 'ATV0', 'ATR1', 'ATCRA', 'ATAR', 'ATFCSM0', 'ATAT1', 'ATST32'];
    if (this.forced) cmds.push('ATSP' + p.toString(16).toUpperCase());
    cmds.push('ATSH' + (p === 7 || p === 9 ? 'DB33F1' : '7DF'));
    for (const c of cmds) await this.elm.send(c).catch(() => {});
    this.mode = null; this.current = null; this.forced = false;
  }

  // Billige Nachbauten kennen oft nicht alle Befehle und antworten mit „?“. Dann geht nur ein Teil.
  async adapterCheck() {
    if (this.elm.proto < 6) return null;
    const missing = async cmds => { const out = []; for (const c of cmds) if (!(await this.elm.at(c))) out.push('AT' + c); return out; };
    try {
      const modules = await missing(['CRA7E8', 'FCSH7E0', 'FCSD300000', 'FCSM1']);
      const vw = await missing(['CAF0', 'CFC0']); // VW-eigenes Protokoll TP2.0
      if (!(await this.elm.at('V1')) && !(await this.elm.at('PBC001'))) vw.push('ATV1');
      return { modules, vw };
    } finally {
      for (const c of ['ATFCSM0', 'ATCRA', 'ATAR', 'ATCAF1', 'ATCFC1', 'ATV0']) await this.elm.send(c).catch(() => {});
    }
  }

  // ---------- Steuergeräte suchen und lesen ----------
  async probe(mod) {
    await this.isoMode(mod);
    const r = await this.elm.request('3E00', 4000);
    return O.parseFrames(r, 6).some(m => m.ecu === h3(mod.resp) && (m.data[0] === 0x7E || (m.data[0] === 0x7F && m.data[1] === 0x3E)));
  }
  async scan(list, onFound = () => {}) {
    const iso = list.filter(m => m.bus !== 'tp20'), tp = list.filter(m => m.bus === 'tp20'), found = [];
    for (let i = 0; i < iso.length; i++) {
      this.check();
      this.say(`Suche ${iso[i].name} … (${i + 1}/${iso.length})`);
      await this.isoMode(iso[i]);
      await this.elm.send('ATAT0');
      const there = await this.probe(iso[i]);
      if (there) { const info = await this.readModule(iso[i]); found.push(info); onFound(info); }
    }
    const done = new Set(found.map(f => f.mod.alt).filter(a => a != null));
    const rest = tp.filter(m => !done.has(m.addr));
    if (rest.length) {
      const present = [];
      for (let i = 0; i < rest.length; i++) {
        this.check();
        const mod = rest[i];
        this.say(`Suche VW-Steuergerät ${h2(mod.addr)} ${mod.name} … (${i + 1}/${rest.length})`);
        await this.rawMode();
        if (!this.tpFilter) { for (const c of ['ATSH200', 'ATCF200', 'ATCM700']) await this.elm.send(c); this.tpFilter = true; }
        const s = rawFrames(await this.elm.request(hex([mod.addr, 0xC0, 0x00, 0x10, 0x00, 0x03, 0x01]), 4000))
          .find(f => f.id === 0x200 + mod.addr && f.data[1] === 0xD0);
        if (s) {
          const rx = s.data[2] | (s.data[3] << 8), tx = s.data[4] | (s.data[5] << 8);
          await this.elm.send('ATSH' + h3(tx)); await this.elm.send('ATCRA' + h3(rx)); await this.elm.send('A8');
          this.tpFilter = false;
          present.push(mod);
        }
      }
      this.tpFilter = false;
      for (const mod of present) { this.check(); const info = await this.readModule(mod); found.push(info); onFound(info); }
    }
    return found;
  }
  // Tiefensuche: jede Diagnose-Adresse 700–7FF anklopfen
  async deepScan(known = []) {
    const found = [];
    await this.isoMode({ req: 0x700, resp: 0x708 });
    for (const c of ['ATFCSM0', 'ATCF700', 'ATCM700', 'ATAT0', 'ATST19']) await this.elm.send(c);
    this.current = null;
    for (let req = 0x700; req <= 0x7FF; req++) {
      this.check();
      if (req === 0x7DF || known.some(m => m.req === req)) continue;
      if (req % 16 === 0) this.say(`Tiefensuche Adresse ${h3(req)} … (${Math.round((req - 0x700) / 2.56)} %)`);
      await this.elm.send('ATSH' + h3(req));
      const hit = O.parseFrames(await this.elm.request('3E00', 4000), 6)
        .find(m => m.data[0] === 0x7E || (m.data[0] === 0x7F && m.data[1] === 0x3E));
      if (hit) found.push({ name: `Unbekanntes Steuergerät ${h3(req)}`, req, resp: parseInt(hit.ecu, 16), unknown: true });
    }
    await this.elm.send('ATST32');
    return found;
  }

  async udsIdent(link) {
    const out = {};
    for (const [k, did] of [['part', 0xF187], ['sw', 0xF189], ['hw', 0xF191], ['system', 0xF197], ['vin', 0xF190], ['serial', 0xF18C]]) {
      try { out[k] = ascii((await link.request([0x22, did >> 8, did & 255])).slice(3)); }
      catch (e) { if (e instanceof Aborted) throw e; if (e instanceof NoAnswer && !Object.keys(out).length) break; }
    }
    return out;
  }
  async kwpSession(link) {
    await link.request([0x10, link.mod.renault ? 0xC0 : 0x89]).catch(e => { if (e instanceof Aborted || e instanceof NoAnswer) throw e; });
  }
  async kwpReadDtcs(link) {
    const tries = link.mod.renault ? [[0x17, 0xFF, 0x00], [0x18, 0x02, 0xFF, 0x00]] : [[0x18, 0x02, 0xFF, 0x00]];
    for (let i = 0; ; i++) {
      try { return await link.request(tries[i], { slow: true }); }
      catch (e) { if (!(e instanceof Nrc) || i === tries.length - 1) throw e; }
    }
  }
  async readModule(mod) {
    const info = await this.readOnce(mod);
    return info.lost && mod.bus === 'tp20' ? this.readOnce(mod) : info; // VW TP2.0: einmal neu verbinden
  }
  async readOnce(mod) {
    this.say(`Lese ${mod.name} …`);
    const link = this.link(mod), info = { mod: { ...mod }, ident: {}, dtcs: [], kind: null, error: null };
    try {
      await link.open();
      if (!link.kwp) {
        info.ident = await this.udsIdent(link);
        try { info.dtcs = parseUdsDtcs(await link.request([0x19, 0x02, 0xAF], { slow: true })); info.kind = 'uds'; }
        catch (e) { if (!(e instanceof Nrc && [0x11, 0x12, 0x7F].includes(e.nrc))) throw e; info.mod.kwp = true; }
      }
      if (link.kwp || info.mod.kwp) {
        const kl = info.mod.kwp && !link.kwp ? this.link(info.mod) : link;
        await this.kwpSession(kl);
        try {
          if (mod.renault) info.ident.raw = hex((await kl.request([0x21, 0x80])).slice(2));
          else Object.assign(info.ident, parseKwpIdent(await kl.request([0x1A, 0x9B])));
        } catch (e) { if (e instanceof Aborted) throw e; }
        info.dtcs = parseKwpDtcs(await this.kwpReadDtcs(kl));
        info.kind = 'kwp';
      }
    } catch (e) {
      if (e instanceof Aborted) throw e;
      info.error = e.message;
      info.lost = e instanceof NoAnswer;
    } finally { await link.close(); }
    if (info.ident.system) info.mod.system = info.ident.system;
    return info;
  }
  async clearModule(mod) {
    const link = this.link(mod);
    this.say(`Lösche Fehler: ${mod.name} …`);
    try {
      await link.open();
      if (link.kwp) {
        await this.kwpSession(link);
        await link.request([0x14, 0xFF, 0x00], { slow: true });
      } else {
        try { await link.request([0x14, 0xFF, 0xFF, 0xFF], { slow: true }); }
        catch (e) {
          if (!(e instanceof Nrc)) throw e;
          await link.request([0x10, 0x03]);
          await link.request([0x14, 0xFF, 0xFF, 0xFF], { slow: true });
        }
      }
    } finally { await link.close(); }
  }

  // Alle lesbaren Werte (DIDs) eines Bereichs – Datenforscher und Konfigurationssicherung
  async explore(mod, from, to, onHit = () => {}) {
    const link = this.link(mod), hits = [];
    if (link.kwp) throw new Error('Der Datenforscher braucht ein UDS-Steuergerät.');
    try {
      await link.open();
      await link.request([0x10, 0x03]).catch(() => {});
      let silent = 0;
      for (let did = from; did <= to; did++) {
        this.check();
        if ((did - from) % 32 === 0) this.say(`Forsche ${mod.name}: ${h2(did >> 8)}${h2(did & 255)} … (${hits.length} gefunden)`);
        try {
          const data = (await link.request([0x22, did >> 8, did & 255])).slice(3);
          hits.push({ did, data }); onHit(did, data); silent = 0;
        } catch (e) {
          if (e instanceof NoAnswer) { if (++silent > 8) throw new NoAnswer(`${mod.name} antwortet nicht mehr.`); }
          else if (!(e instanceof Nrc)) throw e;
          else silent = 0;
        }
      }
    } finally { await link.close(); }
    return hits;
  }

  // Messwerte aus der Datenbank lesen (nur lesen). Befehle: { mod, din, request }
  async readValues(commands, onData, onProgress = () => {}) {
    const silent = new Map(); // Steuergeräte, die gar nicht antworten, nach 3 Versuchen überspringen
    let link = null, current = '', done = 0;
    try {
      for (const c of commands) {
        this.check();
        onProgress(++done, commands.length);
        if ((silent.get(c.mod.req) || 0) >= 3) continue;
        try {
          const key = `${c.mod.req}/${c.din}`;
          if (key !== current) {
            if (link) await link.close();
            link = this.link(c.mod); await link.open(); current = key;
            if (c.din) await link.request([0x10, parseInt(c.din, 16)]).catch(e => { if (!(e instanceof Nrc || e instanceof NoAnswer)) throw e; });
          }
          const reply = await link.request(c.request);
          silent.set(c.mod.req, -Infinity);
          if (c.request.slice(1).every((b, i) => reply[i + 1] === b)) onData(c, reply.slice(c.request.length));
        } catch (e) {
          if (e instanceof NoAnswer) silent.set(c.mod.req, (silent.get(c.mod.req) || 0) + 1);
          else if (e instanceof Nrc) silent.set(c.mod.req, -Infinity);
          else throw e;
        }
      }
    } finally { if (link) await link.close(); }
  }

  // ---------- Vor jeder Änderung: Fahrzeug muss stehen ----------
  async requireStill() {
    await this.restore();
    let rpm = [], speed = [];
    try { rpm = await this.elm.pid(0x0C); speed = await this.elm.pid(0x0D); } catch { /* unten */ }
    if (!rpm.length || !speed.length) throw new Blocked('Drehzahl und Tempo nicht lesbar. Zündung an? Ohne diese Prüfung ändert die App nichts.');
    if (rpm.some(d => d[0] * 256 + d[1] > 0) || speed.some(d => d[0] > 0))
      throw new Blocked('Bitte Motor ausschalten (nur Zündung an) und stehen bleiben. Dann erneut versuchen.');
  }
  guard(mod) {
    if (isSafetyModule(mod)) throw new Blocked(lockedText(mod));
  }

  // ---------- VW: Login, Anpassung, Codierung ----------
  async vagLogin(link, code) {
    const r = await link.request([0x27, 0x03]);
    const seed = r.slice(2, 6);
    if (seed.length < 4) throw new Error('Login: unerwartete Antwort.');
    if (seed.every(b => b === 0)) return;
    const key = (((seed[0] << 24) >>> 0) + (seed[1] << 16) + (seed[2] << 8) + seed[3] + code) >>> 0;
    await link.request([0x27, 0x04, key >>> 24, (key >>> 16) & 255, (key >>> 8) & 255, key & 255]);
  }
  async kwpIdent(link) { return parseKwpIdent(await link.request([0x1A, 0x9B])); }
  async readKwpIdent(mod) {
    const link = this.link(mod);
    try { await link.open(); await link.request([0x10, 0x89]); return await this.kwpIdent(link); }
    finally { await link.close(); }
  }
  async readCodingRaw(mod) {
    const link = this.link(mod);
    try {
      await link.open(); await link.request([0x10, 0x89]);
      const ident = await this.kwpIdent(link);
      let long = null;
      try { long = (await link.request([0x1A, 0x9A])).slice(2); } catch (e) { if (e instanceof Aborted) throw e; }
      return { ...ident, long };
    } finally { await link.close(); }
  }
  async adaptSession(mod, channel, { long = false, login } = {}) {
    const link = this.link(mod);
    try {
      await link.open();
      await link.request([0x10, 0x89]);
      if (login != null) await this.vagLogin(link, login);
      const sel = [0x01, long ? 0x0A : 0x03];
      await link.request([0x31, 0xB8, 0x00, 0x00]);
      await link.request([0x31, 0xB8, ...sel]);
      await link.request([0x31, 0xB9, ...sel, channel]);
      return {
        link, sel,
        read: () => link.request([0x31, 0xBA, ...sel]),
        exit: () => link.request([0x32, 0xB8, ...sel])
      };
    } catch (e) { await link.close(); throw e; }
  }
  adaptValue(r) {
    if (r[1] !== 0xBA || r.length < 8) throw new Error('Unbekannte Antwort der Anpassung: ' + hex(r));
    return (r[6] << 8) | r[7];
  }
  async readAdapt(mod, channel, { login, long = false } = {}) {
    const a = await this.adaptSession(mod, channel, { long, login });
    try {
      const r = await a.read();
      await a.exit();
      return { raw: r, value: long ? r.slice(4) : this.adaptValue(r) };
    } finally { await a.link.close(); }
  }

  async writeAdapt(mod, channel, value, { login, journal = true, vin, expect } = {}) {
    this.guard(mod);
    if (!Number.isInteger(value) || value < 0 || value > 0xFFFF) throw new Error('Wert muss zwischen 0 und 65535 liegen.');
    await this.requireStill();
    this.say(`Lese Kanal ${channel} …`);
    const a = await this.adaptSession(mod, channel, { login });
    let entry, saving = false, saved = false, old;
    try {
      old = this.adaptValue(await a.read());
      if (old === value) { await a.exit(); return { unchanged: true, old, value }; }
      if (expect && !expect.includes(old)) throw new Error(`Kanal ${channel} hat den Wert ${old} – das passt nicht zu diesem Schalter. Nichts geändert.`);
      const { wsc } = await this.kwpIdent(a.link);
      if (!wsc) throw new Error('Werkstattcode nicht lesbar – Speichern nicht möglich. Nichts geändert.');
      if (journal) entry = this.journal.add({ type: 'adapt', mod: pickMod(mod), channel, before: old, after: value, login, vin });
      this.say(`Alter Wert ${old} gesichert. Teste neuen Wert ${value} …`);
      await a.link.request([0x31, 0xB9, ...a.sel, value >> 8, value & 255]);
      if (this.adaptValue(await a.read()) !== value) throw new Error('Testwert wurde nicht übernommen. Nichts gespeichert.');
      this.say('Speichere …');
      saving = true;
      await a.link.request([0x31, 0xBB, ...a.sel, value >> 8, value & 255, ...wsc], { save: true });
      saved = true;
      if (entry) this.journal.update(entry.id, { status: 'gespeichert, Prüfung offen' });
      await a.exit().catch(() => {});
    } catch (e) {
      if (entry && !saved) this.journal.update(entry.id, { status: failStatus(e, saving) });
      throw e;
    } finally { await a.link.close(); }
    this.say('Prüfe den gespeicherten Wert …');
    const now = (await this.readAdapt(mod, channel, { login })).value;
    if (entry) this.journal.update(entry.id, { status: now === value ? 'geschrieben' : `Prüfung fehlgeschlagen (Wert ${now})` });
    if (now !== value) throw new Error(`Prüfung: Wert ist ${now} statt ${value}. Unter „Meine Änderungen“ zurücksetzen.`);
    return { old, value };
  }

  // Lange Anpassung (experimentell): nur speichern, wenn Lesen und Test exakt passen
  async writeLong(mod, channel, expect, value, { login, journal = true, vin } = {}) {
    this.guard(mod);
    if (expect.length !== value.length) throw new Error('Alter und neuer Wert müssen gleich lang sein.');
    await this.requireStill();
    this.say(`Lese Kanal ${channel} (lange Anpassung) …`);
    const a = await this.adaptSession(mod, channel, { long: true, login });
    const at = (r, v, i) => v.every((b, k) => r[i + k] === b);
    const spots = (r, v) => r.map((_, i) => i).filter(i => i >= 4 && i + v.length <= r.length && at(r, v, i));
    let entry, saving = false, saved = false, spot;
    try {
      const r1 = await a.read();
      if (!spots(r1, expect).length) {
        if (spots(r1, value).length) { await a.exit(); return { unchanged: true, raw: r1 }; }
        throw new Error(`Der aktuelle Wert passt nicht zum erwarteten Wert ${hex(expect)} (gelesen: ${hex(r1.slice(4))}). Nichts geändert.`);
      }
      const { wsc } = await this.kwpIdent(a.link);
      if (!wsc) throw new Error('Werkstattcode nicht lesbar – Speichern nicht möglich. Nichts geändert.');
      if (journal) entry = this.journal.add({ type: 'longadapt', mod: pickMod(mod), channel, before: expect, after: value, raw: r1, login, vin });
      this.say(`Alter Wert gesichert. Teste ${hex(value)} …`);
      await a.link.request([0x31, 0xB9, ...a.sel, ...value]);
      const r2 = await a.read();
      spot = spots(r1, expect).find(i => { const w = r1.slice(); w.splice(i, value.length, ...value); return hex(w) === hex(r2); });
      if (spot === undefined) throw new Error(`Der Test ergab etwas anderes als erwartet (${hex(r2.slice(4))}). Nichts gespeichert.`);
      this.say('Test passt. Speichere …');
      saving = true;
      await a.link.request([0x31, 0xBB, ...a.sel, ...value, ...wsc], { save: true });
      saved = true;
      if (entry) this.journal.update(entry.id, { status: 'gespeichert, Prüfung offen' });
      await a.exit().catch(() => {});
    } catch (e) {
      if (entry && !saved) this.journal.update(entry.id, { status: failStatus(e, saving) });
      throw e;
    } finally { await a.link.close(); }
    this.say('Prüfe den gespeicherten Wert …');
    const r3 = (await this.readAdapt(mod, channel, { login, long: true })).raw;
    const good = at(r3, value, spot);
    if (entry) this.journal.update(entry.id, { status: good ? 'geschrieben' : 'Prüfung fehlgeschlagen' });
    if (!good) throw new Error(`Prüfung: gelesen ${hex(r3.slice(4))}. Unter „Meine Änderungen“ zurücksetzen.`);
    return { raw: r3 };
  }

  async writeCoding(mod, code, { login, journal = true, vin } = {}) {
    this.guard(mod);
    if (!Number.isInteger(code) || code < 0 || code > 0x7FFFFF) throw new Error('Codierung muss zwischen 0 und 8388607 liegen.');
    await this.requireStill();
    this.say('Lese aktuelle Codierung …');
    const link = this.link(mod);
    let entry, sent = false, old;
    try {
      await link.open();
      await link.request([0x10, 0x89]);
      if (login != null) await this.vagLogin(link, login);
      const id = await this.kwpIdent(link);
      if (id.codingLen !== 3) throw new Error(id.codingLen ? 'Dieses Steuergerät hat eine lange Codierung. Die ändert die App noch nicht (nur lesen und sichern).' : 'Codierung nicht lesbar.');
      old = id.coding;
      if (old === code) return { unchanged: true, old, code };
      const raw = ((id.codingRaw[0] & 0x80) << 16) | code;
      const record = [...id.wsc, ...id.swRaw, 0x03, (raw >> 16) & 255, (raw >> 8) & 255, raw & 255];
      if (journal) entry = this.journal.add({ type: 'coding', mod: pickMod(mod), before: old, after: code, login, vin });
      this.say(`Alte Codierung ${String(old).padStart(7, '0')} gesichert. Schreibe ${String(code).padStart(7, '0')} …`);
      sent = true;
      await link.request([0x3B, 0x9A, ...record]);
      if (entry) this.journal.update(entry.id, { status: 'gespeichert, Prüfung offen' });
    } catch (e) {
      if (entry) this.journal.update(entry.id, { status: failStatus(e, sent) });
      throw e;
    } finally { await link.close(); }
    await this.wait(3000); // manche Steuergeräte starten nach dem Codieren neu
    this.say('Prüfe die neue Codierung …');
    const now = (await this.readKwpIdent(mod)).coding;
    if (entry) this.journal.update(entry.id, { status: now === code ? 'geschrieben' : `Prüfung fehlgeschlagen (${now})` });
    if (now !== code) throw new Error(`Prüfung: Codierung ist ${now} statt ${code}. Unter „Meine Änderungen“ zurücksetzen.`);
    return { old, code };
  }

  // ---------- UDS: Daten lesen, sichern, schreiben ----------
  async udsLogin(link, level, code) {
    const r = await link.request([0x27, level]);
    const seed = r.slice(2);
    if (seed.every(b => b === 0)) return;
    if (seed.length > 4) throw new Error('Dieses Steuergerät nutzt ein geheimes Herstellerverfahren. Ohne Herstellerschlüssel geht hier nichts.');
    let n = seed.reduce((v, b) => v * 256 + b, 0);
    n = (n + code) % 2 ** (8 * seed.length);
    const key = seed.map((_, i) => Math.floor(n / 2 ** (8 * (seed.length - 1 - i))) % 256);
    await link.request([0x27, level + 1, ...key]);
  }
  async readDid(mod, did) {
    const link = this.link(mod);
    try { await link.open(); return (await link.request([0x22, did >> 8, did & 255])).slice(3); }
    finally { await link.close(); }
  }
  async writeDid(mod, did, data, { level, code = 0, journal = true, vin } = {}) {
    this.guard(mod);
    if (this.link(mod).kwp) throw new Error('Das ist ein KWP-Steuergerät – dort gibt es keine UDS-Kennungen.');
    await this.requireStill();
    const link = this.link(mod), hi = did >> 8, lo = did & 255;
    let entry, sent = false, old;
    try {
      await link.open();
      await link.request([0x10, 0x03]);
      this.say(`Sichere ${h2(hi)}${h2(lo)} …`);
      old = (await link.request([0x22, hi, lo])).slice(3);
      if (old.length !== data.length) throw new Error(`Länge passt nicht: Steuergerät hat ${old.length} Byte, neu sind ${data.length}. Nichts geändert.`);
      if (hex(old) === hex(data)) return { unchanged: true, old };
      if (journal) entry = this.journal.add({ type: 'did', mod: pickMod(mod), did, before: old, after: data, level, login: level ? code : undefined, vin });
      if (level) { this.say('Login …'); await this.udsLogin(link, level, code); }
      this.say('Schreibe …');
      sent = true;
      await link.request([0x2E, hi, lo, ...data], { slow: true });
      const now = (await link.request([0x22, hi, lo])).slice(3);
      const good = hex(now) === hex(data);
      if (entry) this.journal.update(entry.id, { status: good ? 'geschrieben' : 'Prüfung fehlgeschlagen' });
      await link.request([0x10, 0x01]).catch(() => {});
      if (!good) throw new Error('Prüfung: gelesener Wert weicht ab. Unter „Meine Änderungen“ zurücksetzen.');
      return { old };
    } catch (e) {
      if (entry) {
        const cur = this.journal.all().find(x => x.id === entry.id);
        if (cur.status === 'läuft') this.journal.update(entry.id, { status: failStatus(e, sent) });
      }
      throw e;
    } finally { await link.close(); }
  }

  async resetModule(mod) {
    this.guard(mod);
    await this.requireStill();
    const link = this.link(mod);
    this.say(`Starte ${mod.name} neu …`);
    try {
      await link.open();
      if (link.kwp) { await link.request([0x10, 0x89]); await link.request([0x11, 0x01]); }
      else { await link.request([0x10, 0x03]); await link.request([0x11, 0x03]).catch(e => { if (!(e instanceof Nrc)) throw e; return link.request([0x11, 0x01]); }); }
    } finally { await link.close(); }
  }

  // Expertenkonsole: Anfragen nacheinander; Schreibdienste nur nach erfolgreicher Sicherung
  async raw(mod, requests, { journal = true, vin, onReply = () => {} } = {}) {
    const writes = requests.filter(r => [0x11, 0x2E, 0x2F, 0x30, 0x3B].includes(r[0]) || (r[0] === 0x31 && r[1] !== 0xBA));
    requests.forEach(r => checkRequest(r, mod));
    if (writes.length) await this.requireStill();
    const link = this.link(mod), replies = [];
    try {
      await link.open();
      for (const req of requests) {
        this.check();
        let entry;
        if (req[0] === 0x2E) {
          const old = (await link.request([0x22, req[1], req[2]])).slice(3);
          if (journal) entry = this.journal.add({ type: 'did', mod: pickMod(mod), did: (req[1] << 8) | req[2], before: old, after: req.slice(3), vin });
        } else if (req[0] === 0x3B && req[1] === 0x9A) {
          const id = await this.kwpIdent(link);
          if (id.codingLen !== 3) throw new Error('Codierung nicht sicherbar – nicht geschrieben.');
          if (journal) entry = this.journal.add({ type: 'coding', mod: pickMod(mod), before: id.coding, after: null, vin });
        } else if (req[0] === 0x3B) {
          const old = (await link.request([0x21, req[1]])).slice(2);
          if (journal) entry = this.journal.add({ type: 'local', mod: pickMod(mod), lid: req[1], before: old, after: req.slice(2), vin });
        }
        try {
          const r = await link.request(req, { slow: true });
          replies.push(hex(r)); onReply(req, hex(r));
          if (entry) this.journal.update(entry.id, { status: 'geschrieben' });
        } catch (e) {
          if (entry) this.journal.update(entry.id, { status: e instanceof Nrc ? 'abgelehnt, nichts geändert' : 'unklar – bitte prüfen' });
          throw e;
        }
      }
    } finally { await link.close(); }
    return replies;
  }

  // Eine Änderung aus dem Protokoll zurücknehmen
  async undo(entry, { vin } = {}) {
    if (entry.vin && vin && entry.vin !== vin) throw new Blocked(`Diese Änderung gehört zu einem anderen Fahrzeug (FIN …${entry.vin.slice(-6)}).`);
    const o = { login: entry.login, journal: false, vin };
    if (entry.type === 'adapt') await this.writeAdapt(entry.mod, entry.channel, entry.before, o);
    else if (entry.type === 'longadapt') await this.writeLong(entry.mod, entry.channel, entry.after, entry.before, o);
    else if (entry.type === 'coding') await this.writeCoding(entry.mod, entry.before, o);
    else if (entry.type === 'did') await this.writeDid(entry.mod, entry.did, entry.before, { level: entry.level, code: entry.login, journal: false });
    else if (entry.type === 'local') await this.raw(entry.mod, [[0x3B, entry.lid, ...entry.before]], { journal: false });
    else throw new Error('Unbekannter Eintrag.');
    this.journal.update(entry.id, { status: 'zurückgesetzt' });
  }
}

const api = { Diag, Journal, Aborted, NoAnswer, Blocked, Nrc, checkRequest, isSafetyModule, rawFrames, parseKwpIdent, parseKwpDtcs, parseUdsDtcs, hexOf: hex };
if (typeof module !== 'undefined') module.exports = api;
else Object.assign(window, api);
})();
