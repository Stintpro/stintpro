// StintPro — tests del modelo de la pestaña Estrategia (en-box-model.js)
// Ejecutar: node tests/box-model.test.js
'use strict';

const { strictEqual, ok } = require('assert');
const M = require('../src/en-box-model');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '→', e.message); failed++; }
}

const MIN = 60 * 1000;

// ── #1 Recomendación táctica ──────────────────────────────────────────────
// Decide solo con mi kart, el stint mínimo y las paradas de sobra. El % del box
// ya no entra (la cola acierta como el azar en 6 carreras reales).
console.log('\n▸ Recomendación táctica\n');

const baseTactic = {
  canPit: true, stintMinLeft: 0, myQuality: 'bad', strategic: 1, totalStops: 5,
  stintPct: 50, raceRemMin: 120, stintMaxMin: 40,
};

test('kart malo + paradas de sobra → recházalo, diga lo que diga el % del box', () => {
  // 26H Alcanede: con kart malo, el siguiente kart al azar rodó 0,30 s mejor (77/98)
  for (const probAcceso of [null, 0, 10, 24, 30, 80]) {
    const a = M.tacticalAdvice({ ...baseTactic, strategic: 3, probAcceso, bestFutureProb: 90, bestFutureMin: '~5 min' });
    ok(/Recházalo/.test(a.html), a.html);
    ok(a.html.includes('3 paradas'), a.html);
    ok(!/Espera/.test(a.html), 'no debe mandar esperar: ' + a.html);
    strictEqual(a.color, 'var(--state-ok)');
  }
});

test('la recomendación nunca cita un % de pool', () => {
  for (const myQuality of ['good', 'neutral', 'bad', null])
    for (const strategic of [null, 0, 2]) {
      const a = M.tacticalAdvice({ ...baseTactic, myQuality, strategic, probAcceso: 45 });
      ok(!/\d+%/.test(a.html) && !/pool/i.test(a.html), a.html);
    }
});

test('kart malo SIN paradas de sobra → apura el stint, no propone rechazarlo', () => {
  const a = M.tacticalAdvice({ ...baseTactic, strategic: 0 });
  ok(!/Recházalo/.test(a.html), a.html);
  ok(/Apura el stint/.test(a.html), a.html);
});

test('kart malo sin paradas obligatorias configuradas → recházalo (paradas libres)', () => {
  const a = M.tacticalAdvice({ ...baseTactic, totalStops: 0, strategic: 0 });
  ok(/Recházalo/.test(a.html) && /paradas libres/.test(a.html), a.html);
});

test('kart bueno → exprímelo, nunca parada anticipada', () => {
  for (const probAcceso of [null, 40, 80]) {
    const a = M.tacticalAdvice({ ...baseTactic, myQuality: 'good', strategic: 3, stintPct: 60, probAcceso });
    ok(/Exprímelo/.test(a.html), a.html);
    ok(!/anticipada/.test(a.html), a.html);
  }
});

test('kart neutro → sigue, sin proponer parada', () => {
  const a = M.tacticalAdvice({ ...baseTactic, myQuality: 'neutral', strategic: 3, probAcceso: 80 });
  ok(/Sigue/.test(a.html), a.html);
  ok(!/parada táctica|Recházalo/.test(a.html), a.html);
});

test('kart sin valorar → lo dice en llano', () => {
  const a = M.tacticalAdvice({ ...baseTactic, myQuality: null });
  ok(/aún no tiene vueltas/.test(a.html), a.html);
});

// ── Rechazo de kart por stint corto, con la deuda de paradas ──────────────
// Medido en la 26H Alcanede y henakart 7-nov: un stint de menos de la mitad del
// disponible deja un kart +0,39 s peor que la norma del equipo, salvo que la
// deuda de paradas lo obligue (disponible < 60 % del nominal) o sea el 1er stint.
console.log('\n▸ Rechazo por stint corto\n');
const H = 3600e3;
const alc = { totalStops: 34, raceDurMs: 26 * H, pitMs: 210e3, stintMaxMs: 60 * MIN };

test('rechazo: 26H, 5 min de stint con 20 h por delante → rechazado', () => {
  const r = M.rejectedStint({ ...alc, stintMs: 5 * MIN, stopsBefore: 5, remainingMs: 20 * H });
  strictEqual(r.rejected, true);
  ok(r.ratio < 0.5, String(r.ratio));
});

test('rechazo: a falta de 30 min con 2 paradas pendientes → NO (es la deuda)', () => {
  const r = M.rejectedStint({ ...alc, stintMs: 5 * MIN, stopsBefore: 32, remainingMs: 30 * MIN });
  strictEqual(r.rejected, false);
  ok(r.squeeze < 0.6, String(r.squeeze));
});

test('rechazo: el 1er stint corto es estrategia → sin veredicto', () => {
  strictEqual(M.rejectedStint({ ...alc, stintMs: 5 * MIN, stopsBefore: 0, remainingMs: 25 * H }), null);
});

test('rechazo: stint normal de 40 min → no rechazado', () => {
  strictEqual(M.rejectedStint({ ...alc, stintMs: 40 * MIN, stopsBefore: 5, remainingMs: 20 * H }).rejected, false);
});

test('rechazo: henakart 50 min / 2 paradas, 2º stint de 4 min → rechazado', () => {
  const r = M.rejectedStint({ totalStops: 2, raceDurMs: 50 * MIN, pitMs: 120e3, stintMaxMs: 0, stintMs: 4 * MIN, stopsBefore: 1, remainingMs: 30 * MIN });
  strictEqual(r.rejected, true);
});

test('rechazo: sin paradas configuradas, sin reloj o sin stint → sin veredicto', () => {
  strictEqual(M.rejectedStint({ ...alc, totalStops: 0, stintMs: 5 * MIN, stopsBefore: 5, remainingMs: 20 * H }), null);
  strictEqual(M.rejectedStint({ ...alc, stintMs: 5 * MIN, stopsBefore: 5, remainingMs: null }), null);
  strictEqual(M.rejectedStint({ ...alc, stintMs: null, stopsBefore: 5, remainingMs: 20 * H }), null);
  strictEqual(M.rejectedStint({ ...alc, stintMs: 5 * MIN, stopsBefore: 34, remainingMs: 1 * H }), null);
});

test('stint mínimo sin cumplir manda sobre todo lo demás', () => {
  const a = M.tacticalAdvice({ ...baseTactic, canPit: false, stintMinLeft: 7 });
  ok(a.html.includes('faltan 7 min'), a.html);
});

test('los colores de la recomendación son tokens de estado o los acentos no-estado conocidos', () => {
  const PERMITIDOS = ['var(--state-ok)', 'var(--state-warn)', 'var(--state-alert)', '#c084fc', '#60a5fa', '#9ca3af'];
  const casos = [];
  for (const myQuality of ['good', 'neutral', 'bad', null])
    for (const canPit of [true, false])
      for (const strategic of [null, 0, 1])
        casos.push({ ...baseTactic, myQuality, canPit, strategic });
  for (const c of casos) {
    const a = M.tacticalAdvice(c);
    ok(PERMITIDOS.includes(a.color), `color no permitido ${a.color} para ${JSON.stringify(c)}`);
  }
});

// ── #2 Inicio del stint de los rivales ────────────────────────────────────
console.log('\n▸ Inicio del stint de los rivales\n');

