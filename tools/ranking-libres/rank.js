const fs = require('fs');
const d = require('./res.json');
const norm = n => n.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const ALIAS = {
  'TIBOR GABOR SAJGO-SO': 'TIBOR GABOR SAJGO-SOOS', 'ALEJANDRO FLORIDO': 'ALEJANDRO FLORIDO JIMENEZ',
  'ALVARO CARCELES': 'ALVARO CARCELES IGLESIAS', 'ALVARO SEGURA': 'ALVARO SEGURA TOLEDO',
  'FRANCISCO RAMIREZ': 'FRANCISCO RAMIREZ MUNOZ', 'ILAN SZEKELY': 'ILAN STEFAN SZEKELY',
  'JAVIER VELASCO': 'JAVIER VELASCO REDONDO', 'JOSE FCO GONZALEZ': 'JOSE FRANCISCO GONZALEZ JIMENEZ',
  'MANUEL RODRIGO': 'MANUEL RODRIGO VARGAS', 'MIGUEL GORJON': 'MIGUEL GORJON PEDROLA',
  'MIGUEL MONTES': 'MIGUEL ANGEL MONTES ALZA', 'NOE TORRELLO': 'NOE TORELLO',
};
const key = n => { const k = norm(n); return ALIAS[k] || k; };
const fmt = s => { const m = Math.floor(s / 60); return m + ':' + (s - m * 60).toFixed(3).padStart(6, '0'); };
const title = k => k.toLowerCase().replace(/(^|[\s-])(\S)/g, (a, b, c) => b + c.toUpperCase());

const P = {};
for (const s of d) {
  const top3 = s.res.slice(0, 3).reduce((a, r) => a + r.best, 0) / Math.min(3, s.res.length);
  const dry = s.res[Math.min(4, s.res.length - 1)].best < 90;
  const day = s.t0 && new Date(s.t0).getUTCDate() === 12 ? 'jue' : 'vie';
  for (const r of s.res) {
    const p = P[key(r.name)] ||= { name: key(r.name), display: r.name, ses: [] };
    if (r.name.length > p.display.length || (r.name.length === p.display.length && /[^\x00-\x7F]/.test(r.name))) p.display = r.name;
    p.ses.push({ fp: s.fp, n: +s.fp.slice(2), pos: r.pos, of: s.n, kart: r.kart, best: r.best, laps: r.laps, dry, day,
      gap: (r.best / top3 - 1) * 100, pct: s.n > 1 ? (r.pos - 1) / (s.n - 1) : 0, flag: r.flag });
  }
}
const list = Object.values(P).map(p => {
  const dry = p.ses.filter(x => x.dry);
  const gaps = dry.map(x => x.gap).sort((a, b) => a - b);
  p.nDry = dry.length;
  p.score = dry.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null;
  p.pct = p.ses.reduce((a, x) => a + x.pct, 0) / p.ses.length;
  p.bestDry = dry.length ? Math.min(...dry.map(x => x.best)) : null;
  return p;
});
list.sort((a, b) => (a.score == null) - (b.score == null) || (a.score ?? a.pct) - (b.score ?? b.pct) || a.pct - b.pct);

let out = [];
out.push('RANKING DE PILOTOS — SWC Karting Campillos · Entrenamientos libres FP1–FP38 (12 y 13-nov-2026)');
out.push('Fuente: raw logs de Apex grabados por el logger del VPS. Orden: media del % de diferencia de la vuelta rápida');
out.push('del piloto respecto a la media del top-3 de cada sesión, SOLO en sesiones en seco (FP11–FP38).');
out.push('FP1–FP10 (jueves, pista mojada/secándose) se listan pero no puntúan. FP15 no tiene nombres en el feed (sin datos).');
out.push('Marcado "*" = vuelta imposible anulada (atajo/lectura falsa de Apex); se toma su mejor vuelta válida.');
out.push('');
list.forEach((p, i) => {
  const hdr = `${String(i + 1).padStart(3)}º ${title(p.display).padEnd(34)}`;
  const tag = p.score != null ? `media +${p.score.toFixed(2)} % sobre top-3 · ${p.nDry} ses. en seco · mejor ${fmt(p.bestDry)}` : `solo sesiones en mojado · posición media ${(p.pct * 100).toFixed(0)} % de la parrilla`;
  out.push(hdr + tag);
  p.ses.sort((a, b) => a.n - b.n).forEach(x => {
    out.push(`       ${(x.fp + (x.dry ? '' : ' (mojado)')).padEnd(14)} P${x.pos}/${x.of}`.padEnd(30) + `kart ${String(x.kart).padEnd(4)} ${fmt(x.best)}${x.flag ? ' *' : ''}`);
  });
});
fs.writeFileSync(process.argv[2], out.join('\n') + '\n');
console.log(out.slice(0, 6).join('\n'));
list.slice(0, 25).forEach((p, i) => console.log(i + 1, p.name, p.score?.toFixed(2), p.nDry, p.ses.length, p.bestDry && fmt(p.bestDry)));
console.log('total', list.length, 'sin seco', list.filter(p => p.score == null).length);
fs.writeFileSync('ranking.json', JSON.stringify(list.map((p, i) => ({ rank: i + 1, name: title(p.display), nDry: p.nDry, nSes: p.ses.length, best: p.bestDry && fmt(p.bestDry),
  ses: p.ses.map(x => ({ fp: x.fp, pos: x.pos, of: x.of, kart: x.kart, t: fmt(x.best), dry: x.dry, flag: !!x.flag })) }))));
