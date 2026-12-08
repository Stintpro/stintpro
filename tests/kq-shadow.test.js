// Calidad del logger en sombra (src/en-kq-shadow.js + _enKqShadowCheck en
// en-strategy.js): el panel compara el `kq` del logger con su propio color y
// apunta las diferencias que duran; sigue enseñando el suyo.
// Ejecutar: node tests/kq-shadow.test.js
'use strict';
const { strictEqual, deepStrictEqual, ok } = require('assert');
const { createShadow, GRACE_MS } = require('../src/en-kq-shadow');
const makeDashboard = require('./helpers/dashboard');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '→', e.message); failed++; }
}

const k = (dorsal, kq) => ({ dorsal, kq });
function run(sh, equipos, local, now, skip) {
  const log = [];
  const n = sh.check(equipos, { now, local: (e) => local[e.dorsal] ?? null, skip, log: (t, d) => log.push([t, d]) });
  return { n, log };
}

console.log('\n▸ Módulo\n');

test('sin `kq` en el mensaje (Apex directo) no compara nada', () => {
  const sh = createShadow();
  strictEqual(run(sh, [{ dorsal: '1' }, { dorsal: '2' }], {}, 0).n, 0);
  strictEqual(sh.stats().checks, 0);
});

test('coinciden → cuenta acuerdos y no apunta nada', () => {
  const sh = createShadow();
  const r = run(sh, [k('1', { q: 'good' }), k('2', null)], { 1: { q: 'good' } }, 0);
  strictEqual(r.n, 2); deepStrictEqual(r.log, []);
  deepStrictEqual(sh.stats(), { checks: 2, agree: 2, diffs: 0, diffMs: 0, abiertas: 0 });
});

test('una diferencia breve (< 10 s) no se apunta', () => {
  const sh = createShadow();
  run(sh, [k('1', { q: 'bad' })], { 1: { q: 'neutral' } }, 0);
  const r = run(sh, [k('1', { q: 'bad' })], { 1: { q: 'neutral' } }, GRACE_MS - 1);
  deepStrictEqual(r.log, []);
  run(sh, [k('1', { q: 'bad' })], { 1: { q: 'bad' } }, GRACE_MS + 500);
  strictEqual(sh.stats().diffs, 0);
});

test('una diferencia que dura se apunta UNA vez, con los números de los dos, y su fin', () => {
  const sh = createShadow();
  run(sh, [k('1', { q: 'bad', own: 0.31, mode: 'norm', n: 7 })], { 1: { q: 'neutral', own: 0.12, mode: 'norm', n: 7 } }, 1000);
  const a = run(sh, [k('1', { q: 'bad', own: 0.31, mode: 'norm', n: 8 })], { 1: { q: 'neutral', own: 0.12, mode: 'norm', n: 8 } }, 1000 + GRACE_MS);
  strictEqual(a.log.length, 1);
  strictEqual(a.log[0][0], 'diff');
  ok(a.log[0][1].dorsal === '1' && a.log[0][1].panel === 'neutral' && a.log[0][1].logger === 'bad');
  strictEqual(a.log[0][1].ownPanel, 0.12); strictEqual(a.log[0][1].ownLogger, 0.31);
  strictEqual(run(sh, [k('1', { q: 'bad' })], { 1: { q: 'neutral' } }, 1000 + 2 * GRACE_MS).log.length, 0);
  const b = run(sh, [k('1', { q: 'bad' })], { 1: { q: 'bad' } }, 1000 + 3 * GRACE_MS);
  deepStrictEqual(b.log, [['match', { dorsal: '1', q: 'bad', durS: 30 }]]);
  strictEqual(sh.stats().diffs, 1); strictEqual(sh.stats().abiertas, 0);
});

test('el verde claro también cuenta', () => {
  const sh = createShadow();
  run(sh, [k('1', { q: 'neutral', lean: true })], { 1: { q: 'neutral', lean: false } }, 0);
  strictEqual(run(sh, [k('1', { q: 'neutral', lean: true })], { 1: { q: 'neutral', lean: false } }, GRACE_MS).log[0][1].logger, 'neutral~');
});

test('los karts que se saltan no se comparan', () => {
  const sh = createShadow();
  strictEqual(run(sh, [k('1', { q: 'bad' }), k('2', { q: 'bad' })], { 1: { q: 'good' }, 2: { q: 'bad' } }, 0, (e) => e.dorsal === '1').n, 1);
});

console.log('\n▸ En el panel\n');

// Karts de rivales con 8 vueltas a ritmos fijos y un `kq` del logger inventado
function feedRace(D, kqOf, myDorsal = '12') {
  const base = { '12': 66.0, '5': 66.0, '7': 65.9, '8': 66.1, '9': 66.05 };
  const eq = Object.entries(base).map(([d, t]) => ({ dorsal: d, name: 'EQ ' + d, pos: 1, pit: false, pitState: null, tours: 8,
    lastLap: t, lapHistory: Array(8).fill(t), kq: kqOf(d) }));
  D.feed({ equipos: eq });
}

test('compara los rivales con el color del panel; mi kart no', () => {
  const D = makeDashboard();
  D.open({ slug: 'lossantos', myDorsal: '12', pilotos: [{ name: 'Ana' }], stintMax: 40, stintMin: 10 });
  feedRace(D, () => ({ q: 'neutral' }));
  const st = D.run('EnSession.kqShadow.stats()');
  strictEqual(st.checks, 4);           // 5 karts menos el mío
  strictEqual(st.agree, 4);            // sin norma, a su ritmo: el panel también dice normal
});

test('el logger dice otra cosa durante 10 s → se apunta; el panel sigue con su color', () => {
  const D = makeDashboard();
  D.open({ slug: 'lossantos', myDorsal: '12', pilotos: [{ name: 'Ana' }], stintMax: 40, stintMin: 10 });
  const kq = (d) => (d === '7' ? { q: 'bad' } : { q: 'neutral' });
  feedRace(D, kq);
  D.setNow(D.now() + 11000);
  feedRace(D, kq);
  strictEqual(D.run('EnSession.kqShadow.stats().diffs'), 1);
  strictEqual(D.run('_enEffectiveQuality("7", EnSession.data.equipos.find(e=>e.dorsal==="7"), _enTrackAvgLive(EnSession.data.equipos))'), 'neutral');
});

test('con exclusiones en la media de pista no se compara nada', () => {
  const D = makeDashboard();
  D.open({ slug: 'lossantos', myDorsal: '12', pilotos: [{ name: 'Ana' }], stintMax: 40, stintMin: 10 });
  D.run('EnUi.excludedFromAvg["9"]=true');
  feedRace(D, () => ({ q: 'bad' }));
  strictEqual(D.run('EnSession.kqShadow.stats().checks'), 0);
});

test('Apex directo (sin kq): ni se crea la comparación de datos', () => {
  const D = makeDashboard();
  D.open({ slug: 'lossantos', myDorsal: '12', pilotos: [{ name: 'Ana' }], stintMax: 40, stintMin: 10 });
  D.feed({ equipos: [{ dorsal: '5', name: 'X', pos: 1, pit: false, pitState: null, tours: 8, lastLap: 66, lapHistory: Array(8).fill(66) },
    { dorsal: '7', name: 'Y', pos: 2, pit: false, pitState: null, tours: 8, lastLap: 66, lapHistory: Array(8).fill(66) }] });
  strictEqual(D.run('EnSession.kqShadow ? EnSession.kqShadow.stats().checks : 0'), 0);
});

console.log(`\n${passed} pasan, ${failed} fallan`);
if (failed) process.exit(1);
