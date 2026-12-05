// Genera el HTML del ranking en 3 variantes: A (vertical, tarjetas), B (horizontal, tarjetas), C (vertical, tabla)
const fs = require('fs');
const data = require('./ranking.json');
const variant = process.argv[2];
const out = process.argv[3];
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const landscape = variant === 'B' || variant === 'D' || variant === 'K';

const css = `
@page { size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: 17mm 13mm 14mm 13mm; }
:root { --ink:#141821; --sub:#5d6470; --mute:#a3a8b0; --rule:#e3e5e9; --blue:#2a78d6; --tint:#eaf2fc; --org:#eb6834; }
* { box-sizing:border-box; margin:0; padding:0; }
html { -webkit-print-color-adjust:exact; print-color-adjust:exact; }
body { font-family:"Avenir Next", Avenir, sans-serif; color:var(--ink); font-size:8.6pt; background:#fff; }
.din { font-family:"DIN Condensed", sans-serif; font-weight:700; }
.num { font-family:"DIN Alternate", sans-serif; font-weight:700; font-variant-numeric:tabular-nums; }

/* portada */
.mast { display:flex; justify-content:space-between; align-items:flex-start; padding-bottom:5mm; border-bottom:2.2pt solid var(--ink); }
.mark .w { font-family:"DIN Condensed"; font-weight:700; font-size:21pt; letter-spacing:.5pt; line-height:1; }
.mark .w b { color:var(--blue); font-weight:700; }
.mark .w i { display:inline-block; width:4.5pt; height:4.5pt; background:var(--org); margin-left:2pt; }
.mark .t { font-size:6.4pt; letter-spacing:2.6pt; color:var(--sub); margin-top:2pt; font-weight:500; }
.ev { text-align:right; font-size:8pt; color:var(--sub); line-height:1.5; }
.ev strong { color:var(--ink); font-weight:600; }
h1 { font-family:"DIN Condensed"; font-weight:700; font-size:${landscape ? 46 : 50}pt; line-height:.9; letter-spacing:-.3pt; margin:7mm 0 2mm; text-transform:uppercase; }
.lede { font-size:9.6pt; color:var(--sub); max-width:150mm; line-height:1.45; }
.key { display:flex; gap:7mm; align-items:center; margin:6mm 0 5mm; padding:4mm 5mm; background:#f5f6f8; border-radius:2.5mm; }
.key .notes { font-size:7.6pt; color:var(--sub); line-height:1.55; }
.key .notes b { color:var(--ink); font-weight:600; }
.sw { display:inline-block; width:7pt; height:7pt; border-radius:1.5pt; vertical-align:-.5pt; margin-right:2pt; }
.anno { display:grid; grid-template-columns:auto auto; gap:1.2mm 3mm; font-size:7pt; color:var(--sub); align-items:center; }

/* fichas */
.pilot { display:grid; grid-template-columns:${landscape ? '60mm 1fr' : '12mm 1fr'}; gap:0 3mm; padding:2.3mm 0 2.6mm; border-bottom:.6pt solid var(--rule); break-inside:avoid; }
.rk { font-family:"DIN Condensed"; font-weight:700; font-size:19pt; line-height:.95; color:var(--ink); white-space:nowrap; }
.rk sup { font-size:.5em; vertical-align:.55em; margin-left:.5pt; color:var(--sub); }
.top3 .rk { color:var(--blue); }
.who { display:flex; justify-content:space-between; align-items:baseline; margin-bottom:1.5mm; }
.nm { font-weight:600; font-size:9.6pt; letter-spacing:.2pt; text-transform:uppercase; }
.meta { font-size:7.4pt; color:var(--sub); white-space:nowrap; }
.meta .num { color:var(--ink); font-size:8.6pt; margin-left:1pt; }
.chips { display:grid; grid-template-columns:repeat(${landscape ? 12 : 9}, 1fr); gap:1.2mm; }
.chip { border:.6pt solid var(--rule); border-radius:1.5mm; padding:1.1mm 1.3mm 1.2mm; }
.chip .fp span + span { font-size:4.6pt; font-weight:500; letter-spacing:.3pt; }
.chip .fp { gap:2pt; font-size:5.6pt; font-weight:600; letter-spacing:.6pt; color:var(--sub); display:flex; justify-content:space-between; }
.chip .p { font-family:"DIN Condensed"; font-weight:700; font-size:12.5pt; line-height:1; margin-top:.6mm; }
.chip .p small { font-size:7.5pt; color:var(--mute); margin-left:.6pt; }
.bar { position:relative; height:1.6pt; background:var(--rule); border-radius:1pt; margin:.8mm 0 1mm; }
.bar span { position:absolute; top:-1.5pt; width:4.6pt; height:4.6pt; margin-left:-2.3pt; border-radius:50%; background:var(--ink); }
.chip .ft { display:flex; justify-content:space-between; align-items:center; }
.plate { font-family:"DIN Condensed"; font-weight:700; font-size:7.2pt; line-height:1; padding:.7pt 2.6pt .1pt; border:.7pt solid var(--ink); border-radius:1.2pt; }
.chip .tm { font-size:6.6pt; }
.chip .tm em { color:var(--org); font-style:normal; }
.chip.pod { background:var(--tint); border-color:#c7dcf4; }
.chip.pod .p { color:var(--blue); }
.chip.pod .bar span { background:var(--blue); }
.chip.win { background:var(--blue); border-color:var(--blue); color:#fff; }
.chip.win .p, .chip.win .fp { color:#fff; } .chip.win .p small { color:#bcd6f5; }
.chip.win .bar { background:#6ea3e4; } .chip.win .bar span { background:#fff; }
.chip.win .plate { border-color:#fff; }
.chip.wet { border-style:dashed; color:var(--mute); }
.chip.wet .p, .chip.wet .fp { color:var(--mute); } .chip.wet .plate { border-color:var(--mute); }
.chip.wet .bar span { background:var(--mute); }

/* tabla (C) */
.cols { column-count:2; column-gap:8mm; column-rule:.6pt solid var(--rule); }
.lp { break-inside:avoid; padding:1.8mm 0 2mm; border-bottom:.6pt solid var(--rule); }
.lp .h { display:grid; grid-template-columns:10mm 1fr; align-items:baseline; margin-bottom:.8mm; } .lp .h .meta { grid-column:2; font-size:6.8pt; }
.lp .h .rk { font-size:15pt; grid-row:span 2; }
.lp .h .nm { font-size:8.6pt; }
.lp table { width:100%; border-collapse:collapse; margin-left:10mm; width:calc(100% - 10mm); }
.lp td { padding:.2mm 0; font-size:7.4pt; white-space:nowrap; border-top:.4pt solid #f0f1f3; }
.lp td.fp { color:var(--sub); font-weight:600; font-size:6.6pt; letter-spacing:.4pt; width:26%; } .lp td.fp i { font-style:normal; font-weight:500; font-size:5.8pt; letter-spacing:.3pt; margin-left:1.5pt; }
.lp td.pos { width:20%; } .lp td.pos .din { font-size:9.6pt; } .lp td.pos small { color:var(--mute); font-size:7pt; }
.lp td.k { width:22%; } .lp td.t { text-align:right; }
.lp tr.pod td.pos .din { color:var(--blue); }
.lp tr.wet td { color:var(--mute); } .lp tr.wet td.pos .din { color:var(--mute); }
.lp td.t em { color:var(--org); font-style:normal; }
`;

