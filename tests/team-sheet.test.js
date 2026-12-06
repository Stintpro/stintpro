'use strict';
// Tests para EnTeamSheet (src/en-team-sheet.js): ficha de un equipo cualquiera
// (stints, paradas, pilotos y vueltas) desde lo que grabó el logger.
// Run: node tests/team-sheet.test.js
const assert = require('assert');
const { _enCleanLaps } = require('../src/analysis');
const T = require('../src/en-team-sheet');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); failed++; }
}
const START = 1_000_000;
// Equipo '7': stints [{n vueltas, piloto, ritmo}] con paradas de 150 s; mete ruido de otro dorsal.
function race(stints, { inPitAtEnd = false } = {}) {
  const laps = [], pits = [];
  let t = START;
  stints.forEach((s, k) => {
    if (k > 0) { pits.push({ dorsal: '7', event_type: 'in', timestamp: t }); t += 150_000; pits.push({ dorsal: '7', event_type: 'out', timestamp: t, duration_ms: 150_000 }); }
    for (let i = 0; i < s.n; i++) { t += s.pace * 1000; laps.push({ dorsal: '7', name: s.drv, lap_time_ms: s.pace * 1000, timestamp: t }); }
  });
  if (inPitAtEnd) pits.push({ dorsal: '7', event_type: 'in', timestamp: t + 1 });
  laps.push({ dorsal: '8', name: 'OTRO', lap_time_ms: 60_000, timestamp: START + 60_000 });
  pits.push({ dorsal: '8', event_type: 'in', timestamp: START + 70_000 });
  return { laps, pits, end: t };
}
const build = (r, extra) => T.build(r.laps, r.pits, Object.assign({ dorsal: '7', now: r.end + 5000, raceStart: START, cleanLaps: _enCleanLaps }, extra));

test('stints cerrados + el que está en curso, con piloto, duración y parada', () => {
  const r = race([{ n: 10, drv: 'ANA', pace: 60 }, { n: 8, drv: 'LUIS', pace: 61 }, { n: 3, drv: 'ANA', pace: 60.5 }]);
  const d = build(r);
  assert.equal(d.stints.length, 3);
  assert.deepStrictEqual(d.stints.map(s => s.pilot), ['ANA', 'LUIS', 'ANA']);
  assert.deepStrictEqual(d.stints.map(s => s.laps), [10, 8, 3]);
  assert.equal(d.stints[0].pitStopMs, 150_000);
  assert.equal(d.stints[2].current, true);
  assert.equal(d.stints[2].pitStopMs, null);
  assert.equal(d.stints[0].startOffsetMs, 0);
  assert.equal(d.stints[1].startOffsetMs, 10 * 60_000 + 150_000);
  assert.equal(d.stints[1].pace, 61);
  assert.equal(d.totals.laps, 21);
  assert.equal(d.totals.stops, 2);
  assert.equal(d.totals.avgStopMs, 150_000);
  assert.equal(d.inPit, false);
});

test('pilotos: tiempo al volante sumado, ordenados por tiempo', () => {
  const r = race([{ n: 10, drv: 'ANA', pace: 60 }, { n: 8, drv: 'LUIS', pace: 61 }, { n: 4, drv: 'ANA', pace: 60.5 }]);
  const d = build(r);
  assert.deepStrictEqual(d.pilots.map(p => p.name), ['ANA', 'LUIS']);
  const ana = d.pilots[0];
  assert.equal(ana.stints, 2);
  assert.equal(ana.laps, 14);
  assert.equal(ana.best, 60);
});

test('en boxes ahora: el último stint queda cerrado y sin stint en curso', () => {
  const r = race([{ n: 10, drv: 'ANA', pace: 60 }, { n: 8, drv: 'LUIS', pace: 61 }], { inPitAtEnd: true });
  const d = build(r);
  assert.equal(d.inPit, true);
  assert.equal(d.stints.length, 2);
  assert.ok(d.stints.every(s => !s.current));
});

test('vueltas numeradas con su stint y su vuelta dentro del stint', () => {
  const r = race([{ n: 3, drv: 'ANA', pace: 60 }, { n: 2, drv: 'LUIS', pace: 61 }]);
  const d = build(r);
  assert.deepStrictEqual(d.laps.map(l => [l.n, l.stint, l.inStint, l.pilot]),
    [[1, 1, 1, 'ANA'], [2, 1, 2, 'ANA'], [3, 1, 3, 'ANA'], [4, 2, 1, 'LUIS'], [5, 2, 2, 'LUIS']]);
});

test('un "in" sin "out" grabado no se come las vueltas siguientes', () => {
  const r = race([{ n: 10, drv: 'ANA', pace: 60 }, { n: 8, drv: 'LUIS', pace: 61 }]);
  r.pits = r.pits.filter(p => !(p.dorsal === '7' && p.event_type === 'out'));
  const d = build(r);
  assert.equal(d.stints.length, 2);
  assert.equal(d.stints[1].laps, 8);
});

test('equipo sin vueltas ni paradas → ficha vacía, sin romper', () => {
  const d = T.build([], [], { dorsal: '9', cleanLaps: _enCleanLaps });
  assert.equal(d.laps.length, 0);
  assert.equal(d.totals.best, null);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
