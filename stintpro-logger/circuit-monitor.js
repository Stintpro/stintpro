// ── CircuitMonitor — gestiona una conexión Apex + sesión + subscriptores ──
const WebSocket  = require('ws');
const fs         = require('fs');
const path       = require('path');
const ApexParser = require('./apex-parser');
const ApexProtocol = require('./apex-protocol');
const db         = require('./db');
const apexHttpSampler = require('./apex-http-sampler');
const GapFill    = require('./gap-fill');
const ApexArchive = require('./apex-archive');
const { createQualityMonitor } = require('./quality-monitor');

const BROADCAST_INTERVAL_MS   = 200; // throttle live updates a 5 fps
const APEX_SAMPLE_INTERVAL_MS = 5 * 60 * 1000; // frecuencia del muestreo .P (investigación)
const APEX_SAMPLE_FIRST_MS    = 30 * 1000;     // primera muestra a los 30s de arrancar
const MAX_SESSION_MESSAGES  = 60;            // mensajes de dirección de carrera que se guardan por sesión

// ── Keepalive + watchdog de la conexión saliente a Apex ────────────────────
// Apex sirve todos los circuitos tras un único frente (proxy). Cuando ese frente
// deja de reenviar datos de un circuito pero mantiene el TCP vivo (half-open a
// nivel de aplicación), el socket queda ESTABLISHED sin datos: 'close' nunca
// dispara y el monitor se congela en la última sesión vista — para SIEMPRE
// (se han observado congelaciones de días). El cliente, que abre conexión fresca
// cada vez, sí ve la sesión real → discrepancia "vía logger sale otra sesión".
// Dos mecanismos independientes lo detectan:
//  1. Ping/pong WS: cachea sockets realmente muertos (sin pong → terminate).
//  2. Watchdog de datos: si no llegan mensajes de aplicación durante X, se fuerza
//     una reconexión (que re-sincroniza con la sesión actual). El umbral es corto
//     con sesión activa o espectadores (el feed emite constante) y suave si el
//     circuito está ocioso y nadie mira (evita reconectar en vano de madrugada).
//     Un feed callado no se arregla reconectando (tanda acabada sin bandera, circuito
//     parado con alguien mirando): cada reconexión sin vueltas nuevas dobla el umbral.
const APEX_PING_INTERVAL_MS     = 30 * 1000;      // heartbeat cada 30s
const APEX_WATCHDOG_INTERVAL_MS = 20 * 1000;      // revisa frescura cada 20s
const APEX_STALE_ACTIVE_MS      = 90 * 1000;      // sesión activa sin datos → congelado
const APEX_STALE_WATCHED_MS     = 2 * 60 * 1000;  // alguien mirando y sin datos → refrescar
const APEX_STALE_IDLE_MS        = 30 * 60 * 1000; // ocioso sin espectadores → reconexión suave
// Fila que la parrilla no trae → se reconecta para que Apex mande la parrilla al
// día (la manda entera en cada conexión). Nunca con vueltas fluyendo —el corte
// son ~5 s de feed— y como mucho una vez por ventana, para no entrar en bucle
// si la parrilla nueva tampoco trae la fila.
const UNKNOWN_ROW_QUIET_MS      = 90 * 1000;
const UNKNOWN_ROW_COOLDOWN_MS   = 10 * 60 * 1000;

// Timeout del handshake de conexión. Sin él, un socket que se queda en
// CONNECTING sin emitir 'open', 'error' ni 'close' deja el monitor muerto en
// silencio para siempre: la reconexión solo cuelga de 'close'/catch. Observado
// el 2026-07-20 con 18 monitores arrancando a la vez contra el mismo host
// (campillos se quedó colgado; el endpoint respondía bien a mano).
const APEX_CONNECT_TIMEOUT_MS = 20 * 1000;
const APEX_RECONNECT_MS       = 5000;

// ── Raw log por sesión ─────────────────────────────────────────────────────
// El raw log ya no graba 24/7: captura UN .ndjson por sesión real, nombrado con
// el título de la sesión. La ráfaga de apertura (init/grid/título) precede a la
// 1ª vuelta, así que se acumula en un búfer y se vuelca al abrir el fichero. Un
// .ndjson se abre solo cuando una vuelta real confirma la sesión → cero ficheros
// vacíos entre tandas.
// El búfer se poda por TIEMPO: solo conserva lo emitido en los últimos
// RAW_PRELUDE_WINDOW_MS antes de la 1ª vuelta. Así el fichero empieza en el
// init/grid de la sesión REAL, no arrastra horas de cháchara de grid ni títulos
// fantasma de sesiones anteriores si el circuito estuvo idle. RAW_PRELUDE_MAX es
// solo un tope duro de seguridad (evita crecer sin límite dentro de la ventana).
const RAW_PRELUDE_WINDOW_MS = 15 * 60 * 1000;  // ventana de apertura conservada (últimos 15 min)
const RAW_PRELUDE_MAX       = 5000;            // tope duro de líneas (backstop de memoria)
const RAW_IDLE_CLOSE_MS     = 45 * 60 * 1000;  // cierra el fichero si nadie rueda (tanda acabada sin bandera)

// ── Intervalo para la app del piloto ──────────────────────────────────────────
// Hay circuitos que no mandan la columna `int` (KIP Palmela, 2026-10-28): solo
// el gap al líder. Entonces el intervalo se saca restando los gaps del kart y del
// de delante. Gap de Apex: '' (líder), '+18.022', '+1:05.500' o '1 Lap'/'2 Tours'.
function _parseApexGap(g) {
  const s = String(g ?? '').trim();
  if (!s) return { sec: 0 };                       // líder
  const laps = s.match(/^\+?\s*(\d+)\s*[a-z]/i);   // '1 Lap', '+2 Tours', '3 vueltas'
  if (laps) return { laps: Number(laps[1]) };
  const t = s.replace(/^\+/, '').match(/^(?:(\d+):)?(\d+(?:[.,]\d+)?)$/);
  if (!t) return null;
  return { sec: (t[1] ? Number(t[1]) * 60 : 0) + Number(t[2].replace(',', '.')) };
}

function _pilotInterval(kart, ahead) {
  if (kart.interval) return kart.interval;          // si Apex lo manda, manda Apex
  const a = _parseApexGap(ahead.gap), b = _parseApexGap(kart.gap);
  if (!a || !b) return null;
  if (a.sec != null && b.sec != null) {
    const d = b.sec - a.sec;
    if (d < 0) return null;
    return d >= 60 ? `+${Math.floor(d / 60)}:${(d % 60).toFixed(3).padStart(6, '0')}` : `+${d.toFixed(3)}`;
  }
  if (a.laps != null && b.laps != null && b.laps > a.laps) return `+${b.laps - a.laps} V`;
  return null;                                      // uno en tiempo y otro en vueltas: no se sabe
}
// ── Reanudar una sesión tras un reinicio del logger ────────────────────────
// `sessionId` vive en memoria, así que un reinicio a mitad de carrera creaba una
// sesión NUEVA y la partía en dos. Se intenta reanudar la que quedó abierta, pero
// solo con evidencia fuerte, y el criterio es asimétrico a propósito: partir una
// carrera es recuperable (ingest-raw-log) y fusionar dos NO lo es → ante la duda,
// partir. Título y cercanía temporal NO valen como prueba: en alquiler se corren
// tandas seguidas con el mismo título y los mismos karts (medido en la BD: 191
// pares consecutivos así, casi todos legítimamente distintos).
// Relleno de huecos (reinicio o corte con Apex): se pide el historial de la
// sesión a request.php cuando los karts ya han vuelto a cruzar meta tras el
// hueco (la vuelta posterior hace de ancla y valida la suma de tiempos), y se
// repite más tarde para los que estaban en boxes. Es idempotente.
const GAP_FILL_DELAYS_MS = [3 * 60 * 1000, 10 * 60 * 1000];
const GAP_FILL_BATCH     = 8;  // karts por petición a request.php
// Auditoría periódica de completitud: con la sesión en marcha se compara lo
// grabado con el historial de Apex y se inserta lo que falte, sin esperar a un
// corte. El margen deja fuera las vueltas que aún están entrando por el WS.
const LAP_AUDIT_INTERVAL_MS = 15 * 60 * 1000;
const LAP_AUDIT_MARGIN_MS   = 90 * 1000;
// Copia de la tanda archivada en request.php (S#, ver apex-archive.js). Apex
// guarda solo las 5 últimas tandas (~1 h en Campillos): primer intento al poco de
// la bandera y un reintento por si aún no estaba archivada.
const ARCHIVE_DELAYS_MS  = [90 * 1000, 8 * 60 * 1000];
const ARCHIVE_JOBS_MAX   = 50;
const APEX_REQUEST_URL   = 'https://live-data.apex-timing.com/live-timing/commonv2/functions/request.php';
const RESUME_MAX_AGE_MS  = 30 * 60 * 1000; // snapshot más viejo que esto → no reanudar
const RESUME_MIN_OVERLAP = 0.4;            // mismo umbral que usa el parser para "misma parrilla"
const RESUME_MIN_KARTS   = 3;              // por debajo no hay evidencia suficiente
const RESUME_MIN_TOURS   = 3;              // sesión apenas arrancada → partirla no cuesta nada
// Sin contador oficial de Apex (KIP, Prestige: sin columna tlp/lc) `tours` es el
// historial del parser y vuelve a 0 con el reinicio, así que la regla de "no
// retrocede" no sirve. Ahí solo se reanuda si la carrera seguía rodando justo al
// reiniciar: último pase reciente, sin bandera a cuadros y casi los mismos karts.
// Entre dos tandas siempre hay más de 3 min sin nadie rodando.
const RESUME_NOCOUNTER_MAX_GAP_MS = 3 * 60 * 1000;
const RESUME_NOCOUNTER_MIN_OVERLAP = 0.8;
const RAW_GRID_RE           = /(^|\n)grid\|/;  // mensaje que trae la parrilla completa
const RAW_GRID_MATCH_MIN    = 0.4;             // solape de filas exigido para dar el grid por válido

