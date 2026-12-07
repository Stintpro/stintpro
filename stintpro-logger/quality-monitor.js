// ── QualityMonitor — calidad de kart calculada en el logger ──
// Fase 2 de llevar la calidad al VPS (2026-12-07). Hace lo mismo que el panel
// (_enAutoKartQuality + _enTrackAvgLive de src/en-state.js) con la MISMA regla
// (kart-quality.js, copia idéntica de la app) y el mismo filtro de tráfico
// (en-traffic.js), pero viendo todas las vueltas desde la salida y para todos
// los que se conecten. Diferencias con el panel, a propósito:
//   · el piloto del stint es siempre el nombre de Apex (el panel, para MI
//     equipo, usa el piloto elegido a mano);
//   · no hay exclusiones manuales de la media de pista ni overrides de color.
// Cada stint que acaba (pit in) se entrega a onStintEnd para guardarlo en la BD.
'use strict';

const KQ = require('./kart-quality');
const { createTraffic } = require('./en-traffic');
const QH = require('./en-quality-history');

const LAP_CAP = 1500;   // tope de lapHistory del parser (igual que _EN_LAP_CAP)

function round3(x) { return Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null; }

function createQualityMonitor(opts = {}) {
  const onStintEnd = opts.onStintEnd || (() => {});
  const useTraffic = opts.traffic !== false;
  let traffic, states, meta, lastKey, out, trackAvg, m5Cache;

  function reset() {
    traffic = useTraffic ? createTraffic() : null;
    states = {};      // dorsal → estado de kart-quality.js
    meta = {};        // dorsal → {startedAt, firstQ, firstOwn, firstMode, prevPit}
    lastKey = '';
    out = {};         // dorsal → {q, lean, mode, own, norm, nNorm, n, drv}
    trackAvg = null;
    m5Cache = {};     // dorsal → {k, v}: M5v sin tráfico de cada kart
  }
  reset();

  function metaOf(d, now) { return meta[d] || (meta[d] = { startedAt: now, firstQ: null, prevPit: null }); }

  // Una pasada como un render del panel: todos los karts con la misma media de pista.
  // M5v sin tráfico de un kart. Solo cambia cuando ESE kart cruza meta (sus
  // vueltas y sus etiquetas de tráfico son suyas), así que se guarda: en una
  // 25H recalcularla para todos en cada vuelta costaba ~140 ms por evento.
  function m5Of(e) {
    const d = String(e.dorsal), k = `${e.lastLapAt || 0}:${e.lapHistory.length}:${e.lapHistory[e.lapHistory.length - 1]}`;
    const c = m5Cache[d];
    if (c && c.k === k) return c.v;
    const v = KQ.avg5(KQ.trafficFilter(traffic, e.dorsal, e.lapHistory));
    m5Cache[d] = { k, v };
    return v;
  }

  function evaluate(equipos, now) {
    trackAvg = KQ.trackAvg(equipos, { avg5Of: m5Of });
    for (const e of equipos) {
      if (!e || e.dorsal == null || !e.lapHistory) continue;
      const d = String(e.dorsal);
      const m = metaOf(d, now);
      const enteringPit = e.pitState === 'in' && m.prevPit !== 'in';
      const leavingPit = e.pitState === 'out' && m.prevPit !== 'out';
      m.prevPit = e.pitState || null;

      // Igual que el panel: sin media de pista o con menos de 3 vueltas no se
      // sigue ni se decide nada.
      if (!trackAvg || e.lapHistory.length < 3) { out[d] = null; continue; }
      const st = states[d] || (states[d] = KQ.newState());
      KQ.trackStint(st, e, LAP_CAP);

      if (enteringPit) {
        if (m.firstQ != null || st.lastCalc) {
          onStintEnd({ dorsal: d, driver: st.curDrv || null, startedAt: m.startedAt, endedAt: now,
            firstQ: m.firstQ, firstOwn: round3(m.firstOwn), firstMode: m.firstMode || null,
            finalQ: st.quality || null, finalOwn: round3(st.lastCalc?.own), mode: st.lastCalc?.mode || null,
            nClean: st.curN || 0, dNorm: round3(st.curD), trackAvg: round3(trackAvg) });
        }
        meta[d] = { startedAt: now, firstQ: null, prevPit: 'in' };
      } else if (leavingPit) {
        meta[d] = { startedAt: now, firstQ: null, prevPit: 'out' };
      }

      let q;
      if (e.pitState === 'in') q = st.prePitQuality || st.quality || null;
      else {
        const len = e.lapHistory.length, from = Math.min(st.stintStartIdx || 0, len);
        const laps = KQ.trafficFilter(traffic, d, e.lapHistory.slice(from));
        const n = e.driver || e.name;
        q = KQ.decide(st, laps, trackAvg, n ? KQ.canonName(n) : null, from + ':' + len);
        const mm = meta[d];
        if (q && mm.firstQ == null) { mm.firstQ = q; mm.firstOwn = st.lastCalc?.own ?? st.lastCalc?.delta; mm.firstMode = st.lastCalc?.mode; }
      }
      const c = st.lastCalc;
      out[d] = q == null ? null : {
        q, lean: q === 'neutral' && e.pitState !== 'in' && KQ.isLean(c),
        mode: c?.mode || null, own: round3(c?.own ?? c?.delta), norm: round3(c?.norm),
        nNorm: c?.nNorm ?? 0, n: c?.n ?? 0, drv: st.curDrv || null,
      };
    }
  }

  // Llamar con cada estado del parser. Solo recalcula si algo cambió (vuelta,
  // entrada o salida de boxes); el filtro de tráfico ve todos los pases.
  function update(equipos, now = Date.now()) {
    if (!Array.isArray(equipos)) return false;
    if (traffic) traffic.ingest(equipos);
    let key = '';
    for (const e of equipos) key += `${e.dorsal}:${e.lastLapAt || 0}:${(e.lapHistory || []).length}:${e.pitState || ''}:${e.pit ? 1 : 0}|`;
    if (key === lastKey) return false;
    lastKey = key;
    evaluate(equipos, now);
    return true;
  }

  // Normas de los stints ya grabados (reinicio del logger a mitad de carrera):
  // lo mismo que hace el panel al conectar tarde (en-quality-history.js).
  function seed(laps, pits, before) {
    const s = QH.rebuild(laps, pits, { cleanLaps: KQ.cleanLaps, canon: KQ.canonName, minLaps: KQ.NORM_MIN_LAPS, before });
    let n = 0;
    for (const d in s) {
      if (!s[d].stintNorms.length) continue;
      QH.mergeInto(states[d] || (states[d] = KQ.newState()), s[d]);
      n += s[d].stints;
    }
    lastKey = '';
    return n;
  }

  return {
    update, seed, reset,
    of: d => out[String(d)] || null,
    all: () => ({ ...out }),
    get trackAvg() { return trackAvg; },
    _states: () => states,
  };
}

module.exports = { createQualityMonitor };