test('ancla de carrera: la salida oficial (com|) manda', () => {
  const now = 10 * 3600 * 1000;
  strictEqual(M.raceAnchor(null, { at: now - 30 * MIN }, 0, now), now - 30 * MIN);
});

test('ancla de carrera: sin com| pero con reloj y duración → now − transcurrido', () => {
  const now = 10 * 3600 * 1000;
  const clock = { synced: true, countUp: false, remainingMs: 150 * MIN };
  strictEqual(M.raceAnchor(clock, null, 180 * MIN, now), now - 30 * MIN);
});

test('ancla de carrera: reloj ascendente o sin duración → desconocida', () => {
  const now = 10 * 3600 * 1000;
  strictEqual(M.raceAnchor({ synced: true, countUp: true, remainingMs: 5 * MIN }, null, 180 * MIN, now), null);
  strictEqual(M.raceAnchor({ synced: true, countUp: false, remainingMs: 150 * MIN }, null, 0, now), null);
});

test('ancla de carrera: reloj mayor que la duración (mal configurada) → desconocida', () => {
  const now = 10 * 3600 * 1000;
  strictEqual(M.raceAnchor({ synced: true, countUp: false, remainingMs: 200 * MIN }, null, 180 * MIN, now), null);
});

test('rival en su 1er stint (0 paradas, nunca visto en pit) → arranca en la salida de la carrera', () => {
  strictEqual(M.rivalStintStart(undefined, 0, 1000), 1000);
});

test('rival con salida de pit observada → esa salida', () => {
  strictEqual(M.rivalStintStart(5000, 3, 1000), 5000);
});

test('rival con paradas previas a conectar y salida no observada → desconocido (no inventa)', () => {
  strictEqual(M.rivalStintStart(undefined, 2, 1000), null);
});

test('rival en pit (null) → sin stint en curso', () => {
  strictEqual(M.rivalStintStart(null, 0, 1000), null);
});

test('seguimiento: un kart en pista nunca visto en pit NO recibe "now" como salida', () => {
  const map = {};
  M.trackRivalPitOut(map, { dorsal: '7', pit: false, pitState: null }, 9000);
  strictEqual(map['7'], undefined);
});

test('seguimiento: pit in → null; al volver a pista (aunque Apex salte el out) → now', () => {
  const map = {};
  M.trackRivalPitOut(map, { dorsal: '7', pit: true, pitState: 'in' }, 1000);
  strictEqual(map['7'], null);
  M.trackRivalPitOut(map, { dorsal: '7', pit: false, pitState: null }, 5000);
  strictEqual(map['7'], 5000);
  M.trackRivalPitOut(map, { dorsal: '7', pit: false, pitState: null }, 9000);
  strictEqual(map['7'], 5000, 'no se reescribe en cada tick');
});

test('seguimiento: estado out explícito → now', () => {
  const map = {};
  M.trackRivalPitOut(map, { dorsal: '7', pit: true, pitState: 'out' }, 3000);
  strictEqual(map['7'], 3000);
});

// ── #5 Mi kart no es un rival ─────────────────────────────────────────────
console.log('\n▸ Mi kart fuera de las listas de rivales\n');

test('isMine compara dorsales como texto', () => {
  ok(M.isMine({ dorsal: 7 }, '7'));
  ok(M.isMine({ dorsal: '7' }, ' 7 '));
  ok(!M.isMine({ dorsal: '17' }, '7'));
  ok(!M.isMine({ dorsal: '7' }, ''));
  ok(!M.isMine({ dorsal: '7' }, undefined));
});

// ── #6/#9 Cola con pesos: salida por tipo de box ─────────────────────────
console.log('\n▸ Cola del box — salida de un equipo\n');

const K = (quality, dorsal) => ({ quality, dorsal: dorsal || '?' });
const W = (q) => q.map(k => +M.weight(k).toFixed(3));
const approx = (a, b, msg) => ok(Math.abs(a - b) < 1e-6, `${msg || ''} esperado ${b}, obtenido ${a}`);

test('línea: sale exactamente el primero', () => {
  const q = M.applyPitOut([K('good', '1'), K('bad', '2'), K('neutral', '3')], 'line', 2);
  strictEqual(q.map(k => k.dorsal).join(','), '2,3');
});

test('batería (sorteo entre TODOS): cada kart pierde 1/N de su peso', () => {
  const q = M.applyPitOut([K('good'), K('bad'), K('bad'), K('neutral')], 'battery', 2);
  strictEqual(q.length, 4);
  W(q).forEach(w => approx(w, 0.75));
});

test('batería: el peso total baja exactamente en 1', () => {
  const q = M.applyPitOut([K('good'), K('bad'), K('neutral')], 'battery', 2);
  approx(q.reduce((a, k) => a + M.weight(k), 0), 2);
});

test('columnas (sorteo en fila 1): solo la fila 1 pierde peso', () => {
  const q = M.applyPitOut([K('good'), K('bad'), K('neutral'), K('good')], 'columns', 2);
  const w = W(q);
  approx(w[0], 0.5); approx(w[1], 0.5); approx(w[2], 1); approx(w[3], 1);
});

test('columnas: tras una salida, la fila 1 es la primera unidad de peso acumulado', () => {
  let q = [K('good', 'a'), K('bad', 'b'), K('neutral', 'c'), K('good', 'd')];
  q = M.applyPitOut(q, 'columns', 2); // a:.5 b:.5 c:1 d:1 → zona = a,b + c
  const z = M.accessibleZone(q, 'columns', 2);
  approx(z.reduce((a, x) => a + x.share, 0), 2, 'zona = 2 karts');
  approx(z.find(x => x.k.dorsal === 'c').share, 1);
  ok(!z.find(x => x.k.dorsal === 'd'), 'd sigue bloqueado');
});

test('los karts con peso residual (<5%) se podan', () => {
  let q = [K('good'), K('bad')];
  q = M.applyPitOut(q, 'battery', 2); // .5 .5
  q = M.applyPitOut(q, 'battery', 2); // 0 0
  strictEqual(q.length, 0);
});

test('salida con la cola vacía no rompe', () => {
  strictEqual(M.applyPitOut([], 'battery', 2).length, 0);
});

test('applyPitOut no muta la cola original', () => {
  const orig = [K('good'), K('bad')];
  M.applyPitOut(orig, 'battery', 2);
  strictEqual(orig[0].w, undefined);
});

// ── #7 Una sola métrica: probabilidad de acceso ──────────────────────────
console.log('\n▸ Probabilidad de acceso (misma métrica en todos los bloques)\n');

test('línea: primero bueno → 100, primero neutro → 0 (neutro no es bueno)', () => {
  strictEqual(M.accessProb([K('good'), K('bad')], 'line', 2).prob, 100);
  strictEqual(M.accessProb([K('neutral'), K('good')], 'line', 2).prob, 0);
});

test('línea: primero desconocido → sin datos (null), no 50 inventado', () => {
  strictEqual(M.accessProb([K('unknown'), K('good')], 'line', 2).prob, null);
});

test('batería: % de buenos entre TODA la cola (sin puestos ni espera)', () => {
  strictEqual(M.accessProb([K('good'), K('bad'), K('bad'), K('good'), K('good'), K('bad')], 'battery', 2).prob, 50);
});

test('columnas: % de buenos en la fila 1', () => {
  strictEqual(M.accessProb([K('good'), K('bad'), K('good'), K('good')], 'columns', 2).prob, 50);
});

