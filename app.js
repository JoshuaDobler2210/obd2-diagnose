'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let elm = null, live = false;
const log = s => { $('raw').textContent = ($('raw').textContent + s + '\n').slice(-20000); };
const status = s => { $('status').textContent = s; };

/* ---------- Verbindungen ---------- */
async function bleTransport() {
  if (!navigator.bluetooth) throw new Error('Dieser Browser kann kein Bluetooth. Chrome oder Edge (Android/PC) verwenden.');
  const services = [0xfff0, 0xffe0, 0x18f0, 'e7810a71-73ae-499d-8c15-faa9aef0c3f2', '49535343-fe7d-4ae5-8fa9-9fafd205e455'];
  const dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: services });
  const gatt = await dev.gatt.connect();
  for (const s of await gatt.getPrimaryServices()) {
    const cs = await s.getCharacteristics();
    const n = cs.find(c => c.properties.notify || c.properties.indicate);
    const w = cs.find(c => c.properties.write || c.properties.writeWithoutResponse);
    if (!n || !w) continue;
    const t = {
      async write(str) {
        const data = new TextEncoder().encode(str);
        if (w.properties.writeWithoutResponse) await w.writeValueWithoutResponse(data); else await w.writeValueWithResponse(data);
      },
      close: () => dev.gatt.disconnect()
    };
    await n.startNotifications();
    n.addEventListener('characteristicvaluechanged', e => t.onData?.(new TextDecoder().decode(e.target.value)));
    dev.addEventListener('gattserverdisconnected', () => disconnected());
    return t;
  }
  gatt.disconnect();
  throw new Error('Kein passender Datenkanal gefunden.');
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
        for (;;) { const { value, done } = await reader.read(); if (done) break; const s = new TextDecoder().decode(value); got += s; t.onData?.(s); }
      } catch (e) { log('Lesefehler: ' + e.message); } finally { reader.releaseLock(); }
    })();
    await t.write('ATI\r');
    await new Promise(r => setTimeout(r, 1500));
    if (got.includes('>')) return t;
    await t.close();
  }
  throw new Error('Adapter antwortet nicht. Richtigen Port gewählt?');
}

function demoTransport() {
  let cleared = false;
  const f = (d, ecu = '7E8') => ecu + d.length.toString(16).padStart(2, '0') + d.map(x => x.toString(16).padStart(2, '0')).join('');
  const t = {
    close() {},
    async write(s) {
      const c = s.trim();
      let r = 'OK';
      const j = () => Math.floor(Math.random() * 6);
      const vals = { 0x04: [60 + j()], 0x05: [132], 0x0C: [13, 40 + j() * 8], 0x0D: [0], 0x0F: [63 + j()], 0x10: [1, 100 + j() * 9], 0x11: [38 + j()], 0x42: [55, 200 + j()], 0x07: [145] };
      if (c === 'ATZ') r = 'ELM327 v1.5 (Demo)';
      else if (c === 'ATDPN') r = 'A6';
      else if (c === '0100') r = f([0x41, 0, 0x1A, 0x1B, 0x80, 0x01]).toUpperCase();
      else if (c === '0120') r = f([0x41, 0x20, 0, 0, 0, 0x01]);
      else if (c === '0140') r = f([0x41, 0x40, 0x40, 0, 0, 0]);
      else if (c === '0101') r = f([0x41, 1, cleared ? 0 : 0x83, 0x07, 0x65, cleared ? 0x65 : 0x01]);
      else if (c === '03') r = cleared ? f([0x43, 0]) : '7E81008430303010420\r7E82101710000000000';
      else if (c === '07') r = cleared ? f([0x47, 0]) : f([0x47, 1, 0x04, 0x42]);
      else if (c === '0A') r = cleared ? f([0x4A, 0]) : f([0x4A, 1, 0x04, 0x20]);
      else if (c === '04') { cleared = true; r = f([0x44]); }
      else if (c === '0902') r = '7E81014490201574442\r7E82144454D4F303030\r7E82230303030303031';
      else if (c.startsWith('02')) { const n = parseInt(c.slice(2, 4), 16); const d = n === 2 ? [3, 1] : vals[n]; r = d && !cleared ? f([0x42, n, 0, ...d]) : 'NO DATA'; }
      else if (c.startsWith('01')) { const n = parseInt(c.slice(2), 16); r = vals[n] ? f([0x41, n, ...vals[n]]) : 'NO DATA'; }
      setTimeout(() => t.onData(r.toUpperCase() + '\r\r>'), 10);
    }
  };
  return t;
}

