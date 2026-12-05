// ── StintPro Logger Connector ─────────────────────────────────────────────
// Connects to the NAS logger instead of Apex directly.
// Same interface as Apex connector: connect(slug, onData, onStatus, onComment, port, onTitle, onMessage, onNewSession)
const LOGGER_DOWN_NOTICE_MS = 10000;  // un reinicio del VPS tarda ~6 s: no avisa
const LOGGER_DOWN_SWITCH_MS = 20000;

// ── Logger vivo pero sin datos de Apex ──────────────────────────────────────
// El VPS responde y aun así el panel se queda sin datos: el logger perdió su
// conexión con Apex (lo dice con un mensaje `status`) o se le congeló sin
// enterarse (silencio). Cambiar a Apex directo pierde el historial y no tiene
// vuelta, así que solo se hace con una prueba: una sonda abre Apex directo y,
// si allí hay karts pasando por meta mientras el logger calla, se cambia. Si
// Apex también calla (tanda acabada sin bandera, pista parada) no se toca nada.
const FEED_QUIET_NOTICE_MS = 30000;   // en carrera, silencio que ya se avisa
const FEED_QUIET_PROBE_MS  = 120000;  // el logger se resincroniza solo a los ~100 s: se le deja
const APEX_DOWN_NOTICE_MS  = 10000;   // el logger reintenta Apex cada 5 s
const APEX_DOWN_PROBE_MS   = 30000;
const PROBE_LISTEN_MS      = 30000;
const PROBE_RETRY_MS       = 60000;
const RACING_LAP_AGE_MS    = 180000;  // último pase más viejo que esto → nadie rueda
const RACING_MIN_KARTS     = 4;
// Prueba de karts rodando en el feed directo: un pase por meta (`r5|*|51234|`) o
// una celda de tiempo recién marcada (`r5c4|ti|51.234`; hay circuitos sin `|*|`).
const APEX_PASS_RE         = /(^|\n)r\d+(\|\*\|\d+|c\d+\|t[ibn]\|\d)/;
const APEX_BURST_RE        = /(^|\n)(init|grid)\|/;   // ráfaga de apertura: estado, no actividad

