// StintPro — si cae el logger: aviso a los 10 s y paso a Apex directo a los 20 s.
// Ejecutar: node tests/logger-failover.test.js
'use strict';

const { strictEqual, deepStrictEqual, ok } = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ApexProtocol = require('../src/apex-protocol');

const leer = (f) => fs.readFileSync(path.join(__dirname, '../src', f), 'utf8');
const LOGGER_URL = 'wss://vps.test';

function montar() {
  let ahora = 0, sec = 0;
  const timers = [];
  const sockets = [];
  class FakeWebSocket {
    constructor(url) { this.url = url; this.sent = []; sockets.push(this); }
    send(d) { this.sent.push(d); }
    close() {}
  }
  const nodos = {};
  class FakeDate extends Date { static now() { return ahora; } }
  const sb = {
    console, Date: FakeDate, ApexProtocol, AbortSignal, WebSocket: FakeWebSocket,
    fetch: async () => ({ json: async () => ({ text: '' }), text: async () => '' }),
    localStorage: { getItem: () => '' },
    AppState: { loggerUrl: LOGGER_URL },
    setTimeout: (fn, ms) => { const t = { fn, at: ahora + ms, id: ++sec }; timers.push(t); return t; },
    clearTimeout: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
    document: {
      getElementById: (id) => nodos[id] || null,
      createElement: () => ({ style: {}, remove() { delete nodos[this.id]; } }),
      body: { appendChild: (el) => { nodos[el.id] = el; } },
    },
  };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(leer('apex-connector.js'), sb);
  vm.runInContext(leer('logger-connector.js') + '\nvar _LoggerGlobal = Logger; var _origApex = window.ApexConnector;', sb);
  const Logger = sb._LoggerGlobal;
  Logger._getToken = async () => 'token';
  sb.ApexConnector = Logger;

  const args = ['misanino-kart', () => {}, () => {}, null, 8043];
  const avanzar = (ms) => {
    const fin = ahora + ms;
    for (;;) {
      const t = timers.filter(x => x.at <= fin).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!t) break;
      timers.splice(timers.indexOf(t), 1);
      ahora = t.at;
      t.fn();
    }
    ahora = fin;
  };
  const ws = () => sockets[sockets.length - 1];
  const aviso = () => { const n = nodos['logger-down-badge']; return n ? n.textContent : null; };
  const conectar = () => Logger.connect(...args);
  return { sb, Logger, args, sockets, ws, avanzar, aviso, conectar, timers };
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('sin aviso si el logger vuelve antes de 10 s', () => {
  const t = montar();
  t.conectar();
  t.ws().onclose();
  t.avanzar(9000);
  t.ws().onmessage({ data: '{"type":"live"}' });
  t.avanzar(30000);
  strictEqual(t.aviso(), null);
});

test('a los 10 s sin logger avisa en pantalla', () => {
  const t = montar();
  t.conectar();
  t.ws().onclose();
  t.avanzar(10000);
  strictEqual(t.aviso(), 'Logger caído · reconectando');
});

test('avisa también si el logger nunca llegó a conectar', () => {
  const t = montar();
  t.conectar();
  t.ws().onerror();
  t.avanzar(10000);
  strictEqual(t.aviso(), 'Logger caído · reconectando');
});

test('un socket que abre y se cierra sin datos no cancela la cuenta atrás', () => {
  const t = montar();
  t.conectar();
  t.ws().onclose();
  t.avanzar(5000);        // reintento del logger
  t.ws().onopen();
  t.ws().onclose();
  t.avanzar(5000);
  strictEqual(t.aviso(), 'Logger caído · reconectando');
});

test('el primer mensaje del logger quita el aviso', () => {
  const t = montar();
  t.conectar();
  t.ws().onclose();
  t.avanzar(11000);
  t.ws().onmessage({ data: '{"type":"live"}' });
  strictEqual(t.aviso(), null);
});

test('al desconectar se quita el aviso', () => {
  const t = montar();
  t.conectar();
  t.ws().onclose();
  t.avanzar(11000);
  t.Logger.disconnect();
  strictEqual(t.aviso(), null);
});


