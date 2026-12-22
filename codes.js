'use strict';
// Familien: gemeinsame Ursachen und Prüfschritte. s = Dringlichkeit (3 = sofort, 2 = bald, 1 = beobachten)
const F = {
 maf:{s:2,u:['Luftmassenmesser verschmutzt oder defekt','Falschluft nach dem Messer','Luftfilter zugesetzt','Stecker oder Kabel beschädigt'],c:['Luftfilter und Ansaugschläuche auf Risse prüfen','Stecker und Kabel des Sensors prüfen','Sensor mit speziellem LMM-Reiniger reinigen, nicht berühren','Luftmasse in den Live-Daten ansehen (Leerlauf warm grob 2–7 g/s bei 1,4–2,0 l Benziner)']},
 map:{s:2,u:['Saugrohr-/Ladedrucksensor defekt','Unterdruckschlauch undicht oder verstopft','Kabelproblem'],c:['Schläuche zum Sensor prüfen','Stecker auf Korrosion prüfen','Zündung an, Motor aus: Saugrohrdruck muss etwa Umgebungsdruck sein (ca. 100 kPa)']},
 temp:{s:2,u:['Temperatursensor defekt','Kabel oder Stecker','Thermostat hängt offen','Zu wenig Kühlmittel'],c:['Kühlmittelstand bei kaltem Motor prüfen','Kalt: Kühlmittel- und Ansauglufttemperatur müssen ähnlich sein','Warmfahren: Wert sollte ca. 80–100 °C erreichen, sonst Thermostat tauschen','Stecker und Kabel prüfen']},
 tps:{s:3,u:['Drosselklappen- oder Pedalsensor defekt','Drosselklappe verkokt','Kabel oder Stecker'],c:['Stecker an Drosselklappe und Gaspedal prüfen','Drosselklappe reinigen, danach ggf. neu anlernen','Bei Notlauf nur vorsichtig zur Werkstatt fahren']},
 o2:{s:2,u:['Lambdasonde gealtert oder defekt','Undichter Auspuff vor der Sonde','Kabel an heißen Teilen verschmort','Gemischfehler als eigentliche Ursache'],c:['Auspuff auf Undichtigkeiten prüfen','Sondenkabel und Stecker prüfen','Zuerst vorhandene Gemisch- und Zündfehler beheben','Sonde tauschen (Bank und Position beachten: Sensor 1 vor, Sensor 2 nach Kat)']},
 o2h:{s:2,u:['Heizung der Lambdasonde defekt','Sicherung durchgebrannt','Kabel oder Stecker'],c:['Sicherung der Sondenheizung prüfen','Heizwiderstand der Sonde messen (meist wenige bis ca. 20 Ohm)','Spannung am Stecker prüfen','Bei Unterbrechung Sonde tauschen']},
 lean:{s:2,u:['Falschluft (Schläuche, Ansaugdichtung, Kurbelgehäuseentlüftung)','Kraftstoffdruck zu niedrig','Luftmassenmesser misst zu wenig','Verstopfte Einspritzdüsen'],c:['Auf Zischen achten, Ansaugtrakt abdichten (Rauchtest in der Werkstatt)','Kraftstofftrimm in den Live-Daten ansehen: über +10 % bestätigt mageres Gemisch','Luftmassenmesser prüfen','Kraftstofffilter und Kraftstoffdruck prüfen']},
 rich:{s:2,u:['Einspritzdüse undicht','Kraftstoffdruck zu hoch','Luftfilter zugesetzt','Temperatursensor meldet zu kalt'],c:['Luftfilter prüfen','Kühlmitteltemperatur in den Live-Daten auf Plausibilität prüfen','Zündkerzen ansehen (schwarz = fett)','Kraftstoffdruck und Düsen prüfen lassen']},
 inj:{s:3,u:['Einspritzdüse defekt','Kabelbruch oder Kurzschluss','Steuergerät (selten)'],c:['Stecker der betroffenen Düse prüfen','Düsenwiderstand mit den anderen vergleichen','Kabel zum Steuergerät auf Durchgang prüfen']},
 miss:{s:3,u:['Zündkerze verschlissen','Zündspule oder Zündkabel defekt','Einspritzdüse','Falschluft','Kompressionsverlust'],c:['Bei BLINKENDER Motorleuchte Last sofort reduzieren und anhalten, sonst droht Kat-Schaden','Zündkerzen prüfen/erneuern','Zündspule auf anderen Zylinder tauschen: wandert der Fehler mit, ist die Spule defekt','Danach Düse und Kompression prüfen']},
 coil:{s:3,u:['Zündspule defekt','Stecker oder Kabel','Zündkerze verschlissen'],c:['Spule mit einem anderen Zylinder tauschen und erneut auslesen','Stecker und Kabel prüfen','Kerzen mit erneuern']},
 knock:{s:2,u:['Klopfsensor defekt','Kabel beschädigt','Sensor falsch angezogen'],c:['Kabel und Stecker prüfen','Sensor mit richtigem Drehmoment montieren oder tauschen','Bei Klopfgeräuschen Kraftstoffsorte prüfen']},
 crank:{s:3,u:['Kurbel-/Nockenwellensensor defekt','Zahnrad beschädigt oder Späne am Sensor','Kabel','Steuerkette/Zahnriemen übergesprungen'],c:['Stecker und Kabel prüfen','Sensor ausbauen und reinigen, ggf. tauschen','Bei Kombination mit Korrelationsfehler Steuerzeiten prüfen lassen, nicht weiterfahren']},
 timing:{s:3,u:['Steuerkette gelängt / Zahnriemen versetzt','Nockenwellenversteller oder -ventil verschmutzt','Ölstand oder Ölqualität'],c:['Ölstand prüfen, ggf. Ölwechsel mit richtiger Spezifikation','Verstellventil prüfen und reinigen','Steuerzeiten prüfen lassen: Motorschaden möglich']},
 egr:{s:2,u:['AGR-Ventil verkokt oder hängt','Leitung verstopft oder undicht','Positionssensor defekt'],c:['AGR-Ventil und Leitungen ausbauen und reinigen','Stecker und Unterdruckschläuche prüfen','Ventil tauschen, ggf. neu anlernen']},
 air:{s:1,u:['Sekundärluftpumpe defekt','Ventil klemmt','Sicherung/Relais'],c:['Sicherung und Relais prüfen','Pumpe beim Kaltstart hören','Ventile und Schläuche auf Feuchtigkeit prüfen']},
 cat:{s:2,u:['Katalysator gealtert','Lambdasonde hinter Kat fehlerhaft','Abgasanlage undicht','Folgeschaden durch Zündaussetzer'],c:['Zuerst Zünd- und Gemischfehler beheben','Auspuff auf Lecks prüfen','Sonden vor/nach Kat vergleichen','Erst dann Kat erneuern']},
 evap:{s:1,u:['Tankdeckel nicht richtig zu oder Dichtung porös','Schlauch im Tankentlüftungssystem undicht','Regenerierventil defekt'],c:['Tankdeckel fest schließen, Dichtung ansehen','Schläuche zum Aktivkohlefilter prüfen','Regenerierventil prüfen','Nach einigen Fahrten erneut auslesen']},
 speed:{s:2,u:['Geschwindigkeits-/Raddrehzahlsensor defekt','Kabel oder Sensorring'],c:['ABS-Leuchte beachten','Sensorkabel am Rad prüfen','Sensorring auf Schmutz und Brüche prüfen']},
 idle:{s:1,u:['Drosselklappe oder Leerlaufsteller verschmutzt','Falschluft'],c:['Drosselklappe reinigen','Ansaugtrakt auf Lecks prüfen','Leerlauf neu anlernen']},
 volt:{s:2,u:['Batterie schwach','Lichtmaschine oder Regler','Massekabel oder Pole korrodiert'],c:['Ruhespannung messen (voll ca. 12,6 V)','Bei laufendem Motor sollten ca. 13,5–14,8 V anliegen','Pole und Massekabel reinigen']},
 ecu:{s:3,u:['Softwarefehler oder Spannungseinbruch','Steuergerät defekt'],c:['Batteriespannung prüfen','Fehler löschen und beobachten','Kommt er wieder: Werkstatt (Software-Update oder Tausch)']},
 trans:{s:3,u:['Getriebeöl alt oder zu wenig','Sensor oder Magnetventil','Kabel/Stecker','Mechanischer Verschleiß'],c:['Getriebeölstand und -zustand prüfen','Stecker am Getriebe prüfen','Bei Notlauf nicht weiter belasten, Getriebefachbetrieb']},
 turbo:{s:3,u:['Ladeluftschlauch gerissen','Ladedrucksteller/Wastegate klemmt','Turbolader verschlissen'],c:['Ladeluftschläuche und Kühler auf Risse und Ölspuren prüfen','Unterdruckleitungen und Steller prüfen','Bei Pfeifen oder Blaurauch Turbo prüfen lassen']},
 fuelp:{s:3,u:['Kraftstofffilter zugesetzt','Niederdruck- oder Hochdruckpumpe','Drucksensor oder Regelventil'],c:['Filter erneuern','Kraftstoffdruck messen lassen','Sensorstecker prüfen']},
 dpf:{s:2,u:['Viele Kurzstrecken, Regeneration abgebrochen','Differenzdrucksensor oder Schläuche','Filter mit Asche voll'],c:['20–30 Minuten zügig außerorts fahren, sofern keine rote Warnung','Druckschläuche zum Sensor prüfen','Werkstatt: Zwangsregeneration oder Filterreinigung']},
 glow:{s:1,u:['Glühkerze oder Glühsteuergerät defekt','Sicherung oder Kabel'],c:['Glühkerzen einzeln messen','Steuergerät und Sicherung prüfen']},
 scr:{s:2,u:['AdBlue leer oder schlecht','NOx-Sensor defekt','Dosierventil, Pumpe oder Heizung'],c:['AdBlue nachfüllen (frisch, ISO 22241)','Dosierventil auf Kristalle prüfen','Nicht ignorieren: manche Autos verweigern sonst den Start']},
 net:{s:2,u:['CAN-Bus Kabel oder Stecker','Steuergerät ohne Spannung oder defekt','Schwache Batterie'],c:['Batterie und Sicherungen prüfen','Stecker des genannten Steuergeräts prüfen','CAN-Verkabelung prüfen lassen']}
};
const DB = {};
const add = (fam, list) => list.split(';').forEach(e => { const [code, t] = e.split('=').map(x => x.trim()); if (code) DB[code] = { t, fam }; });

