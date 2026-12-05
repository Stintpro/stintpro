// Ranking de karts de un día: efecto del kart = lo que rinde el piloto con ese kart frente a su propia norma
// (media de su % sobre el top-3 en el resto de sesiones en seco, dejando fuera la sesión evaluada).
const fs = require('fs');
const d = require('./res.json');
const DAY = +(process.argv[2] || 13);
const norm = n => n.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const ALIAS = require('./alias.json');
const key = n => ALIAS[norm(n)] || norm(n);
const fmt = s => { const m = Math.floor(s / 60); return m + ':' + (s - m * 60).toFixed(3).padStart(6, '0'); };

const rows = [];
for (const s of d) {
  const dry = s.res[Math.min(4, s.res.length - 1)].best < 90;
  if (!dry) continue;
  const top3 = s.res.slice(0, 3).reduce((a, r) => a + r.best, 0) / 3;
  for (const r of s.res) rows.push({ fp: s.fp, n: +s.fp.slice(2), day: new Date(s.t0).getUTCDate(), pilot: key(r.name), kart: String(r.kart), pos: r.pos, of: s.n, best: r.best, flag: r.flag, gap: (r.best / top3 - 1) * 100 });
}
const byPilot = {};
for (const r of rows) (byPilot[r.pilot] ||= []).push(r);
for (const r of rows) {
  const others = byPilot[r.pilot].filter(x => x !== r);
  r.delta = others.length ? r.gap - others.reduce((a, x) => a + x.gap, 0) / others.length : null;
}
const K = {};
for (const r of rows.filter(r => r.day === DAY)) (K[r.kart] ||= { kart: r.kart, ses: [] }).ses.push(r);
const list = Object.values(K).map(k => {
  const ds = k.ses.filter(x => x.delta != null).map(x => x.delta);
  k.score = ds.length ? ds.reduce((a, b) => a + b, 0) / ds.length : 99;
  k.bestS = Math.min(...k.ses.map(x => x.best));
  k.avgPos = k.ses.reduce((a, x) => a + (x.pos - 1) / (x.of - 1), 0) / k.ses.length;
  k.ses.sort((a, b) => a.n - b.n);
  return k;
}).sort(process.argv[3] === 'efecto' ? (a, b) => a.score - b.score : (a, b) => {
  // por mejores tiempos: mejor vuelta del día; empate → 2ª mejor sesión
  const t = k => k.ses.map(x => x.best).sort((x, y) => x - y);
  const ta = t(a), tb = t(b);
  return ta[0] - tb[0] || (ta[1] || 999) - (tb[1] || 999);
});
fs.writeFileSync('karts.json', JSON.stringify(list.map((k, i) => ({ rank: i + 1, kart: k.kart, nSes: k.ses.length, best: fmt(k.bestS),
  ses: k.ses.map(x => ({ fp: x.fp, pos: x.pos, of: x.of, t: fmt(x.best), flag: !!x.flag })) }))));
list.forEach((k, i) => console.log(String(i + 1).padStart(2), 'kart', k.kart.padStart(2), 'efecto', k.score.toFixed(2) + '%', 'n', k.ses.length, 'posmedia', (k.avgPos * 100).toFixed(0) + '%', 'mejor', fmt(k.bestS)));
