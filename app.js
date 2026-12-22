'use strict';
// Oberfläche. Protokoll: obd.js (Standard-OBD), diag.js (Steuergeräte), data.js (Markenwissen).
(() => {
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const h2 = n => n.toString(16).toUpperCase().padStart(2, '0');
const hx = a => a.map(h2).join(' ');
const asc = a => a.map(b => (b >= 32 && b < 127 ? String.fromCharCode(b) : '·')).join('');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fmt = (v, d = 1) => v == null || Number.isNaN(v) ? '–' : v.toLocaleString('de-DE', { maximumFractionDigits: d });
const list = (tag, items) => `<${tag}>${items.map(i => `<li>${esc(i)}</li>`).join('')}</${tag}>`;
const parseHex = s => { const c = s.replace(/[\s:]/g, ''); if (!/^([0-9a-fA-F]{2})+$/.test(c)) throw new Error(`„${s}“ ist kein Hex-Wert (z. B. 0A 1F).`); return c.match(/../g).map(h => parseInt(h, 16)); };
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const store = (() => {
  try { localStorage.setItem('obd-test', '1'); localStorage.removeItem('obd-test'); return localStorage; }
  catch { const m = {}; return { getItem: k => m[k] ?? null, setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; } }; }
})();

const PROTO = { 1: 'SAE J1850 PWM', 2: 'SAE J1850 VPW', 3: 'ISO 9141-2 (K-Line)', 4: 'KWP2000 (K-Line)', 5: 'KWP2000 (K-Line, schnell)', 6: 'CAN 11 Bit, 500 kBit/s', 7: 'CAN 29 Bit, 500 kBit/s', 8: 'CAN 11 Bit, 250 kBit/s', 9: 'CAN 29 Bit, 250 kBit/s' };
const BRAND_NAME = { vw: 'VW', ford: 'Ford', mercedes: 'Mercedes', other: '' };
const SEV = { 3: 'Sofort prüfen', 2: 'Bald prüfen', 1: 'Beobachten' };

const S = {
  elm: null, diag: null, transport: null, demo: null, journal: new Journal(store),
  vin: '', vehicle: 'other', brand: 'other', diesel: false,
  busy: null, liveOn: false, livePromise: null, values: {}, tiles: new Map(),
  modules: [], report: [], explore: null, rows: [], recording: false, trip: null, accel: null, regen: false, said: {}, voice: false,
  catalog: [], sig: new Map(), found: new Map(), pins: [], alarms: {}, history: {}, valKey: null, chart: null, audio: null, ready: null, check: null, stops: 0,
  log: [], raw: []
};

/* ================= Protokoll & Rückmeldungen ================= */
function say(text, cls = '') {
  S.log.push(`${new Date().toLocaleTimeString('de-DE')}  ${text}`);
  if (S.log.length > 600) S.log.shift();
  $('activity').textContent = text;
  $('activity').className = cls;
  if ($('logBox').open) $('log').textContent = S.log.join('\n');
}
function rawLog(s) {
  S.raw.push(/^(0902|22F190)/.test(s) ? s.split(' → ')[0] + ' → [FIN ausgeblendet]' : s); // FIN nie mitschreiben
  if (S.raw.length > 500) S.raw.shift();
}
const maskVin = t => (S.vin ? t.split(S.vin).join(S.vin.slice(0, 11) + '••••••') : t);

/* ================= Dialoge ================= */
function ask(html, ok = 'OK', { input } = {}) {
  const dlg = $('dlg');
  $('dlgBody').innerHTML = html + (input ? '<input id="dlgInput" inputmode="numeric">' : '');
  $('dlgOk').textContent = ok;
  return new Promise(resolve => {
    dlg.onclose = () => resolve(dlg.returnValue === 'yes' ? (input ? $('dlgInput').value : true) : false);
    dlg.returnValue = 'no';
    dlg.showModal();
  });
}
async function ackWrite() {
  if (store.getItem('obd-ack') === '1') return true;
  const yes = await ask(`<h2>Bevor du etwas änderst</h2>
    <p>Das Ändern von Steuergeräten ist <b>experimentell</b> und wurde noch nie an einem echten Auto getestet. Die App liest vorher den alten Wert, speichert ihn und prüft nach dem Schreiben.</p>
    <p>Im schlimmsten Fall muss eine Werkstatt ein Steuergerät neu codieren. Änderungen können Garantie und Betriebserlaubnis berühren.</p>`, 'Verstanden, auf eigenes Risiko');
  if (yes) store.setItem('obd-ack', '1');
  return yes;
}

/* ================= Verbindung ================= */
async function bleTransport() {
  if (!navigator.bluetooth) throw new Error(isIOS ? 'Safari kann kein Bluetooth. Öffne die Seite in der App „Bluefy“.' : 'Dieser Browser kann kein Bluetooth. Nimm Chrome oder Edge.');
  const services = [0xfff0, 0xffe0, 0x18f0, 'e7810a71-73ae-499d-8c15-faa9aef0c3f2', '49535343-fe7d-4ae5-8fa9-9fafd205e455'];
  const dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: services });
  say(`Verbinde mit ${dev.name || 'Adapter'} …`);
  const gatt = await dev.gatt.connect();
  for (const s of await gatt.getPrimaryServices()) {
    const cs = await s.getCharacteristics();
    const n = cs.find(c => c.properties.notify || c.properties.indicate);
    const w = cs.find(c => c.properties.write || c.properties.writeWithoutResponse);
    if (!n || !w) continue;
    const dec = new TextDecoder();
    const gone = () => lost(t);
    const t = {
      async write(str) {
        const data = new TextEncoder().encode(str);
        for (let i = 0; i < data.length; i += 20) {
          const part = data.slice(i, i + 20);
          if (w.properties.writeWithoutResponse && w.writeValueWithoutResponse) await w.writeValueWithoutResponse(part);
          else if (w.writeValueWithResponse) await w.writeValueWithResponse(part);
          else await w.writeValue(part);
        }
      },
      close() { dev.removeEventListener('gattserverdisconnected', gone); dev.gatt.disconnect(); }
    };
    await n.startNotifications();
    n.addEventListener('characteristicvaluechanged', e => t.onData?.(dec.decode(e.target.value)));
    dev.addEventListener('gattserverdisconnected', gone);
    return t;
  }
  gatt.disconnect();
  throw new Error('Kein passender Datenkanal. Ist es ein Bluetooth-LE-Adapter? (z. B. Vgate iCar Pro BLE)');
}

async function serialTransport() {
  if (!navigator.serial) throw new Error('Dieser Browser kann keine serielle Verbindung. Chrome oder Edge am PC verwenden.');
  const port = await navigator.serial.requestPort();
  for (const baudRate of [38400, 115200, 9600]) {
    await port.open({ baudRate });
    const reader = port.readable.getReader();
    let got = '';
    const t = {
      async write(s) { const w = port.writable.getWriter(); try { await w.write(new TextEncoder().encode(s)); } finally { w.releaseLock(); } },
      async close() { await reader.cancel().catch(() => {}); await done; await port.close().catch(() => {}); }
    };
    const done = (async () => {
      try {
        for (;;) { const { value, done: end } = await reader.read(); if (end) break; const s = new TextDecoder().decode(value); got += s; t.onData?.(s); }
      } catch (e) { say('Lesefehler: ' + e.message, 'err'); } finally { reader.releaseLock(); }
    })();
    await t.write('ATI\r');
    await sleep(1500);
    if (got.includes('>')) return t;
    await t.close();
  }
  throw new Error('Adapter antwortet nicht. Richtigen Port gewählt?');
}

function lost(transport) {
  if (S.transport !== transport) return;
  S.liveOn = false; S.diag?.stop();
  S.elm = S.diag = S.transport = null;
  renderConn();
  say('Verbindung getrennt.', 'err');
}

async function disconnect() {
  await stopLive();
  const t = S.transport;
  S.elm = S.diag = S.transport = S.demo = null;
  S.journal = new Journal(store);
  if (t) await t.close();
  renderConn(); renderJournal();
}

async function connect(make, label) {
  await op('Verbinden', async () => {
    await disconnect();
    say(`Verbinde mit ${label} …`);
    const transport = await make();
    const elm = new Elm(transport, rawLog);
    try { say('Suche das Fahrzeug … (bis zu 20 Sekunden)'); await elm.init(); }
    catch (e) { await transport.close(); throw e; }
    S.elm = elm; S.transport = transport; S.demo = transport.car || null;
    if (S.demo) { S.demo.running = $('demoRun').checked; S.journal = new Journal(); } // Demo speichert nichts
    S.diag = new Diag(elm, { say, journal: S.journal });
    S.vin = ''; S.diesel = false; S.values = {}; S.trip = null; S.modules = []; S.report = []; S.regen = S.cold = false; S.said = {}; S.rows = []; S.explore = null;
    S.history = {}; S.ready = S.check = null; $('checkOut').innerHTML = ''; $('coachGrid').innerHTML = $('measure').innerHTML = $('usedOut').innerHTML = $('expOut').innerHTML = $('conOut').textContent = '';
    $('quick').innerHTML = $('modules').innerHTML = '';
    try { S.vin = parseVin(await elm.request('0902', 10000), elm.proto); } catch (e) { say(e.message); }
    try { const r = await elm.pid(1); if (r.length) S.diesel = parseReadiness(r[0]).diesel; } catch (e) { say(e.message); }
    const found = decodeVin(S.vin);
    setVehicle((S.vin && store.getItem('veh-' + S.vin)) || found?.model || 'other');
    const volt = await elm.voltage().catch(() => null);
    const can = await S.diag.adapterCheck().catch(() => null);
    const limited = can && (can.modules.length || (S.brand === 'vw' && can.vw.length));
    const info = [
      ['FIN', S.vin || 'nicht gemeldet'], ['Erkannt', found?.brand ? `${BRAND_NAME[found.brand]}${found.year ? ', Baujahr ' + found.year : ''}` : 'unbekannt'],
      ['Antrieb', S.diesel ? 'Diesel' : 'Benzin'], ['Adapter', elm.info || '?'], ['Protokoll', PROTO[elm.proto] || elm.proto],
      ['Spannung', volt ? fmt(volt) + ' V' : '–'],
      ['Adapter-Check', !can ? (elm.proto < 6 ? 'nur Motor (kein CAN-Bus)' : 'nicht möglich')
        : can.modules.length ? `⚠ Nur Motor sicher. Für andere Steuergeräte fehlen: ${can.modules.join(', ')}`
          : S.brand === 'vw' && can.vw.length ? `⚠ VW-Komfortgeräte gehen nicht, es fehlen: ${can.vw.join(', ')}` : 'alle nötigen Befehle vorhanden']
    ];
    $('carInfo').innerHTML = info.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('');
    say(`Verbunden${S.demo ? ' (DEMO)' : ''}. ${found?.brand ? BRAND_NAME[found.brand] + ' erkannt.' : ''}`, 'ok');
    if (elm.proto < 6) say('Älteres Protokoll: Standard-Funktionen gehen, Steuergeräte-Zugriff braucht CAN-Bus.', 'err');
    else if (limited) say('Verbunden – aber dieser Adapter kann nicht alles. Siehe „Adapter-Check“.', 'err');
  }, { adapter: false });
  renderConn();
}

function renderConn() {
  const c = $('conn');
  c.textContent = S.elm ? (S.demo ? 'DEMO' : 'verbunden') : 'nicht verbunden';
  c.className = 'pill ' + (S.elm ? (S.demo ? 'demo' : 'on') : 'off');
  $('offBtn').hidden = !S.elm;
  $('carInfo').hidden = !S.elm; // Fahrzeugtyp bleibt auch ohne Adapter wählbar
  setBusy(!!S.busy);
}

