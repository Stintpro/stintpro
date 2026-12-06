// ── en-strategy.js — fragmento de endurance.js ──
// ── Estrategia ─────────────────────────────────────────────────────────────
// (La configuración de box, stint, parada y dorsal vive en «Configuración de
// carrera»: en-race-config.js.)
function _enRenderStrategy(eq, trackAvg){
  const cfg=window.AppState?.config;
  const stintMaxMs=(cfg?.stintMax||999)*60*1000;
  const stintMinMs=(cfg?.stintMin||0)*60*1000;

  // (El recuento de calidad de los karts en pit y la leyenda buenos/neutros/
  // malos/sin-info se calculan y pintan ahora en el KPI "Estado de Box",
  // en-grid.js, junto al % de acceso.)

  // Probabilidad según configuración del box (misma métrica que la Previsión:
  // EnBoxModel.accessProb). Batería = sorteo entre TODOS; columnas = fila 1;
  // línea = el primero. La cola lleva pesos (ver en-box-model.js).
  const boxPos=EnBox.config.positions||4;
  const boxType=EnBox.config.type||'line';
  const nColsCfg=EnBox.config.columns||2;
  const acc=_enBoxAccess();
  const fmtN=(x)=>Math.abs(x-Math.round(x))<0.05?String(Math.round(x)):x.toFixed(1);
  const qTotalW=EnBox.queue.reduce((a,k)=>a+EnBoxModel.weight(k),0);
  const queueEstimated=EnBox.queue.some(k=>EnBoxModel.weight(k)<0.999);

  // La Fila 1 ("Probabilidad de kart bueno") se movió al KPI de cabecera
  // "Estado de Box" (ver en-grid.js). Aquí solo conservamos probAcceso, que la
  // recomendación táctica sigue usando (poolLabel).
  const probAcceso=acc.prob; // null = sin datos

  // Ventana de parada de cada rival para la "Previsión de box": la calcula el
  // motor compartido en-pit-windows.js (el mismo que la pestaña 🌊 Olas, con el
  // techo por deuda de paradas). La lista de "Karts en pista" por calidad se
  // trasladó a 🌊 Olas; aquí solo queda lo que consume la previsión (_minLeft/_quality).
  const remainMsAll=window.ApexClock&&!window.ApexClock.isCountUp()?window.ApexClock.remainingMs():0;
  const myDorsalCfg=cfg?.myDorsal;
  const _pwCtx={stintMaxMs, stintMinMs, pitDurationMs:(EnBox.pitDuration||120)*1000, totalStops:EnBox.totalStops||0, remainingMs:remainMsAll, nowMs:Date.now()};
  const rivalsOnTrack=eq.filter(e=>!e.pit&&!EnBoxModel.isMine(e, myDorsalCfg)).map(e=>{
    const pitOutTime=_enRivalStintStart(e);
    const elapsedMs=pitOutTime?(Date.now()-pitOutTime):null;
    const quality=_enEffectiveQuality(e.dorsal, e, trackAvg);
    const w=EnPitWindows.computeWindow({dorsal:e.dorsal, name:e.name, quality, standsCount:_enRivalStops(e), elapsedMs}, _pwCtx);
    return {...e, _quality:quality, _minLeft:w.minLeft};
  });

  let html='';

  // NOTA: la antigua Fila 1 ("Probabilidad de kart bueno" a ancho completo) se
  // trasladó al KPI de cabecera "Estado de Box" (en-grid.js). Aquí ya no se pinta.

  // ═══ ROW 2: Cola del box + Movimientos (la lista de karts en pista se movió a 🌊 Olas) ═══
  html+=`<div style="margin-bottom:10px">`;


  // ── Cola del box + Movimientos (ancho completo) ──
  html+=`<div style="display:flex;flex-direction:column;gap:10px">`;

  // Cola del box
  html+=`<div class="en-strat-card" style="margin:0">
    <div class="en-strat-title" style="display:flex;align-items:center;gap:8px">Cola del box (${fmtN(qTotalW)} karts${queueEstimated?' · estimada':''})
      <button onclick="_enResetQueue('unknown',true)" title="Reiniciar la cola a la reserva configurada (karts desconocidos)" style="margin-left:auto;padding:2px 8px;border-radius:4px;border:0.5px solid #2a2b2e;background:transparent;color:var(--text-2);font-size:11.5px;cursor:pointer;font-family:sans-serif;text-transform:none;letter-spacing:0">↺ Reiniciar</button>
    </div>`;
  // (Ya no hay aviso de desincronización: el box es una rejilla con N sitios fijos.)
  _enBoxGrid(); // garantiza el box (N sitios) antes de pintarlo
  if(EnBox.queue.length===0){
    html+=`<div style="font-size:13.5px;color:var(--text-3);font-family:sans-serif;padding:8px 0">Cola vacía</div>`;
  } else {
    const myD=(cfg?.myDorsal||'').toString().trim();
    const myQueueIdx=myD?EnBox.queue.findIndex(k=>k.dorsal?.toString()===myD):-1;
    // ── Tablero de Box (incremento 1): tarjetas ──────────────────────────
    // Cada kart de la cola como tarjeta, enriquecida cruzando el dorsal con eq
    // (score, vueltas, última vuelta, tiempo en box). Orden: próximo en salir
    // (queue[0]) arriba. Los carriles de color manuales + arrastrar vendrán en
    // el incremento 2. La lógica no-presentacional vive en EnBoxModel.boxCardVM.
    const eqByDorsal={};
    for(const e of eq){ if(e.dorsal!=null) eqByDorsal[String(e.dorsal).trim()]=e; }
    const _fmtBox=(sec)=>{ if(!(sec>0))return '—'; const s=Math.round(sec); return Math.floor(s/60)+':'+String(s%60).padStart(2,'0'); };
    // Colores de calidad para el fondo COMPLETO de la tarjeta (mismos que el
    // antiguo diagrama) + texto de contraste por calidad.
    const _qBg=(q)=>q==='good'?'#22c55e':q==='bad'?'#ef4444':q==='neutral'?'#fbbf24':'#2f3138';
    const _qTxt=(q)=>q==='neutral'?'#3a2a02':q==='unknown'?'#c7ced6':'#0b1a10';
    // _qSub: sólido y ≥4.5:1 sobre su _qBg (medido en tests/contrast.test.js);
    // el antiguo rgba(0,0,0,0.6) daba 3,35:1 sobre el rojo.
    const _qSub=(q)=>q==='neutral'?'#5a4310':q==='unknown'?'#9ca3af':q==='bad'?'#2a0808':'#0e3a1d';
    // Zona accesible según tipo de box: las tarjetas fuera de ella se atenúan y
    // se etiquetan "espera". Esto SUSTITUYE al antiguo Diagrama del box.
    const zoneSet=new Set(EnBoxModel.accessibleZone(EnBox.queue, boxType, nColsCfg).map(z=>z.k));
    // ── Box = rejilla fija de sitios (EnBoxModel.grid*) ──────────────────
    // Un kart por sitio: en cada parada se sortea qué columna salió (el box no
    // se ve) y el usuario corrige con las flechas. Fila 1 = accesible.
    const G=_enBoxGrid();
    const lens=G.lens, nC=lens.length, nR=Math.max(...lens);
    // Tarjeta de un kart seguro en el sitio (c,d). `dir` decide las flechas:
    // ▲▼ mueven dentro de la columna (línea/columnas); en batería no hay.
    const _cardHtml=(k,c,d)=>{
      const kart=(k.dorsal!=null)?eqByDorsal[String(k.dorsal).trim()]:null;
      const vm=EnBoxModel.boxCardVM(k, kart, {myDorsal:myD, isNextOut:boxType==='line'&&d===0});
      const accessible=d===0;
      const kc=_enKartColor(vm.dorsal, kart&&kart.catColor);
      // Calidad EFECTIVA (refleja el override manual del dorsal); en reserva sin
      // dato se queda 'unknown'.
      const q=(kart&&!vm.isUnknown)?(_enEffectiveQuality(vm.dorsal, kart, trackAvg)||vm.quality):vm.quality;
      const bg=_qBg(q), txt=_qTxt(q), sub=_qSub(q);
      const emo=EnBoxModel.qualityEmoji(q);
      // Score del piloto que llevó el kart (si Apex lo da); si no, por el nombre.
      const r=(vm.pilot||vm.name)?_enRatingOf(vm.pilot||vm.name):null; const score=(r&&typeof r==='object')?r.score:r;
      const vr=vm.stintBest?_enFmt(vm.stintBest):null;
      const box=(kart&&kart.pitS)?_fmtBox(kart.pitS):null;
      const meBorder=vm.isMe?'2px solid #fff':'1px solid rgba(0,0,0,0.25)';
      const op=accessible?'1':'0.72';
      const wTitle=accessible?'':' title="en espera (no accesible ahora)"';
      const qName=({good:'bueno',neutral:'neutro',bad:'malo',unknown:'sin info'})[q]||'sin info';
      const ell='white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
      let h=`<div class="en-box-card" style="display:flex;flex-direction:column;gap:3px;min-width:0;height:100%;box-sizing:border-box;padding:7px 8px;border-radius:8px;background:${bg};color:${txt};border:${meBorder};opacity:${op};font-family:sans-serif"${wTitle}>`;
      h+=`<div style="display:flex;align-items:center;gap:6px">
        <span role="img" aria-label="kart ${qName}" title="Kart ${qName}" style="font-size:17px;line-height:1;flex-shrink:0">${emo}</span>
        <div${vm.isUnknown?'':` onclick="_enToggleQuality(${_esc(JSON.stringify(String(vm.dorsal)))},event)" title="Click: cambiar calidad"`} style="min-width:30px;height:22px;padding:0 4px;border-radius:5px;background:${kc.bg};color:${kc.text};display:flex;align-items:center;justify-content:center;font-size:13.5px;font-weight:700;flex-shrink:0;box-shadow:0 0 0 1px rgba(0,0,0,0.25)${vm.isUnknown?'':';cursor:pointer'}">${_esc(vm.dorsal)}</div>
        ${score!=null?`<span style="font-size:11px;font-weight:700;color:${_enScoreColor(score)};font-family:monospace;background:#111318;border-radius:4px;padding:1px 5px;flex-shrink:0">${score}</span>`:''}
        <span style="flex:1"></span>`;
      if(vm.isNextOut)h+=`<span style="font-size:9px;font-weight:800;color:${txt};background:rgba(0,0,0,0.28);border-radius:999px;padding:2px 6px;flex-shrink:0">SALE</span>`;
      else if(vm.isMe)h+=`<span style="font-size:9px;font-weight:800;color:${txt};flex-shrink:0">TÚ</span>`;
      else if(!accessible)h+=`<span style="font-size:9px;font-weight:700;color:${sub};border:1px solid ${sub};border-radius:999px;padding:1px 5px;flex-shrink:0">espera</span>`;
      // Corrección manual: ▲▼ dentro de su columna, ◀▶ a la columna de al lado.
      const canUp=d>0, canDn=d<lens[c]-1, canL=c>0&&d<lens[c-1], canR=c<nC-1&&d<lens[c+1];
      // En línea la cola se pinta en horizontal: subir/bajar = ◀▶.
      const lineRow=nC===1;
      if(canUp||canDn||canL||canR){
        const btn=`display:grid;place-items:center;width:18px;height:18px;border:none;border-radius:3px;background:rgba(0,0,0,0.22);color:${txt};font-size:10px;line-height:1;cursor:pointer;padding:0`;
        const mv=(dir,ico,tt)=>`<button type="button" title="${tt}" onclick="_enBoxMove(${c},${d},'${dir}',event)" style="${btn}">${ico}</button>`;
        h+=`<div style="display:flex;gap:2px;flex-shrink:0">
          ${canL?mv('left','◀','Pasar a la columna de la izquierda'):''}${canUp?mv('up',lineRow?'◀':'▲',lineRow?'Adelantar un puesto (hacia SALE)':'Subir un puesto'):''}${canDn?mv('down',lineRow?'▶':'▼',lineRow?'Retrasar un puesto':'Bajar un puesto'):''}${canR?mv('right','▶','Pasar a la columna de la derecha'):''}
        </div>`;
      }
      h+=`</div>`;
      if(vm.isUnknown){
        h+=`<div style="font-size:12.5px;font-weight:700;color:${txt};${ell}">Reserva</div>
          <div style="font-size:11px;color:${sub};${ell}">sin info</div>
          <div style="font-size:11px;color:${sub};font-family:monospace">VR stint —</div>`;
      } else {
        h+=`<div style="font-size:12.5px;font-weight:700;color:${txt};${ell}" title="${_esc(vm.team||'')}">${_esc(vm.team||'#'+vm.dorsal)}</div>
          <div style="font-size:11px;color:${sub};${ell}" title="${_esc(vm.pilot||'')}">${vm.pilot?_esc(vm.pilot):'&nbsp;'}</div>
          <div style="font-size:11px;color:${sub};font-family:monospace;${ell}">VR stint ${vr||'—'}${box?' · box '+box:''}</div>`;
      }
      h+=`</div>`;
      return h;
    };
    // Un kart por sitio (sorteo concreto). Si un sitio quedara repartido (no
    // debería: solo la previsión reparte), se pinta el más probable.
    const _slotHtml=(c,d)=>{ const v=EnBoxModel.slotVM(G,c,d); const k=v.sure||(v.candidates[0]&&v.candidates[0].item); return k?_cardHtml(k,c,d):'<div></div>'; };
    const _grpHdr=(t)=>`<div style="font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-2);margin:2px 2px 4px">${t}</div>`;
    // La rejilla HACE de diagrama del box:
    // - línea: una fila, sale el de la izquierda (solo ese accesible)
    // - batería: una fila, sorteo entre todos (scroll horizontal si no caben)
    // - columnas: C columnas; fila 1 accesible (sorteo), 2+ bloqueadas
    // Fila única (batería y línea): las tarjetas reparten el ancho; si no caben
    // a 160 px, scroll horizontal.
    const _row=(cells)=>`<div style="display:flex;flex-direction:row;flex-wrap:nowrap;gap:6px;overflow-x:auto;padding-bottom:4px;margin-bottom:6px">${cells.map(h=>`<div style="flex:1 1 0;min-width:160px">${h}</div>`).join('')}</div>`;
    if(boxType==='battery'){
      html+=_grpHdr(`Sorteo entre todos · ${G.n} karts`);
      html+=_row(Array.from({length:nC},(_,c)=>_slotHtml(c,0)));
    } else if(nC===1){
      html+=_grpHdr('Cola · sale el de la izquierda');
      html+=_row(Array.from({length:nR},(_,d)=>_slotHtml(0,d)));
    } else {
      for(let d=0;d<nR;d++){
        html+=_grpHdr(`Fila ${d+1} · ${d===0?'accesible (sorteo)':'bloqueada'}`);
        html+=`<div style="display:grid;grid-template-columns:repeat(${nC},minmax(0,1fr));gap:6px;margin-bottom:8px">`;
        for(let c=0;c<nC;c++)html+=d<lens[c]?_slotHtml(c,d):'<div></div>';
        html+=`</div>`;
      }
    }
    const qSum=(q)=>fmtN(EnBox.queue.filter(k=>k.quality===q).reduce((a,k)=>a+EnBoxModel.weight(k),0));
    const qGood=qSum('good'), qBad=qSum('bad'), qNeutral=qSum('neutral'), qUnknown=qSum('unknown');
    html+=`<div style="font-size:11.5px;color:var(--text-2);font-family:sans-serif">🚀 ${qGood} buenos · 🚗 ${qNeutral} neutros · 🐢 ${qBad} malos · 🎲 ${qUnknown} sin info</div>`;
    html+=`<div style="font-size:11.5px;color:var(--text-2);margin-top:2px">Primero: <b style="color:${EnBox.queue[0]?.quality==='good'?'var(--state-ok)':EnBox.queue[0]?.quality==='bad'?'var(--state-alert)':EnBox.queue[0]?.quality==='neutral'?'var(--state-warn)':'#555'}">${({good:'bueno',bad:'malo',neutral:'neutro',unknown:'desconocido'})[EnBox.queue[0]?.quality]||'?'}</b></div>`;
    if(myQueueIdx>=0&&boxType==='line'){
      const ahead=myQueueIdx;
      html+=`<div style="font-size:13.5px;color:#F5A623;margin-top:3px;font-weight:600">${ahead===0?'⬆ Tu kart es el próximo en salir':`⬆ ${ahead} kart${ahead>1?'s':''} delante del tuyo`}</div>`;
    }

    // (El diagrama del box se fusionó en las tarjetas de arriba: full-color por calidad + zona accesible atenuada. "Movimientos recientes" retirado, guardado en memoria box_board para reintroducir.)
  }
  html+=`</div>`;

  html+=`</div>`; // cierra columna derecha
  html+=`</div>`; // cierra row 2
  html+=`<div class="en-strat-card">
    <div class="en-strat-title">Previsión de box</div>`;

  // Previsión: rivales que van a parar en ≤10 min (como tarde: techo de stint
  // limitado por su deuda de paradas, el mismo que "Karts en pista"), en orden.
  const predictions=rivalsOnTrack
    .filter(e=>e._minLeft!==null&&e._minLeft<=10)
    .map(e=>({dorsal:e.dorsal, name:e.name, quality:e._quality||'unknown', minLeft:e._minLeft}));
  const fc=EnBoxModel.gridForecast(_enBoxGrid(), predictions);
  const probNow=fc.now;
  const pStr=(p)=>p===null?'—':p+'%';
  const qWord=(q)=>({good:'bueno',bad:'malo',neutral:'neutro'})[q]||'sin info';

  if(predictions.length===0){
    html+=`<div style="font-size:13.5px;color:var(--text-3);font-family:sans-serif;padding:8px 0">Sin previsión de paradas próximas</div>`;
  } else {
    const timeline=[{min:'Ahora', prob:probNow, event:boxType==='line'?'Primero de la cola ahora':'Estado actual', color:'#9ca3af'}];
    fc.steps.forEach(p=>{
      const delta=(p.prob!==null&&probNow!==null)?p.prob-probNow:undefined;
      const evColor=p.quality==='good'?'var(--state-ok)':p.quality==='bad'?'var(--state-alert)':p.quality==='neutral'?'var(--state-warn)':'#555';
      timeline.push({
        min:`~${p.minLeft} min`, prob:p.prob,
        event:`${_esc(p.name)} (${qWord(p.quality)})`,
        dorsal:p.dorsal, delta, arrow:delta>0?'↑':delta<0?'↓':'→', evColor,
      });
    });

    timeline.forEach((t,i)=>{
      const isNow=i===0;
      const probCol=t.prob===null?'#555':t.prob>=50?'var(--state-ok)':t.prob>=25?'var(--state-warn)':'var(--state-alert)';
      html+=`<div style="display:flex;align-items:center;gap:10px;padding:5px 0;${!isNow?'border-top:0.5px solid #111':''}">
        <span style="font-size:11.5px;color:var(--text-2);font-family:sans-serif;width:55px;flex-shrink:0">${t.min}</span>
        <span style="font-size:18px;font-weight:600;color:${probCol};font-family:monospace;width:50px">${pStr(t.prob)}</span>
        <div style="flex:1">
          <span style="font-size:13.5px;color:${t.evColor||'#555'};font-family:sans-serif">${t.event}</span>
        </div>
        ${t.delta!==undefined&&!isNow&&t.delta!==0?`<span style="font-size:13.5px;color:${t.delta>0?'var(--state-ok)':'var(--state-alert)'};font-family:monospace;font-weight:600">${t.arrow}${Math.abs(t.delta)}%</span>`:''}
      </div>`;
    });
    html+=`<div style="font-size:11px;color:var(--text-2);font-family:sans-serif;margin-top:4px">Minutos = como tarde (stint máximo limitado por su deuda de paradas). % = probabilidad de kart bueno si sales justo después.</div>`;
  }

  // Mejor / peor momento futuro (para la previsión y la recomendación)
  let bestFutureProb=probNow===null?0:probNow, bestFutureMin='';
  let worstFutureProb=probNow===null?0:probNow, worstFutureMin='';
  fc.steps.forEach(p=>{
    if(p.prob===null)return;
    if(p.prob>bestFutureProb){bestFutureProb=p.prob; bestFutureMin=`~${p.minLeft} min`;}
    if(p.prob<worstFutureProb){worstFutureProb=p.prob; worstFutureMin=`~${p.minLeft} min`;}
  });
  if(predictions.length&&probNow!==null){
    if(bestFutureMin&&bestFutureProb>probNow+5){
      html+=`<div style="margin-top:8px;padding:8px 12px;border-radius:6px;background:#22c55e11;border:0.5px solid #22c55e33">
        <span style="font-size:13.5px;color:var(--state-ok);font-family:sans-serif">💡 Espera ${bestFutureMin} → probabilidad sube a <b>${bestFutureProb}%</b></span>
      </div>`;
    } else if(worstFutureMin&&worstFutureProb<probNow-5){
      html+=`<div style="margin-top:8px;padding:8px 12px;border-radius:6px;background:#ef444411;border:0.5px solid #ef444433">
        <span style="font-size:13.5px;color:var(--state-alert);font-family:sans-serif">⚠ Pool empeora en ${worstFutureMin} — considerar parar antes</span>
      </div>`;
    }
  }
  html+=`</div>`;

  // ── Recomendación táctica ─────────────────────────────────
  {
    const cfg2=window.AppState?.config;
    const myDorsal=cfg2?.myDorsal;
    const myKart=eq.find(e=>EnBoxModel.isMine(e, myDorsal));
    // standsCount de Apex es la fuente de verdad (correcto aunque conectes tarde);
    // stintHistory local solo sirve de fallback si aún no hay señal oficial.
    const stintMaxMin2=(cfg2?.stintMax||999);
    const stintMaxMs2=stintMaxMin2*60*1000;
    // Reloj: cuenta atrás → lo que marca; ascendente → duración configurada −
    // transcurrido; sin nada → null (estratégicas desconocidas, no "todas").
    const _clk=window.ApexClock;
    const raceRemMsOrNull=EnBoxModel.raceRemainingMs(_clk?{synced:_clk._synced,countUp:_clk.isCountUp(),remainingMs:_clk.remainingMs()}:null,(cfg2?.duration||0)*3600*1000);
    const raceRemMin=raceRemMsOrNull==null?null:Math.round(raceRemMsOrNull/60000);
    const stintElapsedNow=EnSession.stintFrozen?EnSession.stintFrozen:(EnSession.stintStart?(Date.now()-EnSession.stintStart):0);
    const plan=EnBoxModel.stopPlan({
      totalStops:EnBox.totalStops, standsCount:myKart?.standsCount||0, histLen:EnSession.stintHistory.length||0,
      raceRemMs:raceRemMsOrNull, stintMaxMs:stintMaxMin2<999?stintMaxMs2:null,
      stintElapsedMs:stintElapsedNow, pitMs:EnBox.pitDuration*1000,
    });
    const stopsDone=plan.stopsDone, strategic=plan.strategic;

    // Calidad kart actual de mi equipo
    const myQuality=myKart?_enEffectiveQuality(myDorsal, myKart, trackAvg):null;

    // Progreso del stint actual
    const stintElapsedMs=EnSession.stintFrozen?EnSession.stintFrozen:(EnSession.stintStart?(Date.now()-EnSession.stintStart):0);
    const stintPct=stintMaxMs2>0&&stintMaxMs2<999*60*1000?Math.round(stintElapsedMs/stintMaxMs2*100):0;

    // Semáforo de stint
    const stintMinMs2=(cfg2?.stintMin||0)*60*1000;
    const canPit=stintMinMs2<=0||stintElapsedMs>=stintMinMs2; // verde o sin mínimo
    const stintMinLeft=canPit?0:Math.ceil((stintMinMs2-stintElapsedMs)/60000);

    const {icon:tacticIcon, color:tacticColor, html:tacticHtml}=EnBoxModel.tacticalAdvice({
      canPit, stintMinLeft, myQuality, strategic, totalStops:EnBox.totalStops,
      stintPct, raceRemMin, stintMaxMin:stintMaxMin2, probAcceso,
      bestFutureProb, bestFutureMin, worstFutureProb, worstFutureMin,
    });

    html+=`<div class="en-strat-card">
      <div class="en-strat-title">Recomendación táctica</div>
      <div style="padding:8px 12px;border-radius:6px;background:color-mix(in srgb, ${tacticColor} 6.67%, transparent);border:0.5px solid color-mix(in srgb, ${tacticColor} 20%, transparent)">
        <span style="font-size:13.5px;color:${tacticColor};font-family:sans-serif">${tacticIcon} ${tacticHtml}</span>
      </div>
      <div style="font-size:11.5px;color:var(--text-2);margin-top:6px;font-family:sans-serif">${EnBox.totalStops>0?'Paradas: '+stopsDone+'/'+EnBox.totalStops+' · Estratégicas: '+(strategic==null?'— (sin reloj)':strategic)+' · ':''} Pool: ${EnBoxModel.poolLabel(probAcceso)} · Mi kart: ${myQuality||'sin info'}</div>
    </div>`;
  }

  // ── Botón clasificación estimada ──
  html+=`<div style="text-align:center;margin:10px 0">
    <button onclick="_enShowEstimatedClassification()" style="padding:10px 24px;border-radius:8px;border:0.5px solid #F5A623;background:#F5A62318;color:#F5A623;font-size:13.5px;font-weight:500;cursor:pointer;font-family:sans-serif;transition:all .15s">📊 Deuda de paradas</button>
  </div>`;


  return html;
}

