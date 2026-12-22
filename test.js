'use strict';
// node test.js – Parser, Fehlertexte und die komplette Steuergeräte-Schicht gegen simulierte Autos
const assert = require('assert');
const o = require('./obd.js');
const d = require('./diag.js');
const data = require('./data.js');
const { simTransport } = require('./sim.js');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const T = data.T6_STARTSTOP;
const tp = (addr, extra) => ({ ...data.VW_TP20.find(m => m.addr === addr), ...extra });
const iso = (list, req) => list.find(m => m.req === req);

async function setup(name, opts, carPatch) {
  const t = simTransport(name, opts);
  if (carPatch) carPatch(t.car);
  const elm = new o.Elm(t);
  await elm.init();
  const journal = new d.Journal();
  const diag = new d.Diag(elm, { journal, wait: async () => {} });
  return { t, car: t.car, elm, diag, journal };
}
const writes = t => t.sent.filter(c => /^[0-9A-F]+$/.test(c)).length;
const clean = t => assert.deepStrictEqual(t.violations, []);
const std = t => { // Adapter nach Steuergeräte-Zugriff wieder im Normalzustand
  const last = k => [...t.sent].reverse().find(c => c.startsWith(k));
  assert.strictEqual(last('ATCAF') || 'ATCAF1', 'ATCAF1');
  assert.strictEqual(last('ATCFC') || 'ATCFC1', 'ATCFC1');
  assert.strictEqual(last('ATSH') || 'ATSH7DF', 'ATSH7DF');
  assert.strictEqual(last('ATR') === 'ATRV' ? 'ATR1' : last('ATR') || 'ATR1', 'ATR1');
};

// ---------- Parser ----------
test('Standard-Codes aus CAN-, K-Line- und 29-Bit-Antworten', () => {
  assert.deepStrictEqual(o.parseDtcs('7E81008430303010420\r7E82101710000000000', 6, 3), ['P0301', 'P0420', 'P0171']);
  assert.deepStrictEqual(o.parseDtcs('7E804430103 01\r7E904430107 00', 6, 3), ['P0301', 'P0700']);
  assert.deepStrictEqual(o.parseDtcs('486B1043013300000000AA', 3, 3), ['P0133']);
  assert.deepStrictEqual(o.parseDtcs('18DAF11004430104 20', 7, 3), ['P0420']);
  assert.deepStrictEqual(o.parseDtcs('NO DATA', 6, 3), []);
  assert.strictEqual(o.dtcName(0xC1, 0x00), 'U0100');
  assert.strictEqual(o.parseVin('7E81014490201574442\r7E82144454D4F303030\r7E82230303030303031', 6).length, 17);
});

test('VIN erkennt T6, Citan und Ford', () => {
  assert.strictEqual(data.decodeVin('WV1ZZZ7HZHH123456').model, 'vw-t6');
  assert.strictEqual(data.decodeVin('WDF4156031K123456').model, 'mb-citan');
  assert.strictEqual(data.decodeVin('WF0NXXGCHNJA12345').brand, 'ford');
  assert.strictEqual(data.decodeVin('kurz'), null);
});

// ---------- Standard-OBD gegen den Simulator ----------
test('Standard-OBD: Verbinden, Codes, Freeze Frame, Monitore, Löschen', async () => {
  const { t, elm } = await setup('t6');
  assert.strictEqual(elm.proto, 6);
  assert.ok(elm.supported.has(0x0C) && elm.supported.has(0x5E) && elm.supported.has(0xA6));
  assert.deepStrictEqual(await elm.dtcs(3), ['P0401']);
  assert.deepStrictEqual(await elm.dtcs(7), ['P2002']);
  assert.deepStrictEqual(await elm.dtcs(10), ['P0401']);
  assert.strictEqual(o.parseVin(await elm.request('0902'), 6), 'WV1ZZZ7HZHH123456');
  assert.strictEqual((await elm.freeze()).code, 'P0401');
  const mon = await elm.mode6();
  assert.ok(mon.length >= 4);
  assert.ok(mon.some(m => !m.pass && m.name === 'Partikelfilter'));
  assert.strictEqual(await elm.voltage(), 12.5);
  await elm.clear();
  assert.deepStrictEqual(await elm.dtcs(3), []);
  clean(t);
});