const mast = `
<header class="mast">
  <div class="mark"><div class="w">STINT<b>PRO</b><i></i></div><div class="t">INTELIGENCIA DE CARRERA</div></div>
  <div class="ev"><strong>SWC · Karting Campillos</strong><br>Entrenamientos libres FP1–FP38<br>12 y 13 de noviembre de 2026</div>
</header>
<h1>Ranking de pilotos</h1>
<p class="lede">${data.length} pilotos ordenados de mejor a peor según su rendimiento en las sesiones en seco. Cada piloto muestra las sesiones que rodó, su posición, el kart que llevaba y su vuelta rápida.</p>`;

const sample = { fp: 'FP35', pos: 3, of: 39, kart: 15, t: '1:24.072', dry: true };
const chip = s => {
  const cls = !s.dry ? 'wet' : s.pos === 1 ? 'win' : s.pos <= 3 ? 'pod' : '';
  const x = s.of > 1 ? (s.pos - 1) / (s.of - 1) * 100 : 0;
  return `<div class="chip ${cls}"><div class="fp"><span>${s.fp}</span><span>${s.dry ? '' : 'MOJADO'}</span></div>
<div class="p">P${s.pos}<small>/${s.of}</small></div><div class="bar"><span style="left:${x.toFixed(1)}%"></span></div>
<div class="ft"><span class="plate">${esc(s.kart)}</span><span class="tm num">${s.t}${s.flag ? '<em>*</em>' : ''}</span></div></div>`;
};