function setVehicle(v) {
  S.vehicle = VEHICLES.some(x => x[0] === v && x[0] !== 'auto') ? v : 'other';
  S.brand = VEHICLES.find(x => x[0] === S.vehicle)[2];
  $('vehicle').value = S.vehicle;
  S.modules = []; $('modules').innerHTML = '';
  loadValues();
  renderCatalog(); renderT6(); renderSelects(); renderWeak(); renderService();
}

/* ================= Ablaufsteuerung: immer nur eine Sache am Adapter ================= */
function setBusy(b) {
  document.querySelectorAll('[data-need]').forEach(x => { x.disabled = b || !S.elm; });
  $('stop').hidden = !(b || S.liveOn);
}
async function op(label, fn, { adapter = true } = {}) {
  if (adapter && !S.elm) { say('Erst verbinden (Tab „Start“).', 'err'); return false; }
  if (S.busy) { say(`Bitte warten – „${S.busy}“ läuft noch.`, 'err'); return false; }
  S.busy = label; setBusy(true);
  try {
    await stopLive();
    if (S.diag) S.diag.abort = false;
    say(label + ' …');
    await fn();
    return true;
  } catch (e) {
    say(e instanceof Aborted ? 'Gestoppt.' : '⚠ ' + e.message, 'err');
    return false;
  } finally {
    S.busy = null; setBusy(false); renderJournal();
  }
}
const need = () => { if (!S.diag) throw new Error('Erst verbinden (Tab „Start“).'); return S.diag; };

/* ================= Fehlercodes ================= */
// Nur Schwachstellen, die zum gewählten Modell passen (beim Citan keine anderen Mercedes-Motoren)
const weakList = () => WEAK.filter(w => (w.vehicle ? w.vehicle === S.vehicle : w.brand === S.brand && S.vehicle !== 'mb-citan'));
const weakFor = code => weakList().filter(w => w.codes.split(',').some(c => {
  const [a, b] = c.trim().split('–');
  return b ? code >= a && code <= b : code === a;
}));
function codeCard(code, { kind, extra, brand = S.brand } = {}) {
  const x = explainCode(code, brand);
  const url = 'https://duckduckgo.com/?q=' + encodeURIComponent(`${code} ${BRAND_NAME[brand] || ''} Fehlercode Ursache`);
  const weak = weakFor(code).map(w => `<p class="tip">Bekannte Schwachstelle: <b>${esc(w.title)}</b> – ${esc(w.text)}</p>`).join('');
  return `<details><summary><span class="code">${esc(code)}</span> ${esc(x.title)} <span class="tag s${x.sev}">${SEV[x.sev]}</span>${kind ? `<span class="tag">${esc(kind)}</span>` : ''}</summary>
    ${extra ? `<p class="mut">${esc(extra)}</p>` : ''}${weak}
    <h3>Mögliche Ursachen</h3>${list('ul', x.causes)}<h3>So gehst du vor</h3>${list('ol', x.steps)}
    ${x.en ? `<p class="mut">Originaltext: ${esc(x.en)}</p>` : ''}
    <p><a href="${url}" target="_blank" rel="noopener">Im Web suchen</a></p></details>`;
}
const plainCard = (code, title, extra) => `<details><summary><span class="code">${esc(code)}</span> ${esc(title)}</summary><p class="mut">${esc(extra)}</p></details>`;

// Fehler eines Steuergeräts in lesbare Einträge umsetzen
function moduleCodes(info) {
  return info.dtcs.map(d => {
    if (info.kind === 'uds') {
      const st = udsStatus(d.status);
      return { code: d.code, title: explainCode(d.code, S.brand).title, html: codeCard(d.code, { kind: st[0], extra: [ftbText(d.ftb), st.join(', ')].filter(Boolean).join(' · ') }) };
    }
    if (S.brand === 'vw' && !info.mod.renault) {
      const v = vagDtc(d.num), st = kwpStatus(d.status);
      if (v.sae) return { code: v.code, title: explainCode(v.code, 'vw').title, html: codeCard(v.code, { kind: st[0], extra: `VAG-Nummer ${d.num} · ${st.join(', ')}` }) };
      const title = v.text || 'VAG-Fehlernummer – Text nicht hinterlegt';
      return { code: v.code, title, html: plainCard(v.code, title, st.join(', ')) };
    }
    const code = dtcName(d.num >> 8, d.num & 255), brand = info.mod.renault ? 'other' : S.brand;
    return { code, title: explainCode(code, brand).title, html: codeCard(code, { brand, extra: `Status ${h2(d.status)}` }) };
  });
}

function moduleCard(info, i) {
  const codes = moduleCodes(info);
  const id = [info.ident.part, info.ident.sw && 'SW ' + info.ident.sw, info.ident.system].filter(Boolean).join(' · ');
  const addr = info.mod.bus === 'tp20' ? `VW-Adresse ${h2(info.mod.addr)}` : `${info.mod.req.toString(16).toUpperCase()} → ${info.mod.resp.toString(16).toUpperCase()}`;
  const tag = info.error ? '<span class="tag s2">nicht lesbar</span>' : codes.length ? `<span class="tag s3">${codes.length} Fehler</span>` : '<span class="tag s1">keine Fehler</span>';
  return `<details class="card" ${codes.length ? 'open' : ''}><summary>${esc(info.mod.name)} ${tag}</summary>
    <p class="mut">${esc(id)}${id ? ' · ' : ''}${addr}</p>
    ${info.error ? `<p class="s2">${esc(info.error)}</p>` : ''}${codes.map(c => c.html).join('')}
    ${codes.length ? `<button class="d" data-do="clearModule" data-i="${i}" data-need>Fehler hier löschen</button>` : ''}
  </details>`;
}
function addModule(info) {
  S.modules.push(info);
  $('modules').insertAdjacentHTML('beforeend', moduleCard(info, S.modules.length - 1));
}
function redrawModules() {
  $('modules').innerHTML = S.modules.map(moduleCard).join('');
  setBusy(!!S.busy);
}

async function quickRead() {
  return op('Schnell auslesen', async () => {
    $('quick').innerHTML = '<div class="card">Lese …</div>';
    const elm = S.elm;
    let stored, pending;
    try { stored = await elm.dtcs(3); pending = await elm.dtcs(7); }
    catch (e) { $('quick').innerHTML = '<div class="card s3">Auslesen fehlgeschlagen. Es wurde nichts Verlässliches gelesen.</div>'; throw e; }
    const soft = async fn => { try { return await fn(); } catch (e) { say(e.message); return null; } };
    const permanent = await soft(() => elm.dtcs(10)) || [];
    const freeze = await soft(() => elm.freeze());
    const ready = await soft(async () => { const r = await elm.pid(1); return r.length ? parseReadiness(r[0]) : null; });
    const monitors = await soft(() => elm.mode6()) || [];
    S.ready = ready;
    const byCode = new Map(); // ein Code erscheint einmal, mit allen Zuständen
    for (const [codes, kind] of [[stored, 'gespeichert'], [pending, 'vorläufig'], [permanent, 'permanent']])
      for (const c of codes) byCode.set(c, [...(byCode.get(c) || []), kind]);
    const all = [...byCode].map(([c, kinds]) => [c, kinds.join(' · ')]);
    let html = `<div class="card"><h2>Motor & Abgas</h2>
      <p class="mut">${new Date().toLocaleString('de-DE')}${ready ? ` · Motorleuchte <b class="${ready.mil ? 's3' : 's1'}">${ready.mil ? 'AN' : 'aus'}</b>` : ''}</p>
      ${all.length ? all.map(([c, k]) => codeCard(c, { kind: k })).join('') : '<p class="s1"><b>Keine genormten Motor-/Abgasfehler gemeldet.</b></p><p class="mut">Airbag, ABS usw. findet „Alle Steuergeräte“.</p>'}
      ${freeze ? `<h3>Zustand beim Fehler ${esc(freeze.code)}</h3>${list('ul', freeze.values.map(v => `${v[0]}: ${v[1]} ${v[2]}`))}` : ''}</div>`;
    if (ready) {
      const open = ready.list.filter(x => !x[1]).length;
      html += `<details class="card"><summary>HU/AU-Bereitschaft <span class="tag ${open || ready.mil ? 's2' : 's1'}">${ready.mil ? 'Motorleuchte an' : open ? open + ' offen' : 'alles bereit'}</span></summary>
        ${list('ul', ready.list.map(([n, ok]) => `${ok ? '✔' : '✖'} ${n}: ${ok ? 'bereit' : 'noch nicht geprüft'}`))}
        ${open ? '<p class="mut">Offene Prüfungen: gemischt weiterfahren (Stadt, Landstraße, Autobahn).</p>' : ''}</details>`;
    }
    if (monitors.length) {
      const bad = monitors.filter(m => !m.pass).length;
      html += `<details class="card"><summary>Selbsttest-Messwerte <span class="tag ${bad ? 's2' : 's1'}">${bad ? bad + ' auffällig' : 'alle im Rahmen'}</span></summary>
        <p class="mut">Messergebnisse der Überwachungen (Mode 06). Nahe am Grenzwert = Bauteil altert.</p>
        <table><tr><th>Prüfung</th><th>Wert</th><th>Erlaubt</th></tr>
        ${[...monitors].sort((a, b) => a.pass - b.pass).map(m => `<tr class="${m.pass ? '' : 's3'}"><td>${esc(m.name)}</td><td>${m.value}</td><td>${m.min}–${m.max}</td></tr>`).join('')}</table></details>`;
    }
    $('quick').innerHTML = html;
    S.report = [...all.map(([c, k]) => `${c} ${explainCode(c, S.brand).title} (${k})`)];
    say(all.length ? `${all.length} Einträge gefunden.` : 'Keine Motor-/Abgasfehler.', all.length ? '' : 'ok');
  });
}

async function scanModules(deep) {
  return op(deep ? 'Tiefensuche' : 'Alle Steuergeräte', async () => {
    const diag = need(), listM = moduleList(S.vehicle, S.brand);
    S.modules = []; $('modules').innerHTML = '';
    await diag.run(async () => {
      await diag.scan(listM, addModule);
      if (deep) {
        const extra = await diag.deepScan(listM);
        say(`${extra.length} weitere Adressen antworten. Lese …`);
        for (const m of extra) addModule(await diag.readModule(m));
      }
    });
    const codes = S.modules.reduce((n, m) => n + m.dtcs.length, 0);
    renderSelects();
    say(S.modules.length ? `Fertig: ${S.modules.length} Steuergeräte, ${codes} Fehler.` : 'Kein Steuergerät hat geantwortet. Zündung an? Fahrzeugtyp richtig?', S.modules.length ? 'ok' : 'err');
  });
}

async function clearModule(i) {
  const info = S.modules[i];
  if (!await ask(`<p>Fehlerspeicher von <b>${esc(info.mod.name)}</b> löschen?</p><p class="mut">Die Ursache wird nicht behoben. Zündung an, Motor aus.</p>`, 'Löschen')) return;
  await op(`Lösche ${info.mod.name}`, async () => {
    const diag = need();
    await diag.run(async () => { await diag.clearModule(info.mod); S.modules[i] = await diag.readModule(info.mod); });
    redrawModules();
    say(S.modules[i].dtcs.length ? `Noch ${S.modules[i].dtcs.length} Fehler – aktive Fehler kommen sofort wieder.` : 'Gelöscht.', S.modules[i].dtcs.length ? 'err' : 'ok');
  });
}

async function clearStandard() {
  if (!await ask('<p>Motor- und Abgasfehler löschen?</p><p class="mut">Freeze Frame und AU-Bereitschaft gehen dabei verloren. Die Ursache wird NICHT behoben. Zündung an, Motor aus.</p>', 'Löschen')) return;
  if (await op('Lösche Motor-Fehler', async () => { await S.elm.clear(); })) await quickRead();
}

