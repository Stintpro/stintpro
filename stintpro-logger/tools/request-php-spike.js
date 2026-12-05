#!/usr/bin/env node
// ── Spike: ¿sirve request.php de Apex en VIVO y con qué retraso? ─────────────
// Pregunta a medir antes de integrarlo en la app: durante una carrera real,
// ¿cuánto tarda una parada en aparecer en request.php respecto a cuando el WS
// la detecta? ¿Viene la duración oficial y el piloto? ¿Falla / se satura?
//
// Por cada circuito: escucha el WS con el mismo parser del logger (pit in/out
// con su hora de reloj) y, mientras hay carrera, cada --interval s pide en UN
// POST las paradas (.P) + info de equipo (.INF) de todas las filas. Registra la
// primera vez que request.php muestra cada parada / cada pit-out / cada cambio
// de piloto en pista. Nada de esto toca la app ni el VPS: solo lee.
//
// Uso:
//   node tools/request-php-spike.js lossantos:8093 campillos:9373   (slug:puertoWS)
//   STINTPRO_API_KEY=... node tools/request-php-spike.js --all      (todos los del logger)
//   Opciones: --interval 30  --hours 12  --out data/spike  --force (preguntar sin carrera, para probar)
//   Informe de una captura ya hecha:  node tools/request-php-spike.js --report <fichero.ndjson>
//
// Salida: <out>/spike_<fecha>.ndjson (eventos crudos) + informe al terminar (Ctrl+C).

const fs   = require('fs');
const path = require('path');
const WebSocket     = require('ws');
const ApexParser    = require('../apex-parser');

const REQUEST_URL = 'https://live-data.apex-timing.com/live-timing/commonv2/functions/request.php';
const WS_TO_REQUEST_PORT = -3;          // configPort = puerto WS − 3 (verificado en 4 circuitos)
const ACTIVE_WINDOW_MS   = 10 * 60e3;   // se pregunta solo si hubo vuelta en los últimos 10 min
const REQUEST_TIMEOUT_MS = 8000;

// ── Argumentos ──────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const opt = (name, def) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : def; };
const INTERVAL_S = Number(opt('--interval', 30));
const HOURS      = Number(opt('--hours', 12));
const OUT_DIR    = path.resolve(__dirname, '..', opt('--out', 'data/spike'));
const FORCE      = argv.includes('--force'); // pregunta aunque no haya carrera (solo para probar)

// ── Informe (también usable sobre una captura antigua) ─────────────────────
function pct(sorted, p) { return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : null; }
function fmtS(ms) { return ms == null ? '—' : `${(ms / 1000).toFixed(1)} s`; }
function stats(arr) {
  const s = arr.slice().sort((a, b) => a - b);
  return `n=${s.length}  mediana=${fmtS(pct(s, 0.5))}  p90=${fmtS(pct(s, 0.9))}  máx=${fmtS(s[s.length - 1])}`;
}

