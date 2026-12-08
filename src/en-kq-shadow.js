// ── EnKqShadow — calidad del logger «en sombra» (fase 3, 2026-12-08) ──
// El logger calcula la calidad de kart con la misma regla que el panel y la
// manda en cada kart como `kq` (stintpro-logger/quality-monitor.js). Antes de
// que el panel la enseñe, este módulo la COMPARA con el color que calcula el
// panel y apunta en la caja negra cada diferencia que dure más de GRACE_MS (un
// mensaje que llega un instante tarde no cuenta). El panel sigue enseñando su
// propio color.
//
// No se comparan (ahí el panel y el logger pueden diferir a propósito):
//   · mi kart: el panel usa el piloto elegido en la barra; el logger, el de Apex;
//   · nada mientras haya exclusiones en la media de pista (el logger no las ve).
// Al conectar tarde el logger sabe más (ha visto todos los pases para el filtro
// de tráfico y todos los stints): diferencias en los primeros minutos tras
// conectar son esperables; cada evento lleva los segundos desde la conexión.
//
// Funciona en browser (window.EnKqShadow) y Node.js (module.exports).
(function (factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  const g = typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : null);
  if (g) g.EnKqShadow = api;
})(function () {
  'use strict';

  const GRACE_MS = 10000;

  function createShadow() {
    let since, reported, stats, connectedAt;

    function reset(now) {
      since = {};      // dorsal → instante en que empezó la diferencia
      reported = {};   // dorsal → diferencia ya apuntada
      stats = { checks: 0, agree: 0, diffs: 0, diffMs: 0 };
      connectedAt = now ?? null;
    }
    reset();

    const keyOf = (q, lean) => (q == null ? '—' : q + (lean ? '~' : ''));

    // equipos: los karts del mensaje. opts:
    //   local(e) → {q, lean, own, mode} del panel (null si no opina)
    //   skip(e)  → true para no comparar ese kart
    //   log(tipo, datos) → caja negra
    // Devuelve el nº de karts comparados (0 si el mensaje no trae `kq`: Apex directo).
    function check(equipos, opts) {
      const o = opts || {}, now = o.now ?? Date.now();
      if (!Array.isArray(equipos) || !equipos.some(e => e && 'kq' in e)) return 0;
      if (connectedAt == null) connectedAt = now;
      let n = 0;
      for (const e of equipos) {
        if (!e || !('kq' in e) || (o.skip && o.skip(e))) continue;
        const d = String(e.dorsal);
        const r = e.kq || null, l = o.local ? o.local(e) : null;
        const kr = keyOf(r && r.q, r && r.lean), kl = keyOf(l && l.q, l && l.lean);
        n++; stats.checks++;
        if (kr === kl) {
          stats.agree++;
          if (reported[d]) {
            const ms = now - since[d];
            stats.diffMs += ms;
            o.log && o.log('match', { dorsal: d, q: kl, durS: Math.round(ms / 1000) });
          }
          delete since[d]; delete reported[d];
          continue;
        }
        if (since[d] == null) since[d] = now;
        if (!reported[d] && now - since[d] >= GRACE_MS) {
          reported[d] = true; stats.diffs++;
          o.log && o.log('diff', {
            dorsal: d, panel: kl, logger: kr,
            ownPanel: l && Number.isFinite(l.own) ? +l.own.toFixed(3) : null, ownLogger: r ? r.own : null,
            modePanel: l ? l.mode || null : null, modeLogger: r ? r.mode || null : null,
            nPanel: l ? l.n ?? null : null, nLogger: r ? r.n ?? null : null,
            sDesdeConexion: Math.round((now - connectedAt) / 1000),
          });
        }
      }
      return n;
    }

    return { check, reset, stats: () => ({ ...stats, abiertas: Object.keys(reported).length }) };
  }

  return { createShadow, GRACE_MS };
});
