// ── StintPro Logger Server ────────────────────────────────────────────────
// Express + WebSocket. Graba sesiones Apex 24/7 y sirve historial al cliente.
'use strict';

const express        = require('express');
const http           = require('http');
const { WebSocketServer, WebSocket } = require('ws');
const fs             = require('fs');
const path           = require('path');
const crypto         = require('crypto');
const https          = require('https');
const db             = require('./db');
const CircuitMonitor = require('./circuit-monitor');
const { computePilotRatings } = require('./scoring');
const { COUNTRIES, sortByCountry } = require('./circuit-countries');
const { createTeamLink, validateRoster, validatePilotIndex, validateTeamMsg } = require('./team-link');

// ── Verificación de ID tokens de Firebase (RS256, claves públicas de Google) ──
// Sin secretos: descarga las claves PÚBLICAS de Google y verifica firma, emisor,
// proyecto y fechas. Usado por readAuth y por el auth del WS (además de la API key).
const _JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let _jwksCache = { keys: [], at: 0 };

function _fetchJwks() {
  return new Promise((resolve) => {
    const req = https.get(_JWKS_URL, (r) => {
      let d = '';
      r.on('data', c => d += c);
      r.on('end', () => { try { resolve(JSON.parse(d).keys || []); } catch { resolve([]); } });
    });
    req.on('error', () => resolve([]));
    req.setTimeout(5000, () => { req.destroy(); resolve([]); });
  });
}

async function _getJwk(kid) {
  const fresh = Date.now() - _jwksCache.at < 3600e3; // cache 1h
  if (!fresh || !_jwksCache.keys.length) {
    const keys = await _fetchJwks();
    if (keys.length) _jwksCache = { keys, at: Date.now() };
  }
  return _jwksCache.keys.find(k => k.kid === kid) || null;
}

function _b64urlToJson(s) {
  return JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));
}

// Inyecta claves en la caché JWKS (solo para tests: evita la red).
function _injectJwksForTest(keys) { _jwksCache = { keys: keys || [], at: Date.now() }; }