test('los desconocidos no cuentan como malos: se estima sobre los conocidos y se marca parcial', () => {
  const r = M.accessProb([K('good'), K('unknown'), K('unknown'), K('bad')], 'battery', 2);
  strictEqual(r.prob, 50);
  approx(r.knownShare, 0.5);
});

test('cola toda desconocida o vacía → null', () => {
  strictEqual(M.accessProb([K('unknown'), K('unknown')], 'battery', 2).prob, null);
  strictEqual(M.accessProb([], 'battery', 2).prob, null);
});

test('los pesos cuentan: kart bueno medio-sacado pesa la mitad', () => {
  const r = M.accessProb([{ ...K('good'), w: 0.5 }, K('bad')], 'battery', 2);
  strictEqual(r.prob, 33);
});

// ── #3/#7/#8 Previsión de box ─────────────────────────────────────────────
console.log('\n▸ Previsión de box\n');

test('previsión: "Ahora" coincide con la probabilidad de acceso de arriba', () => {
  const q = [K('good'), K('bad'), K('bad'), K('bad')];
  const f = M.forecast(q, 'line', 2, []);
  strictEqual(f.now, M.accessProb(q, 'line', 2).prob);
});

test('batería: un rival con kart NEUTRO que para baja la probabilidad (se puede llevar un bueno)', () => {
  const q = [K('good'), K('good'), K('bad'), K('bad')]; // 50%
  const f = M.forecast(q, 'battery', 2, [{ quality: 'neutral', minLeft: 3 }]);
  ok(f.steps[0].prob < 50, `esperado <50, obtenido ${f.steps[0].prob}`);
});

test('batería: rival con kart bueno sube, con kart malo baja', () => {
  const q = [K('good'), K('bad')];
  ok(M.forecast(q, 'battery', 2, [{ quality: 'good', minLeft: 1 }]).steps[0].prob > 50);
  ok(M.forecast(q, 'battery', 2, [{ quality: 'bad', minLeft: 1 }]).steps[0].prob < 50);
});

test('línea: la previsión dice qué kart quedaría primero tras cada parada rival', () => {
  const q = [K('bad'), K('good'), K('bad')];
  const f = M.forecast(q, 'line', 2, [{ quality: 'neutral', minLeft: 2 }, { quality: 'good', minLeft: 5 }]);
  strictEqual(f.now, 0);
  strictEqual(f.steps[0].prob, 100, 'tras la 1ª parada el primero es el bueno');
  strictEqual(f.steps[1].prob, 0, 'tras la 2ª, el malo');
});

test('previsión no muta la cola real', () => {
  const q = [K('good'), K('bad')];
  M.forecast(q, 'battery', 2, [{ quality: 'bad', minLeft: 1 }]);
  strictEqual(q.length, 2); strictEqual(q[0].w, undefined);
});

test('previsión: las paradas se aplican por minuto, no por el orden en que llegan', () => {
  // Rivales por posición: P1 para en 9 min, P2 en 1, P3 en 2.
  const q = [K('bad'), K('bad'), K('good'), K('good')];
  const f = M.forecast(q, 'line', 2, [
    { quality: 'neutral', minLeft: 9, dorsal: '1' },
    { quality: 'neutral', minLeft: 1, dorsal: '2' },
    { quality: 'neutral', minLeft: 2, dorsal: '3' },
  ]);
  strictEqual(f.steps.map(s => s.minLeft).join(','), '1,2,9');
  strictEqual(f.steps[0].prob, 0, 'al minuto 1 solo ha parado uno: el primero sigue siendo malo');
  strictEqual(f.steps[1].prob, 100, 'al minuto 2 ya toca el bueno');
});

test('previsión: cada paso coincide con el modelo vivo (boxOnPitEvent)', () => {
  for (const type of ['battery', 'columns', 'line']) {
    const q = [K('good'), K('bad'), K('neutral'), K('bad')];
    const f = M.forecast(q, type, 2, [{ quality: 'good', minLeft: 1, dorsal: '7' }]);
    const live = M.boxOnPitEvent(q, {}, { dorsal: '7', kind: 'in', quality: 'good' }, type, 2);
    strictEqual(f.steps[0].prob, M.accessProb(live, type, 2).prob, type);
  }
});

// ── #4 Paradas obligadas por el stint máximo ─────────────────────────────
console.log('\n▸ Paradas necesarias\n');

test('60 min restantes, stint máx 40, recién salido → 1 parada (no 2)', () => {
  strictEqual(M.stopsNeeded(60 * MIN, 40 * MIN, 0, 0), 1);
});

test('descuenta lo que ya llevas de stint: 30 min restantes, 35 de 40 hechos → 1 parada', () => {
  strictEqual(M.stopsNeeded(30 * MIN, 40 * MIN, 35 * MIN, 0), 1);
});

test('si el stint actual llega a meta → 0 paradas', () => {
  strictEqual(M.stopsNeeded(30 * MIN, 40 * MIN, 5 * MIN, 0), 0);
});

test('la parada consume reloj: 81 min, máx 40, parada 2 → 2 paradas', () => {
  // stint actual 40 → quedan 41; una parada (2) + stint (40) = 42 ≥ 41 → 1… con
  // elapsed 0: 81−40 = 41 → ceil(41/42) = 1
  strictEqual(M.stopsNeeded(81 * MIN, 40 * MIN, 0, 2 * MIN), 1);
  strictEqual(M.stopsNeeded(125 * MIN, 40 * MIN, 0, 2 * MIN), 3);
});

test('sin stint máximo o sin reloj → null (no se puede calcular)', () => {
  strictEqual(M.stopsNeeded(60 * MIN, 0, 0, 0), null);
  strictEqual(M.stopsNeeded(0, 40 * MIN, 0, 0), null);
});

// ── Plan de paradas común (Estrategia y Mi equipo) ───────────────────────
console.log('\n▸ Plan de paradas\n');

const basePlan = { totalStops: 6, standsCount: 4, histLen: 4, raceRemMs: 60 * MIN,
  stintMaxMs: 40 * MIN, stintElapsedMs: 5 * MIN, pitMs: 3 * MIN };

test('plan: 4/6 hechas, 60 min, máx 40 → 1 obligada y 1 estratégica', () => {
  const p = M.stopPlan(basePlan);
  strictEqual(p.stopsDone, 4); strictEqual(p.stopsRemaining, 2);
  strictEqual(p.minNec, 1); strictEqual(p.strategic, 1);
});

test('plan: conectando tarde (sin historial local) manda el standsCount de Apex', () => {
  const p = M.stopPlan({ ...basePlan, histLen: 0 });
  strictEqual(p.stopsDone, 4); strictEqual(p.strategic, 1);
});

test('plan: sin columna oficial usa el historial local', () => {
  strictEqual(M.stopPlan({ ...basePlan, standsCount: 0, histLen: 3 }).stopsDone, 3);
});

test('plan: sin reloj de carrera las estratégicas son desconocidas (null), no todas', () => {
  const p = M.stopPlan({ ...basePlan, raceRemMs: null });
  strictEqual(p.strategic, null); strictEqual(p.minNec, null); strictEqual(p.avgStintMin, null);
});

test('plan: sin stint máximo todas las restantes son obligadas', () => {
  const p = M.stopPlan({ ...basePlan, stintMaxMs: null });
  strictEqual(p.minNec, 2); strictEqual(p.strategic, 0);
});

test('plan: stint medio = tiempo de pista restante (con el stint en curso) entre los stints que quedan', () => {
  // (60 − 2×3 + 5) / 3 = 19,7 → 20
  strictEqual(M.stopPlan(basePlan).avgStintMin, 20);
});