async function shareText(title, text) {
  if (navigator.share) { try { await navigator.share({ title, text }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(text); say('In die Zwischenablage kopiert.', 'ok'); }
  catch { await ask(`<p>Text markieren und kopieren:</p><textarea readonly>${esc(text)}</textarea>`, 'Fertig'); }
}
async function shareFile(name, content, type = 'application/json') {
  const file = new File([content], name, { type });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  if (!isIOS) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    say(`${name} gespeichert.`, 'ok');
  } else await shareText(name, content);
}

async function shareReport() {
  const lines = [`OBD2-Bericht ${new Date().toLocaleString('de-DE')}`, `Fahrzeug: ${VEHICLES.find(x => x[0] === S.vehicle)[1]}${S.vin ? ' · FIN ' + S.vin : ''}`, ''];
  if (S.check) lines.push(`Auto-Check: ${S.check.label}`, ...S.check.finds.map(l => '  ' + l), '');
  if (S.report.length) lines.push('Motor & Abgas:', ...S.report.map(l => '  ' + l), '');
  for (const m of S.modules) {
    lines.push(`${m.mod.name}${m.ident.part ? ' (' + m.ident.part + ')' : ''}: ${m.error ? m.error : m.dtcs.length ? '' : 'keine Fehler'}`);
    lines.push(...moduleCodes(m).map(c => `  ${c.code} ${c.title}`));
  }
  if (!S.report.length && !S.modules.length) return say('Erst auslesen, dann teilen.', 'err');
  await shareText('OBD2-Bericht', lines.join('\n'));
}

function lookup() {
  const q = $('q').value.trim().toLowerCase();
  if (!q) { $('hits').innerHTML = ''; return; }
  let keys = Object.keys(DB).filter(k => k.toLowerCase().startsWith(q) || DB[k].t.toLowerCase().includes(q)).sort().slice(0, 25);
  if (/^[pcbu][0-3][0-9a-f]{3}$/.test(q) && !keys.includes(q.toUpperCase())) keys = [q.toUpperCase(), ...keys];
  $('hits').innerHTML = keys.map(k => codeCard(k)).join('') || '<p class="mut">Nichts gefunden.</p>';
}

/* ---------- Auto-Check ---------- */
async function autoCheck() {
  if (!S.elm) return say('Erst verbinden (Tab „Start“).', 'err');
  if (S.busy) return say(`Bitte warten – „${S.busy}“ läuft noch.`, 'err');
  const out = $('checkOut'), stops = S.stops, go = () => S.stops === stops; // STOPP beendet auch die folgenden Schritte
  S.check = null;
  out.innerHTML = '<p class="mut">Läuft … das dauert ein paar Minuten. Zündung anlassen.</p>';
  let volt = null, coolant = null, rpm = null;
  // Batterie zuerst: nach zwei Minuten Zündung wäre die Spannung verfälscht
  const done = await op('Auto-Check', async () => {
    const elm = S.elm;
    const get = async n => { if (!elm.supported.has(n)) return null; const d = (await elm.pid(n))[0]; return d ? PIDS[n][2](d) : null; };
    volt = await elm.voltage(); rpm = await get(0x0C); coolant = await get(0x05);
  }) && go() && await quickRead() && go() && (S.elm.proto < 6 || await scanModules(false)) && go(); // ohne CAN nur Motor
  if (!done) { out.innerHTML = '<p class="s3"><b>Nicht vollständig durchgelaufen – kein Ergebnis.</b> Zündung an? Bitte erneut starten.</p>'; return; }
  const finds = [], add = (level, text) => finds.push([level, text]);
  if (S.ready?.mil) add(3, 'Die Motorleuchte ist an.');
  for (const line of S.report) add(2, line);
  const listed = new Set(S.report.map(l => l.split(' ')[0]));
  for (const m of S.modules) {
    if (m.error) { add(2, `${m.mod.name}: nicht lesbar.`); continue; }
    const safety = !m.mod.unknown && isSafetyModule(m.mod);
    const codes = moduleCodes(m).map(c => c.code).filter(c => safety || !listed.has(c)); // nichts doppelt
    if (codes.length) add(safety ? 3 : 2, `${m.mod.name}: ${codes.length} Fehler (${codes.join(', ')})`);
  }
  if (!S.modules.length) add(1, 'Kein Steuergerät einzeln erreicht – Airbag, ABS und Co. sind NICHT geprüft.');
  const open = S.ready?.list.filter(x => !x[1]).length;
  if (open) add(2, `${open} HU-Selbsttest(s) noch nicht abgeschlossen.`);
  if (coolant >= 110) add(3, `Kühlmittel sehr heiß: ${fmt(coolant, 0)} °C.`);
  if (volt != null && rpm > 400) {
    if (volt < 12.5) add(2, `Bordspannung bei laufendem Motor nur ${fmt(volt)} V – Ladung prüfen (mit Start-Stopp regelt das Auto zeitweise herunter).`);
    else if (volt > 15.5) add(3, `Ladespannung zu hoch: ${fmt(volt)} V.`);
  } else if (volt != null && volt < 12) add(volt < 11.6 ? 3 : 2, `Batterie schwach: ${fmt(volt)} V.`);
  const level = Math.max(1, ...finds.map(f => f[0]));
  const [icon, label] = { 1: ['✓', S.modules.length ? 'Keine Auffälligkeiten' : 'Motor & Abgas unauffällig'], 2: ['!', 'Bald prüfen'], 3: ['✕', 'Sofort prüfen'] }[level];
  S.check = { label, finds: finds.sort((a, b) => b[0] - a[0]).map(f => f[1]) };
  out.innerHTML = `<div class="verdict"><span class="dot l${level}" aria-hidden="true">${icon}</span>${label}</div>
    ${finds.length ? list('ul', S.check.finds) : ''}
    <p class="mut">${volt != null ? `Bordspannung ${fmt(volt)} V · ` : ''}${coolant != null ? `Kühlmittel ${fmt(coolant, 0)} °C · ` : ''}${S.modules.length} Steuergeräte geprüft. Ein Hinweis, kein Ersatz für die Werkstatt.</p>
    <div class="row"><button data-do="goErrors">Details ansehen</button><button data-do="share">Bericht teilen</button></div>`;
  say(`Auto-Check: ${label}.`, level > 1 ? 'err' : 'ok');
}

/* ================= Live ================= */
const FAST = [0x0C, 0x0D, 0x5E, 0x10, 0x04];
/* ---------- Werte: Cockpit, Messwerte, Detailansicht ---------- */
const COMPUTED = {
  'c:boost': { name: 'Ladedruck', unit: 'bar', src: 'Berechnet: Saugrohrdruck minus Luftdruck', needs: [0x0B, 0x33] },
  'c:ps': { name: 'Motorleistung (ca.)', unit: 'PS', src: 'Berechnet aus dem Drehmoment des Motorsteuergeräts und der Drehzahl', needs: [0x62, 0x63] },
  'c:nm': { name: 'Drehmoment (ca.)', unit: 'Nm', src: 'Anteil × Referenzdrehmoment laut Motorsteuergerät', needs: [0x62, 0x63] }
};
const brandKey = item => `d${item.mod.req}-${item.did}-${item.name}`;
const fmtValue = v => (typeof v === 'number' ? fmt(v, Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2) : v ?? '–');
function meta(key) {
  if (key[0] === 'p') { const p = PIDS[+key.slice(1)]; return p && { name: p[0], unit: p[1], src: 'Standard-OBD (bei allen Marken gleich)' }; }
  if (key[0] === 'c') return COMPUTED[key];
  if (key[0] === 'v') {
    const x = S.sig.get(key.slice(1));
    return x && { name: x.s.name, unit: x.s.unit, src: `Datenbank OBDb · ${x.c.mod.name} ${x.c.mod.req.toString(16).toUpperCase()} · Kennung ${x.c.id.split('-')[1].slice(2)}` };
  }
  const item = (LIVE[carKey()] || []).find(x => brandKey(x) === key);
  return item && { name: item.name, unit: item.unit, src: 'Herstellerwert' };
}
const currentValue = key => S.values[key]?.value ?? (key[0] === 'v' ? S.found.get(key.slice(1)) : null);
function alarmHit(key, v) {
  const a = S.alarms[key];
  if (!a || typeof v !== 'number') return '';
  return a.hi != null && v > a.hi ? `über ${fmtValue(a.hi)}` : a.lo != null && v < a.lo ? `unter ${fmtValue(a.lo)}` : '';
}
function sparkPath(h) {
  if (!h || h.length < 2) return '';
  const pts = h.slice(-60).map(p => p[1]);
  let lo = Math.min(...pts), hi = Math.max(...pts);
  if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
  return pts.map((v, i) => `${i ? 'L' : 'M'}${(i / (pts.length - 1) * 100).toFixed(1)},${(28 - (v - lo) / (hi - lo) * 26).toFixed(1)}`).join('');
}
function makeTile(key, pinned) {
  const el = document.createElement('button');
  el.type = 'button'; el.className = 'val'; el.dataset.do = 'val'; el.dataset.key = key;
  el.innerHTML = '<span></span><b>–</b><small></small>' + (pinned ? '<svg class="spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><path/></svg>' : '');
  return el;
}
function updateTile(key) {
  let el = S.tiles.get(key);
  if (!el) {
    if (S.pins.includes(key) || key[0] === 'v') return; // Datenbankwerte stehen unten in der Liste
    if (!$('values').querySelector('.val')) $('values').innerHTML = '';
    el = makeTile(key, false); $('values').appendChild(el); S.tiles.set(key, el);
  }
  const x = S.values[key], m = meta(key) || x, v = currentValue(key), hit = alarmHit(key, v);
  if (!m) return;
  el.querySelector('span').textContent = (hit ? '⚠ ' : '') + m.name;
  el.querySelector('b').textContent = fmtValue(v);
  el.querySelector('small').textContent = x?.unit ?? m.unit;
  el.classList.toggle('alarm', !!hit);
  el.querySelector('.spark path')?.setAttribute('d', sparkPath(S.history[key]));
}
function redrawValues() {
  S.tiles.clear(); $('cockpit').innerHTML = ''; $('values').innerHTML = '<p class="mut">Noch keine Werte.</p>';
  for (const key of S.pins) {
    if (!meta(key)) continue;
    const el = makeTile(key, true); $('cockpit').appendChild(el); S.tiles.set(key, el); updateTile(key);
  }
  for (const key of Object.keys(S.values)) if (!S.pins.includes(key)) updateTile(key);
  $('cockpitHint').hidden = !!$('cockpit').children.length;
}
function setValue(key, name, unit, value) {
  S.values[key] = { name, unit, value };
  if (typeof value === 'number') {
    const h = S.history[key] || (S.history[key] = []);
    h.push([Date.now(), value]); if (h.length > 600) h.shift();
  }
  updateTile(key);
  if (S.valKey === key) renderDialog();
}

const load = (key, fallback) => { try { return JSON.parse(store.getItem(key)) ?? fallback; } catch { return fallback; } };
function loadValues() {
  const set = VALUES.setKey(S.vehicle, S.brand);
  S.catalog = set ? VALUES.commands(set) : [];
  S.sig = new Map(S.catalog.flatMap(c => c.signals.map(x => [x.id, { s: x, c }])));
  S.found = new Map(load('found-' + (S.vin || S.vehicle), []).filter(id => S.sig.has(id)).map(id => [id, null]));
  S.pins = load('pins-' + S.vehicle, []); S.alarms = load('alarms-' + S.vehicle, {});
  S.values = {}; S.history = {};
  $('valSearch').value = '';
  redrawValues(); renderFound();
}
function togglePin(key) {
  const i = S.pins.indexOf(key);
  if (i >= 0) S.pins.splice(i, 1); else S.pins.push(key);
  store.setItem('pins-' + S.vehicle, JSON.stringify(S.pins));
  redrawValues(); renderFound();
  if (S.valKey === key) renderDialog();
}
const PRESETS = {
  temp: /temperatur|kühlmittel|ansaugluft/i, // nur Werte in °C
  dpf: /ruß|partikel|regeneration|abgastemp|asche/i,
  batt: /batterie|bordspannung|lichtmaschine|generator/i,
  gear: /getriebe|kupplung|eingelegter gang|^gang$/i,
  power: /^(motorleistung \(ca|drehmoment \(ca|ladedruck$)/i
};
function preset(which) {
  if (which === 'none') { S.pins = []; store.setItem('pins-' + S.vehicle, '[]'); redrawValues(); renderFound(); return; }
  const have = n => S.elm?.supported.has(n);
  const candidates = [ // nur, was nachweislich antwortet
    ...Object.keys(COMPUTED).filter(k => COMPUTED[k].needs.every(have)),
    ...Object.keys(S.values).filter(k => k[0] === 'd'),
    ...[...(S.elm?.supported || [])].filter(n => PIDS[n] && PIDS[n][3] !== false).map(n => 'p' + n),
    ...[...S.found.keys()].map(id => 'v' + id)
  ];
  const names = new Set(S.pins.map(k => meta(k)?.name));
  let added = 0;
  for (const key of candidates) {
    const { name, unit } = meta(key) || {};
    if (added >= 6 || !name || names.has(name) || !PRESETS[which].test(name) || (which === 'temp' && unit !== '°C')) continue;
    names.add(name); S.pins.push(key); added++;
  }
  store.setItem('pins-' + S.vehicle, JSON.stringify(S.pins));
  redrawValues(); renderFound();
  say(added ? `${added} Werte ins Cockpit gelegt.` : S.elm ? 'Nichts Passendes – erst „Prüfen, was mein Auto liefert“ drücken.' : 'Erst verbinden (Tab „Start“).', added ? 'ok' : 'err');
}

function renderFound() {
  const total = S.catalog.reduce((n, c) => n + c.signals.length, 0), ids = [...S.found.keys()];
  const car = VEHICLES.find(x => x[0] === S.vehicle)[1];
  $('dbInfo').textContent = !total ? 'Für diesen Fahrzeugtyp gibt es keine Wert-Datenbank. Die Standard-Werte gehen trotzdem.'
    : ids.length ? `${ids.length} Werte, die dein Auto beantwortet hat. ☆ legt sie ins Cockpit. Die Bedeutung stammt aus Daten von Freiwilligen, teils von verwandten Modellen – vergleiche ein paar mit dem Tacho.`
      : `Die Datenbank kennt ${total} mögliche Werte für ${car}. Welche dein Auto beantwortet, zeigt die Prüfung: nur Lesen, Zündung an, dauert ein paar Minuten.`;
  $('scanBtn').hidden = !total;
  $('refreshBtn').hidden = $('valSearch').hidden = !ids.length;
  const q = $('valSearch').value.trim().toLowerCase();
  const items = ids.map(id => S.sig.get(id).s).filter(x => !q || x.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  const row = x => {
    const key = 'v' + x.id, pinned = S.pins.includes(key);
    return `<div class="vrow"><button type="button" class="open" data-do="val" data-key="${key}"><span>${esc(x.name)}</span><b>${esc(fmtValue(currentValue(key)))} ${esc(x.unit)}</b></button>
      <button type="button" class="star" data-do="pin" data-key="${key}" aria-label="Cockpit" aria-pressed="${pinned}">${pinned ? '★' : '☆'}</button></div>`;
  };
  if (q) { $('found').innerHTML = items.slice(0, 80).map(row).join('') || '<p class="mut">Nichts gefunden.</p>'; return; }
  const open = new Set([...$('found').querySelectorAll('details[open]')].map(x => x.dataset.cat));
  const groups = new Map();
  for (const x of items) groups.set(x.cat, [...(groups.get(x.cat) || []), x]);
  $('found').innerHTML = [...groups].sort((a, b) => a[0].localeCompare(b[0], 'de')).map(([cat, rows]) =>
    `<details data-cat="${esc(cat)}"${open.has(cat) ? ' open' : ''}><summary>${esc(cat)} <span class="tag">${rows.length}</span></summary>${rows.map(row).join('')}</details>`).join('');
}

async function scanValues(onlyFound) {
  await op(onlyFound ? 'Aktualisiere Werte' : 'Prüfe Werte', async () => {
    const diag = need();
    if (S.elm.proto < 6) throw new Error('Dafür braucht es den CAN-Bus.');
    const cmds = onlyFound ? [...new Set([...S.found.keys()].map(id => S.sig.get(id).c))] : S.catalog;
    if (!cmds.length) throw new Error('Für diesen Fahrzeugtyp gibt es keine Wert-Datenbank.');
    const found = new Map();
    let complete = false;
    try {
      await diag.run(() => diag.readValues(cmds, (c, data) => {
        for (const x of c.signals) { const v = VALUES.decode(x, data); if (v != null) found.set(x.id, v); }
      }, (i, n) => { if (i % 5 === 1) $('dbInfo').textContent = $('activity').textContent = `Prüfe … ${i} von ${n}, ${found.size} Werte gefunden`; }));
      complete = true;
    } finally { // auch nach STOPP bleibt, was schon gelesen ist
      if (onlyFound || !complete) for (const [id, v] of found) S.found.set(id, v);
      else S.found = found;
      if (!S.demo) store.setItem('found-' + (S.vin || S.vehicle), JSON.stringify([...S.found.keys()]));
      redrawValues(); renderFound();
    }
    say(found.size ? `Fertig: ${found.size} Werte.` : 'Kein Wert beantwortet. Zündung an? Fahrzeugtyp richtig?', found.size ? 'ok' : 'err');
  });
}

function drawChart(h, alarm) {
  const W = 320, H = 140, L = 46, R = 8, T = 10, B = 18;
  const t0 = h[0][0], t1 = h[h.length - 1][0], refs = [alarm.hi, alarm.lo].filter(v => v != null);
  let lo = Math.min(...h.map(p => p[1]), ...refs), hi = Math.max(...h.map(p => p[1]), ...refs);
  if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
  const x = t => L + (t - t0) / (t1 - t0 || 1) * (W - L - R), y = v => T + (hi - v) / (hi - lo) * (H - T - B);
  const line = (cls, v) => `<line class="${cls}" x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/>`;
  const last = h[h.length - 1];
  $('valChart').innerHTML = [hi, (hi + lo) / 2, lo].map(v => `${line('grid-line', v)}<text x="${L - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${fmtValue(v)}</text>`).join('')
    + `<path class="line" d="${h.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join('')}"/>`
    + refs.map(v => `${line('ref', v)}<text x="${W - R}" y="${(y(v) - 3).toFixed(1)}" text-anchor="end">Warnung ${fmtValue(v)}</text>`).join('')
    + `<circle r="4" cx="${x(last[0]).toFixed(1)}" cy="${y(last[1]).toFixed(1)}"/><text x="${L}" y="${H - 4}">vor ${Math.round((t1 - t0) / 1000)} s</text><text x="${W - R}" y="${H - 4}" text-anchor="end">jetzt</text>
      <line class="grid-line" id="cross" x1="-9" x2="-9" y1="${T}" y2="${H - B}"/><text id="crossText" x="${W / 2}" y="${H - 4}" text-anchor="middle"></text>`;
  S.chart = { h, x, t1, W };
}
function chartHover(e) {
  const c = S.chart, box = $('valChart').getBoundingClientRect();
  if (!c || !box.width || !$('cross')) return;
  const px = (e.clientX - box.left) / box.width * c.W;
  const p = c.h.reduce((best, q) => (Math.abs(c.x(q[0]) - px) < Math.abs(c.x(best[0]) - px) ? q : best));
  $('cross').setAttribute('x1', c.x(p[0])); $('cross').setAttribute('x2', c.x(p[0]));
  $('crossText').textContent = `${fmtValue(p[1])} · vor ${Math.round((c.t1 - p[0]) / 1000)} s`;
}
function renderDialog() {
  const key = S.valKey, m = key && meta(key);
  if (!m) return;
  const v = currentValue(key), h = S.history[key] || [], nums = h.map(p => p[1]);
  $('valName').textContent = m.name;
  $('valNow').textContent = fmtValue(v);
  $('valUnit').textContent = m.unit;
  $('valSrc').textContent = m.src;
  $('valPin').textContent = S.pins.includes(key) ? '★ Aus dem Cockpit' : '☆ Ins Cockpit';
  $('valPin').dataset.key = key;
  $('valAlarm').hidden = typeof v === 'string';
  $('valRange').textContent = nums.length > 1 ? `Kleinster Wert ${fmtValue(Math.min(...nums))} · größter ${fmtValue(Math.max(...nums))}`
    : S.liveOn ? 'Verlauf baut sich auf …' : 'Verlauf erscheint, wenn „Live“ läuft.';
  $('valChart').toggleAttribute('hidden', nums.length < 2);
  if (nums.length > 1) drawChart(h, S.alarms[key] || {});
}
function openValue(key) {
  if (!meta(key)) return;
  S.valKey = key;
  const a = S.alarms[key] || {};
  $('valHi').value = a.hi ?? ''; $('valLo').value = a.lo ?? '';
  renderDialog();
  $('valDlg').showModal();
}
function closeValue() {
  const key = S.valKey;
  if (!key) return;
  const num = id => { const t = $(id).value.trim().replace(',', '.'); return t && Number.isFinite(+t) ? +t : null; };
  const hi = num('valHi'), lo = num('valLo');
  if (hi != null || lo != null) { S.alarms[key] = { hi, lo }; unlockAudio(); } else delete S.alarms[key];
  store.setItem('alarms-' + S.vehicle, JSON.stringify(S.alarms));
  S.valKey = null;
  redrawValues(); renderFound();
}
function unlockAudio() { // Töne erlaubt das Handy nur nach einem Fingertipp
  try { S.audio = S.audio || new (window.AudioContext || window.webkitAudioContext)(); S.audio.resume(); } catch { /* ohne Ton */ }
}
function beep() {
  if (!S.audio || Date.now() - (S.said.beep || 0) < 10000) return;
  S.said.beep = Date.now();
  const tone = S.audio.createOscillator(), gain = S.audio.createGain();
  tone.frequency.value = 880; gain.gain.value = 0.2;
  tone.connect(gain).connect(S.audio.destination);
  tone.start(); tone.stop(S.audio.currentTime + 0.4);
}
const val = key => S.values[key]?.value;
const pidValue = n => val('p' + n);
const brandValue = pred => Object.entries(S.values).find(([k, v]) => k[0] === 'd' && pred(v))?.[1].value;
const carKey = () => (S.vehicle === 'mb-citan' ? 'citan' : S.brand); // Citan = Renault-Technik

async function liveToggle() {
  if (S.liveOn) { await stopLive(); return say('Live-Daten gestoppt.'); }
  if (!S.elm) return say('Erst verbinden (Tab „Start“).', 'err');
  if (S.busy) return say(`Bitte warten – „${S.busy}“ läuft noch.`, 'err');
  S.liveOn = true; S.values = {}; redrawValues(); if (S.trip) S.trip.last = Date.now(); $('values').innerHTML = '<p class="mut">Lese …</p>';
  if (Object.keys(S.alarms).length) unlockAudio();
  $('liveBtn').textContent = 'Live stoppen'; setBusy(false); say('Live-Daten laufen.');
  navigator.wakeLock?.request('screen').then(w => { S.wake = w; }).catch(() => {});
  S.livePromise = liveLoop()
    .catch(e => say(e instanceof Aborted ? 'Gestoppt.' : '⚠ ' + e.message, 'err'))
    .finally(() => { S.liveOn = false; S.accel = null; $('liveBtn').textContent = 'Live starten'; $('banner').innerHTML = ''; S.wake?.release().catch(() => {}); setBusy(!!S.busy); });
}
async function stopLive() {
  S.liveOn = false; S.accel = null;
  if (S.livePromise) { await S.livePromise; S.livePromise = null; }
}

async function liveLoop() {
  const elm = S.elm, diag = S.diag;
  const std = Object.keys(PIDS).map(Number).filter(n => PIDS[n][3] !== false && elm.supported.has(n));
  let refTorque = null; // ändert sich nicht: einmal lesen
  if (elm.supported.has(0x62) && elm.supported.has(0x63)) { const d = (await elm.pid(0x63))[0]; if (d) refTorque = PIDS[0x63][2](d); }
  let brand = (LIVE[carKey()] || []).filter(x => !x.diesel || S.diesel).slice().sort((a, b) => a.mod.req - b.mod.req);
  if (elm.proto < 6) brand = [];
  let slowAt = 0, cycle = 0, probed = false;
  while (S.liveOn && S.elm === elm) {
    if (S.accel) { await accelStep(elm); continue; }
    // Was im Cockpit liegt, eine Warnung hat oder gerade offen ist, wird jedes Mal gelesen
    const watched = new Set([...S.pins, ...Object.keys(S.alarms), S.valKey].filter(Boolean));
    const needed = new Set([...watched].flatMap(k => (k[0] === 'p' ? [+k.slice(1)] : COMPUTED[k]?.needs || [])));
    const fast = std.filter(n => FAST.includes(n) || needed.has(n)), slow = std.filter(n => !fast.includes(n));
    const batch = [...fast, ...slow.slice(slowAt, slowAt + 3)];
    slowAt = slowAt + 3 >= slow.length ? 0 : slowAt + 3;
    for (const n of batch) {
      if (!S.liveOn) return;
      const d = (await elm.pid(n))[0];
      if (d) setValue('p' + n, PIDS[n][0], PIDS[n][1], PIDS[n][2](d));
    }
    computed(refTorque);
    const wanted = elm.proto < 6 ? [] : [...watched].filter(k => k[0] === 'v').map(k => S.sig.get(k.slice(1))).filter(Boolean);
    const readDb = wanted.length && cycle % 3 === 0, readBrand = brand.length && cycle % 5 === 0;
    if (readDb || readBrand) {
      const alive = [], seen = new Map(); // gleiche Kennung nur einmal abfragen
      await diag.run(async () => { // ein Durchgang: das Umstellen des Adapters kostet Zeit
        if (readDb) await diag.readValues([...new Set(wanted.map(x => x.c))], (c, data) => {
          for (const x of c.signals) if (watched.has('v' + x.id)) { const v = VALUES.decode(x, data); if (v != null) setValue('v' + x.id, x.name, x.unit, v); }
        });
        if (!readBrand) return;
        for (const item of brand) {
          if (!S.liveOn) return;
          try {
            const id = `${item.mod.req}-${item.did}`, key = `d${id}-${item.name}`;
            if (!seen.has(id)) seen.set(id, await diag.readDid(item.mod, item.did));
            const v = item.dec(seen.get(id));
            if (!Number.isFinite(v)) continue;
            setValue(key, item.name, item.unit, v);
            if (item.oil) S.values[key].oil = true;
            if (item.dpf) S.values[key].dpf = true;
            alive.push(item);
          } catch (e) { if (e instanceof Aborted) throw e; if (probed) alive.push(item); }
        }
      });
      if (readBrand && !probed && S.liveOn) { brand = alive; probed = true; }
    }
    if (!std.length && !brand.length && !wanted.length) { $('values').innerHTML = '<p>Keine Live-Werte verfügbar.</p>'; return; }
    coach(); watch(); record(); hudUpdate();
    cycle++;
    await sleep(60);
  }
}

function computed(refTorque) {
  const map = pidValue(0x0B), baro = pidValue(0x33), torque = pidValue(0x62), rpm = pidValue(0x0C);
  if (map != null && baro != null) setValue('c:boost', COMPUTED['c:boost'].name, 'bar', Math.round(map - baro) / 100);
  if (torque != null && refTorque && rpm != null) {
    const nm = Math.max(0, torque) / 100 * refTorque;
    setValue('c:nm', COMPUTED['c:nm'].name, 'Nm', Math.round(nm));
    setValue('c:ps', COMPUTED['c:ps'].name, 'PS', Math.round(nm * rpm / 9549 * 1.35962));
  }
}

/* ---------- Sprit-Coach ---------- */
function fuelRate() {
  if (pidValue(0x5E) != null) return pidValue(0x5E);
  if (!S.diesel && pidValue(0x10) != null) return pidValue(0x10) / 14.7 / 745 * 3600; // Benzin: Luftmasse → l/h
  return null;
}
function coach() {
  const now = Date.now(), speed = pidValue(0x0D), rpm = pidValue(0x0C), load = pidValue(0x04), rate = fuelRate();
  const t = S.trip || (S.trip = { last: now, km: 0, liter: 0, idle: 0, idleNow: 0, hard: 0, speed: speed ?? 0, fuelKm: 0 });
  const dt = Math.min((now - t.last) / 1000, 10); t.last = now;
  const accel = speed != null && dt > 0.2 ? (speed - t.speed) / dt : 0; // km/h je Sekunde
  if (speed != null) { t.km += speed * dt / 3600; t.speed = speed; }
  if (rate != null) { t.liter += rate * dt / 3600; if (speed != null) t.fuelKm += speed * dt / 3600; }
  const standing = speed === 0 && rpm > 0;
  t.idle += standing ? dt : 0; t.idleNow = standing ? t.idleNow + dt : 0;
  if (accel > 9) t.hard++;
  let tip = 'Gleichmäßig fahren und vorausschauend bremsen.';
  if (t.idleNow > 20) tip = `Steht seit ${Math.round(t.idleNow)} s mit laufendem Motor – abschalten spart Sprit.`;
  else if (accel > 9) tip = 'Sanfter beschleunigen.';
  else if (rpm > (S.diesel ? 2500 : 3000) && speed > 10 && (load ?? 0) < 70) tip = 'Höher schalten – die Drehzahl ist höher als nötig.';
  else if (accel < -3 && rate != null && rate < 0.3 && speed > 20) tip = 'Gut: Motorbremse – fast kein Verbrauch.';
  else if (speed > 130) tip = 'Ab etwa 130 km/h steigt der Verbrauch stark.';
  const price = parseFloat($('price').value.replace(',', '.'));
  const per100 = rate != null && speed > 5 ? rate / speed * 100 : null;
  const avg = t.fuelKm > 0.2 ? t.liter / t.fuelKm * 100 : null;
  const cells = [
    ['Jetzt', per100 != null ? fmt(per100) : rate != null ? fmt(rate) : '–', per100 != null ? 'l/100 km' : 'l/h'],
    ['Schnitt', fmt(avg), 'l/100 km'], ['Strecke', fmt(t.km, 2), 'km'], ['Verbraucht', rate != null ? fmt(t.liter, 2) : '–', 'l'],
    ['Leerlauf', `${Math.floor(t.idle / 60)}:${String(Math.floor(t.idle % 60)).padStart(2, '0')}`, 'min'],
    ['Kosten', price > 0 && rate != null ? fmt(t.liter * price, 2) : '–', '€']
  ];
  $('coachGrid').innerHTML = cells.map(([n, v, u]) => `<div class="val"><span>${n}</span><b>${v}</b><small>${u}</small></div>`).join('');
  $('tip').textContent = rate == null ? `${tip} (Verbrauch meldet dieses Auto nicht.)` : tip;
}

/* ---------- Warnungen ---------- */
function speak(key, text, every = 60000) {
  if (!S.voice || !window.speechSynthesis || Date.now() - (S.said[key] || 0) < every) return;
  S.said[key] = Date.now();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'de-DE';
  speechSynthesis.speak(u);
}
function watch() {
  const coolant = pidValue(0x05), oil = brandValue(v => v.oil) ?? pidValue(0x5C), volt = pidValue(0x42), rpm = pidValue(0x0C);
  const egt = brandValue(v => v.dpf) ?? pidValue(0x7C) ?? pidValue(0x78);
  const warn = [];
  if (coolant >= 110) { warn.push('Kühlmittel sehr heiß!'); speak('cool', 'Achtung, das Kühlmittel ist sehr heiß.'); }
  if (oil >= 135) { warn.push('Öltemperatur sehr hoch!'); speak('oil', 'Achtung, die Öltemperatur ist sehr hoch.'); }
  if (volt != null && rpm > 600 && volt < 13) { warn.push('Ladespannung niedrig.'); speak('volt', 'Die Ladespannung ist niedrig.'); }
  if (volt != null && rpm === 0 && volt < 11.8) { warn.push('Batterie schwach.'); speak('batt', 'Die Batterie ist schwach.'); }
  const temp = oil ?? coolant;
  if (temp != null && temp < 50) S.cold = true;
  if (S.cold && temp >= 70) { S.cold = false; speak('warm', 'Der Motor ist jetzt warm.', 600000); }
  if (S.diesel && egt != null) {
    if (!S.regen && egt > 520) { S.regen = true; say('Partikelfilter regeneriert vermutlich (Abgas sehr heiß).'); speak('regen', 'Der Partikelfilter regeneriert. Motor möglichst nicht abstellen.'); }
    else if (S.regen && egt < 420) { S.regen = false; say('Regeneration vermutlich beendet.'); speak('regenEnd', 'Die Regeneration ist beendet.'); }
    if (S.regen) warn.push('Partikelfilter regeneriert vermutlich – Motor möglichst nicht abstellen.');
  }
  const idle = S.trip?.idleNow || 0;
  if (idle > 60) speak('idle', 'Der Motor läuft seit einer Minute im Stand.', 300000);
  for (const key of Object.keys(S.alarms)) { // eigene Warnschwellen
    const v = S.values[key]?.value, hit = alarmHit(key, v), m = hit && meta(key);
    if (!m) continue;
    warn.push(`${esc(m.name)}: ${fmtValue(v)} ${esc(m.unit)} (${hit})`);
    speak('al' + key, `Achtung: ${m.name} ${hit}.`); beep();
  }
  $('banner').innerHTML = warn.map(w => `<div class="banner">${w}</div>`).join('');
}
function voiceToggle() {
  S.voice = !S.voice; S.said = {};
  $('voiceBtn').textContent = 'Ansagen: ' + (S.voice ? 'an' : 'aus');
  $('voiceBtn').setAttribute('aria-pressed', S.voice);
  if (S.voice) speak('on', 'Sprachwarnungen sind an.', 0);
  if (S.voice && !S.liveOn) say('Ansagen kommen, sobald Live läuft.');
}

/* ---------- HUD ---------- */
function hudUpdate() {
  if ($('hudview').hidden) return;
  $('hudSpeed').textContent = fmt(pidValue(0x0D), 0);
  $('hudRpm').textContent = pidValue(0x0C) != null ? fmt(pidValue(0x0C), 0) + ' U/min' : '';
  const t = brandValue(v => v.oil) ?? pidValue(0x5C) ?? pidValue(0x05);
  $('hudTemp').textContent = t != null ? fmt(t, 0) + ' °C' : '';
  $('hudPins').innerHTML = S.pins.slice(0, 2).filter(meta).map(k => `<div>${esc(meta(k).name)}: ${esc(fmtValue(currentValue(k)))} ${esc(meta(k).unit)}</div>`).join('');
}
function hudToggle() {
  $('hudview').hidden = !$('hudview').hidden;
  hudUpdate();
  if (!$('hudview').hidden && !S.liveOn) liveToggle();
}

/* ---------- Aufzeichnung ---------- */
function record() {
  if (!S.recording) return;
  S.rows.push({ t: new Date().toISOString(), v: Object.fromEntries(Object.values(S.values).map(x => [`${x.name} [${x.unit}]`, x.value])) });
  $('recBtn').textContent = `Aufzeichnung stoppen (${S.rows.length})`;
  if (S.rows.length >= 20000) toggleRecord();
}
function toggleRecord() {
  if (!S.recording && !S.elm) return say('Erst verbinden (Tab „Start“).', 'err');
  S.recording = !S.recording;
  if (S.recording) { S.rows = []; if (!S.liveOn) liveToggle(); }
  $('recBtn').textContent = S.recording ? 'Aufzeichnung stoppen' : 'Aufzeichnung starten';
}
async function exportCsv() {
  if (!S.rows.length) return say('Noch nichts aufgezeichnet.', 'err');
  const cols = [...new Set(S.rows.flatMap(r => Object.keys(r.v)))];
  const cell = v => (v == null ? '' : String(Math.round(v * 1000) / 1000).replace('.', ','));
  const csv = [['Zeit', ...cols].join(';'), ...S.rows.map(r => [r.t, ...cols.map(c => cell(r.v[c]))].join(';'))].join('\n');
  await shareFile(`fahrt-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`, csv, 'text/csv');
}

/* ---------- 0–100 und Batterietest ---------- */
async function accelStart() {
  if (!S.elm) return say('Erst verbinden.', 'err');
  if (!await ask('<p><b>0–100 nur auf abgesperrtem Privatgelände.</b></p><p class="mut">Die Messung startet beim Anfahren aus dem Stand. Genauigkeit etwa ± 0,3 s.</p>', 'Ich bin auf Privatgelände')) return;
  S.accel = { state: 'warten' };
  $('measure').innerHTML = '<p class="tip">Anhalten …</p>';
  if (!S.liveOn) await liveToggle();
}
async function accelStep(elm) {
  const d = (await elm.pid(0x0D))[0];
  if (!d) throw new Error('Tempo nicht lesbar.');
  const v = d[0], now = performance.now(), a = S.accel;
  if (!a) return;
  if (a.state !== 'läuft' && v === 0) { a.state = 'bereit'; a.zero = now; $('measure').innerHTML = '<p class="tip">Bereit – losfahren!</p>'; }
  else if (a.state === 'bereit' && v > 0) { a.state = 'läuft'; a.start = a.zero; }
  else if (a.state === 'läuft') {
    $('measure').innerHTML = `<p class="tip">${v} km/h · ${fmt((now - a.start) / 1000)} s</p>`;
    if (v >= 100) { $('measure').innerHTML = `<p class="tip"><b>0–100 km/h: ${fmt((now - a.start) / 1000)} s</b></p>`; say('Messung fertig.', 'ok'); S.accel = null; }
    else if (v === 0) a.state = 'warten';
  }
  await sleep(20);
}
async function batteryTest() {
  if (!await ask('<p><b>Batterie- & Starttest</b></p><p>Motor aus, Zündung an. Nach „Start“ sofort den Motor anlassen.</p>', 'Start')) return;
  await op('Batterietest', async () => {
    const elm = S.elm;
    const rest = await elm.voltage();
    if (rest == null) throw new Error('Der Adapter meldet keine Spannung.');
    $('measure').innerHTML = `<p class="tip">Ruhespannung ${fmt(rest)} V – <b>jetzt Motor starten!</b></p>`;
    if (S.demo) setTimeout(() => S.demo?.crank(), 1200);
    let min = rest, last = rest;
    const end = Date.now() + 10000;
    while (Date.now() < end && !S.diag.abort) {
      const v = await elm.voltage();
      if (v != null) { min = Math.min(min, v); last = v; }
      await sleep(30);
    }
    const lines = [
      `Ruhespannung ${fmt(rest)} V: ${rest >= 12.4 ? 'gut geladen' : rest >= 12.2 ? 'halb voll – laden' : 'schwach – laden und prüfen'}`,
      min < rest - 0.5 ? `Tiefpunkt beim Starten ${fmt(min)} V: ${min >= 9.6 ? 'Batterie startet kräftig' : 'bricht zu stark ein – Batterie vermutlich am Ende'}` : 'Kein Startvorgang erkannt (oder zu schnell für den Adapter).',
      `Danach ${fmt(last)} V: ${last >= 13.4 && last <= 14.9 ? 'Lichtmaschine lädt' : last > 14.9 ? 'zu hoch – Regler prüfen' : 'Ladung nicht erkennbar (Motor läuft? Intelligente Ladesteuerung kann auch niedriger sein)'}`
    ];
    $('measure').innerHTML = `<div class="tip">${list('ul', lines)}</div>`;
    say('Batterietest fertig.', 'ok');
  });
}

/* ================= Codieren ================= */
const HOW = { app: ['mit dieser App', 's1'], hw: ['Zusatzteil', 's2'], tool: ['anderes Werkzeug', ''], no: ['geht nicht', 's3'] };
function renderCatalog() {
  const items = CATALOG.filter(c => c.vehicle === S.vehicle || c.vehicle === S.brand || (c.vehicle === 'mb' && S.vehicle === 'mb-vito'));
  const order = { app: 0, hw: 1, tool: 2, no: 3 };
  $('catalog').innerHTML = items.length
    ? [...items].sort((a, b) => order[a.how] - order[b.how]).map(c => `<details><summary>${esc(c.title)} <span class="tag ${HOW[c.how][1]}">${HOW[c.how][0]}</span></summary>
      <p>${esc(c.what)}</p>${c.url ? `<p><a href="${c.url}" target="_blank" rel="noopener">Quelle / Anleitung</a></p>` : ''}</details>`).join('')
    : '<p class="mut">Für diesen Fahrzeugtyp ist nichts hinterlegt. Lesen, Sichern und die Expertenkonsole gehen trotzdem.</p>';
}
function renderT6() {
  const card = $('t6card');
  card.hidden = S.vehicle !== 'vw-t6';
  if (card.hidden) return;
  card.innerHTML = `<h2>T6: Start-Stopp dauerhaft aus</h2>
    <p class="mut">Zwei Wege aus VCDS-Anleitungen (lange Anpassung). Erst „Nur lesen“ drücken und das Protokoll ansehen. „Ausschalten“ speichert nur, wenn Lesen und Test exakt passen.</p>
    ${T6_STARTSTOP.map((m, i) => `<h3>${esc(m.label)}</h3><p class="mut">Werk ${hx(m.factory)} → Aus ${hx(m.off)}${m.login ? ` · Login ${m.login}` : ''}</p>
      <div class="row"><button data-do="t6Read" data-i="${i}" data-need>Nur lesen</button>
      <button class="p" data-do="t6Off" data-i="${i}" data-need>Ausschalten</button>
      <button data-do="t6Factory" data-i="${i}" data-need>Werkseinstellung</button></div>`).join('')}
    <div id="t6out" class="mono"></div>
    <p class="mut">Nach dem Speichern: Zündung aus, Fahrertür öffnen, 30 s warten, Motor starten und prüfen. Methode 1 und 2 nicht beide gleichzeitig – erst eine testen.</p>
    <h2>T6: Komfort-Schalter</h2>
    <p class="mut">Zentralelektrik (09), Werte aus VCDS-Anleitungen, an keinem Auto getestet. Geschrieben wird nur, wenn im Kanal 0 oder 1 steht; der alte Wert wird gesichert.</p>
    ${T6_SWITCHES.map((x, i) => `<p><b>${esc(x.label)}</b> <span class="tag" id="sw${i}">noch nicht gelesen</span> <a href="${x.url}" target="_blank" rel="noopener">Quelle</a></p>
      <div class="row"><button data-do="swRead" data-i="${i}" data-need>Stand lesen</button><button data-do="swOn" data-i="${i}" data-need>Ein</button><button data-do="swOff" data-i="${i}" data-need>Aus</button></div>`).join('')}`;
}
async function t6Switch(action, i) {
  const x = T6_SWITCHES[+i], value = action === 'on' ? 1 : 0;
  if (action !== 'read') {
    if (!await ackWrite()) return;
    if (!await ask(`<p><b>${esc(x.label)}</b> ${value ? 'einschalten' : 'ausschalten'}?</p><p class="mut">Zündung an, Motor aus. Der alte Wert wird gesichert.</p>`, 'Ja, ausführen')) return;
  }
  await op(action === 'read' ? 'Lese Schalter' : 'Ändere Schalter', async () => {
    const diag = need(), badge = v => { $('sw' + i).textContent = v === 1 ? 'ein' : v === 0 ? 'aus' : `Wert ${v}`; };
    await diag.run(async () => {
      if (action === 'read') { const r = await diag.readAdapt(x.mod, x.channel); badge(r.value); say(`Kanal ${x.channel} = ${r.value}`, 'ok'); return; }
      const r = await diag.writeAdapt(x.mod, x.channel, value, { vin: S.vin, expect: [0, 1] });
      badge(value);
      say(r.unchanged ? 'War schon so – nichts geändert.' : 'Gespeichert und geprüft. Zündung aus, 30 s warten, dann testen.', 'ok');
    });
  });
}
function renderSelects() {
  const mods = moduleList(S.vehicle, S.brand);
  const found = S.modules.filter(m => m.mod.unknown).map(m => m.mod);
  const label = m => m.bus === 'tp20' ? `${h2(m.addr)} ${m.name}` : `${m.name} (${m.req.toString(16).toUpperCase()})`;
  const opts = arr => arr.map(m => `<option value="${mods.concat(found).indexOf(m)}">${esc(label(m))}</option>`).join('');
  S.selectList = mods.concat(found);
  const writable = mods.filter(m => !isSafetyModule(m));
  $('vagCard').hidden = S.brand !== 'vw';
  $('vagMod').innerHTML = opts(writable.filter(m => m.bus === 'tp20'));
  const cluster = writable.find(m => m.addr === 0x17);
  if (cluster) $('vagMod').value = mods.indexOf(cluster);
  const isoW = writable.filter(m => m.bus !== 'tp20');
  $('didCard').hidden = !isoW.length;
  $('didMod').innerHTML = opts(isoW);
  $('resetMod').innerHTML = opts(writable);
  $('expMod').innerHTML = opts(S.selectList.filter(m => m.bus !== 'tp20'));
  $('conMod').innerHTML = opts(S.selectList) + '<option value="custom">Eigene Adresse (nur lesen)</option>';
  setBusy(!!S.busy);
}
const selected = id => {
  if ($(id).value === 'custom') {
    const req = parseInt($('conReq').value, 16), resp = parseInt($('conResp').value, 16);
    if (!(req >= 0 && req <= 0x7FF && resp >= 0 && resp <= 0x7FF)) throw new Error('Anfrage- und Antwort-ID als Hex angeben (000–7FF).');
    return moduleList(S.vehicle, S.brand).find(m => m.req === req && m.resp === resp) || { name: `Adresse ${req.toString(16).toUpperCase()}`, req, resp, unknown: true };
  }
  const m = S.selectList?.[+$(id).value];
  if (!m) throw new Error('Kein Steuergerät gewählt.');
  return m;
};
const intIn = (id, max, name, optional = false) => {
  const v = $(id).value.trim();
  if (!v && optional) return null;
  if (!/^\d+$/.test(v) || +v > max) throw new Error(`${name}: Zahl von 0 bis ${max} angeben.`);
  return +v;
};

async function t6(action, i) {
  const m = T6_STARTSTOP[+i];
  if (action !== 'read' && !await ackWrite()) return;
  if (action !== 'read' && !await ask(`<p><b>${action === 'off' ? 'Start-Stopp ausschalten' : 'Werkseinstellung zurückschreiben'}</b> über ${esc(m.label)}?</p><p class="mut">Zündung an, Motor aus. Die App speichert nur, wenn alles exakt passt.</p>`, 'Ja, ausführen')) return;
  await op(action === 'read' ? 'Lese Start-Stopp-Wert' : 'Ändere Start-Stopp', async () => {
    const diag = need();
    await diag.run(async () => {
      if (action === 'read') {
        const r = await diag.readAdapt(m.mod, m.channel, { login: m.login, long: true });
        $('t6out').textContent = `Antwort: ${hx(r.raw)}`;
        say(`Gelesen: ${hx(r.raw)}`, 'ok');
        return;
      }
      const [from, to] = action === 'off' ? [m.factory, m.off] : [m.off, m.factory];
      const r = await diag.writeLong(m.mod, m.channel, from, to, { login: m.login, vin: S.vin });
      $('t6out').textContent = r.unchanged ? 'War schon so eingestellt.' : 'Gespeichert und geprüft.';
      say(r.unchanged ? 'Schon so eingestellt – nichts geändert.' : 'Gespeichert. Jetzt Zündung aus, 30 s warten, dann testen.', 'ok');
    });
  });
}

async function adaptRead() {
  await op('Lese Anpassung', async () => {
    const diag = need(), mod = selected('vagMod'), ch = intIn('vagChan', 255, 'Kanal'), login = intIn('vagLogin', 99999, 'Login', true), long = $('vagLong').checked;
    await diag.run(async () => {
      const r = await diag.readAdapt(mod, ch, { login, long });
      $('adaptOut').textContent = long ? `Kanal ${ch}: ${hx(r.raw)}` : `Kanal ${ch} = ${r.value}`;
      say(`Kanal ${ch} gelesen.`, 'ok');
    });
  });
}
async function adaptWrite() {
  if (!await ackWrite()) return;
  let mod, ch, value, login;
  try { mod = selected('vagMod'); ch = intIn('vagChan', 255, 'Kanal'); value = intIn('vagNew', 65535, 'Neuer Wert'); login = intIn('vagLogin', 99999, 'Login', true); }
  catch (e) { return say(e.message, 'err'); }
  if ($('vagLong').checked) return say('Lange Anpassungen lassen sich hier nur lesen.', 'err');
  if (!await ask(`<p>In <b>${esc(mod.name)}</b> Kanal ${ch} auf <b>${value}</b> setzen?</p>`, 'Schreiben')) return;
  await op('Schreibe Anpassung', async () => {
    const diag = need();
    await diag.run(async () => {
      const r = await diag.writeAdapt(mod, ch, value, { login, vin: S.vin });
      $('adaptOut').textContent = r.unchanged ? `Wert war schon ${value}.` : `Kanal ${ch}: ${r.old} → ${value} (gesichert)`;
      say(r.unchanged ? 'Nichts geändert.' : 'Gespeichert und geprüft.', 'ok');
    });
  });
}
async function codingRead() {
  await op('Lese Codierung', async () => {
    const diag = need(), mod = selected('vagMod');
    await diag.run(async () => {
      const r = await diag.readCodingRaw(mod);
      $('codingOut').innerHTML = [`Teil ${esc(r.part || '?')} · SW ${esc(r.sw || '?')} · ${esc(r.system || '')}`,
        r.codingLen === 3 ? `Codierung: <b>${String(r.coding).padStart(7, '0')}</b>` : r.codingLen ? 'Lange Codierung (nur lesen und sichern):' : '',
        r.long ? esc(hx(r.long)) : ''].filter(Boolean).join('<br>');
      if (r.codingLen === 3) $('codingNew').value = String(r.coding).padStart(7, '0');
      say('Codierung gelesen.', 'ok');
    });
  });
}
async function codingWrite() {
  if (!await ackWrite()) return;
  let mod, code;
  try { mod = selected('vagMod'); code = intIn('codingNew', 8388607, 'Codierung'); }
  catch (e) { return say(e.message, 'err'); }
  if (!await ask(`<p>Codierung von <b>${esc(mod.name)}</b> auf <b>${String(code).padStart(7, '0')}</b> setzen?</p><p class="mut">Falsche Codierung kann Funktionen abschalten. Die alte wird gesichert.</p>`, 'Schreiben')) return;
  await op('Schreibe Codierung', async () => {
    const diag = need();
    await diag.run(async () => {
      const r = await diag.writeCoding(mod, code, { login: intIn('vagLogin', 99999, 'Login', true), vin: S.vin });
      say(r.unchanged ? 'Codierung war schon so.' : 'Codierung gespeichert und geprüft.', 'ok');
    });
  });
}

async function didRead() {
  await op('Lese Kennung', async () => {
    const diag = need(), mod = selected('didMod');
    const [hi, lo] = parseHex($('didId').value.padStart(4, '0'));
    await diag.run(async () => {
      const data = await diag.readDid(mod, hi * 256 + lo);
      $('didOut').textContent = `${hx(data)}   „${asc(data)}“`;
      $('didNew').value = hx(data);
      say('Gelesen.', 'ok');
    });
  });
}
async function didWrite() {
  if (!await ackWrite()) return;
  let mod, did, data, level, code;
  try {
    mod = selected('didMod');
    const [hi, lo] = parseHex($('didId').value.padStart(4, '0')); did = hi * 256 + lo;
    data = parseHex($('didNew').value);
    level = $('didLevel').value.trim() ? parseHex($('didLevel').value.trim().padStart(2, '0'))[0] : undefined;
    code = intIn('didCode', 4294967295, 'Login-Code', true) || 0;
  } catch (e) { return say(e.message, 'err'); }
  if (!await ask(`<p>In <b>${esc(mod.name)}</b> Kennung ${esc($('didId').value.toUpperCase())} auf <span class="mono">${hx(data)}</span> setzen?</p>`, 'Schreiben')) return;
  await op('Schreibe Kennung', async () => {
    const diag = need();
    await diag.run(async () => {
      const r = await diag.writeDid(mod, did, data, { level, code, vin: S.vin });
      say(r.unchanged ? 'Wert war schon so.' : 'Gespeichert und geprüft.', 'ok');
    });
  });
}

/* ---------- Meine Änderungen ---------- */
const describe = e => {
  const m = e.mod?.name || '?';
  if (e.type === 'adapt') return `${m}, Kanal ${e.channel}: ${e.before} → ${e.after}`;
  if (e.type === 'longadapt') return `${m}, Kanal ${e.channel} (lang): ${hx(e.before)} → ${hx(e.after)}`;
  if (e.type === 'coding') return `${m}, Codierung: ${String(e.before).padStart(7, '0')} → ${e.after == null ? '(Konsole)' : String(e.after).padStart(7, '0')}`;
  if (e.type === 'did') return `${m}, Kennung ${e.did.toString(16).toUpperCase().padStart(4, '0')}: ${hx(e.before)} → ${hx(e.after)}`;
  return `${m}, ${e.type} ${h2(e.lid ?? 0)}: ${hx(e.before || [])} → ${hx(e.after || [])}`;
};
function renderJournal() {
  const all = S.journal.all().slice().reverse(), open = new Set(S.journal.open().map(e => e.id));
  $('journal').innerHTML = all.length ? all.map(e => `<details><summary>${esc(describe(e))} <span class="tag ${open.has(e.id) ? 's2' : 's1'}">${esc(e.status)}</span></summary>
    <p class="mut">${new Date(e.time).toLocaleString('de-DE')}${e.vin ? ' · FIN …' + esc(e.vin.slice(-6)) : ''}</p>
    ${open.has(e.id) ? `<button data-do="undo" data-id="${e.id}" data-need>Zurücksetzen</button>` : ''}</details>`).join('')
    : `<p class="mut">Noch keine Änderungen.${S.demo ? ' (Demo speichert nicht dauerhaft.)' : ''}</p>`;
  document.querySelectorAll('#journal [data-need]').forEach(b => { b.disabled = !!S.busy || !S.elm; });
}
async function undoEntries(entries) {
  await op('Setze zurück', async () => {
    const diag = need();
    const failed = [];
    await diag.run(async () => {
      for (const e of entries) {
        try { await diag.undo(e, { vin: S.vin }); say(`Zurückgesetzt: ${describe(e)}`); }
        catch (err) { if (err instanceof Aborted) throw err; failed.push(`${describe(e)}: ${err.message}`); }
      }
    });
    if (failed.length) { await ask(`<p>Nicht zurückgesetzt:</p>${list('ul', failed)}`, 'OK'); say(`${failed.length} nicht zurückgesetzt.`, 'err'); }
    else say('Alles zurückgesetzt.', 'ok');
  });
}
async function undo(id) {
  const e = S.journal.all().find(x => x.id === id);
  if (e && await ask(`<p>Alten Wert zurückschreiben?</p><p>${esc(describe(e))}</p>`, 'Zurücksetzen')) await undoEntries([e]);
}
async function undoAll() {
  const entries = S.journal.open().filter(e => !e.vin || !S.vin || e.vin === S.vin).reverse();
  if (!entries.length) return say('Nichts zurückzusetzen.', 'ok');
  if (await ask(`<p>${entries.length} Änderung(en) rückgängig machen (neueste zuerst)?</p>`, 'Alle zurücksetzen')) await undoEntries(entries);
}
async function importJournal(file) {
  try { S.journal.merge(JSON.parse(await file.text())); renderJournal(); say('Sicherung geladen.', 'ok'); }
  catch (e) { say('Keine gültige Sicherungsdatei: ' + e.message, 'err'); }
}

/* ================= Mehr ================= */
async function usedCar() {
  await op('Gebrauchtwagen-Check', async () => {
    const diag = need(), elm = S.elm;
    const readPid = async n => { if (!elm.supported.has(n)) return null; const d = (await elm.pid(n))[0]; return d ? PIDS[n][2](d) : null; };
    const km = [];
    const std = await readPid(0xA6);
    if (std != null) km.push(['Kilometerzähler (OBD)', std]);
    if (elm.proto >= 6) await diag.run(async () => {
      for (const s of ODO[carKey()] || []) {
        try { const v = s.dec(await diag.readDid(s.mod, s.did)); if (v > 0 && v < 2e6) km.push([s.name, v]); }
        catch (e) { if (e instanceof Aborted) throw e; }
      }
    });
    const sinceKm = await readPid(0x31), sinceMin = await readPid(0x4E), warm = await readPid(0x30), milKm = await readPid(0x21);
    const stored = await elm.dtcs(3), permanent = await elm.dtcs(10).catch(() => []);
    const r = await elm.pid(1), ready = r.length ? parseReadiness(r[0]) : null;
    const open = ready ? ready.list.filter(x => !x[1]).length : 0;
    const flags = [];
    if (km.length > 1) {
      const main = km[0][1], max = Math.max(...km.map(k => k[1]));
      if (max - main > 1000) flags.push(`Ein Steuergerät kennt ${fmt(max - main, 0)} km mehr als „${km[0][0]}“ – Tachostand prüfen lassen.`);
    }
    if (sinceKm != null && sinceKm < 100) flags.push(`Fehlerspeicher wurde vor nur ${fmt(sinceKm, 0)} km gelöscht.`);
    if (warm != null && warm < 5) flags.push(`Seit dem Löschen erst ${warm} Warmstarts.`);
    if (permanent.length && !stored.length) flags.push('Permanente Fehler vorhanden, aber Speicher leer – spricht für kürzliches Löschen.');
    if (open > 1) flags.push(`${open} Selbsttests noch offen (oft nach dem Löschen).`);
    if (milKm > 0) flags.push(`Bereits ${fmt(milKm, 0)} km mit leuchtender Motorleuchte gefahren.`);
    if (stored.length) flags.push(`Gespeicherte Fehler: ${stored.join(', ')}`);
    $('usedOut').innerHTML = `<h3>Kilometerstände</h3>${km.length ? `<table>${km.map(([n, v]) => `<tr><td>${esc(n)}</td><td>${fmt(v, 0)} km</td></tr>`).join('')}</table>` : '<p class="mut">Dieses Auto meldet keinen Kilometerstand.</p>'}
      ${km.length < 2 ? '<p class="mut">Für einen Vergleich reicht eine Quelle nicht.</p>' : ''}
      <h3>Ergebnis</h3>${flags.length ? `<div class="s2">${list('ul', flags)}</div>` : '<p class="s1">Keine Auffälligkeiten gefunden.</p>'}
      <p class="mut">${sinceKm != null ? `Seit letztem Löschen: ${fmt(sinceKm, 0)} km${sinceMin != null ? ', ' + fmt(sinceMin / 60, 0) + ' h Motorlauf' : ''}. ` : ''}Ein Hinweis, kein Beweis: Kilometerstände können auch nach Tausch eines Steuergeräts abweichen.</p>`;
    say('Check fertig.', 'ok');
  });
}

async function explore() {
  await op('Datenforscher', async () => {
    const diag = need(), mod = selected('expMod');
    const [a, b] = parseHex($('expFrom').value.padStart(4, '0')), [c, d] = parseHex($('expTo').value.padStart(4, '0'));
    const from = a * 256 + b, to = c * 256 + d;
    if (to < from || to - from > 0x1000) throw new Error('Bereich: höchstens 1000 (hex) Kennungen auf einmal.');
    $('expOut').innerHTML = '<table id="expTable"><tr><th>Kennung</th><th>Hex</th><th>Text</th></tr></table>';
    S.explore = { module: mod.name, vin: S.vin, hits: [] };
    await diag.run(() => diag.explore(mod, from, to, (did, data) => {
      const id = did.toString(16).toUpperCase().padStart(4, '0');
      S.explore.hits.push({ did: id, hex: hx(data) });
      $('expTable').insertAdjacentHTML('beforeend', `<tr><td>${id}</td><td class="mono">${hx(data)}</td><td class="mono">${esc(asc(data))}</td></tr>`);
    }));
    say(`Fertig: ${S.explore.hits.length} Kennungen gefunden.`, 'ok');
  });
}
async function exportExplore() {
  if (!S.explore?.hits.length) return say('Erst forschen.', 'err');
  await shareFile(`forscher-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(S.explore, null, 1));
}

async function backupAll() {
  await op('Komplettsicherung', async () => {
    const diag = need();
    const out = { time: new Date().toISOString(), vin: S.vin, vehicle: S.vehicle, modules: [] };
    await diag.run(async () => {
      if (!S.modules.length) { $('modules').innerHTML = ''; await diag.scan(moduleList(S.vehicle, S.brand), addModule); }
      for (const m of S.modules) {
        const entry = { name: m.mod.name, address: m.mod.bus === 'tp20' ? h2(m.mod.addr) : m.mod.req.toString(16), ident: m.ident, dtcs: m.dtcs, values: {} };
        try {
          if (S.brand === 'vw' && m.kind === 'kwp') Object.assign(entry, { coding: await diag.readCodingRaw(m.mod) });
          else if (m.kind === 'uds') {
            const ranges = S.brand === 'ford' ? [[0xDE00, 0xDE3F]] : S.brand === 'vw' ? [[0x0600, 0x0600]] : [];
            for (const [a, b] of [...ranges, [0xF180, 0xF19F]])
              for (const h of await diag.explore(m.mod, a, b)) entry.values[h.did.toString(16).toUpperCase()] = hx(h.data);
          }
        } catch (e) { if (e instanceof Aborted) throw e; entry.error = e.message; }
        out.modules.push(entry);
      }
    });
    say(`Sicherung mit ${out.modules.length} Steuergeräten erstellt.`, 'ok');
    await shareFile(`komplettsicherung-${(S.vin || 'auto').slice(-6)}-${out.time.slice(0, 10)}.json`, JSON.stringify(out, null, 1));
  });
}

async function runConsole() {
  let requests, mod;
  try {
    requests = $('conIn').value.split('\n').map(l => l.trim()).filter(Boolean).map(parseHex);
    if (!requests.length) throw new Error('Keine Anfrage eingegeben.');
    mod = selected('conMod');
    requests.forEach(r => checkRequest(r, mod));
  } catch (e) { return say(e.message, 'err'); }
  const writes = requests.some(r => [0x11, 0x2E, 0x2F, 0x30, 0x3B].includes(r[0]) || (r[0] === 0x31 && r[1] !== 0xBA));
  if (writes && (!await ackWrite() || !await ask('<p>Diese Anfragen ändern etwas im Steuergerät. Ausführen?</p>', 'Ausführen'))) return;
  await op('Konsole', async () => {
    const diag = need();
    $('conOut').textContent = '';
    const out = line => { $('conOut').textContent += line + '\n'; };
    try {
      await diag.run(() => diag.raw(mod, requests, { vin: S.vin, onReply: (req, reply) => out(`> ${hx(req)}\n< ${reply.match(/../g).join(' ')}   ${asc(parseHex(reply))}`) }));
      say('Fertig.', 'ok');
    } catch (e) { out('! ' + e.message); throw e; }
  });
}

async function resetModule() {
  let mod;
  try { mod = selected('resetMod'); } catch (e) { return say(e.message, 'err'); }
  if (!await ackWrite() || !await ask(`<p><b>${esc(mod.name)}</b> neu starten?</p><p class="mut">Zündung an, Motor aus.</p>`, 'Neu starten')) return;
  await op('Neustart', async () => {
    const diag = need();
    await diag.run(() => diag.resetModule(mod));
    say('Neustart ausgelöst.', 'ok');
  });
}

function renderWeak() {
  const items = weakList();
  $('weak').innerHTML = items.length ? items.map(w => `<details><summary>${esc(w.title)}${w.codes ? ` <span class="tag">${esc(w.codes)}</span>` : ''}</summary><p>${esc(w.text)}</p>
    ${w.url ? `<p><a href="${w.url}" target="_blank" rel="noopener">Quelle</a></p>` : ''}</details>`).join('') : '<p class="mut">Für diese Marke nichts hinterlegt.</p>';
}
function renderService() {
  const items = SERVICE.filter(s => (s.vehicle ? s.vehicle === S.vehicle : s.brand === S.brand));
  $('service').innerHTML = items.length ? items.map(s => `<details><summary>${esc(s.title)}</summary>${list('ol', s.steps)}
    ${s.note ? `<p class="mut">${esc(s.note)}</p>` : ''}<p><a href="${s.url}" target="_blank" rel="noopener">Quelle</a></p></details>`).join('')
    : `<p class="mut">Für dieses Fahrzeug nichts hinterlegt.${S.brand === 'vw' ? ' Manche VW: Kombiinstrument, Anpassung Kanal 2 (siehe Codieren).' : ''}</p>`;
}

async function copyLog() {
  const head = `OBD2-App Protokoll · ${new Date().toLocaleString('de-DE')} · ${S.vehicle}${S.elm ? ' · ' + (S.elm.info || '') + ' · Protokoll ' + S.elm.proto : ''}`;
  await shareText('OBD2-Protokoll', maskVin([head, '', ...S.log.slice(-150), '', '--- Rohdaten ---', ...S.raw.slice(-200)].join('\n')));
}

/* ================= Bedienung ================= */
const actions = {
  connectBle: () => connect(bleTransport, 'Bluetooth'),
  connectSerial: () => connect(serialTransport, 'USB/COM'),
  demo: d => connect(async () => simTransport(d.car, { delay: 15 }), 'Demo'),
  disconnect: async () => { await disconnect(); say('Getrennt.'); },
  quickRead, scan: () => scanModules(false), deepScan: () => scanModules(true),
  clearStd: clearStandard, clearModule: d => clearModule(+d.i), share: shareReport,
  liveToggle, hud: hudToggle, hudMirror: () => $('hudview').classList.toggle('mirror'), voice: voiceToggle,
  tripReset: () => { S.trip = null; $('coachGrid').innerHTML = ''; say('Neue Fahrt.'); },
  record: toggleRecord, exportCsv, accel: accelStart, battery: batteryTest,
  t6Read: d => t6('read', d.i), t6Off: d => t6('off', d.i), t6Factory: d => t6('factory', d.i),
  adaptRead, adaptWrite, codingRead, codingWrite, didRead, didWrite,
  undo: d => undo(d.id), undoAll, exportJournal: () => shareFile(`aenderungen-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(S.journal.all(), null, 1)),
  usedCar, explore, exportExplore, backupAll, console: runConsole, reset: resetModule, copyLog,
  autoCheck, goErrors: () => document.querySelector('nav button[data-tab="errors"]').click(),
  scanValues: () => scanValues(false), refreshValues: () => scanValues(true),
  val: d => openValue(d.key), pin: d => togglePin(d.key), valClose: () => { unlockAudio(); $('valDlg').close(); }, preset: d => preset(d.p),
  swRead: d => t6Switch('read', d.i), swOn: d => t6Switch('on', d.i), swOff: d => t6Switch('off', d.i)
};
document.addEventListener('click', e => {
  const b = e.target.closest('[data-do]');
  if (!b || b.disabled) return;
  const run = actions[b.dataset.do];
  if (run) Promise.resolve(run(b.dataset)).catch(err => say('⚠ ' + err.message, 'err'));
});
$('stop').onclick = () => { S.stops++; S.diag?.stop(); S.liveOn = false; S.accel = null; say('Stopp.', 'err'); };
document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  document.querySelectorAll('nav button').forEach(x => x.setAttribute('aria-selected', x === b));
  document.querySelectorAll('main section').forEach(s => s.classList.toggle('on', s.id === b.dataset.tab));
  window.scrollTo(0, 0);
});
$('q').oninput = lookup;
$('valSearch').oninput = renderFound;
$('valDlg').onclose = closeValue;
$('valChart').onpointermove = chartHover; $('valChart').onpointerdown = chartHover;
$('demoRun').onchange = () => { if (S.demo) S.demo.running = $('demoRun').checked; };
$('vehicle').innerHTML = VEHICLES.filter(v => v[0] !== 'auto').map(([k, n]) => `<option value="${k}">${n}</option>`).join('');
$('vehicle').onchange = () => { if (S.elm && S.vin) store.setItem('veh-' + S.vin, $('vehicle').value); setVehicle($('vehicle').value); };
$('conMod').onchange = () => { $('conCustom').hidden = $('conMod').value !== 'custom'; };
$('price').value = store.getItem('price') || '';
$('price').onchange = () => store.setItem('price', $('price').value);
$('importFile').onchange = e => { const f = e.target.files[0]; if (f) importJournal(f); e.target.value = ''; };
$('logBox').ontoggle = () => { $('log').textContent = S.log.join('\n'); $('raw').textContent = maskVin(S.raw.join('\n')); };
$('serialBtn').hidden = !navigator.serial;
$('iosHint').hidden = !(isIOS && !navigator.bluetooth);
setVehicle('other'); renderConn(); renderJournal();
})();
