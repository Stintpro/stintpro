// ── KartQuality — regla de calidad de kart, módulo compartido ──
// Funciona en browser (window.KartQuality) y Node.js (module.exports). Copia
// idéntica en stintpro-logger/kart-quality.js: tests/kart-quality-shared.test.js
// falla si las dos divergen. Sin dependencias: ni DOM, ni EnSession, ni filtro
// de tráfico; el que llama aporta el estado del dorsal, las vueltas del stint y
// la media de pista.
//
// Estado por dorsal (objeto plano, lo guarda quien llama):
//   quality, badCount, stintStartIdx, prePitQuality, rejected, lastEvalKey,
//   curD/curN/curDrv (Δ, vueltas y piloto del stint en curso), stintNorms
//   (Δ de los stints del equipo), drvNorms (por piloto), drvSeen, lastCalc.
//
// Reglas medidas (tools/_replays):
//  · Calentamiento (26H Alcanede, 2026-11): tras cada parada las vueltas
//    lanzadas van más lentas sin que el kart tenga culpa (v1 +0,36 · v2 +0,19 ·
//    v3 +0,13 · v4 +0,08 · v5 +0,06).
//  · Norma: frente a la media de pista se mide sobre todo al equipo; frente a
//    sus propios stints anteriores se mide el kart. Por piloto si el dorsal ha
//    mostrado ≥2 nombres (10 carreras, 2026-11-10: 59 % malos / 66 % buenos;
//    norma del equipo 49 % / 55 %). El score histórico del piloto NO entra.
//  · Sin norma: Δ frente a la pista con umbral ancho y SOLO malo (frente a la
//    pista un «bueno» acertaba el 14-15 %, azar 33 %: mide al piloto rápido).
//  · Stint medido IGUAL que la norma y opinión a partir de 5 vueltas limpias
//    (2026-12-07, detector-banco.js en 6 carreras: malos 48 → 55 % con un 27 %
//    menos de falsas alarmas; buenos 68 → 67 %).
(function (factory) {
  // Node (logger, tests) por module.exports y SIEMPRE también como global: los
  // tests de la app definen `window` en Node y el arnés vm no tiene `module`.
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  const g = typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : null);
  if (g) g.KartQuality = api;
})(function () {
  'use strict';

  const WARMUP = [0.36, 0.19, 0.13, 0.08, 0.06];
  const NORM_MIN_LAPS = 8;    // vueltas limpias para que un stint cuente como norma
  const NORM_MIN_STINTS = 2;  // stints previos del equipo para usar su norma
  const NORM_THR = 0.2;       // malo: más de 0,2 s peor que la norma
  // Bueno con algo más de margen (2026-12-06, a petición del usuario: «que
  // pille alguno más»); el malo sigue en 0,2 s.
  const GOOD_THR = 0.15;
  const TRACK_THR = 1.0;      // sin norma: Δ frente a la pista, solo casos claros
  const MIN_CLEAN = 5;        // vueltas limpias del stint antes de opinar
  // «Probable bueno» (2026-12-06): entre 0,10 y 0,15 s mejor que la norma. Solo
  // visual; bajar el «bueno» a −0,10 acertaba el 34-44 % (azar 33 %).
  const LEAN_THR = 0.1;
  const GOOD_GRACE = 5;       // vueltas fuera de umbral que aguanta un kart bueno
  const MAX_TEAM_NORMS = 30, MAX_DRV_NORMS = 15;

  function median(a) {
    if (!a.length) return NaN;
    const b = [...a].sort((x, y) => x - y), m = b.length >> 1;
    return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2;
  }

  // Vueltas limpias (igual que _enCleanLaps de analysis.js): fuera las de más
  // de 180 s y las que se alejan de la mediana (<70 % o > mediana + 2 s).
  function cleanLaps(hist) {
    if (!hist || hist.length < 2) return [];
    const clean = hist.filter(t => t < 180);
    if (clean.length < 2) return clean;
    const sorted = [...clean].sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)];
    return clean.filter(t => t >= med * 0.7 && t <= med + 2);
  }

  // Media de las 5 últimas vueltas limpias (igual que _enAvg5 de analysis.js)
  function avg5(hist) {
    if (!hist || hist.length < 2) return null;
    const last5 = cleanLaps(hist).slice(-5);
    if (last5.length < 2) return null;
    return last5.reduce((a, b) => a + b, 0) / last5.length;
  }

  // Vueltas sin las marcadas como tráfico (tren/bloqueo, ver en-traffic.js). Si
  // quitarlas deja menos de 3, se usan todas (red de seguridad).
  function trafficFilter(traffic, dorsal, laps) {
    if (!traffic || !laps || !laps.length) return laps;
    const kept = laps.filter(t => !traffic.isTraffic(dorsal, t));
    return kept.length >= 3 ? kept : laps;
  }

  // Media de pista: media recortada al 10 % de la M5v de cada kart en pista.
  // Fuera: en boxes, saliendo de boxes, M5v ≥ 180 s y lo que diga opts.skip(e)
  // (exclusiones manuales del panel). opts.lapsOf(e) = vueltas a usar (p.ej.
  // sin tráfico); por defecto e.lapHistory. opts.avg5Of(e) sustituye a
  // avg5(lapsOf(e)) para quien guarde la M5v de cada kart (el logger: solo
  // cambia la del kart que cruza meta). null con menos de 2 karts.
  function trackAvg(equipos, opts) {
    const o = opts || {}, lapsOf = o.lapsOf || (e => e.lapHistory), skip = o.skip || (() => false);
    const m5Of = o.avg5Of || (e => avg5(lapsOf(e)));
    const laps = [];
    (equipos || []).forEach(e => {
      const m5 = m5Of(e);
      if (m5 && m5 < 180 && !e.pit && e.pitState !== 'out' && !skip(e)) laps.push(m5);
    });
    if (laps.length < 2) return null;
    laps.sort((a, b) => a - b);
    const cut = Math.max(1, Math.round(laps.length * 0.1));
    const trimmed = laps.length >= 3 ? laps.slice(cut, laps.length - cut) : laps;
    return trimmed.reduce((a, b) => a + b, 0) / trimmed.length;
  }

  // Clave canónica de un nombre de piloto (sin acentos, espacios simples, mayúsculas)
  function canonName(n) {
    return String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
  }

  function newState() { return { quality: null, badCount: 0, stintStartIdx: 0 }; }

  // Sigue el kart físico del dorsal: pit in (apunta la norma del stint que
  // acaba) y pit out (kart nuevo: reset). `e` = {lapHistory, lastLapAt,
  // pitState, pit}. `lapCap` = tope del historial (las vueltas viejas salen por
  // delante al llenarse). Modifica `state` y lo devuelve.
  function trackStint(state, e, lapCap) {
    // Historial lleno: cada vuelta nueva entra por el final y la más antigua sale
    // por delante, así que la longitud no cambia y el índice absoluto de inicio
    // de stint hay que correrlo una posición por vuelta (vuelta nueva = cambio
    // de lastLapAt).
    const len = e.lapHistory.length;
    if (lapCap && len >= lapCap && state._seenLen >= lapCap && e.lastLapAt && state._seenLapAt && e.lastLapAt !== state._seenLapAt) {
      state.stintStartIdx = Math.max(0, (state.stintStartIdx || 0) - 1);
    }
    state._seenLen = len;
    if (e.lastLapAt) state._seenLapAt = e.lastLapAt;

    if (e.pitState === 'in') {
      // Kart rechazado (marcado en el pit in por quien llama): manda sobre la
      // calidad por vueltas del kart que deja.
      if (state.quality && !state.rejected) state.prePitQuality = state.quality;
      // Norma: al ENTRAR (una sola vez aunque 'in' dure varios ticks) se guarda
      // el Δ del stint que acaba, si fue un stint de verdad. Los rechazos (pocas
      // vueltas) no son la norma.
      if (!state._stintRecorded) {
        if (state.curN >= NORM_MIN_LAPS && Number.isFinite(state.curD)) {
          (state.stintNorms || (state.stintNorms = [])).push(state.curD);
          if (state.stintNorms.length > MAX_TEAM_NORMS) state.stintNorms.shift();
          if (state.curDrv) {
            const dn = (state.drvNorms || (state.drvNorms = {}));
            (dn[state.curDrv] || (dn[state.curDrv] = [])).push(state.curD);
            if (dn[state.curDrv].length > MAX_DRV_NORMS) dn[state.curDrv].shift();
          }
        }
        state._stintRecorded = true;
      }
      return state;
    }

    if (e.pitState === 'out') {
      // Kart NUEVO → reset total SOLO en la transición ('out' puede durar
      // muchos ticks sin sr/su).
      if (state._lastPitState !== 'out') {
        state.quality = null;
        state.badCount = 0;
        state.prePitQuality = null;
        state.stintStartIdx = e.lapHistory.length; // las vueltas anteriores son del kart viejo
        state.lastEvalKey = null;                  // fuerza reevaluar el kart nuevo
        state.curD = null; state.curN = 0;         // Δ del stint nuevo, aún sin vueltas
        state.rejected = null;                     // la marca de rechazo era del kart viejo
        state.lastCalc = null;                     // números del kart viejo
        state._stintRecorded = false;              // las normas se conservan
      }
      state._lastPitState = 'out';
    } else {
      state._lastPitState = e.pitState || null;
      // De vuelta en pista (aunque Apex se saltara el 'out'): la marca de
      // rechazo era del kart que dejó en el box, no del que lleva ahora.
      if (!e.pitState && !e.pit) state.rejected = null;
    }
    return state;
  }

  // Números de la decisión (los usan decide() y el tooltip de la app, así el
  // color y su explicación salen siempre de los mismos números).
  function calc(state, clean, trackAvg) {
    const corr = clean.map((t, i) => t - (WARMUP[i] || 0));
    const avg5raw = clean.slice(-5).reduce((a, b) => a + b, 0) / Math.min(5, clean.length);
    const degraded = avg5raw > Math.min(...clean) + 2.0;  // degradación mecánica
    // Δ del stint: sin las 2 primeras vueltas, si hay de sobra. Es lo que se
    // guarda como norma en el pit in y, con la MISMA mediana, lo que se compara
    // con la norma (con todas las vueltas el calentamiento a medio corregir
    // hacía ver el kart ~0,26 s más lento y sobraban «malos»).
    const dNorm = median(corr.length > 4 ? corr.slice(2) : corr) - trackAvg;
    const own = norm => dNorm - norm;

    const dn = state?.drvNorms?.[state?.curDrv] || [];
    const multiDrv = state?.drvSeen && Object.keys(state.drvSeen).length >= 2;
    if (multiDrv && dn.length >= 1) {
      const norm = median(dn);
      return { mode: 'driver', own: own(norm), norm, nNorm: dn.length, drv: state.curDrv, threshold: NORM_THR, thrGood: GOOD_THR, degraded, dNorm, n: clean.length };
    }
    const norms = state?.stintNorms || [];
    if (norms.length >= NORM_MIN_STINTS) {
      const norm = median(norms);
      // newDrv: el dorsal cambia de piloto pero ESTE aún no tiene stints: solo
      // hay norma del equipo. Ahí un «bueno» acierta como el azar → se queda en
      // verde claro (2026-12-06).
      return { mode: 'norm', own: own(norm), norm, nNorm: norms.length, threshold: NORM_THR, thrGood: GOOD_THR, newDrv: !!multiDrv, drv: state?.curDrv, degraded, dNorm, n: clean.length };
    }

    // Sin norma (inicio de carrera, conectar tarde): piloto regular → media de
    // las 5 últimas; irregular → mejor vuelta del stint.
    const last5 = corr.slice(-5);
    const avg5 = last5.reduce((a, b) => a + b, 0) / last5.length;
    const stintBest = Math.min(...corr), mx = Math.max(...corr);
    const isReliable = (mx - stintBest) < 0.5;
    const ref = isReliable ? avg5 : stintBest;
    return { mode: 'track', ref, delta: ref - trackAvg, avg5, stintBest, isReliable, threshold: TRACK_THR, degraded, dNorm, n: clean.length };
  }

  // Calidad del kart en pista: 'good' | 'neutral' | 'bad' | null (sin datos).
  // stintLaps = vueltas del kart actual (ya sin las de tráfico, si se filtran);
  // drv = clave canónica del piloto del stint (o null); evalKey = llave que
  // cambia con cada vuelta nueva o cambio de kart: la histéresis solo avanza
  // con vueltas reales, no con cada render.
  function decide(state, stintLaps, trackAvg, drv, evalKey) {
    const clean = cleanLaps(stintLaps);
    if (clean.length < MIN_CLEAN) return null;
    if (evalKey != null) {
      if (state.lastEvalKey === evalKey) return state.quality;
      state.lastEvalKey = evalKey;
    }

    if (drv) (state.drvSeen || (state.drvSeen = {}))[drv] = 1;
    state.curDrv = drv;
    const c = calc(state, clean, trackAvg);
    state.curD = c.dNorm; state.curN = c.n;
    state.lastCalc = c;

    let instant = null;
    if (c.mode === 'norm' || c.mode === 'driver') {
      if (c.own < -(c.thrGood ?? c.threshold)) instant = c.newDrv ? 'neutral' : 'good';
      else if (c.own > c.threshold) instant = 'bad';
    } else if (c.delta > c.threshold) {
      instant = 'bad';   // sin norma solo se marca MALO
    }
    if (c.degraded) instant = 'bad';
    if (!instant) instant = 'neutral';

    // Kart bueno: aguanta GOOD_GRACE vueltas nuevas seguidas fuera del umbral
    if (state.quality === 'good') {
      if (instant === 'good') { state.badCount = 0; return 'good'; }
      state.badCount = (state.badCount || 0) + 1;
      if (state.badCount < GOOD_GRACE) return 'good';
    }
    state.quality = instant;
    state.badCount = 0;
    return instant;
  }

  // «Probable bueno»: kart normal entre 0,10 y 0,15 s mejor que su norma (o
  // bueno del equipo con piloto nuevo). Solo visual.
  function isLean(c) {
    return !!c && (c.mode === 'driver' || c.mode === 'norm') && !c.degraded && c.own < -LEAN_THR
      && (c.own >= -(c.thrGood ?? c.threshold) || (c.mode === 'norm' && !!c.newDrv));
  }

  return { WARMUP, NORM_MIN_LAPS, NORM_MIN_STINTS, NORM_THR, GOOD_THR, TRACK_THR, MIN_CLEAN, LEAN_THR, GOOD_GRACE,
    median, cleanLaps, avg5, trafficFilter, trackAvg, canonName, newState, trackStint, calc, decide, isLean };
});