// Paradas de un rival para la deuda de paradas (Olas, Previsión de box). La columna
// oficial de Apex manda; sin ella se usan las que contó la app, pero SOLO si la app
// lo ha visto todo (historial completo del logger, o conectada antes de que nadie
// rodara): conectando tarde el conteo se queda corto y el techo saldría falsamente
// bajo. En ese caso se queda en 0 → techo = stint máximo, como antes.
function _enRivalStops(e){
  if(!e)return 0;
  if(e.standsCount>0)return e.standsCount;
  const seenAll=EnSession._toursCompleto||EnSession._toursSuelo===false;
  return seenAll?(EnSession.pitCounts[String(e.dorsal)]||0):0;
}

// Inicio del stint en curso de un rival (null = desconocido → sin countdown).
// Los que siguen en su 1er stint se anclan a la salida de la carrera, no al
// momento en que conectamos.
function _enRivalStintStart(e){
  const cfg=window.AppState?.config;
  const C=window.ApexClock;
  const clock=C?{synced:C._synced,countUp:C.isCountUp(),remainingMs:C.remainingMs()}:null;
  const anchor=EnBoxModel.raceAnchor(clock, EnSession.raceStart, (cfg?.duration||0)*3600*1000, Date.now());
  const stops=e.standsCount>0?e.standsCount:(EnSession.pitCounts[e.dorsal]||0);
  return EnBoxModel.rivalStintStart(EnSession.rivalPitOut[e.dorsal], stops, anchor);
}

