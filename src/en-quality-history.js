// ── Normas de calidad de kart reconstruidas desde el historial del logger ──
//
// La calidad de kart (_enQualityCalc, en-state.js) compara el stint actual con
// los stints anteriores del mismo piloto (o del equipo). Esas normas solo se
// apuntaban al VER en directo un pit in, y vivían en memoria: con el panel
// abierto (o recargado) a mitad de carrera no había normas y todo caía en la
// regla de pista (±1,0 s, solo malo) → casi todos neutros. Caso real: 25H Gran
// Canaria (#4549), panel abierto en la hora 20 → 18 neutros, 2 malos, 0 buenos;
// la misma regla con normas da ~6 buenos (63 % de acierto, Δ real −0,27 s).
//
// rebuild() recalcula, con las vueltas (con nombre de piloto) y las paradas que
// grabó el logger, lo mismo que la app habría apuntado en cada pit in:
//   Δ del stint = mediana(vueltas limpias − calentamiento, sin las 2 primeras)
//                 − media de pista de ese momento
// y solo si el stint tuvo ≥ minLaps vueltas limpias. Función pura: las
// dependencias (limpieza, nombre canónico) llegan por parámetro.
(function(root){
  'use strict';

  const WARMUP=[0.36,0.19,0.13,0.08,0.06];

  function median(a){
    if(!a.length)return NaN;
    const b=[...a].sort((x,y)=>x-y), m=b.length>>1;
    return b.length%2?b[m]:(b[m-1]+b[m])/2;
  }

  // Primer índice con ts >= t (array ordenado de timestamps)
  function lowerBound(ts, t){
    let lo=0, hi=ts.length;
    while(lo<hi){ const m=(lo+hi)>>1; if(ts[m]<t)lo=m+1; else hi=m; }
    return lo;
  }

  // opts: {cleanLaps(hist)→hist, canon(name)→clave, minLaps=8, warmup}
  // laps: [{dorsal,name,lap_time_ms,timestamp}] · pits: [{dorsal,event_type:'in'|'out',timestamp}]
  // Devuelve {dorsal:{stintNorms:[Δ…], drvNorms:{piloto:[Δ…]}, drvSeen:{piloto:1}, stints:n}}
  // con los stints cerrados por un pit in ANTERIOR a opts.before (si se da).
  function rebuild(laps, pits, opts){
    const o=opts||{};
    const clean=o.cleanLaps||(h=>h.filter(t=>t<180));
    const canon=o.canon||(n=>String(n||'').trim().toUpperCase());
    const minLaps=o.minLaps||8, warm=o.warmup||WARMUP;
    const before=Number.isFinite(o.before)?o.before:Infinity;

    // Vueltas por dorsal, en orden
    const byD={};
    (laps||[]).forEach(l=>{
      if(!l||l.dorsal==null||!Number.isFinite(l.lap_time_ms)||!Number.isFinite(l.timestamp))return;
      const d=String(l.dorsal).trim();
      (byD[d]||(byD[d]={t:[],s:[],n:[]}));
      byD[d]._raw=(byD[d]._raw||[]); byD[d]._raw.push(l);
    });
    for(const d in byD){
      const r=byD[d]._raw.sort((a,b)=>a.timestamp-b.timestamp); delete byD[d]._raw;
      r.forEach(l=>{ byD[d].t.push(l.timestamp); byD[d].s.push(l.lap_time_ms/1000); byD[d].n.push(l.name); });
    }
    const pitsByD={};
    (pits||[]).forEach(p=>{
      if(!p||p.dorsal==null||!Number.isFinite(p.timestamp))return;
      const d=String(p.dorsal).trim();
      (pitsByD[d]||(pitsByD[d]=[])).push(p);
    });
    for(const d in pitsByD)pitsByD[d].sort((a,b)=>a.timestamp-b.timestamp);

    // ¿Está el dorsal en boxes en t? (último evento antes de t es un 'in')
    const inPitAt=(d,t)=>{
      const ev=pitsByD[d]; if(!ev)return false;
      let last=null; for(const p of ev){ if(p.timestamp>t)break; last=p; }
      return !!last&&last.event_type==='in';
    };
    // Media de pista en t, como _enTrackAvgLive: M5v limpia de cada kart que no
    // está en boxes, media recortada al 10 %.
    const avgCache=new Map();
    const trackAvgAt=t=>{
      const key=Math.round(t/30000);
      if(avgCache.has(key))return avgCache.get(key);
      const vals=[];
      for(const d in byD){
        const i=lowerBound(byD[d].t, t+1);
        if(i<2||inPitAt(d,t))continue;
        const c=clean(byD[d].s.slice(Math.max(0,i-15), i)).slice(-5);
        if(c.length<2)continue;
        const m5=c.reduce((a,b)=>a+b,0)/c.length;
        if(m5<180)vals.push(m5);
      }
      let r=null;
      if(vals.length>=2){
        vals.sort((a,b)=>a-b);
        const cut=Math.max(1,Math.round(vals.length*0.1));
        const tr=vals.length>=3?vals.slice(cut,vals.length-cut):vals;
        r=tr.reduce((a,b)=>a+b,0)/tr.length;
      }
      avgCache.set(key,r); return r;
    };

    const out={};
    for(const d in byD){
      const L=byD[d], ev=pitsByD[d]||[];
      const res={stintNorms:[], drvNorms:{}, drvSeen:{}, stints:0};
      L.n.forEach(n=>{ const k=canon(n); if(k)res.drvSeen[k]=1; });
      let start=-Infinity;          // inicio del stint en curso (último pit out / in)
      for(const p of ev){
        if(p.event_type==='out'){ start=p.timestamp; continue; }
        if(p.event_type!=='in')continue;
        const tin=p.timestamp;
        if(tin>=before)break;
        const a=lowerBound(L.t, start===-Infinity?-Infinity:start+1), b=lowerBound(L.t, tin);
        start=tin;                  // un 'in' sin 'out' grabado: lo siguiente es otro stint
        if(b-a<minLaps)continue;
        const c=clean(L.s.slice(a,b));
        if(c.length<minLaps)continue;
        const ta=trackAvgAt(tin);
        if(!Number.isFinite(ta))continue;
        const corr=c.map((x,i)=>x-(warm[i]||0));
        const dN=median(corr.length>4?corr.slice(2):corr)-ta;
        if(!Number.isFinite(dN))continue;
        res.stintNorms.push(dN);
        const drv=canon(L.n[b-1]);
        if(drv)(res.drvNorms[drv]||(res.drvNorms[drv]=[])).push(dN);
        res.stints++;
      }
      out[d]=res;
    }
    return out;
  }

  // Mezcla las normas reconstruidas con las que el estado vivo ya apuntó (las
  // de pit ins vistos después de conectar): historial primero, vivo después,
  // con los mismos topes que _enTrackKartStint (30 por equipo, 15 por piloto).
  function mergeInto(state, seed){
    if(!state||!seed)return state;
    state.stintNorms=[...seed.stintNorms, ...(state.stintNorms||[])].slice(-30);
    const dn=state.drvNorms||{};
    const merged={};
    new Set([...Object.keys(seed.drvNorms), ...Object.keys(dn)]).forEach(k=>{
      merged[k]=[...(seed.drvNorms[k]||[]), ...(dn[k]||[])].slice(-15);
    });
    state.drvNorms=merged;
    state.drvSeen=Object.assign({}, seed.drvSeen, state.drvSeen||{});
    state.lastEvalKey=null;          // reevaluar ya con las normas nuevas
    return state;
  }

  const api={rebuild, mergeInto, WARMUP};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  if(root)root.EnQualityHistory=api;
})(typeof window!=='undefined'?window:null);
