// StintPro — la IA no debe tratar el kart de boxes como predecible (acierta como el azar).
// Ejecutar: node tests/ai-box-sorteo.test.js
'use strict';

const { ok } = require('assert');
const fs = require('fs');
const path = require('path');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '→', e.message); failed++; }
}
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const api = read('api/ai-engineer.js');
const alerts = read('src/en-ai-alerts.js');
const eng = read('src/en-ai-engineer.js');
const strat = read('src/en-strategy.js');

console.log('\n▸ IA: el kart de boxes es un sorteo\n');

test('el snapshot no manda el % de kart bueno en boxes', () => {
  ok(!/accessProbPct/.test(eng), 'accessProbPct sigue en en-ai-engineer.js');
  ok(!/_enBoxAccess\s*\(/.test(eng + strat), '_enBoxAccess sigue en uso');
});
test('no existe la alerta de "ventana buena de parada"', () => {
  ok(!/type\s*:\s*['"]window['"]/.test(alerts), 'alerta window en en-ai-alerts.js');
  ok(!/"window"\s*=/.test(api), 'tipo window en el prompt de alertas');
});
test('los prompts de boletín y pregunta avisan de que es un sorteo', () => {
  ok(/const BOX_NOTE/.test(api), 'falta BOX_NOTE');
  ok((api.match(/\$\{BOX_NOTE\}/g) || []).length >= 2, 'BOX_NOTE no está en boletín y pregunta');
  ok(!/probabilidad de conseguir un kart bueno/.test(api), 'queda el texto de probabilidad');
});

console.log(`\n  ${passed} ok, ${failed} fallidos\n`);
if (failed) process.exit(1);