// Kart rechazado: en el pit in, si el stint que acaba fue de menos de la mitad
// del que el equipo tenía disponible y no le obligaba la deuda de paradas, el kart
// que deja se marca malo (ver EnBoxModel.rejectedStint). Solo cuando las vueltas no
// dicen ya nada (calidad desconocida o neutra) y sin override manual del dorsal.
// Devuelve 'bad' si lo marca, o null.
function _enRejectionAtPitIn(e, q, now){
  if(q!=='unknown'&&q!=='neutral')return null;
  const manual=EnUi.kartQuality[e.dorsal];
  if(manual==='good'||manual==='neutral'||manual==='bad')return null;
  const start=_enRivalStintStart(e);   // pit out previo: aún no lo ha borrado este pit in
  if(!start)return null;
  const cfg=window.AppState?.config;
  const raceDurMs=(cfg?.duration||0)*3600*1000;
  const C=window.ApexClock;
  const rem=EnBoxModel.raceRemainingMs(C?{synced:C._synced,countUp:C.isCountUp(),remainingMs:C.remainingMs()}:null, raceDurMs);
  const r=EnBoxModel.rejectedStint({
    stintMs:now-start, stopsBefore:_enRivalStops(e), totalStops:EnBox.totalStops||0,
    remainingMs:rem, raceDurMs, pitMs:(EnBox.pitDuration||0)*1000, stintMaxMs:(cfg?.stintMax||0)*60000,
  });
  if(!r||!r.rejected)return null;
  if(!EnSession.kartAutoState[e.dorsal])EnSession.kartAutoState[e.dorsal]={quality:null,badCount:0,stintStartIdx:0};
  const st=EnSession.kartAutoState[e.dorsal];
  st.prePitQuality='bad';
  st.rejected={stintMin:(now-start)/60000, availMin:r.availMs/60000};
  return 'bad';
}

// ── Box como rejilla (EnBoxModel.grid*) ─────────────────────────────────────
// EnBox.grid es el estado; EnBox.queue es una lista DERIVADA (cada kart con su
// probabilidad de estar en el box) para quien solo cuenta karts.
function _enBoxSync(){ EnBox.queue=EnBoxModel.gridPresence(EnBox.grid); }
function _enBoxSet(G){ EnBox.grid=G; _enBoxSync(); }
function _enBoxNew(time){
  return EnBoxModel.gridCreate(EnBox.config.type||'line', EnBox.config.positions||4, EnBox.config.columns||2, null, time);
}
function _enBoxGrid(){ if(!EnBox.grid)_enBoxSet(_enBoxNew(Date.now())); return EnBox.grid; }
function _enBoxAccess(){ return EnBoxModel.gridAccess(_enBoxGrid()); }
// Cambio de tipo/karts/columnas: se rehace el box con las mismas paradas.
function _enBoxRetopo(){
  if(!EnBox.grid)return;
  _enBoxSet(EnBoxModel.gridRetopo(EnBox.grid, EnBox.config.type||'line', EnBox.config.positions||4, EnBox.config.columns||2));
}

function _enSetBoxPositions(v){
  EnBox.config.positions=parseInt(v)||4;
  _enBoxRetopo();
}

// Rehace el box (botón ↺).
//   'keepLast' → los últimos N karts que entraron · 'unknown' → N desconocidos
// Las paradas en curso conservan su intercambio (EnBox.swapped) para que su so
// no descuente otra vez.
function _enResetQueue(mode, ask){
  const n=EnBox.config.positions||4;
  if(ask&&!window.confirm(`¿Reiniciar el box a ${n} karts desconocidos?`))return;
  _enBoxSet(EnBoxModel.gridReset(_enBoxGrid(), n, mode));
  if(EnBox.pending)EnBox.pending={};
  _enRender();
}

// Corrección manual: mover un kart (▲▼ en su columna, ◀▶ entre columnas).
function _enBoxMove(c, d, dir, ev){
  if(ev)ev.stopPropagation();
  _enBoxSet(EnBoxModel.gridEvent(_enBoxGrid(), {t:'move', c, d, dir}));
  _enRender();
}

// Parsea el string de gap de Apex a segundos. "+30.000" → 30, "+2v" → 2*lapTime, "" → 0
function _enParseGap(gapStr, lapTime){
  if(!gapStr)return 0;
  const s=String(gapStr).replace(/^\+/,'').trim();
  if(s.endsWith('v')){
    const laps=parseInt(s);
    return isNaN(laps)?0:laps*(lapTime||67);
  }
  const t=parseFloat(s);
  return isNaN(t)?0:t;
}

// Cálculo puro de la clasificación estimada (sin DOM) — usado por el popup
// _enShowEstimatedClassification() y por el snapshot de la IA "ingeniero de pista".
function _enComputeEstimatedClassification(){
  const eq=EnSession.data.equipos||[];
  const trackAvg=_enTrackAvgLive(eq);
  if(!eq.length)return null;

  // Coste medio de parada (neto). El coste medido es meta→meta a través del pit
  // e incluye una vuelta acreditada, así que se resta el ritmo de pista para
  // obtener la pérdida real de gap frente a quien no para.
  let allCosts=[];
  Object.values(EnSession.pitCosts).forEach(arr=>allCosts=allCosts.concat(arr));
  const validCosts=allCosts.filter(c=>c>=EnBox.pitDuration*0.8);
  const refLap=trackAvg||67;
  const avgPitCost=validCosts.length>0
    ?Math.max(EnBox.pitDuration*0.8, validCosts.reduce((a,b)=>a+b,0)/validCosts.length-refLap)
    :EnBox.pitDuration*1.1;
  const costSource=validCosts.length>0?`medido neto (${validCosts.length} paradas)`:'estimado por duración oficial';

  // Paradas por equipo
  const getStops=(e)=>e.standsCount>0?e.standsCount:(EnSession.pitCounts[e.dorsal]||0);
  const maxStops=Math.max(...eq.map(getStops),1);
  const usingOfficial=eq.some(e=>e.standsCount>0);

  // ── Clasificación estimada ────────────────────────────────────────────────
  // Fórmula: estimatedGap = gapRealActual + (paradasPendientes × costePit)
  //
  // gapRealActual: lo que ya llevas de diferencia con el líder AHORA MISMO.
  // Fuente preferida: e.gap de Apex (en segundos). Fallback: vueltas × ritmo.
  // Así el que paró antes no "borra" su gap previo — mantiene lo que ya llevaba.
  //
  // paradasPendientes × costePit: lo que perderán los que aún no han parado.
  //
  // Resultado: "si todos hicieran las paradas que les faltan, ¿en qué orden quedarían?"

  const onTrack=eq.filter(e=>!e.pit);

  // Referencia de vueltas: líder de clasificación (pos=1), para el fallback de gap
  const classLeader=onTrack.find(e=>e.pos===1);
  const leaderTours=classLeader?(classLeader.tours||0):Math.max(...onTrack.map(e=>e.tours||0),0);

  // ¿Hay gap de Apex disponible? (al menos un kart no-líder lo tiene en segundos)
  const hasApexGap=onTrack.some(e=>e.pos!==1&&e.gap&&!String(e.gap).includes('v')&&parseFloat(String(e.gap).replace(/^\+/,''))>0);

  const estimated=onTrack.map(e=>{
    const stops=getStops(e);
    const diff=maxStops-stops;
    const avg5=_enAvg5(e.lapHistory);
    const lapTime=avg5||trackAvg||67;

    // Coste individual del equipo si está medido (neto, restando su ritmo); sino media del circuito
    const teamCosts=(EnSession.pitCosts[e.dorsal]||[]).filter(c=>c>=EnBox.pitDuration*0.8);
    const teamAvgCost=teamCosts.length
      ?Math.max(EnBox.pitDuration*0.8, teamCosts.reduce((a,b)=>a+b,0)/teamCosts.length-lapTime)
      :avgPitCost;
    const penalty=diff*teamAvgCost;

    // Gap real actual al líder — saneado del artefacto de las paradas
    const lapsBehind=Math.max(0,leaderTours-(e.tours||0));
    const gapFromLaps=lapsBehind*lapTime;
    const gapFromApex=_enParseGap(e.gap, lapTime);
    // Un equipo recién parado muestra un gap de Apex inflado (ciclo de pit) que no
    // refleja su posición real → _enResolveGap usa el gap por vueltas en esos casos.
    const gapReal=hasApexGap
      ?_enResolveGap({apexGap:gapFromApex, lapsGap:gapFromLaps, inPit:e.pit, pitCost:avgPitCost})
      :gapFromLaps;

    const estimatedGap=gapReal+penalty;
    const quality=_enEffectiveQuality(e.dorsal, e, trackAvg);

    return {
      dorsal:e.dorsal, name:e.name, pos:e.pos, stops, tours:e.tours||0,
      gapReal, penalty, estimatedGap, avg5, quality, diff, lapsBehind,
      gapFromApex, gapFromLaps, lapHistory:e.lapHistory,
    };
  });
  // El orden lo manda SIEMPRE Apex (ver _enOrderEstimated en analysis.js): su
  // posición es la verdad de carrera y reordenar por paradas la degradaba.
  _enOrderEstimated(estimated);

  // What-if informativo: en qué puesto quedaría cada uno SI todos completaran las
  // paradas que deben. No altera el orden mostrado — es la lectura estratégica
  // ("el que va delante todavía debe una parada"), etiquetada como hipótesis.
  const porDeuda=[...estimated].sort((a,b)=>a.estimatedGap-b.estimatedGap);
  porDeuda.forEach((e,i)=>{e.whatIfRank=i+1;});
  estimated.forEach((e,i)=>{e.shownRank=i+1;});

  // ── Tiers de densidad ("posiciones en juego") ────────────────────────────
  // Agrupa posiciones consecutivas cuya diferencia estimada cabe dentro del
  // swing plausible (ruido de ritmo · √vueltas restantes): al principio de la
  // carrera casi todo es un grupo (no se puede precisar); al final se separa.
  // Requiere reloj en cuenta atrás sincronizado para conocer las vueltas que faltan.
  const remainMs=window.ApexClock&&!window.ApexClock.isCountUp()?window.ApexClock.remainingMs():null;
  const remainingLaps=(remainMs!=null&&refLap>0)?remainMs/1000/refLap:null;
  let tiers=null; const tierSizes={};
  if(remainingLaps!=null&&remainingLaps>0&&estimated.length>1){
    tiers=_enDensityTiers(estimated, remainingLaps, 1.0);
    tiers.forEach(t=>{tierSizes[t]=(tierSizes[t]||0)+1;});
  }
  const anyTier=tiers?Object.values(tierSizes).some(n=>n>1):false;

  return {estimated, tiers, tierSizes, anyTier, avgPitCost, costSource, maxStops, usingOfficial, hasApexGap, trackAvg};
}