test('plan: reloj a cero (fin de carrera) → 0 obligadas', () => {
  strictEqual(M.stopPlan({ ...basePlan, raceRemMs: 0 }).minNec, 0);
});

test('raceRemainingMs: cuenta atrás → lo que marca; ascendente con duración → duración − transcurrido', () => {
  strictEqual(M.raceRemainingMs({ synced: true, countUp: false, remainingMs: 30 * MIN }, 0), 30 * MIN);
  strictEqual(M.raceRemainingMs({ synced: true, countUp: true, remainingMs: 100 * MIN }, 180 * MIN), 80 * MIN);
  strictEqual(M.raceRemainingMs({ synced: true, countUp: true, remainingMs: 100 * MIN }, 0), null);
  strictEqual(M.raceRemainingMs({ synced: false, countUp: false, remainingMs: null }, 180 * MIN), null);
});

test('táctica sin reloj (strategic null): con kart malo NO recomienda cazar', () => {
  const a = M.tacticalAdvice({ ...baseTactic, strategic: null, raceRemMin: null });
  ok(!/Recházalo/.test(a.html), a.html);
  ok(/sin reloj/i.test(a.html), a.html);
});

test('táctica sin reloj: con kart bueno no propone parada anticipada', () => {
  const a = M.tacticalAdvice({ ...baseTactic, myQuality: 'good', strategic: null, raceRemMin: null, probAcceso: 80 });
  ok(!/anticipada/.test(a.html), a.html);
});

test('¿Apurar máx?: descuenta lo que ya llevas del stint en curso', () => {
  // 60 min de pista, máx 40, mín 20, 2 paradas, llevo 30 → me quedan 10 de apurar
  const r = M.pushCheck({ trackTimeMin: 60, stintMaxM: 40, stintMinM: 20, stopsLeft: 2, stintElapsedMin: 30 });
  strictEqual(r.pushLeftMin, 10);
  strictEqual(r.afterPushAvg, 25);
  strictEqual(r.canPush, true);
});

test('¿Apurar máx?: recién salido resta el stint máximo entero', () => {
  const r = M.pushCheck({ trackTimeMin: 60, stintMaxM: 40, stintMinM: 20, stopsLeft: 2, stintElapsedMin: 0 });
  strictEqual(r.afterPushAvg, 10); strictEqual(r.canPush, false);
});

test('¿Apurar máx?: sin stint máximo o sin paradas pendientes → null', () => {
  strictEqual(M.pushCheck({ trackTimeMin: 60, stintMaxM: 0, stintMinM: 20, stopsLeft: 2, stintElapsedMin: 0 }).canPush, null);
  strictEqual(M.pushCheck({ trackTimeMin: 60, stintMaxM: 40, stintMinM: 20, stopsLeft: 0, stintElapsedMin: 0 }).canPush, null);
});

// ── Parada = intercambio (la reserva no crece durante una ola) ──────────
console.log('\n▸ Parada = intercambio en el pit in\n');

const reserva = (n) => Array.from({ length: n }, () => K('unknown'));
const totalW = (q) => q.reduce((a, k) => a + M.weight(k), 0);
const ev = (dorsal, kind, quality) => ({ dorsal, kind, quality: quality || 'bad', name: 'EQ ' + dorsal });

test('ola de 15 paradas con 10 de reserva: la cola sigue en 10 (no se dispara a 25)', () => {
  for (const type of ['line', 'columns', 'battery']) {
    let q = reserva(10); const sw = {};
    for (let i = 1; i <= 15; i++) q = M.boxOnPitEvent(q, sw, ev(String(i), 'in'), type, 2);
    approx(totalW(q), 10, type + ' tras los si');
    for (let i = 1; i <= 15; i++) q = M.boxOnPitEvent(q, sw, ev(String(i), 'out'), type, 2);
    approx(totalW(q), 10, type + ' tras los so');
  }
});

test('línea: al entrar se lleva el primero y deja el suyo al final', () => {
  const q = M.boxOnPitEvent([K('good', 'a'), K('bad', 'b'), K('neutral', 'c')], {}, ev('9', 'in', 'good'), 'line', 2);
  strictEqual(q.map(k => k.dorsal).join(','), 'b,c,9');
  strictEqual(q[2].quality, 'good');
});

test('línea en ola: el 11º en entrar se lleva el kart que dejó el 1º', () => {
  let q = reserva(10); const sw = {};
  for (let i = 1; i <= 10; i++) q = M.boxOnPitEvent(q, sw, ev(String(i), 'in', i === 1 ? 'good' : 'bad'), 'line', 2);
  strictEqual(q[0].dorsal, '1', 'el primero de la cola es el kart del equipo 1');
  strictEqual(M.accessProb(q, 'line', 2).prob, 100);
});

test('batería: no puede sortearse su propio kart (se saca antes de dejarlo)', () => {
  const q = M.boxOnPitEvent([K('good', 'a')], {}, ev('9', 'in', 'bad'), 'battery', 2);
  strictEqual(q.length, 1); strictEqual(q[0].dorsal, '9');
});

test('el so de una parada ya intercambiada no toca la cola', () => {
  const sw = {};
  let q = M.boxOnPitEvent([K('good', 'a'), K('bad', 'b')], sw, ev('9', 'in'), 'line', 2);
  const antes = q.map(k => k.dorsal).join(',');
  q = M.boxOnPitEvent(q, sw, ev('9', 'out'), 'line', 2);
  strictEqual(q.map(k => k.dorsal).join(','), antes);
});

test('si repetido de la misma parada → un solo intercambio', () => {
  const sw = {};
  let q = M.boxOnPitEvent([K('good', 'a'), K('bad', 'b')], sw, ev('9', 'in'), 'line', 2);
  q = M.boxOnPitEvent(q, sw, ev('9', 'in'), 'line', 2);
  strictEqual(q.map(k => k.dorsal).join(','), 'b,9');
});

test('so sin si visto (conectado a mitad de parada) → intercambia en el so', () => {
  const q = M.boxOnPitEvent([K('good', 'a'), K('bad', 'b')], {}, ev('9', 'out'), 'line', 2);
  strictEqual(q.map(k => k.dorsal).join(','), 'b,9');
});

test('dos paradas seguidas del mismo equipo → dos intercambios', () => {
  const sw = {};
  let q = [K('good', 'a'), K('bad', 'b'), K('neutral', 'c')];
  q = M.boxOnPitEvent(q, sw, ev('9', 'in'), 'line', 2);
  q = M.boxOnPitEvent(q, sw, ev('9', 'out'), 'line', 2);
  q = M.boxOnPitEvent(q, sw, ev('9', 'in'), 'line', 2);
  strictEqual(q.map(k => k.dorsal).join(','), 'c,9,9');
});

test('ningún kart pesa más de 1 tras muchas olas', () => {
  for (const type of ['columns', 'battery']) {
    let q = reserva(10); const sw = {};
    for (let i = 1; i <= 60; i++) { q = M.boxOnPitEvent(q, sw, ev(String(i % 20), 'in'), type, 3); q = M.boxOnPitEvent(q, sw, ev(String(i % 20), 'out'), type, 3); }
    ok(q.every(k => M.weight(k) <= 1 + 1e-9), type);
    approx(totalW(q), 10, type);
  }
});

