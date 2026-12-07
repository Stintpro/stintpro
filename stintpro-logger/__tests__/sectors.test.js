// Sectores S1-S3 por vuelta (2026-12-07): el parser los pasa con cada vuelta,
// la BD los guarda en laps.s1_ms/s2_ms/s3_ms y el relleno de huecos los lee de
// request.php. Solo se aceptan si los tres suman el tiempo de vuelta (±50 ms).
'use strict';

const os = require('os');
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const { createParser } = require('../apex-protocol');
const G = require('../gap-fill');

// Columnas como en Karting Sevilla (grabación real HEAT 3A SENIOR): s1/s2/s3
// en c11-c13 y la vuelta en c14 (llp).
function makeParser(onLap) {
  const p = createParser({ onLap });
  p.setGrid({
    colMap:   { no: 'c6', dr: 'c8', s1: 'c11', s2: 'c12', s3: 'c13', llp: 'c14', blp: 'c17' },
    colByNum: { c6: 'no', c8: 'dr', c11: 's1', c12: 's2', c13: 's3', c14: 'llp', c17: 'blp' },
    karts: [{ rowId: 'r106', dorsal: '106', name: 'PILOTO' }],
  });
  p.parse('grid|');
  return p;
}

describe('parser: sectores con cada vuelta', () => {
  test('secuencia real de Sevilla: cada vuelta trae SUS tres sectores', () => {
    const laps = [];
    const p = makeParser((...a) => laps.push({ ms: a[3], sectors: a[8] }));
    // Vuelta 1 (mensajes tal cual los manda Apex, en el mismo orden)
    p.parse('r106c11|ti|28.801\nr106|*i1|');
    p.parse('r106c12|tb|22.484\nr106|*i2|');
    p.parse('r106c13|tb|29.463\nr106c14|tb|1:20.748\nr106c17|tb|1:20.748\nr106|*|80748|28801');
    p.parse('r106c13|ti|29.463');                       // reenvío del S3 tras cerrar la vuelta
    // Vuelta 2: al pasar por S1 Apex vacía S2 y S3
    p.parse('r106c11|tn|29.931\nr106c12||\nr106c13||\nr106|*i1|22484');
    p.parse('r106c12|tn|22.512\nr106|*i2|29463');
    p.parse('r106c13|tn|29.512\nr106c14|tn|1:21.955\nr106|*|80998|29051');
    expect(laps[0]).toEqual({ ms: 80748, sectors: { s1: 28801, s2: 22484, s3: 29463 } });
    expect(laps[1]).toEqual({ ms: 81955, sectors: { s1: 29931, s2: 22512, s3: 29512 } });
  });

  test('si falta un sector de la vuelta no se cuelga el de la anterior: null', () => {
    const laps = [];
    const p = makeParser((...a) => laps.push(a[8]));
    p.parse('r106c11|ti|28.801\nr106c12|tb|22.484\nr106c13|tb|29.463\nr106c14|tb|1:20.748');
    // Vuelta 2 sin S3 (no llegó): S2 y S3 vaciados al empezar
    p.parse('r106c11|tn|29.931\nr106c12||\nr106c13||');
    p.parse('r106c12|tn|22.512\nr106c14|tn|1:21.955');
    expect(laps[0]).toEqual({ s1: 28801, s2: 22484, s3: 29463 });
    expect(laps[1]).toBeNull();
  });

  test('sectores que no suman la vuelta → null', () => {
    const laps = [];
    const p = makeParser((...a) => laps.push(a[8]));
    p.parse('r106c11|ti|28.801\nr106c12|tb|22.484\nr106c13|tb|29.463\nr106c14|tb|1:21.748');
    expect(laps[0]).toBeNull();
  });

  test('circuito sin columnas de sector → null', () => {
    const laps = [];
    const p = createParser({ onLap: (...a) => laps.push(a[8]) });
    p.setGrid({ colMap: { no: 'c1', llp: 'c3' }, colByNum: { c1: 'no', c3: 'llp' },
      karts: [{ rowId: 'r1', dorsal: '7', name: 'X' }] });
    p.parse('grid|');
    p.parse('r1c3|tn|1:05.123');
    expect(laps).toHaveLength(1);
    expect(laps[0]).toBeNull();
  });
});