// ── Popup de mensajes de dirección de carrera (canal msg| de Apex) ────────
// Lo abre el botón de la baldosa del stint. Muestra sanciones y avisos con su
// motivo literal —de ahí sale el reglamento real del evento: "Passage au stand
// en 01:58 - 1 Tour" dice cuál es la parada mínima—. Los tuyos van resaltados.
// Abrirlo apaga las dos luces.
function _enShowMessages(){
  if(window.EnMessages)EnMessages.clearUnread(EnSession);

  let overlay=document.getElementById('en-pilot-overlay');
  if(overlay)overlay.remove();
  overlay=document.createElement('div');
  overlay.id='en-pilot-overlay';
  overlay.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,0.75);display:flex;align-items:center;justify-content:center;z-index:999;';

  const msgs=EnSession.messages||[];
  let rows='';
  if(!msgs.length){
    rows='<div style="padding:18px 2px;font-size:12.5px;color:var(--text-2);font-family:sans-serif">Todavía no ha llegado ningún mensaje de dirección de carrera en esta sesión.</div>';
  } else {
    msgs.forEach(m=>{
      // Hora: la del tablón de Apex si la trae (hora del circuito); si no, la de llegada.
      const hora=m.clock||new Date(m.ts).toLocaleTimeString('es-ES',{hour:'2-digit',minute:'2-digit'});
      const col=m.kind==='penalty'?'var(--state-alert)':'var(--state-warn)';
      const tag=m.kind==='penalty'?'SANCIÓN':m.kind==='warning'?'AVISO':'MENSAJE';
      // A quién va: mi dorsal (barra roja), todos (barra ámbar) o los dorsales que nombra.
      const ds=Array.isArray(m.dorsals)?m.dorsals:(m.dorsal?[m.dorsal]:[]);
      const quien=m.general?'TODOS':(ds.length?ds.map(_esc).join(' '):'—');
      const barra=m.mine?'box-shadow:inset 3px 0 0 #ef4444;':m.general?'box-shadow:inset 3px 0 0 #fbbf24;':'';
      rows+=`<div style="display:grid;grid-template-columns:44px 62px 56px 1fr 90px;align-items:center;gap:8px;padding:6px 0 6px 8px;border-bottom:0.5px solid #1a1b22;${barra}">
        <span style="font-size:11.5px;color:var(--text-2);font-family:monospace">${_esc(hora)}</span>
        <span style="font-size:10.5px;color:${col};font-weight:600;font-family:sans-serif">${tag}</span>
        <span style="font-size:${m.general?'10.5':'13'}px;font-weight:700;color:${m.mine?'var(--state-alert)':m.general?'var(--state-warn)':'var(--text-1)'};text-align:center">${quien}</span>
        <span style="font-size:12.5px;color:var(--text-1);font-family:sans-serif">${_esc(m.reason||m.text)}${m.team?`<span style="color:var(--text-2)"> · ${_esc(m.team)}</span>`:''}</span>
        <span style="font-size:12.5px;color:${col};font-family:monospace;text-align:right">${m.penalty?_esc(m.penalty):''}</span>
      </div>`;
    });
  }

  overlay.innerHTML=`
    <div class="sp-modal" style="border-radius:12px;padding:24px;max-width:760px;width:95%;max-height:80vh;overflow-y:auto">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
        <div>
          <div style="font-size:18px;font-weight:600;color:#e4e6ed;font-family:sans-serif">✉ Dirección de carrera</div>
          <div style="font-size:11.5px;color:var(--text-2);font-family:sans-serif;margin-top:2px">Sanciones, avisos y mensajes de la organización, con su texto literal. Las mejores vueltas del evento no se listan.</div>
          <div style="font-size:11.5px;color:var(--text-2);font-family:sans-serif;margin-top:2px">Barra roja: los de <b>tu dorsal</b>. Barra ámbar: avisos para <b>todos</b> los equipos. El resto son de rivales.</div>
        </div>
        <button onclick="_enDismissOverlay()" style="background:none;border:none;color:var(--text-2);font-size:18px;cursor:pointer;padding:4px">✕</button>
      </div>
      ${rows}
    </div>`;
  document.body.appendChild(overlay);
  _enUpdateOrgBanner();
  _enScheduleRender(); // repinta el botón ya apagado
}

function _enShowEstimatedClassification(){
  const computed=_enComputeEstimatedClassification();
  if(!computed)return;
  const {estimated, tiers, tierSizes, anyTier, maxStops, avgPitCost, costSource, usingOfficial, hasApexGap}=computed;

  // Render popup
  let overlay=document.getElementById('en-pilot-overlay');
  if(overlay)overlay.remove();
  overlay=document.createElement('div');
  overlay.id='en-pilot-overlay';
  overlay.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,0.75);display:flex;align-items:center;justify-content:center;z-index:999;';

  let rows='';
  estimated.forEach((e,i)=>{
    const kc=_enKartColor(e.dorsal, e.catColor);
    const qBorder=e.quality==='good'?'#22c55e':e.quality==='bad'?'#ef4444':e.quality==='neutral'?'#fbbf24':kc.border;
    const penaltyStr=e.diff>0?`<span style="color:var(--state-alert)">+${e.diff}pit (${e.penalty.toFixed(0)}s)</span>`:'';
    const inTier=tiers?tierSizes[tiers[i]]>1:false;
    const estGapStr=i===0?'—':(inTier?'≈':'+')+e.estimatedGap.toFixed(1)+'s';
    const realGapStr=e.lapsBehind>0?`-${e.lapsBehind}v`:e.gapReal>0?'+'+e.gapReal.toFixed(1)+'s':'—';
    // Δ = movimiento HIPOTÉTICO si todos completaran sus paradas pendientes.
    // No es nuestro orden ni una predicción: es lo que vale la deuda de paradas.
    const whatIf=(e.shownRank||i+1)-(e.whatIfRank||i+1);
    const posStr=whatIf>0?`<span style="color:var(--state-ok)">↑${whatIf}</span>`:whatIf<0?`<span style="color:var(--state-alert)">↓${Math.abs(whatIf)}</span>`:'<span style="color:var(--text-2)">=</span>';

    rows+=`<div style="display:grid;grid-template-columns:28px 34px 1fr 44px 60px 60px 80px 36px;align-items:center;padding:5px 0;border-bottom:0.5px solid #1a1b22;gap:8px;${inTier?'box-shadow:inset 3px 0 0 #F5A623;':''}">
      <span style="font-size:13.5px;font-weight:600;color:var(--text-1);text-align:center">${e.pos!=null&&e.pos<99?e.pos:'—'}</span>
      <div style="position:relative;width:30px;height:22px;border-radius:5px;background:${kc.bg};color:${kc.text};border:1.5px solid ${qBorder};display:flex;align-items:center;justify-content:center;font-size:15px;font-weight:700">${_esc(e.dorsal)}${e.diff>0?'':'<span style="position:absolute;top:-4px;right:-4px;font-size:9px;line-height:1">★</span>'}</div>
      <span style="font-size:14.5px;color:var(--text-1);font-family:sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${_esc(e.name)}</span>
      <span style="font-size:13.5px;color:${e.stops===maxStops?'var(--state-ok)':'#9ca3af'};font-family:monospace;text-align:center">${e.stops}</span>
      <span style="font-size:13.5px;color:${e.lapsBehind>0?'var(--state-alert)':e.gapReal>0?'#9ca3af':'#555'};font-family:monospace;text-align:right">${realGapStr}</span>
      <span style="font-size:13.5px;color:#F5A623;font-family:monospace;text-align:right;font-weight:600">${estGapStr}</span>
      <span style="font-size:13px;font-family:sans-serif;text-align:right">${penaltyStr}</span>
      <span style="font-size:13.5px;text-align:center">${posStr}</span>
    </div>`;
  });

  overlay.innerHTML=`
    <div class="sp-modal" style="border-radius:12px;padding:24px;max-width:700px;width:95%;max-height:80vh;overflow-y:auto">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
        <div>
          <div style="font-size:18px;font-weight:600;color:#e4e6ed;font-family:sans-serif">📊 Deuda de paradas</div>
          <div style="font-size:11.5px;color:var(--text-2);font-family:sans-serif;margin-top:2px">Orden oficial de Apex · Normalizado a ${maxStops} paradas · Coste pit: ${avgPitCost.toFixed(1)}s (${costSource}) · Gap: ${hasApexGap?'Apex':'vueltas×ritmo'}</div>
          <div style="font-size:11.5px;color:var(--text-2);font-family:sans-serif;margin-top:2px">La columna Δ es una <b>hipótesis</b>: dónde quedaría cada uno si todos completaran las paradas que deben. No reordena la lista.</div>
          ${!usingOfficial?'<div style="font-size:11.5px;color:#fbbf24;font-family:sans-serif;margin-top:2px">⚠ Conteo de paradas observado localmente — puede estar incompleto si conectaste a mitad de carrera</div>':''}
          ${anyTier?'<div style="font-size:11.5px;color:#F5A623;font-family:sans-serif;margin-top:2px">≈ y barra ámbar: posiciones en juego — la diferencia estimada cabe dentro del ruido de ritmo sobre las vueltas restantes</div>':''}
        </div>
        <button onclick="_enDismissOverlay()" style="background:none;border:none;color:var(--text-2);font-size:18px;cursor:pointer;padding:4px">✕</button>
      </div>
      <div style="display:grid;grid-template-columns:28px 34px 1fr 44px 60px 60px 80px 36px;padding:4px 0;border-bottom:0.5px solid #2a2b2e;gap:8px;margin-bottom:4px">
        <span style="font-size:11.5px;color:var(--text-2);text-align:center">POS</span>
        <span style="font-size:11.5px;color:var(--text-2)">KART</span>
        <span style="font-size:11.5px;color:var(--text-2)">EQUIPO</span>
        <span style="font-size:11.5px;color:var(--text-2);text-align:center">PITS</span>
        <span style="font-size:11.5px;color:var(--text-2);text-align:right">GAP</span>
        <span style="font-size:11.5px;color:#F5A623;text-align:right">C/PITS</span>
        <span style="font-size:11.5px;color:var(--text-2);text-align:right">PENALIZ.</span>
        <span style="font-size:11.5px;color:var(--text-2);text-align:center">Δ?</span>
      </div>
      ${rows}
    </div>`;
  document.body.appendChild(overlay);
}

function _enUpdateCfg(key, val){
  if(!window.AppState)window.AppState={};
  if(!window.AppState.config)window.AppState.config={};
  if(key==='stintMin'||key==='stintMax'){
    window.AppState.config[key]=parseInt(val)||0;
    EnBox.stratConfigured=true;
  } else {
    window.AppState.config[key]=key==='myDorsal'?String(val??'').trim():val;
  }
}

