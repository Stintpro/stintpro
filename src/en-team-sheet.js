// ── Ficha de un equipo cualquiera (stints, paradas, pilotos y vueltas) ─────
//
// Pedido 2026-12-06: poder ver de cualquier equipo lo mismo que de «Mi equipo»,
// en solo lectura, pulsando su nombre en la Clasificación. Se arma con lo que
// grabó el logger (vueltas con su piloto + eventos de pit), así sirve aunque el
// panel se abra a mitad de carrera. Función pura: el render vive en en-team.js.
(function(root){
  'use strict';

  function median(a){
    if(!a.length)return null;
    const b=[...a].sort((x,y)=>x-y), m=b.length>>1;
    return b.length%2?b[m]:(b[m-1]+b[m])/2;
  }

  // laps: [{dorsal,name,lap_time_ms,timestamp}] · pits: [{dorsal,event_type,timestamp,duration_ms}]
  // opts: {dorsal, now, raceStart, cleanLaps(hist)→hist}
  // Devuelve {stints, pilots, laps, totals, inPit}
  function build(laps, pits, opts){
    const o=opts||{};
    const D=String(o.dorsal).trim();
    const clean=o.cleanLaps||(h=>h.filter(t=>t<180));
    const now=Number.isFinite(o.now)?o.now:Date.now();
    const L=(laps||[]).filter(l=>l&&String(l.dorsal).trim()===D&&Number.isFinite(l.timestamp)&&Number.isFinite(l.lap_time_ms))
      .sort((a,b)=>a.timestamp-b.timestamp);
    const P=(pits||[]).filter(p=>p&&String(p.dorsal).trim()===D&&Number.isFinite(p.timestamp))
      .sort((a,b)=>a.timestamp-b.timestamp);
    const t0=Number.isFinite(o.raceStart)?o.raceStart:(L.length?L[0].timestamp-L[0].lap_time_ms:null);

    // Tramos de pista: [inicio, fin) con su parada al final (si la hubo)
    const segs=[];
    let start=t0, waitOut=null;          // waitOut = tramo cerrado esperando su pit out
    for(const p of P){
      if(p.event_type==='in'){
        if(waitOut){                     // 'in' sin 'out' grabado: lo de en medio es otro tramo
          start=waitOut.end; waitOut=null;
        }
        if(start==null)start=p.timestamp;
        const seg={start, end:p.timestamp, pitStopMs:null, closed:true};
        segs.push(seg); waitOut=seg;
      } else if(p.event_type==='out'){
        if(waitOut){ waitOut.pitStopMs=Number.isFinite(p.duration_ms)?p.duration_ms:p.timestamp-waitOut.end; waitOut=null; }
        start=p.timestamp;
      }
    }
    // Último 'in' sin 'out' pero con vueltas detrás: el 'out' no se grabó y el
    // kart ya está en pista (en boxes no se completan 2 vueltas).
    if(waitOut&&L.filter(l=>l.timestamp>waitOut.end).length>=2){ start=waitOut.end; waitOut=null; }
    const inPit=!!waitOut;
    if(!inPit&&start!=null&&(L.some(l=>l.timestamp>start)||!segs.length))
      segs.push({start, end:now, pitStopMs:null, closed:false});

    const lapsOut=[];
    const stints=segs.map((s,i)=>{
      const mine=L.filter(l=>l.timestamp>s.start&&l.timestamp<=s.end);
      const times=mine.map(l=>l.lap_time_ms/1000);
      const votes={};
      mine.forEach(l=>{ if(l.name)votes[l.name]=(votes[l.name]||0)+1; });
      const pilot=Object.keys(votes).sort((a,b)=>votes[b]-votes[a])[0]||null;
      const c=clean(times);
      mine.forEach((l,k)=>lapsOut.push({n:lapsOut.length+1, ts:l.timestamp, sec:l.lap_time_ms/1000,
        pilot:l.name||null, stint:i+1, inStint:k+1, clean:c.includes(l.lap_time_ms/1000)}));
      return {n:i+1, pilot, startOffsetMs:t0!=null?s.start-t0:null, startTs:s.start, endTs:s.end,
        durationMs:s.end-s.start, laps:mine.length, best:c.length?Math.min(...c):null,
        pace:median(c), pitStopMs:s.pitStopMs, current:!s.closed, lapTimes:times};
    });

    // Pilotos: tiempo al volante, stints, vueltas, mejor y ritmo (mediana de sus vueltas limpias)
    const byP={};
    stints.forEach(s=>{
      const k=s.pilot||'—';
      const p=byP[k]||(byP[k]={name:k, stints:0, driveMs:0, laps:0, cleanTimes:[]});
      p.stints++; p.driveMs+=s.durationMs; p.laps+=s.laps;
      p.cleanTimes.push(...clean(s.lapTimes));
    });
    const pilots=Object.values(byP).map(p=>({name:p.name, stints:p.stints, driveMs:p.driveMs, laps:p.laps,
      best:p.cleanTimes.length?Math.min(...p.cleanTimes):null, pace:median(p.cleanTimes)}))
      .sort((a,b)=>b.driveMs-a.driveMs);

    const stops=stints.filter(s=>s.pitStopMs!=null).map(s=>s.pitStopMs);
    const allClean=lapsOut.filter(l=>l.clean).map(l=>l.sec);
    return {
      stints, pilots, laps:lapsOut, inPit,
      totals:{laps:lapsOut.length, stints:stints.length, stops:stints.filter(s=>!s.current).length,
        avgStopMs:stops.length?stops.reduce((a,b)=>a+b,0)/stops.length:null,
        best:allClean.length?Math.min(...allClean):null, pace:median(allClean)},
    };
  }

  const api={build};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  if(root)root.EnTeamSheet=api;
})(typeof window!=='undefined'?window:null);