describe('request.php: sectores de cada vuelta', () => {
  test('lee s1|s2|s3|vuelta, con o sin marcas de mejor tiempo', () => {
    const text = ['D9.L3#g25972|22616|25465|74053', 'D9.L2#g31487|g22583|g25064|g79134',
      'D9.L4#|||75000', 'D9.L5#25000|22000|25000|80000'].join('\n');
    const laps = G.parseLaps(text, 9);
    expect(laps.get(3)).toEqual({ ms: 74053, sectors: { s1: 25972, s2: 22616, s3: 25465 } });
    expect(laps.get(2).sectors).toEqual({ s1: 31487, s2: 22583, s3: 25064 });
    expect(laps.get(4)).toEqual({ ms: 75000, sectors: null });     // circuito sin sectores
    expect(laps.get(5).sectors).toBeNull();                        // no suman la vuelta
  });

  test('el plan de relleno lleva los sectores de cada vuelta', () => {
    const apexLaps = new Map([[1, { ms: 61000, sectors: null }],
      [2, { ms: 60000, sectors: { s1: 20000, s2: 20000, s3: 20000 } }],
      [3, { ms: 62000, sectors: null }]]);
    // Grabadas la 1 y la 3; falta la 2, que cae justo entre las dos
    const dbLaps = [{ lap_time_ms: 61000, timestamp: 1000000 }, { lap_time_ms: 62000, timestamp: 1122000 }];
    const plan = G.planLaps({ apexLaps, dbLaps, window: { from: 0, to: 2e6 } });
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ lapNumber: 2, ms: 60000, sectors: { s1: 20000, s2: 20000, s3: 20000 } });
  });
});

describe('BD: columnas de sectores', () => {
  function freshDb(file) {
    let mod;
    const prev = process.env.STINTPRO_DB_PATH;
    process.env.STINTPRO_DB_PATH = file;
    jest.isolateModules(() => { mod = require('../db'); });
    process.env.STINTPRO_DB_PATH = prev;
    return mod;
  }
  const tmp = (n) => {
    const f = path.join(os.tmpdir(), `stintpro-sectors-${process.pid}-${n}.db`);
    for (const ext of ['', '-wal', '-shm']) fs.rmSync(f + ext, { force: true });
    return f;
  };

  test('guarda y devuelve los sectores; null si no hay', async () => {
    const db = freshDb(tmp('nueva'));
    await db.init();
    const id = db.createSession('sec-test', 'Test');
    db.insertLap(id, '7', 'PEPE', null, 74053, 1, 1000, null, false, { s1: 25972, s2: 22616, s3: 25465 });
    db.insertLap(id, '7', 'PEPE', null, 75000, 2, 2000, null, false);
    const laps = db.getLapsBySession(id);
    expect(laps[0]).toMatchObject({ s1_ms: 25972, s2_ms: 22616, s3_ms: 25465 });
    expect(laps[1]).toMatchObject({ s1_ms: null, s2_ms: null, s3_ms: null });
  });

  test('una BD antigua sin columnas de sector se migra sin perder vueltas', async () => {
    const file = tmp('antigua');
    const old = new Database(file);
    old.exec(`CREATE TABLE sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL,
        circuit_name TEXT, title TEXT, started_at INTEGER, ended_at INTEGER, is_active INTEGER DEFAULT 1);
      CREATE TABLE laps (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id INTEGER NOT NULL, dorsal TEXT,
        name TEXT, team_name TEXT, category TEXT, lap_time_ms INTEGER, lap_number INTEGER,
        timestamp INTEGER, is_pit_lap INTEGER DEFAULT 0);
      INSERT INTO sessions (slug, circuit_name) VALUES ('viejo', 'Viejo');
      INSERT INTO laps (session_id, dorsal, name, lap_time_ms, lap_number, timestamp) VALUES (1, '7', 'PEPE', 65000, 1, 1000);`);
    old.close();
    const db = freshDb(file);
    await db.init();
    const laps = db.getLapsBySession(1);
    expect(laps).toHaveLength(1);
    expect(laps[0]).toMatchObject({ lap_time_ms: 65000, s1_ms: null });
    db.insertLap(1, '7', 'PEPE', null, 60000, 2, 2000, null, false, { s1: 20000, s2: 20000, s3: 20000 });
    expect(db.getLapsBySession(1)[1]).toMatchObject({ s1_ms: 20000, s2_ms: 20000, s3_ms: 20000 });
  });
});
