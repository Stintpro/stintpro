'use strict';
// Tests para EnQualityHistory (src/en-quality-history.js): normas de calidad de
// kart reconstruidas desde las vueltas y paradas grabadas por el logger.
// Run: node tests/quality-history.test.js
const assert = require('assert');
const { _enCleanLaps } = require('../src/analysis');
const H = require('../src/en-quality-history');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); failed++; }
}
const canon = n => String(n || '').trim().toUpperCase();
const opts = extra => Object.assign({ cleanLaps: _enCleanLaps, canon, minLaps: 8 }, extra);

// Carrera sintética: dorsales con stints de `n` vueltas a ritmo `pace`
// (con calentamiento), separados por una parada de 150 s.
// Siempre con dos karts de relleno sin paradas: la media de pista necesita ≥2.
function race(spec) {
  spec = Object.assign({ '90': [{ n: 200, pace: 60.1, drv: 'R1' }], '91': [{ n: 200, pace: 60.1, drv: 'R2' }] }, spec);
  const laps = [], pits = [];
  // Salidas escalonadas: si todos paran a la vez no queda nadie en pista para
  // la media (en carrera real nunca pasa).
  Object.entries(spec).forEach(([dorsal, stints], j) => {
    let t = 1_000_000 + j * 400_000;
    stints.forEach((s, k) => {
      if (k > 0) { pits.push({ dorsal, event_type: 'in', timestamp: t + 1 }); t += 150_000; pits.push({ dorsal, event_type: 'out', timestamp: t }); }
      for (let i = 0; i < s.n; i++) {
        const sec = s.pace + (H.WARMUP[i] || 0);
        t += sec * 1000;
        laps.push({ dorsal, name: s.drv, lap_time_ms: Math.round(sec * 1000), timestamp: t });
      }
    });
  });
  return { laps, pits };
}

test('una norma por stint cerrado por un pit in, relativa a la pista', () => {
  const { laps, pits } = race({
    '1': [{ n: 20, pace: 60.0, drv: 'ANA' }, { n: 20, pace: 60.4, drv: 'LUIS' }, { n: 5, pace: 60, drv: 'ANA' }],
    '2': [{ n: 20, pace: 60.2, drv: 'EVA' }, { n: 20, pace: 60.2, drv: 'EVA' }, { n: 5, pace: 60, drv: 'EVA' }],
    '3': [{ n: 20, pace: 60.2, drv: 'PEP' }, { n: 20, pace: 60.2, drv: 'PEP' }, { n: 5, pace: 60, drv: 'PEP' }],
  });
  const r = H.rebuild(laps, pits, opts());
  assert.equal(r['1'].stintNorms.length, 2);           // el stint en curso no cuenta
  assert.ok(r['1'].stintNorms[0] < r['1'].stintNorms[1] - 0.3, 'el stint lento queda por encima');
  assert.deepStrictEqual(Object.keys(r['1'].drvNorms).sort(), ['ANA', 'LUIS']);
  assert.deepStrictEqual(Object.keys(r['1'].drvSeen).sort(), ['ANA', 'LUIS']);
  assert.ok(Math.abs(r['2'].stintNorms[0]) < 0.3, 'Δ frente a la pista, no tiempo absoluto');
});

test('stints con menos de 8 vueltas limpias no son norma (rechazos)', () => {
  const { laps, pits } = race({
    '1': [{ n: 5, pace: 60, drv: 'A' }, { n: 20, pace: 60, drv: 'A' }, { n: 3, pace: 60, drv: 'A' }],
    '2': [{ n: 20, pace: 60, drv: 'B' }, { n: 20, pace: 60, drv: 'B' }],
  });
  const r = H.rebuild(laps, pits, opts());
  assert.equal(r['1'].stintNorms.length, 1);
});

test('before: solo stints cerrados antes de conectar (los de después los apunta el vivo)', () => {
  const { laps, pits } = race({
    '1': [{ n: 20, pace: 60, drv: 'A' }, { n: 20, pace: 60, drv: 'A' }, { n: 20, pace: 60, drv: 'A' }],
    '2': [{ n: 20, pace: 60, drv: 'B' }, { n: 20, pace: 60, drv: 'B' }, { n: 20, pace: 60, drv: 'B' }],
  });
  const firstIn = pits.filter(p => p.dorsal === '1' && p.event_type === 'in')[0].timestamp;
  const r = H.rebuild(laps, pits, opts({ before: firstIn + 1 }));
  assert.equal(r['1'].stintNorms.length, 1);
});

test('un "in" sin "out" grabado parte el stint igualmente', () => {
  const { laps, pits } = race({
    '1': [{ n: 20, pace: 60, drv: 'A' }, { n: 20, pace: 60, drv: 'A' }, { n: 2, pace: 60, drv: 'A' }],
    '2': [{ n: 20, pace: 60, drv: 'B' }, { n: 20, pace: 60, drv: 'B' }],
  });
  const noOut = pits.filter(p => !(p.dorsal === '1' && p.event_type === 'out'));
  const r = H.rebuild(laps, noOut, opts());
  assert.equal(r['1'].stintNorms.length, 2);
});

test('mergeInto: historial primero, vivo después, con topes 30/15', () => {
  const st = { stintNorms: [0.9], drvNorms: { A: [0.9] }, drvSeen: { A: 1 }, lastEvalKey: '3:10' };
  const seed = { stintNorms: Array(40).fill(0.1), drvNorms: { A: Array(20).fill(0.1), B: [0.2] }, drvSeen: { B: 1 } };
  H.mergeInto(st, seed);
  assert.equal(st.stintNorms.length, 30);
  assert.equal(st.stintNorms[29], 0.9);
  assert.equal(st.drvNorms.A.length, 15);
  assert.equal(st.drvNorms.A[14], 0.9);
  assert.deepStrictEqual(st.drvNorms.B, [0.2]);
  assert.deepStrictEqual(Object.keys(st.drvSeen).sort(), ['A', 'B']);
  assert.equal(st.lastEvalKey, null);
});

test('datos vacíos o rotos no lanzan', () => {
  assert.deepStrictEqual(H.rebuild([], [], opts()), {});
  assert.deepStrictEqual(H.rebuild(null, null, opts()), {});
  const r = H.rebuild([{ dorsal: '1', lap_time_ms: null, timestamp: 1 }], [{ dorsal: '1' }], opts());
  assert.deepStrictEqual(r, {});
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