// ── Simulación ─────────────────────────────────────────────────────────────
function _enInitSim(){
  const nombres=['EQUIPE 1','EQUIPE 2','EQUIPE 3','EQUIPE 4','EQUIPE 5',
                 'EQUIPE 6','EQUIPE 7','EQUIPE 8','EQUIPE 9','EQUIPE 10'];
  const dorsales=['7','9','15','11','12','14','10','13','6','8'];
  const bases=[67.2,67.8,68.1,68.5,69.0,69.3,69.8,70.2,71.0,72.5];
  const now=Date.now();
  EnSession.stintStart=now;
  // Grid falso de la simulación: los dtypes que sus equipos realmente rellenan,
  // para que la tabla muestre las mismas columnas que en una sesión real.
  EnSession.colMapSeen={rk:'c1',no:'c2',dr:'c3',llp:'c4',blp:'c5',gap:'c6',int:'c7',lc:'c8',pit:'c9'};
  EnSession.data.equipos=nombres.map((name,i)=>({
    dorsal:dorsales[i], name, pos:i+1,
    lastLap:null, bestLap:bases[i],
    lapHistory:[bases[i],bases[i]+0.2,bases[i]-0.1,bases[i]+0.3,bases[i]-0.2],
    gapMs:i===0?0:Math.round((bases[i]-bases[0])*1000*(i+1)),
    gap:'', interval:'',
    pit:false, pitS:0, pitState:null, state:'sr',
    tours:Math.floor(20-i*0.5),
    standsCount:1, stops:1, checkered:false,
    lapFlash:false, posChange:null,
    _lapStart:now-Math.random()*bases[i]*1000,
  }));
  EnSession.data.leaderLap=20;
  if(window.ApexClock)window.ApexClock.sync(90*60*1000);
  if(_enSimTimer)clearInterval(_enSimTimer);
  _enSimTimer=setInterval(()=>{
    const now=Date.now();
    EnSession.data.equipos.forEach(e=>{
      if(e.pit){
        e.pitS=(e.pitS||0)+1;
        if(e.pitS>15){e.pit=false;e.pitS=0;e.pitState=null;e.state='sr';e._lapStart=now;}
        return;
      }
      if(!e._lapStart)return;
      const elapsed=(now-e._lapStart)/1000;
      const lapTime=e.bestLap+(Math.random()-0.5)*1.5;
      if(elapsed>=lapTime){
        e.lastLap=parseFloat(lapTime.toFixed(3));
        if(!e.bestLap||e.lastLap<e.bestLap)e.bestLap=e.lastLap;
        e.lapHistory=e.lapHistory||[];
        e.lapHistory.push(e.lastLap);
        if(e.lapHistory.length>20)e.lapHistory.shift();
        e.tours=(e.tours||0)+1;
        e._lapStart=now;
        e.lapFlash=true;
        setTimeout(()=>{e.lapFlash=false;},2000);
        if(Math.random()<0.03&&e.standsCount<3){
          e.pit=true; e.state='si'; e.pitState='in'; e.pitS=0; e.standsCount++;
        }
      }
    });
    EnSession.data.equipos.sort((a,b)=>b.tours-a.tours||(a.bestLap-b.bestLap));
    EnSession.data.equipos.forEach((e,i)=>{
      if(e.pos!==i+1){
        e.posChange={from:e.pos,to:i+1,delta:e.pos-(i+1),time:Date.now()};
        setTimeout(()=>{e.posChange=null;},5000);
      }
      e.pos=i+1;
    });
    const leaderLaps=EnSession.data.equipos[0]?.tours||0;
    const leaderBest=EnSession.data.equipos[0]?.bestLap||70;
    EnSession.data.equipos.forEach((e,i)=>{
      e.gapMs=i===0?0:Math.round((e.bestLap-leaderBest)*1000*(e.pos));
    });
    EnSession.data.leaderLap=leaderLaps;
    _enScheduleRender();
  },1000);
}

// Calcula el timestamp de inicio del primer stint a partir del reloj de Apex.
// Por defecto (sin cfg.duration) usa Date.now() — que es "cuándo conectó mi
// WebSocket", no "cuándo arrancó la carrera de verdad": si la conexión tardó
// o falló varias veces antes de estabilizarse, el primer stint se queda
// corto por ese hueco (visto en la carrera de Los Santos del 2026-07-11).
// Con cfg.duration (horas totales anunciadas por la organización) se puede
// reconstruir el tiempo real ya transcurrido y anclar el timer ahí en vez de
// a Date.now().
// Cartel de estado de carrera: rojo si detenida (bandera roja con carrera
// activa), ámbar si precaución (amarilla). Oculto en verde/sin bandera. Lee
// EnSession.raceStopped/flag, que alimentan ambos conectores (directo y logger).
function _enUpdateFlagBanner(){
  const el=document.getElementById('en-flag-banner');
  if(!el)return;
  let html='',bg='',fg='',show=false;
  if(EnSession.raceStopped){
    show=true; bg='#ef4444'; fg='#fff';
    let extra='';
    const st=[...(EnSession.raceEvents||[])].reverse().find(e=>e.type==='stopped');
    if(st&&st.time){const s=Math.round((Date.now()-st.time)/1000);extra=` · ${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`;}
    html='🔴 CARRERA DETENIDA (bandera roja)'+extra;
  } else if(EnSession.flag==='yellow'){
    show=true; bg='#fbbf24'; fg='#111';
    html='🟡 PRECAUCIÓN (bandera amarilla)';
  }
  if(show){el.style.display='flex';el.style.background=bg;el.style.color=fg;el.textContent=html;}
  else el.style.display='none';
}

// Franja de avisos de la organización para TODOS (mensajes sin dorsal del tablón
// com| o de msg|). Muestra el más reciente sin leer; se queda hasta cerrarla (✕)
// o abrir el buzón. El texto es del circuito: va por textContent, nunca innerHTML.
function _enUpdateOrgBanner(){
  const el=document.getElementById('en-org-banner');
  // typeof: con un en-messages.js anterior en caché la franja no sale, pero no rompe el tick.
  if(!el||!window.EnMessages||typeof EnMessages.bannerMessages!=='function')return;
  const pend=EnMessages.bannerMessages(EnSession);
  const key=pend.length?pend.length+'|'+pend[0].ts+'|'+pend[0].text:'';
  if(el.dataset.key===key)return;
  el.dataset.key=key;
  el.textContent='';
  if(!pend.length){el.style.display='none';return;}
  const m=pend[0];
  const hora=m.clock||new Date(m.ts).toLocaleTimeString('es-ES',{hour:'2-digit',minute:'2-digit'});
  const mk=(tag,cls,txt)=>{const n=document.createElement(tag);n.className=cls;n.textContent=txt;el.appendChild(n);return n;};
  mk('span','en-org-banner-tag','📢 ORGANIZACIÓN · '+hora);
  mk('span','en-org-banner-text',m.text).onclick=_enShowMessages;
  if(pend.length>1)mk('span','en-org-banner-more','+'+(pend.length-1)+' más').onclick=_enShowMessages;
  const x=mk('button','en-org-banner-x','✕');
  x.title='Cerrar aviso';
  x.onclick=()=>{EnMessages.dismissBanner(EnSession);_enUpdateOrgBanner();_enScheduleRender();};
  el.style.display='flex';
}

// Paradas de MI equipo: standsCount oficial de Apex o, sin él, las contadas por
// la app (incluidas las reconstruidas del historial del logger).
function _enMyStops(){
  const myD=window.AppState?.config?.myDorsal;
  const k=(EnSession.data.equipos||[]).find(e=>EnBoxModel.isMine(e,myD));
  if(k&&k.standsCount>0)return k.standsCount;
  return EnSession.pitCounts[String(myD)]||0;
}

// ── Sesión nueva en la misma conexión (qualy → carrera) ───────────────────
// El conector avisa cuando Apex abre otra sesión. Se reinicia el estado DERIVADO
// de la carrera anterior (stints, paradas contadas, cola del box, ancla de
// salida…), no la configuración del usuario (box, paradas totales, duración de
// parada, pilotos). Sin esto la carrera heredaba la qualy: ola fantasma con todo
// el pelotón y mi stint con los minutos de la parrilla de más.
// El historial de stints se ARCHIVA (no se tira): si el aviso fuera falso a
// mitad de carrera, el cartel deja recuperarlo con un toque.
function _enOnNewSession(){
  if(EnSession.stintHistory.length){
    EnSession._archivedStints={stintHistory:EnSession.stintHistory, currentPilot:EnSession.currentPilot, at:Date.now()};
  }
  EnSession.stintHistory=[];
  EnSession.stintStart=null; EnSession.stintFrozen=null;
  EnSession._myPitInDetected=false; EnSession.myPitInAt=null;
  EnSession.stintLapTimes=[]; EnSession.stintBestLap=null; EnSession.posIn=null;
  Object.assign(EnSession.data,{_stintStartTours:null,_myWasIn:false,_myWasOut:false,_lastMyLap:null,_prevPitState:{}});
  EnSession.rivalPitOut={}; EnSession.pitCounts={}; EnSession.pitCosts={};
  EnSession.linePasses={}; EnSession.pitOutPending={}; EnSession.pitInLastPass={};
  EnSession.kartAutoState={};
  EnSession._liveSince=Date.now(); EnSession._qualityHistSid=null; EnSession._sessData=null;
  EnSession.raceStart=null; EnSession.flag=null; EnSession.raceStopped=false; EnSession.raceEvents=[];
  EnSession._toursCompleto=false; EnSession._toursSuelo=undefined;
  EnSession._finished=false;
  EnSession.messages=[]; EnSession.msgUnread={mias:false,otras:false,general:false};
  EnBox.queue=[]; EnBox.grid=null; EnBox.queueInited=false; EnBox.swapped={}; EnBox.pending={}; EnBox._lastInAt={};
  _enSaveRaceState();
  if(EnSession._archivedStints)_enShowNewSessionBanner(EnSession._archivedStints.stintHistory.length);
  _enScheduleRender();
}

function _enRecoverArchivedStints(){
  const a=EnSession._archivedStints;
  if(!a)return;
  EnSession.stintHistory=a.stintHistory.concat(EnSession.stintHistory);
  EnSession.currentPilot=a.currentPilot;
  EnSession._archivedStints=null;
  document.getElementById('en-newsession-banner')?.remove();
  _enSaveRaceState();
  _enScheduleRender();
}

function _enShowNewSessionBanner(n){
  if(typeof document==='undefined'||!document.body)return;
  document.getElementById('en-newsession-banner')?.remove();
  const b=document.createElement('div');
  b.id='en-newsession-banner';
  b.style.cssText='position:fixed;top:32px;left:50%;transform:translateX(-50%);z-index:9997;background:var(--panel-surface);border:1px solid #5b8dee;border-radius:6px;padding:8px 14px;display:flex;align-items:center;gap:12px;font-family:sans-serif;font-size:12px;color:var(--text-1);max-width:92vw;';
  b.innerHTML=`Nueva sesión de Apex: empiezo de cero (${n} stint${n>1?'s':''} anterior${n>1?'es':''} archivado${n>1?'s':''}).
    <button onclick="_enRecoverArchivedStints()" style="background:#5b8dee;border:none;color:#fff;border-radius:4px;padding:4px 10px;cursor:pointer;font-size:12px">Recuperar stints</button>
    <button onclick="document.getElementById('en-newsession-banner')?.remove()" style="background:transparent;border:none;color:var(--text-2);cursor:pointer;font-size:14px;padding:0 4px">✕</button>`;
  document.body.appendChild(b);
}