async function connect(make, label) {
  try {
    await disconnect();
    status('Verbinde …');
    const t = await make();
    const e = new Elm(t, log);
    try { status('Suche Fahrzeug … (bis zu 20 s)'); await e.init(); }
    catch (err) { await t.close(); throw err; }
    elm = e;
    document.querySelectorAll('.need').forEach(b => b.disabled = false);
    $('bOff').disabled = false;
    status('Verbunden (' + label + ')');
  } catch (e) { status('⚠ ' + e.message); log(e.message); }
}
function disconnected(msg = 'Verbindung getrennt') {
  live = false; elm = null; $('bLive').textContent = 'Start';
  document.querySelectorAll('.need').forEach(b => b.disabled = true);
  $('bOff').disabled = true;
  status(msg);
}
async function disconnect() { if (!elm) return; const t = elm.t; disconnected('Nicht verbunden'); await t.close(); }

/* ---------- Darstellung ---------- */
const sevText = { 3: 'Sofort prüfen', 2: 'Bald prüfen', 1: 'Beobachten' };
const list = (tag, items) => `<${tag}>${items.map(i => `<li>${esc(i)}</li>`).join('')}</${tag}>`;
function codeCard(code, kind, car) {
  const x = explain(code);
  const url = 'https://duckduckgo.com/?q=' + encodeURIComponent(`${code} ${car || ''} Fehlercode Ursache`);
  return `<details><summary><span class="code">${esc(code)}</span>${esc(x.title)}
    <span class="tag s${x.sev}">${sevText[x.sev]}</span>${kind ? `<span class="tag">${kind}</span>` : ''}</summary>
    <h3>Mögliche Ursachen</h3>${list('ul', x.causes)}<h3>Fehlerbehebung</h3>${list('ol', x.steps)}
    <p><a href="${url}" target="_blank" rel="noopener">Zu diesem Code im Web suchen</a></p></details>`;
}

async function guarded(fn) {
  const btns = [...document.querySelectorAll('.need')];
  if (!elm) return;
  btns.forEach(b => b.disabled = true);
  try { await fn(); } catch (e) { status('⚠ ' + e.message); log(e.message); }
  finally { if (elm) btns.forEach(b => b.disabled = false); }
}

async function readAll() {
  status('Lese Fehler …');
  $('result').innerHTML = '<p class="mut">Lese …</p>'; $('car').textContent = '';
  try {
    const stored = await elm.dtcs(3), pending = await elm.dtcs(7), permanent = await elm.dtcs(10);
    let vin = '';
    try { vin = parseVin(await elm.request('0902', 10000), elm.proto); } catch (e) { log(e.message); }
    let freeze = null;
    try { freeze = await elm.freeze(); } catch (e) { log(e.message); }
    const mil = (await elm.pid(1)).some(d => d[0] & 128);
    $('car').textContent = `${new Date().toLocaleString('de-DE')}${vin ? ' · FIN ' + vin : ''} · Motorleuchte ${mil ? 'AN' : 'aus'}`;
    const all = [...stored.map(c => [c, 'gespeichert']), ...pending.map(c => [c, 'vorläufig']), ...permanent.map(c => [c, 'permanent'])];
    let html = all.length ? all.map(([c, k]) => codeCard(c, k, '')).join('')
      : '<p class="s1"><b>Keine genormten Motor-/Abgasfehler gemeldet.</b></p><p class="mut">Airbag, ABS usw. werden hierbei nicht geprüft.</p>';
    if (freeze) html += `<h3>Freeze Frame zu ${esc(freeze.code)}</h3>${list('ul', freeze.values.map(v => `${v[0]}: ${v[1]} ${v[2]}`))}`;
    $('result').innerHTML = html;
    status('Fertig: ' + all.length + ' Einträge');
  } catch (e) {
    $('result').innerHTML = '<p class="s3">Auslesen fehlgeschlagen. Es wurde nichts Verlässliches gelesen.</p>';
    throw e;
  }
}