// ¿El snapshot de la sesión abierta describe la carrera que está rodando AHORA?
// El discriminador es `tours`, el contador oficial de vueltas de Apex: no lo lleva
// nuestro parser, así que un reinicio del logger no lo reinicia. Si ha retrocedido,
// lo que hay en pista es otra tanda, no la misma carrera.
function canResumeSession(snap, live, now, opts = {}) {
  if (!snap || !Array.isArray(snap.equipos) || !snap.equipos.length) return false;
  if (!live || !Array.isArray(live.equipos) || !live.equipos.length) return false;
  if (!snap.timestamp) return false;
  if (now - snap.timestamp > (opts.maxAgeMs ?? RESUME_MAX_AGE_MS)) return false;

  const antes = new Map(), ahora = new Map();
  for (const e of snap.equipos) if (e && e.dorsal != null) antes.set(String(e.dorsal), e.tours || 0);
  for (const e of live.equipos) if (e && e.dorsal != null) ahora.set(String(e.dorsal), e.tours || 0);
  if (!antes.size || !ahora.size) return false;

  // Una sesión que apenas había rodado no merece el riesgo de fusionar.
  if (Math.max(...antes.values()) < RESUME_MIN_TOURS) return false;

  const comunes = [...antes.keys()].filter(d => ahora.has(d));
  if (comunes.length < RESUME_MIN_KARTS) return false;

  // ¿Hay contador oficial? Snapshots antiguos sin colMap: se asume que sí (regla de siempre).
  const oficial = cm => !cm || !!(cm.tlp || cm.lc);
  if (!oficial(snap.colMap) || !oficial(live.colMap)) {
    if (snap.sessionFinished) return false;
    const lastPass = Math.max(0, ...snap.equipos.map(e => (e && e.lastLapAt) || 0));
    if (!lastPass || now - lastPass > RESUME_NOCOUNTER_MAX_GAP_MS) return false;
    return comunes.length / antes.size >= RESUME_NOCOUNTER_MIN_OVERLAP;
  }

  if (comunes.length / antes.size < (opts.minOverlap ?? RESUME_MIN_OVERLAP)) return false;

  // El contador oficial no retrocede dentro de una misma sesión.
  for (const d of comunes) if (ahora.get(d) < antes.get(d)) return false;
  return true;
}

class CircuitMonitor {
  constructor(cfg, computeRatings) {
    this._computeRatings = computeRatings || null;
    this.slug      = cfg.slug;
    this.port      = cfg.port || 7913;
    this.name      = cfg.name || cfg.slug;

    this.ws              = null;
    this.connected       = false;
    this._reconnectTimer = null;
    this._connectTimer   = null;  // timeout del handshake (ver APEX_CONNECT_TIMEOUT_MS)
    this._saveTimer      = null;
    this._lastBroadcast  = 0;

    // Keepalive/watchdog de la conexión a Apex (ver constantes arriba)
    this._pingTimer     = null;
    this._watchdogTimer = null;
    this._awaitingPong  = false;
    this._lastDataAt    = 0;  // último mensaje de aplicación recibido de Apex
    this._staleReconnects = 0;  // reconexiones del vigilante desde la última vuelta

    // Subscriptores WebSocket del dashboard
    this.subscribers = new Set();

    // Subscriptores piloto: Map dorsal → Set de ws
    this.pilotSubscribers = new Map();

    // Estado de sesión
    this.sessionId  = null;
    this._resumeChecked = false;  // el intento de reanudar es una sola vez por arranque
    this.pitEvents  = [];   // eventos de pit de la sesión actual (para snapshot)
    this.raceEvents = [];   // eventos de bandera roja detenida/reanudada (para snapshot)
    this._lapCount  = 0;
    this._outageFrom    = null; // último dato antes de perder Apex con sesión abierta
    this._gapFillTimers = [];
    this._archiveTimers = [];
    this._archiveDone   = new Set();   // sesiones con la copia ya programada
    this._archiveDir    = path.join(__dirname, 'recordings');
    this._auditTimer    = null;
    this._lapAudit      = null; // última auditoría de completitud (ver getInfo)

    this.recording = cfg.recording !== false; // true por defecto

    // Raw log por sesión (replay mode) — ver cabecera del fichero.
    this._rawLog        = null;   // WriteStream del .ndjson de la sesión en curso (o null)
    this._rawLogEnabled = cfg.rawLog || !!process.env.STINTPRO_RAW_LOG; // "armado"
    this._rawLogPath    = null;   // ruta del fichero abierto
    this._rawPrelude    = [];     // ráfaga init/grid/título acumulada antes de la 1ª vuelta
    this._lastGridRaw   = null;   // último mensaje con grid| recibido, SIN caducidad (ver _openSessionRawLog)

    // Muestreo del canal HTTP request.php (investigación .P — ver apex-http-sampler.js)
    this._apexSampleEnabled = cfg.apexHttpSample || !!process.env.STINTPRO_APEX_HTTP_SAMPLE;
    this._apexSampleTimer   = null;
    this._apexHttpPort      = null;

    this.parser = new ApexParser({
      onLap:        this._onLap.bind(this),
      onPit:        this._onPit.bind(this),
      onState:      this._onState.bind(this),
      onSessionEnd: this._onSessionEnd.bind(this),
      onNewSession: this._onNewSession.bind(this),
      onTitle:      this._onTitle.bind(this),
      onCountdown:  this._onCountdown.bind(this),
      onComment:    this._onComment.bind(this),
      onComBoard:   this._onComBoard.bind(this),
      onFlag:       this._onFlag.bind(this),
      onMessage:    this._onMessage.bind(this),
      onDriverChange: this._onDriverChange.bind(this),
      onUnknownRow: this._onUnknownRow.bind(this),
    });

    // Último countdown recibido de Apex ({ms, mode, at}) — para reenviar a subscriptores
    // y reconstruir el reloj en el snapshot al conectar a mitad de sesión.
    this._lastClock = null;

    // Calidad de kart calculada aquí con la regla del panel (quality-monitor.js):
    // va con cada kart en 'live' (kq) y cada stint cerrado se guarda en la BD.
    // El panel aún NO la usa (fase 2): sirve para comparar con lo que calcula él.
    this._quality = createQualityMonitor({ onStintEnd: (r) => this._onQualityStint(r) });
    this._qualityErr = 0;

    // Vueltas desde la última salida de box, por dorsal (para el móvil del piloto)
    this._stintLaps = new Map();
    // Hora de entrada deducida de pitS, para karts en box sin evento 'in' (ver _pilotTimes)
    this._pitInGuess = new Map();
    // Mejor vuelta del stint en curso (sin vueltas de box) y clase de cada dorsal:
    // para avisar al piloto de que entra en box un kart del top‑5 (fast_pit).
    // Un kart que para conserva la de su último stint hasta la primera vuelta
    // del siguiente: si saliera de la tabla al entrar, en una ola de paradas
    // cada kart que entra "subiría" al top‑5 de los pocos que quedan.
    this._stintBest = new Map();
    this._newStint  = new Set();  // salió de box y aún no ha marcado vuelta
    this._inBox     = new Set();  // ya avisado de su entrada (Apex repite el 'in')
    this._category  = new Map();

    // Ancla de salida oficial de carrera sacada del canal com| de dirección de
    // carrera — lógica compartida con el conector directo de la app (ver
    // createRaceStartTracker en apex-protocol.js). _onComment le pasa el html.
    this._raceTracker = ApexProtocol.createRaceStartTracker({ timeZone: ApexProtocol.timeZoneFor(this.slug) });

    // Estado de carrera detenida por bandera roja — ver createFlagTracker.
    this._flagTracker = ApexProtocol.createFlagTracker();

    // Mensajes de dirección de carrera de la sesión (msg| y tablón com|): los
    // últimos se guardan para quien se suscribe tarde (van en el snapshot).
    this._comTracker = ApexProtocol.createComBoardTracker();
    this._messages = [];
  }