add('timing','P0010=Nockenwellenversteller Einlass, Stromkreis Bank 1;P0011=Nockenwelle Einlass zu früh, Bank 1;P0012=Nockenwelle Einlass zu spät, Bank 1;P0013=Nockenwellenversteller Auslass, Stromkreis Bank 1;P0014=Nockenwelle Auslass zu früh, Bank 1;P0015=Nockenwelle Auslass zu spät, Bank 1;P0016=Kurbel-/Nockenwelle Korrelation Bank 1 Einlass;P0017=Kurbel-/Nockenwelle Korrelation Bank 1 Auslass');
add('o2h','P0030=Lambdasonden-Heizung Regelkreis, Bank 1 Sensor 1;P0031=Lambdasonden-Heizung Spannung niedrig, B1S1;P0032=Lambdasonden-Heizung Spannung hoch, B1S1;P0036=Lambdasonden-Heizung Regelkreis, B1S2;P0037=Lambdasonden-Heizung Spannung niedrig, B1S2;P0038=Lambdasonden-Heizung Spannung hoch, B1S2;P0135=Lambdasonden-Heizung Fehlfunktion, B1S1;P0141=Lambdasonden-Heizung Fehlfunktion, B1S2;P0155=Lambdasonden-Heizung Fehlfunktion, B2S1;P0161=Lambdasonden-Heizung Fehlfunktion, B2S2');
add('turbo','P0033=Schubumluftventil Stromkreis;P0234=Ladedruck zu hoch;P0235=Ladedrucksensor A Stromkreis;P0236=Ladedrucksensor A Messbereich/Plausibilität;P0243=Wastegate-Magnetventil A;P0299=Ladedruck zu niedrig;P2263=Turbolader-System Leistung');
add('fuelp','P0087=Kraftstoffdruck im Rail zu niedrig;P0088=Kraftstoffdruck im Rail zu hoch;P0089=Kraftstoffdruckregler Leistung;P0093=Großes Leck im Kraftstoffsystem;P0190=Raildrucksensor Stromkreis;P0191=Raildrucksensor Plausibilität;P0192=Raildrucksensor Signal niedrig;P0193=Raildrucksensor Signal hoch;P0230=Kraftstoffpumpe Primärstromkreis');
add('maf','P0100=Luftmassenmesser Stromkreis;P0101=Luftmassenmesser Messbereich/Plausibilität;P0102=Luftmassenmesser Signal zu niedrig;P0103=Luftmassenmesser Signal zu hoch;P0104=Luftmassenmesser Signal unterbrochen');
add('map','P0105=Saugrohrdrucksensor Stromkreis;P0106=Saugrohrdrucksensor Plausibilität;P0107=Saugrohrdrucksensor Signal niedrig;P0108=Saugrohrdrucksensor Signal hoch;P2227=Umgebungsdrucksensor Plausibilität');
add('temp','P0110=Ansauglufttemperatur Stromkreis;P0111=Ansauglufttemperatur Plausibilität;P0112=Ansauglufttemperatur Signal niedrig;P0113=Ansauglufttemperatur Signal hoch;P0115=Kühlmitteltemperatur Stromkreis;P0116=Kühlmitteltemperatur Plausibilität;P0117=Kühlmitteltemperatur Signal niedrig;P0118=Kühlmitteltemperatur Signal hoch;P0119=Kühlmitteltemperatur Signal unterbrochen;P0125=Temperatur für Lambdaregelung nicht erreicht;P0128=Thermostat: Betriebstemperatur nicht erreicht;P0217=Motor überhitzt');
F.temp.s = 2;
add('tps','P0120=Drosselklappen-/Pedalsensor A Stromkreis;P0121=Drosselklappensensor A Plausibilität;P0122=Drosselklappensensor A Signal niedrig;P0123=Drosselklappensensor A Signal hoch;P0220=Drosselklappen-/Pedalsensor B Stromkreis;P0221=Drosselklappensensor B Plausibilität;P0222=Drosselklappensensor B Signal niedrig;P0223=Drosselklappensensor B Signal hoch;P2101=Drosselklappenmotor Messbereich;P2135=Drosselklappensensoren A/B Spannung unplausibel;P2138=Gaspedalsensoren D/E Spannung unplausibel');
[['1',1],['2',2]].forEach(([, b]) => [1, 2].forEach(s => {
  const base = 0x130 + (b - 1) * 0x20 + (s - 1) * 6;
  ['Stromkreis','Spannung niedrig','Spannung hoch','träge Reaktion','keine Aktivität'].forEach((t, i) => {
    DB['P0' + (base + i).toString(16).toUpperCase().padStart(3, '0')] = { t: `Lambdasonde ${t}, Bank ${b} Sensor ${s}`, fam: 'o2' };
  });
}));
add('lean','P0171=Gemisch zu mager, Bank 1;P0174=Gemisch zu mager, Bank 2');
add('rich','P0172=Gemisch zu fett, Bank 1;P0175=Gemisch zu fett, Bank 2');
for (let i = 1; i <= 8; i++) {
  DB['P020' + i] = { t: `Einspritzdüse Stromkreis, Zylinder ${i}`, fam: 'inj' };
  DB['P030' + i] = { t: `Zündaussetzer Zylinder ${i}`, fam: 'miss' };
  DB['P035' + i] = { t: `Zündspule ${String.fromCharCode(64 + i)} Stromkreis`, fam: 'coil' };
}
add('miss','P0300=Zündaussetzer zufällig / mehrere Zylinder');
add('knock','P0325=Klopfsensor 1 Stromkreis;P0327=Klopfsensor 1 Signal niedrig;P0328=Klopfsensor 1 Signal hoch');
add('crank','P0335=Kurbelwellensensor Stromkreis;P0336=Kurbelwellensensor Plausibilität;P0340=Nockenwellensensor Stromkreis;P0341=Nockenwellensensor Plausibilität');
add('glow','P0380=Glühkerzen Stromkreis A;P0670=Glühsteuergerät Stromkreis');
add('egr','P0400=AGR Durchfluss Fehlfunktion;P0401=AGR Durchfluss zu gering;P0402=AGR Durchfluss zu hoch;P0403=AGR Ansteuerung Stromkreis;P0404=AGR Messbereich;P0405=AGR-Positionssensor Signal niedrig;P0406=AGR-Positionssensor Signal hoch');
add('air','P0410=Sekundärluftsystem Fehlfunktion;P0411=Sekundärluftsystem falscher Durchfluss');
add('cat','P0420=Katalysator Wirkungsgrad zu niedrig, Bank 1;P0430=Katalysator Wirkungsgrad zu niedrig, Bank 2');
add('evap','P0440=Tankentlüftung Fehlfunktion;P0441=Tankentlüftung falscher Spülstrom;P0442=Tankentlüftung kleines Leck;P0443=Regenerierventil Stromkreis;P0446=Tankentlüftung Belüftungsventil;P0455=Tankentlüftung großes Leck;P0456=Tankentlüftung sehr kleines Leck;P0457=Tankentlüftung Leck (Tankdeckel)');
add('speed','P0500=Geschwindigkeitssensor Fehlfunktion;P0501=Geschwindigkeitssensor Plausibilität');
add('idle','P0505=Leerlaufregelung Fehlfunktion;P0506=Leerlaufdrehzahl zu niedrig;P0507=Leerlaufdrehzahl zu hoch');
add('volt','P0560=Bordspannung Fehlfunktion;P0562=Bordspannung zu niedrig;P0563=Bordspannung zu hoch');
add('ecu','P0600=Serielle Kommunikation Fehler;P0601=Steuergerät Speicher-Prüfsummenfehler;P0604=Steuergerät RAM-Fehler;P0605=Steuergerät ROM-Fehler;P0606=Steuergerät Prozessorfehler');
add('trans','P0700=Getriebesteuerung meldet Fehler (Getriebesteuergerät separat auslesen);P0705=Fahrstufensensor Stromkreis;P0715=Turbinendrehzahlsensor;P0720=Abtriebsdrehzahlsensor;P0730=Falsches Übersetzungsverhältnis;P0740=Wandlerüberbrückungskupplung Stromkreis;P0741=Wandlerüberbrückungskupplung Leistung');
add('dpf','P2002=Partikelfilter Wirkungsgrad zu niedrig, Bank 1;P2452=Differenzdrucksensor Partikelfilter Stromkreis;P2453=Differenzdrucksensor Partikelfilter Plausibilität;P2463=Partikelfilter Rußbeladung zu hoch');
add('scr','P2002X=;P204F=Reduktionsmittelsystem Leistung, Bank 1;P20E8=Reduktionsmitteldruck zu niedrig;P20EE=SCR-Katalysator Wirkungsgrad zu niedrig;P2200=NOx-Sensor Stromkreis, Bank 1');
delete DB.P2002X;
add('net','U0001=CAN-Bus Hochgeschwindigkeit;U0073=CAN-Bus abgeschaltet;U0100=Keine Kommunikation mit Motorsteuergerät;U0101=Keine Kommunikation mit Getriebesteuergerät;U0121=Keine Kommunikation mit ABS;U0140=Keine Kommunikation mit Karosseriesteuergerät;U0155=Keine Kommunikation mit Kombiinstrument');

function explain(code) {
  const hit = DB[code];
  if (hit) { const f = F[hit.fam]; return { known: true, title: hit.t, sev: f.s, causes: f.u, steps: f.c }; }
  const area = { P: 'Motor/Getriebe', C: 'Fahrwerk', B: 'Karosserie', U: 'Netzwerk' }[code[0]];
  const maker = code[1] === '1' || (code[1] === '3' && code[0] === 'P' && code[2] < '4') || ('CBU'.includes(code[0]) && (code[1] === '1' || code[1] === '2'));
  return {
    known: false, sev: 2,
    title: `${maker ? 'Herstellerspezifischer' : 'Genormter'} Code, Bereich ${area} (keine Beschreibung in dieser App)`,
    causes: [maker ? 'Bedeutung hängt von Marke und Modell ab' : 'Noch nicht in der App-Datenbank'],
    steps: ['Code zusammen mit Marke, Modell und Motor nachschlagen (Link unten)', 'Nicht auf Verdacht Teile tauschen']
  };
}
