// Calidad de kart en el logger (quality-monitor.js): misma regla que el panel,
// calculada con cada estado del parser; cada stint cerrado se entrega para la BD.
'use strict';
const os = require('os');
const path = require('path');
const fs = require('fs');
const { createQualityMonitor } = require('../quality-monitor');
const KQ = require('../kart-quality');

// Carrera mínima: 6 karts rodando a ritmos fijos; el #1 hace stints a mano.
function makeRace() {
  let t = 1_800_000_000_000;
  const eq = {};
  const E = (d) => eq[d] || (eq[d] = { dorsal: d, name: `PILOTO ${d}`, lapHistory: [], pitState: null, pit: false });
  const lap = (d, s, name) => { const e = E(d); if (name) e.name = name; e.lapHistory.push(s); e.lastLap = s; e.lastLapAt = (t += 9000); e.pitState = null; e.pit = false; };
  const pit = (d, st) => { const e = E(d); e.pitState = st; e.pit = st === 'in'; t += 1000; };
  const list = () => Object.values(eq).map((e) => ({ ...e, lapHistory: [...e.lapHistory] }));
  return { lap, pit, list, now: () => t };
}

// Un stint del #1 con `n` vueltas a 65 + d (con calentamiento) y vueltas de relleno de los demás
function stint(R, M, n, d, name, after = true) {
  for (let i = 0; i < n; i++) {
    R.lap('1', +(65 + d + (KQ.WARMUP[i] || 0)).toFixed(3), name);
    for (const o of ['2', '3', '4', '5', '6']) R.lap(o, 65 + Number(o) * 0.01);
    M.update(R.list(), R.now());
  }
  if (after) { R.pit('1', 'in'); M.update(R.list(), R.now()); R.pit('1', 'out'); M.update(R.list(), R.now()); }
}

describe('QualityMonitor', () => {
  test('sin norma: no opina antes de 5 vueltas y no marca bueno', () => {
    const R = makeRace(), M = createQualityMonitor({ traffic: false });
    stint(R, M, 4, -1.0, 'ANA', false);
    expect(M.of('1')).toBeNull();
    stint(R, M, 3, -1.0, 'ANA', false);
    expect(M.of('1')).toMatchObject({ q: 'neutral', mode: 'track' });
  });

  test('con dos stints de norma: kart 0,3 s más rápido → bueno; cada stint cerrado se entrega', () => {
    const R = makeRace(), stints = [];
    const M = createQualityMonitor({ traffic: false, onStintEnd: (r) => stints.push(r) });
    stint(R, M, 12, 0.3, 'ANA'); stint(R, M, 12, 0.3, 'ANA');
    stint(R, M, 10, 0.0, 'ANA', false);
    expect(M.of('1')).toMatchObject({ q: 'good', mode: 'norm', drv: 'ANA' });
    expect(M.of('1').own).toBeCloseTo(-0.3, 1);   // el propio kart entra en la media de pista
    expect(stints).toHaveLength(2);
    expect(stints[0]).toMatchObject({ dorsal: '1', driver: 'ANA', firstQ: 'neutral', finalQ: 'neutral', mode: 'track', nClean: 12 });
    R.pit('1', 'in'); M.update(R.list(), R.now());
    expect(stints).toHaveLength(3);
    expect(stints[2]).toMatchObject({ firstQ: 'good', finalQ: 'good', mode: 'norm' });
    // En boxes muestra la calidad del kart que deja
    expect(M.of('1').q).toBe('good');
  });

  test('una entrada que dura varios estados se apunta una sola vez', () => {
    const R = makeRace(), stints = [];
    const M = createQualityMonitor({ traffic: false, onStintEnd: (r) => stints.push(r) });
    stint(R, M, 8, 0, 'ANA', false);
    R.pit('1', 'in');
    for (let i = 0; i < 5; i++) { R.lap('2', 65.02); M.update(R.list(), R.now()); }
    expect(stints).toHaveLength(1);
  });

  test('sin cambios no recalcula', () => {
    const R = makeRace(), M = createQualityMonitor({ traffic: false });
    stint(R, M, 6, 0, 'ANA', false);
    expect(M.update(R.list(), R.now())).toBe(false);
  });

  test('reinicio a mitad de carrera: las normas salen de lo grabado', () => {
    const laps = [], pits = [];
    let t = 1_000_000;
    for (let s = 0; s < 2; s++) {
      for (let i = 0; i < 12; i++) laps.push({ dorsal: '1', name: 'ANA', lap_time_ms: Math.round((65.3 + (KQ.WARMUP[i] || 0)) * 1000), timestamp: (t += 65000) });
      pits.push({ dorsal: '1', event_type: 'in', timestamp: (t += 1000) }, { dorsal: '1', event_type: 'out', timestamp: (t += 60000) });
    }
    // Media de pista de esos momentos: otros karts a 65,0
    for (let k = 0; k < 40; k++) for (const o of ['2', '3', '4']) laps.push({ dorsal: o, name: 'X' + o, lap_time_ms: 65000, timestamp: 1_000_000 + k * 65000 + Number(o) });
    const M = createQualityMonitor({ traffic: false });
    expect(M.seed(laps, pits, t + 1)).toBe(2);
    expect(M._states()['1'].stintNorms).toHaveLength(2);
    expect(M._states()['1'].stintNorms[0]).toBeCloseTo(0.3, 1);
  });

  test('reset borra todo (sesión nueva)', () => {
    const R = makeRace(), M = createQualityMonitor({ traffic: false });
    stint(R, M, 6, 0, 'ANA', false);
    M.reset();
    expect(M.of('1')).toBeNull();
    expect(M._states()).toEqual({});
  });
});

describe('BD: calidad por stint', () => {
  test('guarda y devuelve los stints; se borran con la sesión', async () => {
    const f = path.join(os.tmpdir(), `stintpro-kq-${process.pid}.db`);
    for (const ext of ['', '-wal', '-shm']) fs.rmSync(f + ext, { force: true });
    let db;
    const prev = process.env.STINTPRO_DB_PATH;
    process.env.STINTPRO_DB_PATH = f;
    jest.isolateModules(() => { db = require('../db'); });
    process.env.STINTPRO_DB_PATH = prev;
    await db.init();
    const id = db.createSession('kq-test', 'Test');
    db.insertQualityStint(id, { dorsal: '7', driver: 'ANA', startedAt: 1, endedAt: 2, firstQ: 'bad', firstOwn: 0.31,
      firstMode: 'norm', finalQ: 'neutral', finalOwn: 0.12, mode: 'norm', nClean: 14, dNorm: 0.4, trackAvg: 65.2 });
    expect(db.getQualityStintsBySession(id)).toEqual([{ dorsal: '7', driver: 'ANA', started_at: 1, ended_at: 2,
      first_q: 'bad', first_own: 0.31, first_mode: 'norm', final_q: 'neutral', final_own: 0.12, mode: 'norm',
      n_clean: 14, d_norm: 0.4, track_avg: 65.2 }]);
    db.deleteSession(id);
    expect(db.getQualityStintsBySession(id)).toEqual([]);
  });
});
