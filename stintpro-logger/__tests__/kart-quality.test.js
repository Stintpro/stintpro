// Regla de calidad de kart compartida con la app (copia de src/kart-quality.js;
// tests/kart-quality-shared.test.js de la app comprueba que son idénticas).
// Aquí solo que carga en el entorno del logger y decide como se espera.
'use strict';
const KQ = require('../kart-quality');

function stint(st, e, n, d, drv) {
  const out = [];
  for (let i = 0; i < n; i++) {
    e.lapHistory.push(65 + d + (KQ.WARMUP[i] || 0)); e.lastLapAt = e.lapHistory.length; e.pitState = null;
    KQ.trackStint(st, e, 1500);
    const from = Math.min(st.stintStartIdx, e.lapHistory.length);
    out.push(KQ.decide(st, e.lapHistory.slice(from), 65, drv, `${from}:${e.lapHistory.length}`));
  }
  e.pitState = 'in'; KQ.trackStint(st, e, 1500);
  e.pitState = 'out'; KQ.trackStint(st, e, 1500);
  return out;
}

describe('kart-quality en el logger', () => {
  test('sin norma no opina antes de 5 vueltas y no marca bueno', () => {
    const st = KQ.newState(), e = { lapHistory: [], pitState: null };
    const out = stint(st, e, 10, -1.5, 'ANA');
    expect(out.slice(0, 4)).toEqual([null, null, null, null]);
    expect(out[9]).toBe('neutral');
  });

  test('con dos stints de norma, 0,3 s más rápido es bueno y 0,3 s más lento es malo', () => {
    const st = KQ.newState(), e = { lapHistory: [], pitState: null };
    stint(st, e, 12, 0.3, 'ANA'); stint(st, e, 12, 0.3, 'ANA');
    expect(stint(st, e, 10, 0.0, 'ANA')[9]).toBe('good');
    expect(st.stintNorms).toHaveLength(3);
    expect(stint(st, e, 10, 0.6, 'ANA')[9]).toBe('bad');
  });
});