// ── API pública ───────────────────────────────────────────────────────────
window.showEnduranceDashboard=function(cfg){
  _enInjectStyles();
  EnUi.pinned=null;
  EnSession.stintStart=null; // Stint empieza cuando arranca el countdown
  EnSession.stintFrozen=null;
  EnSession._myPitInDetected=false;
  EnSession.myPitInAt=null;
  // Salida, bandera y eventos son de la sesión anterior: sin esto el primer
  // stint se anclaba a la salida vieja (_enApplyRaceState restaura raceStart después).
  EnSession.raceStart=null;
  EnSession.flag=null;
  EnSession.raceStopped=false;
  EnSession.raceEvents=[];

  if(window.ApexClock&&!window.ApexClock.fmt){
    window.ApexClock.fmt=function(){return this.fmtMs(this.remainingMs());};
  }

  document.getElementById('screen-setup').classList.remove('active');
  const el=document.getElementById('screen-dash');
  el.classList.add('active','modo-endurance'); // modo-endurance: foto de fondo (panel.css)
  el.innerHTML=''; // Limpiar dashboard anterior
  _enInjectSetupBtn();
  if(typeof _enInjectRaceCfgBtn==='function')_enInjectRaceCfgBtn();
  _enInjectColumnsBtn();

  // Renderizar dashboard completo inmediatamente (vacío pero navegable)
  _enRender();

  if(_enClockTimer)clearInterval(_enClockTimer);
  _enClockTimer=setInterval(()=>{
    const cv=document.getElementById('sp-clk');
    const lbl=document.getElementById('sp-clk-lbl');
    if(cv&&window.ApexClock){
      cv.textContent=window.ApexClock.fmtMs(window.ApexClock.remainingMs());
      if(lbl)lbl.textContent=window.ApexClock.isCountUp()?'tiempo transcurrido':'tiempo restante';
      // Iniciar stint SOLO cuando la carrera ha ARRANCADO de verdad: cuenta atrás
      // regresiva en marcha o salida oficial (verde com|). El reloj de warmup
      // ascendente (prácticas) y los relojes rancios NO cuentan — antes disparaban
      // el stint 2-10 min antes de la salida. Ver EnStintMachine.raceStintStart.
      if(!EnSession.stintStart&&_enMyStops()===0){
        const snap=window.ApexClock?{synced:window.ApexClock._synced,countUp:window.ApexClock.isCountUp(),remainingMs:window.ApexClock.remainingMs()}:null;
        const ss=EnStintMachine.raceStintStart(snap,EnSession.raceStart,(cfg?.duration||0)*3600*1000,Date.now());
        if(ss!==null)EnSession.stintStart=ss;
      }
      // Congelar stint cuando countdown llega a 0
      if(EnSession.stintStart&&!EnSession.stintFrozen&&!window.ApexClock.isCountUp()){
        const rem=window.ApexClock.remainingMs();
        if(rem!==null&&rem<=0)EnSession.stintFrozen=Date.now()-EnSession.stintStart;
      }
    }
    // Cartel de bandera roja / precaución (fuera del if del reloj: debe verse
    // aunque el reloj no esté sincronizado durante la detención).
    _enUpdateFlagBanner();
    _enUpdateOrgBanner();
    // Red de seguridad: guarda el estado de carrera cada ~20s aunque no haya
    // eventos de pit — fuera del `if(cv&&ApexClock)` para que no deje de
    // guardar cuando el reloj no está sincronizado (justo tras reconectar).
    if(!EnSession._lastPersist||Date.now()-EnSession._lastPersist>20000){
      EnSession._lastPersist=Date.now();
      _enSaveRaceState();
    }
    // Actualizar stint en KPIs cada segundo
    try{ if(window.EnWeather)window.EnWeather.tick(window.AppState?.config?.slug, null); }
    catch(err){console.error('[StintPro] Error meteo:',err);}
    _enUpdateKpis(document.getElementById('screen-dash'),
      EnSession.data.equipos.find(e=>e.pos===1),
      _enTrackAvgLive(EnSession.data.equipos),
      EnSession.data.equipos.filter(e=>e.bestLap).map(e=>e.bestLap).sort((a,b)=>a-b)[0]||null,
      EnSession.data.equipos.filter(e=>e.pit).length,
      EnSession.data.equipos.find(e=>e.dorsal===cfg.myDorsal),
      cfg.myDorsal,
      EnSession.data.equipos
    );
    // Actualizar vista equipo cada segundo si está activa
    if(EnUi.tab==='team'){
      const tdyn=document.getElementById('en-team-dynamic');
      const myKart=EnSession.data.equipos.find(e=>e.dorsal===cfg.myDorsal);
      const trackAvg=_enTrackAvgLive(EnSession.data.equipos);
      if(tdyn)tdyn.innerHTML=_enRenderTeam(myKart, trackAvg);
    }
    if(EnUi.tab==='strat'){
      const dynDiv=document.getElementById('en-strat-dynamic');
      if(dynDiv)dynDiv.innerHTML=_enRenderStrategy(EnSession.data.equipos, _enTrackAvgLive(EnSession.data.equipos));
    }
  },1000);

  if(_enBarTimer)clearInterval(_enBarTimer);
  _enBarTimer=setInterval(_enUpdateBars,100);

  if(cfg.simMode){
    _enInitSim();
    setTimeout(_enRender,100);
  } else {
    ApexConnector.connect(
      cfg.slug,
      (data)=>{
        // Payload ligero de bandera (logger): solo actualiza estado de banderas
        // y sale — no trae equipos, así que NO debe pasar por el flujo normal
        // (que haría EnSession.data.equipos=[]). El cartel lo pinta el reloj (1s).
        if(data._flagOnly){
          EnSession.flag=data.flag||null;
          EnSession.raceStopped=!!data.raceStopped;
          return;
        }
        const now=Date.now();
        // Desde cuándo esta página ve la sesión en directo: los pit ins de antes
        // solo se conocen por el historial (_enLoadQualityHistory).
        if(!EnSession._liveSince)EnSession._liveSince=now;
        // Dorsal saneado antes de que llegue a ningún render (ver _safeDorsal).
        (data.equipos||[]).forEach(e=>{if(e.dorsal!=null)e.dorsal=_safeDorsal(e.dorsal);});
        if(Array.isArray(data.pitEvents))data.pitEvents.forEach(ev=>{if(ev&&ev.dorsal!=null)ev.dorsal=_safeDorsal(ev.dorsal);});
        (data.equipos||[]).forEach(e=>{
          const prev=EnSession.data.equipos.find(p=>p.dorsal===e.dorsal);
          if(prev&&prev.lastLap!==e.lastLap)e._lapStart=now;
          else if(prev)e._lapStart=prev._lapStart;
          else e._lapStart=now;
          // En live updates el servidor envía solo las últimas 10 vueltas —
          // preservar el historial completo que ya teníamos y añadir SOLO las
          // nuevas. Merge por contador (lapHistoryTotal): ver _enMergeLapHistory.
          if(!data._isHistory&&prev){
            const merged=_enMergeLapHistory(prev.lapHistory, prev._lapHistoryTotal, e.lapHistory, e.lapHistoryTotal);
            if(merged!==null){
              e.lapHistory=merged;
            } else if((prev.lapHistory||[]).length>(e.lapHistory||[]).length){
              // Fallback para un logger antiguo sin lapHistoryTotal: dedup por
              // valor (impreciso — descarta vueltas nuevas con tiempo repetido).
              const prevH=prev.lapHistory;
              const newLaps=(e.lapHistory||[]).filter(t=>!prevH.some(h=>Math.abs(h-t)<0.05));
              e.lapHistory=newLaps.length>0?[...prevH,...newLaps]:prevH;
            }
          }
          // Contador del servidor ya procesado — base del próximo merge
          if(e.lapHistoryTotal!=null)e._lapHistoryTotal=e.lapHistoryTotal;
          else if(prev)e._lapHistoryTotal=prev._lapHistoryTotal;
        });
        EnSession.data.equipos=data.equipos||[];
        // Rebufo: alimentar los pases por meta nuevos (lastLapAt). Un snapshot
        // del logger es una sesión (re)abierta → empezar de cero.
        if(data._isHistory)window.EnTraffic?.reset();
        window.EnTraffic?.ingest(EnSession.data.equipos);
        EnSession.data.leaderLap=data.leaderLap||0;
        EnSession.data.sessionMode=data.sessionMode||'';
        // colMap: qué columnas manda Apex en esta sesión. Una reconexión manda
        // un colMap vacío (se conserva el anterior); un cambio de sesión manda
        // el grid completo nuevo (sustituye entero, ver EnColumns.mergeColMap).
        EnSession.colMapSeen = EnColumns.mergeColMap(EnSession.colMapSeen, data.colMap);
        EnSession.data.colMap = EnSession.colMapSeen;

        // ¿Nuestro conteo de vueltas es un total o solo un mínimo? Vía logger el
        // snapshot inicial trae el historial completo desde la BD (_isHistory),
        // así que es un total. Directo a Apex, si al conectar los karts ya están
        // rodando, solo veremos las vueltas de aquí en adelante: es un suelo.
        // Se evalúa una vez por sesión; _enClearRaceState lo deja indefinido.
        if(data._isHistory)EnSession._toursCompleto=true;
        if(EnSession._toursSuelo===undefined&&!EnSession._toursCompleto){
          EnSession._toursSuelo=(data.equipos||[]).some(e=>e.lastLap);
        }
        // Sigue el estado de ESTA sesión: la parrilla nueva trae false y baja el
        // finished de la clasificación anterior (si no, el guardado salía como
        // carrera terminada y no se ofrecía reanudar).
        if(data.sessionFinished!==undefined)EnSession._finished=!!data.sessionFinished;

        // ── Salida oficial (com|): ancla del arranque de carrera ──────────────
        // Llega vía data.raceStart en ambos modos (directo y logger). Reancla el
        // PRIMER stint (aún sin paradas y sin congelar) al instante real de la
        // verde, corrigiendo el arranque a Date.now() de una conexión tardía.
        // Tras el primer pit out, stintStart pertenece al stint vigente → no se toca.
        if(data.raceStart&&data.raceStart.at){
          // Un logger sin el huso del circuito (Portugal/Canarias) la manda una
          // hora desplazada: se corrige aquí con la hora de pared del tablón.
          if(window.ApexProtocol&&ApexProtocol.correctRaceStart)
            data.raceStart=ApexProtocol.correctRaceStart(data.raceStart,ApexProtocol.timeZoneFor(cfg?.slug),Date.now());
          EnSession.raceStart=data.raceStart;
          if(EnSession.stintHistory.length===0&&_enMyStops()===0&&!EnSession.stintFrozen&&
             (!EnSession.stintStart||Math.abs(EnSession.stintStart-data.raceStart.at)>1000)){
            EnSession.stintStart=data.raceStart.at;
          }
        }

        // ── Bandera del panel / carrera detenida (roja) ───────────────────────
        // El cartel visible lo pinta el intervalo del reloj (cada 1s) leyendo
        // EnSession.raceStopped/flag. raceEvents es el histórico de la sesión.
        if(data.flag!==undefined)EnSession.flag=data.flag;
        if(data.raceStopped!==undefined)EnSession.raceStopped=!!data.raceStopped;
        if(Array.isArray(data.raceEvents))EnSession.raceEvents=data.raceEvents;

        // ── Parada obligatoria oficial (crono de pit otr) ─────────────────────
        // Apex da la duración exacta de parada (mandatoryPitSec = moda de las
        // paradas observadas). Si el usuario no la ha fijado a mano, se auto-rellena
        // EnBox.pitDuration — la usa la fórmula de deuda de paradas. Solo en los
        // circuitos donde otr es cronómetro de PIT (otrIsPit).
        EnSession._otrIsPit=!!data.otrIsPit;
        if(data.mandatoryPitSec&&data.mandatoryPitSec>=20&&!EnBox._pitDurUserSet
           &&data.mandatoryPitSec!==EnBox.pitDuration){
          EnBox.pitDuration=data.mandatoryPitSec;
          EnSession._pitDurAuto=data.mandatoryPitSec;
        }

        // ── Countdown desde logger (no llega por protocolo Apex bruto) ─────────
        if(data.countdown!=null&&window.ApexClock){
          const mode=data.countdownMode||(data.countdown>0?'countdown':'count');
          if(data.countdown!==EnSession._lastCountdown){
            EnSession._lastCountdown=data.countdown;
            const age=data.countdownTs?Math.max(0,Date.now()-data.countdownTs):0;
            const adjusted=mode==='countdown'?Math.max(0,data.countdown-age):data.countdown+age;
            window.ApexClock.sync(adjusted,mode);
          }
        }

        // ── Reconstrucción de estado desde snapshot histórico del logger ──────
        // Cuando conectamos tarde, el logger envía _isHistory:true + pitEvents[]
        // que permiten reconstruir cola FIFO, pitCounts y rivalPitOut.
        if(data._isHistory && Array.isArray(data.pitEvents) && !EnBox.queueInited){
          try{
            const boxPos=EnBox.config.positions||4;
            // Inicializar cola con karts desconocidos (reserva inicial)
            EnBox.grid=_enBoxNew(now);
            // Reproducir eventos de pit en orden cronológico
            data.pitEvents.forEach(ev=>{
              if(!EnBox.swapped)EnBox.swapped={};
              // Parada = intercambio en el pit in (la reserva no crece). Ver boxOnPitEvent.
              // En el historial no hay estado "en pista": un si de la misma dorsal más de
              // 30s después del anterior es otra parada (el so de la previa no se grabó).
              if(ev.event==='in'){
                const lastIn=EnBox._lastInAt?.[ev.dorsal];
                if(lastIn&&ev.time-lastIn>30000)
                  EnBox.grid=EnBoxModel.gridOnPitEvent(EnBox.grid, EnBox.swapped, {dorsal:ev.dorsal, kind:'track'});
                (EnBox._lastInAt=EnBox._lastInAt||{})[ev.dorsal]=ev.time;
              }
              EnBox.grid=EnBoxModel.gridOnPitEvent(EnBox.grid, EnBox.swapped,
                {dorsal:ev.dorsal, kind:ev.event, quality:'unknown', time:ev.time});
              if(ev.event==='in'){
                if(!EnSession.pitCounts[ev.dorsal])EnSession.pitCounts[ev.dorsal]=0;
                EnSession.pitCounts[ev.dorsal]++;
                EnSession.rivalPitOut[ev.dorsal]=null;
              } else if(ev.event==='out'){
                EnSession.rivalPitOut[ev.dorsal]=ev.time;
              }
            });
            // Calidad de cada kart que sigue en la cola = la del stint en que lo llevó
            // su equipo: las vueltas entre su pit-out anterior y el pit-in en que lo
            // dejó (lapIdx de cada parada, lo manda el logger). NO el snapshot actual:
            // sus últimas vueltas son del kart NUEVO (9 de 13 mal en la 7H de Los
            // Santos). Sin lapIdx (logger antiguo) se queda 'unknown'.
            if(Array.isArray(data.equipos)&&data.equipos.length>0){
              const snapAvg=_enTrackAvgLive(data.equipos);
              Object.values(EnBox.grid.items).forEach(k=>{
                if(k.quality!=='unknown'||!k.dorsal||k.dorsal==='?')return;
                const snap=data.equipos.find(e=>e.dorsal?.toString()===k.dorsal?.toString());
                if(!snap)return;
                if(snap.name)k.name=snap.name;
                k.team=snap.teamName||snap.name||null; // el piloto de entonces no se conoce
                const evs=data.pitEvents.filter(ev=>String(ev.dorsal)===String(k.dorsal));
                const pin=evs.find(ev=>ev.event==='in'&&ev.time===k.time);
                if(!pin||typeof pin.lapIdx!=='number')return;
                const pout=evs.filter(ev=>ev.event==='out'&&ev.time<pin.time).pop();
                const from=pout?pout.lapIdx:0;
                if(typeof from!=='number')return;
                const tramo=(snap.lapHistory||[]).slice(from, pin.lapIdx);
                k.stintBest=EnBoxModel.stintBest(tramo);
                const q=_enQualityOfLaps(snap, tramo, snapAvg);
                if(q)k.quality=q;
              });
            }
            // El historial ya aplicó las paradas en curso: el primer tick en directo
            // parte de este estado, para no volver a contar un si/so que ya se replicó.
            if(!EnSession.data._prevPitState)EnSession.data._prevPitState={};
            (data.equipos||[]).forEach(e=>{if(e.dorsal)EnSession.data._prevPitState[e.dorsal]=e.pitState||null;});
            _enBoxSync();
            EnBox.queueInited=true;
          }catch(e){}
        }

        // Cargar ratings del snapshot del logger (cross-device, sin fetch adicional)
        if(data._isHistory && data.pilotRatings && Array.isArray(data.pilotRatings)){
          const map=_enRatingsMap(data.pilotRatings);
          if(Object.keys(map).length) _enPilotRatings=map;
        }

        // Reconstruir stintStartIdx desde stintLapCount del snapshot del logger
        // stintLapCount = vueltas completadas por el kart actual desde el último pit out
        if(data._isHistory){
          (data.equipos||[]).forEach(e=>{
            if(!e.dorsal||e.stintLapCount===undefined)return;
            if(!EnSession.kartAutoState[e.dorsal])
              EnSession.kartAutoState[e.dorsal]={quality:null,badCount:0,stintStartIdx:0};
            const st=EnSession.kartAutoState[e.dorsal];
            st.stintStartIdx=Math.max(0,(e.lapHistory||[]).length-e.stintLapCount);
            // Kart nuevo desde aquí: nada de lo evaluado antes (sobre el historial
            // entero) puede seguir valiendo vía la histéresis de "bueno".
            st.quality=null; st.badCount=0; st.lastEvalKey=null; st.prePitQuality=null;
          });
        }
        // Normas de calidad de kart desde el historial grabado: conectando tarde
        // (o tras recargar) no se habían visto pit ins en vivo y todo salía neutro.
        if(data._isHistory)_enLoadQualityHistory(EnSession._liveSince||now);

        // Conectar tarde con paradas ya hechas (otro dispositivo, estado borrado):
        // mi stint arranca en mi último pit-out conocido, no en la salida de carrera.
        if(!EnSession.stintStart&&!EnSession.stintFrozen&&EnSession.stintHistory.length===0&&_enMyStops()>0){
          const po=EnSession.rivalPitOut[String(cfg.myDorsal)];
          if(typeof po==='number')EnSession.stintStart=po;
        }

        // ── Tracking blindado: un error aquí NUNCA debe congelar el dashboard ──
        try{
        // Trackear pit out de todos los karts para estimar stint restante
        // + gestionar cola del box
        const trackAvgNow=_enTrackAvgLive(EnSession.data.equipos);
        if(!EnBox.queueInited){
          const boxPos=EnBox.config.positions||4;
          _enBoxSet(_enBoxNew(now));
          EnBox.queueInited=true;
        }
        if(!EnSession.data._prevPitState)EnSession.data._prevPitState={};
        EnSession.data.equipos.forEach(e=>{
          const prev=EnSession.data._prevPitState[e.dorsal];
          // Parada = INTERCAMBIO, hecho en el pit in: el equipo se lleva un kart de la
          // zona accesible y deja el suyo al final → la reserva mantiene su tamaño
          // (una ola de 15 paradas ya no la dispara). El so solo intercambia si no se
          // vio el si de esa parada. Ver EnBoxModel.boxOnPitEvent.
          if(!EnBox.swapped)EnBox.swapped={}; // defensivo: en-state.js cacheado de una versión previa
          if(!EnBox.pending)EnBox.pending={};
          const boxEv=(e.pitState==='in'&&prev!=='in')?'in':(e.pitState==='out'&&prev!=='out')?'out'
            :(!e.pit&&!e.pitState&&EnBox.swapped[e.dorsal])?'track':null;
          if(boxEv){
            // Vueltas del stint que deja el kart: se leen ANTES de la calidad, que en
            // la transición a 'out' corre stintStartIdx al kart nuevo.
            const st0=EnSession.kartAutoState[e.dorsal];
            const stLaps=(e.lapHistory||[]).slice(Math.min(st0?.stintStartIdx||0,(e.lapHistory||[]).length));
            let q=_enEffectiveQuality(e.dorsal, e, trackAvgNow)||'unknown';
            if(boxEv==='in')q=_enRejectionAtPitIn(e, q, now)||q;
            _enBoxSet(EnBoxModel.gridOnPitEvent(_enBoxGrid(), EnBox.swapped,
              {dorsal:e.dorsal, kind:boxEv, quality:q, name:e.name, time:now, lapIdx:(e.lapHistory||[]).length,
               team:e.teamName||e.name||null, pilot:e.driver||null, stintBest:EnBoxModel.stintBest(stLaps)},
              EnBox.pending));
          }
          // Inferencia por ritmo (batería/columnas): cuando el kart NUEVO del rival ya
          // tiene calidad, se corrige de quién se restó en su intercambio. Solo con la
          // calidad automática (el override manual del dorsal puede ser del kart viejo)
          // y solo si la máquina de stint reinició en la salida (stintStartIdx ≥ vueltas
          // al intercambio): si Apex se saltó el so, la calidad sigue siendo la del kart
          // viejo y se deja la resta uniforme.
          const pend=EnBox.pending[e.dorsal];
          if(pend&&!e.pit&&!e.pitState){
            const st=EnSession.kartAutoState[e.dorsal];
            if(st&&pend.lapIdx!=null&&st.stintStartIdx>=pend.lapIdx){
              const obs=_enAutoKartQuality(e, trackAvgNow);
              if(obs)_enBoxSet(EnBoxModel.gridResolve(_enBoxGrid(), EnBox.pending, e.dorsal, obs));
            }
          }
          // Pit IN: contadores y anclas
          if(e.pitState==='in'&&prev!=='in'){
            if(!EnSession.pitCounts[e.dorsal])EnSession.pitCounts[e.dorsal]=0;
            EnSession.pitCounts[e.dorsal]++;
            // Guardar timestamp del último pase por meta antes del pit in
            if(EnSession.linePasses[e.dorsal])
              EnSession.pitInLastPass[e.dorsal]=EnSession.linePasses[e.dorsal];
            // Ancla del túnel de salida: mi pit-in real (deja de proyectar "si parara ahora")
            if(window.AppState?.config?.myDorsal===e.dorsal)EnSession.myPitInAt=now;
          }
          if(e.pitState==='out'&&prev!=='out'){
            if(window.AppState?.config?.myDorsal===e.dorsal)EnSession.myPitInAt=null;
          }
          // Pit OUT: iniciar calibración de offset pit exit → meta
          if(e.pitState==='out'&&prev!=='out'){
            EnSession.pitOutPending[e.dorsal]=now;
          }
          // Pase por meta (lapFlash) → registrar timestamp + completar calibración + coste real de parada
          if(e.lapFlash&&!e.pit){
            EnSession.linePasses[e.dorsal]=now;
            if(EnSession.pitOutPending[e.dorsal]){
              const offset=(now-EnSession.pitOutPending[e.dorsal])/1000;
              if(offset>3&&offset<300)EnSession.pitOutCalibration.push(offset);
              if(EnSession.pitOutCalibration.length>20)EnSession.pitOutCalibration.shift();
              if(EnSession.pitOutCalibration.length>=2){
                const avg=EnSession.pitOutCalibration.reduce((a,b)=>a+b,0)/EnSession.pitOutCalibration.length;
                const slug=window.AppState?.config?.slug;
                if(slug){
                  const key=window.CircuitDB.pitOffsetKey(slug,window.AppState?.config?.trackDirection);
                  const prev=parseFloat(localStorage.getItem(key));
                  const n=EnSession.pitOutCalibration.length;
                  // Guarda de sanidad: si ya había un offset guardado y el nuevo promedio
                  // se desvía mucho con pocas muestras, no lo pisamos todavía — puede ser
                  // una salida de pit atípica (tráfico, contaminación de una demo/prueba).
                  // Con suficientes observaciones nuevas (n>=5) sí se acepta el cambio,
                  // por si el circuito realmente cambió.
                  const divergeMuch=!isNaN(prev)&&Math.abs(avg-prev)>Math.max(3,prev*0.5);
                  if(!divergeMuch||n>=5)localStorage.setItem(key,avg.toFixed(2));
                }
              }
              delete EnSession.pitOutPending[e.dorsal];
              // Coste real = tiempo desde último |*| antes del pit in hasta este |*| post pit out
              if(EnSession.pitInLastPass[e.dorsal]){
                const realCost=(now-EnSession.pitInLastPass[e.dorsal])/1000;
                if(realCost>=EnBox.pitDuration*0.8&&realCost<600){
                  if(!EnSession.pitCosts[e.dorsal])EnSession.pitCosts[e.dorsal]=[];
                  EnSession.pitCosts[e.dorsal].push(realCost);
                }
                delete EnSession.pitInLastPass[e.dorsal];
              }
            }
          }
          EnSession.data._prevPitState[e.dorsal]=e.pitState||null;

          // Stint timer tracking
          // Solo salidas OBSERVADAS; el 1er stint se ancla a la carrera en _enRivalStintStart
          EnBoxModel.trackRivalPitOut(EnSession.rivalPitOut, e, now);
        });

        // Detectar pit IN → guardar stint actual
        const myD=cfg.myDorsal;
        const myK=EnSession.data.equipos.find(e=>e.dorsal===myD);
        _enCheckReconcile(myK);
        // Máquina de estados del timer de mi stint (congelar/descongelar por pit in/out).
        // Aislada en en-stint-machine.js para tener test — incluye el fallback anti-congelación
        // cuando Apex salta 'in'→null sin muestrear 'out'. Ver [[project-stintpro-stint-timer]].
        EnStintMachine.updateMyStintState(myK, EnSession, Date.now(), {
          onPitIn:()=>{
            // Guardar stint actual en historial (efecto que necesita cfg/pilotos/vueltas)
            const pilotos=cfg?.pilotos||[];
            const stintMs=EnSession.stintFrozen?EnSession.stintFrozen:(EnSession.stintStart?(Date.now()-EnSession.stintStart):0);
            const stintLaps=_enStintLaps(myK);
            const pilotName=pilotos[EnSession.currentPilot]?.name||`Piloto ${EnSession.currentPilot+1}`;
            if(stintMs>5000){
              EnSession.stintHistory.push({
                pilot:pilotName,
                pilotIdx:EnSession.currentPilot,
                durationMs:stintMs,
                laps:stintLaps,
                lapTimes:[...EnSession.stintLapTimes],
                avg:_enAvg5(myK.lapHistory),
                best:EnSession.stintBestLap,
                posIn:EnSession.posIn,
                posOut:myK.pos,
                endTime:new Date().toLocaleTimeString('es-ES',{hour:'2-digit',minute:'2-digit'}),
              });
            }
          },
          onSave:_enSaveRaceState,
          // Si Apex ya dice quién va (tiempo oficial [h:mm]), no se pregunta.
          onPitOut:()=>setTimeout(()=>{if(!_enPilotFromApex())_enShowPilotSelect(true);},500),
        });
        _enPilotFromApex(true);
        if(typeof _enAutoApexTeam==='function')_enAutoApexTeam();
        if(typeof _enAutoRecoverStints==='function')_enAutoRecoverStints();

        // Trackear mejor vuelta del stint y posición
        if(myK&&myK.lastLap&&!myK.pit){
          // Arrancar stint si conectamos en mitad de carrera (sin pit OUT previo ni countdown)
          if(!EnSession.stintStart&&!EnSession.stintFrozen)EnSession.stintStart=Date.now();
          if(myK.lastLap!==EnSession.data._lastMyLap){
            EnSession.stintLapTimes.push(myK.lastLap);
            EnSession.data._lastMyLap=myK.lastLap;
          }
          if(!EnSession.stintBestLap||myK.lastLap<EnSession.stintBestLap)EnSession.stintBestLap=myK.lastLap;
          if(!EnSession.posIn)EnSession.posIn=myK.pos;
        }
        }catch(err){console.error('[StintPro] Error en tracking (render continúa):',err);}

        _enScheduleRender();
      },
      (status,msg)=>console.log('[Apex]',status,msg),
      (comment)=>console.log('[Apex]',comment),
      cfg.port||7913,
      (title)=>{
        if(!title)return;
        cfg.name=title;
        const el=document.querySelector('.sp-session');
        if(el)el.childNodes[0].textContent=title+' ';
      },
      // Sanción o aviso de dirección de carrera. La atribución (¿es de mi
      // dorsal?) y el anti-duplicado viven en en-messages.js, con test.
      (msg)=>{
        if(!window.EnMessages)return;
        if(EnMessages.ingestMessage(EnSession, msg, window.AppState?.config?.myDorsal, msg.ts)){_enUpdateOrgBanner();_enScheduleRender();}
      },
      ()=>{ try{ _enOnNewSession(); }catch(err){ console.error('[StintPro] Error en sesión nueva:',err); } }
    );
  }
};