async function liveLoop() {
  const ids = Object.keys(PIDS).map(Number).filter(n => elm.supported.has(n));
  $('values').innerHTML = ids.map(n => `<div class="val">${PIDS[n][0]}<b id="v${n}">–</b><span class="mut">${PIDS[n][1]}</span></div>`).join('') || '<p>Keine Live-Werte verfügbar.</p>';
  while (live && elm && ids.length) {
    for (const n of ids) {
      if (!live || !elm) break;
      const d = (await elm.pid(n))[0];
      $('v' + n).textContent = d ? PIDS[n][2](d).toLocaleString('de-DE', { maximumFractionDigits: 1 }) : '–';
    }
    await new Promise(r => setTimeout(r, 200));
  }
}

async function readiness() {
  const all = await elm.pid(1);
  if (!all.length) throw new Error('Kein Status erhalten.');
  const r = parseReadiness(all[0]); // erstes antwortendes Steuergerät (Motor)
  const open = r.list.filter(x => !x[1]).length;
  $('monitors').innerHTML = `<p>${r.diesel ? 'Diesel' : 'Benziner'} · Motorleuchte ${r.mil ? '<b class="s3">AN</b>' : 'aus'} · ${r.count} Fehler</p>`
    + list('ul', r.list.map(([n, ok]) => `${ok ? '✔' : '✖'} ${n}: ${ok ? 'bereit' : 'noch nicht geprüft'}`))
    + `<p class="${open || r.mil ? 's2' : 's1'}">${r.mil ? 'Mit Motorleuchte keine AU möglich.' : open ? open + ' Prüfungen offen: gemischt weiterfahren (Stadt, Landstraße, Autobahn).' : 'Alle Prüfungen abgeschlossen.'}</p>`;
}

/* ---------- Bedienung ---------- */
$('bBle').onclick = () => connect(bleTransport, 'Bluetooth LE');
$('bSer').onclick = () => connect(serialTransport, 'seriell');
$('bDemo').onclick = () => connect(async () => demoTransport(), 'DEMO – erfundene Werte');
$('bOff').onclick = disconnect;
$('bRead').onclick = () => guarded(readAll);
$('bClear').onclick = () => {
  if (!confirm('Fehler wirklich löschen?\n\nFreeze Frame und AU-Prüfstatus gehen dabei verloren. Die Ursache wird NICHT behoben. Nur bei Zündung an und Motor aus.')) return;
  guarded(async () => { await elm.clear(); await readAll(); });
};
$('bPrint').onclick = () => { document.querySelectorAll('#result details').forEach(d => d.open = true); print(); };
$('bReady').onclick = () => guarded(readiness);
$('bLive').onclick = async () => {
  if (live) { live = false; $('bLive').textContent = 'Start'; return; }
  if (!elm) return;
  live = true; $('bLive').textContent = 'Stopp';
  try { await liveLoop(); } catch (e) { status('⚠ ' + e.message); live = false; $('bLive').textContent = 'Start'; }
};
document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  document.querySelectorAll('nav button').forEach(x => x.setAttribute('aria-selected', x === b));
  document.querySelectorAll('section').forEach(s => s.classList.toggle('on', s.id === b.dataset.t));
  if (b.dataset.t !== 'live') { live = false; $('bLive').textContent = 'Start'; }
});
$('q').oninput = () => {
  const q = $('q').value.trim().toLowerCase();
  if (!q) { $('hits').innerHTML = ''; return; }
  let keys = Object.keys(DB).filter(k => k.toLowerCase().startsWith(q) || DB[k].t.toLowerCase().includes(q)).sort().slice(0, 30);
  if (!keys.length && /^[pcbu][0-3][0-9a-f]{3}$/.test(q)) keys = [q.toUpperCase()];
  $('hits').innerHTML = keys.map(k => codeCard(k)).join('') || '<p class="mut">Nichts gefunden.</p>';
};