test('a los 20 s pasa a Apex con los mismos argumentos', () => {
  const t = montar();
  t.conectar();
  t.ws().onclose();
  t.avanzar(20000);
  strictEqual(t.sb.ApexConnector, t.sb._origApex);
  strictEqual(t.sb.ApexConnector.slug, 'misanino-kart');
  strictEqual(t.sb.ApexConnector.port, 8043);
  strictEqual(t.sb.ApexConnector.onData, t.args[1]);
  ok(t.ws().url.includes('live-data.apex-timing.com:8043'), t.ws().url);
  strictEqual(t.aviso(), 'Logger caído · datos directos de Apex');
});

test('tras el cambio no quedan reintentos al logger', () => {
  const t = montar();
  t.conectar();
  t.ws().onclose();
  t.avanzar(18000);
  t.ws().onclose();       // deja un reintento pendiente para los 23 s
  t.avanzar(2000);
  const n = t.sockets.filter(s => s.url === LOGGER_URL).length;
  t.avanzar(60000);
  strictEqual(t.sockets.filter(s => s.url === LOGGER_URL).length, n);
});

test('sin cambio si el logger vuelve antes de 20 s', () => {
  const t = montar();
  t.conectar();
  t.ws().onclose();
  t.avanzar(15000);
  t.ws().onmessage({ data: '{"type":"live"}' });
  t.avanzar(30000);
  strictEqual(t.sb.ApexConnector, t.Logger);
});

test('desconectar anula el cambio', () => {
  const t = montar();
  t.conectar();
  t.ws().onclose();
  t.avanzar(15000);
  t.Logger.disconnect();
  t.avanzar(30000);
  strictEqual(t.sb.ApexConnector, t.Logger);
});

// ── El logger rechaza la sesión ──────────────────────────────────────────────

test('un error fatal de autorización pasa a Apex directo al momento', () => {
  const t = montar();
  t.conectar();
  t.ws().onmessage({ data: '{"type":"error","fatal":true,"msg":"auth_failed"}' });
  strictEqual(t.sb.ApexConnector, t.sb._origApex);
  ok(t.ws().url.includes('live-data.apex-timing.com:8043'), t.ws().url);
  strictEqual(t.aviso(), 'Logger rechazó la sesión · datos directos de Apex');
});

test('auth_timeout no es definitivo: reintenta con el logger', () => {
  const t = montar();
  t.conectar();
  t.ws().onmessage({ data: '{"type":"error","fatal":true,"msg":"auth_timeout"}' });
  t.ws().onclose();
  strictEqual(t.sb.ApexConnector, t.Logger);
  const n = t.sockets.length;
  t.avanzar(5000);
  strictEqual(t.sockets.length, n + 1);
  strictEqual(t.ws().url, LOGGER_URL);
});

test('auth_timeout repetido: el mensaje de error no cancela la cuenta atrás y a los 20 s pasa a Apex', () => {
  const t = montar();
  t.conectar();
  t.ws().onmessage({ data: '{"type":"error","fatal":true,"msg":"auth_timeout"}' });
  t.ws().onclose();
  t.avanzar(15000);       // reintento a los 5 s; a los 15 s vuelve a caducar
  t.ws().onmessage({ data: '{"type":"error","fatal":true,"msg":"auth_timeout"}' });
  t.ws().onclose();
  t.avanzar(5000);
  strictEqual(t.sb.ApexConnector, t.sb._origApex);
});

test('si se desconecta mientras se pide el token, abrir no revienta', async () => {
  const t = montar();
  t.conectar();
  const ws = t.ws();
  const abrir = ws.onopen();
  t.Logger.disconnect();
  await abrir;
  strictEqual(ws.sent.length, 0);
});

// ── El logger sigue vivo pero se queda sin datos de Apex ─────────────────────
// T0 = hora del VPS del último dato. `lap` = hace cuántos segundos fue el último pase.
const T0 = 1_800_000_000_000;
const live = (lap = 10, extra = {}) => ({ data: JSON.stringify({ type: 'live', data: {
  timestamp: T0, sessionFinished: false, equipos: [7, 8, 9, 10].map(d => ({ dorsal: String(d), lastLapAt: T0 - lap * 1000 })), ...extra } }) });