function _enInjectSetupBtn() {
  const nav = document.getElementById('sp-topnav');
  if (!nav || nav.querySelector('.sp-nav-setup')) return;
  const btn = document.createElement('button');
  btn.className = 'sp-nav-btn sp-nav-setup';
  btn.style.cssText = 'color:#F5A623;border-color:#F5A623;';
  btn.textContent = '← Setup';
  btn.onclick = () => window._enGoBack();
  nav.appendChild(btn);
}

// El selector de columnas vive en la barra superior, junto a Setup. Conserva el
// id 'en-col-bar' porque _enSetTab lo oculta fuera de Clasificación, y arrastra
// consigo el contenedor del panel para que este se despliegue bajo el botón.
function _enInjectColumnsBtn() {
  const nav = document.getElementById('sp-topnav');
  if (!nav || document.getElementById('en-col-bar')) return;
  const bar = document.createElement('div');
  bar.id = 'en-col-bar';
  bar.className = 'en-col-bar';
  bar.innerHTML =
    '<button class="sp-nav-btn en-col-btn" onclick="_enToggleColumnPanel()" ' +
    'title="Elegir qué columnas se ven">⚙ Columnas</button>' +
    '<div id="en-col-panel-wrap"></div>';
  nav.appendChild(bar);
}

window._enGoBack=function(){
  // Carrera en marcha: confirmar y conservar el guardado (el setup ofrecerá
  // "Reanudar carrera"). Solo se borra si la carrera ya terminó.
  const cfgNow=window.AppState?.config;
  const live=!EnSession._finished&&!cfgNow?.simMode&&(EnSession.stintStart||EnSession.stintHistory.length);
  if(live){
    if(!window.confirm('¿Volver al setup? La carrera queda guardada y podrás reanudarla desde allí.'))return;
    _enSaveRaceState();
  } else {
    _enClearRaceState();
  }
  document.querySelector('.sp-nav-setup')?.remove();
  document.getElementById('en-racecfg-btn')?.remove();
  document.getElementById('en-col-bar')?.remove();   // vive en la barra superior
  document.getElementById('en-reconcile-banner')?.remove();
  if(!window.AppState?.config?.simMode)ApexConnector.disconnect();
  if(window.ApexClock)window.ApexClock.reset();
  if(_enTimer)clearTimeout(_enTimer);
  if(_enClockTimer){clearInterval(_enClockTimer);_enClockTimer=null;}
  if(_enSimTimer){clearInterval(_enSimTimer);_enSimTimer=null;}
  if(_enBarTimer){clearInterval(_enBarTimer);_enBarTimer=null;}
  _enStopAdvRaf();
  if(typeof _enStopTrackRaf==='function')_enStopTrackRaf();
  EnSession.data={equipos:[],leaderLap:0,_stintStartTours:null,_myWasOut:false,_myWasIn:false};
  EnSession.colMapSeen = {};
  EnSession._toursCompleto = false;   // ¿el historial de vueltas viene entero del logger?
  EnSession._toursSuelo = undefined;  // sin evaluar hasta el primer snapshot de la sesión
  EnSession.lastTrackAvg=null;
  EnSession.stintStart=null;
  EnSession.stintFrozen=null;
  EnSession._myPitInDetected=false;
  EnUi.tab='grid';
  EnSession.currentPilot=0;
  EnSession.stintHistory=[];
  EnSession.kartAutoState={};
  EnSession._liveSince=null; EnSession._qualityHistSid=null; EnSession._sessData=null;
  EnUi.kartQuality={};
  EnUi.pinned=null;
  EnSession.posIn=null;
  EnSession.stintBestLap=null;
  EnUi.excludedFromAvg={};
  EnUi.excludedCategories={};
  EnBox.config={type:'line',positions:4,columns:2};
  EnSession.rivalPitOut={};
  EnBox.pilotMinTime=0;
  EnBox.totalStops=0;
  EnBox.queue=[];
  EnBox.grid=null;
  EnBox.queueInited=false;
  EnBox.swapped={};
  EnBox.pending={};
  EnSession.pitCosts={};
  EnSession.pitCounts={};
  EnBox.stratConfigured=false;
  EnSession.stintLapTimes=[];
  EnUi.sortMode='pos';
  EnSession.linePasses={};
  EnSession.pitOutCalibration=[];
  EnSession.pitOutPending={};
  EnSession.pitInLastPass={};
  EnSession._finished=false;
  EnSession.messages=[];
  EnSession.msgUnread={mias:false,otras:false,general:false};
  EnSession._reconcilePending=false;
  EnSession._lastPersist=null;
  EnSession._archivedStints=null;
  document.getElementById('en-newsession-banner')?.remove();
  _enAiEngineer.lastBulletin=null;
  _enAiEngineer.lastBulletinAt=null;
  _enAiEngineer.fetching=false;
  _enAiEngineer.lastError=null;
  _enAiEngineer.lastAnswer=null;
  _enAiEngineer.queryFetching=false;
  _enAiEngineer.queryError=null;
  if(typeof _enAiAlerts!=='undefined'){
    _enAiAlerts.log=[];
    _enAiAlerts.fetching=false;
    _enAiAlerts.cooldowns={};
    _enAiAlerts.trackAvgHistory=[];
    _enAiAlerts.gapHistory={};
    _enClearAlertBlink();
  }
  // Cachés de historial/ratings están keyeadas al slug del circuito actual y solo se
  // recargan cuando están en null/vacías (ver en-grid.js) — sin resetear aquí, la
  // siguiente carrera (circuito distinto) hereda los datos del circuito anterior.
  _enPilotHistory=null;
  _enPilotHistoryFetching=false;
  _enPilotRatings={};
  _enPilotRatingsFetching=false;
  document.getElementById('screen-dash').classList.remove('active','modo-endurance');
  document.getElementById('screen-setup').classList.add('active');
  if(typeof renderSetup==='function')renderSetup();
};