test('Apex se salta el so (si → en pista): la siguiente parada SÍ intercambia', () => {
  const sw = {};
  let q = [K('good', 'a'), K('bad', 'b'), K('neutral', 'c')];
  q = M.boxOnPitEvent(q, sw, ev('9', 'in'), 'line', 2);
  q = M.boxOnPitEvent(q, sw, { dorsal: '9', kind: 'track' }, 'line', 2);
  q = M.boxOnPitEvent(q, sw, ev('9', 'in'), 'line', 2);
  strictEqual(q.map(k => k.dorsal).join(','), 'c,9,9');
});

test('volver a pista no toca la cola', () => {
  const q = M.boxOnPitEvent([K('good', 'a')], {}, { dorsal: '9', kind: 'track' }, 'line', 2);
  strictEqual(q.map(k => k.dorsal).join(','), 'a');
});

test('boxOnPitEvent no muta la cola original', () => {
  const orig = [K('good', 'a'), K('bad', 'b')];
  M.boxOnPitEvent(orig, {}, ev('9', 'in'), 'line', 2);
  strictEqual(orig.length, 2); strictEqual(orig[0].dorsal, 'a');
});

// ── Mejora 2: aviso de cola desincronizada + reset ────────────────────────
console.log('\n▸ Desincronización y reset de la cola\n');

test('makeReserve crea N desconocidos con id único', () => {
  const r = M.makeReserve(4);
  strictEqual(r.length, 4);
  ok(r.every(k => k.quality === 'unknown' && k.dorsal === '?'));
  strictEqual(new Set(r.map(k => k.id)).size, 4);
});

test('queueDrift: cola que pesa lo que la reserva → sin desincronización', () => {
  const d = M.queueDrift(M.makeReserve(10), 10);
  strictEqual(d.drift, false); approx(d.total, 10);
});

test('queueDrift: 12 en cola con reserva de 10 → desincronizada', () => {
  const d = M.queueDrift(M.makeReserve(12), 10);
  strictEqual(d.drift, true); approx(d.total, 12); strictEqual(d.reserve, 10);
});

test('queueDrift: tolera medio kart de ruido de redondeo', () => {
  strictEqual(M.queueDrift([...M.makeReserve(9), { ...K('good'), w: 0.7 }], 10).drift, false);
});

test('reset "unknown": N desconocidos', () => {
  const q = M.resetQueue([K('good'), K('bad')], 5, 'unknown');
  strictEqual(q.length, 5); ok(q.every(k => k.quality === 'unknown'));
});

test('reset "keepLast": conserva los últimos N por peso (los más recientes)', () => {
  const q = M.resetQueue([K('good', 'a'), K('bad', 'b'), K('neutral', 'c'), K('good', 'd')], 2, 'keepLast');
  strictEqual(q.map(k => k.dorsal).join(','), 'c,d');
  approx(totalW(q), 2);
});

test('reset "keepLast": recorta parcialmente el más antiguo para cuadrar la reserva', () => {
  const q = M.resetQueue([K('good', 'a'), { ...K('bad', 'b'), w: 0.5 }, { ...K('neutral', 'c'), w: 0.8 }], 1, 'keepLast');
  approx(totalW(q), 1);
  strictEqual(q[q.length - 1].dorsal, 'c');
});

test('reset "keepLast" con menos karts que la reserva → rellena con desconocidos delante', () => {
  const q = M.resetQueue([K('good', 'a')], 3, 'keepLast');
  strictEqual(q.length, 3);
  strictEqual(q[2].dorsal, 'a');
  ok(q[0].quality === 'unknown' && q[1].quality === 'unknown');
});

test('reset "keepLast" con peso fraccionario por debajo de la reserva → pesa justo N', () => {
  for (const w of [0.5, 0.3, 0.7]) {
    const q = M.resetQueue([{ ...K('good', 'a'), w }], 3, 'keepLast');
    const d = M.queueDrift(q, 3);
    ok(Math.abs(d.total - 3) < 1e-9, `w=${w}: total ${d.total}`);
    strictEqual(q[q.length - 1].dorsal, 'a');
  }
});

// ── Mejora 1: corregir la cola con el ritmo del rival ────────────────────
console.log('\n▸ Inferencia: qué kart se llevó el rival\n');

const byDorsal = (q, d) => q.filter(k => k.dorsal === d);
function batteryWithPending(quals) {
  const sw = {}, pend = {};
  const base = quals.map((q, i) => ({ ...K(q, 'r' + i), id: 'id' + i }));
  const q = M.boxOnPitEvent(base, sw, { ...ev('9', 'in', 'bad'), lapIdx: 10 }, 'battery', 2, pend);
  return { q, pend };
}

test('batería: el intercambio guarda cuánto se restó a cada kart (pendiente de confirmar)', () => {
  const { pend } = batteryWithPending(['good', 'bad', 'bad', 'bad']);
  ok(pend['9'], 'hay pendiente');
  approx(Object.values(pend['9'].cut).reduce((a, b) => a + b, 0), 1);
  strictEqual(pend['9'].lapIdx, 10);
});

test('línea: no hay nada que inferir (sabemos qué kart se llevó)', () => {
  const pend = {};
  M.boxOnPitEvent([K('good'), K('bad')], {}, ev('9', 'in'), 'line', 2, pend);
  strictEqual(pend['9'], undefined);
});

test('rival rueda BUENO → el kart bueno es el que casi seguro salió', () => {
  const { q, pend } = batteryWithPending(['good', 'bad', 'bad', 'bad']);
  const r = M.resolvePending(q, pend, '9', 'good');
  ok(M.weight(byDorsal(r, 'r0')[0] || { w: 0 }) < 0.3, 'el bueno casi se va');
  ['r1', 'r2', 'r3'].forEach(d => ok(M.weight(byDorsal(r, d)[0]) > 0.9, d + ' casi intacto'));
  approx(totalW(r), totalW(q), 'la masa se conserva');
});

test('rival rueda MALO → los malos pierden y el bueno recupera', () => {
  const { q, pend } = batteryWithPending(['good', 'bad', 'bad', 'bad']);
  const r = M.resolvePending(q, pend, '9', 'bad');
  ok(M.weight(byDorsal(r, 'r0')[0]) > 0.95, 'el bueno vuelve casi entero');
  approx(totalW(r), totalW(q));
});

test('un kart desconocido también pudo ser el bueno que se llevó', () => {
  const { q, pend } = batteryWithPending(['unknown', 'bad', 'bad']);
  const r = M.resolvePending(q, pend, '9', 'good');
  ok(M.weight(byDorsal(r, 'r0')[0]) < M.weight(byDorsal(r, 'r1')[0]), 'el desconocido pierde más que los malos');
});

test('calidad observada que no está en la zona → sin cambio (se queda la resta uniforme)', () => {
  const { q, pend } = batteryWithPending(['bad', 'bad', 'bad']);
  const r = M.resolvePending(q, pend, '9', 'good');
  W(r).forEach((w, i) => approx(w, W(q)[i]));
});

test('resolver consume el pendiente: una segunda llamada no hace nada', () => {
  const { q, pend } = batteryWithPending(['good', 'bad']);
  const r1 = M.resolvePending(q, pend, '9', 'good');
  strictEqual(pend['9'], undefined);
  const r2 = M.resolvePending(r1, pend, '9', 'bad');
  W(r2).forEach((w, i) => approx(w, W(r1)[i]));
});

test('sin pendiente o calidad sin decidir → cola intacta', () => {
  const q = [K('good'), K('bad')];
  strictEqual(M.resolvePending(q, {}, '9', 'good').length, 2);
  const { q: q2, pend } = batteryWithPending(['good', 'bad']);
  M.resolvePending(q2, pend, '9', null);
  ok(pend['9'], 'sin calidad no se consume');
});