  start() {
    console.log(`[${this.slug}] Iniciando monitor (${this.name}, port ${this.port})`);
    // Raw log: modo por-sesión. No se abre nada aquí; el fichero se crea al llegar
    // la 1ª vuelta real de una sesión (_onLap → _openSessionRawLog), con su título.
    if (this._apexSampleEnabled) this._startApexSampler();
    this._auditTimer = setInterval(() => {
      this._runLapAudit().catch(e => console.error(`[${this.slug}] auditoría de vueltas:`, e.message));
    }, LAP_AUDIT_INTERVAL_MS);
    if (this._auditTimer.unref) this._auditTimer.unref();
    this._connect();
  }

  stop() {
    if (this._reconnectTimer) { clearTimeout(this._reconnectTimer); this._reconnectTimer = null; }
    this._clearConnectTimer();
    if (this._saveTimer)      { clearInterval(this._saveTimer);     this._saveTimer = null;      }
    if (this._apexSampleTimer){ clearInterval(this._apexSampleTimer); this._apexSampleTimer = null; }
    this._clearGapFill();
    this._archiveTimers.forEach(t => clearTimeout(t)); this._archiveTimers = [];
    if (this._auditTimer)     { clearInterval(this._auditTimer);    this._auditTimer = null;     }
    this._stopHeartbeat();
    if (this.ws)              { try { this.ws.close(); } catch(e) {}  this.ws = null;             }
    this._closeSessionRawLog();
    this.connected = false;
  }

  // ── Keepalive + watchdog de la conexión a Apex ─────────────────────────
  _startHeartbeat() {
    this._stopHeartbeat();
    this._awaitingPong = false;

    // Ping/pong: si un ping se queda sin pong hasta el siguiente ciclo, el socket
    // está muerto → terminate() dispara 'close' y la reconexión estándar.
    this._pingTimer = setInterval(() => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      if (this._awaitingPong) {
        console.warn(`[${this.slug}] Apex sin pong → cerrando socket para reconectar`);
        try { this.ws.terminate(); } catch(e) { try { this.ws.close(); } catch(e2) {} }
        return;
      }
      this._awaitingPong = true;
      try { this.ws.ping(); } catch(e) {}
    }, APEX_PING_INTERVAL_MS);

