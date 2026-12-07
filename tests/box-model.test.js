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

// ── Reserva del box ───────────────────────────────────────────────────────
console.log('\n▸ Reserva del box\n');

test('makeReserve crea N desconocidos con id único', () => {
  const r = M.makeReserve(4);
  strictEqual(r.length, 4);
  ok(r.every(k => k.quality === 'unknown' && k.dorsal === '?'));
  strictEqual(new Set(r.map(k => k.id)).size, 4);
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

// ── Huecos de cobertura (TESTS-13) ─────────────────────────────────────────
console.log('\n▸ Huecos cubiertos\n');

test('isMine recorta también el dorsal que manda Apex', () => {
  ok(M.isMine({ dorsal: ' 7 ' }, '7'));
});

// ── Tarjeta: equipo, piloto, VR del stint y emoji ─────────────────────────
console.log('\n▸ tarjeta del box: equipo/piloto/VR/emoji\n');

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

test('gridAccess: zona accesible (línea = primero, columnas = fila 1)', () => {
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

console.log(`\n${passed} pasan, ${failed} fallan\n`);
process.exit(failed ? 1 : 0);