const key = `
<section class="key">
  <div style="width:${landscape ? 30 : 27}mm;flex:none">${chip(sample)}</div>
  <div class="anno">
    <span>FP35</span><span>sesión</span>
    <span class="din" style="font-size:10pt;color:var(--ink)">P3/39</span><span>posición / pilotos clasificados</span>
    <span>—●—</span><span>dónde quedó dentro de la parrilla</span>
    <span class="plate" style="justify-self:start">15</span><span>kart que llevaba</span>
    <span class="num" style="color:var(--ink)">1:24.072</span><span>vuelta rápida</span>
  </div>
  <div class="notes">
    <span class="sw" style="background:var(--blue)"></span><b>P1</b> &nbsp;<span class="sw" style="background:var(--tint);border:.6pt solid #c7dcf4"></span><b>P2–P3</b><br>
    <b>Mojado</b> (FP1–FP10, jueves): se muestran pero no cuentan para el orden.<br>
    <b>FP15</b> no aparece: el cronometraje la emitió sin nombres de piloto.<br>
    <b style="color:var(--org)">*</b> Apex dio una vuelta imposible (1:17–1:21); se toma la mejor vuelta válida.
  </div>
</section>`;

const keyC = `<section class="key"><div class="notes">
<b>Cómo leerlo.</b> Cada piloto con las sesiones que rodó: posición / pilotos clasificados, kart y vuelta rápida. Posiciones de podio en <b style="color:var(--blue)">azul</b>.<br>
<b>Mojado</b> (FP1–FP10, jueves), en gris: se muestran pero no cuentan para el orden. <b>FP15</b> no aparece: el cronometraje la emitió sin nombres de piloto.<br>
<b style="color:var(--org)">*</b> Apex dio una vuelta imposible (1:17–1:21); se toma la mejor vuelta válida.</div></section>`;

const meta = p => `<span class="meta">${p.nSes} ${p.nSes === 1 ? 'sesión' : 'sesiones'} · mejor en seco <span class="num">${p.best}</span></span>`;