// ---------- Steuergeräte lesen ----------
test('T6: alle Steuergeräte finden, per UDS und TP2.0', async () => {
  const { t, elm, diag } = await setup('t6');
  const found = await diag.run(() => diag.scan(data.moduleList('vw-t6', 'vw')));
  const names = found.map(f => f.mod.name);
  for (const n of ['Motor', 'Getriebe (DSG)', 'ABS/ESP (Bremsen)', 'Airbag', 'Diagnose-Gateway', 'Batterieregelung', 'Komfortsystem', 'Kombiinstrument'])
    assert.ok(names.includes(n), 'fehlt: ' + n + ' in ' + names);
  assert.strictEqual(names.filter(n => n === 'Motor').length, 1);
  assert.deepStrictEqual(found.filter(f => f.error).map(f => f.mod.name), []);
  const gw = found.find(f => f.mod.addr === 0x19);
  assert.strictEqual(gw.ident.part, '7H0907530');
  assert.strictEqual(gw.ident.system, 'J533__Gateway');
  const abs = found.find(f => f.mod.addr === 0x03);
  assert.strictEqual(abs.dtcs[0].num, 283);
  const motor = found.find(f => f.mod.req === 0x7E0);
  assert.strictEqual(motor.kind, 'uds');
  assert.strictEqual(motor.dtcs[0].code, 'P0401');
  assert.strictEqual(motor.ident.part, '04L906021');
  std(t); clean(t);
  assert.deepStrictEqual(await elm.dtcs(3), ['P0401']); // normale Abfragen gehen danach wieder
});

test('Ford und Citan: Steuergeräte, KWP-Rückfall, Fehler löschen', async () => {
  const f = await setup('ford');
  const fords = await f.diag.run(() => f.diag.scan(data.moduleList('ford', 'ford')));
  assert.strictEqual(fords.length, 7);
  assert.strictEqual(fords.find(x => x.mod.req === 0x737).dtcs[0].ftb, 0x13);
  const hvac = fords.find(x => x.mod.req === 0x733);
  await f.diag.run(() => f.diag.clearModule(hvac.mod)); // braucht erweiterte Sitzung
  assert.strictEqual(f.car.iso[0x733].dtcs.length, 0);
  std(f.t); clean(f.t);

  const c = await setup('citan');
  const list = await c.diag.run(() => c.diag.scan(data.moduleList('mb-citan', 'mercedes')));
  assert.strictEqual(list.length, 5);
  const uch = list.find(x => x.mod.req === 0x745);
  assert.strictEqual(uch.kind, 'kwp');
  assert.strictEqual(uch.dtcs[0].num, 0x9003);
  assert.strictEqual(uch.error, null);
  await c.diag.run(() => c.diag.clearModule(uch.mod));
  assert.strictEqual(c.car.iso[0x745].dtcs.length, 0);
  std(c.t); clean(c.t);
});

test('Tiefensuche findet unbekannte Steuergeräte', async () => {
  const c = await setup('citan');
  const found = await c.diag.run(() => c.diag.deepScan(data.moduleList('mb-citan', 'mercedes').filter(m => m.req !== 0x745)));
  assert.deepStrictEqual(found.map(f => [f.req, f.resp]), [[0x745, 0x765]]);
  std(c.t);
});