test('karts que ya no están en la cola se ignoran sin romper', () => {
  const { q, pend } = batteryWithPending(['good', 'bad', 'bad']);
  const sinR0 = q.filter(k => k.dorsal !== 'r0');
  const r = M.resolvePending(sinR0, pend, '9', 'good');
  ok(r.every(k => M.weight(k) >= 0 && M.weight(k) <= 1 + 1e-9));
});

test('intercambios solapados: la inferencia conserva la masa aunque un kart ya no tenga peso que restar', () => {
  for (const type of ['battery', 'columns']) {
    const sw = {}, pend = {};
    let q = [{ ...K('good', 'g'), id: 'g' }, { ...K('bad', 'b1'), id: 'b1' }, { ...K('bad', 'b2'), id: 'b2' }];
    // ola: 6 equipos intercambian antes de que ninguno tenga calidad
    for (let i = 1; i <= 6; i++) q = M.boxOnPitEvent(q, sw, { ...ev(String(i), 'in', i % 2 ? 'bad' : 'neutral'), lapIdx: 1 }, type, 2, pend);
    const before = totalW(q);
    // todos resultan haberse llevado un kart BUENO (poco probable, fuerza el recorte a cero)
    for (let i = 1; i <= 6; i++) q = M.resolvePending(q, pend, String(i), 'good');
    approx(totalW(q), before, type + ' masa');
    ok(q.every(k => M.weight(k) >= 0 && M.weight(k) <= 1 + 1e-9), type + ' pesos en [0,1]');
  }
});

// ── Mejora 4: karts comprometidos durante una ola ─────────────────────────
console.log('\n▸ Karts comprometidos\n');

test('cuenta los equipos EN BOXES cuyo intercambio ya está hecho', () => {
  const eq = [{ dorsal: '1', pit: true }, { dorsal: '2', pit: true }, { dorsal: '3', pit: false }, { dorsal: '4', pit: true }];
  strictEqual(M.committedCount(eq, { '1': true, '2': true, '3': true }), 2);
});

test('sin paradas en curso → 0', () => {
  strictEqual(M.committedCount([{ dorsal: '1', pit: false }], {}), 0);
  strictEqual(M.committedCount([], null), 0);
});

test('nextKartLine: en línea dice qué kart te toca y quién lo dejó', () => {
  const k = M.nextKartLine([{ ...K('good', '12'), name: 'EQ 12' }, K('bad', '3')]);
  strictEqual(k.quality, 'good'); strictEqual(k.dorsal, '12');
});

test('nextKartLine: cola vacía → null', () => {
  strictEqual(M.nextKartLine([]), null);
});

// ── Tablero de Box (incremento 1): boxCardVM ──────────────────────────────
console.log('\n▸ boxCardVM (tarjeta del box)\n');

test('kart conocido con entrada en eq → tarjeta con datos', () => {
  const k = { dorsal: '12', name: 'EQ 12', quality: 'good' };
  const vm = M.boxCardVM(k, { dorsal: '12', name: 'EQ 12', lastLap: 65.4 }, { myDorsal: '7' });
  strictEqual(vm.dorsal, '12'); strictEqual(vm.quality, 'good');
  strictEqual(vm.hasData, true); strictEqual(vm.isMe, false); strictEqual(vm.isUnknown, false);
  strictEqual(vm.name, 'EQ 12');
});

test('reserva desconocida (dorsal ?) → tarjeta mínima sin datos', () => {
  const vm = M.boxCardVM({ dorsal: '?', quality: 'unknown' }, null, { myDorsal: '7' });
  strictEqual(vm.dorsal, '?'); strictEqual(vm.isUnknown, true);
  strictEqual(vm.hasData, false); strictEqual(vm.name, null);
});

test('mi kart se marca (compara como texto)', () => {
  const vm = M.boxCardVM({ dorsal: 7, name: 'YO', quality: 'neutral' }, { dorsal: 7 }, { myDorsal: '7' });
  strictEqual(vm.isMe, true); strictEqual(vm.dorsal, '7');
});

test('sin entrada en eq → conocido pero sin datos enriquecidos', () => {
  const vm = M.boxCardVM({ dorsal: '9', name: 'EQ 9', quality: 'bad' }, null, { isNextOut: true });
  strictEqual(vm.hasData, false); strictEqual(vm.isUnknown, false);
  strictEqual(vm.isNextOut, true); strictEqual(vm.name, 'EQ 9');
});

// ── Tablero de Box (incremento 2): moveInQueue ────────────────────────────
console.log('\n▸ moveInQueue (corrección manual)\n');

const Q = () => [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];

test('up: intercambia con el anterior (acerca a SALE)', () => {
  const r = M.moveInQueue(Q(), 'c', 'up');
  strictEqual(r.map(k => k.id).join(''), 'acbd');
});

test('down: intercambia con el siguiente (acerca a ENTRA)', () => {
  const r = M.moveInQueue(Q(), 'b', 'down');
  strictEqual(r.map(k => k.id).join(''), 'acbd');
});

test('front: al principio (extremo SALE)', () => {
  const r = M.moveInQueue(Q(), 'd', 'front');
  strictEqual(r.map(k => k.id).join(''), 'dabc');
});

test('back: al final (extremo ENTRA)', () => {
  const r = M.moveInQueue(Q(), 'a', 'back');
  strictEqual(r.map(k => k.id).join(''), 'bcda');
});

test('up del primero → sin cambio (misma referencia)', () => {
  const q = Q();
  ok(M.moveInQueue(q, 'a', 'up') === q);
});

test('down del último → sin cambio (misma referencia)', () => {
  const q = Q();
  ok(M.moveInQueue(q, 'd', 'down') === q);
});

test('id inexistente → sin cambio (misma referencia)', () => {
  const q = Q();
  ok(M.moveInQueue(q, 'zzz', 'up') === q);
});

test('no muta el array original', () => {
  const q = Q();
  M.moveInQueue(q, 'a', 'back');
  strictEqual(q.map(k => k.id).join(''), 'abcd');
});

// ── Huecos de cobertura (TESTS-13) ─────────────────────────────────────────
console.log('\n▸ Huecos cubiertos\n');

test('isMine recorta también el dorsal que manda Apex', () => {
  ok(M.isMine({ dorsal: ' 7 ' }, '7'));
});

test('queueDrift: medio kart exacto de diferencia YA es desincronización', () => {
  strictEqual(M.queueDrift(M.makeReserve(10).concat([{ quality: 'good', w: 0.5 }]), 10).drift, true);
});

test('resolvePending: un desconocido pesa 0,4 frente a uno que coincide con el ritmo', () => {
  // El rival se llevó uno de {A desconocido, B bueno} (0,5 a cada uno). Su ritmo
  // dice "bueno" → lo más probable es que se llevara B.
  const q = [{ id: 'A', quality: 'unknown', w: 0.5 }, { id: 'B', quality: 'good', w: 0.5 }];
  const r = M.resolvePending(q, { '9': { cut: { A: 0.5, B: 0.5 } } }, '9', 'good');
  ok(Math.abs(M.weight(r[0]) - 0.7143) < 1e-3, 'A ' + M.weight(r[0]));
  ok(Math.abs(M.weight(r[1]) - 0.2857) < 1e-3, 'B ' + M.weight(r[1]));
});