function report(file) {
  const ev = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  const bySlug = {};
  for (const e of ev) (bySlug[e.slug] ??= []).push(e);
  const lines = [`\nInforme request.php — ${path.basename(file)}`];
  for (const [slug, es] of Object.entries(bySlug)) {
    const polls = es.filter(e => e.kind === 'poll');
    if (!polls.length) continue;
    const errs  = polls.filter(e => !e.ok);
    const lat   = polls.filter(e => e.ok).map(e => e.latencyMs);
    const wsIn  = es.filter(e => e.kind === 'ws_pit' && e.type === 'in');
    const wsOut = es.filter(e => e.kind === 'ws_pit' && e.type === 'out');
    const hist  = es.filter(e => e.kind === 'rq_pit_in' && e.backfill);
    const rqIn  = es.filter(e => e.kind === 'rq_pit_in' && !e.backfill);
    const rqOut = es.filter(e => e.kind === 'rq_pit_out' && !e.backfill);
    // Empareja cada evento del WS con la 1ª aparición en request.php de la misma
    // fila, posterior al WS y dentro de 10 min (el retraso que nos importa).
    const pair = (wsEvs, rqEvs) => {
      const used = new Set(), delays = [];
      let missing = 0;
      for (const w of wsEvs) {
        const m = rqEvs.find((r, i) => !used.has(i) && r.rowId === w.rowId && r.t >= w.t - 5e3 && r.t - w.t < 10 * 60e3 && used.add(i) !== undefined);
        if (m) delays.push(Math.max(0, m.t - w.t)); else missing++;
      }
      return { delays, missing };
    };
    const pi = pair(wsIn, rqIn), po = pair(wsOut, rqOut);
    const withDriver = [...hist, ...rqIn].filter(e => e.driverId && e.driverId !== '0').length;
    const drvChg = es.filter(e => e.kind === 'rq_driver_change').length;
    const offByFull = rqOut.filter(e => e.wsPitDur != null).map(e => Math.abs(e.durMs - e.wsPitDur * 1000));
    lines.push(
      `\n■ ${slug}  (${es.filter(e => e.title).pop()?.title || 'sin título'})`,
      `  peticiones: ${polls.length}  errores/timeout: ${errs.length}  latencia: ${stats(lat)}  tamaño medio: ${Math.round(polls.filter(e => e.ok).reduce((a, e) => a + e.bytes, 0) / Math.max(1, lat.length) / 1024)} KB`,
      `  historial recuperado al conectar: ${hist.length} paradas (lo que el WS no puede dar si entras tarde)`,
      `  paradas en vivo — WS: ${wsIn.length} in / ${wsOut.length} out · request.php: ${rqIn.length} in / ${rqOut.length} out`,
      `  retraso pit-in  (WS → request.php): ${stats(pi.delays)}  · nunca aparecieron: ${pi.missing}`,
      `  retraso pit-out (WS → request.php): ${stats(po.delays)}  · nunca aparecieron: ${po.missing}`,
      `  paradas con piloto identificado: ${withDriver}/${hist.length + rqIn.length} · cambios de piloto en pista vistos: ${drvChg}`,
      offByFull.length ? `  |duración request.php − duración WS(otr)|: ${stats(offByFull)}`
        : wsOut.length ? `  duración WS(otr): no llegó en ningún pit-out → request.php es la única fuente oficial` : `  duración WS vs request.php: sin pit-outs en vivo que comparar`,
      `  (con --interval ${es.find(e => e.kind === 'start')?.intervalS ?? INTERVAL_S}s el retraso mínimo esperable es ~la mitad del intervalo)`,
    );
  }
  console.log(lines.join('\n'));
}

if (argv[0] === '--report') { report(argv[1]); process.exit(0); }

// ── Circuitos a vigilar ─────────────────────────────────────────────────────
async function circuitList() {
  if (argv.includes('--all')) {
    const key = process.env.STINTPRO_API_KEY;
    if (!key) { console.error('--all necesita STINTPRO_API_KEY en el entorno'); process.exit(2); }
    const r = await fetch('https://stintpro.duckdns.org/api/status', { headers: { 'x-api-key': key } });
    return (await r.json()).circuits.map(c => ({ slug: c.slug, wsPort: c.port }));
  }
  const pairs = argv.filter(a => /^[\w-]+:\d+$/.test(a)).map(a => { const [slug, p] = a.split(':'); return { slug, wsPort: Number(p) }; });
  if (!pairs.length) { console.error('Indica circuitos slug:puertoWS o --all (ver cabecera)'); process.exit(2); }
  return pairs;
}

// ── Captura ────────────────────────────────────────────────────────────────
fs.mkdirSync(OUT_DIR, { recursive: true });
const OUT_FILE = path.join(OUT_DIR, `spike_${new Date().toISOString().replace(/[:.]/g, '-')}.ndjson`);
const out = fs.createWriteStream(OUT_FILE, { flags: 'a' });
const log = (e) => out.write(JSON.stringify({ t: Date.now(), ...e }) + '\n');