    // Watchdog de datos: fuerza reconexión si el feed lleva demasiado sin mensajes.
    this._watchdogTimer = setInterval(() => this._checkStale(), APEX_WATCHDOG_INTERVAL_MS);
  }

  _stopHeartbeat() {
    if (this._pingTimer)     { clearInterval(this._pingTimer);     this._pingTimer = null;     }
    if (this._watchdogTimer) { clearInterval(this._watchdogTimer); this._watchdogTimer = null; }
    this._awaitingPong = false;
  }

  // Umbral de silencio tolerado según el estado: corto si hay carrera o alguien
  // mirando (el feed emite constante), suave si el circuito está ocioso. Se dobla
  // con cada reconexión sin vueltas, hasta el umbral del circuito ocioso.
  _staleLimitMs() {
    const active  = !!this.sessionId && !this.parser.sessionFinished;
    const watched = this.subscribers.size > 0 || this.pilotSubscribers.size > 0;
    const base = active ? APEX_STALE_ACTIVE_MS : watched ? APEX_STALE_WATCHED_MS : APEX_STALE_IDLE_MS;
    return Math.min(base * 2 ** this._staleReconnects, APEX_STALE_IDLE_MS);
  }

  _checkStale() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const silence = Date.now() - this._lastDataAt;
    // Cierra el .ndjson de una sesión en la que ya nadie rueda (tandas de alquiler
    // que acaban sin bandera a cuadros). Se mide desde la última VUELTA, no desde
    // el último mensaje: Apex sigue emitiendo cháchara entre tandas y de noche, y
    // el fichero de la última tanda del día se quedaba abierto hasta el día
    // siguiente. Si luego se reanuda el rodaje, la próxima vuelta reabre otro.
    const sinceLap = Date.now() - (this._lastLapAt || this._lastDataAt);
    if (this._rawLog && sinceLap > RAW_IDLE_CLOSE_MS) {
      console.log(`[${this.slug}] Raw log cerrado: ${Math.round(sinceLap / 60000)} min sin vueltas`);
      this._closeSessionRawLog();
    }
    if (silence > this._staleLimitMs()) {
      const active  = !!this.sessionId && !this.parser.sessionFinished;
      const watched = this.subscribers.size > 0 || this.pilotSubscribers.size > 0;
      console.warn(`[${this.slug}] Feed sin datos ${Math.round(silence / 1000)}s ` +
                   `(activa=${active}, mirando=${watched}) → reconectando`);
      this._staleReconnects++;
      try { this.ws.terminate(); } catch(e) { try { this.ws.close(); } catch(e2) {} }
    }
  }

  // Apex manda celdas de una fila que no venía en la última parrilla: sin ella no
  // hay dorsal ni nombre y la sesión se grabaría con el identificador de fila
  // (Cabanillas, SAMUR-CNP 2026: clasificación entera sin nombres).
  _onUnknownRow(rowId) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const now = Date.now();
    if (this._lastLapAt && now - this._lastLapAt < UNKNOWN_ROW_QUIET_MS) return;
    if (this._unknownRowAt && now - this._unknownRowAt < UNKNOWN_ROW_COOLDOWN_MS) return;
    this._unknownRowAt = now;
    console.warn(`[${this.slug}] Fila ${rowId} fuera de la parrilla → reconectando para pedirla de nuevo`);
    try { this.ws.terminate(); } catch(e) { try { this.ws.close(); } catch(e2) {} }
  }

  // ── Muestreo HTTP de request.php (investigación .P) ────────────────────
  _startApexSampler() {
    setTimeout(() => this._sampleApexHttp(), APEX_SAMPLE_FIRST_MS);
    this._apexSampleTimer = setInterval(() => this._sampleApexHttp(), APEX_SAMPLE_INTERVAL_MS);
  }

  async _sampleApexHttp() {
    if (!this.sessionId) return; // sin sesión activa, nada que muestrear
    try {
      if (!this._apexHttpPort) this._apexHttpPort = await apexHttpSampler.fetchConfigPort(this.slug);
      if (!this._apexHttpPort) return;
      const kartIds = this.parser.getKartIds();
      if (!kartIds.length) return;
      await apexHttpSampler.sampleCircuit(this.slug, this._apexHttpPort, kartIds);
    } catch(e) {}
  }

  // ── Conexión Apex ─────────────────────────────────────────────────────

  // Programa una reconexión. Idempotente a propósito: si el timeout de conexión
  // ya la programó, el 'close' tardío que llegue después del terminate() no debe
  // encadenar una segunda (dos sockets abriéndose en paralelo por circuito).
  _scheduleReconnect() {
    // Corte con sesión abierta: lo que pase hasta reconectar se perdería.
    if (this.sessionId && this._outageFrom == null) this._outageFrom = this._lastDataAt || Date.now();
    if (this._reconnectTimer) return;
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      this._connect();
    }, APEX_RECONNECT_MS);
  }

  _clearConnectTimer() {
    if (this._connectTimer) { clearTimeout(this._connectTimer); this._connectTimer = null; }
  }

  _connect() {
    this._clearConnectTimer();
    let ws;
    try {
      ws = new WebSocket(`wss://live-data.apex-timing.com:${this.port}/`, {
        headers: {
          Origin:     'https://live.apex-timing.com',
          Referer:    'https://live.apex-timing.com/rkc/',
          'User-Agent': 'Mozilla/5.0 StintPro-Logger/1.0',
        },
      });
      this.ws = ws;

      // Handshake colgado: ni 'open' ni 'error' ni 'close'. Se mata el socket y
      // se reprograma con el backoff normal. `current()` descarta eventos de un
      // socket ya abandonado (un 'close' puede llegar tras el terminate).
      this._connectTimer = setTimeout(() => {
        this._connectTimer = null;
        if (this.ws !== ws) return;
        console.warn(`[${this.slug}] Timeout de conexión, reintentando`);
        this.ws = null;
        this.connected = false;
        this._stopHeartbeat();
        // Se sueltan los handlers para que los eventos tardíos del socket muerto
        // no reprogramen nada; el 'error' se re-engancha a un noop porque un
        // 'error' sin listener en un EventEmitter tumba el proceso.
        try { ws.removeAllListeners(); ws.on('error', () => {}); } catch(e) {}
        try { ws.terminate ? ws.terminate() : ws.close(); } catch(e) { try { ws.close(); } catch(e2) {} }
        this._broadcastStatus('disconnected');
        this._scheduleReconnect();
      }, APEX_CONNECT_TIMEOUT_MS);

      const current = () => this.ws === ws;

      ws.on('open', () => {
        if (!current()) return;
        this._clearConnectTimer();
        this.connected = true;
        console.log(`[${this.slug}] Apex conectado`);
        if (this._outageFrom != null) {
          if (this.sessionId) this._scheduleGapFill({ from: this._outageFrom, to: Date.now() });
          this._outageFrom = null;
        }
        ws.send(this.slug);
        this._lastDataAt = Date.now();
        this._startHeartbeat();
        this._broadcastStatus('connected');
      });

      // El pong solo confirma que el socket está vivo; NO cuenta como "datos"
      // para el watchdog (un proxy puede seguir respondiendo pong sin reenviar
      // el feed — justo el caso de congelación que hay que cazar).
      ws.on('pong', () => { if (current()) this._awaitingPong = false; });

      ws.on('message', (data) => {
        if (!current()) return;
        const raw = data.toString();
        // Apex manda a cada conexión un "\n" pelado cada 60 s con su propio
        // temporizador, aparte del feed: igual que el pong, NO cuenta como dato.
        if (raw.trim() !== '') this._lastDataAt = Date.now();
        // Parsear ANTES de capturar: así, si esta línea abre una sesión nueva
        // (_onLap → abre fichero) o cierra la anterior (_onNewSession), el crudo
        // cae en el fichero correcto. La 1ª vuelta abre el .ndjson y a continuación
        // su propia línea se escribe en vivo.
        try { this.parser.parse(raw); }
        catch(e) { console.error(`[${this.slug}] parse error:`, e.message); }
        this._rawCapture(raw);
      });

      ws.on('error', (err) => {
        if (!current()) return;
        this.connected = false;
        this._stopHeartbeat();
        console.error(`[${this.slug}] WS error:`, err.message);
      });

      ws.on('close', () => {
        if (!current()) return;
        this._clearConnectTimer();
        this.connected = false;
        this._stopHeartbeat();
        console.log(`[${this.slug}] Desconectado, reconectando en 5s...`);
        this._broadcastStatus('disconnected');
        this._scheduleReconnect();
      });
    } catch(e) {
      this._clearConnectTimer();
      console.error(`[${this.slug}] connect error:`, e.message);
      this._scheduleReconnect();
    }
  }

  // ── Callbacks del parser ──────────────────────────────────────────────

  setRecording(enabled) {
    this.recording = enabled;
    console.log(`[${this.slug}] Grabación ${enabled ? 'activada' : 'pausada'}`);
  }

  // Arma/desarma la captura por sesión. Armar NO abre fichero: el .ndjson se crea
  // con la 1ª vuelta real de la próxima sesión (o de la actual si ya está rodando,
  // en la siguiente vuelta).
  setRawLog(enabled) {
    if (enabled) {
      this._rawLogEnabled = true;
      console.log(`[${this.slug}] Raw log armado (grabará por sesión)`);
    } else {
      this._rawLogEnabled = false;
      this._rawPrelude = [];
      this._closeSessionRawLog();
      console.log(`[${this.slug}] Raw log desarmado`);
    }
  }

  // Captura cada mensaje crudo. Si el .ndjson de la sesión ya está abierto, escribe
  // en vivo; si no, acumula en el búfer de apertura (`{t, line}`) que se volcará al
  // abrir el fichero. El búfer se poda por TIEMPO: solo conserva la ráfaga reciente
  // (últimos RAW_PRELUDE_WINDOW_MS), así el fichero empieza en el init/grid de la
  // sesión real y no arrastra la cháchara del silencio previo.
  _rawCapture(raw) {
    if (!this._rawLogEnabled) return;
    // El grid se cachea aparte y sin caducidad: Apex solo lo manda al conectar y
    // una sesión larga sin reconexión (un 24h) lo deja fuera de la ventana de
    // prólogo. Ver _openSessionRawLog.
    if (RAW_GRID_RE.test(raw)) this._lastGridRaw = raw;
    const now  = Date.now();
    const line = JSON.stringify({ t: now, raw }) + '\n';
    if (this._rawLog) {
      try { this._rawLog.write(line); } catch(e) {}
    } else {
      this._rawPrelude.push({ t: now, line });
      // Poda por tiempo (entradas ordenadas por t → basta descartar por delante).
      const cutoff = now - RAW_PRELUDE_WINDOW_MS;
      while (this._rawPrelude.length && this._rawPrelude[0].t < cutoff) this._rawPrelude.shift();
      // Backstop de memoria por si un burst inunda dentro de la ventana.
      while (this._rawPrelude.length > RAW_PRELUDE_MAX) this._rawPrelude.shift();
    }
  }

  // rowIds (r91327) que aparecen en un texto crudo de Apex, sea el grid o una
  // línea ya serializada del prólogo.
  _rawRowIds(text, out = new Set()) {
    const re = /\br(\d+)c\d+/g;
    let m;
    while ((m = re.exec(text))) out.add(m[1]);
    return out;
  }

  // ¿El grid cacheado describe la sesión que está en curso? Apex reasigna los
  // rowId en cada evento: un grid ajeno daría colMap pero ninguna fila casaría,
  // y el dorsal se leería del propio rowId (transponders de 5 cifras, el bug de
  // la sesión 1075) — peor que no tener grid. Se exige el mismo solape que usa
  // el parser para dar dos parrillas por la misma sesión.
  _cachedGridFitsSession() {
    if (!this._lastGridRaw) return false;
    const enVivo = new Set();
    for (const e of this._rawPrelude) this._rawRowIds(e.line, enVivo);
    if (!enVivo.size) return false;   // sin tráfico reciente no hay contra qué contrastar
    const enGrid = this._rawRowIds(this._lastGridRaw);
    let comunes = 0;
    for (const r of enVivo) if (enGrid.has(r)) comunes++;
    return comunes >= enVivo.size * RAW_GRID_MATCH_MIN;
  }

  // Título de sesión → parte de nombre de fichero segura (sin acentos, espacios ni
  // '/'); vacío/desconocido → 'sin-titulo'.
  _rawTitleSlug(title) {
    const clean = (title || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '-')
      .replace(/-+/g, '-').replace(/^-|-$/g, '')
      .slice(0, 60);
    return clean || 'sin-titulo';
  }

  // Abre el .ndjson de la sesión confirmada y vuelca el búfer de apertura.
  _openSessionRawLog(title) {
    if (!this._rawLogEnabled || this._rawLog) return;
    try {
      const dir = path.join(__dirname, 'recordings');
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const file  = path.join(dir, `${this.slug}_${this._rawTitleSlug(title)}_${stamp}.ndjson`);
      const stream = fs.createWriteStream(file, { flags: 'a' });
      // Los fallos de E/S (disco lleno, permisos, descriptores) llegan como evento
      // 'error' asíncrono: sin listener mataban el proceso entero (todos los
      // circuitos). Se pierde solo el raw log de este circuito.
      stream.on('error', (e) => {
        console.error(`[${this.slug}] Raw log error:`, e.code || e.message);
        if (this._rawLog === stream) { this._rawLog = null; this._rawLogPath = null; }
      });
      this._rawLog     = stream;
      this._rawLogPath = file;
      // Sin grid, el .ndjson no es reproducible: al releerlo no hay colMap y la
      // mayoría de las vueltas se pierden. Si la ventana de prólogo ya lo podó,
      // se antepone el último grid conocido —siempre que sea de esta sesión—,
      // sellado a la hora de apertura para no falsear la línea temporal.
      if (!this._rawPrelude.some(e => e.line.includes('grid|')) && this._cachedGridFitsSession()) {
        try { this._rawLog.write(JSON.stringify({ t: Date.now(), raw: this._lastGridRaw }) + '\n'); } catch(e) {}
      }
      if (this._rawPrelude.length) {
        try { this._rawLog.write(this._rawPrelude.map(e => e.line).join('')); } catch(e) {}
      }
      this._rawPrelude = [];
      console.log(`[${this.slug}] Raw log: recordings/${path.basename(file)}`);
    } catch(e) {
      console.error(`[${this.slug}] No se pudo abrir raw log:`, e.message);
    }
  }

  _closeSessionRawLog() {
    if (this._rawLog) { try { this._rawLog.end(); } catch(e) {} }
    this._rawLog     = null;
    this._rawLogPath = null;
  }

  _onLap(dorsal, name, teamName, lapMs, lapNumber, timestamp, category, isPitLap, sectors) {
    this._lastLapAt = Date.now();
    this._staleReconnects = 0;
    // Raw log por sesión: la 1ª vuelta real confirma actividad → abre el .ndjson
    // (independiente de `recording`, que solo gobierna la escritura en BD). Si el
    // fichero se cerró por inactividad a mitad de sesión, la siguiente vuelta lo
    // reabre.
    if (this._rawLogEnabled && !this._rawLog) {
      const { title1, title2 } = this.parser.getState();
      this._openSessionRawLog([title1, title2].filter(Boolean).join(' · '));
    }

    // Sin grabar no hay sesión ni BD, pero el móvil del piloto sigue necesitando el stint
    if (!this.recording) { this._trackStintLap(dorsal, lapMs, category, isPitLap); return; }
    if (!this.sessionId) {
      // Primera vuelta real. Antes de crear sesión, mirar si esto es la
      // continuación de una que quedó abierta por un reinicio del proceso.
      if (!this._resumeChecked) {
        this._resumeChecked = true;
        this._tryResumeSession();
      }
    }
    if (!this.sessionId) {
      // Primera vuelta real → crear sesión
      const { title1, title2 } = this.parser.getState();
      const title = [title1, title2].filter(Boolean).join(' · ') || null;
      this.sessionId = db.createSession(this.slug, this.name, title);
      this.pitEvents = [];
      this._stintLaps.clear();
      this._clearFastPit();
      this._lapCount = 0;
      // Auto-guardar snapshot cada 10s
      if (this._saveTimer) clearInterval(this._saveTimer);
      this._saveTimer = setInterval(() => this._saveSnapshot(), 10000);
    }
    this._lapCount++;
    const cleanName = (name || '').replace(/\s*\[\d+:\d+\]\s*$/, '').trim();
    db.insertLap(this.sessionId, dorsal, cleanName, teamName || null, lapMs, lapNumber, timestamp, category || null, !!isPitLap, sectors || null);
    this._trackStintLap(dorsal, lapMs, category, isPitLap);
  }

  _onQualityStint(r) {
    if (!this.recording || !this.sessionId) return;
    try { db.insertQualityStint(this.sessionId, r); }
    catch (e) { if (this._qualityErr++ < 5) console.error(`[${this.slug}] Calidad: no se pudo guardar el stint:`, e.message); }
  }

  _trackStintLap(dorsal, lapMs, category, isPitLap) {
    const sd = String(dorsal);
    this._stintLaps.set(sd, (this._stintLaps.get(sd) || 0) + 1);
    if (category) this._category.set(sd, category);
    if (!isPitLap && lapMs > 0 && (this._newStint.has(sd) || !(this._stintBest.get(sd) <= lapMs))) {
      this._stintBest.set(sd, lapMs);
      this._newStint.delete(sd);
    }
  }

  // Se ejecuta UNA vez por arranque, en la primera vuelta. Si hay una sesión
  // abierta de este circuito y el estado en pista demuestra que es la misma
  // carrera, se continúa escribiendo en ella. Si no lo demuestra, se cierra
  // (evita que se acumulen sesiones colgadas con is_active=1, que es lo que
  // dejaba cada reinicio) y se crea una nueva como siempre.
  // El ancla de inicio de carrera NO se restaura a mano: el tracker la
  // reconstruye sola del histórico que Apex reenvía en el primer `com|`.
  _tryResumeSession() {
    let cand = null;
    try { cand = db.getResumableSession(this.slug); } catch (e) { return false; }
    if (!cand) return false;

    const snap = db.getSnapshot(cand.id);
    if (!canResumeSession(snap, this.parser.getState(), Date.now())) {
      // Se cierra con su ÚLTIMA actividad real, no con la hora de ahora: estas
      // sesiones pueden llevar semanas colgadas y sellarlas hoy sería mentir.
      const fin = cand.last_lap_at || (snap && snap.timestamp) || cand.started_at || undefined;
      try { db.endSession(cand.id, fin); } catch (e) {}
      console.log(`[${this.slug}] Sesión abierta #${cand.id} no continúa la de ahora → cerrada`);
      return false;
    }

    this.sessionId  = cand.id;
    this.pitEvents  = Array.isArray(snap.pitEvents)  ? snap.pitEvents  : [];
    this.raceEvents = Array.isArray(snap.raceEvents) ? snap.raceEvents : [];
    this._lapCount  = cand.lap_count || 0;
    if (this._saveTimer) clearInterval(this._saveTimer);
    this._saveTimer = setInterval(() => this._saveSnapshot(), 10000);
    console.log(`[${this.slug}] Reanudada sesión #${cand.id} tras reinicio (${this._lapCount} vueltas ya grabadas)`);
    // Normas de calidad de los stints ya grabados (si no, todo empezaría sin norma)
    try {
      const n = this._quality.seed(db.getLapsBySession(cand.id), db.getPitEventsBySession(cand.id), Date.now());
      if (n) console.log(`[${this.slug}] Calidad: ${n} stints grabados como norma`);
    } catch (e) { console.error(`[${this.slug}] Calidad: no se pudieron cargar las normas:`, e.message); }
    // Lo que rodó mientras el logger estaba caído: se recupera de Apex.
    this._scheduleGapFill({ from: cand.last_lap_at || (snap && snap.timestamp) || cand.started_at, to: Date.now() });
    return true;
  }

  _onPit(dorsal, eventType, standsCount, timestamp, pitDurationSec) {
    if (this.recording && !this.sessionId) return;
    // Sin grabar no se toca la BD, pero el evento sigue en memoria: de él salen el crono
    // de box y el stint del móvil del piloto (pitInAt, stintStartAt).
    if (this.recording) {
      // pitDur = duración oficial (crono otr) de la parada, en el evento 'out'.
      // Se persiste en ms (coherente con lap_time_ms); null si el circuito no lo expone.
      const durationMs = (eventType === 'out' && pitDurationSec != null)
        ? Math.round(pitDurationSec * 1000) : null;
      db.insertPitEvent(this.sessionId, dorsal, eventType, standsCount, timestamp, durationMs);
    }
    const ev = { dorsal, event: eventType, time: timestamp, standsCount };
    if (eventType === 'out' && pitDurationSec != null) ev.pitDur = pitDurationSec;
    this.pitEvents.push(ev);
    if (eventType === 'out') this._stintLaps.set(String(dorsal), 0);
    const sd = String(dorsal);
    if (eventType === 'in' && !this._inBox.has(sd)) {
      this._inBox.add(sd);
      this._sendFastPit(sd, timestamp);
    }
    if (eventType === 'out') {
      this._inBox.delete(sd);
      this._newStint.add(sd);
    }
  }

  _clearFastPit() {
    this._stintBest.clear();
    this._newStint.clear();
    this._inBox.clear();
  }

  // Aviso a los móviles de piloto: entra en box un kart con una de las 5 mejores
  // vueltas del stint entre los que ruedan (dentro de su clase si Apex la manda).
  _sendFastPit(dorsal, at) {
    const best = this._stintBest.get(dorsal);
    // Sin vueltas en este stint (entra justo tras salir) no hay nada que comparar
    if (best == null || this._newStint.has(dorsal) || !this.pilotSubscribers.size) return;
    const cat = this._category.get(dorsal) || null;
    let rank = 1;
    for (const [d, ms] of this._stintBest) {
      if (d === dorsal || ms >= best) continue;
      if (cat && this._category.get(d) && this._category.get(d) !== cat) continue;
      rank++;
    }
    if (rank > 5) return;
    const msg = JSON.stringify({ type: 'fast_pit', dorsal, rank, bestLapMs: best, at });
    for (const [d, clients] of this.pilotSubscribers) {
      if (d === dorsal) continue;
      const myCat = this._category.get(d);
      if (cat && myCat && myCat !== cat) continue;
      for (const ws of clients) {
        if (ws.readyState === 1) try { ws.send(msg); } catch(e) {}
      }
    }
  }

  // Relevo de piloto (tiempo oficial [h:mm] de Apex): se guarda con los minutos
  // acumulados del piloto saliente y del entrante.
  _onDriverChange(dorsal, fromDriver, toDriver, timestamp, fromMin, toMin) {
    if (!this.recording || !this.sessionId) return;
    db.insertDriverChange(this.sessionId, dorsal, fromDriver, toDriver, fromMin, toMin, timestamp);
  }

  // ── Relleno de huecos con el historial de Apex (request.php) ─────────

  _scheduleGapFill(window) {
    const sid = this.sessionId;
    for (const d of GAP_FILL_DELAYS_MS) {
      this._gapFillTimers.push(setTimeout(() => {
        if (this.sessionId !== sid) return;
        this._gapFill(window).catch(e => console.error(`[${this.slug}] gapFill:`, e.message));
      }, d));
    }
  }

  _clearGapFill() {
    this._gapFillTimers.forEach(t => clearTimeout(t));
    this._gapFillTimers = [];
  }

  // ── Copia de la tanda archivada en Apex (request.php S#) ─────────────

  // Lo que identifica a la sesión en el archivo: sus filas de Apex. Las del
  // parser (con dorsal) y las grabadas sin parrilla (rowId como dorsal, sin piloto).
  _archiveJob() {
    const sid = this.sessionId;
    const rowIds = new Set(this.parser.getKartIds().map(k => k.rowId.replace(/^r/, '')));
    for (const l of db.getLapsBySession(sid)) if (!l.name && l.dorsal) rowIds.add(String(l.dorsal));
    return { sid, rowIds, port: this._apexHttpPort || this.port - 3 };
  }

  _scheduleArchiveBackup() {
    const sid = this.sessionId;
    if (!sid || this._archiveDone.has(sid)) return;
    this._archiveDone.add(sid);
    if (this._archiveDone.size > ARCHIVE_JOBS_MAX) this._archiveDone.delete(this._archiveDone.values().next().value);
    const job = this._archiveJob();
    let done = false;
    for (const d of ARCHIVE_DELAYS_MS) {
      this._archiveTimers.push(setTimeout(() => {
        if (done) return;
        this._archiveBackup(job)
          .then(ok => { done = done || ok; })
          .catch(e => console.error(`[${this.slug}] Archivo Apex:`, e.message));
      }, d));
    }
  }

  // true = terminado (copia guardada, o el circuito no archiva); false = reintentar.
  async _archiveBackup({ sid, rowIds, port }) {
    const list = ApexArchive.parseSessionList(await this._apexRequest(port, 'S#'));
    if (!list.length) return true;
    let match = null, text = null;
    for (const s of list) {
      const t = await this._apexRequest(port, `S#${s.id}`);
      const a = ApexArchive.readArchive(t);
      if (ApexArchive.pickArchive([a], rowIds)) { match = a; text = t; break; }
    }
    if (!match) { console.log(`[${this.slug}] Archivo Apex: la sesión #${sid} no está entre las ${list.length} archivadas`); return false; }

    try {
      if (!fs.existsSync(this._archiveDir)) fs.mkdirSync(this._archiveDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const file = path.join(this._archiveDir, `${this.slug}_${this._rawTitleSlug(match.title)}_s${sid}_${stamp}.apex-archive.txt`);
      fs.writeFileSync(file, text);
    } catch (e) { console.error(`[${this.slug}] Archivo Apex: no se pudo guardar:`, e.message); }

    let laps = 0;
    const plan = ApexArchive.planRepair(db.getLapsBySession(sid), match.rows);
    for (const r of plan) laps += db.repairLapIdentity(sid, r.from, r.to, r.name);
    const ses = db.getAllSessions().find(s => s.id === sid);
    const retitled = !!(match.title && ses && ses.title !== match.title);
    if (retitled) db.updateSessionTitle(sid, match.title);
    console.log(`[${this.slug}] Archivo Apex: copia de la sesión #${sid} ("${match.title}") guardada` +
      (plan.length ? `; ${laps} vueltas de ${plan.length} karts reparadas` : '') +
      (retitled ? `; título "${ses.title}" → "${match.title}"` : ''));
    return true;
  }

  async _apexRequest(port, req) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(APEX_REQUEST_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'XMLHttpRequest' },
        body: `port=${port}&request=${encodeURIComponent(req)}`,
        signal: controller.signal,
      });
      const t = (await res.text()).trim();
      return t === 'error' ? '' : t;
    } finally { clearTimeout(timer); }
  }

  // Historial (.L vueltas + .P paradas) de varios karts, en lotes encadenados.
  async _fetchApexHistory(port, ids) {
    let text = '';
    for (let i = 0; i < ids.length; i += GAP_FILL_BATCH) {
      const req = GapFill.historyRequest(ids.slice(i, i + GAP_FILL_BATCH));
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      try {
        const res = await fetch(APEX_REQUEST_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'XMLHttpRequest' },
          body: `port=${port}&request=${req}`,
          signal: controller.signal,
        });
        const t = (await res.text()).trim();
        if (t && t !== 'error') text += t + '\n';
      } finally { clearTimeout(timer); }
    }
    return text;
  }

  // Auditoría de completitud: toda la sesión hasta hace LAP_AUDIT_MARGIN_MS.
  // Solo con la sesión viva y Apex conectado (tras un corte ya actúa el relleno
  // programado). Deja el resultado en getInfo().lapAudit para /api/status.
  async _runLapAudit() {
    if (!this.sessionId || !this.recording || !this.connected || this.parser.sessionFinished) return null;
    const sid = this.sessionId;
    const r = await this._gapFill({ from: 0, to: Date.now() - LAP_AUDIT_MARGIN_MS }, 'Auditoría de vueltas');
    if (this.sessionId !== sid) return null;
    const prev = this._lapAudit && this._lapAudit.sessionId === sid ? this._lapAudit : { totalLaps: 0, totalPits: 0 };
    this._lapAudit = { sessionId: sid, at: Date.now(), laps: r.laps, pits: r.pits,
                       totalLaps: prev.totalLaps + r.laps, totalPits: prev.totalPits + r.pits };
    return this._lapAudit;
  }

  // Inserta las vueltas y paradas de la ventana [from, to] que Apex tiene y la
  // BD no (ver gap-fill.js). Devuelve cuántas insertó.
  async _gapFill(window, label = 'Relleno de hueco desde Apex') {
    const none = { laps: 0, pits: 0 };
    if (!this.sessionId || !this.recording) return none;
    const sid = this.sessionId;
    // Puerto de request.php = puerto WS − 3 (configPort de Apex en todos los
    // circuitos que publican config.js). No se lee config.js: da 404 donde la
    // página de Apex no se llama como el slug (Campillos, Cabanillas…).
    const port = this._apexHttpPort || this.port - 3;
    const karts = this.parser.getKartIds();
    if (!karts.length) return none;
    const text = await this._fetchApexHistory(port, karts.map(k => k.rowId.replace('r', '')));
    if (this.sessionId !== sid) return none;
    if (!text) { console.log(`[${this.slug}] ${label}: Apex no devolvió historial`); return none; }

    const dbLaps = db.getLapsBySession(sid);
    const dbPits = db.getPitEventsBySession(sid);
    const equipos = this.parser.getState().equipos;
    const apex = karts.map(k => {
      const id = k.rowId.replace('r', '');
      return { dorsal: String(k.dorsal), laps: GapFill.parseLaps(text, id), pits: GapFill.parsePits(text, id) };
    });
    const offset = GapFill.sessionOffset(Object.fromEntries(apex.map(a => [a.dorsal, a.pits])), dbPits);

    let laps = 0, pits = 0;
    for (const a of apex) {
      const mine = dbLaps.filter(l => String(l.dorsal) === a.dorsal);
      const ref = mine[mine.length - 1];
      const category = (equipos.find(e => String(e.dorsal) === a.dorsal) || {}).category || null;
      for (const l of GapFill.planLaps({ apexLaps: a.laps, apexPits: a.pits, dbLaps: mine, window })) {
        db.insertLap(sid, a.dorsal, ref ? ref.name : null, ref ? ref.team_name : null, l.ms, l.lapNumber, l.timestamp, category, l.isPitLap, l.sectors || null);
        laps++;
      }
      const myPits = dbPits.filter(e => String(e.dorsal) === a.dorsal);
      for (const p of GapFill.planPits({ apexPits: a.pits, dbPits: myPits, offset, window })) {
        db.insertPitEvent(sid, a.dorsal, p.eventType, p.standsCount, p.timestamp, p.durationMs);
        const ev = { dorsal: a.dorsal, event: p.eventType, time: p.timestamp, standsCount: p.standsCount };
        if (p.durationMs != null) ev.pitDur = p.durationMs / 1000;
        this.pitEvents.push(ev);
        pits++;
      }
    }
    if (laps || pits) {
      this.pitEvents.sort((x, y) => x.time - y.time);
      this._lapCount += laps;
    }
    // Siempre deja rastro: un relleno que no hace nada sin avisar ya ocultó un fallo.
    console.log(`[${this.slug}] ${label}: ${laps} vueltas, ${pits} eventos de parada` +
      (offset == null ? ' (paradas sin ancla: no se rellenan)' : ''));
    return { laps, pits };
  }

  _onState(state) {
    // Calidad de kart: con CADA estado (no solo los que se emiten), para que el
    // filtro de tráfico vea todos los pases. Un fallo aquí nunca para el logger.
    try { this._quality.update(state.equipos); }
    catch (e) { if (this._qualityErr++ < 5) console.error(`[${this.slug}] Calidad de kart:`, e.message); }
    // Throttle broadcast
    const now = Date.now();
    if (now - this._lastBroadcast < BROADCAST_INTERVAL_MS) return;
    this._lastBroadcast = now;
    // Solo últimas 10 vueltas en live — el historial completo va en el snapshot
    // inicial. lapHistoryTotal (vueltas contadas por el parser, que siguen
    // subiendo aunque el historial esté recortado a 1500) permite al
    // cliente fusionar por contador en vez de deduplicar por valor de vuelta.
    const liveData = {
      ...state,   // incluye flag (bandera cruda del panel)
      raceStopped: this._flagTracker.stopped,
      equipos: state.equipos.map(e => ({
        ...e,
        lapHistoryTotal: e.lapTotal ?? (e.lapHistory || []).length,
        lapHistory: (e.lapHistory || []).slice(-10),
        kq: this._quality.of(e.dorsal),
      })),
    };
    this._broadcast({ type: 'live', data: liveData });

    // Emitir datos filtrados a subscriptores piloto
    this._broadcastPilots(state);
  }

  _broadcastPilots(state) {
    if (!this.pilotSubscribers.size) return;
    for (const [dorsal, clients] of this.pilotSubscribers) {
      if (!clients.size) continue;
      const kart = state.equipos.find(e => String(e.dorsal) === String(dorsal));
      if (!kart) continue;

      // Calcular gapBehind: interval del kart en pos+1
      const sorted = [...state.equipos].sort((a, b) => (a.pos || 999) - (b.pos || 999));
      const myIdx  = sorted.findIndex(e => String(e.dorsal) === String(dorsal));
      const behind = myIdx >= 0 && myIdx + 1 < sorted.length ? sorted[myIdx + 1] : null;

      const ahead = myIdx > 0 ? sorted[myIdx - 1] : null;

      const msg = JSON.stringify({
        type:       'pilot',
        pos:        kart.pos,
        gap:        kart.gap,
        interval:   ahead ? _pilotInterval(kart, ahead) : kart.interval,
        gapBehind:  behind ? _pilotInterval(behind, kart) : null,
        lastLap:    kart.lastLap,
        bestLap:    kart.bestLap ?? null,
        laps:       kart.tours ?? null,
        // En la vuelta de salida (so) Apex deja pit=true hasta el siguiente sector: no es 'en box'
        pit:        !!kart.pit && kart.pitState !== 'out',
        now:        Date.now(),
        clock:      this._adjustedClock(),
        ...this._pilotTimes(dorsal, kart),
      });

      for (const ws of clients) {
        if (ws.readyState === 1) try { ws.send(msg); } catch(e) {}
      }
    }
  }

  _onSessionEnd() {
    // Al reconectar, el init de Apex repite la bandera de la tanda ya acabada: sin
    // vueltas nuevas desde el fin no es otra bandera, y volver a cerrar pisaba la
    // hora de fin real (y el snapshot) con la de la reconexión (Campillos #3878).
    if (this.sessionId && this._endedAt && !(this._lastLapAt > this._endedAt)) return;
    console.log(`[${this.slug}] Sesión #${this.sessionId} finalizada (bandera)`);
    if (this.sessionId) {
      this._saveSnapshot();
      db.endSession(this.sessionId);
      this._endedAt = Date.now();   // hora real de fin: _onNewSession no debe pisarla
      this._scheduleArchiveBackup();
    }
    // El ancla ya quedó en el snapshot final; que no la herede la sesión siguiente
    this._raceTracker.clear();
    this._flagTracker.reset();
  }

  // `saliente` es el estado del parser JUSTO ANTES de que limpiara la parrilla:
  // sin él, el snapshot final de la sesión que termina se guardaba vacío y el
  // informe de carrera perdía la clasificación oficial de Apex.
  _onNewSession(saliente) {
    console.log(`[${this.slug}] Nueva sesión detectada`);
    this._closeSessionRawLog();   // finaliza el .ndjson de la sesión anterior
    if (this.sessionId) {
      this._saveSnapshot(saliente);
      this._scheduleArchiveBackup();   // tanda acabada sin bandera
      // Fin real: la bandera a cuadros o, si la tanda acabó en silencio, la última
      // vuelta. Antes se sellaba con la hora de detección de la sesión SIGUIENTE
      // (horas o días después) y las duraciones de logger-stats salían infladas.
      db.endSession(this.sessionId, this._endedAt || this._lastLapAt || Date.now());
    }
    this._endedAt = null;
    this.sessionId = null;
    this._clearGapFill();
    this._outageFrom = null;
    this.pitEvents = [];
    this.raceEvents = [];
    this._messages = [];
    this._lapCount = 0;
    this._lastClock = null;
    this._stintLaps.clear();
    this._pitInGuess.clear();
    this._clearFastPit();
    this._category.clear();
    this._flagTracker.reset();
    // La verde de la sesión entrante suele llegar ANTES de que el parser detecte
    // la sesión nueva (primer grid/vueltas) → un ancla reciente se conserva;
    // una vieja (carrera anterior acabada sin bandera) se descarta.
    this._raceTracker.onNewSession();
    this._quality.reset();
    if (this._saveTimer) { clearInterval(this._saveTimer); this._saveTimer = null; }
    // Aviso a la app: reinicia su estado derivado (stints, paradas, cola) en vez
    // de arrastrar el de la sesión anterior. Lleva el ancla de salida vigente.
    this._broadcast({ type: 'newSession', raceStart: this._raceTracker.raceStart || null });
  }

  _onTitle(title) {
    if (!this.sessionId) return;
    // Sin bandera la sesión sigue abierta: tras >10 min sin vueltas el título es
    // de lo siguiente que abre Apex, no un título tardío de esta (sevilla #3425).
    if (Date.now() - this._lastLapAt > 600000) return;
    db.updateSessionTitle(this.sessionId, title);
    console.log(`[${this.slug}] Título de sesión actualizado: "${title}"`);
  }

  _onCountdown(ms, mode) {
    // mode: 'countdown' | 'count' (ascendente) | 'stop'
    if (mode === 'stop' || ms == null) {
      this._lastClock = { ms: null, mode: 'stop', at: Date.now() };
    } else {
      this._lastClock = { ms, mode, at: Date.now() };
    }
    this._broadcast({ type: 'clock', ms: this._lastClock.ms, mode: this._lastClock.mode });
  }

  // Reloj de Apex ajustado a ahora (el último valor llegó hace un rato).
  _adjustedClock() {
    const c = this._lastClock;
    if (!c) return null;
    if (c.mode === 'stop' || c.ms == null) return { ms: null, mode: 'stop' };
    const elapsed = Date.now() - c.at;
    return { ms: c.mode === 'count' ? c.ms + elapsed : c.ms - elapsed, mode: c.mode };
  }

  // Box y stint de un dorsal, con las horas del VPS (el móvil las pasa a la suya).
  _pilotTimes(dorsal, kart) {
    const d = String(dorsal);
    let lastIn = null, lastOut = null;
    for (const ev of this.pitEvents) {
      if (String(ev.dorsal) !== d) continue;
      if (ev.event === 'in'  && (lastIn  == null || ev.time > lastIn))  lastIn  = ev.time;
      if (ev.event === 'out' && (lastOut == null || ev.time > lastOut)) lastOut = ev.time;
    }
    const rs = this._raceTracker.raceStart;
    let pitInAt = lastIn != null && (lastOut == null || lastIn > lastOut) ? lastIn : null;
    // Ya en box cuando llegó la parrilla (el 'in' cayó en una reconexión): sin evento, se
    // deduce de pitS y se fija para que el crono del móvil no salte. Sin sesión no: es el
    // kart parado en parrilla antes de la salida, no una parada.
    if (pitInAt != null || !this.sessionId || kart?.pitState !== 'in') {
      this._pitInGuess.delete(d);
    } else {
      if (!this._pitInGuess.has(d)) this._pitInGuess.set(d, Date.now() - (kart.pitS || 0) * 1000);
      pitInAt = this._pitInGuess.get(d);
    }
    return {
      pitInAt,
      stintStartAt: lastOut != null ? lastOut : (rs ? rs.at : null),
      stintLaps:    this._stintLaps.has(d) ? this._stintLaps.get(d) : null,
    };
  }

  // ── Cronograma oficial (canal com| de dirección de carrera) ─────────────
  // Toda la lógica de extracción y anclaje vive en el tracker compartido
  // (createRaceStartTracker en apex-protocol.js). Aquí solo se le pasa el html,
  // se le dice si hay carrera en marcha (para conservar el ancla en reanudación)
  // y, cuando devuelve un ancla nueva, se difunde a los subscriptores.
  _onComment(html) {
    const raceInProgress = !!this.sessionId && !this.parser.sessionFinished;
    const rs = this._raceTracker.ingest(html, { raceInProgress });
    if (rs) {
      console.log(`[${this.slug}] Salida oficial ${rs.clock} (${rs.source})`);
      this._broadcast({ type: 'raceStart', at: rs.at, clock: rs.clock, source: rs.source });
    }
  }

  // ── Mensajes de dirección de carrera (canal msg|) ───────────────────────
  // Sanciones y avisos con su motivo literal, ya clasificados por el parser
  // compartido. Las mejores vueltas del evento NO se difunden: son 684 de los
  // 887 mensajes distintos del corpus y ahogarían la señal en el cliente.
  _onMessage(info) {
    if (!info || info.kind === 'best') return;
    this._emitMessage({ ...info, ts: Date.now() });
  }

  // ── Avisos de la organización en el tablón (canal com|) ─────────────────
  // Lo que dirección de carrera escribe en el tablón y no sale por msg| (avisos
  // por dorsal y generales: cierre de pit, cambio de sentido…). El tracker
  // compartido entrega solo las entradas nuevas; las que ya estaban al conectar
  // el logger (history) se guardan para el snapshot pero no se difunden.
  _onComBoard(html) {
    for (const m of this._comTracker.ingest(html)) this._emitMessage({ ...m, ts: Date.now() });
  }

  _emitMessage(msg) {
    this._messages.push(msg);
    if (this._messages.length > MAX_SESSION_MESSAGES) this._messages.shift();
    if (!msg.history) this._broadcast({ type: 'message', ...msg });
  }

  // ── Bandera del panel de luces (verde/roja/amarilla) ────────────────────
  // Se difunde la bandera cruda para el cartel del cliente y, cuando el tracker
  // detecta detención/reanudación reales (roja con carrera activa → verde), se
  // registra el evento en la sesión (va en el snapshot persistido).
  _onFlag(flag, ctx) {
    const ev = this._flagTracker.ingest(flag, ctx || {});
    this._broadcast({ type: 'flag', flag, raceStopped: this._flagTracker.stopped });
    if (!ev) return;
    if (ev.type === 'stopped') {
      console.warn(`[${this.slug}] 🔴 Carrera DETENIDA (bandera roja con carrera activa)`);
      if (this.sessionId) this.raceEvents.push({ type: 'stopped', time: ev.at });
    } else if (ev.type === 'resumed') {
      const secs = ev.durationMs != null ? Math.round(ev.durationMs / 1000) : '?';
      console.log(`[${this.slug}] 🟢 Carrera REANUDADA tras ${secs}s detenida`);
      if (this.sessionId) this.raceEvents.push({ type: 'resumed', time: ev.at, durationMs: ev.durationMs });
    }
    if (this.sessionId) this._saveSnapshot();
  }

  // ── Subscriptores WebSocket ───────────────────────────────────────────

  subscribe(ws) {
    this.subscribers.add(ws);
    ws.on('close', () => this.subscribers.delete(ws));
    ws.on('error', () => this.subscribers.delete(ws));
    // Enviar snapshot histórico completo de inmediato
    this._sendHistoryTo(ws);
  }

  subscribePilot(ws, dorsal) {
    const key = String(dorsal);
    // Resuscripción desde la misma conexión (la app cambia de dorsal o de piloto):
    // fuera de cualquier otro dorsal para no recibir datos de dos karts.
    for (const [d, set] of this.pilotSubscribers) if (d !== key) set.delete(ws);
    if (!this.pilotSubscribers.has(key)) this.pilotSubscribers.set(key, new Set());
    this.pilotSubscribers.get(key).add(ws);
    if (!this._pilotHooked) this._pilotHooked = new WeakSet();
    if (!this._pilotHooked.has(ws)) {
      this._pilotHooked.add(ws);
      const off = () => { for (const set of this.pilotSubscribers.values()) set.delete(ws); };
      ws.on('close', off);
      ws.on('error', off);
    }
    ws.send(JSON.stringify({ type: 'pilot_ack', slug: this.slug, dorsal: key }));
  }

  _sendHistoryTo(ws) {
    if (ws.readyState !== WebSocket.OPEN) return;
    const state = this.parser.getState();

    // Contador de vueltas en memoria del parser — fijado ANTES del enriquecido
    // desde BD (que puede alargar lapHistory): los updates live diffean contra
    // este mismo contador, así el primer merge tras el snapshot cuadra.
    state.equipos.forEach(e => { e.lapHistoryTotal = e.lapTotal ?? (e.lapHistory || []).length; e.kq = this._quality.of(e.dorsal); });

    // Enriquecer lapHistory desde BD — más completo que el estado en memoria
    // (cubre reinicios del servidor o reconexiones a Apex mid-sesión)
    let pitEvents = [...this.pitEvents];
    if (this.sessionId) {
      try {
        const dbLaps = db.getLapsBySession(this.sessionId);
        const byDorsal = {};
        dbLaps.forEach(l => {
          if (!byDorsal[l.dorsal]) byDorsal[l.dorsal] = [];
          byDorsal[l.dorsal].push(parseFloat((l.lap_time_ms / 1000).toFixed(3)));
        });
        state.equipos.forEach(e => {
          const hist = byDorsal[e.dorsal];
          if (hist && hist.length > (e.lapHistory || []).length) {
            e.lapHistory = hist;
            e.lastLap    = hist[hist.length - 1];
            const valid  = hist.filter(t => t >= 20 && t < 300);
            if (valid.length) e.bestLap = Math.min(...valid);
          }
          // Recuperar nombre desde BD si el parser no lo tiene
          if (!e.name || e.name.startsWith('#')) {
            const lap = dbLaps.find(l => l.dorsal === e.dorsal && l.name);
            if (lap) e.name = lap.name;
          }
          // stintLapCount: vueltas desde el último pit out → permite al cliente reconstruir stintStartIdx
          const lastOut = this.pitEvents
            .filter(ev => String(ev.dorsal) === String(e.dorsal) && ev.event === 'out')
            .reduce((latest, ev) => !latest || ev.time > latest.time ? ev : latest, null);
          if (lastOut) {
            const dorsalLaps = dbLaps.filter(l => String(l.dorsal) === String(e.dorsal));
            e.stintLapCount = dorsalLaps.filter(l => l.timestamp > lastOut.time).length;
          }
        });
        // lapIdx de cada parada = vueltas que llevaba ese dorsal en ese instante,
        // contadas sobre el MISMO lapHistory que se envía. Con él la app saca las
        // vueltas del stint en que cada equipo llevó el kart que dejó en el box
        // (calidad de la cola al conectar tarde). Solo si ese historial cuadra con
        // la BD; si no, sin lapIdx y la app deja ese kart como desconocido.
        const lapTs = {};
        dbLaps.forEach(l => { (lapTs[l.dorsal] = lapTs[l.dorsal] || []).push(l.timestamp); });
        const sentLen = {};
        state.equipos.forEach(e => { sentLen[String(e.dorsal)] = (e.lapHistory || []).length; });
        pitEvents = pitEvents.map(ev => {
          const ts = lapTs[ev.dorsal] || lapTs[String(ev.dorsal)];
          if (!ts || ts.length !== sentLen[String(ev.dorsal)]) return ev;
          return { ...ev, lapIdx: ts.filter(t => t <= ev.time).length };
        });
      } catch(err) { console.error(`[${this.slug}] enrichHistory:`, err.message); }
    }

    const snapshot = { ...state, pitEvents, raceEvents: [...this.raceEvents] };
    if (this._raceTracker.raceStart) snapshot.raceStart = this._raceTracker.raceStart;
    snapshot.raceStopped = this._flagTracker.stopped;
    if (this._messages.length) snapshot.messages = this._messages;
    if (this._computeRatings) {
      try { snapshot.pilotRatings = this._computeRatings(this.slug); } catch(e) {}
    }
    // Reloj: reconstruir el countdown ajustado por el tiempo transcurrido desde
    // el último valor recibido, para que al conectar tarde el reloj ya esté sincronizado.
    const clock = this._adjustedClock();
    if (clock && clock.mode !== 'stop') snapshot.clock = clock;
    try { ws.send(JSON.stringify({ type: 'history', snapshot })); } catch(e) {}
  }

  _broadcast(msg) {
    const json = JSON.stringify(msg);
    this.subscribers.forEach(ws => {
      if (ws.readyState === WebSocket.OPEN) try { ws.send(json); } catch(e) {}
    });
  }

  _broadcastStatus(status) {
    this._broadcast({ type: 'status', slug: this.slug, status });
  }

  _saveSnapshot(state = null) {
    if (!this.sessionId) return;
    if (!state) state = this.parser.getState();
    const snap  = { ...state, pitEvents: this.pitEvents, raceEvents: this.raceEvents };
    if (this._raceTracker.raceStart) snap.raceStart = this._raceTracker.raceStart;
    snap.raceStopped = this._flagTracker.stopped;
    db.saveSnapshot(this.sessionId, snap);
  }

  // ── Info pública ──────────────────────────────────────────────────────

  getInfo() {
    // Frescura del feed: un socket "connected" puede estar congelado (half-open)
    // sirviendo datos viejos. lastDataAgo/stale lo hacen visible en /api/status
    // para poder detectarlo/alertarlo aunque el watchdog aún no haya reconectado.
    const dataAgoMs = this._lastDataAt ? Date.now() - this._lastDataAt : null;
    return {
      slug:          this.slug,
      name:          this.name,
      port:          this.port,
      connected:     this.connected,
      sessionActive: !!this.sessionId && !this.parser.sessionFinished,
      sessionId:     this.sessionId,
      lapCount:      this._lapCount,
      kartCount:     this.parser.kartCount,
      subscribers:   this.subscribers.size,
      recording:     this.recording,
      rawLog:        this._rawLogEnabled,
      rawLogFile:    this._rawLogPath ? path.basename(this._rawLogPath) : null,
      lastDataAgo:   dataAgoMs == null ? null : Math.round(dataAgoMs / 1000),
      stale:         this.connected && dataAgoMs != null && dataAgoMs > this._staleLimitMs(),
      // Última auditoría de completitud contra Apex: vueltas/paradas que faltaban
      // (y se insertaron) en esa pasada y en total en la sesión. null = sin auditar.
      lapAudit:      this._lapAudit && this._lapAudit.sessionId === this.sessionId
                       ? { at: this._lapAudit.at, laps: this._lapAudit.laps, pits: this._lapAudit.pits,
                           totalLaps: this._lapAudit.totalLaps, totalPits: this._lapAudit.totalPits }
                       : null,
    };
  }
}

module.exports = CircuitMonitor;
module.exports.canResumeSession = canResumeSession;
