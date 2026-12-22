'use strict';
// Markenwissen: Steuergeräte-Adressen, Live-Werte, Schwachstellen, Service, Codier-Katalog.
// Quellen und Lizenzen: NOTICE.md
(() => {
const u16 = d => d[0] * 256 + d[1];
const s16 = d => (u16(d) > 0x7FFF ? u16(d) - 0x10000 : u16(d));
const u24 = d => d[0] * 65536 + d[1] * 256 + d[2];
const u32 = d => d[0] * 16777216 + u24(d.slice(1));
const r16 = d => (u16(d) === 0xFFFF ? NaN : u16(d)); // FFFF = kein Wert
const r24 = d => (u24(d) === 0xFFFFFF ? NaN : u24(d));
// Renault-Reifendruck: 4 x 16 Bit, Rohwert x 0,75 = kPa
const tyre = i => d => { const raw = u16(d.slice(2 * i)); return raw > 0 && raw < 1023 ? raw * 0.75 / 100 : NaN; };

// ---------- Fahrzeugauswahl ----------
const VEHICLES = [
  ['auto', 'Automatisch (aus Fahrgestellnummer)', null],
  ['vw-t6', 'VW T6 (Transporter/Multivan)', 'vw'],
  ['vw', 'VW – anderes Modell', 'vw'],
  ['mb-citan', 'Mercedes Citan (W415)', 'mercedes'],
  ['mb-vito', 'Mercedes Vito (W447)', 'mercedes'],
  ['mb', 'Mercedes – anderes Modell', 'mercedes'],
  ['ford', 'Ford', 'ford'],
  ['other', 'Andere Marke', 'other']
];
const YEAR = { A: 2010, B: 2011, C: 2012, D: 2013, E: 2014, F: 2015, G: 2016, H: 2017, J: 2018, K: 2019, L: 2020, M: 2021, N: 2022, P: 2023, R: 2024, S: 2025, T: 2026 };
function decodeVin(vin) {
  if (!vin || vin.length !== 17) return null;
  const wmi = vin.slice(0, 3), series = vin.slice(3, 6);
  let brand = null, model = null;
  if (/^(WF0|1FA|1FM|1FT|2FM|3FA)/.test(vin)) brand = 'ford';
  else if (/^(WVW|WV1|WV2|WVG)/.test(vin)) brand = 'vw';
  else if (/^(WDB|WDD|WDF|W1K|W1N|W1V|WDC|W1Y|VSA)/.test(vin)) brand = 'mercedes';
  const year = YEAR[vin[9]] || null;
  if (brand === 'vw') { model = /^(WV1|WV2)/.test(wmi) && /^7[EFHJ]/.test(vin.slice(6, 8)) && (!year || year >= 2016) ? 'vw-t6' : 'vw'; }
  if (brand === 'mercedes') { model = series === '415' ? 'mb-citan' : series === '447' ? 'mb-vito' : 'mb'; }
  if (brand === 'ford') model = 'ford';
  return { brand, model, year };
}

// ---------- Steuergeräte ----------
const vwu = (req, resp, name, safety, alt) => ({ req, resp, name, safety, alt }); // alt = TP2.0-Adresse desselben Geräts
const VW_UDS = [
  vwu(0x7E0, 0x7E8, 'Motor', false, 0x01), vwu(0x7E1, 0x7E9, 'Getriebe (DSG)', false, 0x02), vwu(0x7E2, 0x7EA, 'Motor 2', false, 0x11),
  vwu(0x710, 0x77A, 'Diagnose-Gateway', false, 0x19), vwu(0x713, 0x77D, 'ABS/ESP (Bremsen)', true, 0x03), vwu(0x714, 0x77E, 'Kombiinstrument', false, 0x17),
  vwu(0x715, 0x77F, 'Airbag', true, 0x15), vwu(0x712, 0x77C, 'Lenkhilfe', true, 0x44), vwu(0x70E, 0x778, 'Zentralelektrik (Bordnetz)', false, 0x09),
  vwu(0x746, 0x7B0, 'Klimaanlage', false, 0x08), vwu(0x70F, 0x779, 'Allradkupplung', false, 0x22), vwu(0x70A, 0x774, 'Einparkhilfe', false, 0x76),
  vwu(0x70B, 0x775, 'Reifendruckkontrolle', false, 0x65), vwu(0x70C, 0x776, 'Lenksäulenelektronik', false, 0x16), vwu(0x773, 0x7DD, 'Radio/Navigation', false, 0x56),
  vwu(0x74A, 0x7B4, 'Tür Fahrer', false, 0x42), vwu(0x74B, 0x7B5, 'Tür Beifahrer', false, 0x52), vwu(0x757, 0x7C1, 'Radar (Abstandsregelung)', false, 0x13),
  vwu(0x767, 0x7D1, 'Notruf')
];
const TP = (addr, name, safety) => ({ bus: 'tp20', addr, name, safety });
const VW_TP20 = [
  TP(0x01, 'Motor'), TP(0x02, 'Getriebe'), TP(0x03, 'ABS/ESP (Bremsen)', true), TP(0x04, 'Lenkwinkelgeber'),
  TP(0x05, 'Zugang/Startberechtigung'), TP(0x06, 'Sitz Beifahrer'), TP(0x07, 'Anzeige-/Bedieneinheit'), TP(0x08, 'Klima/Heizung'),
  TP(0x09, 'Zentralelektrik (Bordnetz)'), TP(0x10, 'Einparkhilfe 2'), TP(0x11, 'Motor 2'), TP(0x13, 'Abstandsregelung (ACC)'),
  TP(0x14, 'Fahrwerksdämpfung'), TP(0x15, 'Airbag', true), TP(0x16, 'Lenksäulenelektronik'), TP(0x17, 'Kombiinstrument'),
  TP(0x18, 'Standheizung'), TP(0x19, 'Diagnose-Gateway'), TP(0x20, 'Fernlichtassistent'), TP(0x22, 'Allradkupplung'),
  TP(0x23, 'Bremskraftverstärker', true), TP(0x25, 'Wegfahrsperre'), TP(0x26, 'Dachelektronik'), TP(0x29, 'Licht links'),
  TP(0x34, 'Niveauregelung'), TP(0x35, 'Zentralverriegelung'), TP(0x36, 'Sitz Fahrer'), TP(0x37, 'Navigation'), TP(0x39, 'Licht rechts'),
  TP(0x42, 'Tür Fahrer'), TP(0x44, 'Lenkhilfe', true), TP(0x46, 'Komfortsystem'), TP(0x47, 'Soundsystem'), TP(0x52, 'Tür Beifahrer'),
  TP(0x53, 'Feststellbremse', true), TP(0x55, 'Leuchtweitenregelung'), TP(0x56, 'Radio'), TP(0x57, 'TV-Tuner'), TP(0x61, 'Batterieregelung'),
  TP(0x62, 'Tür hinten links'), TP(0x65, 'Reifendruckkontrolle'), TP(0x67, 'Sprachbedienung'), TP(0x68, 'Wischer'),
  TP(0x69, 'Anhängerfunktion'), TP(0x6C, 'Rückfahrkamera'), TP(0x72, 'Tür hinten rechts'), TP(0x75, 'Telematik'),
  TP(0x76, 'Einparkhilfe'), TP(0x77, 'Telefon')
];
const fd = (req, name, safety) => ({ req, resp: req + 8, name, safety });
const FORD = [
  fd(0x7E0, 'Motor (PCM)'), fd(0x7E1, 'Getriebe (TCM)'), fd(0x726, 'Karosserie (BCM)'), fd(0x720, 'Kombiinstrument (IPC)'),
  fd(0x760, 'ABS/ESP (Bremsen)', true), fd(0x737, 'Airbag (RCM)', true), fd(0x730, 'Lenkhilfe (PSCM)', true), fd(0x733, 'Klima (HVAC)'),
  fd(0x7D0, 'Multimedia (APIM)'), fd(0x727, 'Audio (ACM)'), fd(0x764, 'Abstandsregelung (CCM)'), fd(0x706, 'Frontkamera (IPMA)'),
  fd(0x716, 'Gateway (GWM)'), fd(0x736, 'Einparkhilfe (PAM)'), fd(0x724, 'Lenksäule (SCCM)'), fd(0x740, 'Tür Fahrer'), fd(0x741, 'Tür Beifahrer')
];
const MERCEDES = [
  { req: 0x7E0, resp: 0x7E8, name: 'Motor' }, { req: 0x7E1, resp: 0x7E9, name: 'Getriebe' },
  { req: 0x7E2, resp: 0x7EA, name: 'ESP (Bremsen)', safety: true }, { req: 0x7E5, resp: 0x7ED, name: 'Steuergerät 7E5', unknown: true },
  ...Array.from({ length: 0x20 }, (_, n) => {
    const known = { 1: 'Kombiinstrument', 2: 'Zündschloss (EZS)' }[n];
    return { req: 0x602 + 8 * n, resp: 0x480 + n, name: known || `Mercedes-Steuergerät ${(0x602 + 8 * n).toString(16).toUpperCase()}`, unknown: !known };
  })
];
// Citan = Renault Kangoo-Technik: Renault-Adressen (aus DDT4All), KWP2000 mit Sitzung 10 C0 oder UDS
const rn = (req, resp, name, safety) => ({ req, resp, name, safety, renault: true });
const CITAN = [
  rn(0x7E0, 0x7E8, 'Motor'), rn(0x7E1, 0x7E9, 'Getriebe'), rn(0x745, 0x765, 'Karosserie-Zentrale (UCH)'),
  rn(0x743, 0x763, 'Kombiinstrument'), rn(0x740, 0x760, 'ABS/ESP (Bremsen)', true), rn(0x742, 0x762, 'Lenkhilfe', true),
  rn(0x752, 0x772, 'Airbag', true), rn(0x755, 0x775, 'Feststellbremse', true), rn(0x744, 0x764, 'Klimaanlage'),
  rn(0x74E, 0x76E, 'Einparkhilfe'), rn(0x74D, 0x76D, 'Motorraum-Verteiler (UPC)'), rn(0x758, 0x778, 'Reifendruckkontrolle'),
  rn(0x712, 0x732, 'Audio'), rn(0x747, 0x767, 'Navigation'), rn(0x751, 0x771, 'Fernlichtsystem'), rn(0x748, 0x768, 'Allrad')
];
const GENERIC = Array.from({ length: 8 }, (_, i) => ({ req: 0x7E0 + i, resp: 0x7E8 + i, unknown: i > 1,
  name: ['Motor', 'Getriebe'][i] || `Steuergerät ${(0x7E0 + i).toString(16).toUpperCase()}` }));
function moduleList(vehicle, brand) {
  if (vehicle === 'mb-citan') return CITAN;
  if (vehicle === 'vw-t6') return [...VW_UDS.slice(0, 2), VW_UDS[3], VW_UDS[5], ...VW_TP20];
  if (brand === 'vw') return [...VW_UDS, ...VW_TP20];
  if (brand === 'ford') return FORD;
  if (brand === 'mercedes') return MERCEDES;
  return GENERIC;
}

// ---------- Herstellerwerte (UDS). Community-Daten (OBDb), Verfügbarkeit je nach Auto ----------
const L = (req, resp, did, name, unit, dec, extra = {}) => ({ mod: { req, resp, name: req === 0x7E0 ? 'Motor' : 'Steuergerät' }, did, name, unit, dec, ...extra });
const vwm = (did, name, unit, dec, extra) => L(0x7E0, 0x7E8, did, name, unit, dec, extra);
const LIVE = {
  vw: [
    vwm(0x11BD, 'Öltemperatur', '°C', d => u16(d) / 10 - 273.1, { oil: true }),
    vwm(0x11BC, 'Ölstand (Sensor)', 'mm', d => s16(d) / 250),
    vwm(0x114E, 'Rußmasse Partikelfilter', 'g', d => s16(d) / 100, { diesel: true }),
    vwm(0x1156, 'km seit Regeneration', 'km', d => u32(d) / 1000, { diesel: true }),
    vwm(0x11B2, 'Abgas vor Partikelfilter', '°C', d => u16(d) / 10 - 273.1, { diesel: true, dpf: true }),
    vwm(0x1153, 'Aschemenge Partikelfilter', 'l', d => s16(d) / 100, { diesel: true }),
    L(0x7E1, 0x7E9, 0x2104, 'Getriebeöltemperatur (DSG)', '°C', d => d[0] - 40),
    L(0x7E1, 0x7E9, 0x102B, 'Kupplung 1 Temperatur', '°C', d => d[0]),
    L(0x7E1, 0x7E9, 0x102C, 'Kupplung 2 Temperatur', '°C', d => d[0]),
    L(0x710, 0x77A, 0x2A07, 'Batteriespannung', 'V', d => u16(d) / 1000 + 4),
    L(0x710, 0x77A, 0x2A0C, 'Batterie-Ladestand', '%', d => d[0]),
    L(0x710, 0x77A, 0x2A0B, 'Batterietemperatur', '°C', d => d[0] - 40),
    L(0x714, 0x77E, 0x220C, 'Außentemperatur (Tacho)', '°C', d => d[0] / 2 - 50),
    L(0x714, 0x77E, 0x2206, 'Tankinhalt', 'l', d => d[0])
  ],
  ford: [
    L(0x7E0, 0x7E8, 0x1310, 'Öltemperatur', '°C', d => u16(d) / 100 - 40, { oil: true }),
    L(0x7E0, 0x7E8, 0x0415, 'Öldruck', 'kPa', s16),
    L(0x7E0, 0x7E8, 0x054B, 'Restlebensdauer Öl', '%', d => d[0]),
    L(0x7E0, 0x7E8, 0x054C, 'Ölverdünnung durch Kraftstoff', '%', d => d[0]),
    L(0x7E0, 0x7E8, 0x0579, 'Rußbeladung Partikelfilter', '%', u16, { diesel: true }),
    L(0x7E0, 0x7E8, 0x0487, 'AdBlue-Vorrat', 'l', d => d[0] / 4, { diesel: true }),
    L(0x7E0, 0x7E8, 0x160E, 'Aussetzer Zylinder 1', '', u16), L(0x7E0, 0x7E8, 0x160F, 'Aussetzer Zylinder 2', '', u16),
    L(0x7E0, 0x7E8, 0x1610, 'Aussetzer Zylinder 3', '', u16), L(0x7E0, 0x7E8, 0x1611, 'Aussetzer Zylinder 4', '', u16),
    L(0x7E0, 0x7E8, 0x1E1C, 'Getriebeöltemperatur', '°C', d => s16(d) / 16),
    L(0x726, 0x72E, 0x4028, 'Batterie-Ladestand', '%', d => d[0]),
    L(0x726, 0x72E, 0x402A, 'Batteriespannung', 'V', d => d[0] / 20 + 6),
    L(0x726, 0x72E, 0x4029, 'Batterietemperatur', '°C', d => d[0] - 40),
    L(0x726, 0x72E, 0x2813, 'Reifendruck vorne links', 'bar', d => u16(d) / 20 * 0.0689476, { tyre: true }),
    L(0x726, 0x72E, 0x2814, 'Reifendruck vorne rechts', 'bar', d => u16(d) / 20 * 0.0689476, { tyre: true }),
    L(0x726, 0x72E, 0x2815, 'Reifendruck hinten rechts', 'bar', d => u16(d) / 20 * 0.0689476, { tyre: true }),
    L(0x726, 0x72E, 0x2816, 'Reifendruck hinten links', 'bar', d => u16(d) / 20 * 0.0689476, { tyre: true })
  ],
  citan: [ // Renault-Technik: Community-Daten für Renault/Dacia (OBDb), am Citan nicht bestätigt
    L(0x7E0, 0x7E8, 0x2007, 'Öltemperatur (berechnet)', '°C', d => r16(d) / 10 - 273, { oil: true }),
    L(0x7E0, 0x7E8, 0x242C, 'Rußmasse Partikelfilter', 'g', d => r16(d) / 100, { diesel: true }),
    L(0x7E0, 0x7E8, 0x24A9, 'km seit Regeneration', 'km', r24, { diesel: true }),
    L(0x7E0, 0x7E8, 0x2442, 'Abgas vor Partikelfilter', '°C', d => r16(d) / 10 - 40, { diesel: true, dpf: true }),
    L(0x7E0, 0x7E8, 0x2110, 'Ölwechsel fällig in', 'km', r24),
    L(0x745, 0x765, 0x6300, 'Reifendruck vorne links', 'bar', tyre(0), { tyre: true }),
    L(0x745, 0x765, 0x6300, 'Reifendruck vorne rechts', 'bar', tyre(1), { tyre: true }),
    L(0x745, 0x765, 0x6300, 'Reifendruck hinten links', 'bar', tyre(2), { tyre: true }),
    L(0x745, 0x765, 0x6300, 'Reifendruck hinten rechts', 'bar', tyre(3), { tyre: true })
  ],
  mercedes: [
    L(0x7E0, 0x7E8, 0x2095, 'Öltemperatur', '°C', d => d[0] * 0.75 - 47.8, { oil: true }),
    L(0x7E0, 0x7E8, 0x2071, 'Raildruck', 'bar', d => u16(d) * 0.4998701 / 100),
    L(0x7E0, 0x7E8, 0x2030, 'Tankinhalt', 'l', d => u16(d) * 0.099934824)
  ]
};

// Kilometerstände in verschiedenen Steuergeräten (für den Gebrauchtwagen-Check)
const km = (req, resp, name, did, dec = u24) => ({ mod: { req, resp, name }, did, dec, name });
const ODO = {
  vw: [km(0x714, 0x77E, 'Kombiinstrument', 0x2203), km(0x7E0, 0x7E8, 'Motorsteuergerät', 0x295A)],
  ford: [km(0x720, 0x728, 'Kombiinstrument', 0x404C, d => u24(d) / 10), km(0x7E0, 0x7E8, 'Motorsteuergerät', 0xDD01),
    km(0x726, 0x72E, 'Karosserie', 0xDD01), km(0x760, 0x768, 'ABS', 0xDD01), km(0x7E1, 0x7E9, 'Getriebe', 0xDD01)],
  citan: [km(0x743, 0x763, 'Kombiinstrument', 0x0207), km(0x7E0, 0x7E8, 'Motorsteuergerät', 0x2006)],
  mercedes: [km(0x60A, 0x481, 'Kombiinstrument', 0x0001)]
};

// ---------- Bekannte Schwachstellen ----------
const S = (brand, title, codes, text, url) => ({ brand, title, codes, text, url });
const only = (vehicle, entry) => ({ ...entry, vehicle }); // gilt nur für dieses Modell
const WEAK = [
  only('vw', S('vw', 'DSG 7-Gang trocken (DQ200)', 'P17BF, P189C', 'Druckspeicher bzw. Mechatronik; Ruckeln, Notlauf.', 'https://www.actronics-gmbh.de/neuigkeit/diagnosehilfe/vag-fehlercodes-p17bf-p189c')),
  S('vw', '2.0 TDI: Saugrohrklappen', 'P2015', 'Klappengestänge oder Sensor am Ansaugkrümmer.', 'https://www.motor-talk.de/forum/vw-tiguan-fehler-p2015-saugrohrklappe-t5252179.html'),
  only('vw', S('vw', '1.2/1.4 TSI (EA111): Steuerkette', 'P0016', 'Rasseln beim Kaltstart; nicht lange weiterfahren.', 'https://thecarlane.com/dtc-p0016-volkswagen/')),
  only('vw-t6', S('vw', 'T6 2.0 TDI: AGR-Kühler', 'P0401, P0402, P046C', 'Kühlwasserverlust, Überhitzung; laut Werkstatt-Blogs ab ca. 80.000 km möglich.', 'https://www.autodoc.de/info/probleme-mit-dem-vw-t6')),
  only('vw-t6', S('vw', 'T6 BiTDI (204 PS): Ölverbrauch', '', 'Ölstand oft prüfen; mehr als 1 l je 1.000 km gilt als auffällig.', 'https://kfz-dietrich.com/blog/vw-t6-t6-1-krankheiten-bitdi-dsg-adblue/')),
  S('ford', '1.5 EcoBoost: Überhitzung/Kühlwassereintritt', 'P1299', 'Motor überhitzt, Kühlmittelverlust ohne sichtbares Leck.', 'https://blackoval.com/knowledge-base/ford/tsbs-recalls/1-5-ecoboost-coolant-intrusion'),
  S('ford', '1.0 EcoBoost: Zahnriemen im Ölbad', 'P0016', 'Nur freigegebenes Öl (WSS-M2C948-B) verwenden; Rückruf 23S64 prüfen.', 'https://ahschwarzautotechnik.de/ford-1-0-ecoboost-zahnriemen-oelbad/'),
  S('ford', 'PowerShift trocken', 'P0700', 'Ruckeln/Rupfen beim Anfahren (Kupplung).', 'https://en.wikipedia.org/wiki/Ford_PowerShift_transmission'),
  S('ford', 'P1000 ist kein Fehler', 'P1000', 'Heißt nur: Selbsttests noch nicht fertig (z. B. nach Löschen).', ''),
  only('mb-citan', S('mercedes', 'Citan/Kangoo 1.5 CDI (OM607): Zahnriemen', '', 'Riss = Motorschaden. Angaben schwanken (Mercedes bis 200.000 km, Renault 120.000 km/6 Jahre) – Nachweis prüfen.', 'https://kfzpick.de/aktuelles/welches-auto-von-mercedes-hat-zahnriemen/')),
  S('mercedes', 'M271 Benziner: Steuerkette', 'P0016, P0017, P0341', 'Kettenrasseln; Magnetventil kann Öl in den Kabelbaum drücken.', 'https://kfz-dietrich.com/blog/mercedes-diagnose-m271-nockenwellenversteller-diagnose/'),
  S('mercedes', 'M272/M273: Ausgleichswellenrad', 'P0016, P0017', 'Verschleiß am Zahnrad, Steuerzeiten falsch.', 'https://kfz-dietrich.com/blog/mercedes-m272-m273-ausgleichswelle-kettenrad-p0016/'),
  S('mercedes', '7G-Tronic (722.9): Elektronikplatte', 'P0717, P2767, P2768', 'Drehzahlfühler auf der Steuerplatte; Notlauf.', 'https://www.transmissies.nl/foutcode-0717-0718-2767-2768-mercedes-7g-tronic/'),
  S('mercedes', 'OM651 Diesel', 'P0300–P0304', 'Frühe Injektoren, Steuerkette, verkokte Abgasrückführung.', '')
];

// ---------- Service-Anzeige zurücksetzen ----------
const SERVICE = [
  { brand: 'vw', title: 'VW T6: Öl-/Inspektionsanzeige (ohne Tester)', steps: ['Zündung aus', '„0.0/SET“-Taste am Kombiinstrument gedrückt halten', 'Zündung einschalten, Taste loslassen', 'Angezeigte Abfrage bestätigen', 'Je nach Baujahr abweichend – sonst über „VW-Anpassung“ unter Codieren'], url: 'https://carwiki.de/vw-transporter-inspektion-zuruecksetzen/' },
  { vehicle: 'mb-citan', title: 'Citan: Serviceanzeige über den Tacho-Knopf (unbestätigt)', steps: ['Zündung an (Schlüsselstellung II), Motor aus', 'Knopf am Kombiinstrument so oft drücken, bis der Schraubenschlüssel mit dem Wert erscheint', 'Denselben Knopf etwa 10 Sekunden halten, bis das neue Intervall angezeigt wird', 'Zur Kontrolle Zündung aus, kurz warten, wieder an'], note: 'Aus einer unabhängigen Anleitung, nicht von Mercedes. Klappt es nicht: Betriebsanleitung oder Werkstattgerät.', url: 'https://servicereset.net/maintenance/mercedes-benz-citan-2012-2016-maintenance-indicator-reset/' },
  { vehicle: 'mb', brand: 'mercedes', title: 'Mercedes C-Klasse W204 (Lenkradtasten)', steps: ['Zündung Stellung 1', '„Telefon abheben“ und „OK“ am Lenkrad gleichzeitig halten', 'Werkstattmenü öffnet sich – Service bestätigen', 'Gilt nicht für Citan/Vito'], url: 'https://www.mercedes-forum.com/threads/w204-s204-service-intervallanzeige-zurueckstellen.66839/' }
];

// ---------- Codier-Katalog ----------
// how: 'app' (diese App), 'tool' (VCDS/OBDeleven/Carista …), 'hw' (Zusatzteil), 'no' (geht nicht)
const T6URL = 'https://www.vag-coding.net/vw/transporter-t6/';
const t6 = (title, how, what) => ({ vehicle: 'vw-t6', title, how, what, url: T6URL });
const CATALOG = [
  { vehicle: 'vw-t6', title: 'Start-Stopp dauerhaft aus', how: 'app', action: 't6-startstop',
    what: 'Zwei öffentliche Methoden (lange Anpassung). Die App liest zuerst, testet, liest zurück und speichert nur, wenn alles exakt passt. Experimentell – noch nie an einem Auto getestet.',
    url: 'https://www.vag-coding.net/vw/transporter-t6/transporter-t6-start-stop-deactivation/' },
  { vehicle: 'vw-t6', title: 'Start-Stopp: Ein-Klick-App', how: 'tool', what: 'OBDeleven bietet laut Liste für den T6 (2015–2019) „Disabling the start/stop system“ an (eigener OBDeleven-Adapter).', url: 'https://www.vag-coding.net/tutorials-information/obdeleven-one-click-apps-list/list-obdeleven-one-click-apps-transporter-t6/' },
  { vehicle: 'vw-t6', title: 'Start-Stopp-Knopf merkt sich „aus“', how: 'hw', what: 'Kleines Steckmodul zwischen Taster und Stecker (ca. 20–40 €, „Start-Stopp Memory“). Das geht per Codierung nicht – nur so.', url: 'https://europremiumparts.com/de-de/products/automatic-start-stop-eliminator-deactivation-module-for-volkswagen-transporter-multivan-caravelle-t5-t6-t6-1-2016-to-2019' },
  t6('Öltemperatur im Tacho-Display (MFA)', 'tool', 'Kombiinstrument (17), lange Codierung, Byte 10 Bit 1 – nur bei passender MFA, für T6 nicht bestätigt. In der App zeigt „Live“ die Öltemperatur auf dem Handy.'),
  t6('Nadeltest beim Zündung-an', 'tool', 'Kombiinstrument (17): Anpassung „Staging“ bzw. „indicator_celebration“ aktivieren.'),
  t6('Fenster/Dach per Funkschlüssel schließen', 'tool', 'Zentralelektrik (09), lange Codierung Byte 3 Bit 5.'),
  t6('Coming-Home / Leaving-Home', 'tool', 'Zentralelektrik (09), Byte 10 Bit 1 und 2.'),
  t6('Kurvenlicht über Nebelscheinwerfer', 'tool', 'Zentralelektrik (09), Byte 12 Bit 4 und Byte 14 Bit 7.'),
  t6('Warnblinken bei Notbremsung', 'tool', 'Zentralelektrik (09), Byte 12 Bit 3 (Bremslicht) und Bit 4 (Blinker).'),
  t6('Tagfahrlicht im Bordcomputer schaltbar', 'tool', 'Zentralelektrik (09), Byte 12 Bit 1.'),
  t6('Tagfahrlicht aus bei angezogener Handbremse', 'tool', 'Zentralelektrik (09), Byte 11 Bit 0.'),
  t6('Licht automatisch ab 140 km/h / bei Regen', 'tool', 'Zentralelektrik (09), Regen-/Lichtmodul Byte 0 Bit 0 bzw. 1.'),
  t6('Spiegel beim Rückwärtsfahren absenken', 'tool', 'Zentralelektrik (09), Byte 4 Bit 3; Beifahrertür (52) + 256.'),
  t6('Hupton beim Ver-/Entriegeln', 'tool', 'Zentralelektrik (09), Byte 5 Bit 1 und 4.'),
  t6('Sitzheizung merkt sich die Stufe', 'tool', 'Klimaanlage (08): Anpassung „Retention of seat heater level“.'),
  t6('Gurtwarnton abschalten', 'tool', 'Kombiinstrument, Byte 1 Bit 1 abwählen. Nur zum Testen – der Gurt schützt.'),
  t6('Tankmenge zum Volltanken anzeigen', 'tool', 'Anpassung „Volume to be replenished“ = Ja.'),
  t6('Komfortblinken 1–5 Mal', 'tool', 'Anpassung „Comfort Turn Signal“.'),
  t6('Tempomat freischalten (nach Nachrüstung)', 'tool', 'Motor: Login 11463; Lenkrad (16) passend codieren.'),
  t6('Lenkradtaste als Stummschalter', 'tool', 'Lenkrad (16), Byte 1 Bit 3 abwählen.'),
  t6('Radio: verstecktes Menü, Offroad-Anzeige, Rückfahrkamera, USB fürs iPhone', 'tool', 'Radio/Navigation (5F) mit Login 20103, je nach Ausbau.'),
  { vehicle: 'vw', title: 'Öl-Service zurücksetzen (viele VW bis ca. 2018)', how: 'app', what: 'Kombiinstrument (17), Anpassung Kanal 02 auf 0 – über „VW-Anpassung“. Für dein Modell vorher den gelesenen Wert prüfen; für T6 nicht bestätigt.', url: 'https://www.vag-coding.net' },
  { vehicle: 'vw', title: 'Weitere Codierungen (Komfort, Licht, Anzeige)', how: 'tool', what: 'Fast alles über VCDS oder OBDeleven. Die App liest und sichert die Codierung.', url: 'https://www.vag-coding.net' },
  { vehicle: 'mb-citan', title: 'Citan: Öltemperatur, Rußfilter, Reifendruck, Ölwechsel', how: 'app', what: 'Unter „Live“. Die Werte stammen aus Renault-Daten und sind am Citan nicht bestätigt – was dein Auto nicht liefert, blendet die App aus. Für eine Öltemperatur-Anzeige im Tacho ist keine Codierung bekannt.', url: 'https://github.com/OBDb/Renault' },
  { vehicle: 'mb-citan', title: 'Citan: Fehler aller Steuergeräte lesen', how: 'app', what: 'Über „Alle Steuergeräte“ bzw. Tiefensuche. Citan-Adressen sind nicht offiziell dokumentiert.', url: '' },
  { vehicle: 'mb-citan', title: 'Citan: Start-Stopp dauerhaft aus', how: 'tool', what: 'Nicht mit dieser App. Möglich mit DDT4All oder PyRen und der Renault-Datenbank (Steuergerät UCH). Eine Anleitung ohne Citan-Bezug nennt den Wert „E-B_STOPSTARTINHIBIT_CF“. Berichtet wird auch eine Start-Stopp-Warnmeldung danach. Vorher den alten Wert notieren.', url: 'https://github.com/cedricp/ddt4all' },
  { vehicle: 'mb-citan', title: 'Citan: Tagfahrlicht, Verriegeln, Komfort', how: 'tool', what: 'DDT4All mit Renault-Datenbank. Für den Citan sind keine bestätigten Werte bekannt.', url: 'https://github.com/cedricp/ddt4all' },
  { vehicle: 'mb-vito', title: 'Vito W447: Codierungen', how: 'tool', what: 'Nur mit Herstellersystemen (Xentry/Vediamo) oder Apps wie Carly (Umfang je nach Baujahr). Steuergeräte sind durch Mercedes-Schlüssel gesperrt.', url: '' },
  { vehicle: 'mb', title: 'Mercedes: Codierungen', how: 'tool', what: 'Xentry/Vediamo; Schreiben ist durch Herstellerschlüssel gesperrt. Lesen und Sichern geht in der App.', url: '' },
  { vehicle: 'ford', title: 'Ford: As-Built-Codierungen', how: 'tool', what: 'FORScan ist das übliche Werkzeug. Die App sichert die As-Built-Blöcke (DE00…) – Schreiben ist meist durch Ford-Schlüssel gesperrt.', url: 'https://forscan.org' }
];

const T6_STARTSTOP = [
  { key: 'gw', label: 'Methode 1: Gateway (19), Kanal 13', mod: TP(0x19, 'Diagnose-Gateway'), channel: 13, factory: [0x00, 0x20, 0x00], off: [0xD0, 0x20, 0x00], login: 20103 },
  { key: 'bat', label: 'Methode 2: Batterieregelung (61), Kanal 15', mod: TP(0x61, 'Batterieregelung'), channel: 15, factory: [0x10], off: [0x3D], login: null }
];

// Ein/Aus-Schalter: Anpassungskanäle der Zentralelektrik laut vag-coding.net (an keinem Auto getestet)
const T6_SWITCHES = [
  ['Automatisch verriegeln ab 15 km/h', 3, 'transporter-t6-automatic-door-locks'],
  ['Automatisch entriegeln beim Schlüsselabziehen', 4, 'transporter-t6-automatic-door-unlocking'],
  ['Erst nur die Fahrertür entriegeln', 6, 'transporter-t6-selective-door-unlocking']
].map(([label, channel, page]) => ({ label, channel, url: `${T6URL}${page}/`, mod: TP(0x09, 'Zentralelektrik (Bordnetz)') }));

const api = { VEHICLES, decodeVin, VW_UDS, VW_TP20, FORD, MERCEDES, CITAN, GENERIC, moduleList, LIVE, ODO, WEAK, SERVICE, CATALOG, T6_STARTSTOP, T6_SWITCHES };
if (typeof module !== 'undefined') module.exports = api;
else Object.assign(window, api);
})();