const Logger = {
  ws: null,
  slug: null,
  connected: false,
  onData: null,
  onStatus: null,
  _reconnectTimer: null,
  _serverUrl: null,
  _raceStart: null,   // ancla de salida oficial reenviada por el logger (type:'raceStart')
  _flag: null,        // última bandera del panel reenviada por el logger
  _raceStopped: false,// ¿carrera detenida por roja con carrera activa?
  _downNoticeTimer: null,
  _downSwitchTimer: null,
  _connectArgs: null,
  _racing: false,     // ¿el último dato del logger traía karts rodando?
  _apexDown: false,   // el logger ha dicho que perdió Apex
  _quietNoticeTimer: null,
  _quietProbeTimer: null,
  _apexDownNoticeTimer: null,
  _apexDownProbeTimer: null,
  _probe: null,       // WebSocket de la sonda a Apex directo
  _probeTimer: null,

  connect(slug, onData, onStatus, onComment, port, onTitle, onMessage, onNewSession) {
    this.slug = slug;
    this._clearDown();
    this._connectArgs = [slug, onData, onStatus, onComment, port, onTitle, onMessage, onNewSession];
    this.onNewSession = onNewSession || null;
    this.onData = onData;
    this.onStatus = onStatus;
    this.onMessage = onMessage || null;
    this._raceStart = null;
    this._flag = null;
    this._raceStopped = false;
    this._stopWatch();
    this._racing = false;
    this._apexDown = false;
    window.EnTraffic?.reset();
    if (this._reconnectTimer) { clearTimeout(this._reconnectTimer); this._reconnectTimer = null; }
    // Desarmar el socket anterior ANTES de cerrarlo: su onclose (async) vería
    // this.slug ya fijado y programaría una reconexión paralela a los 5s →
    // dos sockets vivos recibiendo live/history a la vez.
    this._disarm(this.ws); this.ws = null;

    // URL del logger — guardada en AppState o localStorage
    const loggerUrl = window.AppState?.loggerUrl || localStorage.getItem('stintpro_logger_url') || '';
    if (!loggerUrl) {
      if (this.onStatus) this.onStatus('error', '● Logger no configurado');
      return;
    }
    this._serverUrl = loggerUrl.replace(/\/$/, '');
    // Auth: se prefiere el ID token de Firebase (por usuario). La API key solo si el
    // admin la configura explícitamente; ya NO se incrusta ninguna key por defecto.
    this._apiKey = window.AppState?.loggerApiKey || localStorage.getItem('stintpro_logger_apikey') || '';
    this._doConnect();
  },

  _doConnect() {
    try {
      const wsUrl = this._serverUrl.replace('http://', 'ws://').replace('https://', 'wss://');
      if (this.onStatus) this.onStatus('connecting', '● Conectando al logger...');
      this.ws = new WebSocket(wsUrl);

      const ws = this.ws;
      this.ws.onopen = async () => {
        // Auth como primer mensaje: ID token de Firebase preferente; API key de reserva.
        const token = await this._getToken();
        // Pedir el token cede el turno: si entretanto se desconectó o se cambió
        // de fuente, este socket ya no es el vigente.
        if (this.ws !== ws) return;
        if (token) {
          this.ws.send(JSON.stringify({ type: 'auth', token }));
        } else if (this._apiKey) {
          this.ws.send(JSON.stringify({ type: 'auth', apikey: this._apiKey }));
        }
        // Suscribirse al circuito
        this.ws.send(JSON.stringify({ type: 'subscribe', slug: this.slug }));
        this.connected = true;
        if (this.onStatus) this.onStatus('connected', '● Logger conectado');
        window.Blackbox?.event('in', 'status', { conn: 'connected' });
      };

      this.ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          // Solo un mensaje normal demuestra que el logger sirve. Un error no:
          // con auth_timeout repetido el logger responde cada vez y, si eso
          // cancelara la cuenta atrás, nunca se pasaría a Apex.
          if (msg.type !== 'error') this._clearDown();
          window.Blackbox?.event('in', msg.type || 'msg', { bytes: evt.data.length, karts: msg?.data?.equipos?.length ?? msg?.snapshot?.equipos?.length });

          // Ancla de salida oficial (com|) reenviada por el logger. Se cachea y
          // se adjunta a los payloads live/history para que el dashboard la vea
          // igual que en modo directo (data.raceStart).
          if (msg.type === 'raceStart') {
            this._raceStart = { at: msg.at, clock: msg.clock, source: msg.source };
          }

          // El logger detectó una sesión nueva en el circuito (qualy → carrera):
          // trae el ancla de salida vigente (la verde suele llegar antes de que el
          // parser detecte la sesión) y el dashboard reinicia su estado derivado.
          if (msg.type === 'newSession') {
            this._raceStart = msg.raceStart || null;
            if (this.onNewSession) this.onNewSession();
          }

          // Sanción o aviso de dirección de carrera (canal msg|), ya clasificado
          // por el logger. Llega suelto, no dentro del payload live.
          if (msg.type === 'message' && this.onMessage) {
            this.onMessage(msg);
          }

          // Bandera del panel (roja/verde/amarilla). Se emite un payload ligero
          // _flagOnly para que el cartel reaccione al instante sin pisar equipos.
          if (msg.type === 'flag') {
            this._flag = msg.flag;
            this._raceStopped = !!msg.raceStopped;
            if (this.onData) this.onData({ _flagOnly: true, flag: this._flag, raceStopped: this._raceStopped });
          }

          // El logger avisa de que perdió (o recuperó) su conexión con Apex.
          if (msg.type === 'status') this._onApexStatus(msg.status);

          if (msg.type === 'live' && msg.data) this._noteFeed(msg.data);
          if (msg.type === 'history' && msg.snapshot) this._noteFeed(msg.snapshot);

          if (msg.type === 'live' && msg.data && this.onData) {
            if (this._raceStart && !msg.data.raceStart) msg.data.raceStart = this._raceStart;
            if (msg.data.raceStopped === undefined) msg.data.raceStopped = this._raceStopped;
            this.onData(msg.data);
          }

          // Reloj de sesión (countdown) reenviado por el logger — sincroniza ApexClock
          // igual que el conector directo a Apex, para que el cronómetro funcione vía logger.
          if (msg.type === 'clock' && window.ApexClock) {
            if (msg.mode === 'stop' || msg.ms == null) ApexClock.stop();
            else ApexClock.sync(msg.ms, msg.mode);
          }

          if (msg.type === 'history' && msg.snapshot && this.onData) {
            // Reloj reconstruido en el snapshot (ajustado por el logger) al conectar a mitad
            if (msg.snapshot.clock && window.ApexClock) {
              ApexClock.sync(msg.snapshot.clock.ms, msg.snapshot.clock.mode);
            }
            // El snapshot ya trae raceStart si el logger lo tenía; cachearlo para
            // los ticks live siguientes (que no lo reenvían).
            if (msg.snapshot.raceStart) this._raceStart = msg.snapshot.raceStart;
            else if (this._raceStart) msg.snapshot.raceStart = this._raceStart;
            // Igual con el estado de carrera detenida (bandera roja).
            if (msg.snapshot.raceStopped !== undefined) this._raceStopped = !!msg.snapshot.raceStopped;
            this._flag = msg.snapshot.flag || null;
            // Marcar como snapshot histórico para que el cliente reconstruya estado derivado
            this.onData({ ...msg.snapshot, _isHistory: true });
            // Mensajes de dirección de carrera ya emitidos en esta sesión: se listan
            // con su hora, sin encender luces (history).
            if (Array.isArray(msg.snapshot.messages) && this.onMessage)
              msg.snapshot.messages.forEach(m => this.onMessage({ ...m, history: true }));
          }

          if (msg.type === 'error') {
            const reason = msg.msg || msg.message || 'Error del servidor';
            if (this.onStatus) this.onStatus('error', `● Logger: ${reason}`);
            if (msg.fatal) {
              if (msg.msg === 'auth_timeout') {
                // El token tardó más de 10 s en renovarse (mala cobertura): no es
                // un rechazo. Se cierra y el reintento normal vuelve con token
                // fresco; si se repite, la cuenta atrás de logger caído pasa a Apex.
                this.ws && this.ws.close();
              } else if (window.ApexConnector === this) {
                // Rechazo de verdad: reintentar no lo arregla y Apex directo no
                // pide credenciales. Mejor datos sin historial que un panel muerto.
                this._failover('Logger rechazó la sesión · datos directos de Apex');
              } else {
                this.slug = null; this.ws && this.ws.close();
              }
            }
          }
        } catch(e) {
          window.Blackbox?.event('in', 'error', { fuente: 'logger', raw: String(evt.data).slice(0, 500) });
        }
      };

      this.ws.onerror = () => {
        this.connected = false;
        if (this.onStatus) this.onStatus('error', '● Error de conexión al logger');
        window.Blackbox?.event('in', 'status', { conn: 'error' });
        this._loggerDown();
      };

      this.ws.onclose = () => {
        this._loggerDown();
        this.connected = false;
        if (this.onStatus) this.onStatus('disconnected', '● Logger desconectado, reconectando...');
        window.Blackbox?.event('in', 'status', { conn: 'disconnected' });
        if (this.slug) this._reconnectTimer = setTimeout(() => this._doConnect(), 5000);
      };
    } catch(e) {
      if (this.onStatus) this.onStatus('error', '● No se pudo conectar al logger');
      this._loggerDown();
      this._reconnectTimer = setTimeout(() => this._doConnect(), 5000);
    }
  },

  // Quita los handlers y cierra el socket — un ws reemplazado no debe volver a
  // hablar (mensajes tardíos, onclose que reconecta).
  _disarm(ws) {
    if (!ws) return;
    ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
    try { ws.close(); } catch(e) {}
  },

  // Cuenta atrás de logger caído. Solo un mensaje la cancela: abrir no basta,
  // un socket que abre y se cierra sin datos no demuestra nada.
  _loggerDown() {
    if (!this.slug || this._downNoticeTimer) return;
    this._downNoticeTimer = setTimeout(() => {
      window.ConnBadge?.set('logger-down-badge', 'Logger caído · reconectando', 44);
    }, LOGGER_DOWN_NOTICE_MS);
    this._downSwitchTimer = setTimeout(() => this._failover(), LOGGER_DOWN_SWITCH_MS);
  },

  _clearDown() {
    if (this._downNoticeTimer) { clearTimeout(this._downNoticeTimer); this._downNoticeTimer = null; }
    if (this._downSwitchTimer) { clearTimeout(this._downSwitchTimer); this._downSwitchTimer = null; }
    window.ConnBadge?.set('logger-down-badge', null);
  },

  // Sin vuelta automática: un segundo cambio de fuente en carrera arriesga más
  // que seguir en Apex, y la radio tiene su propia conexión al VPS.
  _failover(aviso) {
    if (window.ApexConnector !== this) return;
    const args = this._connectArgs;
    this.disconnect();
    window.ApexConnector = _origApex;
    _origApex.connect(...args);
    window.ConnBadge?.set('logger-down-badge', aviso || 'Logger caído · datos directos de Apex', 44);
  },

  // ── Vigilante: logger vivo pero sin datos de Apex (ver cabecera) ──────────

  // Cada dato del logger: ¿hay karts rodando? Se mide con las horas del VPS
  // (timestamp del estado y último pase), sin depender del reloj del navegador.
  _noteFeed(data) {
    const eq = Array.isArray(data.equipos) ? data.equipos : [];
    // Con 1-3 karts dando vueltas hay huecos de medio minuto entre mensajes sin
    // que falle nada: el vigilante solo se arma con pista de verdad.
    let rodando = 0;
    if (data.timestamp) for (const e of eq) if (e && e.lastLapAt && data.timestamp - e.lastLapAt < RACING_LAP_AGE_MS) rodando++;
    const stopped = data.raceStopped !== undefined ? !!data.raceStopped : this._raceStopped;
    this._racing = rodando >= RACING_MIN_KARTS && !data.sessionFinished && !stopped;
    this._clearQuiet();
    this._stopProbe();
    if (!this._racing) return;
    this._quietNoticeTimer = setTimeout(() => {
      this._quietNoticeTimer = null;
      window.ConnBadge?.set('logger-down-badge', 'Logger sin datos · esperando', 44);
    }, FEED_QUIET_NOTICE_MS);
    this._quietProbeTimer = setTimeout(() => {
      this._quietProbeTimer = null;
      this._startProbe();
    }, FEED_QUIET_PROBE_MS);
  },

  _onApexStatus(status) {
    if (status === 'disconnected') {
      if (this._apexDown) return;
      this._apexDown = true;
      this._apexDownNoticeTimer = setTimeout(() => {
        this._apexDownNoticeTimer = null;
        window.ConnBadge?.set('logger-down-badge', 'Logger sin conexión con Apex · reintentando', 44);
      }, APEX_DOWN_NOTICE_MS);
      this._apexDownProbeTimer = setTimeout(() => {
        this._apexDownProbeTimer = null;
        if (this._racing) this._startProbe();
      }, APEX_DOWN_PROBE_MS);
    } else if (status === 'connected') {
      this._apexDown = false;
      this._clearApexDown();
      this._stopProbe();
    }
  },

  // Sonda: escucha Apex directo PROBE_LISTEN_MS. Un pase por meta o un tiempo
  // recién marcado prueba que Apex tiene carrera y el logger no la está dando
  // → cambio. La ráfaga de apertura (init/grid) no prueba nada. Sin pases, se repite cada PROBE_RETRY_MS
  // mientras el logger siga callado (cualquier dato suyo la cancela).
  _startProbe() {
    if (this._probe || this._probeTimer || !this.slug || window.ApexConnector !== this) return;
    const slug = this.slug;
    const port = (this._connectArgs && this._connectArgs[4]) || 7913;
    let ws;
    try { ws = new WebSocket(`wss://live-data.apex-timing.com:${port}/`); } catch(e) { ws = null; }
    if (ws) {
      this._probe = ws;
      ws.onopen = () => { try { ws.send(slug); } catch(e) {} };
      ws.onmessage = (e) => {
        const raw = String(e.data);
        if (this._probe !== ws || APEX_BURST_RE.test(raw) || !APEX_PASS_RE.test(raw)) return;
        window.Blackbox?.event('in', 'status', { conn: 'sonda-apex-con-pases' });
        this._failover('Logger sin datos · datos directos de Apex');
      };
      ws.onerror = ws.onclose = () => {};
    }
    this._probeTimer = setTimeout(() => {
      this._disarm(this._probe); this._probe = null;
      this._probeTimer = setTimeout(() => {
        this._probeTimer = null;
        if (this._racing) this._startProbe();
      }, PROBE_RETRY_MS);
    }, PROBE_LISTEN_MS);
  },

  _stopProbe() {
    if (this._probeTimer) { clearTimeout(this._probeTimer); this._probeTimer = null; }
    this._disarm(this._probe); this._probe = null;
  },

  _clearQuiet() {
    if (this._quietNoticeTimer) { clearTimeout(this._quietNoticeTimer); this._quietNoticeTimer = null; }
    if (this._quietProbeTimer)  { clearTimeout(this._quietProbeTimer);  this._quietProbeTimer = null; }
  },

  _clearApexDown() {
    if (this._apexDownNoticeTimer) { clearTimeout(this._apexDownNoticeTimer); this._apexDownNoticeTimer = null; }
    if (this._apexDownProbeTimer)  { clearTimeout(this._apexDownProbeTimer);  this._apexDownProbeTimer = null; }
  },

  _stopWatch() {
    this._clearQuiet();
    this._clearApexDown();
    this._stopProbe();
  },

  disconnect() {
    this.slug = null;
    this._clearDown();
    this._stopWatch();
    if (this._reconnectTimer) { clearTimeout(this._reconnectTimer); this._reconnectTimer = null; }
    this._disarm(this.ws); this.ws = null;
    this.connected = false;
  },

  // ID token de Firebase (para autenticar lecturas y WS por usuario). El SDK
  // lo renueva si ha caducado o está a punto (p.ej. tras suspender la pestaña).
  async _getToken() {
    try { return window.SPAuth ? await window.SPAuth.idToken() : ''; }
    catch(e) { return ''; }
  },

  // Cabeceras de auth para las lecturas: ID token de Firebase preferente; API key de
  // reserva solo si el admin la configuró (AppState/localStorage). Autónomo:
  // usable desde cualquier módulo (p.ej. en-state.js) sin depender del estado.
  async _authHeaders() {
    const token = await this._getToken();
    if (token) return { 'Authorization': 'Bearer ' + token };
    const key = this._apiKey || window.AppState?.loggerApiKey || localStorage.getItem('stintpro_logger_apikey') || '';
    if (key) return { 'X-API-Key': key };
    return {};
  },

  // Consulta histórico de pilotos al logger (para ℹ en el grid)
  async fetchPilotHistory(slug, names) {
    if (!this._serverUrl || !names.length) return {};
    try {
      const encoded = names.map(n => encodeURIComponent(n)).join(',');
      const url = `${this._serverUrl}/api/circuit/${slug}/pilots/batch?names=${encoded}`;
      const headers = await this._authHeaders();
      const res = await fetch(url, { headers });
      if (!res.ok) return {};
      return await res.json();
    } catch(e) { return {}; }
  },

  // Verificar conexión al logger
  async test(url, apiKey) {
    return new Promise((resolve) => {
      try {
        const wsBase = url.replace('http://', 'ws://').replace('https://', 'wss://');
        const ws = new WebSocket(wsBase);
        const timer = setTimeout(() => { ws.close(); resolve(false); }, 5000);
        ws.onopen = async () => {
          const token = await Logger._getToken();
          if (token) ws.send(JSON.stringify({ type: 'auth', token }));
          else if (apiKey) ws.send(JSON.stringify({ type: 'auth', apikey: apiKey }));
          ws.send(JSON.stringify({ type: 'list' }));
        };
        ws.onmessage = (evt) => {
          try {
            const msg = JSON.parse(evt.data);
            if (msg.type === 'error') {
              clearTimeout(timer);
              ws.close();
              resolve(false);
              return;
            }
            if (msg.type === 'circuits') {
              clearTimeout(timer);
              ws.close();
              resolve(msg.circuits);
              return;
            }
            // auth_ok u otro mensaje intermedio: seguir esperando la respuesta real a 'list'
          } catch(e) { clearTimeout(timer); ws.close(); resolve(true); }
        };
        ws.onerror = () => { clearTimeout(timer); try { ws.close(); } catch(e) {} resolve(false); };
      } catch(e) { resolve(false); }
    });
  }
};