test('Datenforscher und lange Anfragen (ISO-TP selbst zerlegt)', async () => {
  const f = await setup('ford');
  const bcm = iso(data.FORD, 0x726);
  const hits = await f.diag.run(() => f.diag.explore(bcm, 0xDE00, 0xDE1F));
  assert.deepStrictEqual(hits.map(h => h.did), [0xDE00, 0xDE01]);
  // 12-Byte-Wert schreiben: braucht First/Consecutive Frames
  f.car.iso[0x726].dids[0xDE02] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  f.car.iso[0x726].writable[0xDE02] = {};
  f.car.iso[0x726].quirks.blockSize = 1;
  const neu = [12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
  await f.diag.run(() => f.diag.writeDid(bcm, 0xDE02, neu));
  assert.deepStrictEqual(f.car.iso[0x726].dids[0xDE02], neu);
  std(f.t); clean(f.t);
});

// ---------- Ändern und Zurücksetzen ----------
test('T6 Start-Stopp, Methode 1 (Gateway): ändern, prüfen, zurücksetzen', async () => {
  const { t, car, diag, journal } = await setup('t6');
  const m = T[0];
  await diag.run(() => diag.writeLong(m.mod, m.channel, m.factory, m.off, { login: m.login, vin: car.vin }));
  assert.deepStrictEqual(car.tp[0x19].longs[13], m.off);
  const e = journal.all()[0];
  assert.strictEqual(e.status, 'geschrieben');
  assert.deepStrictEqual([e.before, e.after, e.channel], [m.factory, m.off, 13]);
  await diag.run(() => diag.undo(e, { vin: car.vin }));
  assert.deepStrictEqual(car.tp[0x19].longs[13], m.factory);
  assert.strictEqual(journal.all()[0].status, 'zurückgesetzt');
  std(t); clean(t);
});

test('T6 Start-Stopp, Methode 2 (Batterieregelung)', async () => {
  const { car, diag } = await setup('t6');
  const m = T[1];
  await diag.run(() => diag.writeLong(m.mod, m.channel, m.factory, m.off, {}));
  assert.deepStrictEqual(car.tp[0x61].longs[15], [0x3D]);
  const again = await diag.run(() => diag.writeLong(m.mod, m.channel, m.factory, m.off, {}));
  assert.ok(again.unchanged);
});

test('Lange Anpassung speichert nichts, wenn etwas nicht passt', async () => {
  const m = T[0];
  // unerwarteter Ausgangswert
  let s = await setup('t6', {}, c => { c.tp[0x19].longs[13] = [0x11, 0x22, 0x33]; });
  await assert.rejects(s.diag.run(() => s.diag.writeLong(m.mod, m.channel, m.factory, m.off, { login: m.login })), /passt nicht/);
  assert.deepStrictEqual(s.car.tp[0x19].longs[13], [0x11, 0x22, 0x33]);
  assert.strictEqual(s.journal.all().length, 0);
  // Steuergerät deutet den Testwert anders (falsches Format)
  s = await setup('t6', {}, c => { c.tp[0x19].quirks.testSelects = true; });
  await assert.rejects(s.diag.run(() => s.diag.writeLong(m.mod, m.channel, m.factory, m.off, { login: m.login })));
  assert.deepStrictEqual(s.car.tp[0x19].longs[13], m.factory);
  assert.ok(!s.t.sent.some(c => c.includes('31BB')), 'darf nicht speichern');
  // Antwort enthält noch etwas anderes: Test ergibt trotzdem genau den Austausch
  s = await setup('t6', {}, c => { c.tp[0x19].quirks.longExtra = [0xAA, 0xBB]; });
  await s.diag.run(() => s.diag.writeLong(m.mod, m.channel, m.factory, m.off, { login: m.login }));
  assert.deepStrictEqual(s.car.tp[0x19].longs[13], m.off);
});

test('Falscher Login und fehlender Login ändern nichts', async () => {
  const m = T[0];
  for (const login of [11111, null]) {
    const s = await setup('t6');
    await assert.rejects(s.diag.run(() => s.diag.writeLong(m.mod, m.channel, m.factory, m.off, { login })), /Login|gesperrt/);
    assert.deepStrictEqual(s.car.tp[0x19].longs[13], m.factory);
    assert.ok(s.journal.all().every(e => /^(abgebrochen|abgelehnt)/.test(e.status)), s.journal.all().map(e => e.status).join());
    assert.strictEqual(s.journal.open().length, 0);
  }
});

test('Kurze Anpassung (Service) und Codierung mit Zurücksetzen', async () => {
  const { t, car, diag, journal } = await setup('t6');
  const cluster = tp(0x17);
  await diag.run(() => diag.writeAdapt(cluster, 2, 0, { vin: car.vin }));
  assert.strictEqual(car.tp[0x17].shorts[2], 0);
  const komfort = tp(0x46);
  await diag.run(() => diag.writeCoding(komfort, 0x000127, { vin: car.vin }));
  assert.strictEqual(car.tp[0x46].coding, 0x000127);
  for (const e of journal.all().reverse()) await diag.run(() => diag.undo(e, { vin: car.vin }));
  assert.strictEqual(car.tp[0x17].shorts[2], 30);
  assert.strictEqual(car.tp[0x46].coding, 0x000123);
  assert.ok(journal.all().every(e => e.status === 'zurückgesetzt'));
  std(t); clean(t);
});

test('Lange Codierung wird nur gelesen, nicht geschrieben', async () => {
  const { car, diag } = await setup('t6');
  const bcm = tp(0x09);
  const read = await diag.run(() => diag.readCodingRaw(bcm));
  assert.strictEqual(read.codingLen, 16);
  assert.strictEqual(read.long.length, 16);
  await assert.rejects(diag.run(() => diag.writeCoding(bcm, 5)), /lange Codierung/);
  assert.deepStrictEqual(car.tp[0x09].longCoding.length, 16);
});

test('Prüfung schlägt an, wenn das Steuergerät nicht speichert', async () => {
  const s = await setup('t6', {}, c => { c.tp[0x46].quirks.noStore = true; });
  await assert.rejects(s.diag.run(() => s.diag.writeCoding(tp(0x46), 7)), /Prüfung/);
  assert.ok(s.journal.all()[0].status.startsWith('Prüfung fehlgeschlagen'));
});

test('UDS-Wert schreiben, sichern, zurücksetzen; Schlüssel-geschützt bleibt unverändert', async () => {
  const f = await setup('ford');
  const bcm = iso(data.FORD, 0x726);
  await f.diag.run(() => f.diag.writeDid(bcm, 0xDE00, [9, 9, 9, 9, 9], { vin: f.car.vin }));
  assert.deepStrictEqual(f.car.iso[0x726].dids[0xDE00], [9, 9, 9, 9, 9]);
  await f.diag.run(() => f.diag.undo(f.journal.all()[0], { vin: f.car.vin }));
  assert.deepStrictEqual(f.car.iso[0x726].dids[0xDE00], [0x11, 0x22, 0x33, 0x44, 0x55]);
  await assert.rejects(f.diag.run(() => f.diag.writeDid(bcm, 0xDE01, [1, 2, 3], { level: 3, code: 1234 })), /Login-Code/);
  assert.deepStrictEqual(f.car.iso[0x726].dids[0xDE01], [0xA0, 0xB0, 0xC0]);
  await assert.rejects(f.diag.run(() => f.diag.writeDid(bcm, 0xDE00, [1])), /Länge/);
  std(f.t); clean(f.t);
});

// ---------- Schutzregeln ----------
test('Airbag, Bremsen, Lenkung: keine Änderungen', async () => {
  const s = await setup('t6');
  for (const addr of [0x03, 0x15, 0x44, 0x53]) {
    const before = writes(s.t);
    await assert.rejects(s.diag.run(() => s.diag.writeCoding(tp(addr), 1)), /ändert dort nichts/);
    assert.strictEqual(writes(s.t), before, 'es wurde etwas gesendet');
  }
  const f = await setup('ford');
  await assert.rejects(f.diag.run(() => f.diag.writeDid(iso(data.FORD, 0x737), 0xDD01, [0, 0, 1])), /ändert dort nichts/);
  await assert.rejects(f.diag.run(() => f.diag.raw(iso(data.FORD, 0x760), [[0x2E, 0xDD, 0x01, 0, 0, 1]])), /ändert dort nichts|nichts/);
  // unbekannte Geräte (Tiefensuche, eigene Adresse) sind nur lesbar
  assert.throws(() => d.checkRequest([0x2E, 1, 2, 3], { name: 'Unbekannt', unknown: true }), /Unbekanntes Steuergerät/);
  assert.ok(data.MERCEDES.filter(m => m.unknown).length > 25);
  // ein unbekanntes Gerät mit verräterischem Namen ist ebenfalls geschützt
  assert.ok(d.isSafetyModule({ name: 'Gerät 7', system: 'ESP MK100' }));
  assert.ok(!d.isSafetyModule({ name: 'Diagnose-Gateway' }));
});

test('Gesperrte Dienste: Flashen, Speicher, Routinen, Programmiersitzung', () => {
  const motor = data.VW_UDS[0];
  for (const req of [[0x34], [0x36, 1], [0x37], [0x3D, 0], [0x28, 3], [0x87], [0x10, 2], [0x10, 0x85], [0x31, 1, 0xFF, 0], [0x31, 0xC4], [0x31, 0xBB, 1, 3]])
    assert.throws(() => d.checkRequest(req, motor), d.Blocked, 'nicht gesperrt: ' + req);
  d.checkRequest([0x22, 0xF1, 0x90], motor);
  d.checkRequest([0x31, 0xBB, 1, 3, 0, 1], motor, true);
});

test('Kein Schreiben bei laufendem Motor', async () => {
  const s = await setup('t6', {}, c => { c.running = true; });
  await assert.rejects(s.diag.run(() => s.diag.writeCoding(tp(0x46), 7)), /Motor/);
  assert.strictEqual(s.car.tp[0x46].coding, 0x000123);
});

test('Zurücksetzen nur im selben Fahrzeug', async () => {
  const { car, diag, journal } = await setup('t6');
  await diag.run(() => diag.writeCoding(tp(0x46), 7, { vin: car.vin }));
  await assert.rejects(diag.run(() => diag.undo(journal.all()[0], { vin: 'WV1ZZZ7HZHH999999' })), /anderen Fahrzeug/);
  assert.strictEqual(car.tp[0x46].coding, 7);
});

test('Stopp bricht ab', async () => {
  const s = await setup('t6');
  const scan = s.diag.run(() => s.diag.scan(data.moduleList('vw-t6', 'vw'), () => s.diag.stop()));
  await assert.rejects(scan, d.Aborted);
  std(s.t);
});

test('Citan: Herstellerwerte und Kilometerstände aus Renault-Technik', async () => {
  const s = await setup('citan');
  const got = await s.diag.run(async () => {
    const out = [];
    for (const item of data.LIVE.citan) out.push([item.name, +item.dec(await s.diag.readDid(item.mod, item.did)).toFixed(2)]);
    for (const src of data.ODO.citan) out.push([src.name, src.dec(await s.diag.readDid(src.mod, src.did))]);
    return out;
  });
  assert.deepStrictEqual(Object.fromEntries(got), { 'Öltemperatur (berechnet)': 84, 'Rußmasse Partikelfilter': 6.5, 'km seit Regeneration': 212,
    'Abgas vor Partikelfilter': 310, 'Ölwechsel fällig in': 8400, 'Reifendruck vorne links': 2.5, 'Reifendruck vorne rechts': 2.5,
    'Reifendruck hinten links': 2.6, 'Reifendruck hinten rechts': 2.6, Kombiinstrument: 121512, 'Motorsteuergerät': 121500 });
  // Kein Wert vom Steuergerät darf nicht als Zahl erscheinen
  const oil = data.LIVE.citan[0], tyre = data.LIVE.citan[5];
  assert.ok(Number.isNaN(oil.dec([0xFF, 0xFF])) && Number.isNaN(tyre.dec([0, 0, 0, 0, 0, 0, 0, 0])));
  std(s.t); clean(s.t);
});

test('Adapter ohne ATV1 nutzt eigenes CAN-Protokoll und stellt danach zurück', async () => {
  const s = await setup('t6', { quirks: { noV1: true } });
  const r = await s.diag.run(() => s.diag.readModule(tp(0x19)));
  assert.strictEqual(r.error, null);
  assert.strictEqual(r.ident.part, '7H0907530');
  assert.ok(s.t.sent.includes('ATSPB') && s.t.sent.lastIndexOf('ATSP6') > s.t.sent.indexOf('ATSPB'));
  std(s.t); clean(s.t);
});

test('Adapter ohne VW-TP2.0 meldet das verständlich', async () => {
  const s = await setup('t6', { quirks: { noV1: true, noPB: true } });
  const r = await s.diag.run(() => s.diag.readModule(tp(0x19)));
  assert.match(r.error, /TP2\.0/);
  std(s.t);
});

test('Adapter-Check erkennt Nachbauten und stellt alles zurück', async () => {
  const good = await setup('t6');
  assert.deepStrictEqual(await good.diag.adapterCheck(), { modules: [], vw: [] });
  std(good.t);
  const clone = await setup('t6', { quirks: { noCRA: true, noV1: true, noPB: true } });
  assert.deepStrictEqual(await clone.diag.adapterCheck(), { modules: ['ATCRA7E8', 'ATFCSH7E0', 'ATFCSM1'], vw: ['ATV1'] });
  std(clone.t);
  assert.strictEqual((await clone.elm.dtcs(3)).length > 0, true);
});

test('Sicherungen exportieren und wieder einlesen', () => {
  const a = new d.Journal(), b = new d.Journal();
  a.add({ type: 'coding', before: 1, after: 2 });
  b.merge(JSON.parse(JSON.stringify(a.all())));
  b.merge(a.all());
  assert.strictEqual(b.all().length, 1);
  assert.throws(() => b.merge('x'), /Sicherungsdatei/);
});

// ---------- Messwert-Datenbank ----------
const V = require('./values.js');
const find = (set, id) => V.commands(set).flatMap(c => c.signals).find(s => s.id === id);

test('Datenbank: Umrechnung, Vorzeichen, Ein/Aus, ungültige Werte', () => {
  const battery = find('vw-t6', '710-222A07-0-16');
  assert.strictEqual(battery.name, 'Batteriespannung');
  assert.strictEqual(battery.unit, 'V');
  assert.strictEqual(V.decode(battery, [0x20, 0xD0]), 12.4); // 8400 / 1000 + 4
  assert.strictEqual(V.decode(battery, [0x00, 0x00]), null); // Rohwert 0 = kein Wert
  assert.strictEqual(V.decode(battery, [0x20]), null); // Antwort zu kurz
  const odo = find('vw-t6', '714-2202BD-48-24');
  assert.strictEqual(V.decode(odo, [0, 0, 0, 0, 0, 0, 0x02, 0xC8, 0x45]), 182341);
  assert.strictEqual(V.decode(odo, [0, 0, 0, 0, 0, 0, 0xFF, 0xFF, 0xFF]), null);
  const bit = { bix: 6, len: 1, opt: { cv: 'offon' } };
  assert.strictEqual(V.decode(bit, [0x02]), 'an');
  assert.strictEqual(V.decode(bit, [0x00]), 'aus');
  assert.strictEqual(V.decode({ bix: 0, len: 16, opt: { l: 1, s: 1 } }, [0xFE, 0xFF]), -2); // niederwertiges Byte zuerst
  assert.strictEqual(V.decode({ bix: 0, len: 8, opt: { cv: 'F', hi: 600 } }, [212]), 100);
  assert.strictEqual(V.decode({ bix: 0, len: 8, opt: { hi: 100 } }, [101]), null);
});

test('Datenbank: jede Marke hat Werte mit deutschen Namen, Fahrzeugwahl passt', () => {
  assert.strictEqual(V.setKey('vw-t6', 'vw'), 'vw-t6');
  assert.strictEqual(V.setKey('mb-citan', 'mercedes'), 'citan');
  assert.strictEqual(V.setKey('mb-vito', 'mercedes'), 'mercedes');
  assert.strictEqual(V.setKey('other', 'other'), null);
  for (const [set, min] of [['vw-t6', 450], ['vw', 500], ['citan', 250], ['ford', 350], ['mercedes', 20]]) {
    const cmds = V.commands(set), signals = cmds.flatMap(c => c.signals);
    assert.ok(signals.length >= min, `${set}: ${signals.length}`);
    assert.strictEqual(new Set(signals.map(s => s.id)).size, signals.length, set + ': doppelte Kennungen');
    assert.ok(signals.every(s => s.name && !/[?#]/.test(s.name)), set + ': Name unvollständig');
    for (const c of cmds) assert.ok([0x21, 0x22].includes(c.request[0]) && ['', '01', '03', '81', '89', 'C0'].includes(c.din), c.id);
    for (const c of cmds) d.checkRequest(c.request, c.mod);
  }
});

test('Wertsuche liest nur und überspringt stumme Steuergeräte', async () => {
  for (const [car, set] of [['t6', 'vw-t6'], ['citan', 'citan'], ['ford', 'ford']]) {
    const { t, diag } = await setup(car);
    const cmds = V.commands(set), found = [];
    t.sent.length = 0;
    await diag.run(() => diag.readValues(cmds, (c, data) => c.signals.forEach(s => { if (V.decode(s, data) != null) found.push(s); })));
    assert.ok(found.length > 40, `${car}: nur ${found.length}`);
    const requests = t.sent.filter(x => /^[0-9A-F]+$/.test(x));
    assert.ok(requests.every(x => /^(22[0-9A-F]{4}|21[0-9A-F]{2}|10(01|03|81|89|C0)|3E80)$/.test(x)), car + ': ' + requests.find(x => !/^(22|21|10|3E)/.test(x)));
    assert.ok(requests.length < cmds.length, `${car}: stumme Geräte nicht übersprungen (${requests.length}/${cmds.length})`);
    std(t); clean(t);
  }
});

// ---------- T6-Komfortschalter ----------
test('T6-Schalter (lange Codierung): Kanal setzen, prüfen, zurücksetzen, fremde Werte ablehnen', async () => {
  const bcm = data.T6_SWITCHES[0].mod;
  assert.deepStrictEqual(data.T6_SWITCHES.map(x => [x.mod.addr, x.channel]), [[9, 3], [9, 4], [9, 6]]);
  const { t, car, diag, journal } = await setup('t6');
  for (const { channel: ch } of data.T6_SWITCHES) {
    await diag.run(() => diag.writeAdapt(bcm, ch, 1, { vin: car.vin, expect: [0, 1] }));
    assert.strictEqual(car.tp[0x09].shorts[ch], 1);
  }
  for (const e of journal.all().reverse()) await diag.run(() => diag.undo(e, { vin: car.vin }));
  assert.deepStrictEqual(car.tp[0x09].shorts, { 3: 0, 4: 0, 6: 0 });
  std(t); clean(t);
  const other = await setup('t6', {}, c => { c.tp[0x09].shorts[3] = 35; });
  await assert.rejects(other.diag.run(() => other.diag.writeAdapt(bcm, 3, 1, { vin: other.car.vin, expect: [0, 1] })), /passt nicht/);
  assert.strictEqual(other.car.tp[0x09].shorts[3], 35);
  assert.ok(!other.t.sent.some(c => c.includes('31BB')), 'darf nicht speichern');
});

(async () => {
  let failed = 0;
  for (const { name, fn } of tests) {
    try { await fn(); console.log('✓ ' + name); }
    catch (e) { failed++; console.log('✗ ' + name + '\n  ' + (e.stack || e).toString().split('\n').slice(0, 6).join('\n  ')); }
  }
  console.log(failed ? `${failed} von ${tests.length} fehlgeschlagen` : `Alle ${tests.length} Tests ok`);
  process.exitCode = failed ? 1 : 0;
})();
