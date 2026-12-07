// StintPro — la regla de calidad de kart es UNA: src/kart-quality.js (app) y
// stintpro-logger/kart-quality.js (VPS) tienen que ser el mismo fichero, byte a
// byte, y dar lo mismo. Si alguien toca una copia sin la otra, falla aquí.
// Ejecutar: node tests/kart-quality-shared.test.js
'use strict';
const { strictEqual, deepStrictEqual } = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FILES = { app: path.join(ROOT, 'src', 'kart-quality.js'), logger: path.join(ROOT, 'stintpro-logger', 'kart-quality.js') };
const COPIES = { app: require(FILES.app), logger: require(FILES.logger) };

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (e) { console.log(`  ✗ ${name} → ${e.message}`); failed++; }
}

// El logger calcula la calidad con estos tres módulos de la app, copiados tal cual
for (const f of ['kart-quality.js', 'en-traffic.js', 'en-quality-history.js']) {
  test(`${f}: la copia del logger es el mismo fichero`, () => {
    strictEqual(fs.readFileSync(path.join(ROOT, 'src', f), 'utf8'), fs.readFileSync(path.join(ROOT, 'stintpro-logger', f), 'utf8'),
      `src/${f} y stintpro-logger/${f} difieren: copia una en la otra`);
  });
}

test('canonName da lo mismo que _enCanonName del panel', () => {
  global.window = global.window || {};
  const { _enCanonName } = require(path.join(ROOT, 'src', 'en-state.js'));
  for (const n of ['José  Pérez', ' ana ', 'ÑANDÚ  r.', '', null, 'Müller-Lüdenscheidt'])
    strictEqual(COPIES.app.canonName(n), _enCanonName(n));
});

// Una carrera inventada: 3 stints del mismo piloto (dos de norma a +0,3 s de la
// pista y un tercero con kart rápido) y un cambio de piloto. Las dos copias
// tienen que dar la misma secuencia de colores y el mismo estado final.
function race(KQ) {
  const st = KQ.newState(), e = { lapHistory: [], pitState: null, pit: false }, out = [];
  let t = 0;
  const lap = (s, drv) => { e.lapHistory.push(s); e.lastLapAt = ++t; e.pitState = null;
    KQ.trackStint(st, e, 1500);
    const from = Math.min(st.stintStartIdx || 0, e.lapHistory.length);
    out.push(KQ.decide(st, e.lapHistory.slice(from), 65, drv, from + ':' + e.lapHistory.length)); };
  const pit = () => { e.pitState = 'in'; KQ.trackStint(st, e, 1500); e.pitState = 'out'; KQ.trackStint(st, e, 1500); };
  const stint = (n, d, drv) => { for (let i = 0; i < n; i++) lap(65 + d + (KQ.WARMUP[i] || 0) + (i % 3) * 0.05, drv); pit(); };
  stint(12, 0.3, 'ANA'); stint(12, 0.3, 'ANA'); stint(10, 0.0, 'ANA'); stint(10, 0.6, 'LUIS'); stint(10, 0.3, 'ANA');
  return { out, st };
}

test('misma secuencia de colores y mismo estado en las dos copias', () => {
  const a = race(COPIES.app), b = race(COPIES.logger);
  deepStrictEqual(a.out, b.out);
  deepStrictEqual(a.st, b.st);
});

test('la carrera inventada da lo esperado: rápido = bueno, nada antes de 5 vueltas', () => {
  const { out } = race(COPIES.app);
  // 1er stint: sin norma; con +0,3 s frente a la pista no llega al umbral de 1 s
  deepStrictEqual(out.slice(0, 4), [null, null, null, null]);
  strictEqual(out[4], 'neutral');
  // 3er stint (vueltas 25-34): 0,3 s mejor que sus dos stints anteriores → bueno
  strictEqual(out[24 + 9], 'good');
  // 4º stint, otro piloto sin stints propios, 0,3 s peor que la norma del equipo → malo
  strictEqual(out[34 + 9], 'bad');
});

test('constantes de la regla', () => {
  const KQ = COPIES.app;
  deepStrictEqual(KQ.WARMUP, [0.36, 0.19, 0.13, 0.08, 0.06]);
  strictEqual(KQ.MIN_CLEAN, 5); strictEqual(KQ.NORM_THR, 0.2); strictEqual(KQ.GOOD_THR, 0.15);
  strictEqual(KQ.NORM_MIN_LAPS, 8);
});

test('cleanLaps da lo mismo que _enCleanLaps de analysis.js', () => {
  const { _enCleanLaps } = require(path.join(ROOT, 'src', 'analysis.js'));
  const cases = [[], [65], [65, 66], [65, 65.5, 200, 64.9, 68, 66.1, 90], [70, 63, 63.2, 63.1, 66, 63.4]];
  for (let k = 0; k < 200; k++) cases.push(Array.from({ length: 3 + (k % 15) }, (_, i) => 60 + ((k * 7 + i * 13) % 50) / 7 + (i % 5 === 4 ? 30 : 0)));
  for (const c of cases) deepStrictEqual(COPIES.app.cleanLaps(c), _enCleanLaps(c));
});

console.log(`\n${passed} pasan, ${failed} fallan`);
if (failed) process.exit(1);
