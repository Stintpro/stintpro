#!/usr/bin/env node
// ── Spike: ¿guarda live_ajax.php de Apex TODA una carrera larga? ─────────────
// live_ajax.php es el respaldo HTTP del WS de Apex (ver memoria
// project-stintpro-apex-live-ajax). Con `init=<G>&index=<k>` devuelve todas las
// líneas delta de la sesión desde la k: en una tanda de práctica de Los Santos
// (2026-10-26) devolvió las 225 desde el inicio. Antes de usarlo para rellenar
// huecos hay que saber si en una resistencia de horas sigue devolviendo desde
// la línea 1 o si Apex recorta (y a partir de cuántas líneas).
//
// Por cada circuito, cada --interval s:
//   1. init=0&index=0     → generación G e índice actual I (+ parrilla)
//   2. init=G&index=1     → todo lo que Apex guarda de la sesión
// y registra cuántas líneas devuelve frente a las I−1 que debería. Si la
// cobertura baja del 100 % con la misma G, Apex recorta: el informe da la
// ventana que conserva. Solo lee; no toca la app ni el VPS.
//
// Uso:
//   node tools/live-ajax-spike.js campillos:9373 karting-lossantos:8093   (slug:puertoWS)
//   Opciones: --interval 300  --hours 26  --out data/spike
//   Informe de una captura ya hecha:  node tools/live-ajax-spike.js --report <fichero.ndjson>
//
// Salida: <out>/live-ajax_<fecha>.ndjson (una línea por consulta) + informe al terminar (Ctrl+C).

const fs   = require('fs');
const path = require('path');

const AJAX_URL = 'https://live-data.apex-timing.com/live-timing/commonv2/functions/live_ajax.php';
const WS_TO_AJAX_PORT    = +1;     // port = configPort + 4 = puerto WS + 1 (verificado RKC y Los Santos)
const REQUEST_TIMEOUT_MS = 30000;  // la sesión entera de una 24H puede pesar varios MB

// ── Argumentos ──────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const opt = (name, def) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : def; };
const INTERVAL_S = Number(opt('--interval', 300));
const HOURS      = Number(opt('--hours', 26));
const OUT_DIR    = path.resolve(__dirname, '..', opt('--out', 'data/spike'));

// ── Consulta ────────────────────────────────────────────────────────────────
async function ajax(port, init, index) {
  const qs = `version=1&init=${init}&index=${index}&port=${port}&counter=0&duration=0&id=0&ignored=0`;
  const t0 = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res  = await fetch(`${AJAX_URL}?${qs}`, { signal: ctl.signal });
    const body = await res.text();
    const at1 = body.indexOf('@'), at2 = body.indexOf('@', at1 + 1);
    if (at1 < 0 || at2 < 0) return { ok: false, latencyMs: Date.now() - t0, error: body.slice(0, 80) || '(vacío)' };
    const lines = body.slice(at2 + 1).split('\n').filter(l => l.trim() !== '');
    return { ok: true, latencyMs: Date.now() - t0, bytes: body.length,
             gen: Number(body.slice(0, at1)), index: Number(body.slice(at1 + 1, at2)), lines };
  } catch (e) {
    return { ok: false, latencyMs: Date.now() - t0, error: e.name === 'AbortError' ? 'timeout' : e.message };
  } finally { clearTimeout(timer); }
}

const countdownOf = lines => {
  const l = lines.find(x => x.startsWith('dyn1|countdown|'));
  return l ? Number(l.split('|')[2]) : null;
};

async function poll(slug, port, out) {
  const snap = await ajax(port, 0, 0);
  const ev = { at: new Date().toISOString(), slug };
  // Cuerpo vacío = circuito sin sesión en el servidor (su WS tampoco manda nada)
  if (!snap.ok && snap.error === '(vacío)') return write(out, { ...ev, ok: true, mode: '∅', gen: 0, index: 0,
    returned: 0, expected: 0, coverage: null, laps: 0, bytes: 0, latencyMs: snap.latencyMs });
  if (!snap.ok) return write(out, { ...ev, ok: false, step: 'snapshot', error: snap.error });
  const mode = (snap.lines[0] || '').split('|')[1] || '';   // init|r| carrera · p práctica · n sin sesión
  // Sin líneas delta todavía (sin sesión o recién empezada): Apex contesta vacío a index=1
  if (snap.index <= 1) return write(out, { ...ev, ok: true, mode, gen: snap.gen, index: snap.index,
    returned: 0, expected: 0, coverage: null, laps: 0, bytes: snap.bytes, latencyMs: snap.latencyMs });
  const hist = await ajax(port, snap.gen, 1);
  if (!hist.ok) return write(out, { ...ev, ok: false, step: 'history', gen: snap.gen, index: snap.index, error: hist.error });
  const expected = Math.max(0, hist.index - 1);
  write(out, {
    ...ev, ok: true, mode, gen: hist.gen, index: hist.index,
    returned: hist.lines.length, expected,
    coverage: expected ? +(hist.lines.length / expected).toFixed(4) : null,
    resent: hist.gen !== snap.gen || hist.lines[0]?.startsWith('init|'),  // G caducó entre las dos consultas
    firstLine: (hist.lines[0] || '').slice(0, 80),
    firstCountdownMs: countdownOf(hist.lines),
    laps: hist.lines.filter(l => /^r\d+\|\*\|\d+\|/.test(l)).length,
    bytes: hist.bytes, latencyMs: hist.latencyMs,
  });
}