// ── Filas del box en columnas por peso acumulado ───────────────────────────
console.log('\n▸ Filas del box (columnas)\n');

const rowIds = (rows) => rows.map(r => r.map(k => k.dorsal).join('')).join('|');

test('rowsByWeight: reserva 4 en 2 columnas → 2 filas de 2', () => {
  const q = ['a', 'b', 'c', 'd'].map(d => ({ id: d, dorsal: d }));
  strictEqual(rowIds(M.rowsByWeight(q, 2)), 'ab|cd');
});

test('rowsByWeight: los karts "a medias" no abren filas nuevas (caso real 2×2, 8 entradas)', () => {
  let q = M.makeReserve(4).map((k, i) => ({ ...k, dorsal: 'R' + i }));
  const sw = {};
  'ABCDEFGH'.split('').forEach(d => {
    q = M.boxOnPitEvent(q, sw, { dorsal: d, kind: 'in', quality: 'good' }, 'columns', 2);
    strictEqual(M.rowsByWeight(q, 2).length, 2, 'tras ' + d + ': ' + q.length + ' tarjetas');
  });
});

test('rowsByWeight: la fila 1 es exactamente la zona accesible', () => {
  const q = [{ id: 'a', dorsal: 'a', w: 0.5 }, { id: 'b', dorsal: 'b', w: 0.5 },
    { id: 'c', dorsal: 'c' }, { id: 'd', dorsal: 'd' }, { id: 'e', dorsal: 'e' }];
  const rows = M.rowsByWeight(q, 2);
  strictEqual(rowIds(rows), 'abc|de');
  strictEqual(rows[0].map(k => k.id).join(''), M.accessibleZone(q, 'columns', 2).map(z => z.k.id).join(''));
});

test('rowsByWeight: un kart que cruza el límite va a la fila donde empieza', () => {
  const q = [{ id: 'a', dorsal: 'a', w: 0.5 }, { id: 'b', dorsal: 'b' }, { id: 'c', dorsal: 'c' }, { id: 'd', dorsal: 'd', w: 0.5 }];
  // a 0–0,5 · b 0,5–1,5 · c 1,5–2,5 (empieza en fila 1) · d 2,5–3
  strictEqual(rowIds(M.rowsByWeight(q, 2)), 'abc|d');
});

// ── Tarjeta: equipo, piloto, VR del stint y emoji ─────────────────────────
console.log('\n▸ tarjeta del box: equipo/piloto/VR/emoji\n');

test('boxOnPitEvent guarda equipo, piloto y VR del stint que deja el kart', () => {
  const q = M.boxOnPitEvent(M.makeReserve(2), {}, { dorsal: '12', kind: 'in', quality: 'good', name: 'ANA', team: 'RAYO', pilot: 'ANA', stintBest: 66.321 }, 'line', 1);
  const k = q[q.length - 1];
  strictEqual(k.team, 'RAYO'); strictEqual(k.pilot, 'ANA'); strictEqual(k.stintBest, 66.321);
});

test('boxCardVM: piloto y VR salen del stint guardado, no del kart en vivo', () => {
  const vm = M.boxCardVM({ dorsal: '12', quality: 'good', name: 'ANA', team: 'RAYO', pilot: 'ANA', stintBest: 66.3 },
    { dorsal: '12', name: 'LUIS', teamName: 'RAYO', driver: 'LUIS', lastLap: 70 }, {});
  strictEqual(vm.team, 'RAYO'); strictEqual(vm.pilot, 'ANA'); strictEqual(vm.stintBest, 66.3);
});

test('boxCardVM: sin piloto de Apex no repite el equipo como piloto', () => {
  const vm = M.boxCardVM({ dorsal: '5', quality: 'bad', name: 'EQ 5', pilot: 'EQ 5' }, { dorsal: '5', teamName: 'EQ 5' }, {});
  strictEqual(vm.team, 'EQ 5'); strictEqual(vm.pilot, null); strictEqual(vm.stintBest, null);
});

test('boxCardVM: reserva sin info no tiene equipo, piloto ni VR', () => {
  const vm = M.boxCardVM({ dorsal: '?', quality: 'unknown' }, null, {});
  strictEqual(vm.team, null); strictEqual(vm.pilot, null); strictEqual(vm.stintBest, null);
});

test('qualityEmoji: 🚀 🚗 🐢 🎲 (y 🎲 para lo desconocido)', () => {
  strictEqual(M.qualityEmoji('good'), '🚀'); strictEqual(M.qualityEmoji('neutral'), '🚗');
  strictEqual(M.qualityEmoji('bad'), '🐢'); strictEqual(M.qualityEmoji('unknown'), '🎲');
  strictEqual(M.qualityEmoji(undefined), '🎲');
});

test('stintBest: mínima limpia, sin vueltas de box ni cortes imposibles', () => {
  strictEqual(M.stintBest([67.2, 66.9, 190, 66.4, 31.0, 67.0]), 66.4);
  strictEqual(M.stintBest([]), null); strictEqual(M.stintBest(null), null);
  strictEqual(M.stintBest([200, 250]), null);
});

test('boxLayout: línea = una columna, batería = una fila, columnas = rejilla de N', () => {
  const q = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, quality: 'good', w: 1 }));
  const ln = M.boxLayout(q, 'line', 2);
  strictEqual(ln.kind, 'column'); strictEqual(ln.rows.length, 5); strictEqual(ln.rows[0].length, 1);
  const bt = M.boxLayout(q, 'battery', 2);
  strictEqual(bt.kind, 'row'); strictEqual(bt.rows.length, 1); strictEqual(bt.rows[0].length, 5);
  const cl = M.boxLayout(q, 'columns', 2);
  strictEqual(cl.kind, 'grid'); strictEqual(cl.cols, 2);
  strictEqual(cl.rows.map(r => r.map(x => x.k.id).join('')).join('|'), 'ab|cd|e');
  strictEqual(cl.rows.flat().map(x => x.i).join(','), '0,1,2,3,4');
});

// ── Box como rejilla fija de sitios ───────────────────────────────────────
console.log('\n▸ rejilla fija del box (grid*)\n');
const sumW = (B) => M.gridPresence(B).reduce((a, k) => a + k.w, 0);
const pit = (B, d, q, extra) => M.gridOnPitEvent(B, {}, Object.assign({ dorsal: d, kind: 'out', quality: q || 'good' }, extra || {}), {});
const dorsalAt = (B, c, d) => { const v = M.slotVM(B, c, d); return v.sure ? String(v.sure.dorsal) : null; };

test('gridDims: línea 1×N, batería N×1, columnas reparte N entre C', () => {
  strictEqual(M.gridDims('line', 4, 2).join(','), '4');
  strictEqual(M.gridDims('battery', 3, 2).join(','), '1,1,1');
  strictEqual(M.gridDims('columns', 4, 2).join(','), '2,2');
  strictEqual(M.gridDims('columns', 5, 2).join(','), '3,2');
});

test('el box SIEMPRE pesa los karts configurados, pare quien pare (2×2, 10 paradas)', () => {
  let B = M.gridCreate('columns', 4, 2);
  for (let i = 0; i < 10; i++) B = pit(B, 10 + i, i % 2 ? 'bad' : 'good');
  strictEqual(B.slots.length, 2); strictEqual(B.slots[0].length, 2); strictEqual(B.slots[1].length, 2);
  ok(Math.abs(sumW(B) - 4) < 1e-6, 'pesa ' + sumW(B));
  for (const col of B.slots) for (const slot of col) ok(Math.abs(slot.reduce((a, [, p]) => a + p, 0) - 1) < 1e-9);
});