const sondas = (t) => t.sockets.filter(s => s.url.includes('apex-timing.com'));

test('en carrera, 30 s sin datos del logger avisa', () => {
  const t = montar();
  t.conectar();
  t.ws().onmessage(live());
  t.avanzar(29000);
  strictEqual(t.aviso(), null);
  t.avanzar(1000);
  strictEqual(t.aviso(), 'Logger sin datos · esperando');
});

test('el siguiente dato quita el aviso', () => {
  const t = montar();
  t.conectar();
  t.ws().onmessage(live());
  t.avanzar(40000);
  t.ws().onmessage(live());
  strictEqual(t.aviso(), null);
});

test('sin nadie rodando (último pase hace 10 min) el silencio no avisa ni sondea', () => {
  const t = montar();
  t.conectar();
  t.ws().onmessage(live(600));
  t.avanzar(400000);
  strictEqual(t.aviso(), null);
  strictEqual(sondas(t).length, 0);
});

test('con menos de 4 karts rodando el silencio no avisa (huecos normales entre pases)', () => {
  const t = montar();
  t.conectar();
  t.ws().onmessage({ data: JSON.stringify({ type: 'live', data: { timestamp: T0, equipos: [7, 8, 9].map(d => ({ dorsal: String(d), lastLapAt: T0 - 5000 })) } }) });
  t.avanzar(400000);
  strictEqual(t.aviso(), null);
  strictEqual(sondas(t).length, 0);
});

test('con bandera a cuadros o carrera detenida el silencio no sondea', () => {
  for (const extra of [{ sessionFinished: true }, { raceStopped: true }]) {
    const t = montar();
    t.conectar();
    t.ws().onmessage(live(10, extra));
    t.avanzar(400000);
    strictEqual(sondas(t).length, 0);
    strictEqual(t.sb.ApexConnector, t.Logger);
  }
});

test('a los 120 s de silencio en carrera sondea Apex; si Apex da pases, cambia', () => {
  const t = montar();
  t.conectar();
  t.ws().onmessage(live());
  t.avanzar(119000);
  strictEqual(sondas(t).length, 0);
  t.avanzar(1000);
  strictEqual(sondas(t).length, 1);
  const sonda = t.ws();
  ok(sonda.url.includes(':8043'), sonda.url);
  sonda.onopen();
  deepStrictEqual(sonda.sent, ['misanino-kart']);
  sonda.onmessage({ data: 'init|r|\ngrid||<tbody>' });
  strictEqual(t.sb.ApexConnector, t.Logger);          // la parrilla no demuestra nada
  sonda.onmessage({ data: 'r5c4|ti|51.234\nr5|*|51234|' });
  strictEqual(t.sb.ApexConnector, t.sb._origApex);
  strictEqual(t.sb.ApexConnector.slug, 'misanino-kart');
  strictEqual(t.aviso(), 'Logger sin datos · datos directos de Apex');
});

test('la sonda también vale con un tiempo de vuelta recién marcado (circuitos sin |*|)', () => {
  const t = montar();
  t.conectar();
  t.ws().onmessage(live());
  t.avanzar(120000);
  const sonda = t.ws();
  sonda.onmessage({ data: 'init|r|\nr5c4|ti|51.234\nr5|*|51234|\ngrid||<tbody>' });   // ráfaga de apertura
  strictEqual(t.sb.ApexConnector, t.Logger);
  sonda.onmessage({ data: 'r5c7|in|\nr5c9|+1.203' });                                  // cháchara, no tiempos
  strictEqual(t.sb.ApexConnector, t.Logger);
  sonda.onmessage({ data: 'r5c4|tb|51.234' });
  strictEqual(t.sb.ApexConnector, t.sb._origApex);
});

