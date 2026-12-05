// Reconstruye la clasificación final de cada FP desde los raw logs de Apex
const fs = require('fs'), path = require('path');
const dir = process.argv[2];
const toS = v => { if (!v) return null; v = String(v).trim(); const m = v.match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/); if (!m) return null; return (m[1] ? +m[1] * 60 : 0) + +m[2]; };
const strip = s => s.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').trim();

const sessions = {}; // title -> {rows}
function seg(title) { return sessions[title] ||= { title, rows: {}, files: new Set(), t0: null, t1: null }; }

for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.ndjson')).sort()) {
  let title = null, cols = {}, cur = null;
  for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    for (const msg of o.raw.split('\n')) {
      const i1 = msg.indexOf('|'); if (i1 < 0) continue;
      const i2 = msg.indexOf('|', i1 + 1);
      const key = msg.slice(0, i1), cls = i2 < 0 ? '' : msg.slice(i1 + 1, i2), val = i2 < 0 ? '' : msg.slice(i2 + 1);
      if (key === "title2") { title = val.trim(); cur = seg(f); cur.title = title; cur.files.add(f); continue; }
      if (key === 'grid') {
        if (!cur) cur = seg(title || f);
        cols = {};
        for (const m of val.matchAll(/data-id="(c\d+)" data-type="(\w+)"/g)) cols[m[1]] = m[2];
        for (const tr of val.matchAll(/<tr data-id="(r\d+)"[^>]*data-pos="(\d+)"[^>]*>([\s\S]*?)<\/tr>/g)) {
          const rid = tr[1]; if (rid === 'r0') continue;
          const r = cur.rows[rid] ||= { rid, best: null, laps: 0, list: [] };
          for (const td of tr[3].matchAll(/data-id="(r\d+)(c\d+)"[^>]*>([\s\S]*?)<\/(?:td|div|p)>/g)) apply(r, cols[td[2]], strip(td[3]));
        }
        continue;
      }
      const m = key.match(/^(r\d+)(c\d+)$/);
      if (m && cur) { const r = cur.rows[m[1]] ||= { rid: m[1], best: null, laps: 0, list: [] }; apply(r, cols[m[2]], val, o.t, cur); }
    }
  }
}
function apply(r, type, val, t, cur) {
  if (!type) return;
  if (type === 'no') { if (val.trim()) r.kart = val.trim(); }
  else if (type === 'dr') { if (val.trim()) r.name = strip(val); }
  else if (type === 'llp' || type === 'blp') {
    const s = toS(val); if (s && s > 60 && s < 200) { if (r.best == null || s < r.best) r.best = s; }
    if (type === 'llp' && s && cur) { r.laps++; r.list.push(s); if (!cur.t0 || t < cur.t0) cur.t0 = t; if (!cur.t1 || t > cur.t1) cur.t1 = t; }
  }
}
const out = Object.values(sessions).filter(s => /^FP\d+$/.test(s.title)).map(s => {
  let rows = Object.values(s.rows).filter(r => r.name && r.best && !/^#/.test(r.name) && !/TEST DRIVER/i.test(r.name));
  const bests = rows.map(r => r.best).sort((a, b) => a - b);
  const ref = bests[Math.min(4, bests.length - 1)]; // 5º mejor
  const floor = ref < 90 ? ref * 0.98 : 0; // solo en seco: >2 % más rápido que el 5º = vuelta imposible
  for (const r of rows) { if (r.best < floor) { const ok = r.list.filter(x => x >= floor); r.flag = r.best; r.best = ok.length ? Math.min(...ok) : null; } }
  rows = rows.filter(r => r.best);
  rows.sort((a, b) => a.best - b.best);
  return { fp: s.title, t0: s.t0, n: rows.length, files: [...s.files], res: rows.map((r, i) => ({ pos: i + 1, name: r.name, kart: r.kart, best: r.best, laps: r.laps, flag: r.flag })) };
}).sort((a, b) => +a.fp.slice(2) - +b.fp.slice(2));
fs.writeFileSync(process.argv[3], JSON.stringify(out, null, 1));
for (const s of out) console.log(s.fp, new Date(s.t0 || 0).toISOString().slice(5, 16), 'n=' + s.n, 'P1', s.res[0] && s.res[0].name, s.res[0] && s.res[0].best, s.files.join(','));