test('línea: intercambio determinista, el que entra va al final y avanza la fila', () => {
  let B = M.gridCreate('line', 3, 2);
  B = pit(B, 7); B = pit(B, 8);
  strictEqual(dorsalAt(B, 0, 0), '?'); strictEqual(dorsalAt(B, 0, 1), '7'); strictEqual(dorsalAt(B, 0, 2), '8');
  strictEqual(B.log[0].pending, false);
});

test('columnas: sorteo CONCRETO, avanza la columna sorteada y el kart va a su final', () => {
  let B = M.gridCreate('columns', 4, 2, [{ id: 'a', quality: 'good', dorsal: 1 }, { id: 'b', quality: 'bad', dorsal: 2 },
    { id: 'c', quality: 'neutral', dorsal: 3 }, { id: 'd', quality: 'neutral', dorsal: 4 }]);
  // fila 1 = 1 | 2, fila 2 = 3 | 4 ; r=0.7 → columna 1
  B = pit(B, 9, 'good', { r: 0.7 });
  strictEqual(dorsalAt(B, 0, 0), '1'); strictEqual(dorsalAt(B, 0, 1), '3');
  strictEqual(dorsalAt(B, 1, 0), '4'); strictEqual(dorsalAt(B, 1, 1), '9');
  // todos los sitios son seguros: una tarjeta por sitio
  for (const [c, d] of [[0, 0], [0, 1], [1, 0], [1, 1]]) ok(M.slotVM(B, c, d).sure);
});

test('sorteo sin r fijado: siempre un kart seguro por sitio y N karts', () => {
  let B = M.gridCreate('columns', 6, 3);
  for (let i = 0; i < 25; i++) B = pit(B, 100 + i, 'good');
  for (let c = 0; c < 3; c++) for (let d = 0; d < 2; d++) ok(M.slotVM(B, c, d).sure, `sitio ${c},${d}`);
  ok(Math.abs(sumW(B) - 6) < 1e-6);
});

test('gridAccess: misma métrica que accessProb (línea = primero, columnas = fila 1)', () => {
  let B = M.gridCreate('line', 2, 2);
  B = pit(B, 1, 'good'); B = pit(B, 2, 'bad');
  strictEqual(M.gridAccess(B).prob, 100);
  let C2 = M.gridCreate('columns', 2, 2);
  C2 = M.gridCreate('columns', 2, 2, [{ id: 'g', quality: 'good', dorsal: 1 }, { id: 'b', quality: 'bad', dorsal: 2 }]);
  strictEqual(M.gridAccess(C2).prob, 50); strictEqual(M.gridAccess(C2).zoneTotal, 2);
  strictEqual(M.gridAccess(M.gridCreate('battery', 3)).prob, null);
});

test('gridResolve: si el ritmo dice otra columna, el sorteo se corrige a la compatible', () => {
  let B = M.gridCreate('columns', 2, 2, [{ id: 'g', quality: 'good', dorsal: 1 }, { id: 'b', quality: 'bad', dorsal: 2 }]);
  const pend = {};
  // r=0.9 → sorteo en la columna 1 (la del malo)
  B = M.gridOnPitEvent(B, {}, { dorsal: 30, kind: 'in', quality: 'neutral', lapIdx: 5, r: 0.9 }, pend);
  strictEqual(dorsalAt(B, 1, 0), '30'); strictEqual(dorsalAt(B, 0, 0), '1');
  ok(pend['30'] && pend['30'].lapIdx === 5);
  B = M.gridResolve(B, pend, 30, 'good');      // se llevó un bueno → era la columna 0
  strictEqual(pend['30'], undefined);
  strictEqual(dorsalAt(B, 0, 0), '30'); strictEqual(dorsalAt(B, 1, 0), '2');
  ok(Math.abs(sumW(B) - 2) < 1e-6);
});

test('gridResolve: si la columna sorteada ya cuadra, no cambia', () => {
  let B = M.gridCreate('columns', 2, 2, [{ id: 'g', quality: 'good', dorsal: 1 }, { id: 'b', quality: 'bad', dorsal: 2 }]);
  B = M.gridOnPitEvent(B, {}, { dorsal: 30, kind: 'in', quality: 'neutral', r: 0.9 }, {});
  B = M.gridResolve(B, {}, 30, 'bad');
  strictEqual(dorsalAt(B, 1, 0), '30'); strictEqual(dorsalAt(B, 0, 0), '1');
});

test('gridRetopo: cambiar 2 columnas → línea rehace el box con las mismas paradas', () => {
  let B = M.gridCreate('columns', 4, 2);
  B = pit(B, 1); B = pit(B, 2);
  const L = M.gridRetopo(B, 'line', 4, 2);
  strictEqual(L.lens.join(','), '4');
  strictEqual(dorsalAt(L, 0, 2), '1'); strictEqual(dorsalAt(L, 0, 3), '2');
  const L5 = M.gridRetopo(B, 'line', 5, 2);
  ok(Math.abs(sumW(L5) - 5) < 1e-6);
});

test('flechas: ▲▼ dentro de la columna y ◀▶ entre columnas', () => {
  let L = M.gridCreate('line', 3, 2); L = pit(L, 7);
  L = M.gridEvent(L, { t: 'move', c: 0, d: 2, dir: 'up' });
  strictEqual(dorsalAt(L, 0, 1), '7');
  let B = M.gridCreate('columns', 4, 2, [{ id: 'a', dorsal: 1 }, { id: 'b', dorsal: 2 }, { id: 'c', dorsal: 3 }, { id: 'd', dorsal: 4 }]);
  B = M.gridEvent(B, { t: 'move', c: 0, d: 1, dir: 'right' });
  strictEqual(dorsalAt(B, 0, 1), '4'); strictEqual(dorsalAt(B, 1, 1), '3');
  const same = M.gridEvent(B, { t: 'move', c: 1, d: 0, dir: 'right' }); // fuera de la rejilla
  strictEqual(dorsalAt(same, 1, 0), '2');
  let T = M.gridCreate('battery', 3, 2, [{ id: 'x', dorsal: 5 }, { id: 'y', dorsal: 6 }, { id: 'z', dorsal: 7 }]);
  T = M.gridEvent(T, { t: 'move', c: 2, d: 0, dir: 'left' });
  strictEqual(dorsalAt(T, 1, 0), '7');
});

test('gridReset keepLast: los últimos N que entraron, el más antiguo delante', () => {
  let B = M.gridCreate('line', 3, 2);
  for (const d of [1, 2, 3, 4]) B = pit(B, d);
  const R = M.gridReset(B, 3, 'keepLast');
  strictEqual([0, 1, 2].map(d => dorsalAt(R, 0, d)).join(','), '2,3,4');
  strictEqual(M.gridReset(B, 3, 'unknown').log.length, 0);
});

test('gridForecast: cada parada prevista es un intercambio sobre la rejilla', () => {
  const B = M.gridCreate('line', 1, 2, [{ id: 'b', quality: 'bad', dorsal: 1 }]);
  const f = M.gridForecast(B, [{ dorsal: 5, quality: 'good', minLeft: 2 }]);
  strictEqual(f.now, 0); strictEqual(f.steps[0].prob, 100);
});

console.log(`\n${passed} pasan, ${failed} fallan\n`);
process.exit(failed ? 1 : 0);