function watch({ slug, wsPort }) {
  const reqPort = wsPort + WS_TO_REQUEST_PORT;
  // primed=false → la 1ª respuesta tras conectar/nueva sesión es HISTORIAL (lo que
  // ya había pasado): se marca backfill y no cuenta para medir retrasos.
  const st = { title: '', lastLapAt: 0, pits: new Map(), current: new Map(), busy: false, lastPitDur: new Map(), primed: false };
  const rowOf = (dorsal) => parser.getKartIds().find(k => k.dorsal === dorsal)?.rowId?.replace('r', '') ?? null;

  const parser = new ApexParser({
    onLap:   () => { st.lastLapAt = Date.now(); },
    onPit:   (dorsal, type, stands, ts, pitDur) => {
      const rowId = rowOf(dorsal);
      if (type === 'out' && pitDur != null && rowId) st.lastPitDur.set(rowId, pitDur);
      log({ slug, kind: 'ws_pit', type, dorsal, rowId, pitDur: pitDur ?? null });
    },
    onTitle: (t) => { st.title = t; log({ slug, kind: 'title', title: t }); },
    onNewSession: () => { st.pits.clear(); st.current.clear(); st.primed = false; log({ slug, kind: 'new_session' }); },
  });

  let ws, retry = 1000;
  const connect = () => {
    ws = new WebSocket(`wss://live-data.apex-timing.com:${wsPort}/`, {
      headers: { Origin: 'https://live.apex-timing.com', 'User-Agent': 'Mozilla/5.0 StintPro-Spike/1.0' },
    });
    ws.on('open',    () => { retry = 1000; log({ slug, kind: 'ws_open' }); });
    ws.on('message', (m) => { try { parser.parse(m.toString()); } catch (e) { log({ slug, kind: 'parse_error', msg: e.message }); } });
    ws.on('error',   () => {});
    ws.on('close',   () => { log({ slug, kind: 'ws_close' }); setTimeout(connect, retry = Math.min(retry * 2, 60e3)); });
  };
  connect();

  async function poll() {
    if (st.busy || (!FORCE && Date.now() - st.lastLapAt > ACTIVE_WINDOW_MS)) return;
    const ids = parser.getKartIds().map(k => k.rowId.replace('r', ''));
    if (!ids.length) return;
    st.busy = true;
    const request = ids.map(id => `#-999#D${id}.P#1#D${id}.INF`).join('').replace(/^#-999#/, 'D#-999#');
    const t0 = Date.now();
    let body = '', ok = false, err = null;
    try {
      const ctl = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
      const r = await fetch(REQUEST_URL, { method: 'POST', body: new URLSearchParams({ port: String(reqPort), request }), signal: ctl });
      body = (await r.text()).trim();
      ok = r.ok && body !== 'error';
      if (!ok) err = `HTTP ${r.status} ${body.slice(0, 40)}`;
    } catch (e) { err = e.name === 'TimeoutError' ? 'timeout' : e.message; }
    st.busy = false;
    log({ slug, kind: 'poll', ok, err, latencyMs: Date.now() - t0, bytes: body.length, karts: ids.length, title: st.title });
    if (!ok) return;
    const backfill = !st.primed;
    st.primed = true;

    for (const line of body.split('\n')) {
      // D24570.P02#2|108|in|out|dur|stint|vueltas|driverId|acumPiloto
      let m = line.match(/^D(\d+)\.P(\d+)#(.*)$/);
      if (m) {
        const [rowId, n, f] = [m[1], m[2], m[3].split('|')];
        const key = `${rowId}.${n}`, prev = st.pits.get(key);
        const rec = { lap: +f[1], inMs: +f[2], outMs: f[3] ? +f[3] : null, durMs: f[4] ? +f[4] : null, driverId: f[7] || null };
        if (!prev) log({ slug, kind: 'rq_pit_in', rowId, n: +n, backfill, ...rec });
        if (rec.outMs != null && (!prev || prev.outMs == null)) {
          log({ slug, kind: 'rq_pit_out', rowId, n: +n, backfill, ...rec, wsPitDur: st.lastPitDur.get(rowId) ?? null });
        }
        st.pits.set(key, rec);
        continue;
      }
      m = line.match(/^D(\d+)\.INF#(.*)$/);
      if (m) {
        const cur = m[2].match(/<driver\s[^>]*id="(\d+)"[^>]*current="1"/)?.[1] ?? null;
        if (cur && st.current.has(m[1]) && st.current.get(m[1]) !== cur) log({ slug, kind: 'rq_driver_change', rowId: m[1], from: st.current.get(m[1]), to: cur });
        if (cur) st.current.set(m[1], cur);
      }
    }
  }
  setInterval(poll, INTERVAL_S * 1000);
  return () => { try { ws.removeAllListeners('close'); ws.close(); } catch (e) {} };
}

(async () => {
  const circuits = await circuitList();
  log({ slug: '_', kind: 'start', intervalS: INTERVAL_S, circuits });
  console.log(`Spike request.php → ${OUT_FILE}\n${circuits.length} circuito(s), cada ${INTERVAL_S}s mientras haya carrera, ${HOURS}h. Ctrl+C para parar e imprimir el informe.`);
  const stops = circuits.map(watch);
  const finish = () => { stops.forEach(s => s()); out.end(() => { report(OUT_FILE); process.exit(0); }); };
  process.on('SIGINT', finish);
  process.on('SIGTERM', finish);
  setTimeout(finish, HOURS * 3600e3);
})();