const MONO = 'Menlo, Consolas, "Lucida Console", monospace';
const cssD = `
body.d, body.d * { font-family:${MONO} !important; }
body.d h1 { font-size:26pt; letter-spacing:-.5pt; text-transform:none; margin:6mm 0 1.5mm; }
body.d .mark .w, body.d .mark .w * { font-family:"DIN Condensed" !important; }
body.d .lede { font-size:8.4pt; max-width:none; }
body.d .key { margin:4mm 0 3mm; padding:2.6mm 4mm; } body.d .key .notes { font-size:7.2pt; }
.row { display:grid; grid-template-columns:62mm 1fr; gap:0 6mm; padding:2.2mm 0 2.4mm; border-bottom:.6pt solid var(--rule); break-inside:avoid; font-size:8.2pt; line-height:1.42; }
.row .l b { font-weight:700; }
.row .l .pos { font-weight:700; color:var(--blue); }
.row .l .nm2 { font-weight:700; }
.row .l .s { color:var(--sub); }
.ses { display:grid; grid-auto-flow:column; grid-template-columns:repeat(4, max-content); column-gap:9mm; white-space:pre; align-content:start; }
.ses .pod { color:var(--blue); font-weight:700; }
.ses .wet { color:var(--mute); }
.ses em { color:var(--org); font-style:normal; }
.drop, .emo { font-style:normal; font-family:"Apple Color Emoji" !important; font-size:.85em; line-height:0; display:inline-block; vertical-align:baseline; }
.row .l .w { color:var(--sub); }
`;
const pad = (x, n) => String(x).padEnd(n);
const secs = t => { const [m, r] = t.split(':'); return +m * 60 + +r; };
const wetBest = p => { const w = p.ses.filter(s => !s.dry); if (!w.length) return ''; const b = w.reduce((a, s) => secs(s.t) < secs(a.t) ? s : a); return `<br><span class="w"><i class="drop">💧</i> ${w.length} en mojado · mejor</span> <b>${b.t}</b>`; };

