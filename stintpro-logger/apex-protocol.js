// ── ApexProtocol — módulo compartido de parseo del protocolo Apex Timing ──
// Funciona en browser (window.ApexProtocol) y Node.js (module.exports).
// Sin dependencias de DOM ni Node.js — los wrappers aportan el parsing HTML del grid.
//
// Comportamiento canónico (fuente de verdad única):
//   |*|  → si !colMap.llp: registra vuelta + guarda _lapFromFlash/_lapFromFlashTs para anti-dedup
//   llp  → ventana 5s: si |*| llegó hace <5s → refina; si no → vuelta nueva
//   so   → activa _lapInvalid para bloquear el parcial box→meta
//   sr   → limpia _lapInvalid y pit
//   Sesión nueva: sessionFinished O inactividad >10 min sin vueltas

(function (root, factory) {
  // En Electron el renderer tiene 'module' definido pero también tiene 'window'/DOM
  // → usar siempre el path de browser cuando hay DOM, aunque module exista
  if (typeof module !== 'undefined' && module.exports && typeof window === 'undefined') {
    module.exports = factory();
  } else {
    root.ApexProtocol = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const STATE_CODES = new Set(['si','so','sr','su','sd','ss','sf','gs','gf','gl','gm']);
  const RUN_STATES  = new Set(['sr','su','sd','gs','gf','gl','gm']);
  // Texto de "coche doblado" en la col gap/int, multiidioma. Apex lo emite en el
  // idioma del organizador: tour(fr) lap(en) vuelta(es) giro/giri(it) volta(pt) runde(de).
  const LAPS_BEHIND_RE = /tour|lap|vuelta|giro|giri|volta|runde|tr\b/i;
  // "Vuelta 105" / "Lap 12" (palabra delante del número) en la celda gap/int del
  // LÍDER es su contador de vuelta en curso, no vueltas de retraso. El doblado
  // viene como "2 Vueltas" / "1 Lap" (número delante).
  const LEADER_LAP_RE  = /^\s*(tours?|laps?|vueltas?|giri|giro|volta|runde)\s+\d+/i;
  // Dorsal real: empieza por cifra y solo lleva alfanuméricos (7, 12A). Apex se
  // validaba solo con parseInt: "7<img …>" o "7');…" pasaban enteros y acababan en
  // el HTML del panel y en la BD.
  const DORSAL_RE = /^\d[0-9A-Za-z_-]{0,7}/;
  function safeDorsal(v) { const m = DORSAL_RE.exec(String(v == null ? '' : v).trim()); return m ? m[0] : ''; }
  function isStateCode(v) { return STATE_CODES.has(String(v == null ? '' : v).trim()); }
  const SKIP_NAMES  = new Set(['in','tn','ti','tb','ib','sr','sd','su','si','ss','sf','gf','gl','gm','gs','to','so','sl']);
  // Tokens que nunca son una categoría aunque caigan en su columna: marcas de
  // agrupación visual, kart doblado y demás ruido de la columna de estado.
  const GROUP_MARKS = new Set(['in','sl','tn','ti','tb','ib','to']);
  // Nombres de tipo de columna de Apex. Al reordenar el grid entre mangas, la
  // columna de categoría cambia de sitio y por ella entran fugazmente celdas de
  // otro tipo: se ha visto llegar el propio token 'dr' como valor. Ninguno es
  // una categoría real.
  const DTYPE_TOKENS = new Set([
    'rk','no','dr','llp','blp','gap','int','tlp','lc','pit','otr',
    's1','s2','s3','grp','sta','nat','class','rku','rkb','rkw','rke',
  ]);

  // ¿Parece una categoría real (PRO, AMATEUR, 270, 390…) y no ruido del feed?
  // Rechaza: vacíos, códigos de estado/dibujo, nombres de tipo de columna,
  // valores con pinta de tiempo/gap (29.415, 1:04.500, +12,3) y cadenas largas
  // (un nombre de piloto que se cuele al reordenar el grid — "Moises Morales
  // Gonzalez" son 23; una categoría real cabe de sobra en 16).
  function isValidCategory(v) {
    const s = String(v == null ? '' : v).trim();
    if (!s || s.length > 16) return false;
    if (STATE_CODES.has(s) || GROUP_MARKS.has(s) || DTYPE_TOKENS.has(s)) return false;
    if (/\d[.:,]\d/.test(s)) return false;   // 29.415, 1:04.500, +1,2
    return true;
  }

  // ── notcToHex — color de categoría de la celda del dorsal ──────────────────
  // Apex codifica la categoría de cada kart como el color de su dorsal: la celda
  // `no` lleva la clase `notcNNN`, donde NNN es un entero con el color empaquetado
  // en BGR (convención SMS-Timing). El init trae además `css|notcNNN|...` con el
  // #RRGGBB exacto, pero el número YA es el color, así que se decodifica directo
  // (evita cablear el mapa CSS por los 3 parsers). Verificado contra prestige
  // (24H du LUC 2026): notc255→#FF0000, notc16711680→#0000FF. Devuelve null si no
  // es un color válido (así una carrera monoclase, sin notc, queda con catColor
  // null y el render cae a la paleta decorativa por dorsal de siempre).
  function notcToHex(code) {
    const n = typeof code === 'number' ? code : parseInt(code, 10);
    if (!Number.isFinite(n) || n < 0 || n > 0xFFFFFF) return null;
    const r = n & 0xFF, g = (n >> 8) & 0xFF, b = (n >> 16) & 0xFF;
    const h = x => x.toString(16).padStart(2, '0');
    return ('#' + h(r) + h(g) + h(b)).toUpperCase();
  }

  // ── Tokens de Apex conocidos y deliberadamente NO usados ──────────────────
  // Catalogados al pasar el detector de novedades (2026-07-20). Se documentan
  // aquí para no volver a investigarlos; NINGUNO se implementa:
  //   sl          columna sta, marca de kart lento/doblado. No es estado de
  //               carrera → se ignora (ver _applyCell). Solo visto en Sevilla.
  //   rku         columna sin cabecera con la variación de posiciones respecto
  //               a la parrilla: rkb=N ganadas, rkw=N perdidas, rke=sin cambio.
  //               Verificado (pos + valor con signo = posición de salida, y se
  //               mantiene constante toda la manga). Solo formato competición.
  //   nat         nacionalidad (bandera). NO siempre vacía: algunos crono la
  //               mandan con datos reales (Cronosystem/24H KIP: FRA/POR/ESP/BEL…).
  //               Se mapea en colMap.nat pero ningún consumidor la usa aún.
  //               (La 'class'/categoría, que antes figuraba aquí como vacía, SÍ
  //               se usa hoy: columna Clase PRO-AM vía colMap.class + isValidCategory.)
  //   br*/cr*     tablas laterales de competición: br = mejores por sector,
  //               cr = clasificación acumulada del campeonato. No es resistencia.
  //   s1/s2/s3    tiempos por sector. Se parsean, viajan en el snapshot y,
  //               desde 2026-12-07, onLap los pasa con cada vuelta (9º argumento)
  //               para que el logger los guarde. La app no los muestra.

  // ── Mensajes de dirección de carrera (línea msg|) ──────────────────────────
  // Formato real: `msg|<subtipo>|<texto>`, con el subtipo vacío o 'msgp'.
  // El texto trae sanciones, avisos y la mejor vuelta del evento, en el idioma
  // del circuito (fr/es/it/nl). Los que van dirigidos a un kart empiezan por el
  // dorsal, con cuatro formatos según idioma: N°14 / Nº.49 / Nr.7 / Nr19.
  //
  // El número ES el dorsal de la parrilla, no el rowId ni el transponder:
  // verificado sobre el corpus del VPS (115 mensajes con prefijo, 115 dorsales
  // presentes en su parrilla). El NOMBRE en cambio no es fiable para identificar
  // —en Le Mans el mensaje abrevia el equipo y en worldkarts ni siquiera es un
  // nombre de equipo— así que solo vale para mostrar.
  const MSG_WARNING_RE = /^(Avertissement|Waarschuwing|Ammonizione|Aviso|Advertencia|Warning)(?=\s|[-:]|$)/i;
  const MSG_PENALTY_RE = /^(Pénalité|Penalité|Penalità|Penalizaci[óo]n|Straf|Penalty|SUPPRESSION DU MEILLEUR CHRONO|ANNULATION DU MEILLEUR CHRONO)(?=\s|[-:]|$)/i;
  const MSG_BEST_RE    = /^(Meilleur Tour|Mejor vuelta|Giro migliore|Snelste ronde|Beste ronde|Best lap)\s*:/i;
  const MSG_DORSAL_RE  = /^(?:N°|Nº\.?|Nr\.?)\s?(\d+)\s+(.+?)\s*:\s*(.*)$/;

  // Dorsales que NOMBRA un texto libre de la organización ("Team #14 and # 22",
  // "N° 3"). Exige la marca (#, N°, Nº, Nr) para no tomar por dorsal una hora o
  // un número de vuelta. Sin repetidos, en orden de aparición.
  const MSG_MENTION_RE = /(?:#|N°|Nº\.?|Nr\.?)\s*(\d{1,3})(?!\d)/g;
  function mentionedDorsals(text) {
    const out = [];
    let m;
    MSG_MENTION_RE.lastIndex = 0;
    while ((m = MSG_MENTION_RE.exec(String(text || ''))) !== null)
      if (!out.includes(m[1])) out.push(m[1]);
    return out;
  }

  // Cuerpo `<Tipo> - <motivo> - <castigo>` → { kind, reason, penalty }. El texto
  // manda; `fallback` (subtipo de msg| o etiqueta de com|) es la red por si un
  // circuito escribe la sanción en un idioma que no reconocemos.
  function _classifyBody(body, fallback) {
    let kind = fallback || 'other';
    if (MSG_WARNING_RE.test(body))      kind = 'warning';
    else if (MSG_PENALTY_RE.test(body)) kind = 'penalty';

    // El tipo va delante del primer guión y el castigo detrás del último. El
    // motivo puede llevar sus propios ':' y '-'.
    let rest = body.replace(/^[^-]*-\s*/, '');
    let reason = rest, penalty = null;
    const cut = rest.lastIndexOf(' - ');
    if (cut > 0) {
      reason  = rest.slice(0, cut).trim();
      penalty = rest.slice(cut + 3).trim() || null;
    } else if (/\s-\s*$/.test(rest)) {
      reason = rest.replace(/\s-\s*$/, '').trim();
    }
    return { kind, reason, penalty };
  }

  const MSG_SUBTYPE_KIND = { msgw: 'warning', msgp: 'penalty' };

  // `dorsals` = a quién va el mensaje: el dorsal del prefijo o, en texto libre,
  // todos los que nombra. Vacío = aviso general de la organización.
  function classifyApexMessage(text, subtype) {
    const raw = String(text == null ? '' : text).trim();
    if (!raw) return null;

    const m = MSG_DORSAL_RE.exec(raw);
    if (!m) {
      const dorsals = mentionedDorsals(raw);
      return { kind: MSG_BEST_RE.test(raw) ? 'best' : (MSG_SUBTYPE_KIND[subtype] || 'other'),
               dorsal: dorsals.length === 1 ? dorsals[0] : null, dorsals,
               team: null, reason: raw, penalty: null, text: raw };
    }

    const dorsal = m[1];
    const team   = m[2].trim();
    const { kind, reason, penalty } = _classifyBody(m[3].trim(), MSG_SUBTYPE_KIND[subtype]);

    return { kind, dorsal, dorsals: [dorsal], team, reason, penalty, text: raw };
  }

  // ── Tablón de dirección de carrera (canal com|) ────────────────────────────
  // Además del cronograma de banderas (salida, llegada), la organización escribe
  // aquí sus avisos, y muchos NO salen por msg|: en la 30H de Campillos todos los
  // avisos por dorsal ("Advertencia - Tiempo Pit…") y los generales ("CLEAR VISOR
  // MANDATORY", "Pit Close at 0:30h Remaining") iban solo por este canal.
  //   <p><b>18:13</b><span data-flag="warning"></span><span class="com_no">45</span>Advertencia - …</p>
  //   <p><b>18:32</b><span data-flag="msg_warning"></span>CLEAR VISOR MANDATORY FROM 19:30</p>
  // El dorsal, si la entrada es de un equipo, va en su propio <span class="com_no">.
  const COM_ENTRY_RE = /<p><b>(\d{1,2}:\d{2})<\/b><span data-flag="([a-z_0-9]+)"><\/span>(?:<span class="com_no[^"]*">\s*(\d+)\s*<\/span>)?([^<]*)<\/p>/g;

  // html del tablón → [{clock, flag, dorsal|null, text}], la más reciente primero.
  function parseComBoard(html) {
    const out = [];
    let m;
    COM_ENTRY_RE.lastIndex = 0;
    while ((m = COM_ENTRY_RE.exec(String(html || ''))) !== null)
      out.push({ clock: m[1], flag: m[2], dorsal: m[3] || null, text: m[4].trim() });
    return out;
  }

  // Entrada del tablón → mensaje con la misma forma que classifyApexMessage, o
  // null si es una bandera del cronograma (verde, cuadros…) o va sin texto.
  // Etiquetas: penalty* = sanción · warning / msg_warning / msg_error = aviso ·
  // msg = mensaje sin gravedad.
  function classifyComEntry(entry) {
    if (!entry || !entry.text) return null;
    const flag = entry.flag || '';
    const base = /^penalty/.test(flag) ? 'penalty'
               : (flag === 'warning' || flag === 'msg_warning' || flag === 'msg_error') ? 'warning'
               : /^msg/.test(flag) ? 'other' : null;
    if (!base) return null;
    if (entry.dorsal) {
      const { kind, reason, penalty } = _classifyBody(entry.text, base);
      return { kind, dorsal: entry.dorsal, dorsals: [entry.dorsal], team: null, reason, penalty,
               text: entry.text, clock: entry.clock, source: 'com' };
    }
    const dorsals = mentionedDorsals(entry.text);
    return { kind: base, dorsal: dorsals.length === 1 ? dorsals[0] : null, dorsals, team: null,
             reason: entry.text, penalty: null, text: entry.text, clock: entry.clock, source: 'com' };
  }

  // Apex reenvía el tablón ENTERO en cada cambio y al conectar. El tracker
  // devuelve solo los mensajes que no había visto, del más antiguo al más
  // reciente, con `history: true` los del primer tablón tras conectar (ya
  // estaban publicados: se listan, pero no son una alarma).
  // Una errata corregida por la organización ("Theam"→"Team") cambia el texto
  // pero no añade entradas a ese minuto → no es un aviso nuevo.
  function createComBoardTracker() {
    let _primed = false;
    let _seen = new Set();      // minuto|etiqueta|dorsal|texto
    let _count = {};            // minuto|etiqueta|dorsal → entradas ya emitidas

    function ingest(html) {
      const entries = parseComBoard(html);
      const history = !_primed;
      _primed = true;
      const byPrefix = {};
      for (const e of entries) {
        const prefix = e.clock + '|' + e.flag + '|' + (e.dorsal || '');
        (byPrefix[prefix] = byPrefix[prefix] || []).push(e);
      }
      const fresh = [];
      for (const prefix of Object.keys(byPrefix)) {
        const list = byPrefix[prefix];
        let room = list.length - (_count[prefix] || 0);
        for (let i = list.length - 1; i >= 0; i--) {            // de antigua a reciente
          const key = prefix + '|' + list[i].text;
          if (_seen.has(key)) continue;
          _seen.add(key);
          if (room-- > 0) fresh.push(list[i]);
        }
        _count[prefix] = Math.max(_count[prefix] || 0, list.length);
      }
      // Orden del tablón (reciente primero) → se entrega del más antiguo al más reciente.
      return entries.filter(e => fresh.includes(e)).reverse()
        .map(classifyComEntry).filter(Boolean).map(m => ({ ...m, history }));
    }

    return {
      ingest,
      reset() { _primed = false; _seen = new Set(); _count = {}; },
    };
  }

  // ── Utilidades puras (también exportadas para los wrappers de grid) ────────

  function parseTime(str) {
    if (!str) return null;
    str = str.replace(/[a-zA-Z]/g, '').replace(/\.$/, '').trim();
    if (!str || str.length < 2) return null;
    if (str.includes(':')) {
      const [m, s] = str.split(':');
      const v = parseFloat(m) * 60 + parseFloat(s);
      return isNaN(v) ? null : parseFloat(v.toFixed(3));
    }
    const n = parseFloat(str);
    if (isNaN(n) || n < 1) return null;
    return n > 1000 ? parseFloat((n / 1000).toFixed(3)) : n;
  }

  function parsePitTimer(v) {
    if (!v) return null;
    v = v.replace(/\.$/, '').trim();
    if (v.includes(':')) {
      const [m, s] = v.split(':');
      const secs = parseInt(m) * 60 + parseFloat(s);
      return isNaN(secs) ? null : Math.round(secs);
    }
    const s = parseFloat(v);
    return isNaN(s) ? null : Math.round(s);
  }

  // ── Vuelta imposible (glitch de baliza al entrar/salir de boxes) ───────────
  // Una entrada a pit puede hacer que la baliza cuente un trozo de vuelta como
  // vuelta entera: un tiempo anormalmente corto que, al ser el más bajo, falsea
  // la vuelta rápida. Se descarta esa vuelta.
  // Referencia = la MEJOR vuelta del propio kart (no la mediana): la mediana se
  // contamina con vueltas lentas/paradas y clava falsos positivos, mientras que
  // la mejor refleja el ritmo real y es imposible batirla por un 35%.
  //   · Kart con ritmo (≥3 vueltas): se descarta lo que baje del 65% de su mejor
  //     vuelta (un glitch de pit es 30-55% del ritmo; una vuelta real jamás es
  //     >35% más rápida que la mejor del propio kart → 0 falsos positivos).
  //   · Kart sin ritmo aún (p.ej. su 1ª vuelta): se usa el ritmo de PISTA
  //     (mediana del resto de karts) al 60%. Solo caza glitches groseros.
  function isGlitchLap(hist, t, fieldMedian) {
    if (hist && hist.length >= 3) {
      let best = Infinity;
      for (const l of hist) if (l < best) best = l;
      return t < best * 0.65;
    }
    if (fieldMedian) return t < fieldMedian * 0.60;
    return false;
  }

  // ── Factory ───────────────────────────────────────────────────────────────

  function createParser(callbacks = {}) {
    // Reloj de los pases por meta (lastLapAt). Inyectable: el replay pasa el
    // tiempo del log para que a velocidad ×N los huecos entre karts no encojan.
    const _now = typeof callbacks.now === 'function' ? callbacks.now : () => Date.now();
    let _karts           = {};
    let _colMap          = {};
    let _colByNum        = {};
    let _catCol          = null;   // columna de categoría/cilindrada (si el circuito la manda)
    let _lastGridTime    = 0;      // cuándo pobló karts la última parrilla (ver _maybeNewSessionByTitle)
    let _sessionActive   = false;
    let _sessionFinished = false;
    let _leaderLap       = 0;
    let _lastLapTime     = 0;
    let _title1          = '';
    let _title2          = '';
    let _sessionMode     = '';   // 'p' = practice/clasificación · 'r' = carrera (letra del init|X|)
    let _recentLaps      = [];   // últimas vueltas válidas de la sesión (ritmo de pista, para filtro de glitches)
    let _flag            = null;
    let _gridAfterIdle   = false;// grid llegado tras >10 min sin vueltas (ver setGrid)
    let _gridAfterFinish = false; // llegó una parrilla con la sesión ya terminada: setGrid decide si es un reenvío
    let _gridRows        = null;  // rowIds de la última parrilla (null = aún no ha llegado ninguna)
    let _inSetGrid       = false;
    let _modeAtGrid      = null; // modo de sesión (init|X|) de la última parrilla // bandera del panel de luces: 'green'|'red'|'yellow'|null (lg/lr/ly)
    let _otrIsPit        = false;// la columna otr es cronómetro de PIT (cabecera "Tiempo en PIT"/"Box"),
                                 // no "tiempo en pista" (En piste/Tijd op circuit) — lo fija el grid wrapper
    let _pitDurations    = [];   // duraciones oficiales de paradas completadas (para estimar la obligatoria)
    let _hasStateCol     = false;// el grid trae columna de estado (sta/grp) → el pit se detecta por si/so.
                                 // Sin ella (p.ej. Le Mans 24H OPEN KART: layout no, dr, otr, pit, sin sta),
                                 // si/so nunca llegan y la entrada a box se deriva del crono 'to' de la celda
                                 // otr ("En piste" pasa a cronómetro de parada) + el incremento de Stands.

    // Ritmo de pista: mediana de las últimas vueltas aceptadas de todos los karts.
    // Sirve de referencia cuando un kart aún no tiene vueltas propias suficientes.
    function _fieldMedian() {
      if (_recentLaps.length < 5) return null;
      const s = _recentLaps.slice().sort((a, b) => a - b);
      return s[s.length >> 1];
    }
    // ¿Es la vuelta de salida de boxes (con la parada dentro)? Solo si llega tras
    // un pit-out Y es claramente más lenta que el ritmo del kart (o de la pista):
    // en algunos feeds (Le Mans) la vuelta que sigue al pit-out es una normal.
    function _isPitLap(k, t) {
      if (!k._outLapPending) return false;
      k._outLapPending = false;
      const own = k.lapHistory.slice(-5).sort((a, b) => a - b);   // aún sin la vuelta nueva
      const ref = own.length >= 3 ? own[own.length >> 1] : _fieldMedian();
      return ref ? t > ref * 1.4 : true;
    }
    function _pushRecent(t) {
      _recentLaps.push(t);
      if (_recentLaps.length > 40) _recentLaps.shift();
      _lastLapTime = Date.now();   // señal de actividad (cubre también circuitos solo-llp)
    }

    // Duraciones oficiales de parada (crono otr). La parada OBLIGATORIA es un
    // tiempo fijo que la organización impone → es la moda de las duraciones. Se
    // ignoran las paradas cortas (<20s: glitch de baliza / drive-through) para no
    // contaminar la moda. Se expone la estimación cuando hay ≥2 paradas iguales.
    function _pushPitDuration(sec) {
      _pitDurations.push(sec);
      if (_pitDurations.length > 200) _pitDurations.shift();
    }

    // ── Pit por crono 'to' (feeds SIN columna de estado, p.ej. Le Mans 24H) ──────
    // Idempotentes por transición: entrar solo si no estaba dentro, salir solo si lo
    // estaba. Así el crono de stint (clase 'in' cada minuto) no genera pit-outs falsos.
    function _emitPit(k, type, pitDur) {
      if (!callbacks.onPit) return;
      // La celda de estado/dorsal puede llegar antes que el 'no' en el mismo lote:
      // sin dorsal aún, se pospone el evento (se dispara al fijar 'no'), igual que si/so.
      if (!k.dorsal) { k._pendingPitEvent = { type, standsCount: k.standsCount, time: Date.now(), pitDur }; return; }
      // Mismo contrato que si/so: 'in' con 4 args (sin duración), 'out' con 5 (incluye pitDur).
      if (pitDur === undefined) callbacks.onPit(k.dorsal, type, k.standsCount, Date.now());
      else                      callbacks.onPit(k.dorsal, type, k.standsCount, Date.now(), pitDur);
    }
    function _enterPitTimer(k) {
      k.pit = true; k._pitTimerActive = true;
      if (k.pitState === 'in') return;              // ya dentro → solo mantener
      k.pitState = 'in'; k._pitInTime = Date.now(); k._lapInvalid = true;
      k._otrPeak = null; k._otrTimer = null;
      _emitPit(k, 'in');
    }
    function _exitPitTimer(k) {
      if (k.pitState !== 'in') return;              // no estaba dentro → nada
      const pitDur = (k._otrPeak != null && k._otrPeak > 0) ? k._otrPeak : null;
      if (pitDur != null) { k.lastPitDuration = pitDur; _pushPitDuration(pitDur); }
      k.pit = false; k.pitState = 'out'; k.pitS = 0; k._pitTimerActive = false;
      k._pitInTime = null; k._otrTimer = null;
      k._outLapPending = true;
      _emitPit(k, 'out', pitDur);
    }
    // El otr mide el tiempo TRANSCURRIDO en boxes → siempre es obligatoria +
    // reacción del piloto al salir (~1-2s), nunca por debajo (salir antes = sanción).
    // Ej. real: Los Santos obligatoria 180s → otr llega a 3:00 y el piloto sale a 3:01
    // (medido 181). La obligatoria es un valor redondo, así que se agrupa cada parada
    // al múltiplo de 5s inferior y se toma la moda → recupera 180/120 (no 181/121).
    function _mandatoryPitSec() {
      const counts = new Map();
      let best = null, bestN = 1;
      for (const d of _pitDurations) {
        if (d < 20) continue;
        const key = Math.floor(d / 5) * 5;
        const n = (counts.get(key) || 0) + 1;
        counts.set(key, n);
        if (n > bestN) { bestN = n; best = key; }
      }
      return bestN >= 2 ? best : null;
    }

    // Cierra la sesión en curso y avisa. La parrilla saliente ES la clasificación
    // final: se captura ANTES de limpiar para que el consumidor pueda persistirla
    // (el logger guarda con ella el snapshot); si no, solo vería el estado vaciado.
    function _startNewSession() {
      const _saliente = callbacks.onNewSession ? getState() : null;
      _karts = {}; _leaderLap = 0; _sessionFinished = false; _lastLapTime = 0; _recentLaps = []; _pitDurations = []; _flag = null;
      if (callbacks.onNewSession) callbacks.onNewSession(_saliente);
    }

    function _kart(rowId) {
      // Fila que la parrilla no trae: Apex está mandando celdas de inscritos que
      // añadió después del último init (Cabanillas, SAMUR-CNP 2026: el logger
      // conectó 21 min antes y la sesión arrancó sin reenviar la parrilla). Sin
      // su fila no hay dorsal ni nombre; se avisa para que el consumidor pida una
      // parrilla fresca (reconectando) en vez de grabar el identificador de fila.
      const _desconocida = !_karts[rowId] && _gridRows && !_inSetGrid && !_gridRows.has(rowId);
      if (!_karts[rowId]) _karts[rowId] = {
        _rowId: rowId, lapHistory: [], state: 'sr', tours: 0,
        pit: false, pitState: null, pitS: 0, pitDuration: 0,
        standsCount: 0, _lapInvalid: false, checkered: false,
        _lapFlash: 0, _pitInTime: null, _pitTimerActive: false,
        _lapFromFlash: undefined, _lapFromFlashTs: 0,
        _pilotName: undefined, // solo se actualiza con nombres que llevan [X:XX] (carreras por equipos)
        _pendingPitEvent: undefined, // si/so llegó antes que el dorsal — se dispara al fijarlo
        _otrTimer: null, _otrPeak: null, lastPitDuration: null, // crono de pit oficial (col otr, ver _otrIsPit)
        lastLapKind: null, bestOverall: false, // color de vuelta Apex: 'purple'|'green'|null / mejor absoluta
      };
      if (_desconocida && callbacks.onUnknownRow) callbacks.onUnknownRow(rowId);   // una vez: el kart ya existe
      return _karts[rowId];
    }

    // Tiempo oficial del piloto. En las resistencias por equipos Apex manda la
    // celda del nombre como "NOMBRE [h:mm]": son los minutos ACUMULADOS en pista
    // de ese piloto en la sesión — sigue entre stints y no cuenta el box
    // (verificado en la 7H de Los Santos y la 24H de KIP). Un cambio de nombre
    // es un relevo.
    function _setDriver(k, raw) {
      const m = /^(.*?)\s*\[(\d+):(\d{2})\]$/.exec((raw || '').trim());
      if (!m || !m[1].trim()) return;
      const name = m[1].trim();
      const prev = k.driver, prevMin = k.driverMin;
      k.driver = name;
      k.driverMin = parseInt(m[2]) * 60 + parseInt(m[3]);
      (k._drivers || (k._drivers = new Map())).set(name, k.driverMin);
      if (prev && prev !== name && callbacks.onDriverChange && k.dorsal)
        callbacks.onDriverChange(k.dorsal, prev, name, _now(), prevMin, k.driverMin);
    }

    // Señal de nueva sesión: cambio del título de sesión de Apex (title1/title2),
    // que suele llegar ANTES del grid. PERO el título PARPADEA: algunos feeds lo
    // cambian y lo revierten en segundos durante una carrera en marcha (visto en
    // Los Santos: IRONMAN→ENTRENOS→IRONMAN en 14s). Un parpadeo así NO puede borrar
    // una carrera en vivo (perderíamos historial, stints, paradas a mitad de carrera).
    // Regla: solo se acepta el borrado por título si la sesión anterior YA terminó
    // (bandera a cuadros) o lleva ≥60s sin vueltas. Si hay vueltas fluyendo y sin
    // bandera, es un parpadeo (o una inyección en el feed) y se ignora — la detección
    // por grid (solapamiento de dorsales / inactividad >10min) cazará una sesión
    // nueva real cuando llegue su parrilla.
    // El guard de karts>0 evita disparar dos veces en el mismo init (title1 y title2
    // juntos) y en la primera conexión.
    function _maybeNewSessionByTitle() {
      if (!(_sessionActive && Object.keys(_karts).length > 0)) return;
      // Una parrilla recién recibida ES la sesión nueva, y es la fuente autoritativa
      // de los dorsales. Apex manda a veces el title1 de la carrera DESPUÉS del
      // init|r|+grid| (40s en la COPA PISTON 2026), cuando todavía no ha rodado
      // ninguna vuelta: sin este guard, ese título borraba los karts que el grid
      // acababa de poblar y la carrera entera se grababa con el rowId (nº de
      // transponder) como dorsal — sesión 1075, 4735 vueltas corruptas.
      // Una sesión nueva de verdad trae SIEMPRE su propio grid, y la detección por
      // grid (solapamiento de dorsales / inactividad) ya la caza.
      // Excepción: con bandera a cuadros ya dada, el título nuevo SÍ abre sesión
      // (misma escapatoria que usa el guard anti-parpadeo de abajo).
      if (!_sessionFinished && _lastGridTime && Date.now() - _lastGridTime < 120000) return;
      // Sin ninguna vuelta desde la última parrilla no hay historial que perder:
      // el título que llega tarde (aunque sea pasados los 120 s, con los karts aún
      // en parrilla) solo se actualiza. Borrar aquí dejaba la carrera entera con el
      // rowId (transponder) como dorsal, porque la celda 'no' no se reenvía.
      if (!_sessionFinished && _lastGridTime && !(_lastLapTime > _lastGridTime)) return;
      const lapFlowing = _lastLapTime && (Date.now() - _lastLapTime) < 60000;
      if (lapFlowing && !_sessionFinished) return;   // parpadeo/inyección → no borrar
      _startNewSession();
    }

    function _applyCell(k, col, type, val) {
      const dtype = _colByNum[col] || '';
      const v = (val !== undefined && val !== '') ? val : type;

      // ── Categoría / cilindrada ────────────────────────────────────────
      // Solo la columna identificada en la cabecera del grid, y solo un valor
      // que parezca una categoría real. Primer valor válido gana: la clase de
      // un kart no cambia dentro del evento, así que una vez fijada no se
      // sobrescribe — eso descarta los parpadeos al reordenar el grid.
      if (_catCol && col === _catCol) {
        if (!k.category) { const c = (v || '').trim(); if (isValidCategory(c)) k.category = c; }
        return;
      }

      // ── Estado ────────────────────────────────────────────────────────
      const isStateCol  = dtype === 'grp' || dtype === 'sta';
      const isStateCode = !dtype && STATE_CODES.has(type);
      if (isStateCol || isStateCode) {
        if (type === 'in') return;
        // Solo códigos catalogados pueden cambiar el estado. Apex mete en esta
        // columna tokens que no son estado de carrera (p.ej. 'sl' en Sevilla,
        // marca de kart lento/doblado): asignarlos dejaba a k.state en un valor
        // que ningún sitio reconoce y, como la salida de boxes solo se limpia
        // con 'sr'/'su', el kart se quedaba marcado en pit indefinidamente.
        if (!STATE_CODES.has(type)) { k._unknownState = type; return; }
        k.state = type;
        if (type === 'ss') {
          k._lapInvalid = true;
        } else if (RUN_STATES.has(type)) {
          k._lapInvalid = false;
        }
        if (type === 'si') {
          k.pit = true; k.pitState = 'in'; k._pitInTime = Date.now(); k._lapInvalid = true;
          k._otrPeak = null; k._otrTimer = null;   // arranca el crono oficial de esta parada
          if (callbacks.onPit) {
            // La celda de estado puede llegar antes que la del dorsal en el mismo lote de
            // diffs (orden por número de columna) — sin dorsal aún no hay a quién avisar,
            // así que se pospone el evento en vez de perderlo (se dispara al fijar 'no').
            if (k.dorsal) callbacks.onPit(k.dorsal, 'in', k.standsCount, Date.now());
            else k._pendingPitEvent = { type: 'in', standsCount: k.standsCount, time: Date.now() };
          }
        } else if (type === 'so') {
          k.pit = true; k.pitState = 'out'; k.pitS = 0; k._pitTimerActive = false; k._pitInTime = null;
          k._lapInvalid = true;
          k._outLapPending = true;   // la próxima vuelta registrada lleva la parada dentro
          // Duración oficial de la parada = pico del crono otr durante el si→so.
          const pitDur = (_otrIsPit && k._otrPeak != null && k._otrPeak > 0) ? k._otrPeak : null;
          if (pitDur != null) { k.lastPitDuration = pitDur; _pushPitDuration(pitDur); }
          k._otrTimer = null;
          if (callbacks.onPit) {
            if (k.dorsal) callbacks.onPit(k.dorsal, 'out', k.standsCount, Date.now(), pitDur);
            else k._pendingPitEvent = { type: 'out', standsCount: k.standsCount, time: Date.now(), pitDur };
          }
        } else if (type === 'sr' || type === 'su' || type === 'sd') {
          // 'sd' también es rodando: tras el 'so' Apex manda 'sd' en más de la mitad
          // de las paradas y el kart seguía "en boxes" ~50 s ya en pista.
          if (!k._pitTimerActive) k.pit = false;
          k.pitState = null; k._pitInTime = null;
        }
        if (type === 'sf') k.checkered = true;
        return;
      }

      // ── Posición ──────────────────────────────────────────────────────
      if (dtype === 'rk') {
        const p = parseInt(v);
        if (!isNaN(p) && p > 0) {
          if (k.pos && k.pos !== p) k._posChange = { from: k.pos, to: p, delta: k.pos - p, time: Date.now() };
          k.pos = p;
        }
        return;
      }

      // ── Dorsal ────────────────────────────────────────────────────────
      if (dtype === 'no') {
        const d = safeDorsal(v);
        if (d) {
          k.dorsal = d;
          if (k._pendingPitEvent && callbacks.onPit) {
            const pe = k._pendingPitEvent;
            callbacks.onPit(k.dorsal, pe.type, pe.standsCount, pe.time, pe.pitDur);
          }
          k._pendingPitEvent = undefined;
        }
        return;
      }

      // ── Nombre ────────────────────────────────────────────────────────
      if (dtype === 'dr') {
        const n = (v || '').trim();
        // Rechaza solo valores puramente numéricos (dorsales) o de tiempo, no
        // nombres que empiezan por dígito ("24H Racing", "1000 Millas") — antes
        // isNaN(parseInt) los descartaba y ese equipo se quedaba sin nombre.
        if (n && n.length > 1 && !/^\d+(\.\d+)?$/.test(n) && !/^\d{1,2}:\d{2}/.test(n) && !SKIP_NAMES.has(n)) {
          const pm = n.match(/^(.*?)\s*\[\d+:\d+\]$/);
          if (pm) {
            _setDriver(k, n);
            // Nombre con brackets = piloto confirmado (carreras por equipos)
            k.name = pm[1].trim();
            k._pilotName = pm[1].trim();
          } else {
            // Sin brackets = nombre de equipo (o piloto en carrera individual)
            k.teamName = n;
            if (!k._pilotName) k.name = n; // no sobreescribir si ya hay piloto confirmado
          }
        }
        return;
      }

      // ── Sectores ──────────────────────────────────────────────────────
      // Apex vacía S2 y S3 al empezar la vuelta siguiente (celda sin valor): se
      // borran también aquí, para no colgar a una vuelta los sectores de otra.
      if (dtype === 's1' || dtype === 's2' || dtype === 's3') {
        if (v === '') { k[dtype] = undefined; return; }
        const x = parseFloat(v); if (!isNaN(x) && x > 0 && x < 120) k[dtype] = x;
        return;
      }

      // ── Nombre vía drteam (algunos circuitos usan tipo 'drteam' en col llp) ──
      if (type === 'drteam') {
        const n = (val || '').trim();
        if (n && n.length > 1 && !/^\d+(\.\d+)?$/.test(n) && !/^\d{1,2}:\d{2}/.test(n) && !SKIP_NAMES.has(n)) {
          const pm = n.match(/^(.*?)\s*\[\d+:\d+\]$/);
          if (pm) {
            _setDriver(k, n);
            k.name = pm[1].trim();
            k._pilotName = pm[1].trim();
          } else {
            k.teamName = n;
            if (!k._pilotName) k.name = n;
          }
        }
        return;
      }

      // ── Última vuelta ─────────────────────────────────────────────────
      if (dtype === 'llp') {
        // Token de color de Apex (validado con datos: tb=97% mejor absoluta,
        // ti=97% mejor personal, tn=normal). Se guarda aunque no venga tiempo
        // nuevo (Apex puede mandar solo el cambio de color).
        if (type === 'tb') k.lastLapKind = 'purple';
        else if (type === 'ti') k.lastLapKind = 'green';
        else if (type === 'tn') k.lastLapKind = null;
        const t = parseTime(v);
        if (t && t >= 20 && t < 300) {
          if (!k._lapInvalid && !isGlitchLap(k.lapHistory, t, _fieldMedian())) {
            const flashAge = k._lapFromFlashTs ? Date.now() - k._lapFromFlashTs : Infinity;
            // La misma celda llp reenviada (cambio de color ti→tb, o corrección del
            // tiempo) NO es otra vuelta. Solo es reenvío si el kart NO ha pasado por
            // meta desde la última vuelta registrada (_passCount, contado al inicio
            // del lote: el llp llega antes que su |*|) y además es inmediato. El
            // tiempo solo no basta: hay circuitos (rkc) que entregan pases acumulados
            // a ráfagas, con dos vueltas reales del mismo kart a 600 ms.
            const sinceLast = k._lastLapAt ? _now() - k._lastLapAt : Infinity;
            const newPass = (k._passCount || 0) !== (k._passCountAtLap || 0);
            // Reenvío = mismo tiempo (recoloreo) o corrección pequeña (≤0,5 s). Un
            // valor muy distinto (p.ej. la vuelta de parada de 3:18 tras una normal)
            // no es una corrección: se trata como antes, como vuelta nueva.
            // Apex también vacía la celda en el si (joker lap de Sevilla) y repone el
            // mismo tiempo tras el so, más de 60 s después: sin pase, sigue siendo reenvío.
            const restored = k._llpCleared && t === k.lastLap;
            const resend = k.lapHistory.length && !newPass
              && (restored || (sinceLast < Math.min(t * 500, 20000) && Math.abs(t - k.lastLap) <= 0.5));
            if (resend) {
              if (t !== k.lastLap) {   // corrección: sustituye, sin contar otra vuelta
                k.lapHistory[k.lapHistory.length - 1] = t;
                k.lastLap = t;
                k.bestLap = Math.min(...k.lapHistory.filter(x => x >= 20 && x < 300));
              }
            } else if (k._lapFromFlash !== undefined && flashAge < 5000 && k.lapHistory.length) {
              // Refinamiento: llp llegó poco después de |*| (misma vuelta)
              k.lapHistory[k.lapHistory.length - 1] = t;
              k.lastLap = t;
              if (!k.bestLap || t < k.bestLap) k.bestLap = t;
            } else {
              // Vuelta nueva (sin |*| previo, o llp tardío)
              k._passCountAtLap = k._passCount || 0;
              // Vuelta de salida de boxes (lleva la parada dentro): se registra
              // —el contador de vueltas debe cuadrar con Apex— pero marcada, para
              // que no entre en medias ni ritmos (PARSER-10).
              const isPitLap = _isPitLap(k, t);
              k.lastLap = t;
              k._lastLapAt = _now(); k.lapHistory.push(t); _pushRecent(t);
              if (k.lapHistory.length > 1500) { k.lapHistory.shift(); k._lapDropped = (k._lapDropped || 0) + 1; }
              if (!k.bestLap || t < k.bestLap) k.bestLap = t;
              if (callbacks.onLap && k.dorsal)
                callbacks.onLap(k.dorsal, k._pilotName || k.name, k._pilotName ? (k.teamName || null) : null, Math.round(t * 1000), _lapTotal(k), Date.now(), k.category || null, isPitLap, _lapSectors(k, Math.round(t * 1000)));
            }
          }
          k._lapInvalid = false;
          k._lapFromFlash  = undefined;
          k._lapFromFlashTs = 0;
          k._llpCleared = false;
        } else if (v === '') {
          k._llpCleared = true;
        }
        return;
      }

      // ── Mejor vuelta ──────────────────────────────────────────────────
      if (dtype === 'blp') {
        // tb en la columna de mejor vuelta = este kart TIENE la mejor absoluta
        // de la sesión (morada persistente); ib/in = solo su mejor personal.
        if (type === 'tb') k.bestOverall = true;
        else if (type === 'ib' || type === 'in') k.bestOverall = false;
        const t = parseTime(v);
        if (t && t >= 20 && t < 300 && !isGlitchLap(k.lapHistory, t, _fieldMedian()) && (!k.bestLap || t < k.bestLap)) k.bestLap = t;
        return;
      }

      // ── Gap ───────────────────────────────────────────────────────────
      if (dtype === 'gap') {
        const vRaw = v || '';
        if (LEADER_LAP_RE.test(vRaw)) { k.gap = ''; return; }
        if (LAPS_BEHIND_RE.test(vRaw)) {
          const n = parseInt(vRaw.replace(/[^\d]/g, ''));
          k.gap = !isNaN(n) && n > 0 ? '+' + n + 'v' : '';
          return;
        }
        const raw = vRaw.replace(/[a-zA-Z]/g, '').trim();
        if (!raw) { k.gap = ''; return; }
        const t = raw.includes(':')
          ? parseFloat(raw.split(':')[0]) * 60 + parseFloat(raw.split(':')[1])
          : parseFloat(raw);
        if (!isNaN(t) && t >= 0) k.gap = t > 0 ? '+' + t.toFixed(3) : '';
        return;
      }

      // ── Intervalo ─────────────────────────────────────────────────────
      if (dtype === 'int') {
        const vRaw = v || '';
        if (LEADER_LAP_RE.test(vRaw)) { k.interval = ''; return; }
        if (LAPS_BEHIND_RE.test(vRaw)) {
          const n = parseInt(vRaw.replace(/[^\d]/g, ''));
          k.interval = !isNaN(n) && n > 0 ? '+' + n + 'v' : '';
          return;
        }
        const raw = vRaw.replace(/[a-zA-Z]/g, '').trim();
        if (!raw) { k.interval = ''; return; }
        const t = raw.includes(':')
          ? parseFloat(raw.split(':')[0]) * 60 + parseFloat(raw.split(':')[1])
          : parseFloat(raw);
        if (!isNaN(t) && t >= 0) k.interval = t > 0 ? '+' + t.toFixed(3) : '';
        return;
      }

      // ── Vueltas ───────────────────────────────────────────────────────
      if (dtype === 'tlp' || dtype === 'lc') {
        const n = parseInt(v);
        if (!isNaN(n) && n > 0) k.tours = n;
        return;
      }

      // ── Pit stops ─────────────────────────────────────────────────────
      if (dtype === 'pit') {
        if (type === 'to') {
          const s = parsePitTimer(v);
          if (s !== null) { k.pitS = s; k.pit = true; k._pitTimerActive = true; }
        } else if (type === 'in') {
          k._pitTimerActive = false;
          // Solo se limpia el pit por estado si el feed TIENE columna de estado (sr/su
          // reales). Sin ella, k.state queda en su 'sr' por defecto y este incremento de
          // Stands borraría el pit que el crono 'to' de otr acaba de marcar (Le Mans 24H).
          if (_hasStateCol && (k.state === 'sr' || k.state === 'su' || k.state === 'sd')) k.pit = false;
          const n = parseInt(v);
          if (!isNaN(n) && n > 0) k.standsCount = n;
        }
        return;
      }

      // ── Crono de pit oficial (columna otr con cabecera de PIT) ─────────
      // La misma columna otr es "tiempo en pista" en otros circuitos (En piste /
      // Tijd op circuit) → solo se interpreta como crono de pit si el grid la
      // marcó así (_otrIsPit). Cuenta hacia arriba mientras el kart está en boxes;
      // su pico entre si→so = la duración oficial de la parada (validado con datos
      // reales: Los Santos 181s, Ariza 151s, coincidencia sub-segundo con si→so).
      if (dtype === 'otr') {
        // Feeds SIN columna de estado (si/so nunca llegan): la clase 'to' de la celda otr
        // es un crono de parada corriendo = el kart está en boxes (aunque la cabecera diga
        // "En piste": la clase es la señal física, no el texto). La transición 'to'↔'in' es
        // la ÚNICA marca de entrada/salida de box. Los circuitos con _otrIsPit mandan el
        // crono con clase 'in' (cabecera "Tiempo en PIT"), no 'to' — esos van por si/so.
        if (!_hasStateCol) {
          if (type === 'to')      _enterPitTimer(k);
          else if (type === 'in') _exitPitTimer(k);
        }
        // Crono de pit oficial → pico = duración de la parada. Activo si el grid marcó la
        // columna como PIT (_otrIsPit, cualquier clase) o si ya sabemos que está en boxes
        // por el crono 'to' (feed sin estado). El pico solo acumula con el kart en pit.
        if (_otrIsPit || (!_hasStateCol && k.pit)) {
          const s = parsePitTimer(v);
          if (s !== null && s >= 0 && s < 3600) {
            k._otrTimer = s;
            if (k.pit && (k._otrPeak == null || s > k._otrPeak)) k._otrPeak = s;
          }
        }
        return;
      }

      // ── Sin dtype mapeado ─────────────────────────────────────────────
      // Solo sin parrilla (colMap perdido en una reconexión). Con parrilla, una columna
      // sin tipo no es el crono de pit: "Tempo Pit" (Misanino, cronosystem2, worldkarts)
      // trae con clase 'to' la duración ya cerrada tras el 'so', y leerla aquí dejaba
      // a cada kart en pit para siempre porque _pitTimerActive impide que 'sr' lo limpie.
      if (type === 'to' && !Object.keys(_colByNum).length) {
        const s = parsePitTimer((val !== undefined && val !== '') ? val : type);
        if (s !== null) { k.pitS = s; k.pit = true; k._pitTimerActive = true; }
        return;
      }
      if (type === 'sf') { k.checkered = true; return; }
    }

    function _parseLine(line) {
      // ── TIPO DE SESIÓN: init|p| (clasi) / init|r| (carrera) ───────────
      // Apex manda esta línea de primera en cada init, antes del grid. La
      // letra p/r discrimina la fase sin depender de la elección manual.
      if (line.startsWith('init|')) {
        _sessionMode = line.split('|')[1] || '';
        if (callbacks.onMode) callbacks.onMode(_sessionMode);
        return true;
      }

      // ── VUELTA COMPLETA: r1|*|67234|24403 ────────────────────────────
      const lapM = line.match(/^(r\d+)\|\*\|(\d+)\|(\d*)$/);
      if (lapM) {
        const k  = _kart(lapM[1]);
        const ms = parseInt(lapM[2]);
        if (ms >= 20000 && ms < 300000) {
          _lastLapTime = Date.now();
          k._lapFlash  = Date.now();
          if (!k._lapInvalid) {
            const t = parseFloat((ms / 1000).toFixed(3));
            if (!_colMap.llp && !isGlitchLap(k.lapHistory, t, _fieldMedian())) {
              // Sin columna llp → |*| es la fuente de verdad de tiempos
              const lastH = k.lapHistory[k.lapHistory.length - 1];
              if (lastH === undefined || Math.abs(lastH - t) > 0.05) {
                const isPitLap = _isPitLap(k, t);
                k.lastLap = t;
                k._lastLapAt = _now(); k.lapHistory.push(t); _pushRecent(t);
                if (k.lapHistory.length > 1500) { k.lapHistory.shift(); k._lapDropped = (k._lapDropped || 0) + 1; }
                if (!k.bestLap || t < k.bestLap) k.bestLap = t;
                if (callbacks.onLap && k.dorsal)
                  callbacks.onLap(k.dorsal, k._pilotName || k.name, k._pilotName ? (k.teamName || null) : null, ms, _lapTotal(k), Date.now(), k.category || null, isPitLap, _lapSectors(k, ms));
              }
              // Anti-dedup solo cuando |*| empujó: si llp llega después refina esa entrada
              // Con colMap.llp, |*| no empuja → llp siempre crea entrada nueva (no hay nada que refinar)
              k._lapFromFlash   = t;
              k._lapFromFlashTs = Date.now();
            }
          }
          k._lapInvalid = false;
          const s1 = parseInt(lapM[3]);
          if (!isNaN(s1) && s1 > 0 && _colMap.s1) k.s1Ms = s1;
        }
        return true;
      }

      // ── VUELTA ANULADA ────────────────────────────────────────────────
      if (line.match(/^r\d+\|\*(in|out)\|0$/)) {
        _kart(line.split('|')[0])._lapInvalid = true;
        return true;
      }
      if (line.match(/^r\d+\|\*\|\|$/)) return true;

      // ── SECTOR PARCIAL ────────────────────────────────────────────────
      if (line.match(/^r\d+\|\*i\d+\|/)) return true;

      // ── POSICIÓN DIRECTA: r1|#|5 ──────────────────────────────────────
      const posM = line.match(/^(r\d+)\|#\|(\d+)$/);
      if (posM) {
        const p = parseInt(posM[2]);
        if (p > 0) {
          const k = _kart(posM[1]);
          if (k.pos && k.pos !== p) k._posChange = { from: k.pos, to: p, delta: k.pos - p, time: Date.now() };
          k.pos = p;
        }
        return true;
      }

      // ── GRID ──────────────────────────────────────────────────────────
      if (line.startsWith('grid|')) {
        const inactiveTooLong = _lastLapTime && (Date.now() - _lastLapTime) > 600000;
        // Con la sesión terminada la parrilla suele ser la sesión siguiente... o la
        // misma, reenviada con el resultado final (tras un init|n| o al reconectar).
        // Lo decide setGrid, que ya ve la parrilla entrante.
        if (_sessionActive && _sessionFinished) _gridAfterFinish = true;
        // Tras >10 min sin vueltas la parrilla puede ser una sesión nueva... o la
        // misma carrera reenviada al reconectar (bandera roja larga, feed caído,
        // pestaña dormida). Lo decide setGrid, que ya ve la parrilla entrante:
        // solo es nueva si cambian los inscritos o el modo (init|p|→init|r|).
        else if (_sessionActive && inactiveTooLong) _gridAfterIdle = true;
        _sessionActive = true;
        if (callbacks.onGrid) callbacks.onGrid(line.substring(5));
        // Nadie llamó a setGrid (parrilla vacía o ilegible): se mantiene lo de siempre.
        if (_gridAfterFinish) { _gridAfterFinish = false; _startNewSession(); }
        return true;
      }

      // ── COUNTDOWN ─────────────────────────────────────────────────────
      if (line.startsWith('dyn1|countdown|')) {
        const ms = parseInt(line.split('|')[2]) || null;
        if (ms !== null && callbacks.onCountdown) callbacks.onCountdown(ms, 'countdown');
        return true;
      }
      if (line.startsWith('dyn1|count|')) {
        const ms = parseInt(line.split('|')[2]) || null;
        if (ms !== null && callbacks.onCountdown) callbacks.onCountdown(ms, 'count');
        return true;
      }

      // ── TEXTO DYN1 ────────────────────────────────────────────────────
      if (line.startsWith('dyn1|text|')) {
        const txt = line.substring(10).trim();
        const lm  = txt.match(/(?:Lap|Vuelta)\s+(\d+)\/(\d+)/i);
        if (lm) _leaderLap = parseInt(lm[1]);
        if (!txt && callbacks.onCountdown) callbacks.onCountdown(null, 'stop');
        return true;
      }

      // ── PANEL DE LUCES: cuadros (lf) / verde (lg) / roja (lr) / amarilla (ly) ──
      // El panel emite roja también como estado de reposo ENTRE sesiones (visto
      // en la auditoría: 82% de las rojas caen sin carrera). Por eso el parser
      // solo surface la bandera cruda + si hay carrera activa; la decisión de
      // "carrera detenida/reanudada" la toma createFlagTracker con ese contexto.
      if (line.startsWith('light|')) {
        const code = line.substring(6, 8);
        if (code === 'lf') {
          _sessionFinished = true;
          if (callbacks.onSessionEnd) callbacks.onSessionEnd();
          return true;
        }
        const flag = code === 'lr' ? 'red' : code === 'lg' ? 'green' : code === 'ly' ? 'yellow' : null;
        if (flag) {
          _flag = flag;
          if (callbacks.onFlag) {
            const raceActive = _sessionActive && !_sessionFinished &&
                               !!_lastLapTime && (Date.now() - _lastLapTime) < 90000;
            callbacks.onFlag(flag, { raceActive });
          }
        }
        return true;
      }

      // ── TÍTULOS DE SESIÓN ─────────────────────────────────────────────
      if (line.startsWith('title1|')) {
        const v = line.split('|')[2] || '';
        if (v && v !== _title1) {
          _maybeNewSessionByTitle();
          _title1 = v;
          const t = [_title1, _title2].filter(Boolean).join(' · ');
          if (callbacks.onTitle) callbacks.onTitle(t);
        }
        return true;
      }
      if (line.startsWith('title2|')) {
        const v = line.split('|')[2] || '';
        if (v && v !== _title2) {
          _maybeNewSessionByTitle();
          _title2 = v;
          const t = [_title1, _title2].filter(Boolean).join(' · ');
          if (callbacks.onTitle) callbacks.onTitle(t);
        }
        return true;
      }

      // ── MENSAJES DE DIRECCIÓN DE CARRERA ──────────────────────────────
      if (line.startsWith('msg|')) {
        if (callbacks.onMessage) {
          const cut  = line.indexOf('|', 4);
          const info = classifyApexMessage(line.substring(cut + 1), line.substring(4, cut));
          if (info) callbacks.onMessage(info);
        }
        return true;
      }

      // ── COMENTARIOS ───────────────────────────────────────────────────
      if (line.startsWith('com|')) {
        // El tablón se entrega también vacío: así quien lo sigue sabe que el
        // primer aviso que llegue después es en vivo y no historial.
        if (callbacks.onComBoard) callbacks.onComBoard(line.substring(line.indexOf('|', 4) + 1));
        if (callbacks.onComment) {
          const html = line.substring(line.indexOf('|', 4) + 1);
          if (html && html.trim() && html !== '<p></p>' && html.length > 5)
            callbacks.onComment(html);
        }
        return true;
      }

      // ── CELDA CON VALOR: r1c6|ti|1:04.893 ────────────────────────────
      const cellM = line.match(/^(r\d+)(c\d+)\|([^|]*)\|(.*)/);
      if (cellM) { _applyCell(_kart(cellM[1]), cellM[2], cellM[3], cellM[4]); return true; }

      // ── CELDA SIN VALOR: r1c6|ti ──────────────────────────────────────
      const cellM2 = line.match(/^(r\d+)(c\d+)\|([^|]*)$/);
      if (cellM2) { _applyCell(_kart(cellM2[1]), cellM2[2], cellM2[3], ''); return true; }

      return false;
    }

    // Vueltas contadas a este kart en la sesión. lapHistory se recorta a 1500, así
    // que su longitud deja de crecer en las carreras largas (26H Alcanede, 1817
    // vueltas): contar con ella paraba el nº de vuelta, `tours` y el contador con
    // el que el panel fusiona el historial, que dejaba de recibir vueltas nuevas.
    function _lapTotal(k) { return (k._lapDropped || 0) + (k.lapHistory || []).length; }
    // Sectores de la vuelta que se acaba de cerrar, en ms, o null. Apex manda el
    // S3 en el mismo paquete que la vuelta y justo antes, así que al cerrarla los
    // tres son de esa vuelta; aun así solo se dan si suman el tiempo de vuelta
    // (±50 ms): un sector que no llegó o uno de la vuelta anterior no cuadra.
    function _lapSectors(k, lapMs) {
      const s = [k.s1, k.s2, k.s3].map(x => (x > 0 ? Math.round(x * 1000) : null));
      if (s.some(x => x == null) || !(lapMs > 0)) return null;
      if (Math.abs(s[0] + s[1] + s[2] - lapMs) > 50) return null;
      return { s1: s[0], s2: s[1], s3: s[2] };
    }

    function getState() {
      const now = Date.now();
      const equipos = Object.values(_karts)
        .filter(k => k.dorsal || k._rowId)
        .map(k => {
          // El data-id de fila de Apex es un ID interno (nº de transponder en
          // competición), NO el dorsal. Solo es fiable como dorsal si el grid mapeó
          // la columna 'no' (donde vive el dorsal real). Sin 'no' mapeado (grid
          // perdido en una reconexión) NO se inventa dorsal desde el rowId, o se
          // grabarían transponders de 4 cifras como dorsal (bug COPA PISTON, sesión 1075).
          if (!k.dorsal && _colMap.no) k.dorsal = k._rowId.replace('r', '');
          return {
            dorsal: k.dorsal, name: k.name || `#${k.dorsal}`, teamName: k.teamName || null,
            category: k.category || null,
            catColor: k.catColor || null, // color de categoría de Apex (dorsal), null si monoclase
            pos: k.pos || 99, lastLap: k.lastLap || null, bestLap: k.bestLap || null,
            lastLapAt: k._lastLapAt || 0, // instante del último pase (rebufo, en-traffic.js)
            lapHistory: k.lapHistory || [], lapTotal: _lapTotal(k), gap: k.gap || '', interval: k.interval || '',
            pit: !!k.pit, pitState: k.pitState || null,
            // pitS = segundos en boxes. Preferir el crono oficial de Apex (otr) si
            // está en pit y disponible; si no, el inferido por pit dtype o por si→so.
            pitS: (_otrIsPit && k.pit && k._otrTimer != null) ? k._otrTimer
                  : k._pitTimerActive ? k.pitS
                  : (k.pit && k._pitInTime ? Math.round((now - k._pitInTime) / 1000) : k.pitS || 0),
            pitDuration: k.pitDuration || 0,
            lastPitDuration: k.lastPitDuration || null, // duración oficial de la última parada (otr)
            lastLapKind: k.lastLapKind || null, // 'purple'=mejor absoluta · 'green'=mejor personal
            bestOverall: !!k.bestOverall,        // este kart tiene la mejor vuelta absoluta de la sesión
            state: k.state || 'sr', s1: k.s1, s2: k.s2, s3: k.s3,
            // Contador de vueltas: la columna oficial de Apex (lc/tlp → k.tours) es la
            // fuente de verdad; coincide con lo que Apex muestra. NO usar max con
            // lapHistory: la celda llp se reenvía con el mismo tiempo al cambiar el color
            // (ti/tb) e infla lapHistory, lo que hacía mostrar vueltas de más y de forma
            // dispareja entre karts. Solo se cae a lapHistory si no hay columna oficial.
            tours: (k.tours || 0) > 0 ? k.tours : _lapTotal(k), standsCount: k.standsCount || 0, stops: k.stops || 0,
            checkered: !!k.checkered, gapMs: k.gapMs || 0,
            lapFlash: !!(k._lapFlash && (now - k._lapFlash) < 2000),
            lapFlashAt: k._lapFlash || 0, // timestamp crudo del último pase por meta:
                                          // deja seekear la animación al tiempo real
                                          // (animation-delay negativo) en cada repintado
                                          // sin reiniciarla — ver _enDeriveRow en en-grid.js
            posChange: k._posChange && (now - k._posChange.time) < 5000 ? k._posChange : null,
            sessionFinished: _sessionFinished,
            // Piloto en pista y tiempo oficial [h:mm] de cada piloto del equipo
            // (minutos). null / [] fuera de las resistencias por equipos.
            driver: k.driver || null, driverMin: k.driverMin ?? null,
            drivers: [...(k._drivers || [])].map(([name, min]) => ({ name, min })),
          };
        })
        .sort((a, b) => a.pos === 99 && b.pos === 99
          ? parseInt(a.dorsal) - parseInt(b.dorsal)
          : a.pos - b.pos);
      return { equipos, leaderLap: _leaderLap, timestamp: now, sessionFinished: _sessionFinished, colMap: _colMap,
               title1: _title1, title2: _title2, sessionMode: _sessionMode, flag: _flag,
               otrIsPit: _otrIsPit, mandatoryPitSec: _mandatoryPitSec() };
    }

    return {
      parse(raw) {
        const lines = raw.split('\n');
        let changed = false;
        // Pases por meta del lote, contados ANTES de las celdas: el llp de la vuelta
        // llega en el mismo lote que su |*| y a veces antes. Un |*| reenviado con el
        // mismo tiempo no cuenta como pase nuevo.
        for (const raw0 of lines) {
          const m = /^(r\d+)\|\*\|(\d+)\|/.exec(raw0.trim());
          if (!m) continue;
          const ms = parseInt(m[2]);
          if (ms < 20000 || ms >= 300000) continue;
          const k = _kart(m[1]);
          if (ms !== k._lastPassMs) { k._passCount = (k._passCount || 0) + 1; k._lastPassMs = ms; }
        }
        for (let line of lines) {
          line = line.trim();
          if (!line) continue;
          if (_parseLine(line)) changed = true;
        }
        if (changed && callbacks.onChange) callbacks.onChange(getState());
      },

      // Llamado por el wrapper tras parsear el HTML del grid con DOMParser/node-html-parser
      setGrid({ colMap, colByNum, karts: gridKarts, otrIsPit, catCol } = {}) {
        _colMap   = colMap   || {};
        _colByNum = colByNum || {};
        _catCol   = catCol   || null;
        if (otrIsPit !== undefined) _otrIsPit = !!otrIsPit;
        _hasStateCol = !!(_colMap.sta || _colMap.grp); // sin ella → pit por crono 'to' de otr

        // Detección de nueva sesión por cambio de parrilla: si el grid entrante comparte
        // pocos dorsales con el estado actual, es una parrilla nueva y hay que limpiar el
        // estado para no acumular vueltas de la sesión anterior (grids repetidos sin
        // bandera a cuadros previa). Exige ≥3 karts a cada lado para evitar falsos positivos.
        for (const kg of (gridKarts || [])) if (kg.dorsal) kg.dorsal = safeDorsal(kg.dorsal);
        _gridRows = new Set((gridKarts || []).map(kg => kg.rowId));
        // Parrilla con la sesión ya terminada. Es la MISMA sesión reenviada si no
        // cambia el modo, trae las mismas filas con los mismos dorsales y viene con
        // tiempos (una sesión nueva llega en blanco; un título distinto ya habría
        // abierto sesión por _maybeNewSessionByTitle). Entonces se conserva todo:
        // abrir sesión aquí partía la clasificación y sembraba la siguiente con
        // los tiempos de esta.
        let _resend = false;
        if (_gridAfterFinish) {
          _gridAfterFinish = false;
          const _cur = Object.values(_karts).filter(k => k.dorsal);
          const _byRow = new Map((gridKarts || []).map(kg => [kg.rowId, kg]));
          const _same = _cur.filter(k => { const kg = _byRow.get(k._rowId); return kg && kg.dorsal === k.dorsal; }).length;
          _resend = _cur.length > 0 && _same >= _cur.length * 0.8
            && _modeAtGrid !== null && _sessionMode === _modeAtGrid
            && (gridKarts || []).some(kg => kg.bestLap || kg.lastLap);
          if (!_resend) _startNewSession();
        }
        const _newDorsals = new Set((gridKarts || []).map(kg => kg.dorsal).filter(Boolean));
        let _isNew = false;
        if (_newDorsals.size >= 3) {
          const _cur = Object.values(_karts).filter(k => k.dorsal);
          if (_cur.length >= 3) {
            const _overlap = _cur.filter(k => _newDorsals.has(k.dorsal)).length;
            if (_overlap < _cur.length * 0.4) _isNew = true;
            // Mismos dorsales pero rowIds casi todos nuevos: Apex numera las filas por
            // participante, así que es la tanda siguiente con los mismos karts (alquiler
            // por tandas). Sin esto se fusionaban las dos tandas y quedaban filas
            // fantasma con el dorsal duplicado.
            const _newRows = new Set((gridKarts || []).map(kg => kg.rowId));
            const _rowOverlap = _cur.filter(k => _newRows.has(k._rowId)).length;
            if (_rowOverlap < _cur.length * 0.4) _isNew = true;
          }
        }
        // Tras >10 min sin vueltas: misma parrilla y mismo modo = reconexión a la
        // misma carrera (se conserva todo); cambio de modo = sesión nueva.
        if (_gridAfterIdle && !_isNew && _modeAtGrid !== null && _sessionMode !== _modeAtGrid) _isNew = true;
        _gridAfterIdle = false;
        // Cambio de modo sin que haya rodado nadie desde la última parrilla: lo que
        // hay en memoria son solo tiempos sembrados por esa parrilla (la carrera
        // anterior, reenviada sin bandera) y la sesión entrante no debe heredarlos.
        if (!_isNew && !_resend && _modeAtGrid !== null && _sessionMode !== _modeAtGrid
            && _lastGridTime && !(_lastLapTime > _lastGridTime)
            && Object.values(_karts).some(k => k.bestLap || k.lastLap)) _isNew = true;
        if (_isNew) _startNewSession();
        if ((gridKarts || []).length) _modeAtGrid = _sessionMode;

        if ((gridKarts || []).length) _lastGridTime = Date.now();

        _inSetGrid = true;
        for (const kg of (gridKarts || [])) {
          const k = _kart(kg.rowId);
          if (kg.state && kg.state !== 'in') { k.state = kg.state; if (kg.state === 'sf') k.checkered = true; }
          // Kart que ya está en boxes al llegar la parrilla (conectar tarde, reinicio):
          // se marca en pit para que no salga "en pista". No se emite onPit('in'): esa
          // entrada pudo grabarse antes (reinicio del logger) y se duplicaría.
          if (kg.state === 'si' && !k.pit) { k.pit = true; k.pitState = 'in'; k._pitInTime = Date.now(); k._lapInvalid = true; k._otrPeak = null; k._otrTimer = null; }
          else if (kg.state === 'so' && !k.pit) { k.pit = true; k.pitState = 'out'; }
          if (kg.pos)                          k.pos          = kg.pos;
          if (kg.dorsal)                       k.dorsal       = kg.dorsal;
          if (kg.pilotName && !k._pilotName) k._pilotName = kg.pilotName; // nombre con [X:XX] confirmado
          if (kg.name) {
            const pm = kg.name.match(/^(.*?)\s*\[\d+:\d+\]$/);
            if (pm) {
              _setDriver(k, kg.name);
              if (!k.name) k.name = pm[1].trim();
              if (!k._pilotName) k._pilotName = pm[1].trim();
            }
            else { if (!k.teamName) k.teamName = kg.name; if (!k.name) k.name = kg.name; }
          }
          // Reenvío del resultado final: la última vuelta de un kart puede venir SOLO
          // aquí (Apex no mandó su celda antes de descargar la sesión). Se reconoce
          // porque la parrilla cuenta exactamente una vuelta más que las registradas.
          if (_resend && k.dorsal && kg.lastLap && kg.tours === _lapTotal(k) + 1
              && !isGlitchLap(k.lapHistory, kg.lastLap, _fieldMedian())) {
            const t = kg.lastLap;
            k.lastLap = t; k._lastLapAt = _now(); k.lapHistory.push(t); _pushRecent(t);
            if (!k.bestLap || t < k.bestLap) k.bestLap = t;
            if (callbacks.onLap)
              callbacks.onLap(k.dorsal, k._pilotName || k.name, k._pilotName ? (k.teamName || null) : null, Math.round(t * 1000), _lapTotal(k), Date.now(), k.category || null, false, null);
          }
          if (kg.bestLap && (!k.bestLap || (_resend && kg.bestLap < k.bestLap)) && !isGlitchLap(k.lapHistory, kg.bestLap, _fieldMedian())) k.bestLap = kg.bestLap;
          if (kg.lastLap && !k.lastLap)        k.lastLap      = kg.lastLap;
          if (kg.tours)                        k.tours        = kg.tours;
          if (kg.standsCount !== undefined)    k.standsCount  = kg.standsCount;
          if (kg.category && !k.category && isValidCategory(kg.category)) k.category = kg.category;
          if (kg.catColor) k.catColor = kg.catColor;
          k.tours = k.tours || 0;
        }
        _inSetGrid = false;
      },

      getState,
      reset() {
        _karts = {}; _colMap = {}; _colByNum = {}; _catCol = null; _lastGridTime = 0; _gridRows = null; _gridAfterFinish = false;
        _sessionActive = false; _sessionFinished = false;
        _leaderLap = 0; _lastLapTime = 0; _title1 = ''; _title2 = ''; _sessionMode = ''; _recentLaps = []; _flag = null;
        _otrIsPit = false; _hasStateCol = false; _pitDurations = []; _gridAfterIdle = false; _modeAtGrid = null;
      },

      get colMap()          { return _colMap; },
      get sessionFinished() { return _sessionFinished; },
      get leaderLap()       { return _leaderLap; },
      get sessionMode()     { return _sessionMode; },
      get kartCount()       { return Object.values(_karts).filter(k => k.dorsal).length; },

      // Listado de rowId → dorsal para fetch HTTP externo
      getKartIds() {
        return Object.entries(_karts)
          .filter(([, k]) => k.dorsal)
          .map(([rowId, k]) => ({ rowId, dorsal: k.dorsal }));
      },

      // Inyectar historial de vueltas desde fuente HTTP (Apex REST)
      // HTTP va al principio (historial antiguo), WS permanece al final (más reciente)
      // Nunca sobreescribe lastLap — el WS (llp/|*|) es la fuente de verdad para Última
      mergeHttpHistory(rowId, lapTimes, tourCount) {
        const k = _kart(rowId);
        if (!lapTimes.length) return;
        const current = k.lapHistory;
        // Unir por POSICIÓN, no por valor: lapTimes es el historial completo por
        // nº de vuelta y su cola puede repetir las primeras vueltas ya llegadas por
        // WS. Se busca el solape más largo (cola HTTP ≈ cabeza WS, ±0.05 s) y se
        // antepone el resto. Filtrar por valor tiraba vueltas antiguas legítimas
        // con el mismo tiempo que alguna reciente (ritmo constante en alquiler).
        let overlap = 0;
        for (let n = Math.min(lapTimes.length, current.length); n > 0; n--) {
          let ok = true;
          for (let i = 0; i < n && ok; i++) ok = Math.abs(lapTimes[lapTimes.length - n + i] - current[i]) < 0.05;
          if (ok) { overlap = n; break; }
        }
        k.lapHistory  = [...lapTimes.slice(0, lapTimes.length - overlap), ...current];
        if (k.lapHistory.length > 1500) {
          k._lapDropped = (k._lapDropped || 0) + k.lapHistory.length - 1500;
          k.lapHistory = k.lapHistory.slice(-1500);
        }
        k.tours = Math.max(k.tours || 0, tourCount);
        const best = Math.min(...k.lapHistory.filter(t => t >= 20 && t < 300 && !isGlitchLap(k.lapHistory, t, _fieldMedian())));
        if (!isNaN(best) && (!k.bestLap || best < k.bestLap)) k.bestLap = best;
      },
    };
  }

  // ── Ancla de salida oficial (canal com| de dirección de carrera) ──────────
  // Apex publica el cronograma como HTML acumulativo, evento más reciente
  // primero, y REENVÍA el historial completo de la sesión en cada mensaje:
  //   <p><b>18:15</b><span data-flag="green"></span>Start</p>
  // La etiqueta ("Start"/"Départ"/"Partenza") depende del idioma; data-flag no.
  // Una verde nueva en cabeza = salida real (el mensaje llega segundos después
  // de ondear la bandera). Gracias al historial, una conexión a mitad de carrera
  // también recupera la hora de salida (precisión de minuto).
  //
  // Lógica compartida por el logger (circuit-monitor) y el conector directo de
  // la app (apex-connector): ambos reciben el mismo com| replayeado al conectar.
  // `ingest(html, { raceInProgress })` → devuelve el ancla {at, clock, source}
  // SOLO cuando cambia (verde nueva); null en cualquier otro caso.
  // Huso horario del circuito: el tablón com| trae la hora de pared LOCAL.
  // Casi todos (ES/FR/IT/BE) van con Madrid; Portugal y Canarias, una hora
  // menos (26H Alcanede 2026-11-07: leída como Madrid, la salida quedaba una
  // hora antes y el KPI de stint marcaba 100 min con 42 de carrera).
  const CIRCUIT_TIME_ZONES = {
    'kartalcanede': 'Europe/Lisbon',
    'kip-palmela': 'Europe/Lisbon',
    'kartodromodeviana': 'Europe/Lisbon',
    'cabodomundokarting': 'Europe/Lisbon',
    'kartodromodebaltar': 'Europe/Lisbon',
    'grancanaria-karting': 'Atlantic/Canary',
  };
  const DEFAULT_TIME_ZONE = 'Europe/Madrid';
  function timeZoneFor(slug) { return CIRCUIT_TIME_ZONES[slug] || DEFAULT_TIME_ZONE; }

  // Hora de pared HH:MM del cronograma (en `timeZone`) → instante más reciente
  // ≈ `now` con esa hora. El director suele ARMAR la verde unos segundos antes
  // de su minuto (manda "Start 11:23" cuando el reloj de pared aún marca 11:22),
  // así que el minuto de la verde puede ir hasta unos minutos POR DELANTE del de
  // pared. Ese caso es "ahora", NO "ayer": sin tolerancia, diffMin salía
  // negativo, se le sumaban 24h y el ancla saltaba al día anterior → el KPI de
  // stint mostraba ~24h absurdas (bug Henakart 3H 2026-09-06). Solo se considera
  // "ayer" si va MUY por delante.
  const FUTURE_GRACE_MIN = 10; // margen de verde adelantada / desfase de reloj
  function clockToEpoch(hhmm, timeZone, now) {
    try {
      const [h, min] = String(hhmm).split(':').map(Number);
      if (isNaN(h) || isNaN(min)) return null;
      const t = now == null ? Date.now() : now;
      const [nh, nm] = new Intl.DateTimeFormat('en-GB', {
        timeZone: timeZone || DEFAULT_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      }).format(new Date(t)).split(':').map(Number);
      let diffMin = (nh * 60 + nm) - (h * 60 + min);
      if (diffMin < -FUTURE_GRACE_MIN) diffMin += 24 * 60; // realmente fue ayer
      if (diffMin < 0) diffMin = 0;                        // futuro cercano → ahora
      return t - diffMin * 60000;
    } catch (e) { return null; }
  }

  // Ancla de salida que llega ya hecha (logger desplegado antes de conocer el
  // huso del circuito): si su hora de pared, leída en el huso bueno, cae a 1-2
  // horas JUSTAS (±2 min) del instante guardado, el instante estaba desplazado
  // por el huso → se mueve esas horas enteras, conservando sus segundos. Lo que
  // no tiene forma de huso se respeta: un desfase cualquiera, o 24 h (carreras
  // de >24 h: la verde de AYER tiene la misma hora que hoy). Devuelve el mismo
  // objeto si no hay nada que corregir.
  function correctRaceStart(rs, timeZone, now) {
    if (!rs || !rs.at || !rs.clock) return rs;
    const fromClock = clockToEpoch(rs.clock, timeZone, now);
    if (fromClock == null) return rs;
    const H = 3600000, k = Math.round((fromClock - rs.at) / H);
    if (k === 0 || Math.abs(k) > 2 || Math.abs(fromClock - (rs.at + k * H)) > 2 * 60000) return rs;
    return { ...rs, at: rs.at + k * H };
  }

  function createRaceStartTracker(opts) {
    const _tz = (opts && opts.timeZone) || DEFAULT_TIME_ZONE;
    let _raceStart = null;    // {at, clock, source:'live'|'history'}
    let _timeline  = [];
    const _seen    = new Set();
    let _primed    = false;

    const _clockToEpoch = hhmm => clockToEpoch(hhmm, _tz);

    function ingest(html, opts = {}) {
      const entries = [];
      const re = /<p><b>(\d{1,2}:\d{2})<\/b><span data-flag="([a-z]+)"><\/span>([^<]*)<\/p>/g;
      let m;
      while ((m = re.exec(html)) !== null)
        entries.push({ clock: m[1], flag: m[2], label: m[3].trim() });
      if (!entries.length) return null;
      _timeline = entries;

      if (!_primed) {
        // Primer com| tras conectar: es un replay del historial, no eventos en
        // vivo (anclar con Date.now() aquí marcaría como salida el momento de
        // conexión). Sembrar lo visto y, si hay carrera EN MARCHA (la entrada
        // más reciente es una verde), reconstruir desde su HH:MM.
        _primed = true;
        for (const e of entries) _seen.add(e.clock + '|' + e.flag);
        if (entries[0].flag === 'green') {
          const at = _clockToEpoch(entries[0].clock);
          if (at && Date.now() - at < 8 * 3600000) {
            _raceStart = { at, clock: entries[0].clock, source: 'history' };
            return _raceStart;
          }
        }
        return null;
      }

      const newest = entries[0];
      const isNew  = !_seen.has(newest.clock + '|' + newest.flag);
      for (const e of entries) _seen.add(e.clock + '|' + e.flag);
      if (!isNew || newest.flag !== 'green') return null;

      // Verde con carrera ya en marcha y ancla fijada = reanudación tras una
      // interrupción (roja→verde) → se conserva el ancla original de la salida.
      if (opts.raceInProgress && _raceStart) return null;

      // Publicada en vivo → Date.now(). Si la hora de pared queda >2 min atrás,
      // la verde ondeó durante un hueco de reconexión → mejor la hora de pared.
      let at = Date.now();
      const fromClock = _clockToEpoch(newest.clock);
      if (fromClock && at - fromClock > 2 * 60000) at = fromClock;
      _raceStart = { at, clock: newest.clock, source: 'live' };
      return _raceStart;
    }

    return {
      ingest,
      get raceStart() { return _raceStart; },
      get timeline()  { return _timeline; },
      // Fin de sesión (bandera a cuadros): el ancla ya quedó persistida; que no
      // la herede la sesión siguiente.
      clear() { _raceStart = null; },
      // Sesión nueva detectada por el parser: la verde de la sesión entrante
      // suele llegar ANTES → un ancla reciente se conserva; una vieja (>30 min,
      // de la carrera anterior acabada sin bandera) se descarta.
      onNewSession() { if (_raceStart && Date.now() - _raceStart.at > 30 * 60000) _raceStart = null; },
    };
  }

  // ── Estado de carrera detenida por bandera roja ───────────────────────────
  // Convierte el flujo crudo de banderas (onFlag del parser) en eventos de alto
  // nivel "detenida"/"reanudada". Solo una ROJA con carrera activa detiene: las
  // rojas de reposo entre sesiones (82% en la auditoría) NO tienen carrera
  // activa y se ignoran. La reanudación es la primera verde tras una detención.
  // La amarilla se guarda como bandera cruda (para el cartel) pero no detiene.
  // Compartido por el logger (circuit-monitor) y el conector directo de la app.
  function createFlagTracker() {
    let _flag      = null;   // última bandera cruda vista: 'green'|'red'|'yellow'
    let _stopped   = false;  // ¿carrera detenida por roja con carrera activa?
    let _stoppedAt = null;   // timestamp de la roja que detuvo

    // Devuelve {type:'stopped'|'resumed', ...} SOLO en la transición; si no, null.
    function ingest(flag, opts = {}) {
      _flag = flag;
      if (flag === 'red' && opts.raceActive && !_stopped) {
        _stopped = true; _stoppedAt = Date.now();
        return { type: 'stopped', at: _stoppedAt };
      }
      if (flag === 'green' && _stopped) {
        const at = _stoppedAt;
        _stopped = false; _stoppedAt = null;
        return { type: 'resumed', at: Date.now(), stoppedAt: at, durationMs: at ? Date.now() - at : null };
      }
      return null;
    }

    return {
      ingest,
      get flag()      { return _flag; },
      get stopped()   { return _stopped; },
      get stoppedAt() { return _stoppedAt; },
      // Fin de sesión / sesión nueva: la carrera siguiente arranca sin detención.
      reset() { _flag = null; _stopped = false; _stoppedAt = null; },
    };
  }

  return { createParser, parseTime, isGlitchLap, createRaceStartTracker, timeZoneFor, clockToEpoch, correctRaceStart, createFlagTracker, isValidCategory, isStateCode, safeDorsal, notcToHex, classifyApexMessage, mentionedDorsals, parseComBoard, classifyComEntry, createComBoardTracker };
});
