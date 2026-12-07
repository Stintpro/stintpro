// ── en-box-model.js — lógica pura de la pestaña Estrategia (box, rivales, táctica) ──
// Funciona en browser (window.EnBoxModel) y Node.js (module.exports).
// Sin DOM ni globals: todo entra por parámetros para poder testearlo
// (tests/box-model.test.js). en-strategy.js solo pinta lo que sale de aquí.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.EnBoxModel = api;
})(typeof window !== 'undefined' ? window : this, function () {

  // ¿Es este kart el mío? Compara como texto (Apex manda dorsales como string
  // o número según circuito; el input de config siempre es string).
  function isMine(e, myDorsal) {
    const my = (myDorsal == null ? '' : String(myDorsal)).trim();
    if (!my || !e || e.dorsal == null) return false;
    return String(e.dorsal).trim() === my;
  }

  // Instante de salida de la carrera, estable a lo largo de la sesión (ancla del
  // primer stint de los rivales). A diferencia de EnStintMachine.raceStintStart
  // —que decide CUÁNDO arrancar mi timer y devuelve "now" en ciertos casos—, esto
  // solo devuelve un ancla si es reconstruible con certeza:
  //   1) salida oficial (verde com|), o
  //   2) cuenta atrás regresiva + duración configurada: now − (duración − restante).
  // En otro caso null: mejor no mostrar countdown que mostrar uno inventado.
  function raceAnchor(clock, raceStart, raceDurMs, now) {
    if (raceStart && raceStart.at && now - raceStart.at >= 0 && now - raceStart.at < 24 * 3600 * 1000) {
      return raceStart.at;
    }
    if (clock && clock.synced && !clock.countUp && raceDurMs > 0) {
      const rem = clock.remainingMs;
      if (rem != null && rem > 0 && rem <= raceDurMs) return now - (raceDurMs - rem);
    }
    return null;
  }

  // Inicio del stint en curso de un rival.
  //   pitOut → EnSession.rivalPitOut[dorsal]: número = salida observada,
  //            null = está/estuvo en pit sin salida aún, undefined = nunca visto en pit.
  //   stops  → paradas oficiales (standsCount) o contadas.
  // Nunca visto en pit y 0 paradas = sigue en su primer stint → ancla de carrera.
  // Nunca visto en pit pero con paradas = paró antes de conectar → desconocido.
  function rivalStintStart(pitOut, stops, anchor) {
    if (typeof pitOut === 'number') return pitOut;
    if (pitOut === undefined && !(stops > 0) && anchor) return anchor;
    return null;
  }

  // Actualiza EnSession.rivalPitOut con el estado de un kart en este tick.
  // Solo registra salidas OBSERVADAS: antes se ponía "now" a cualquier kart en
  // pista sin registro, y los rivales en su primer stint aparecían recién salidos
  // al conectar. Tras un pit in (null), la vuelta a pista cuenta como salida
  // aunque Apex se salte el estado 'out'.
  function trackRivalPitOut(map, e, now) {
    const d = e.dorsal;
    if (e.pitState === 'in') { map[d] = null; return; }
    if (e.pitState === 'out' && typeof map[d] !== 'number') { map[d] = now; return; }
    if (!e.pit && map[d] === null) map[d] = now;
  }

  // Árbol de la recomendación táctica. Decide SOLO con la calidad de mi kart,
  // el stint mínimo y las paradas de sobra. El % de acceso del box ya no entra:
  // la cola del box, medida en 6 carreras reales, acierta como el azar
  // (r ≤ 0,14), y con un kart malo el cambio sale a cuenta igual — en la 26H
  // Alcanede el kart siguiente rodó de media 0,30 s mejor (77 de 98 rechazos).
  // Con kart neutro no se recomienda cambiar: no hay ventaja medida.
  function tacticalAdvice(p) {
    const q = p.myQuality;
    // strategic null = sin reloj de carrera: no se sabe si sobran paradas, así
    // que no se propone cambiar (gastarías una que el stint máx exige).
    const unknownStops = p.strategic == null && p.totalStops > 0;
    const free = !unknownStops && (p.strategic > 0 || p.totalStops === 0);
    const r = (icon, color, html) => ({ icon, color, html });

    if (!p.canPit) {
      if (q === 'bad') return r('🔴', 'var(--state-alert)', `Kart malo pero stint mínimo no cumplido — <b>faltan ${p.stintMinLeft} min para poder parar</b>`);
      if (q === 'good') return r('🏎', 'var(--state-ok)', `Kart bueno · Stint mínimo en ${p.stintMinLeft} min → <b>Aprovecha el kart</b>`);
      return r('🔴', 'var(--state-warn)', `Stint mínimo no cumplido — <b>faltan ${p.stintMinLeft} min</b>`);
    }
    if (q === 'bad') {
      if (unknownStops)
        return r('📊', 'var(--state-warn)', `Kart malo · <b>Sin reloj de carrera</b> — no se sabe si te sobra alguna parada para cambiar de kart`);
      if (free) {
        const n = p.strategic > 0 ? `te sobra${p.strategic > 1 ? 'n' : ''} ${p.strategic} parada${p.strategic > 1 ? 's' : ''}` : 'paradas libres';
        return r('🎯', 'var(--state-ok)', `Kart malo + ${n} → <b>Recházalo: entra a cambiar</b> · el kart que te toque es un sorteo, pero de media va 0,3 s por vuelta más rápido`);
      }
      return r('😤', 'var(--state-alert)', `Kart malo + sin paradas de sobra → <b>Apura el stint, no puedes cambiarlo</b>`);
    }
    if (q === 'good')
      return r('🏎', 'var(--state-ok)', `Kart bueno → <b>Exprímelo, apura el stint máximo</b>`);
    if (q === 'neutral')
      return r('📊', 'var(--state-warn)', `Kart normal → <b>Sigue</b> · cambiarlo sería un sorteo sin ventaja`);
    return r('📊', '#9ca3af', `Tu kart aún no tiene vueltas suficientes para valorarlo`);
  }

  // ── Cola del box con pesos ──────────────────────────────────────────────
  // La cola (EnBox.queue) se deriva de la rejilla (gridPresence): cada kart con
  // un peso w ∈ (0,1] = probabilidad de que siga en el box (sin w = 1). La zona
  // accesible: línea → el primero; columnas → la fila 1; batería → todos.
  // (El modelo de cola con resta por pesos que la precedía se retiró el
  // 2026-12-07; queda en el historial de git.)

  function weight(k) { return k && k.w != null ? k.w : 1; }

  function zoneSize(type, cols) {
    if (type === 'line') return 1;
    if (type === 'columns') return Math.max(1, cols || 2);
    return Infinity; // battery
  }

  // Parte del peso de cada kart que cae dentro de la zona accesible.
  function accessibleZone(queue, type, cols) {
    const size = zoneSize(type, cols);
    const out = [];
    let cum = 0;
    for (const k of queue) {
      const w = weight(k);
      const share = Math.max(0, Math.min(cum + w, size) - cum);
      if (share > 1e-9) out.push({ k, share });
      cum += w;
      if (cum >= size) break;
    }
    return out;
  }

  // Inferencia por ritmo (la usa gridResolve): cuando el kart nuevo de un rival
  // ya tiene calidad, cada candidato se pesa por lo compatible que es con lo
  // observado: misma calidad → 1 · desconocido → 0.4 · otra calidad → 0.1
  // (no cero: la clasificación de calidad puede equivocarse).
  const LIKE_SAME = 1, LIKE_UNKNOWN = 0.4, LIKE_OTHER = 0.1;
  // Paradas que el stint máximo te OBLIGA a hacer de aquí a meta: el stint
  // actual puede llegar hasta el máximo; cada parada consume reloj (pitMs) y da
  // otro stint máximo. null si falta el stint máximo o el reloj.
  function stopsNeeded(raceRemMs, stintMaxMs, stintElapsedMs, pitMs) {
    if (!(stintMaxMs > 0) || !(raceRemMs > 0)) return null;
    const rest = raceRemMs - Math.max(0, stintMaxMs - (stintElapsedMs || 0));
    if (rest <= 0) return 0;
    return Math.ceil(rest / (stintMaxMs + (pitMs || 0)));
  }

  // Tiempo de carrera que queda, o null si no se puede saber. Cuenta atrás →
  // lo que marca; ascendente → duración configurada − transcurrido.
  //   clock → { synced, countUp, remainingMs } (en ascendente remainingMs es lo transcurrido)
  function raceRemainingMs(clock, raceDurMs) {
    if (!clock || !clock.synced || clock.remainingMs == null) return null;
    if (!clock.countUp) return Math.max(0, clock.remainingMs);
    if (!(raceDurMs > 0)) return null;
    return Math.max(0, raceDurMs - clock.remainingMs);
  }

  // Plan de paradas de MI equipo, el mismo para Estrategia y Mi equipo.
  // standsCount de Apex manda (correcto aunque conectes tarde); el historial
  // local es el respaldo. raceRemMs null = sin reloj → estratégicas desconocidas
  // (null), nunca "todas libres". stintMaxMs null/0 = sin stint máximo.
  // ── Rechazo de kart por stint corto, teniendo en cuenta la deuda ─────────
  // Un stint corto solo dice "kart malo" si el equipo podía alargarlo. Se compara
  // su duración con el stint medio que le quedaba al salir:
  //   disponible = min(máx, (restante − pendientes × parada) / (pendientes + 1))
  // y la deuda con el stint nominal de la carrera (no con minutos fijos: en
  // henakart el disponible es ~15 min por formato, no por deuda).
  // Medido (26H Alcanede + henakart 7-nov): duración < 50 % del disponible y
  // disponible ≥ 60 % del nominal → el kart soltado iba +0,39 s sobre la norma del
  // equipo; con deuda, +0,17; el 1er stint corto es estrategia (+0,02).
  // p: {stintMs, stopsBefore (paradas hechas ANTES de esta), totalStops,
  //     remainingMs (en el pit in), raceDurMs, pitMs, stintMaxMs (0 = sin máx)}
  // Devuelve null si no hay base para juzgar, o {rejected, ratio, availMs, squeeze}.
  const REJECT_RATIO = 0.5, REJECT_SQUEEZE = 0.6;
  function rejectedStint(p) {
    if (!p || !(p.stintMs > 0) || !(p.totalStops > 0) || p.remainingMs == null || !(p.raceDurMs > 0)) return null;
    if (!(p.stopsBefore > 0)) return null;               // 1er stint: estrategia, no rechazo
    const pending = p.totalStops - p.stopsBefore;        // incluye la parada que se está haciendo
    if (pending < 1) return null;
    const max = p.stintMaxMs > 0 ? p.stintMaxMs : Infinity;
    const pit = p.pitMs || 0;
    const avail = Math.min(max, (p.remainingMs + p.stintMs - pending * pit) / (pending + 1));
    const nominal = Math.min(max, (p.raceDurMs - p.totalStops * pit) / (p.totalStops + 1));
    if (!(avail > 0) || !(nominal > 0)) return null;
    const ratio = p.stintMs / avail, squeeze = avail / nominal;
    return { rejected: ratio < REJECT_RATIO && squeeze >= REJECT_SQUEEZE, ratio, availMs: avail, squeeze };
  }

  function stopPlan(p) {
    const stopsDone = p.standsCount > 0 ? p.standsCount : (p.histLen || 0);
    const stopsRemaining = p.totalStops > 0 ? Math.max(0, p.totalStops - stopsDone) : 0;
    const hasMax = p.stintMaxMs > 0;
    const pitMs = p.pitMs || 0;
    let minNec, strategic;
    if (!hasMax) { minNec = stopsRemaining; strategic = 0; }
    else if (p.raceRemMs == null) { minNec = null; strategic = null; }
    else {
      minNec = p.raceRemMs > 0 ? stopsNeeded(p.raceRemMs, p.stintMaxMs, p.stintElapsedMs, pitMs) : 0;
      strategic = p.totalStops > 0 ? Math.max(0, stopsRemaining - minNec) : 0;
    }
    // Duración media de los stints que quedan (el actual completo + los nuevos).
    const avgStintMin = p.raceRemMs == null ? null
      : Math.round(Math.max(0, p.raceRemMs - stopsRemaining * pitMs + (p.stintElapsedMs || 0)) / (stopsRemaining + 1) / 60000);
    return { stopsDone, stopsRemaining, minNec, strategic, avgStintMin };
  }

  // ¿Apurar el stint máximo? trackTimeMin ya incluye lo que queda del stint en
  // curso, así que apurar consume solo lo que falta hasta el máximo, no un
  // stint máximo entero. canPush null = no aplica (sin máximo o sin paradas).
  function pushCheck(p) {
    if (!(p.stintMaxM > 0 && p.stintMaxM < 999) || !(p.stopsLeft > 0)) return { canPush: null, afterPushAvg: null, pushLeftMin: null };
    const pushLeftMin = Math.max(0, p.stintMaxM - (p.stintElapsedMin || 0));
    const afterPushAvg = (p.trackTimeMin - pushLeftMin) / p.stopsLeft;
    return { canPush: afterPushAvg >= (p.stintMinM || 0), afterPushAvg, pushLeftMin };
  }

  // ── Reserva ───────────────────────────────────────────────────────────────
  // Id estable por kart de la cola: sobrevive a las copias ({...k}) que hacen
  // la rejilla y permite referirse a él más tarde (inferencia por ritmo).
  let _seq = 0;
  function newId() { return 'k' + (++_seq).toString(36) + Date.now().toString(36); }

  function makeReserve(n, time) {
    return Array.from({ length: Math.max(0, n | 0) },
      () => ({ id: newId(), quality: 'unknown', dorsal: '?', time: time || Date.now() }));
  }

  // Modelo de una TARJETA del box (incremento 1 del Tablero de Box). Decide solo
  // las cosas no-presentacionales; el score, colores y formato de tiempos los pone
  // en-strategy.js con sus helpers. `k` = item de la cola {dorsal,name,quality};
  // `kart` = entrada de `eq` que casa por dorsal (o null si es reserva sin dato).
  // opts: { myDorsal, isNextOut }.
  function boxCardVM(k, kart, opts) {
    opts = opts || {};
    const dorsalStr = (k && k.dorsal != null) ? String(k.dorsal).trim() : '';
    const isUnknown = !dorsalStr || dorsalStr === '?' || (k && k.quality === 'unknown');
    const myD = opts.myDorsal != null ? String(opts.myDorsal).trim() : '';
    const isMe = !!(myD && dorsalStr && dorsalStr === myD);
    const name = isUnknown ? null : ((k && k.name) || (kart && kart.name) || null);
    // El equipo no cambia con el kart: vale el dato en vivo como respaldo. El
    // piloto y la vuelta rápida SOLO del stint guardado (en vivo ya son de otro).
    const team = isUnknown ? null : ((k && k.team) || (kart && kart.teamName) || name);
    const pilotRaw = isUnknown ? null : ((k && k.pilot) || null);
    const pilot = (pilotRaw && pilotRaw !== team) ? pilotRaw : null;
    return {
      dorsal: isUnknown ? '?' : dorsalStr,
      name,
      team,
      pilot,
      stintBest: (!isUnknown && k && k.stintBest > 0) ? k.stintBest : null,
      quality: (k && k.quality) || 'unknown',
      isMe,
      isUnknown,
      hasData: !!kart && !isUnknown,
      isNextOut: !!opts.isNextOut,
    };
  }

  // Emoji de calidad que acompaña al color de la tarjeta (se lee sin color).
  const QUALITY_EMOJI = { good: '🚀', neutral: '🚗', bad: '🐢', unknown: '🎲' };
  function qualityEmoji(q) { return QUALITY_EMOJI[q] || QUALITY_EMOJI.unknown; }

  // Vuelta rápida de un stint (segundos). Fuera vueltas de box/bandera (≥180 s)
  // y cortes imposibles (<70% de la mediana), como _enCleanLaps.
  function stintBest(laps) {
    const ok = (laps || []).filter(t => typeof t === 'number' && t > 0 && t < 180);
    if (!ok.length) return null;
    const sorted = ok.slice().sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const clean = sorted.filter(t => t >= median * 0.7);
    return clean.length ? clean[0] : null;
  }

  // ── Box como REJILLA FIJA de sitios ─────────────────────────────────────────
  // El box tiene siempre los karts configurados: C columnas, cada una una fila
  // india (FIFO). Los tres tipos son la misma rejilla:
  //   línea    → 1 columna de N
  //   columnas → C columnas de N/C (las primeras N%C llevan uno más)
  //   batería  → N columnas de 1
  // Parada (intercambio): se sortea una columna, el equipo se lleva su primer
  // kart, la columna AVANZA y el kart que deja entra al FINAL de esa columna.
  // Como no sabemos qué columna salió, cada sitio guarda la probabilidad de
  // cada kart que puede estar ahí (marginal por sitio, exacta: el sitio es una
  // mezcla de "avanzó" (π) y "no avanzó" (1−π)). El tamaño nunca cambia.
  // El estado se puede rehacer siempre desde base + registro de eventos: así un
  // cambio de configuración o lo que revela el ritmo del rival recalculan todo.
  const SLOT_MIN_P = 0.02;

  function gridDims(type, n, cols) {
    n = Math.max(1, n | 0 || 1);
    if (type === 'battery') return Array(n).fill(1);
    if (type === 'columns') {
      const C = Math.max(1, Math.min(cols | 0 || 2, n));
      const base = Math.floor(n / C), extra = n % C;
      return Array.from({ length: C }, (_, c) => base + (c < extra ? 1 : 0));
    }
    return [n];
  }

  // Orden de llenado/lectura: fila a fila (profundidad), columna a columna.
  function fillOrder(lens) {
    const out = [];
    const R = Math.max(...lens);
    for (let d = 0; d < R; d++) for (let c = 0; c < lens.length; c++) if (d < lens[c]) out.push([c, d]);
    return out;
  }

  function mixDist(a, wa, b, wb) {
    const m = new Map();
    if (wa > 0) for (const [id, p] of a) m.set(id, (m.get(id) || 0) + p * wa);
    if (wb > 0) for (const [id, p] of b) m.set(id, (m.get(id) || 0) + p * wb);
    return normDist([...m.entries()]);
  }
  function normDist(d) {
    let kept = d.filter(([, p]) => p >= SLOT_MIN_P);
    if (!kept.length && d.length) kept = [d.reduce((x, y) => (y[1] > x[1] ? y : x))];
    const t = kept.reduce((a, [, p]) => a + p, 0);
    return kept.map(([id, p]) => [id, p / t]).sort((x, y) => y[1] - x[1]);
  }

  // Columna que salió en un intercambio. En la app el sorteo es CONCRETO (un kart
  // por sitio, el usuario no ve el box): `col` fijada por el ritmo del rival o,
  // si no, `r` ∈ [0,1) sorteado al registrar la parada → floor(r·C), estable al
  // rehacer y válido aunque cambie el nº de columnas. Sin col ni r (previsión)
  // se reparte uniforme entre columnas (valor esperado).
  function swapPi(ev, C) {
    if (ev.pi && ev.pi.length === C) return ev.pi;
    let col = (ev.col != null && ev.col < C) ? ev.col : (typeof ev.r === 'number' ? Math.min(C - 1, Math.floor(ev.r * C)) : null);
    if (col == null) return Array(C).fill(1 / C);
    return Array.from({ length: C }, (_, c) => (c === col ? 1 : 0));
  }

  // Un paso sobre los sitios (puro). ev:
  //   {t:'swap', item, r?, col?, pi?}  intercambio (columna: ver swapPi)
  //   {t:'fix', c, d, id}    "este kart está aquí" (corrección manual)
  //   {t:'move', c, d, dir}  intercambia el sitio con el de arriba/abajo (up/down) de
  //                          su columna o con el de la columna de al lado (left/right)
  function stepSlots(slots, ev) {
    const C = slots.length;
    if (ev.t === 'swap') {
      const pi = swapPi(ev, C);
      return slots.map((col, c) => {
        const q = pi[c] || 0;
        if (q <= 0) return col;
        return col.map((slot, d) => (d < col.length - 1)
          ? mixDist(col[d + 1], q, slot, 1 - q)
          : mixDist([[ev.item.id, 1]], q, slot, 1 - q));
      });
    }
    if (ev.t === 'fix') {
      return slots.map((col, c) => col.map((slot, d) => {
        if (c === ev.c && d === ev.d) return [[ev.id, 1]];
        const rest = slot.filter(([id]) => id !== ev.id);
        return rest.length ? normDist(rest) : slot;
      }));
    }
    if (ev.t === 'move') {
      const col = slots[ev.c];
      if (!col || ev.d < 0 || ev.d >= col.length) return slots;
      let c2 = ev.c, d2 = ev.d;
      if (ev.dir === 'up') d2--; else if (ev.dir === 'down') d2++;
      else if (ev.dir === 'left') c2--; else if (ev.dir === 'right') c2++;
      else return slots;
      if (!slots[c2] || d2 < 0 || d2 >= slots[c2].length) return slots;
      const out = slots.map(x => x.slice());
      const t = out[ev.c][ev.d]; out[ev.c][ev.d] = out[c2][d2]; out[c2][d2] = t;
      return out;
    }
    return slots;
  }

  function buildSlots(lens, base) {
    const slots = lens.map(len => Array.from({ length: len }, () => []));
    fillOrder(lens).forEach(([c, d], i) => { slots[c][d] = [[base[i], 1]]; });
    return slots;
  }

  // Crea el box. baseItems (opcional, del más antiguo al más reciente) ocupan
  // los últimos sitios; delante, reserva desconocida hasta completar N.
  function gridCreate(type, n, cols, baseItems, time) {
    const lens = gridDims(type, n, cols);
    const N = lens.reduce((a, b) => a + b, 0);
    const given = (baseItems || []).slice(-N);
    const items = {};
    const base = makeReserve(N - given.length, time).concat(given).map(it => { items[it.id] = it; return it.id; });
    return { type, n: N, cols, lens, items, base, log: [], slots: buildSlots(lens, base) };
  }

  function replay(B, lens, base, log) {
    let slots = buildSlots(lens, base);
    for (const ev of log) slots = stepSlots(slots, ev);
    return { ...B, lens, base, log, slots };
  }

  // Aplica un evento y lo registra.
  function gridEvent(B, ev) {
    if (ev.t === 'swap') B = { ...B, items: { ...B.items, [ev.item.id]: ev.item } };
    return { ...B, log: B.log.concat([ev]), slots: stepSlots(B.slots, ev) };
  }

  // Cambio de configuración (tipo, karts o columnas): misma base + registro sobre
  // la rejilla nueva. Si cambia N, la base se recorta por delante o se completa
  // con reserva desconocida.
  function gridRetopo(B, type, n, cols) {
    const lens = gridDims(type, n, cols);
    const N = lens.reduce((a, b) => a + b, 0);
    let base = B.base.slice(-N);
    const items = { ...B.items };
    if (base.length < N) base = makeReserve(N - base.length).map(it => { items[it.id] = it; return it.id; }).concat(base);
    // fix/move se refieren a la rejilla vieja; la columna fijada por el ritmo
    // también (se vuelve a sacar de r con el nuevo nº de columnas).
    const log = B.log.filter(ev => ev.t === 'swap').map(({ col, pi, ...ev }) => ev);
    return replay({ ...B, type, n: N, cols, items }, lens, base, log);
  }

  // Parada vista en el feed (intercambio en
  // el pit in; el so solo intercambia si no se vio el si; volver a pista cierra).
  function gridOnPitEvent(B, swapped, ev, pending) {
    const d = String(ev.dorsal);
    if (ev.kind === 'track') { delete swapped[d]; return B; }
    if (ev.kind === 'in' && swapped[d]) return B;
    if (ev.kind === 'out' && swapped[d]) { delete swapped[d]; return B; }
    const q = ev.quality === 'good' || ev.quality === 'neutral' || ev.quality === 'bad' ? ev.quality : 'unknown';
    const item = { id: newId(), quality: q, dorsal: ev.dorsal, name: ev.name, time: ev.time,
      team: ev.team || null, pilot: ev.pilot || null, stintBest: (ev.stintBest > 0) ? ev.stintBest : null };
    const multi = B.lens.length > 1;
    const r = typeof ev.r === 'number' ? ev.r : Math.random();
    const out = gridEvent(B, { t: 'swap', item, dorsal: d, pending: multi, r });
    if (pending) {
      if (multi) pending[d] = { lapIdx: ev.lapIdx, time: ev.time };
      else delete pending[d];
    }
    if (ev.kind === 'in') swapped[d] = true;
    return out;
  }

  // Inferencia por ritmo: el kart nuevo del rival ya tiene calidad → se rehace
  // el sorteo de SU intercambio pesando cada columna por lo compatible que es su
  // primer kart con lo observado, y se recalcula todo lo posterior.
  function gridResolve(B, pending, dorsal, observed) {
    const d = String(dorsal);
    if (pending) delete pending[d];
    if (!(observed === 'good' || observed === 'neutral' || observed === 'bad')) return B;
    let idx = -1;
    for (let i = B.log.length - 1; i >= 0; i--) {
      const ev = B.log[i];
      if (ev.t === 'swap' && ev.pending && ev.dorsal === d) { idx = i; break; }
    }
    if (idx < 0) return B;
    let before = buildSlots(B.lens, B.base);
    for (let i = 0; i < idx; i++) before = stepSlots(before, B.log[i]);
    const like = (it) => !it ? LIKE_UNKNOWN : it.quality === observed ? LIKE_SAME
      : (it.quality === 'good' || it.quality === 'neutral' || it.quality === 'bad') ? LIKE_OTHER : LIKE_UNKNOWN;
    const L = before.map(col => col[0].reduce((a, [id, p]) => a + p * like(B.items[id]), 0));
    // Sorteo concreto: si la columna sorteada ya es de las más compatibles se
    // queda; si no, pasa a la más compatible (empates: la primera desde r).
    const C = L.length, max = Math.max(...L);
    const cur = swapPi(B.log[idx], C).indexOf(1);
    let col = cur >= 0 && L[cur] >= max - 1e-9 ? cur : -1;
    if (col < 0) {
      const start = Math.min(C - 1, Math.floor((B.log[idx].r || 0) * C));
      for (let k = 0; k < C; k++) { const c = (start + k) % C; if (L[c] >= max - 1e-9) { col = c; break; } }
    }
    const log = B.log.slice();
    log[idx] = { ...log[idx], col, pending: false };
    return replay(B, B.lens, B.base, log);
  }

  // Reinicio: N desconocidos, o los últimos N karts que entraron (más antiguo
  // delante) completados con desconocidos.
  function gridReset(B, n, mode) {
    if (mode !== 'keepLast') return gridCreate(B.type, n, B.cols);
    const seen = new Set(); const last = [];
    for (let i = B.log.length - 1; i >= 0; i--) {
      const ev = B.log[i];
      if (ev.t === 'swap' && !seen.has(ev.item.id)) { seen.add(ev.item.id); last.unshift(ev.item); }
    }
    return gridCreate(B.type, n, B.cols, last);
  }

  // Reparto por calidad de la zona accesible de la rejilla: son los
  // primeros sitios de cada columna (sorteo uniforme entre columnas).
  function gridAccess(B) {
    const sum = { good: 0, neutral: 0, bad: 0, unknown: 0 };
    for (const col of B.slots) for (const [id, p] of col[0]) {
      const q = (B.items[id] || {}).quality;
      sum[q === 'good' || q === 'neutral' || q === 'bad' ? q : 'unknown'] += p;
    }
    const total = sum.good + sum.neutral + sum.bad + sum.unknown;
    const known = total - sum.unknown;
    return { prob: known > 1e-9 ? Math.round(sum.good / known * 100) : null,
      knownShare: total > 0 ? known / total : 0, zoneTotal: total, ...sum };
  }

  // Lista plana compatible con la cola de antes: cada kart con w = probabilidad
  // de estar en el box (suma = N), en orden de salida esperado.
  function gridPresence(B) {
    const acc = new Map();
    fillOrder(B.lens).forEach(([c, d], i) => {
      for (const [id, p] of B.slots[c][d]) {
        const a = acc.get(id) || { w: 0, pos: 0 };
        a.w += p; a.pos += p * i; acc.set(id, a);
      }
    });
    return [...acc.entries()]
      .map(([id, a]) => ({ ...B.items[id], w: a.w, _pos: a.pos / a.w }))
      .sort((x, y) => x._pos - y._pos)
      .map(({ _pos, ...k }) => k);
  }

  // Lo que pinta un sitio: un kart seguro, o los candidatos con su %.
  const SLOT_SURE = 0.95;
  function slotVM(B, c, d) {
    const dist = (B.slots[c] && B.slots[c][d]) || [];
    // Las reservas sin dato son indistinguibles: se agrupan en una sola entrada.
    const cands = [];
    let reserve = null;
    for (const [id, p] of dist) {
      const item = B.items[id];
      if (!item) continue;
      if (String(item.dorsal) === '?') {
        if (reserve) reserve.p += p; else cands.push(reserve = { item, p });
      } else cands.push({ item, p });
    }
    cands.sort((a, b) => b.p - a.p);
    return { c, d, sure: cands.length && cands[0].p >= SLOT_SURE ? cands[0].item : null, candidates: cands };
  }

  return { raceRemainingMs, rejectedStint, stopPlan, pushCheck, boxCardVM, qualityEmoji, stintBest,
    gridDims, gridCreate, gridEvent, gridRetopo, gridOnPitEvent, gridResolve, gridReset, gridAccess, gridPresence, slotVM, makeReserve, isMine, raceAnchor, rivalStintStart, trackRivalPitOut, tacticalAdvice,
    weight, accessibleZone, stopsNeeded };
});