// ── Piloto en pista según Apex ([h:mm] oficial) ──────────────────────────
// Apex cambia el nombre del piloto DURANTE la parada (153 de 158 relevos de la
// 7H de Los Santos), así que al salir del box ya sabe quién va. Si ese nombre
// encaja con un piloto del setup, se elige solo. Va DESPUÉS de cerrar el stint
// en el pit in, para que el stint saliente quede a nombre del piloto anterior.
// onlyIfChanged: en cada refresco solo actúa si Apex CAMBIA de piloto, para
// no pisar una corrección manual. Devuelve true si Apex identifica al piloto.
function _enPilotFromApex(onlyIfChanged){
  const cfg=window.AppState?.config;
  const myK=(EnSession.data.equipos||[]).find(e=>EnBoxModel.isMine(e,cfg?.myDorsal));
  const drv=myK?.driver||null;
  if(onlyIfChanged&&drv===EnSession._apexDriver)return false;
  EnSession._apexDriver=drv;
  if(!drv||!cfg||!window.EnDriverTime)return false;
  if(!Array.isArray(cfg.pilotos))cfg.pilotos=[];
  // Si el nombre de Apex no está en el setup se adopta (todos los pilotos que
  // Apex ya conoce del equipo, para que el resumen por piloto salga completo):
  // los huecos de relleno sin stints a su nombre se ocupan primero.
  const used=new Set((EnSession.stintHistory||[]).map(s=>s.pilotIdx));
  const before=JSON.stringify(cfg.pilotos);
  const idx=window.EnDriverTime.adoptPilot(drv,cfg.pilotos,used);
  if(idx>=0)used.add(idx);
  (myK.drivers||[]).forEach(d=>{ const i=window.EnDriverTime.adoptPilot(d.name,cfg.pilotos,used); if(i>=0)used.add(i); });
  if(idx<0)return false;
  EnSession.currentPilot=idx;
  if(JSON.stringify(cfg.pilotos)!==before&&typeof _enSaveRaceState==='function'){try{_enSaveRaceState();}catch(e){}}
  return true;
}

// ── Datos de la sesión del logger (vueltas con piloto + paradas) ─────────────
// Compartido por las normas de calidad y la ficha de equipo. Caché por edad:
// /api/laps de una 25H pesa ~2 MB, no se pide en cada clic. Sin logger
// (directo a Apex, replay, simulación) devuelve null.
async function _enLoggerSessionData(maxAgeMs){
  const cfg=window.AppState?.config;
  if(!cfg||cfg.simMode||cfg.slug==='replay')return null;
  if(typeof Logger==='undefined'||!Logger._serverUrl||window.ApexConnector!==Logger)return null;
  const c=EnSession._sessData;
  if(c&&Date.now()-c.at<(maxAgeMs||0))return c;
  if(EnSession._sessDataPending)return EnSession._sessDataPending;
  EnSession._sessDataPending=(async()=>{
    const headers=await Logger._authHeaders();
    const get=async p=>{const r=await fetch(Logger._serverUrl+p,{headers});if(!r.ok)throw new Error('HTTP '+r.status);return r.json();};
    const status=await get('/api/status');
    const sid=(status.circuits||[]).find(x=>x.slug===cfg.slug)?.sessionId;
    if(!sid)return null;
    const [laps,pits]=await Promise.all([get('/api/laps/'+sid),get('/api/pits/'+sid)]);
    return (EnSession._sessData={sid, at:Date.now(), laps, pits});
  })();
  try{ return await EnSession._sessDataPending; }
  finally{ EnSession._sessDataPending=null; }
}

// ── Normas de calidad desde el historial del logger ─────────────────────────
// Una vez por sesión del logger: con sus vueltas (con piloto) y paradas se
// reconstruyen las normas de equipo/piloto de los stints cerrados ANTES de
// conectar (los posteriores ya los apunta _enTrackKartStint en vivo). Fallo de
// red: se reintenta en el próximo snapshot histórico.
async function _enLoadQualityHistory(connectedAt){
  try{
    // Ya sembradas en esta sesión (una sesión nueva lo pone a null): no volver a
    // bajar 2 MB en cada reconexión.
    if(!window.EnQualityHistory||EnSession._qualityHistBusy||EnSession._qualityHistSid)return;
    EnSession._qualityHistBusy=true;
    const sd=await _enLoggerSessionData(0);
    if(!sd||EnSession._qualityHistSid===sd.sid)return;
    const {sid,laps,pits}=sd;
    const seed=EnQualityHistory.rebuild(laps,pits,{cleanLaps:_enCleanLaps,canon:_enCanonName,minLaps:_EN_NORM_MIN_LAPS,before:connectedAt});
    let n=0;
    for(const d in seed){
      if(!seed[d].stintNorms.length)continue;
      if(!EnSession.kartAutoState[d])EnSession.kartAutoState[d]={quality:null,badCount:0,stintStartIdx:0};
      EnQualityHistory.mergeInto(EnSession.kartAutoState[d],seed[d]);
      n+=seed[d].stints;
    }
    EnSession._qualityHistSid=sid;
    console.log(`[StintPro] Calidad: ${n} stints del historial como norma (sesión ${sid})`);
    if(typeof _enRender==='function')_enRender();
  }catch(e){
    console.error('[StintPro] Normas de calidad desde el historial:',e);
  }finally{
    EnSession._qualityHistBusy=false;
  }
}