// Comparación de API key en tiempo constante (evita timing attacks sobre la key).
function keyEqual(a, b) {
  const ba = Buffer.from(String(a == null ? '' : a));
  const bb = Buffer.from(String(b == null ? '' : b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// Devuelve el payload si el ID token de Firebase es válido Y la cuenta es de
// StintPro (claim member:true o admin:true, que solo pone el servidor); si no,
// null. Sin el claim, cualquiera podría darse de alta por la API pública de
// Firebase con el apiKey del cliente y obtener un token válido.
// Nunca lanza: pensado para usarse con `await` sin try/catch en el llamante.
async function verifyFirebaseIdToken(token) {
  try {
    const projectId = (process.env.FIREBASE_PROJECT_ID || '').trim();
    if (!projectId) return null;                         // sin proyecto configurado ningún token vale
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return null;
    const [h, p, s] = parts;
    const header = _b64urlToJson(h);
    if (header.alg !== 'RS256') return null;             // pin de algoritmo (evita alg:none / confusión de tipo)
    const jwk = await _getJwk(header.kid);
    if (!jwk) return null;
    const pubKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
    const ok = crypto.verify('sha256', Buffer.from(h + '.' + p), pubKey, Buffer.from(s, 'base64url'));
    if (!ok) return null;
    const payload = _b64urlToJson(p);
    const t = Math.floor(Date.now() / 1000), SKEW = 60;
    if (payload.aud !== projectId) return null;
    if (payload.iss !== 'https://securetoken.google.com/' + projectId) return null;
    if (!(payload.exp > t)) return null;
    if (!(payload.iat <= t + SKEW)) return null;
    if (!(payload.auth_time <= t + SKEW)) return null;
    if (typeof payload.sub !== 'string' || !payload.sub) return null;
    if (!(payload.member === true || payload.admin === true)) return null;
    return payload;
  } catch (e) {
    return null;
  }
}

// ── Factoría del servidor ───────────────────────────────────────────────────
// Construye la app Express + WebSocketServer SIN llamar a listen(). El arranque
// real (listen, monitores, conexión a Apex) vive en start() / require.main.
// Inyectables para tests: apiKey, monitors (stub), config, recordingsDir, configPath.

function createServer({
  apiKey        = '',
  monitors      = new Map(),      // slug → CircuitMonitor (o stub en tests)
  config        = { circuits: [] },
  recordingsDir = path.join(__dirname, 'recordings'),
  configPath    = path.join(__dirname, 'config.json'),
} = {}) {
  const API_KEY = (apiKey || '').trim();

// ── App Express ───────────────────────────────────────────────────────────

const app = express();
app.use(express.json());
const ALLOWED_ORIGINS = new Set([
  'https://stintpro.112030.es',
  'https://stintpro.vercel.app', // dominio anterior: se mantiene mientras redirija
  'http://localhost:3000',
  'http://localhost:5173',
  'http://localhost:8080',
  'null', // Electron (file:// origin)
]);

app.use((req, res, next) => {
  const origin = req.headers.origin || '';
  if (ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();
  next();
});

function httpAuth(req, res, next) {
  if (!API_KEY) return next();
  const key = req.headers['x-api-key']; // solo cabecera — la key NO viaja en la URL (evita logs/Referer)
  if (!keyEqual(key, API_KEY)) return res.status(401).json({ error: 'No autorizado' });
  next();
}

// Autenticación de LECTURAS de datos. Acepta:
//   (a) API key  → usada por los paneles propios del logger (/stats, /recordings)
//   (b) ID token de Firebase (Authorization: Bearer …) → usado por la app web
// Rollout: si ENFORCE_READ_AUTH !== 'true', deja pasar SIN credencial pero lo
// registra ([read-noauth]) — fase de observación, cero rotura. Al poner el flag
// a 'true' en el .env, las lecturas sin credencial válida devuelven 401.
const ENFORCE_READ_AUTH = process.env.ENFORCE_READ_AUTH === 'true';

async function readAuth(req, res, next) {
  const key = req.headers['x-api-key']; // solo cabecera — la key NO viaja en la URL (evita logs/Referer)
  if (API_KEY && keyEqual(key, API_KEY)) return next();

  const auth  = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (token && await verifyFirebaseIdToken(token)) return next();

  if (ENFORCE_READ_AUTH) return res.status(401).json({ error: 'Autenticación requerida' });

  const ip = (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '?').split(',')[0].trim();
  console.warn(`[read-noauth] ${req.method} ${req.originalUrl.split('?')[0]} ip=${ip}${token ? ' token-invalido' : ' sin-token'}`);
  next();
}

// ── Monitores por circuito ────────────────────────────────────────────────
// `monitors` se recibe como parámetro (poblado por start() en producción,
// o inyectado como stub en tests). Aquí solo se consulta/muta desde las rutas.

// ── Página principal ─────────────────────────────────────────────────────

app.get('/', (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>StintPro Logger</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;600;700&display=swap" rel="stylesheet">
<style>
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { height: 100%; }
  body { background: #07090F; color: #C8D0E0; font-family: 'Inter', sans-serif; font-size: 13px; display: flex; flex-direction: column; align-items: center; }
  .wrap { width: 100%; max-width: 720px; padding: 32px 28px 0; display: flex; flex-direction: column; height: 100%; }
  .logo { display: flex; align-items: baseline; gap: 10px; margin-bottom: 4px; }
  .wordmark { font-family: 'JetBrains Mono', monospace; font-size: 18px; font-weight: 700; color: #F5A623; letter-spacing: .04em; }
  .badge { font-size: 10px; font-weight: 600; background: #1A1F2E; color: #4A6FA5; border: 1px solid #1E2A3E; border-radius: 4px; padding: 2px 7px; letter-spacing: .06em; text-transform: uppercase; }
  .subtitle { font-size: 12px; color: #3A4050; font-family: 'JetBrains Mono', monospace; margin-bottom: 28px; }
  .nav { display: flex; gap: 8px; margin-bottom: 32px; flex-wrap: wrap; }
  .nav a { display: flex; align-items: center; gap: 7px; padding: 9px 16px; border-radius: 6px; text-decoration: none; font-size: 13px; font-weight: 500; border: 1px solid transparent; }
  .nav a.primary { background: #1C1408; color: #F5A623; border-color: #2A1E08; }
  .nav a.primary:hover { background: #231A0A; }
  .nav a.secondary { background: #0D1018; color: #505670; border-color: #1A2030; }
  .nav a.secondary:hover { background: #121520; color: #8890A8; }
  h2 { font-size: 10px; font-weight: 600; color: #2E3448; letter-spacing: .1em; text-transform: uppercase; margin-bottom: 10px; font-family: 'JetBrains Mono', monospace; }
  .circuits-wrap { flex: 1; overflow-y: auto; min-height: 0; padding-right: 4px; }
  .circuits-wrap::-webkit-scrollbar { width: 4px; }
  .circuits-wrap::-webkit-scrollbar-track { background: transparent; }
  .circuits-wrap::-webkit-scrollbar-thumb { background: #1A2030; border-radius: 2px; }
  .circuits { display: flex; flex-direction: column; gap: 6px; padding-bottom: 8px; }
  .country-head { font-size: 11px; font-weight: 700; color: #8890A8; text-transform: uppercase; letter-spacing: .08em; margin: 10px 0 2px; padding-left: 8px; border-left: 3px solid #F5A623; }
  .country-head:first-child { margin-top: 0; }
  .card { background: #0D1018; border: 1px solid #1A2030; border-radius: 8px; padding: 14px 16px; display: flex; align-items: center; gap: 14px; }
  .card:hover { border-color: #252E44; }
  .dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
  .dot.green { background: #22c55e; box-shadow: 0 0 6px #22c55e66; }
  .dot.red   { background: #2A3040; }
  .card-info { flex: 1; }
  .card-name { color: #C8D0E0; font-size: 13px; font-weight: 500; margin-bottom: 3px; }
  .card-meta { color: #2E3650; font-size: 11px; font-family: 'JetBrains Mono', monospace; }
  .card-stats { text-align: right; font-size: 11px; color: #3A4258; line-height: 1.7; font-family: 'JetBrains Mono', monospace; }
  .tag { display: inline-flex; align-items: center; gap: 3px; padding: 2px 7px; border-radius: 3px; font-size: 10px; font-weight: 600; margin-left: 6px; }
  .tag-on  { background: #1A0808; color: #ef4444; border: 1px solid #2A1010; }
  .tag-off { background: #0D1018; color: #2A3040; border: 1px solid #151C2A; }
  .btn-del { background: none; border: none; color: #1E2535; cursor: pointer; font-size: 16px; padding: 4px 6px; border-radius: 4px; line-height: 1; }
  .btn-del:hover { color: #ef4444; background: #1A0808; }
  .footer-panel { border-top: 1px solid #10131C; padding: 16px 0 20px; }
  .add-card { background: #0D1018; border: 1px solid #1A2030; border-radius: 8px; padding: 16px; }
  .add-card h3 { font-size: 10px; font-weight: 600; color: #2E3650; letter-spacing: .08em; text-transform: uppercase; margin-bottom: 12px; font-family: 'JetBrains Mono', monospace; }
  .add-form { display: flex; gap: 8px; flex-wrap: wrap; align-items: flex-end; }
  .add-field { display: flex; flex-direction: column; gap: 4px; }
  .add-field label { font-size: 10px; color: #2E3650; font-family: 'JetBrains Mono', monospace; letter-spacing: .06em; text-transform: uppercase; }
  .add-field input { background: #07090F; border: 1px solid #1A2030; border-radius: 5px; color: #8890A8; font-family: 'JetBrains Mono', monospace; font-size: 12px; padding: 7px 10px; outline: none; }
  .add-field input:focus { border-color: #F5A62344; color: #C8D0E0; }
  .add-field input::placeholder { color: #252E40; }
  .btn-add { background: #F5A623; color: #07090F; border: none; border-radius: 5px; font-family: 'Inter', sans-serif; font-size: 12px; font-weight: 700; padding: 8px 16px; cursor: pointer; white-space: nowrap; align-self: flex-end; }
  .btn-add:hover { background: #e09918; }
  #add-msg { font-size: 11px; margin-top: 8px; min-height: 14px; font-family: 'JetBrains Mono', monospace; }
  .uptime { color: #1E2535; font-size: 11px; font-family: 'JetBrains Mono', monospace; margin-top: 10px; }
</style>
</head>
<body>
<div class="wrap">
  <div class="logo">
    <span class="wordmark">STINTPRO</span>
    <span class="badge">Logger</span>
  </div>
  <div class="subtitle" id="host-line">Cargando...</div>

  <nav class="nav">
    <a class="primary" href="/stats?v=2">📊 Stats</a>
    <a class="primary" href="/recordings">⏺ Grabaciones</a>
    <a class="secondary" href="/api/status" target="_blank">⚡ API Status</a>
    <a class="secondary" href="/api/sessions" target="_blank">📋 Sesiones</a>
  </nav>

  <h2>Circuitos</h2>
  <div class="circuits-wrap">
    <div class="circuits" id="circuits"></div>
  </div>

  <div class="footer-panel">
    <div class="add-card">
      <h3>Añadir circuito</h3>
      <div class="add-form">
        <div class="add-field" style="flex:2;min-width:130px">
          <label>Nombre</label>
          <input id="f-name" placeholder="Karting Madrid">
        </div>
        <div class="add-field" style="flex:1.5;min-width:110px">
          <label>Slug</label>
          <input id="f-slug" placeholder="karting-madrid">
        </div>
        <div class="add-field" style="width:90px">
          <label>Puerto</label>
          <input id="f-port" placeholder="9001" type="number">
        </div>
        <button class="btn-add" onclick="addCircuit()">+ Añadir</button>
      </div>
      <div id="add-msg"></div>
    </div>
    <div class="uptime" id="uptime"></div>
  </div>
</div>

<script>
// La API key NO se inyecta en el HTML (esta página se sirve sin auth).
// Se pide con prompt() solo al hacer una acción de escritura y se guarda en sessionStorage.
let _sessionKey = sessionStorage.getItem('sp_key') || '';
function getAuthHeaders() {
  return _sessionKey
    ? { 'Content-Type': 'application/json', 'X-API-Key': _sessionKey }
    : { 'Content-Type': 'application/json' };
}
function askKey() {
  const k = prompt('API Key requerida:');
  if (!k) return false;
  _sessionKey = k.trim();
  sessionStorage.setItem('sp_key', _sessionKey);
  return true;
}

// Cabecera de país antes del primer circuito de cada grupo (orden de /api/status).
function withCountryHeaders(circuits, countries, row, cls) {
  let last = null;
  return circuits.map(c => {
    let h = '';
    if (c.country && c.country !== last) {
      last = c.country;
      const g = (countries || []).find(x => x.key === c.country);
      h = '<div class="' + cls + '">' + (g ? g.label : (c.country || '')) + '</div>';
    }
    return h + row(c);
  }).join('');
}

async function load() {
  try {
    const r = await fetch('/api/status');
    const d = await r.json();
    document.getElementById('host-line').textContent = location.host + '  ·  v' + (d.version || '1.0');
    const up = d.uptime || 0;
    const h  = Math.floor(up / 3600), m = Math.floor((up % 3600) / 60);
    document.getElementById('uptime').textContent = 'Uptime: ' + h + 'h ' + m + 'm';
    const el = document.getElementById('circuits');
    if (!d.circuits?.length) { el.innerHTML = '<div style="color:#333;padding:12px 0">Sin circuitos configurados</div>'; return; }
    el.innerHTML = withCountryHeaders(d.circuits, d.countries, c => \`
      <div class="card">
        <div class="dot \${c.connected ? 'green' : 'red'}"></div>
        <div class="card-info">
          <div class="card-name">\${c.name}</div>
          <div class="card-meta">\${c.slug} &nbsp;·&nbsp; :\${c.port}</div>
        </div>
        <div class="card-stats">
          \${c.lapCount || 0} vueltas &nbsp;·&nbsp; \${c.kartCount || 0} karts<br>
          \${c.subscribers || 0} clientes
          <span class="tag \${c.rawLog ? 'tag-on' : 'tag-off'}">\${c.rawLog ? '⏺ REC' : 'REC'}</span>
        </div>
        <button class="btn-del" title="Eliminar circuito" onclick="delCircuit('\${c.slug}', '\${c.name}')">×</button>
      </div>
    \`, 'country-head');
  } catch(e) {
    document.getElementById('circuits').innerHTML = '<div style="color:#ef4444">Error conectando con el logger</div>';
  }
}

async function delCircuit(slug, name) {
  if (!confirm('¿Eliminar el circuito "' + name + '"?\\nSe parará el monitor. Los datos históricos se conservan.')) return;
  if (!_sessionKey && !askKey()) return;
  try {
    const r = await fetch('/api/circuits/' + slug, { method: 'DELETE', headers: getAuthHeaders() });
    if (r.status === 401) { _sessionKey = ''; sessionStorage.removeItem('sp_key'); alert('API Key incorrecta'); return; }
    if (r.ok) load();
    else { const e = await r.json(); alert('Error: ' + e.error); }
  } catch(e) { alert('Error de red'); }
}

async function addCircuit() {
  const name = document.getElementById('f-name').value.trim();
  const slug = document.getElementById('f-slug').value.trim();
  const port = parseInt(document.getElementById('f-port').value);
  const msg  = document.getElementById('add-msg');
  if (!name || !slug || !port) { msg.style.color = '#ef4444'; msg.textContent = 'Rellena todos los campos'; return; }
  if (!_sessionKey && !askKey()) return;
  try {
    const r = await fetch('/api/circuits', { method: 'POST', headers: getAuthHeaders(), body: JSON.stringify({ name, slug, port }) });
    if (r.status === 401) { _sessionKey = ''; sessionStorage.removeItem('sp_key'); msg.style.color = '#ef4444'; msg.textContent = 'API Key incorrecta'; return; }
    const d = await r.json();
    if (r.ok) {
      msg.style.color = '#22c55e'; msg.textContent = 'Circuito añadido';
      document.getElementById('f-name').value = '';
      document.getElementById('f-slug').value = '';
      document.getElementById('f-port').value = '';
      load();
    } else { msg.style.color = '#ef4444'; msg.textContent = d.error || 'Error'; }
  } catch(e) { msg.style.color = '#ef4444'; msg.textContent = 'Error de red'; }
}

load();
setInterval(load, 8000);
</script>
</body>
</html>`);
});

// ── REST API ──────────────────────────────────────────────────────────────

// Estado general
app.get('/api/status', (req, res) => {
  res.json({
    ok: true,
    version: '1.0.0',
    uptime: Math.round(process.uptime()),
    countries: COUNTRIES,
    circuits: sortByCountry(Array.from(monitors.values()).map(m => ({
      ...m.getInfo(),
      country: (config.circuits || []).find(c => c.slug === m.slug)?.country,
      totalLaps: db.getTotalLapsByCircuit(m.slug),
    }))),
  });
});

// Todas las sesiones
app.get('/api/sessions', readAuth, (req, res) => {
  res.json(db.getAllSessions());
});

// Sesiones de un circuito
app.get('/api/sessions/:slug', readAuth, (req, res) => {
  res.json(db.getCircuitSessions(req.params.slug));
});

// Vueltas de una sesión
app.get('/api/laps/:sessionId', readAuth, (req, res) => {
  const id = parseInt(req.params.sessionId);
  if (isNaN(id) || String(id) !== req.params.sessionId) return res.status(400).json({ error: 'id inválido' });
  res.json(db.getLapsBySession(id));
});

// Eventos de pit de una sesión
app.get('/api/pits/:sessionId', readAuth, (req, res) => {
  const id = parseInt(req.params.sessionId);
  if (isNaN(id) || String(id) !== req.params.sessionId) return res.status(400).json({ error: 'id inválido' });
  res.json(db.getPitEventsBySession(id));
});

// Calidad de kart por stint de una sesión (quality-monitor.js): primer color a
// las 5 vueltas limpias y color final de cada stint cerrado.
app.get('/api/kart-quality/:sessionId', readAuth, (req, res) => {
  const id = parseInt(req.params.sessionId);
  if (isNaN(id) || String(id) !== req.params.sessionId) return res.status(400).json({ error: 'id inválido' });
  res.json(db.getQualityStintsBySession(id));
});

// Relevos de piloto de una sesión (tiempo oficial [h:mm] de Apex en las
// resistencias por equipos): quién se bajó, quién se subió y sus minutos.
app.get('/api/drivers/:sessionId', readAuth, (req, res) => {
  const id = parseInt(req.params.sessionId);
  if (isNaN(id) || String(id) !== req.params.sessionId) return res.status(400).json({ error: 'id inválido' });
  res.json(db.getDriverChangesBySession(id));
});

// Snapshot (clasificación oficial de Apex) de una sesión — usado por el informe
// de carrera para la posición final autoritativa. Solo lectura, aditivo.
app.get('/api/snapshot/:sessionId', readAuth, (req, res) => {
  const id = parseInt(req.params.sessionId);
  if (isNaN(id) || String(id) !== req.params.sessionId) return res.status(400).json({ error: 'id inválido' });
  const snap = db.getSnapshot(id);
  if (!snap) return res.status(404).json({ error: 'sin snapshot' });
  res.json(snap);
});

// Mejores vueltas históricas por circuito
app.get('/api/best/:slug', readAuth, (req, res) => {
  res.json(db.getBestLapsByCircuit(req.params.slug));
});

// Alias rutas usadas por el dashboard
app.get('/api/circuit/:slug/history', readAuth, (req, res) => {
  res.json(db.getBestLapsByCircuit(req.params.slug));
});
app.get('/api/session/:sessionId/laps', readAuth, (req, res) => {
  const id = parseInt(req.params.sessionId);
  if (isNaN(id)) return res.status(400).json({ error: 'id inválido' });
  res.json(db.getLapsBySession(id));
});

// Borrar una sesión y todos sus datos
app.delete('/api/sessions/:id', httpAuth, (req, res) => {
  const id = parseInt(req.params.id);
  if (isNaN(id)) return res.status(400).json({ error: 'id inválido' });
  db.deleteSession(id);
  res.json({ ok: true });
});

// Toggle grabación de un circuito
app.post('/api/circuit/:slug/recording', httpAuth, (req, res) => {
  const mon = monitors.get(req.params.slug);
  if (!mon) return res.status(404).json({ error: 'Circuito no encontrado' });
  const enabled = req.body?.enabled !== false;
  mon.setRecording(enabled);
  const idx = config.circuits.findIndex(c => c.slug === req.params.slug);
  if (idx >= 0) {
    config.circuits[idx].recording = enabled;
    try { fs.writeFileSync(configPath, JSON.stringify(config, null, 2)); } catch(e) {}
  }
  res.json({ ok: true, slug: req.params.slug, recording: enabled });
});

// Búsqueda global de pilotos entre todos los circuitos
app.get('/api/pilots/search', readAuth, (req, res) => {
  const q = (req.query.q || '').trim();
  if (q.length < 2) return res.json([]);
  const rows = db.searchPilotsGlobal(q);
  const bySlug = {};
  for (const r of rows) {
    if (!bySlug[r.slug]) bySlug[r.slug] = { slug: r.slug, circuit_name: r.circuit_name, pilots: [] };
    bySlug[r.slug].pilots.push({ name: r.name, best_ms: r.best_ms, avg_ms: r.avg_ms, total_laps: r.total_laps, session_count: r.session_count });
  }
  res.json(Object.values(bySlug));
});

// Borrar pilotos de un circuito (body: { names: ["Piloto A", "Piloto B"] })
app.delete('/api/circuit/:slug/pilots', httpAuth, (req, res) => {
  const names = req.body?.names;
  if (!Array.isArray(names) || !names.length) return res.status(400).json({ error: 'names requerido' });
  for (const name of names) db.deletePilotFromCircuit(req.params.slug, name);
  res.json({ ok: true, deleted: names.length });
});

// Unificar pilotos duplicados (body: { names: ["Variante A", "Variante B"], target: "Nombre final" })
app.post('/api/circuit/:slug/pilots/merge', httpAuth, (req, res) => {
  const names  = req.body?.names;
  const target = (req.body?.target || '').trim();
  if (!Array.isArray(names) || names.length < 2) return res.status(400).json({ error: 'names requiere 2+ nombres' });
  if (!target) return res.status(400).json({ error: 'target requerido' });
  db.mergePilotsInCircuit(req.params.slug, names, target);
  res.json({ ok: true, merged: names.length, target });
});

// Consulta batch de pilotos para la app (normaliza nombres antes de comparar)
app.get('/api/circuit/:slug/pilots/batch', readAuth, (req, res) => {
  const rawNames = (req.query.names || '').split(',').map(n => n.trim()).filter(Boolean);
  if (!rawNames.length) return res.json({});

  function norm(n) {
    return (n || '').toUpperCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/\./g, '').replace(/\s+/g, ' ').trim();
  }

  const rows = db.getPilotSessionsByCircuit(req.params.slug);

  // Agrupar por nombre normalizado
  const byNorm = {};
  for (const r of rows) {
    const key = norm(r.name);
    if (!byNorm[key]) byNorm[key] = [];
    byNorm[key].push(r);
  }

  // Para cada nombre solicitado, buscar coincidencia normalizada
  const result = {};
  for (const raw of rawNames) {
    const key = norm(raw);
    const sessions = byNorm[key];
    if (!sessions || !sessions.length) continue;

    // Ordenar sesiones por fecha desc y calcular posición
    const bySession = {};
    for (const r of sessions) {
      if (!bySession[r.session_id]) bySession[r.session_id] = [];
      bySession[r.session_id].push(r);
    }

    const sessionList = Object.values(bySession).map(ss => {
      const best = Math.min(...ss.map(r => r.best_ms));
      const avg  = Math.round(ss.reduce((a, r) => a + r.avg_ms, 0) / ss.length);
      const laps = ss.reduce((a, r) => a + r.laps, 0);
      return { started_at: ss[0].started_at, best_ms: best, avg_ms: avg, laps };
    }).sort((a, b) => b.started_at - a.started_at);

    result[raw] = {
      best_ms:       Math.min(...sessionList.map(s => s.best_ms)),
      avg_ms:        Math.round(sessionList.reduce((a, s) => a + s.avg_ms, 0) / sessionList.length),
      session_count: sessionList.length,
      total_laps:    sessionList.reduce((a, s) => a + s.laps, 0),
      sessions:      sessionList.slice(0, 5),
    };
  }

  res.json(result);
});

// Fichas de pilotos por circuito
app.get('/api/circuit/:slug/pilots', readAuth, (req, res) => {
  const rows = db.getPilotSessionsByCircuit(req.params.slug);

  // Agrupar por sesión para calcular posiciones
  const bySession = {};
  for (const r of rows) {
    if (!bySession[r.session_id]) bySession[r.session_id] = [];
    bySession[r.session_id].push(r);
  }
  for (const sid of Object.keys(bySession)) {
    bySession[sid].sort((a, b) => a.best_ms - b.best_ms);
  }

  // Filtro de nombres válidos (mismo criterio que el cliente)
  function validName(n) {
    if (!n || typeof n !== 'string') return false;
    const s = n.trim();
    if (s.length < 3) return false;
    if (/^\d+$/.test(s)) return false;
    if (/^kart\s*\d+$/i.test(s)) return false;
    if (/^(equipo|team|piloto|driver)\s*\d*$/i.test(s)) return false;
    if (/^\(sin nombre\)$/i.test(s)) return false;
    return true;
  }

  // Agregar por piloto
  const pilotMap = {};
  for (const r of rows) {
    if (!validName(r.name)) continue;
    const key = r.name.trim();
    if (!pilotMap[key]) pilotMap[key] = { name: key, sessions: [] };
    const rank = bySession[r.session_id];
    const pos = rank.findIndex(x => x.name === r.name) + 1;
    pilotMap[key].sessions.push({
      session_id: r.session_id,
      started_at: r.started_at,
      best_ms:    r.best_ms,
      avg_ms:     r.avg_ms,
      laps:       r.laps,
      position:   pos,
      total:      rank.length,
    });
  }

  const pilots = Object.values(pilotMap)
    .map(p => ({
      name:          p.name,
      session_count: p.sessions.length,
      best_ms:       Math.min(...p.sessions.map(s => s.best_ms)),
      avg_ms:        Math.round(p.sessions.reduce((a, s) => a + s.avg_ms, 0) / p.sessions.length),
      total_laps:    p.sessions.reduce((a, s) => a + s.laps, 0),
      sessions:      p.sessions.sort((a, b) => b.started_at - a.started_at),
    }))
    .sort((a, b) => a.best_ms - b.best_ms);

  res.json(pilots);
});

// Rating de pilotos por circuito (puntuación 0-1000)
function _computePilotRatings(slug) {
  return computePilotRatings(db.getPilotSessionsByCircuit(slug));
}

app.get('/api/circuit/:slug/pilot-ratings', readAuth, (req, res) => {
  try {
    res.json(_computePilotRatings(req.params.slug));
  } catch(e) {
    console.error('[Logger] Error calculando ratings:', e.message);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// Limpiar sesiones vacías
app.post('/api/cleanup', httpAuth, (req, res) => {
  db.cleanupEmptySessions();
  res.json({ ok: true });
});

// Añadir circuito en caliente
app.post('/api/circuits', httpAuth, (req, res) => {
  const { name, slug, port, country } = req.body || {};
  if (!name || !slug || !port) return res.status(400).json({ error: 'name, slug y port requeridos' });
  const cleanSlug = slug.trim().toLowerCase();
  if (!/^[a-z0-9-]{1,64}$/.test(cleanSlug)) return res.status(400).json({ error: 'slug inválido: solo minúsculas, números y guiones' });
  const portNum   = parseInt(port);
  if (isNaN(portNum) || portNum < 1 || portNum > 65535) return res.status(400).json({ error: 'port inválido' });
  if (monitors.has(cleanSlug)) return res.status(409).json({ error: `Slug '${cleanSlug}' ya existe` });
  if ((config.circuits || []).some(c => c.port === portNum)) return res.status(409).json({ error: `Puerto ${portNum} ya en uso` });
  const cfg = { name: name.trim(), slug: cleanSlug, port: portNum };
  if (typeof country === 'string' && /^[A-Za-z]{2,5}$/.test(country)) cfg.country = country.toUpperCase();
  const mon = new CircuitMonitor(cfg, _computePilotRatings);
  monitors.set(cleanSlug, mon);
  mon.start();
  config.circuits = config.circuits || [];
  config.circuits.push(cfg);
  try { fs.writeFileSync(configPath, JSON.stringify(config, null, 2)); } catch(e) {}
  res.json({ ok: true, circuit: cfg });
});

// Eliminar circuito en caliente
app.delete('/api/circuits/:slug', httpAuth, (req, res) => {
  const slug = req.params.slug;
  const mon  = monitors.get(slug);
  if (!mon) return res.status(404).json({ error: 'Circuito no encontrado' });
  try { mon.stop(); } catch(e) {}
  monitors.delete(slug);
  config.circuits = (config.circuits || []).filter(c => c.slug !== slug);
  try { fs.writeFileSync(configPath, JSON.stringify(config, null, 2)); } catch(e) {}
  res.json({ ok: true, slug });
});

// ── Stats (logger-stats.html servido desde src/) ─────────────────────────

app.get('/stats', (req, res) => {
  try {
    let html = fs.readFileSync(path.join(__dirname, '../src/logger-stats.html'), 'utf8');

    // Quitar la puerta de sesión de Firebase (solo vale en Vercel): en el VPS no
    // existen firebase-*.js ni /landing.html y la sesión es de otro origen. Va
    // delimitada por marcas en el HTML para no depender de cómo esté escrita.
    html = html.replace(/<!-- sp-auth-gate:inicio[\s\S]*?<!-- sp-auth-gate:fin -->\n?/, '');
    // Auto-conectar al propio servidor si no hay URL guardada en localStorage
    html = html.replace(
      `localStorage.getItem(LS_URL) || 'https://stintpro.duckdns.org'`,
      `localStorage.getItem(LS_URL) || location.origin`,
    );
    // Inyectar API key y URL automáticamente — el usuario no necesita introducirlas
    html = html.replace(
      `let _url = '';`,
      `let _url = location.origin;`,
    );
    // NOTA: la API key NO se inyecta en el HTML (se servía públicamente sin auth).
    // El usuario la introduce en el campo cfg-key para acciones de escritura;
    // las lecturas usan endpoints públicos y no la necesitan.
    // Cargar aunque no haya API key guardada en localStorage
    html = html.replace(
      `if (savedUrl && savedKey) load();`,
      `load();`,
    );
    // Inyectar nav de vuelta al inicio
    html = html.replace(
      `<div class="header">`,
      `<div style="background:#08090a;padding:10px 20px;border-bottom:1px solid #1a1b1e;display:flex;gap:10px">
  <a href="/" style="color:#555;text-decoration:none;font-size:12px;padding:4px 10px;border:1px solid #1e2030;border-radius:4px">← Inicio</a>
  <a href="/recordings" style="color:#5b8dee;text-decoration:none;font-size:12px;padding:4px 10px;border:1px solid #1e3a6e;border-radius:4px">⏺ Grabaciones</a>
</div>
<div class="header">`,
    );

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch(e) {
    console.error('[Logger] Error cargando logger-stats.html:', e.message);
    res.status(500).send('<pre>Error interno del servidor</pre>');
  }
});

// ── Panel de grabaciones (UI) ─────────────────────────────────────────────

app.get('/recordings', (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>StintPro Logger — Grabaciones</title>
<style>
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #08090a; color: #c9d1d9; font-family: 'DM Mono', 'Fira Mono', monospace; font-size: 13px; padding: 24px; }
  h1 { color: #5b8dee; font-size: 18px; font-weight: 500; margin-bottom: 4px; }
  .subtitle { color: #555; margin-bottom: 28px; font-size: 11px; }
  h2 { font-size: 12px; color: #888; text-transform: uppercase; letter-spacing: .08em; margin: 28px 0 10px; }
  .circuits { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 4px; }
  .country-head { flex-basis: 100%; font-size: 11px; font-weight: 700; color: #8890A8; text-transform: uppercase; letter-spacing: .08em; margin-top: 6px; padding-left: 8px; border-left: 3px solid #F5A623; }
  .circuit-card { background: #0e0f11; border: 1px solid #1e2030; border-radius: 6px; padding: 12px 16px; min-width: 200px; }
  .circuit-card .cname { font-weight: 500; color: #e6edf3; margin-bottom: 6px; }
  .circuit-card .cmeta { color: #555; font-size: 11px; margin-bottom: 10px; }
  .dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-right: 5px; }
  .dot.green  { background: #22c55e; }
  .dot.red    { background: #ef4444; }
  .dot.yellow { background: #fbbf24; }
  .btn { display: inline-block; padding: 5px 12px; border-radius: 4px; border: none; cursor: pointer; font-family: inherit; font-size: 11px; font-weight: 500; }
  .btn-blue   { background: #1e3a6e; color: #5b8dee; }
  .btn-blue:hover { background: #253f7a; }
  .btn-green  { background: #14532d; color: #22c55e; }
  .btn-green:hover { background: #166534; }
  .btn-red    { background: #450a0a; color: #ef4444; }
  .btn-red:hover  { background: #5a0e0e; }
  .btn-sm { padding: 3px 8px; font-size: 11px; }
  table { width: 100%; border-collapse: collapse; margin-top: 4px; }
  th { color: #555; font-weight: 400; text-align: left; padding: 6px 10px; border-bottom: 1px solid #1e2030; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; }
  td { padding: 7px 10px; border-bottom: 1px solid #12141a; color: #c9d1d9; vertical-align: middle; }
  tr:last-child td { border-bottom: none; }
  tr:hover td { background: #0e0f11; }
  .file-name { color: #8b949e; font-size: 11px; }
  .size { color: #555; }
  .empty { color: #333; font-style: italic; padding: 20px 10px; text-align: center; }
  .tag { display: inline-block; padding: 2px 6px; border-radius: 3px; font-size: 10px; }
  .tag-on  { background: #14532d; color: #22c55e; }
  .tag-off { background: #1a1b1f; color: #444; }
  #toast { position: fixed; bottom: 20px; right: 20px; background: #1e2030; border: 1px solid #2d3250; padding: 10px 16px; border-radius: 6px; color: #c9d1d9; font-size: 12px; opacity: 0; transition: opacity .2s; pointer-events: none; }
  #toast.show { opacity: 1; }
</style>
</head>
<body>
<div style="display:flex;gap:10px;margin-bottom:20px;flex-wrap:wrap">
  <a href="/" style="color:#555;text-decoration:none;font-size:12px;padding:5px 10px;border:1px solid #1e2030;border-radius:4px">← Inicio</a>
  <a href="/stats?v=2" style="color:#5b8dee;text-decoration:none;font-size:12px;padding:5px 10px;border:1px solid #1e3a6e;border-radius:4px">📊 Stats</a>
</div>
<h1>StintPro Logger</h1>
<div class="subtitle">Panel de grabaciones raw — <span id="server-url"></span></div>

<h2>Circuitos</h2>
<div class="circuits" id="circuits-list">
  <div class="empty">Cargando...</div>
</div>

<h2>Grabaciones</h2>
<table>
  <thead><tr><th>Circuito</th><th>Fichero</th><th>Tamaño</th><th>Fecha</th><th></th></tr></thead>
  <tbody id="recordings-body"><tr><td colspan="5" class="empty">Cargando...</td></tr></tbody>
</table>

<div id="toast"></div>

<script>
const $ = id => document.getElementById(id);
let _sessionKey = sessionStorage.getItem('sp_key') || '';
document.getElementById('server-url').textContent = location.host;

function getAuthHeaders() {
  return _sessionKey
    ? { 'Content-Type': 'application/json', 'X-API-Key': _sessionKey }
    : { 'Content-Type': 'application/json' };
}

function askKey() {
  const k = prompt('API Key requerida:');
  if (!k) return false;
  _sessionKey = k.trim();
  sessionStorage.setItem('sp_key', _sessionKey);
  return true;
}

function toast(msg, ok = true) {
  const t = $('toast');
  t.textContent = msg;
  t.style.borderColor = ok ? '#22c55e44' : '#ef444444';
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2500);
}

// Cabecera de país antes del primer circuito de cada grupo (orden de /api/status).
function withCountryHeaders(circuits, countries, row, cls) {
  let last = null;
  return circuits.map(c => {
    let h = '';
    if (c.country && c.country !== last) {
      last = c.country;
      const g = (countries || []).find(x => x.key === c.country);
      h = '<div class="' + cls + '">' + (g ? g.label : (c.country || '')) + '</div>';
    }
    return h + row(c);
  }).join('');
}

async function loadCircuits() {
  try {
    const r = await fetch('/api/status');
    const d = await r.json();
    const el = $('circuits-list');
    if (!d.circuits?.length) { el.innerHTML = '<div class="empty">Sin circuitos configurados</div>'; return; }
    el.innerHTML = withCountryHeaders(d.circuits, d.countries, c => \`
      <div class="circuit-card">
        <div class="cname">
          <span class="dot \${c.connected ? 'green' : 'red'}"></span>\${c.name}
        </div>
        <div class="cmeta">
          \${c.connected ? '● Conectado' : '○ Desconectado'}
          · \${c.lapCount || 0} vueltas
          · \${c.subscribers || 0} clientes
        </div>
        <div style="display:flex;gap:6px;align-items:center">
          <span class="tag \${c.rawLog ? 'tag-on' : 'tag-off'}" id="tag-\${c.slug}">
            \${c.rawLog ? 'REC ●' : 'REC ○'}
          </span>
          <button class="btn btn-sm \${c.rawLog ? 'btn-red' : 'btn-green'}"
            id="btn-\${c.slug}"
            onclick="toggleRawLog('\${c.slug}', \${!c.rawLog})">
            \${c.rawLog ? 'Detener' : 'Grabar'}
          </button>
        </div>
      </div>
    \`, 'country-head');
  } catch(e) { $('circuits-list').innerHTML = '<div class="empty">Error cargando circuitos</div>'; }
}

async function toggleRawLog(slug, enable) {
  if (!_sessionKey && !askKey()) return;
  try {
    const r = await fetch(\`/api/circuit/\${slug}/raw-log\`, {
      method: 'POST', headers: getAuthHeaders(),
      body: JSON.stringify({ enabled: enable }),
    });
    if (r.status === 401) {
      _sessionKey = '';
      sessionStorage.removeItem('sp_key');
      toast('API Key incorrecta', false);
      return;
    }
    if (r.ok) {
      toast(enable ? \`Grabando \${slug}\` : \`Grabación \${slug} detenida\`);
      await loadCircuits();
    }
  } catch(e) { toast('Error', false); }
}

async function downloadRecording(name) {
  if (!_sessionKey && !askKey()) return;
  try {
    const r = await fetch('/api/recordings/' + encodeURIComponent(name), { headers: { 'X-API-Key': _sessionKey } });
    if (r.status === 401) { _sessionKey = ''; sessionStorage.removeItem('sp_key'); toast('API Key incorrecta', false); return; }
    if (!r.ok) { toast('Error descargando', false); return; }
    const blob = await r.blob();
    const url  = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  } catch(e) { toast('Error de red', false); }
}

async function loadRecordings() {
  if (!_sessionKey && !askKey()) return;
  try {
    const r = await fetch('/api/recordings', { headers: getAuthHeaders() });
    if (r.status === 401) {
      _sessionKey = '';
      sessionStorage.removeItem('sp_key');
      $('recordings-body').innerHTML = '<tr><td colspan="5" class="empty">API Key incorrecta. Recarga la página.</td></tr>';
      return;
    }
    const files = await r.json();
    const tbody = $('recordings-body');
    if (!files.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty">No hay grabaciones todavía.<br>Activa la grabación en un circuito para empezar.</td></tr>';
      return;
    }
    tbody.innerHTML = files.map(f => {
      const slug = f.name.split('_')[0];
      const kb   = f.size < 1024 * 1024
        ? (f.size / 1024).toFixed(1) + ' KB'
        : (f.size / 1024 / 1024).toFixed(1) + ' MB';
      const date = new Date(f.mtime).toLocaleString('es-ES', {
        day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit',
      });
      return \`<tr>
        <td><b>\${slug}</b></td>
        <td class="file-name">\${f.name}</td>
        <td class="size">\${kb}</td>
        <td>\${date}</td>
        <td><button class="btn btn-blue btn-sm" data-f="\${f.name}" onclick="downloadRecording(this.dataset.f)">Descargar</button></td>
      </tr>\`;
    }).join('');
  } catch(e) {
    $('recordings-body').innerHTML = '<tr><td colspan="5" class="empty">Error cargando grabaciones</td></tr>';
  }
}

loadCircuits();
loadRecordings();
setInterval(loadCircuits, 10000);
setInterval(loadRecordings, 15000);
</script>
</body>
</html>`);
});

// ── Raw log / recordings ──────────────────────────────────────────────────

// Listar grabaciones
app.get('/api/recordings', httpAuth, (req, res) => {
  const dir = recordingsDir;
  if (!fs.existsSync(dir)) return res.json([]);
  try {
    const files = fs.readdirSync(dir)
      .filter(f => f.endsWith('.ndjson'))
      .map(f => {
        const stat = fs.statSync(path.join(dir, f));
        return { name: f, size: stat.size, mtime: stat.mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);
    res.json(files);
  } catch(e) { console.error('[Logger] Error listando grabaciones:', e.message); res.status(500).json({ error: 'Error interno del servidor' }); }
});

// Descargar una grabación
app.get('/api/recordings/:file', httpAuth, (req, res) => {
  const name = path.basename(req.params.file);
  if (!name.endsWith('.ndjson')) return res.status(400).json({ error: 'Tipo inválido' });
  const filePath = path.join(recordingsDir, name);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'No encontrado' });
  res.download(filePath);
});

// Activar/desactivar raw log de un circuito
app.post('/api/circuit/:slug/raw-log', httpAuth, (req, res) => {
  const mon = monitors.get(req.params.slug);
  if (!mon) return res.status(404).json({ error: 'Circuito no encontrado' });
  const enabled = req.body?.enabled !== false;
  mon.setRawLog(enabled);
  res.json({ ok: true, slug: req.params.slug, rawLog: enabled });
});

// ── WebSocket server ──────────────────────────────────────────────────────

const server = http.createServer(app);
// maxPayload: los mensajes legítimos (auth con JWT, list, subscribe, pilot) pesan
// pocos KB. Sin tope, ws aceptaba frames de 100 MiB ANTES de autenticar y un
// anónimo podía llevar el proceso (que graba todos los circuitos) a OOM.
const wss    = new WebSocketServer({ server, maxPayload: 64 * 1024 });

// Mensajes del panel al piloto en pista (listas de pilotos y móviles por piloto).
// Su latido (ping a los móviles) se para al cerrar el servidor.
const teamLink = createTeamLink();
server.on('close', () => teamLink.stop());

wss.on('connection', (ws) => {
  ws._authed = !API_KEY; // si no hay key configurada, auto-autenticado
  // Errores de protocolo del cliente (frame > maxPayload, UTF-8 inválido…): ws los
  // emite como 'error' en este socket y, sin listener, tumbarían el proceso. ws
  // ya cierra la conexión con el código adecuado (1009, 1007…).
  ws.on('error', (e) => { console.warn('[WS] cliente:', e.code || e.message); });

  // Timeout: si no llega auth en 10s, cerrar
  const authTimeout = API_KEY
    ? setTimeout(() => {
        if (!ws._authed) {
          ws.send(JSON.stringify({ type: 'error', msg: 'auth_timeout', fatal: true }));
          ws.close();
        }
      }, 10000)
    : null;
  // Si el cliente se va antes de autenticar, el timer no debe quedar vivo 10 s
  if (authTimeout) ws.on('close', () => clearTimeout(authTimeout));

  // Los mensajes se procesan en cola por conexión (ver registro de 'message'
  // más abajo): si el cliente manda auth+subscribe/list seguidos sin esperar
  // auth_ok (patrón habitual — ver logger-connector.js), el segundo mensaje
  // podía colarse ANTES de que terminara el await a verifyFirebaseIdToken del
  // primero (un await, aunque resuelva rápido, siempre cede el turno al
  // microtask queue) → "list"/"subscribe" veían ws._authed aún en false y el
  // servidor cerraba con auth_required fatal aunque el JWT fuera válido.
  // Reproducido: ~40% de fallos en 20 intentos seguidos con JWT real.
  const handleWsMessage = async (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); }
    catch(e) { ws.send(JSON.stringify({ type: 'error', msg: 'json_invalido' })); return; }

    // auth — primer mensaje obligatorio cuando hay API_KEY.
    // Acepta la API key (paneles/admin) O un ID token de Firebase (app con sesión).
    if (msg.type === 'auth') {
      const okKey = !API_KEY || keyEqual(msg.apikey, API_KEY);
      const okJwt = msg.token ? !!(await verifyFirebaseIdToken(msg.token)) : false;
      if (okKey || okJwt) {
        ws._authed = true;
        if (authTimeout) clearTimeout(authTimeout);
        ws.send(JSON.stringify({ type: 'auth_ok' }));
      } else {
        ws.send(JSON.stringify({ type: 'error', msg: 'auth_failed', fatal: true }));
        ws.close();
      }
      return;
    }

    if (!ws._authed) {
      ws.send(JSON.stringify({ type: 'error', msg: 'auth_required', fatal: true }));
      ws.close();
      return;
    }

    // list — estado de todos los circuitos
    if (msg.type === 'list') {
      ws.send(JSON.stringify({
        type: 'circuits',
        circuits: Array.from(monitors.values()).map(m => m.getInfo()),
      }));
      return;
    }

    // subscribe — conectarse a un circuito
    if (msg.type === 'subscribe') {
      const slug = (msg.slug || '').trim();
      const mon  = monitors.get(slug);
      if (!mon) {
        ws.send(JSON.stringify({
          type: 'error',
          msg:  `Circuito '${slug}' no encontrado. Disponibles: ${[...monitors.keys()].join(', ')}`,
        }));
        return;
      }
      mon.subscribe(ws);
      return;
    }

    // pilot — subscripción filtrada por dorsal para la app del piloto.
    // `pilot` (opcional) = índice del piloto en la lista que publica el panel.
    if (msg.type === 'pilot') {
      const slug   = (msg.slug   || '').trim();
      const dorsal = (msg.dorsal || '').toString().trim();
      const mon    = monitors.get(slug);
      if (!mon) {
        ws.send(JSON.stringify({ type: 'error', msg: `Circuito '${slug}' no encontrado` }));
        return;
      }
      if (!dorsal) {
        ws.send(JSON.stringify({ type: 'error', msg: 'dorsal requerido' }));
        return;
      }
      const p = validatePilotIndex(msg.pilot);
      if (p.error) {
        ws.send(JSON.stringify({ type: 'error', msg: p.error }));
        return;
      }
      mon.subscribePilot(ws, dorsal);
      teamLink.registerPilot(ws, slug, dorsal, p.pilot);
      return;
    }

    // team_roster — el panel publica sus pilotos y cuál va en pista
    // Los errores llevan about:'team_roster' para que el panel los muestre.
    if (msg.type === 'team_roster') {
      const slug = (msg.slug || '').trim();
      if (!monitors.get(slug)) {
        ws.send(JSON.stringify({ type: 'error', msg: `Circuito '${slug}' no encontrado`, about: 'team_roster' }));
        return;
      }
      const r = validateRoster(msg);
      if (r.error) {
        ws.send(JSON.stringify({ type: 'error', msg: r.error, about: 'team_roster' }));
        return;
      }
      const res = teamLink.setRoster(ws, slug, r);
      if (res.error) ws.send(JSON.stringify({ type: 'error', msg: res.error, about: 'team_roster' }));
      return;
    }

    // team_watch — la radio web observa un dorsal sin publicar: recibe la
    // lista (con su origen y si hay panel conectado) y la presencia de móviles.
    if (msg.type === 'team_watch') {
      const slug   = (msg.slug || '').trim();
      const dorsal = (msg.dorsal ?? '').toString().trim();
      if (!monitors.get(slug)) {
        ws.send(JSON.stringify({ type: 'error', msg: `Circuito '${slug}' no encontrado`, about: 'team_watch' }));
        return;
      }
      if (!dorsal || dorsal.length > 16) {
        ws.send(JSON.stringify({ type: 'error', msg: 'dorsal requerido (≤16)', about: 'team_watch' }));
        return;
      }
      teamLink.watch(ws, slug, dorsal);
      return;
    }

    // roster_get — la app pide la lista para «¿Quién eres?»
    if (msg.type === 'roster_get') {
      const slug = (msg.slug || '').trim();
      if (!monitors.get(slug)) {
        ws.send(JSON.stringify({ type: 'error', msg: `Circuito '${slug}' no encontrado` }));
        return;
      }
      const r = teamLink.getRoster(slug, msg.dorsal);
      ws.send(JSON.stringify({ type: 'team_roster', pilotos: r ? r.pilotos : null, current: r ? r.current : null }));
      return;
    }

    // team_msg — mensaje del equipo al piloto. Todo error lleva el `id` del
    // mensaje (si vino) para que el panel rechace ese envío pendiente.
    if (msg.type === 'team_msg') {
      const slug  = (msg.slug || '').trim();
      const mon   = monitors.get(slug);
      const v     = mon ? validateTeamMsg(msg) : { error: 'slug, dorsal y text requeridos' };
      const errId = typeof msg.id === 'string' ? { id: msg.id } : {};
      if (v.error) {
        ws.send(JSON.stringify({ type: 'error', msg: v.error, ...errId }));
        return;
      }
      // Rate limit por conexión (máx 10 mensajes / 10 s): no hay control de
      // pertenencia dorsal↔usuario, así que al menos se acota el volumen para
      // que un usuario válido no pueda inundar al piloto de otro equipo.
      // TODO(pertenencia): al abrir registro público, atar cada dorsal a su
      // equipo/usuario y rechazar team_msg a dorsales ajenos. Con la base de
      // usuarios por invitación actual el riesgo residual es aceptable.
      const nowTs = Date.now();
      ws._teamMsgTimes = (ws._teamMsgTimes || []).filter(t => nowTs - t < 10000);
      if (ws._teamMsgTimes.length >= 10) {
        ws.send(JSON.stringify({ type: 'error', msg: 'demasiados mensajes, espera unos segundos', ...errId }));
        return;
      }
      ws._teamMsgTimes.push(nowTs);

      const delivered = teamLink.deliver(slug, v);
      ws.send(JSON.stringify({ type: 'team_msg_sent', id: v.id, dorsal: v.dorsal, pilot: v.pilot, text: v.text, delivered }));
      return;
    }

    ws.send(JSON.stringify({ type: 'error', msg: `Tipo desconocido: ${msg.type}` }));
  };

  ws.on('message', (raw) => {
    ws._msgQueue = (ws._msgQueue || Promise.resolve())
      .then(() => handleWsMessage(raw))
      .catch((e) => console.error('[WS] Error procesando mensaje:', e.message));
  });
});

  return { app, server, wss, monitors, config, computePilotRatings: _computePilotRatings };
}

// ── Arranque real ───────────────────────────────────────────────────────────
// Solo cuando se ejecuta directamente (`node server.js` / systemd). Al importarse
// como módulo (tests) NO se llama a listen() ni se conecta a ningún circuito.

async function start() {
  const config  = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
  const API_KEY = (process.env.STINTPRO_API_KEY || config.apiKey || '').trim();
  const PORT    = parseInt(process.env.PORT || config.port || config.server?.httpPort || 3000);

  // Fail-closed: si no hay API key (p.ej. el .env no cargó), NO arrancar abierto
  // a internet. Escape para dev local: STINTPRO_ALLOW_NO_KEY=true.
  if (!API_KEY && process.env.STINTPRO_ALLOW_NO_KEY !== 'true') {
    console.error('[SEGURIDAD] STINTPRO_API_KEY no configurada → el logger NO arranca (evita quedar abierto).');
    console.error('  Define STINTPRO_API_KEY en el .env, o STINTPRO_ALLOW_NO_KEY=true para forzar (solo dev local).');
    process.exit(1);
  }

  await db.init();

  // Cierra las sesiones colgadas (is_active=1) de reinicios o carreras acabadas en
  // silencio, sellándolas con su última vuelta real. 30 min = ventana de resume
  // (RESUME_MAX_AGE_MS de circuit-monitor): nada reanudable es más viejo, así que
  // esto no interfiere con _tryResumeSession, que cierra/continúa las recientes.
  const closedStale = db.closeStaleSessions(30 * 60 * 1000);
  if (closedStale) console.log(`[Logger] ${closedStale} sesión(es) colgada(s) cerradas al arrancar`);

  const monitors = new Map(); // slug → CircuitMonitor
  const { server, computePilotRatings } = createServer({ apiKey: API_KEY, monitors, config });

  // Conexión real a cada circuito (Apex). Fuera de createServer para que los
  // tests puedan construir la app sin abrir sockets a circuitos reales.
  // Arranque escalonado: abrir ~18 handshakes simultáneos contra el mismo host
  // de Apex hacía que alguno se quedara sin respuesta (ver el timeout de conexión
  // en circuit-monitor.js). Unos cientos de ms entre monitores lo evita.
  const MONITOR_START_STAGGER_MS = 300;
  let startDelay = 0;
  for (const cfg of (config.circuits || [])) {
    if (!cfg.slug) continue;
    const mon = new CircuitMonitor(cfg, computePilotRatings);
    monitors.set(cfg.slug, mon);
    setTimeout(() => mon.start(), startDelay);
    startDelay += MONITOR_START_STAGGER_MS;
  }
  console.log(`[Logger] ${monitors.size} circuitos monitorizados`);

  // Bind a localhost: el logger NO se expone a internet directamente.
  // El acceso público va SOLO por nginx (443/TLS) → proxy a 127.0.0.1:3000.
  const BIND = process.env.STINTPRO_BIND || '127.0.0.1';
  // Read-auth es fail-open por diseño (los paneles públicos /stats y /recordings
  // leen sin credencial). El riesgo es que un .env sin el flag deje las lecturas
  // abiertas SIN que nadie se entere → lo hacemos ruidoso en el arranque.
  const enforceReadAuth = process.env.ENFORCE_READ_AUTH === 'true';
  server.listen(PORT, BIND, () => {
    console.log(`[Logger] Escuchando en ${BIND}:${PORT}`);
    console.log(`[Logger] API Key: ${API_KEY ? API_KEY.substring(0, 8) + '...' : '(ninguna)'}`);
    if (enforceReadAuth) {
      console.log('[Logger] Read-auth: ENFORZADO (las lecturas exigen API key o ID token de Firebase)');
    } else {
      console.warn('[SEGURIDAD] Read-auth NO enforzado (ENFORCE_READ_AUTH!=="true") → las lecturas de datos se sirven SIN credencial. Define ENFORCE_READ_AUTH=true en el .env para cerrarlas.');
    }
  });

  server._monitors = monitors;   // para el apagado limpio (shutdown)
  return server;
}

module.exports = { createServer, start, verifyFirebaseIdToken, _injectJwksForTest };

// Apagado limpio. systemctl restart manda SIGTERM y el proceso moría sin más, así
// que el último snapshot podía tener hasta 10s de antigüedad. Se fuerza uno final
// para que la reanudación tras el reinicio arranque del estado más fresco posible.
// Las sesiones NO se cierran a propósito: quedan is_active=1 para poder reanudarlas
// (CircuitMonitor._tryResumeSession cierra las que resulten no ser la misma carrera).
function shutdown(signal, monitors) {
  console.log(`[Logger] ${signal} recibido — guardando snapshots de las sesiones activas`);
  let n = 0;
  for (const mon of monitors.values()) {
    try { if (mon.sessionId && mon._saveSnapshot) { mon._saveSnapshot(); n++; } } catch (e) {}
  }
  console.log(`[Logger] ${n} sesión(es) con snapshot al día — saliendo`);
  process.exit(0);
}

if (require.main === module) {
  start().then(server => {
    const monitors = server && server._monitors ? server._monitors : new Map();
    for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => shutdown(sig, monitors));
  }).catch(e => {
    console.error('[Logger] Error de arranque:', e);
    process.exit(1);
  });
}
