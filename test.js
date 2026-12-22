const assert = require('assert');
const o = require('./obd.js');
// CAN, mehrteilig: 3 Codes
assert.deepStrictEqual(o.parseDtcs('7E81008430303010420\r7E82101710000000000', 6, 3), ['P0301', 'P0420', 'P0171']);
// zwei Steuergeräte
assert.deepStrictEqual(o.parseDtcs('7E804430103 01\r7E904430107 00', 6, 3), ['P0301', 'P0700']);
// altes Protokoll (ISO 9141), mit Prüfsumme
assert.deepStrictEqual(o.parseDtcs('486B104301330000000AA', 3, 3).length, 1);
assert.deepStrictEqual(o.parseDtcs('486B1043013300000000AA', 3, 3), ['P0133']);
// 29-Bit CAN
assert.deepStrictEqual(o.parseDtcs('18DAF11004430104 20', 7, 3), ['P0420']);
assert.deepStrictEqual(o.parseDtcs('NO DATA', 6, 3), []);
assert.strictEqual(o.dtcName(0xC1, 0x00), 'U0100');
assert.strictEqual(o.parseVin('7E81014490201574442\r7E82144454D4F303030\r7E82230303030303031', 6).length, 17);
console.log('Parser-Tests ok');