if (variant === 'K') {
  const karts = require('./karts.json');
  const mastK = `
<header class="mast">
  <div class="mark"><div class="w">STINT<b>PRO</b><i></i></div><div class="t">INTELIGENCIA DE CARRERA</div></div>
  <div class="ev"><strong>SWC · Karting Campillos</strong><br>Entrenamientos libres FP16–FP38<br>13 de noviembre de 2026</div>
</header>
<h1>Ranking de karts</h1>
<p class="lede">${karts.length} karts ordenados de más rápido a más lento según su mejor vuelta de hoy. Cada kart muestra las sesiones que rodó, la posición en que quedó y su vuelta rápida.</p>`;
  const keyK = `<section class="key"><div class="notes">FP17 P2/35 1:23.345 = sesión, posición / karts clasificados y vuelta rápida.<br>
<b>Negrita</b>: podio (P1–P3). Ordenados por su vuelta más rápida de hoy (si empatan, decide la segunda mejor). FP15 no aparece: se emitió sin datos de kart. <b style="color:var(--org)">*</b> vuelta imposible de Apex anulada.</div></section>`;
  const body = mastK + keyK + karts.map(k => {
    const rows = Math.max(3, Math.ceil(k.ses.length / 5));
    const lines = k.ses.map(s => `<span class="${s.pos <= 3 ? 'pod' : ''}">${esc(pad(s.fp, 5) + ' ' + pad('P' + s.pos + '/' + s.of, 6) + ' ' + s.t)}${s.flag ? '<em>*</em>' : ' '}</span>`).join('');
    return `<div class="row k"><div class="l"><span class="pos">${k.rank}º</span> <span class="nm2">Kart ${esc(k.kart)}</span><br><span class="s">${k.nSes} ${k.nSes === 1 ? 'sesión' : 'sesiones'}</span><br><span class="s">mejor</span> <b>${k.best}</b></div>
<div class="ses" style="grid-template-rows:repeat(${rows}, auto)">${lines}</div></div>`;
  }).join('');
  const cssK = `body.d.mono { --blue:#000; --org:#000; --sub:#000; --mute:#000; --ink:#000; --rule:#000; } body.d.mono .row { border-bottom-width:.4pt; } body.d.mono .key { background:none; border:.6pt solid #000; } body.d.mono .mast { border-color:#000; } body.d.mono .mark .w i { background:#000; } .row.k { grid-template-columns:44mm 1fr; } .row.k .ses { grid-template-columns:repeat(5, max-content); column-gap:10mm; } .row.k .nm2 { font-size:9.6pt; }`;
  fs.writeFileSync(out, `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Ranking de karts · Libres SWC · Karting Campillos</title><style>${css}${cssD}${cssK}</style></head><body class="d mono">${body}</body></html>`);
  process.exit(0);
}
if (variant === 'D') {
  const keyD = `<section class="key"><div class="notes">FP17 P2/35 kart 32 1:23.345 = sesión, posición / pilotos clasificados, kart y vuelta rápida.<br>
<b style="color:var(--blue)">Azul</b>: podio (P1–P3). <span class="emo">💧</span> <span style="color:var(--mute)">en gris</span>: sesión en mojado (FP1–FP10, jueves), no cuenta para el orden. FP15 no aparece: se emitió sin nombres. <b style="color:var(--org)">*</b> vuelta imposible de Apex anulada.</div></section>`;
  const body = mast + keyD + data.map(p => {
    const rows = Math.max(4, Math.ceil(p.ses.length / 4));
    const lines = p.ses.map(s => {
      const t = `${pad(s.fp, 5)} ${pad('P' + s.pos + '/' + s.of, 6)} kart ${pad(s.kart, 2)} ${s.t}`;
      return `<span class="${!s.dry ? 'wet' : s.pos <= 3 ? 'pod' : ''}">${esc(t)}${s.flag ? '<em>*</em>' : ' '}${s.dry ? '' : '<i class="drop">💧</i>'}</span>`;
    }).join('');
    return `<div class="row"><div class="l"><span class="pos">${p.rank}º</span><br><span class="nm2">${esc(p.name)}</span><br><span class="s">${p.nSes} ${p.nSes === 1 ? 'sesión' : 'sesiones'}</span><br><span class="s">mejor en seco</span> <b>${p.best}</b>${wetBest(p)}</div>
<div class="ses" style="grid-template-rows:repeat(${rows}, auto)">${lines}</div></div>`;
  }).join('');
  fs.writeFileSync(out, `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Ranking de pilotos · Libres SWC · Karting Campillos</title><style>${css}${cssD}</style></head><body class="d">${body}</body></html>`);
  process.exit(0);
}
let body;
if (variant === 'C') {
  body = mast + keyC + '<div class="cols">' + data.map(p => `
<div class="lp ${p.rank <= 3 ? 'top3' : ''}"><div class="h"><span class="rk">${p.rank}<sup>º</sup></span><span class="nm">${esc(p.name)}</span>${meta(p)}</div>
<table>${p.ses.map(s => `<tr class="${!s.dry ? 'wet' : s.pos <= 3 ? 'pod' : ''}"><td class="fp">${s.fp}${s.dry ? '' : '<i>MOJADO</i>'}</td>
<td class="pos"><span class="din">P${s.pos}</span><small>/${s.of}</small></td><td class="k">Kart ${esc(s.kart)}</td><td class="t num">${s.t}${s.flag ? '<em>*</em>' : ''}</td></tr>`).join('')}</table></div>`).join('') + '</div>';
} else {
  body = mast + key + data.map(p => landscape ? `
<article class="pilot ${p.rank <= 3 ? 'top3' : ''}"><div style="display:flex;gap:3mm"><span class="rk" style="width:12mm;flex:none">${p.rank}<sup>º</sup></span>
<div><div class="nm">${esc(p.name)}</div><div style="margin-top:1mm">${meta(p)}</div></div></div>
<div class="chips">${p.ses.map(chip).join('')}</div></article>` : `
<article class="pilot ${p.rank <= 3 ? 'top3' : ''}"><span class="rk">${p.rank}<sup>º</sup></span><div>
<div class="who"><span class="nm">${esc(p.name)}</span>${meta(p)}</div><div class="chips">${p.ses.map(chip).join('')}</div></div></article>`).join('');
}
fs.writeFileSync(out, `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Ranking de pilotos · Libres SWC · Karting Campillos</title><style>${css}</style></head><body>${body}</body></html>`);
