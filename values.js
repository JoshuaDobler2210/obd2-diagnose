'use strict';
// Messwerte aus der Datenbank (values-data.js): Abfragen zusammenstellen und Antworten umrechnen. Nur Lesen.
(() => {
const D = typeof module !== 'undefined' ? require('./values-data.js') : window.VALUE_DATA;
const hex = n => n.toString(16).toUpperCase();

const setKey = (vehicle, brand) => (vehicle === 'vw-t6' ? 'vw-t6' : vehicle === 'mb-citan' ? 'citan' : D.sets[brand] ? brand : null);

function commands(key) {
  return (D.sets[key] || []).map(([req, resp, svc, did, din, module, signals]) => {
    const id = `${hex(req)}-${svc}${did}`;
    return {
      id, mod: { req, resp, name: module }, din,
      request: [parseInt(svc, 16), ...did.match(/../g).map(h => parseInt(h, 16))],
      signals: signals.map(([n, c, u, bix, len, opt]) => ({ id: `${id}-${bix}-${len}`, name: D.names[n], cat: D.cats[c], unit: D.units[u], bix, len, opt }))
    };
  });
}

// data = Antwort ohne Dienst und Kennung. null = kein gültiger Wert
function decode({ bix, len, opt }, data) {
  if (bix + len > data.length * 8) return null;
  let raw = 0;
  if (opt.l) for (let i = (bix + len) / 8 - 1; i >= bix / 8; i--) raw = raw * 256 + data[i];
  else for (let i = bix; i < bix + len; i++) raw = raw * 2 + ((data[i >> 3] >> (7 - (i & 7))) & 1);
  if (opt.s && raw >= 2 ** (len - 1)) raw -= 2 ** len;
  if (opt.map) return opt.map[raw] ?? null;
  let v = raw * (opt.m ?? 1) / (opt.d ?? 1) + (opt.a ?? 0);
  const eps = 1e-6;
  if ((opt.nl != null && v <= opt.nl + eps) || (opt.nh != null && v >= opt.nh - eps)) return null;
  if ((opt.lo != null && v < opt.lo - eps) || (opt.hi != null && v > opt.hi + eps)) return null; // unplausibel: lieber nichts zeigen
  if (opt.cv === 'offon') return v ? 'an' : 'aus';
  if (opt.cv === 'noyes') return v ? 'ja' : 'nein';
  if (opt.cv === 'F') v = (v - 32) * 5 / 9;
  else if (opt.cv === 'psi') v *= 0.0689476;
  else if (opt.cv === 'mi') v *= 1.609344;
  return v;
}

const api = { setKey, commands, decode };
if (typeof module !== 'undefined') module.exports = api;
else window.VALUES = api;
})();