test('si Apex tampoco da pases, se queda en el logger y vuelve a sondear al minuto', () => {
  const t = montar();
  t.conectar();
  t.ws().onmessage(live());
  t.avanzar(120000);
  strictEqual(sondas(t).length, 1);
  t.avanzar(30000);                                    // la sonda escucha 30 s
  strictEqual(t.sb.ApexConnector, t.Logger);
  t.avanzar(59000);
  strictEqual(sondas(t).length, 1);
  t.avanzar(1000);
  strictEqual(sondas(t).length, 2);
});

test('si el logger vuelve durante la sonda, se cancela y no hay cambio', () => {
  const t = montar();
  t.conectar();
  const logger = t.ws();
  logger.onmessage(live());
  t.avanzar(120000);
  const sonda = t.ws();
  logger.onmessage(live());
  strictEqual(sonda.onmessage, null);
  t.avanzar(119000);
  strictEqual(t.sb.ApexConnector, t.Logger);
  strictEqual(sondas(t).length, 1);
});

test('el logger avisa de que perdió Apex: aviso a los 10 s', () => {
  const t = montar();
  t.conectar();
  t.ws().onmessage(live(600));
  t.ws().onmessage({ data: '{"type":"status","status":"disconnected"}' });
  t.avanzar(10000);
  strictEqual(t.aviso(), 'Logger sin conexión con Apex · reintentando');
  t.ws().onmessage({ data: '{"type":"status","status":"connected"}' });
  strictEqual(t.aviso(), null);
});

test('logger sin Apex en carrera: sondea a los 30 s', () => {
  const t = montar();
  t.conectar();
  t.ws().onmessage(live());
  t.ws().onmessage({ data: '{"type":"status","status":"disconnected"}' });
  t.avanzar(29000);
  strictEqual(sondas(t).length, 0);
  t.avanzar(1000);
  strictEqual(sondas(t).length, 1);
});

test('logger sin Apex pero recupera antes de 30 s: ni sonda ni cambio', () => {
  const t = montar();
  t.conectar();
  t.ws().onmessage(live());
  t.ws().onmessage({ data: '{"type":"status","status":"disconnected"}' });
  t.avanzar(8000);
  t.ws().onmessage({ data: '{"type":"status","status":"connected"}' });
  t.ws().onmessage(live());
  t.avanzar(60000);
  strictEqual(sondas(t).length, 0);
});

test('desconectar apaga el vigilante y la sonda', () => {
  const t = montar();
  t.conectar();
  t.ws().onmessage(live());
  t.avanzar(120000);
  const sonda = t.ws();
  t.Logger.disconnect();
  strictEqual(sonda.onmessage, null);
  t.avanzar(400000);
  strictEqual(sondas(t).length, 1);
  strictEqual(t.aviso(), null);
});

test('en modo replay no interfiere', () => {
  const t = montar();
  t.conectar();
  t.ws().onclose();
  const replay = {};
  t.sb.ApexConnector = replay;
  t.avanzar(30000);
  strictEqual(t.sb.ApexConnector, replay);
});

test('al acabar la sesión en directo se quita el aviso', () => {
  const t = montar();
  t.conectar();
  t.ws().onclose();
  t.avanzar(20000);
  t.sb.ApexConnector.disconnect();
  strictEqual(t.aviso(), null);
});

test('la sesión siguiente vuelve a empezar por el logger', () => {
  const t = montar();
  t.conectar();
  t.ws().onclose();
  t.avanzar(20000);
  t.sb.ApexConnector.disconnect();
  t.sb.ApexConnector = t.Logger;   // lo que hace selectRaceType con _connMode='logger'
  t.conectar();
  strictEqual(t.ws().url, LOGGER_URL);
  t.ws().onmessage({ data: '{"type":"live"}' });
  t.avanzar(30000);
  strictEqual(t.sb.ApexConnector, t.Logger);
});

(async () => {
  let passed = 0, failed = 0;
  console.log('\nLogger caído');
  for (const [name, fn] of tests) {
    try { await fn(); console.log('  ✓', name); passed++; }
    catch (e) { console.log('  ✗', name, '→', e.message); failed++; }
  }
  console.log(`\n${passed} pasados, ${failed} fallados`);
  process.exit(failed ? 1 : 0);
})();
