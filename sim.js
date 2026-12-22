'use strict';
// Virtueller ELM327 mit virtuellen Autos – für den Demo-Modus und die Tests.
// Erfundene Werte. Die Simulation zeigt, dass die App in sich stimmt, nicht dass ein echtes Auto so antwortet.
(() => {
const h2 = n => n.toString(16).toUpperCase().padStart(2, '0');
const h3 = n => n.toString(16).toUpperCase().padStart(3, '0');
const hexs = a => a.map(h2).join('');
const unhex = s => (s.match(/../g) || []).map(x => parseInt(x, 16));
const str = (s, n = s.length) => [...s.padEnd(n, ' ').slice(0, n)].map(c => c.charCodeAt(0));
const u16 = v => [(v >> 8) & 255, v & 255];
const u24 = v => [(v >> 16) & 255, (v >> 8) & 255, v & 255];
const u32 = v => [(v >>> 24) & 255, ...u24(v)];
const neg = (sid, nrc) => [0x7F, sid, nrc];

// ---------- Steuergeräte ----------
function wrap(m) { // "Antwort folgt" (7F xx 78) vor der eigentlichen Antwort, wenn eingestellt
  m.quirks = m.quirks || {};
  m.reply = req => {
    const out = [], r = m.handle(req);
    if (r && m.quirks.pending?.includes(req[0])) out.push(neg(req[0], 0x78));
    if (r) out.push(r);
    return out;
  };
  return m;
}

function uds(cfg) {
  const m = { session: 1, unlocked: false, dtcs: [], writable: {}, ...cfg };
  m.dids = { ...cfg.dids };
  m.handle = req => {
    const [sid, a, b] = req;
    if (sid === 0x10) { m.session = a; m.unlocked = false; return [0x50, a, 0, 0x32, 1, 0xF4]; }
    if (sid === 0x3E) return a & 0x80 ? null : [0x7E, 0];
    if (sid === 0x11) { m.session = 1; m.unlocked = false; return [0x51, a]; }
    if (sid === 0x19) return a === 2 ? [0x59, 2, 0xFF, ...m.dtcs.flat()] : neg(sid, 0x12);
    if (sid === 0x14) {
      if (m.quirks.clearNeedsSession && m.session !== 3) return neg(sid, 0x22);
      m.dtcs = [];
      return [0x54];
    }
    if (sid === 0x22) { const did = (a << 8) | b; return did in m.dids ? [0x62, a, b, ...m.dids[did]] : neg(sid, 0x31); }
    if (sid === 0x27) {
      if (a & 1) { m.seed = m.seedBytes || [0x12, 0x34, 0x56]; return [0x67, a, ...m.seed]; }
      const good = m.key && m.key(m.seed);
      if (good && hexs(good) === hexs(req.slice(2))) { m.unlocked = true; return [0x67, a]; }
      return neg(sid, 0x35);
    }
    if (sid === 0x2E) {
      const did = (a << 8) | b, data = req.slice(3), w = m.writable[did];
      if (!w) return neg(sid, 0x31);
      if (m.session !== 3) return neg(sid, 0x7F);
      if (w.secured && !m.unlocked) return neg(sid, 0x33);
      if (data.length !== m.dids[did].length) return neg(sid, 0x13);
      if (!m.quirks.noStore) m.dids[did] = data;
      return [0x6E, a, b];
    }
    return neg(sid, 0x11);
  };
  return wrap(m);
}

// KWP2000: VW (Anpassung, Codierung, Login) und Renault (21 80, 17 FF 00)
function kwp(cfg) {
  const m = { dtcs: [], wsc: [0, 0, 0, 0x30, 0x39, 0x01], sw: '0001', coding: 0, login: null, protected: [], ...cfg };
  m.shorts = cfg.shorts && { ...cfg.shorts };
  m.longs = cfg.longs && Object.fromEntries(Object.entries(cfg.longs).map(([k, v]) => [k, v.slice()]));
  const list = () => [m.dtcs.length, ...m.dtcs.flatMap(([num, st]) => [...u16(num), st])];
  m.handle = req => {
    const [sid, a, b, c] = req;
    if (sid === 0x10) { m.unlocked = false; return [0x50, a]; }
    if (sid === 0x3E) return [0x7E];
    if (sid === 0x11) return [0x51, a];
    if (sid === 0x22 && m.dids) { const did = (a << 8) | b; return did in m.dids ? [0x62, a, b, ...m.dids[did]] : neg(sid, 0x31); }
    if (sid === 0x1A && !m.renault) {
      if (a === 0x9B) return [0x5A, 0x9B, ...str(m.part, 12), ...str(m.sw, 4),
        ...(m.longCoding ? [m.longCoding.length, 0, 0, 0] : [3, ...u24(m.coding)]), ...m.wsc, ...str(m.system, 20)];
      if (a === 0x9A && m.longCoding) return [0x5A, 0x9A, ...m.longCoding];
      return neg(sid, 0x31);
    }
    if (sid === 0x18) return [0x58, ...list()];
    if (sid === 0x17) return m.renault ? [0x57, ...list()] : neg(sid, 0x11);
    if (sid === 0x14) { m.dtcs = []; return [0x54, 0xFF, 0]; }
    if (sid === 0x21) {
      if (a === 0x80 && m.renault) return [0x61, 0x80, ...str(m.part, 12)];
      return m.locals?.[a] ? [0x61, a, ...m.locals[a]] : neg(sid, 0x31);
    }
    if (sid === 0x27 && m.login != null) {
      if (a === 3) { m.seed = 0xA1B2C3D4; return [0x67, 3, ...u32(m.seed)]; }
      if (a === 4 && hexs(req.slice(2)) === hexs(u32((m.seed + m.login) >>> 0))) { m.unlocked = true; return [0x67, 4, 0x34]; }
      return neg(sid, 0x35);
    }
    if (sid === 0x3B) {
      if (a === 0x9A) {
        if (m.longCoding || hexs(req.slice(8, 12)) !== hexs(str(m.sw, 4)) || req[12] !== 3 || req.length !== 16) return neg(sid, 0x31);
        if (!m.quirks.noStore) { m.wsc = req.slice(2, 8); m.coding = (req[13] << 16) | (req[14] << 8) | req[15]; }
        return [0x7B, 0x9A];
      }
      if (!m.locals?.[a]) return neg(sid, 0x31);
      m.locals[a] = req.slice(2);
      return [0x7B, a];
    }
    if (sid === 0x31 && (m.shorts || m.longs)) {
      if (a === 0xB8 && b === 0) return [0x71, 0xB8, 0, 0];
      if (a === 0xB8 && b === 1) {
        if (!(c === 3 ? m.shorts : c === 0x0A ? m.longs : null)) return neg(sid, 0x12);
        m.mode = c; m.sel = null; m.test = null;
        return [0x71, 0xB8, 1, c];
      }
      if (b !== 1 || c !== m.mode) return neg(sid, 0x24);
      const short = m.mode === 3, store = short ? m.shorts : m.longs, arg = req.slice(4);
      const len = ch => (short ? 2 : store[ch].length);
      if (a === 0xB9) {
        if (m.sel != null && arg.length === len(m.sel) && !m.quirks.testSelects) { m.test = arg; return [0x71, 0xB9, 1, c]; }
        if (arg.length === 1 && arg[0] in store) { m.sel = arg[0]; m.test = null; return [0x71, 0xB9, 1, c]; }
        return neg(sid, 0x31);
      }
      if (m.sel == null) return neg(sid, 0x24);
      if (a === 0xBA) {
        const cur = m.test || (short ? u16(store[m.sel]) : store[m.sel]);
        if (short) return [0x71, 0xBA, 1, 3, 0, 3, ...cur];
        return [0x71, 0xBA, 1, 0x0A, 0, cur.length, ...cur, ...(m.quirks.longExtra || [])];
      }
      if (a === 0xBB) {
        const val = arg.slice(0, len(m.sel)), wsc = arg.slice(len(m.sel));
        if (wsc.length !== 6) return neg(sid, 0x13);
        if (m.protected.includes(m.sel) && !m.unlocked) return neg(sid, 0x33);
        if (!m.quirks.noStore) store[m.sel] = short ? (val[0] << 8) | val[1] : val;
        m.test = null;
        return [0x71, 0xBB, 1, c];
      }
      return neg(sid, 0x12);
    }
    if (sid === 0x32 && a === 0xB8) { m.sel = null; m.test = null; return [0x72, 0xB8, b, c]; }
    return neg(sid, 0x11);
  };
  return wrap(m);
}

// ---------- Autos ----------
const dtc = (code, ftb = 0, status = 0x09) => {
  const t = 'PCBU'.indexOf(code[0]), n = parseInt(code.slice(1), 16);
  return [(t << 6) | (n >> 8), n & 255, ftb, status];
};
const obdCode = code => dtc(code).slice(0, 2);
const ident = (part, sw, system, vin) => ({ 0xF187: str(part), 0xF189: str(sw), 0xF197: str(system), 0xF190: str(vin), 0xF18C: str('SIM0001') });
const temp10 = c => u16(Math.round((c + 273.1) * 10));

function t6() {
  const vin = 'WV1ZZZ7HZHH123456';
  return {
    key: 't6', name: 'VW T6 2.0 TDI (Demo)', vin, diesel: true,
    obd: { dtcs: { 3: [obdCode('P0401')], 7: [obdCode('P2002')], 10: [obdCode('P0401')] }, mil: true, km: 182345 },
    iso: {
      0x7E0: uds({ resp: 0x7E8, dids: { ...ident('04L906021', '9971', 'R4 2,0l TDI', vin), 0x11BD: temp10(84), 0x11BC: u16(10500), 0x114E: u16(1420), 0x1156: u32(312500), 0x11B2: temp10(310), 0x1153: u16(35), 0x295A: u24(182345) }, dtcs: [dtc('P0401', 0, 0x09)] }),
      0x7E1: uds({ resp: 0x7E9, dids: { ...ident('0BH927711', '4912', 'DQ500', vin), 0x2104: [112], 0x102B: [68], 0x102C: [71] } })
    },
    tp: {
      0x03: kwp({ part: '7E0614517', system: 'ESP MK60EC1', coding: 0x0012AB, dtcs: [[283, 0x23]] }),
      0x08: kwp({ part: '7E0907040', system: 'Climatronic', coding: 0x000041 }),
      0x09: kwp({ part: '7E0937089', system: 'BCM PQ35 H37', longCoding: unhex('10AA42860F2100418C20004700000000'), shorts: { 3: 0, 4: 0, 6: 0 } }),
      0x15: kwp({ part: '7E0959655', system: 'Airbag VW8', coding: 0x003011 }),
      0x17: kwp({ part: '7E0920870', system: 'KOMBIINSTRUMENT', coding: 0x001501, shorts: { 2: 30, 40: 18234 } }),
      0x19: kwp({ part: '7H0907530', system: 'J533__Gateway', coding: 0x000006, login: 20103, protected: [13], longs: { 13: [0x00, 0x20, 0x00] }, quirks: { pending: [0x18] } }),
      0x42: kwp({ part: '7E0959701', system: 'TUER-STG FAHRER', coding: 0x000220 }),
      0x46: kwp({ part: '7E0959433', system: 'KSG PQ35', coding: 0x000123, shorts: { 3: 0, 6: 0 } }),
      0x61: kwp({ part: '7E0915181', system: 'BATTERIEREGELUNG', coding: 0, longs: { 15: [0x10] } })
    }
  };
}

function ford() {
  const vin = 'WF0NXXGCHNJA12345';
  const id = (part, extra) => ({ 0xF187: str(part), 0xF190: str(vin), 0xF188: str(part), 0xDD01: u24(98765), ...extra });
  return {
    key: 'ford', name: 'Ford Focus (Demo)', vin, diesel: false,
    obd: { dtcs: { 3: [obdCode('P0299')], 7: [], 10: [] }, mil: true, km: 98765 },
    iso: {
      0x7E0: uds({ resp: 0x7E8, dids: id('GV61-12A650', { 0x1310: u16(13200), 0x0415: u16(320), 0x054B: [46], 0x054C: [3], 0x0579: u16(0) }), dtcs: [dtc('P0299', 0, 0x2F)] }),
      0x720: uds({ resp: 0x728, dids: id('JM5T-10849', { 0x404C: u24(987650) }) }),
      0x726: uds({ resp: 0x72E, dids: id('BV6T-14A073', { 0x4028: [74], 0x402A: [128], 0x4029: [57], 0x2813: u16(667), 0x2814: u16(667), 0x2815: u16(725), 0x2816: u16(725), 0xDE00: unhex('1122334455'), 0xDE01: unhex('A0B0C0') }),
        writable: { 0xDE00: {}, 0xDE01: { secured: true } }, key: () => [0xDE, 0xAD, 0x01], dtcs: [dtc('B1479', 0x11, 0x08)] }),
      0x760: uds({ resp: 0x768, dids: id('BV61-2C405', {}), dtcs: [dtc('C1001', 0, 0x08)] }),
      0x737: uds({ resp: 0x73F, dids: id('BM5T-14B321', {}), dtcs: [dtc('B0001', 0x13, 0x09)] }),
      0x730: uds({ resp: 0x738, dids: id('BV61-3C529', {}) }),
      0x733: uds({ resp: 0x73B, dids: id('JM5T-18C612', {}), quirks: { clearNeedsSession: true }, dtcs: [dtc('B10AF', 0x14, 0x08)] })
    },
    tp: {}
  };
}

function citan() {
  const vin = 'WDF4156031K123456';
  return {
    key: 'citan', name: 'Mercedes Citan 111 CDI (Demo)', vin, diesel: true,
    obd: { dtcs: { 3: [], 7: [obdCode('P0087')], 10: [] }, mil: false, km: 121500 },
    iso: {
      // Werte wie in den Renault-Daten: Öl 84 °C, Ruß 6,5 g, 212 km seit Regeneration, 310 °C Abgas
      0x7E0: uds({ resp: 0x7E8, dids: { ...ident('A4156000000', '1201', 'K9K dCi', vin), 0x2007: u16(3570), 0x242C: u16(650), 0x24A9: u24(212), 0x2442: u16(3500), 0x2110: u24(8400), 0x2006: u24(121500) }, dtcs: [dtc('P0087', 0, 0x04)] }),
      0x745: kwp({ resp: 0x765, renault: true, part: '284B10001R', dtcs: [[0x9003, 0x60]], dids: { 0x6300: [...u16(333), ...u16(333), ...u16(347), ...u16(347)] } }),
      0x743: kwp({ resp: 0x763, renault: true, part: '248100002R', dids: { 0x0207: u24(121512) } }),
      0x740: uds({ resp: 0x760, dids: ident('A4159000000', '0101', 'ESP', vin) }),
      0x752: kwp({ resp: 0x772, renault: true, part: '985100003R' })
    },
    tp: {}
  };
}

const CARS = { t6, ford, citan };

// ---------- Beispielwerte aus der Messwert-Datenbank (erfunden), damit die Demo die Wertsuche zeigt ----------
const TARGET = { '°C': 72, V: 13.8, '%': 35, km: 1234, 'U/min': 820, 'km/h': 0, bar: 1.2, A: 4, Nm: 35, kPa: 101, l: 31, s: 120, h: 1500, mm: 3, ms: 2 };
function demoValues(car) {
  const data = typeof module !== 'undefined' ? require('./values-data.js') : window.VALUE_DATA;
  const key = { t6: 'vw-t6', citan: 'citan', ford: 'ford' }[car.key];
  (data?.sets[key] || []).forEach(([req, , svc, did, , , signals], n) => {
    const mod = car.iso[req], id = parseInt(did, 16);
    if (!mod) return;
    const store = svc === '21' ? (mod.locals = mod.locals || {}) : (mod.dids = mod.dids || {});
    const always = signals.some(sig => /^(Öltemperatur|Partikelfilter: Rußbeladung|Batteriespannung)$/.test(data.names[sig[0]]));
    if (id in store || (n % 3 && !always)) return; // nicht jedes Auto liefert alles
    const bytes = Array(Math.max(...signals.map(sig => Math.ceil((sig[3] + sig[4]) / 8)))).fill(0);
    for (const [, , unit, bix, len, o] of signals) {
      let raw = o.map || o.cv === 'offon' || o.cv === 'noyes' ? Number(Object.keys(o.map || { 0: 0 })[0]) || 0
        : Math.round(((TARGET[data.units[unit]] ?? 1) - (o.a ?? 0)) * (o.d ?? 1) / (o.m ?? 1));
      raw = Math.max(o.s ? -(2 ** (len - 1)) : 0, Math.min(2 ** (o.s ? len - 1 : len) - 1, raw));
      if (raw < 0) raw += 2 ** len;
      if (o.l) for (let i = 0; i < len / 8; i++) bytes[bix / 8 + i] = Math.floor(raw / 256 ** i) % 256;
      else for (let i = 0; i < len; i++) if (Math.floor(raw / 2 ** (len - 1 - i)) % 2) bytes[(bix + i) >> 3] |= 0x80 >> ((bix + i) & 7);
    }
    store[id] = bytes;
  });
}

// ---------- Standard-OBD ----------
function obdValue(car, pid) {
  const o = car.obd, on = car.running, t = (Date.now() - car.t0) / 1000;
  const speed = on ? Math.max(0, Math.round(35 + 45 * Math.sin(t / 7))) : 0;
  const rpm = !on ? 0 : speed < 1 ? 780 : Math.round(1150 + speed * 17);
  const v = {
    0x04: () => [on ? 40 + Math.round(speed / 2) : 0], 0x05: () => [on ? 128 : 122], 0x0B: () => [on ? 120 : 101],
    0x0C: () => u16(rpm * 4), 0x0D: () => [speed], 0x0F: () => [62], 0x10: () => u16(on ? Math.round((6 + speed * 0.55) * 100) : 0),
    0x11: () => [on ? 40 : 30], 0x1F: () => u16(on ? Math.round(t) : 0), 0x21: () => u16(o.mil ? 240 : 0), 0x2F: () => [150],
    0x30: () => [o.cleared ? 2 : 40], 0x31: () => u16(o.cleared ? 12 : 4200), 0x42: () => u16(Math.round(car.voltage() * 1000)),
    0x46: () => [52], 0x49: () => [on ? 60 : 0], 0x4D: () => u16(o.mil ? 310 : 0), 0x4E: () => u16(o.cleared ? 45 : 20000),
    0x5C: () => [124], 0x5E: () => u16(Math.round((on ? 0.8 + speed * 0.065 : 0) * 20)),
    0x33: () => [100], 0x59: () => u16(on ? 3200 : 0), 0x62: () => [125 + (on ? 20 + Math.round(speed / 3) : 0)], 0x63: () => u16(320),
    0xA6: () => u32(o.km * 10)
  };
  return v[pid] ? v[pid]() : null;
}
const PID_LIST = [0x01, 0x04, 0x05, 0x0B, 0x0C, 0x0D, 0x0F, 0x10, 0x11, 0x1F, 0x21, 0x2F, 0x30, 0x31, 0x33, 0x42, 0x46, 0x49, 0x4D, 0x4E, 0x59, 0x5C, 0x5E, 0x62, 0x63, 0xA6];
function bitmap(base, ids) {
  const out = [0, 0, 0, 0];
  for (let i = 1; i <= 32; i++) if (ids.includes(base + i) || (i === 32 && ids.some(x => x > base + 32))) out[(i - 1) >> 3] |= 0x80 >> ((i - 1) & 7);
  return out;
}
const MONS = [[0x01, 0x0B, 0x0A, 120, 0, 400], [0x21, 0x80, 0x24, 300, 0, 500], [0xA2, 0x0B, 0x24, 0, 0, 65535], [0xA2, 0x0C, 0x24, 0, 0, 65535], [0xB2, 0x80, 0x24, 900, 0, 800]];
function obdReply(car, req) {
  const [mode, pid] = req, o = car.obd;
  if (mode === 1) {
    if (pid % 0x20 === 0) return [0x41, pid, ...bitmap(pid, PID_LIST)];
    if (pid === 1) return [0x41, 1, o.mil ? 0x80 | o.dtcs[3].length : 0, car.diesel ? 0x0F : 0x07, 0xE3, o.cleared ? 0xE3 : 0x40];
    const v = obdValue(car, pid);
    return v && [0x41, pid, ...v];
  }
  if (mode === 2) {
    if (o.cleared || !o.dtcs[3].length) return null;
    if (pid === 2) return [0x42, 2, 0, ...o.dtcs[3][0]];
    const v = { 0x0C: u16(1850 * 4), 0x0D: [62], 0x05: [129], 0x04: [153] }[pid];
    return v && [0x42, pid, 0, ...v];
  }
  if (mode === 3 || mode === 7 || mode === 10) return [0x40 + mode, o.dtcs[mode].length, ...o.dtcs[mode].flat()];
  if (mode === 4) { o.dtcs[3] = []; o.dtcs[7] = []; o.mil = false; o.cleared = true; return [0x44]; }
  if (mode === 6) {
    if (pid % 0x20 === 0) return [0x46, pid, ...bitmap(pid, MONS.map(m => m[0]))];
    const rows = MONS.filter(m => m[0] === pid);
    return rows.length ? [0x46, ...rows.flatMap(([m, t, u, v, lo, hi]) => [m, t, u, ...u16(v), ...u16(lo), ...u16(hi)])] : null;
  }
  if (mode === 9 && pid === 2) return [0x49, 2, 1, ...str(car.vin)];
  return null;
}

// ---------- Adapter ----------
const isoFrames = data => {
  const pad = f => { while (f.length < 8) f.push(0xAA); return f; };
  if (data.length <= 7) return [pad([data.length, ...data])];
  const out = [[0x10 | (data.length >> 8), data.length & 255, ...data.slice(0, 6)]];
  for (let i = 6, n = 1; i < data.length; i += 7, n++) out.push(pad([0x20 | (n & 15), ...data.slice(i, i + 7)]));
  return out;
};

function tpChannel(mod, violate) {
  const ch = { open: false };
  let rx = [], out = [], later = [], txSeq = 0, rxSeq = 0, awaiting = null;
  const params = [0xA1, 0x0F, 0x8A, 0xFF, 0x4A, 0xFF];
  const enqueue = msgs => {
    for (const r of msgs) {
      const body = [...u16(r.length), ...r];
      for (let i = 0; i < body.length; i += 7) out.push({ data: body.slice(i, i + 7), last: i + 7 >= body.length });
    }
  };
  const pump = () => {
    const frames = [];
    let sent = 0;
    while (out.length && awaiting === null) {
      const f = out.shift();
      const kind = f.last ? 1 : ++sent % 15 === 0 ? 0 : 2;
      frames.push([(kind << 4) | txSeq, ...f.data]);
      txSeq = (txSeq + 1) & 15;
      if (kind <= 1) awaiting = txSeq;
    }
    return frames;
  };
  ch.on = d => {
    const op = d[0], kind = op >> 4;
    if (op === 0xA0) { ch.open = true; rx = []; out = []; later = []; txSeq = rxSeq = 0; awaiting = null; return [params]; }
    if (!ch.open) return [];
    if (op === 0xA3) { const r = [params]; if (later.length) { enqueue(later); later = []; r.push(...pump()); } return r; }
    if (op === 0xA8) { ch.open = false; return [[0xA8]]; }
    if (kind === 0xB || kind === 0x9) {
      if (awaiting === null || (op & 15) !== awaiting) violate('TP2.0: falsche oder unerwartete Bestätigung ' + h2(op));
      awaiting = null;
      return pump();
    }
    if (kind > 3) return [];
    if (awaiting !== null) violate('TP2.0: Bestätigung fehlt');
    if ((op & 15) !== rxSeq) { violate('TP2.0: falsche Reihenfolge ' + h2(op)); return []; }
    rxSeq = (rxSeq + 1) & 15;
    rx.push(...d.slice(1));
    const frames = kind <= 1 ? [[0xB0 | rxSeq]] : [];
    if (kind & 1) {
      const len = (rx[0] << 8) | rx[1], msg = rx.slice(2, 2 + len);
      if (msg.length !== len) violate('TP2.0: Länge stimmt nicht');
      rx = [];
      const replies = mod.reply(msg);
      if (replies.length > 1 && replies[0][2] === 0x78) { enqueue([replies[0]]); later = replies.slice(1); } else enqueue(replies);
      frames.push(...pump());
    }
    return frames;
  };
  return ch;
}

function simTransport(name = 't6', { delay = 0, version = 'ELM327 v1.5 (Simulator)', quirks = {} } = {}) {
  const car = typeof name === 'string' ? CARS[name]() : name;
  car.t0 = Date.now();
  car.running = !!car.running;
  demoValues(car);
  car.crank = () => { car.cranked = Date.now(); };
  car.voltage = () => {
    const dt = car.cranked ? Date.now() - car.cranked : Infinity;
    if (dt < 1200) return car.weakBattery ? 8.9 : 10.4;
    if (dt < 60000 || car.running) return 14.2;
    return 12.5;
  };
  let s, chans = {}, chan = null;
  const violations = [], sent = [];
  const violate = v => violations.push(v);
  const reset = () => { s = { caf: true, resp: true, v1: false, sh: null, cf: null, cm: null, fcsh: null, fcsd: null, fcsm: 0, cfc: true, long: null }; };
  reset();

  const visible = id => (s.cf != null || s.cm != null ? (id & (s.cm ?? 0x7FF)) === ((s.cf ?? 0) & (s.cm ?? 0x7FF)) : id >= 0x7E8 && id <= 0x7EF);
  const lines = frames => {
    if (!s.resp) return '';
    const l = frames.filter(f => visible(f.id)).map(f => h3(f.id) + hexs(f.data));
    return l.length ? l.join('\r') : 'NO DATA';
  };

  function at(c) {
    let m;
    if (c === 'Z') { reset(); chan = null; return version; }
    if (c === 'I') return version;
    if (/^SP[0-9A]/.test(c)) { if (s.pb) { s.v1 = false; s.pb = false; } return 'OK'; }
    if (/^(E0|L0|S0|H1|AT[012]|ST[0-9A-F]{2})$/.test(c)) return 'OK';
    if (c === 'DPN') return 'A6';
    if (c === 'AR') { s.cf = s.cm = null; return 'OK'; }
    if (c === 'RV') return car.voltage().toFixed(1) + 'V';
    if ((m = c.match(/^CFC([01])$/))) { s.cfc = m[1] === '1'; return 'OK'; }
    if ((m = c.match(/^CAF([01])$/))) { s.caf = m[1] === '1'; return 'OK'; }
    if ((m = c.match(/^R([01])$/))) { s.resp = m[1] === '1'; return 'OK'; }
    if ((m = c.match(/^V([01])$/))) { if (quirks.noV1) return '?'; s.v1 = m[1] === '1'; return 'OK'; }
    if (c === 'PBC001') { if (quirks.noPB) return '?'; s.pb = true; return 'OK'; }
    if (c === 'SPB') { if (!s.pb) return '?'; s.v1 = true; return 'OK'; }
    if ((m = c.match(/^SH([0-9A-F]{3}|[0-9A-F]{6})$/))) { s.sh = parseInt(m[1], 16); return 'OK'; }
    if ((m = c.match(/^CRA([0-9A-F]{3})?$/))) { if (quirks.noCRA && m[1]) return '?'; s.cf = m[1] ? parseInt(m[1], 16) : null; s.cm = m[1] ? 0x7FF : null; return 'OK'; }
    if ((m = c.match(/^CF([0-9A-F]{3})$/))) { s.cf = parseInt(m[1], 16); return 'OK'; }
    if ((m = c.match(/^CM([0-9A-F]{3})$/))) { s.cm = parseInt(m[1], 16); return 'OK'; }
    if ((m = c.match(/^FCSH([0-9A-F]{3})$/))) { if (quirks.noCRA) return '?'; s.fcsh = parseInt(m[1], 16); return 'OK'; }
    if ((m = c.match(/^FCSD([0-9A-F]{6})$/))) { s.fcsd = m[1]; return 'OK'; }
    if ((m = c.match(/^FCSM([012])$/))) { if (m[1] === '1' && (s.fcsh == null || !s.fcsd)) return '?'; s.fcsm = +m[1]; return 'OK'; }
    return '?';
  }

  function bus(d) {
    const sh = s.sh ?? 0x7DF;
    if (sh === 0x7DF) {
      if (!s.caf) return lines([]);
      const r = obdReply(car, d);
      return lines(r ? isoFrames(r).map(data => ({ id: 0x7E8, data })) : []);
    }
    if (sh === 0x200) {
      const mod = car.tp[d[0]];
      if (!mod || s.caf || !s.v1 || hexs(d.slice(1)) !== 'C00010000301') return lines([]);
      chan = chans[d[0]] = chans[d[0]] || tpChannel(mod, violate);
      return lines([{ id: 0x200 + d[0], data: [0, 0xD0, 0, 3, 0x40, 7, 1] }]);
    }
    if (sh === 0x740 && Object.keys(car.tp).length) {
      if (s.caf || !s.v1) { violate('TP2.0-Daten ohne Rohmodus'); return lines([]); }
      const out = chan ? chan.on(d) : [];
      // Ein ELM327 hält Pakete mit 1x am Anfang für "First Frames" und funkt dazwischen
      if (s.cfc && out.some(f => f[0] >> 4 === 1)) violate('Adapter sendet ungefragt Flow Control in die VW-Verbindung');
      return lines(out.map(data => ({ id: 0x300, data })));
    }
    const mod = car.iso[sh];
    if (!mod) return lines([]);
    let msg = d;
    if (!s.caf) {
      const type = d[0] >> 4;
      if (type === 1) {
        s.long = { len: ((d[0] & 15) << 8) | d[1], data: d.slice(2), n: 1 };
        return lines([{ id: mod.resp, data: [0x30, mod.quirks.blockSize || 0, 0, 0, 0, 0, 0, 0] }]);
      }
      if (type === 2) {
        const l = s.long;
        if (!l || (d[0] & 15) !== (l.n & 15)) { violate('ISO-TP: falsche Reihenfolge'); return lines([]); }
        l.data.push(...d.slice(1)); l.n++;
        if (l.data.length < l.len) {
          const bs = mod.quirks.blockSize || 0;
          return lines(bs && (l.n - 1) % bs === 0 ? [{ id: mod.resp, data: [0x30, bs, 0, 0, 0, 0, 0, 0] }] : []);
        }
        msg = l.data.slice(0, l.len);
        s.long = null;
      } else msg = d.slice(1, 1 + (d[0] & 15));
    } else if (d.length > 7) return '?';
    const fcOk = s.fcsm === 1 ? s.fcsh === sh : mod.resp === sh + 8;
    const frames = mod.reply(msg).flatMap(r => { const f = isoFrames(r); return (fcOk ? f : f.slice(0, 1)).map(data => ({ id: mod.resp, data })); });
    return lines(frames);
  }

  const t = {
    car, violations, sent,
    close() {},
    async write(text) {
      const c = text.replace(/\r/g, '').replace(/\s/g, '').toUpperCase();
      sent.push(c);
      let r;
      if (c.startsWith('AT')) r = at(c.slice(2));
      else if (/^([0-9A-F]{2})+$/.test(c)) r = bus(unhex(c));
      else r = '?';
      setTimeout(() => t.onData?.(r + '\r\r>'), delay);
    }
  };
  return t;
}

const api = { simTransport, SIM_CARS: CARS };
if (typeof module !== 'undefined') module.exports = api;
else Object.assign(window, api);
})();