function write(out, e) {
  fs.appendFileSync(out, JSON.stringify(e) + '\n');
  const cov = e.coverage == null ? '—' : `${(e.coverage * 100).toFixed(1)} %`;
  console.log(e.ok
    ? `${e.at.slice(11, 19)} ${e.slug.padEnd(22)} ${e.mode} G=${e.gen} I=${e.index} devuelve=${e.returned} cobertura=${cov} ` +
      `vueltas=${e.laps} ${(e.bytes / 1024).toFixed(0)} KB ${e.latencyMs} ms`
    : `${e.at.slice(11, 19)} ${e.slug.padEnd(22)} ERROR (${e.step}): ${e.error}`);
}

// ── Informe ─────────────────────────────────────────────────────────────────
function report(file) {
  const ev = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  const bySlug = {};
  for (const e of ev) (bySlug[e.slug] ??= []).push(e);
  const out = [`\nInforme live_ajax.php — ${path.basename(file)}`];
  for (const [slug, es] of Object.entries(bySlug)) {
    const ok = es.filter(e => e.ok && e.mode !== 'n' && e.mode !== '∅' && !e.resent);
    out.push(`\n${slug}: ${es.length} consultas, ${es.length - es.filter(e => e.ok).length} errores`);
    const byGen = {};
    for (const e of ok) (byGen[e.gen] ??= []).push(e);
    for (const [gen, gs] of Object.entries(byGen)) {
      const last  = gs[gs.length - 1];
      const full  = gs.filter(e => e.coverage === 1);
      const cut   = gs.find(e => e.coverage !== null && e.coverage < 1);
      const firsts = new Set(gs.map(e => e.firstLine));
      out.push(`  G=${gen} (${gs[0].mode}) ${gs[0].at.slice(11, 16)}–${last.at.slice(11, 16)}: ` +
               `índice hasta ${last.index}, máx ${(Math.max(...gs.map(e => e.bytes)) / 1048576).toFixed(2)} MB, ` +
               `latencia máx ${Math.max(...gs.map(e => e.latencyMs))} ms`);
      if (!cut) out.push(`    ✅ guarda TODA la sesión (cobertura 100 % en ${full.length}/${gs.length} consultas, primera línea ${firsts.size === 1 ? 'estable' : 'CAMBIA'})`);
      else out.push(`    ✂️  recorta desde índice ${cut.index} (devolvía ${cut.returned} de ${cut.expected}); ` +
                    `última con todo: ${full.length ? full[full.length - 1].index : '—'}; ventana final ≈ ${last.returned} líneas`);
    }
  }
  console.log(out.join('\n'));
}

// ── Main ────────────────────────────────────────────────────────────────────
async function main() {
  if (argv[0] === '--report') return report(argv[1]);
  const targets = argv.filter(a => /^[\w-]+:\d+$/.test(a)).map(a => {
    const [slug, ws] = a.split(':');
    return { slug, port: Number(ws) + WS_TO_AJAX_PORT };
  });
  if (!targets.length) { console.error('Uso: node tools/live-ajax-spike.js slug:puertoWS [...]  (ver cabecera)'); process.exit(1); }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const out = path.join(OUT_DIR, `live-ajax_${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.ndjson`);
  console.log(`Midiendo ${targets.map(t => t.slug).join(', ')} cada ${INTERVAL_S} s durante ${HOURS} h → ${out}`);

  const tick = () => Promise.all(targets.map(t => poll(t.slug, t.port, out).catch(e => console.error(t.slug, e.message))));
  await tick();
  const iv = setInterval(tick, INTERVAL_S * 1000);
  const stop = () => { clearInterval(iv); report(out); process.exit(0); };
  setTimeout(stop, HOURS * 3600e3);
  process.on('SIGINT', stop);
}

main();
