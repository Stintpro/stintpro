// ── en-team.js — fragmento de endurance.js ──
// ── Edición de stints ────────────────────────────────────────────────────
function _enDeleteStint(idx){
  if(idx<0||idx>=EnSession.stintHistory.length)return;
  const s=EnSession.stintHistory[idx];
  let overlay=document.getElementById('en-pilot-overlay');
  if(overlay)overlay.remove();
  overlay=document.createElement('div');
  overlay.id='en-pilot-overlay';
  overlay.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,0.7);display:flex;align-items:center;justify-content:center;z-index:999;';
  overlay.innerHTML=`
    <div class="sp-modal" style="border-radius:12px;padding:24px;max-width:320px;width:90%;text-align:center">
      <div style="font-size:14.5px;font-weight:500;color:var(--text-1);margin-bottom:8px;font-family:sans-serif">🗑 Borrar stint #${idx+1}</div>
      <div style="font-size:11.5px;color:var(--text-2);margin-bottom:6px;font-family:sans-serif">${_esc(s.pilot)} · ${_enFmtStint(s.durationMs)}</div>
      <div style="font-size:11.5px;color:#ef4444;margin-bottom:18px;font-family:sans-serif">Esta acción no se puede deshacer</div>
      <div style="display:flex;gap:8px">
        <button onclick="_enDismissOverlay()" style="flex:1;padding:8px;border-radius:6px;border:0.5px solid #2a2b2e;background:transparent;color:var(--text-3);font-size:11.5px;cursor:pointer;font-family:sans-serif">Cancelar</button>
        <button onclick="_enConfirmDeleteStint(${idx})" style="flex:1;padding:8px;border-radius:6px;border:0.5px solid #ef4444;background:#ef444418;color:#ef4444;font-size:11.5px;cursor:pointer;font-family:sans-serif">Borrar</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
}

function _enConfirmDeleteStint(idx){
  if(idx>=0&&idx<EnSession.stintHistory.length){
    EnSession.stintHistory.splice(idx,1);
  }
  _enDismissOverlay();
  _enRender();
  _enSaveRaceState();
}

function _enStintDetail(idx){
  if(idx<0||idx>=EnSession.stintHistory.length)return;
  const s=EnSession.stintHistory[idx];
  const laps=s.lapTimes||[];
  const best=laps.length?Math.min(...laps):s.best;
  const avg=laps.length?laps.reduce((a,b)=>a+b,0)/laps.length:null;
  const avg5=laps.length>=5?laps.slice(-5).reduce((a,b)=>a+b,0)/5:avg;
  const cons=laps.length>=3?Math.max(...laps.slice(-5))-Math.min(...laps.slice(-5)):null;

  let overlay=document.getElementById('en-pilot-overlay');
  if(overlay)overlay.remove();
  overlay=document.createElement('div');
  overlay.id='en-pilot-overlay';
  overlay.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,0.75);display:flex;align-items:center;justify-content:center;z-index:999;';

  let lapRows='';
  laps.forEach((l,i)=>{
    const isBest=l===best;
    const col=isBest?'#22c55e':avg&&l>avg+1?'#ef4444':avg&&l<avg-0.3?'#60a5fa':'#9ca3af';
    lapRows+=`<div style="display:flex;justify-content:space-between;padding:3px 8px;border-radius:4px;background:${isBest?'#22c55e11':'transparent'}">
      <span style="font-size:11.5px;color:var(--text-3)">${i+1}</span>
      <span style="font-size:11.5px;color:${col};font-family:monospace;font-weight:${isBest?'600':'400'}">${_enFmt(l)}${isBest?' ★':''}</span>
    </div>`;
  });

  const posIn=s.posIn||'—';
  const posOut=s.posOut||'—';
  const posChange=s.posIn&&s.posOut?s.posIn-s.posOut:0;
  const posStr=posChange>0?`<span style="color:#22c55e">↑${posChange}</span>`:posChange<0?`<span style="color:#ef4444">↓${Math.abs(posChange)}</span>`:'<span style="color:var(--text-3)">=</span>';

  overlay.innerHTML=`
    <div class="sp-modal" style="border-radius:12px;padding:24px;max-width:400px;width:95%;max-height:85vh;overflow-y:auto">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
        <div>
          <div style="font-size:14.5px;font-weight:600;color:var(--text-1);font-family:sans-serif">📊 Stint #${idx+1}</div>
          <div style="font-size:11.5px;color:#F5A623;font-family:sans-serif;margin-top:2px">${_esc(s.pilot)}</div>
        </div>
        <button onclick="_enDismissOverlay()" style="background:none;border:none;color:var(--text-3);font-size:18px;cursor:pointer;padding:4px">✕</button>
      </div>

      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:14px">
        <div style="background:#0e0f11;border-radius:8px;padding:10px;text-align:center">
          <div style="font-size:11.5px;color:var(--text-3);text-transform:uppercase;margin-bottom:3px">Duración</div>
          <div style="font-size:14.5px;font-weight:500;color:var(--text-1);font-family:monospace">${_enFmtStint(s.durationMs)}</div>
        </div>
        <div style="background:#0e0f11;border-radius:8px;padding:10px;text-align:center">
          <div style="font-size:11.5px;color:var(--text-3);text-transform:uppercase;margin-bottom:3px">Posición</div>
          <div style="font-size:14.5px;font-weight:500;color:var(--text-1);font-family:monospace">P${posIn}→P${posOut} ${posStr}</div>
        </div>
        <div style="background:#0e0f11;border-radius:8px;padding:10px;text-align:center">
          <div style="font-size:11.5px;color:var(--text-3);text-transform:uppercase;margin-bottom:3px">Vueltas</div>
          <div style="font-size:14.5px;font-weight:500;color:#F5A623;font-family:monospace">${laps.length}</div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:14px">
        <div style="background:#0e0f11;border-radius:8px;padding:10px;text-align:center">
          <div style="font-size:11.5px;color:var(--text-3);text-transform:uppercase;margin-bottom:3px">Mejor</div>
          <div style="font-size:14.5px;font-weight:500;color:#22c55e;font-family:monospace">${best?_enFmt(best):'—'}</div>
        </div>
        <div style="background:#0e0f11;border-radius:8px;padding:10px;text-align:center">
          <div style="font-size:11.5px;color:var(--text-3);text-transform:uppercase;margin-bottom:3px">M5v</div>
          <div style="font-size:14.5px;font-weight:500;color:var(--text-1);font-family:monospace">${avg5?_enFmt(avg5):'—'}</div>
        </div>
        <div style="background:#0e0f11;border-radius:8px;padding:10px;text-align:center">
          <div style="font-size:11.5px;color:var(--text-3);text-transform:uppercase;margin-bottom:3px">Consist.</div>
          <div style="font-size:14.5px;font-weight:500;color:${cons&&cons<0.5?'#22c55e':cons&&cons<1?'#fbbf24':'#ef4444'};font-family:monospace">${cons?cons.toFixed(2)+'s':'—'}</div>
        </div>
      </div>

      ${laps.length?`
      <div style="font-size:11.5px;color:var(--text-3);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:6px;padding-top:10px;border-top:0.5px solid #1a1b22">Listado de vueltas</div>
      <div style="max-height:200px;overflow-y:auto;display:flex;flex-direction:column;gap:1px">
        ${lapRows}
      </div>
      `:'<div style="font-size:11.5px;color:var(--text-3);text-align:center;padding:12px">Sin datos de vueltas para este stint</div>'}

      ${s.pitTime?`<div style="font-size:11.5px;color:var(--text-3);text-align:center;margin-top:10px;padding-top:8px;border-top:0.5px solid #1a1b22">Parada: ${_enFmtStint(s.pitTime)}</div>`:''}
    </div>`;
  document.body.appendChild(overlay);
}

function _enEditStintPilot(stintIdx){
  const cfg=window.AppState?.config;
  const pilotos=cfg?.pilotos||[];
  if(!pilotos.length)return;
  const colors=['#F5A623','#22c55e','#f97316','#c084fc','#f87171','#fbbf24'];
  const stint=EnSession.stintHistory[stintIdx];
  if(!stint)return;

  const durMin=Math.floor((stint.durationMs||0)/60000);
  const durSec=Math.floor(((stint.durationMs||0)%60000)/1000);
  const pitMin=Math.floor((stint.pitStopMs||0)/60000);
  const pitSec=Math.floor(((stint.pitStopMs||0)%60000)/1000);

  let overlay=document.getElementById('en-pilot-overlay');
  if(overlay)overlay.remove();
  overlay=document.createElement('div');
  overlay.id='en-pilot-overlay';
  overlay.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,0.7);display:flex;align-items:center;justify-content:center;z-index:999;';
  overlay.innerHTML=`
    <div class="sp-modal" style="border-radius:12px;padding:24px;max-width:360px;width:90%;">
      <div style="font-size:14.5px;font-weight:500;color:var(--text-1);margin-bottom:14px;font-family:sans-serif">✏️ Editar stint #${stintIdx+1}</div>
      <div style="font-size:11.5px;color:var(--text-2);margin-bottom:6px;font-family:sans-serif">Piloto</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:14px">
        ${pilotos.map((p,i)=>`
          <button id="en-edit-pilot-${i}" onclick="document.querySelectorAll('[id^=en-edit-pilot]').forEach(b=>b.style.borderColor='#2a2b2e');this.style.borderColor='${colors[i%colors.length]}';document.getElementById('en-edit-pidx').value=${i}" style="display:flex;align-items:center;gap:6px;padding:6px 12px;border-radius:6px;border:1.5px solid ${i===stint.pilotIdx?colors[i%colors.length]:'#2a2b2e'};background:#13141a;cursor:pointer;font-size:11.5px;color:var(--text-1);font-family:sans-serif">
            <div style="width:20px;height:20px;border-radius:50%;background:${colors[i%colors.length]};display:flex;align-items:center;justify-content:center;font-size:11.5px;font-weight:700;color:#fff">${_esc(p.name.charAt(0))}</div>
            ${_esc(p.name)}
          </button>
        `).join('')}
      </div>
      <input type="hidden" id="en-edit-pidx" value="${stint.pilotIdx}">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:14px">
        <div>
          <div style="font-size:11.5px;color:var(--text-2);margin-bottom:4px;font-family:sans-serif">Duración stint</div>
          <div style="display:flex;gap:4px;align-items:center">
            <input type="number" id="en-edit-durmin" value="${durMin}" min="0" style="background:#0e0f11;border:0.5px solid #2a2b2e;color:var(--text-2);padding:6px;border-radius:4px;font-size:11.5px;width:50px;font-family:monospace;text-align:right">
            <span style="color:var(--text-3);font-size:11.5px">m</span>
            <input type="number" id="en-edit-dursec" value="${durSec}" min="0" max="59" style="background:#0e0f11;border:0.5px solid #2a2b2e;color:var(--text-2);padding:6px;border-radius:4px;font-size:11.5px;width:50px;font-family:monospace;text-align:right">
            <span style="color:var(--text-3);font-size:11.5px">s</span>
          </div>
        </div>
        <div>
          <div style="font-size:11.5px;color:var(--text-2);margin-bottom:4px;font-family:sans-serif">Parada pit</div>
          <div style="display:flex;gap:4px;align-items:center">
            <input type="number" id="en-edit-pitmin" value="${pitMin}" min="0" style="background:#0e0f11;border:0.5px solid #2a2b2e;color:var(--text-2);padding:6px;border-radius:4px;font-size:11.5px;width:50px;font-family:monospace;text-align:right">
            <span style="color:var(--text-3);font-size:11.5px">m</span>
            <input type="number" id="en-edit-pitsec" value="${pitSec}" min="0" max="59" style="background:#0e0f11;border:0.5px solid #2a2b2e;color:var(--text-2);padding:6px;border-radius:4px;font-size:11.5px;width:50px;font-family:monospace;text-align:right">
            <span style="color:var(--text-3);font-size:11.5px">s</span>
          </div>
        </div>
      </div>
      <div style="display:flex;gap:8px">
        <button onclick="_enApplyStintEdit(${stintIdx})" style="flex:1;padding:8px;border-radius:6px;border:0.5px solid #F5A623;background:#F5A62322;color:#F5A623;font-size:11.5px;cursor:pointer;font-family:sans-serif">Guardar</button>
        <button onclick="_enDismissOverlay()" style="flex:1;padding:8px;border-radius:6px;border:0.5px solid #2a2b2e;background:transparent;color:var(--text-3);font-size:11.5px;cursor:pointer;font-family:sans-serif">Cancelar</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
}

function _enApplyStintEdit(stintIdx){
  const cfg=window.AppState?.config;
  const pilotos=cfg?.pilotos||[];
  const s=EnSession.stintHistory[stintIdx];
  if(!s)return;
  const pidx=parseInt(document.getElementById('en-edit-pidx')?.value)||0;
  if(pilotos[pidx]){s.pilot=pilotos[pidx].name; s.pilotIdx=pidx;}
  const durMin=parseInt(document.getElementById('en-edit-durmin')?.value)||0;
  const durSec=parseInt(document.getElementById('en-edit-dursec')?.value)||0;
  s.durationMs=(durMin*60+durSec)*1000;
  const pitMin=parseInt(document.getElementById('en-edit-pitmin')?.value)||0;
  const pitSec=parseInt(document.getElementById('en-edit-pitsec')?.value)||0;
  s.pitStopMs=(pitMin*60+pitSec)*1000;
  _enDismissOverlay();
  _enRender();
  _enSaveRaceState();
}

// ── Recuperar stints ya hechos desde el logger ───────────────────────────
// Para quien abre el panel a mitad de carrera: el logger tiene grabadas las
// vueltas (con el piloto de cada una) y las paradas de mi dorsal desde la
// salida. Se reconstruyen los stints cerrados y, tras confirmar, REEMPLAZAN el
// historial. No toca el stint en curso ni el piloto actual.
function _enRecoverMsg(title, body, buttons){
  let overlay=document.getElementById('en-pilot-overlay');
  if(overlay)overlay.remove();
  overlay=document.createElement('div');
  overlay.id='en-pilot-overlay';
  overlay.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,0.7);display:flex;align-items:center;justify-content:center;z-index:999;';
  overlay.innerHTML=`
    <div class="sp-modal" style="border-radius:12px;padding:24px;max-width:380px;width:90%;text-align:center">
      <div style="font-size:14.5px;font-weight:500;color:var(--text-1);margin-bottom:8px;font-family:sans-serif">${title}</div>
      <div style="font-size:11.5px;color:var(--text-2);margin-bottom:18px;font-family:sans-serif;line-height:1.5">${body}</div>
      <div style="display:flex;gap:8px">${buttons}</div>
    </div>`;
  document.body.appendChild(overlay);
}
const _EN_RECOVER_CLOSE=`<button onclick="_enDismissOverlay()" style="flex:1;padding:8px;border-radius:6px;border:0.5px solid #2a2b2e;background:transparent;color:var(--text-3);font-size:11.5px;cursor:pointer;font-family:sans-serif">Cerrar</button>`;

// Stints cerrados de mi dorsal según el logger. null = no hay sesión en curso.
async function _enFetchRecoveredStints(){
  const cfg=window.AppState?.config;
  // 1º Apex (oficial, vale en cualquier modo de conexión): stints con su piloto,
  // duración y parada exactas. Si no responde, lo grabado por el logger.
  if(typeof _enApexTeamFetch==='function'){
    const fresh=EnSession._apexTeamData&&Date.now()-EnSession._apexTeamData.at<30000?EnSession._apexTeamData:await _enApexTeamFetch();
    if(fresh){
      _enApexTeamApply(fresh);
      if(typeof _enApexStintSync==='function')_enApexStintSync(fresh);
      if(fresh.stints.length){
        const t0=EnSession.raceStart?.at||(typeof Logger!=='undefined'&&Logger._raceStart?.at)||null;
        return fresh.stints.map(s=>({...s, endTs:t0?t0+s.endOffsetMs:null}));
      }
    }
  }
  const url=(typeof Logger!=='undefined')?Logger?._serverUrl:null;
  if(!url)return null;
  const headers=await Logger._authHeaders();
  const get=async p=>{const r=await fetch(url+p,{headers});if(!r.ok)throw new Error('HTTP '+r.status);return r.json();};
  const status=await get('/api/status');
  const sid=(status.circuits||[]).find(c=>c.slug===cfg.slug)?.sessionId;
  if(!sid)return null;
  const [laps,pits]=await Promise.all([get('/api/laps/'+sid),get('/api/pits/'+sid)]);
  const my=String(cfg.myDorsal).trim();
  const mine=a=>a.filter(x=>String(x.dorsal).trim()===my);
  return EnDriverTime.rebuildStints(mine(laps),mine(pits),EnSession.raceStart?.at||Logger._raceStart?.at||null);
}

// Automático: al abrir el panel a mitad de carrera (historial vacío, o solo con
// stints ya recuperados) y con paradas oficiales hechas, se rellena solo, sin
// botón ni confirmación. Nunca pisa stints registrados en vivo o editados a mano
// (para eso queda el botón). Se llama en cada tick; reintenta como mucho cada 60 s.
function _enAutoRecoverStints(){
  const cfg=window.AppState?.config;
  if(!cfg||cfg.simMode||cfg.slug==='replay'||!window.EnDriverTime)return;
  const hist=EnSession.stintHistory||[];
  if(hist.some(s=>!s.recovered))return;
  if(hist.length>=_enMyStops())return;
  // Con mi kart en el box el pit-in en vivo está cerrando su propio stint:
  // esperar a que vuelva a pista para no duplicarlo.
  const myK=(EnSession.data.equipos||[]).find(e=>EnBoxModel.isMine(e,cfg.myDorsal));
  if(!myK||myK.pit||myK.pitState==='in'||EnSession.stintFrozen)return;
  const now=Date.now();
  if(EnSession._autoRecoverBusy||now-(EnSession._autoRecoverAt||0)<60000)return;
  EnSession._autoRecoverBusy=true; EnSession._autoRecoverAt=now;
  _enFetchRecoveredStints().then(stints=>{
    const cur=EnSession.stintHistory||[];
    if(stints&&stints.length>cur.length&&!cur.some(s=>!s.recovered))_enApplyRecoveredStints(stints);
  }).catch(e=>console.error('[StintPro] recuperación automática de stints:',e))
    .finally(()=>{EnSession._autoRecoverBusy=false;});
}

async function _enRecoverStints(){
  const cfg=window.AppState?.config;
  if(!cfg||!window.EnDriverTime)return;
  const btn=document.getElementById('en-recover-btn');
  if(btn){btn.disabled=true;btn.textContent='Recuperando…';}
  try{
    const my=String(cfg.myDorsal).trim();
    const stints=await _enFetchRecoveredStints();
    if(!stints){_enRecoverMsg('⟲ Recuperar de la carrera','Ni Apex ni el logger tienen el historial de esta sesión.',_EN_RECOVER_CLOSE);return;}
    if(!stints.length){_enRecoverMsg('⟲ Recuperar de la carrera',`No hay paradas registradas del dorsal #${_esc(my)} en esta sesión.`,_EN_RECOVER_CLOSE);return;}
    EnSession._recoverPending=stints;
    const names=[...new Set(stints.map(s=>s.pilot).filter(Boolean))];
    _enRecoverMsg('⟲ Recuperar de la carrera',
      `Hay <b>${stints.length}</b> stints cerrados del #${_esc(my)} (${names.map(_esc).join(', ')||'sin nombre de piloto'}).<br>Ahora hay ${EnSession.stintHistory.length} guardados. Se <b>reemplaza</b> el historial; el stint en curso no se toca.`,
      `<button onclick="_enDismissOverlay()" style="flex:1;padding:8px;border-radius:6px;border:0.5px solid #2a2b2e;background:transparent;color:var(--text-3);font-size:11.5px;cursor:pointer;font-family:sans-serif">Cancelar</button>
       <button onclick="_enConfirmRecoverStints()" style="flex:1;padding:8px;border-radius:6px;border:0.5px solid #F5A623;background:#F5A62318;color:#F5A623;font-size:11.5px;cursor:pointer;font-family:sans-serif">Reemplazar</button>`);
  }catch(e){
    console.error('[StintPro] recuperar stints:',e);
    _enRecoverMsg('⟲ Recuperar de la carrera','No se pudo leer el historial del logger ('+_esc(e.message||'error')+').',_EN_RECOVER_CLOSE);
  }finally{
    const b=document.getElementById('en-recover-btn');
    if(b){b.disabled=false;b.textContent='⟲ Recuperar de la carrera';}
  }
}

function _enConfirmRecoverStints(){
  const stints=EnSession._recoverPending; EnSession._recoverPending=null;
  _enDismissOverlay();
  _enApplyRecoveredStints(stints);
}

function _enApplyRecoveredStints(stints){
  const cfg=window.AppState?.config;
  if(!stints||!cfg)return;
  if(!Array.isArray(cfg.pilotos))cfg.pilotos=[];
  // El piloto en pista conserva su hueco; el resto de huecos de relleno quedan libres.
  const used=new Set([EnSession.currentPilot]);
  EnSession.stintHistory=stints.map(s=>{
    let idx=s.pilot?EnDriverTime.adoptPilot(s.pilot,cfg.pilotos,used):-1;
    if(idx>=0)used.add(idx);
    return {
      pilot:idx>=0?cfg.pilotos[idx].name:(s.pilot||'—'),
      pilotIdx:idx>=0?idx:0,
      durationMs:s.durationMs, laps:s.laps, lapTimes:s.lapTimes,
      avg:_enAvg5(s.lapTimes), best:s.best, pitStopMs:s.pitStopMs||undefined,
      endTime:s.endTs?new Date(s.endTs).toLocaleTimeString('es-ES',{hour:'2-digit',minute:'2-digit'}):'—',
      recovered:true,
    };
  });
  _enSaveRaceState();
  _enRender();
}

// h:mm:ss (tiempos oficiales por piloto)
function _enFmtHms(ms){
  const s=Math.max(0,Math.round(ms/1000));
  return Math.floor(s/3600)+':'+String(Math.floor(s%3600/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');
}

function _enAddStint(){
  const cfg=window.AppState?.config;
  const pilotos=cfg?.pilotos||[];
  if(!pilotos.length)return;
  const colors=['#F5A623','#22c55e','#f97316','#c084fc','#f87171','#fbbf24'];

  let overlay=document.getElementById('en-pilot-overlay');
  if(overlay)overlay.remove();
  overlay=document.createElement('div');
  overlay.id='en-pilot-overlay';
  overlay.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,0.7);display:flex;align-items:center;justify-content:center;z-index:999;';
  overlay.innerHTML=`
    <div class="sp-modal" style="border-radius:12px;padding:24px;max-width:360px;width:90%;">
      <div style="font-size:14.5px;font-weight:500;color:var(--text-1);margin-bottom:14px;font-family:sans-serif">➕ Añadir stint manual</div>
      <div style="font-size:11.5px;color:var(--text-2);margin-bottom:6px;font-family:sans-serif">Piloto</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:14px">
        ${pilotos.map((p,i)=>`
          <button id="en-add-pilot-${i}" onclick="document.querySelectorAll('[id^=en-add-pilot]').forEach(b=>b.style.borderColor='#2a2b2e');this.style.borderColor='${colors[i%colors.length]}';document.getElementById('en-add-pidx').value=${i}" style="display:flex;align-items:center;gap:6px;padding:6px 12px;border-radius:6px;border:1.5px solid ${i===0?colors[0]:'#2a2b2e'};background:#13141a;cursor:pointer;font-size:11.5px;color:var(--text-1);font-family:sans-serif">
            <div style="width:20px;height:20px;border-radius:50%;background:${colors[i%colors.length]};display:flex;align-items:center;justify-content:center;font-size:11.5px;font-weight:700;color:#fff">${_esc(p.name.charAt(0))}</div>
            ${_esc(p.name)}
          </button>
        `).join('')}
      </div>
      <input type="hidden" id="en-add-pidx" value="0">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:14px">
        <div>
          <div style="font-size:11.5px;color:var(--text-2);margin-bottom:4px;font-family:sans-serif">Duración stint</div>
          <div style="display:flex;gap:4px;align-items:center">
            <input type="number" id="en-add-durmin" value="0" min="0" style="background:#0e0f11;border:0.5px solid #2a2b2e;color:var(--text-2);padding:6px;border-radius:4px;font-size:11.5px;width:50px;font-family:monospace;text-align:right">
            <span style="color:var(--text-3);font-size:11.5px">m</span>
            <input type="number" id="en-add-dursec" value="0" min="0" max="59" style="background:#0e0f11;border:0.5px solid #2a2b2e;color:var(--text-2);padding:6px;border-radius:4px;font-size:11.5px;width:50px;font-family:monospace;text-align:right">
            <span style="color:var(--text-3);font-size:11.5px">s</span>
          </div>
        </div>
        <div>
          <div style="font-size:11.5px;color:var(--text-2);margin-bottom:4px;font-family:sans-serif">Parada pit</div>
          <div style="display:flex;gap:4px;align-items:center">
            <input type="number" id="en-add-pitmin" value="0" min="0" style="background:#0e0f11;border:0.5px solid #2a2b2e;color:var(--text-2);padding:6px;border-radius:4px;font-size:11.5px;width:50px;font-family:monospace;text-align:right">
            <span style="color:var(--text-3);font-size:11.5px">m</span>
            <input type="number" id="en-add-pitsec" value="0" min="0" max="59" style="background:#0e0f11;border:0.5px solid #2a2b2e;color:var(--text-2);padding:6px;border-radius:4px;font-size:11.5px;width:50px;font-family:monospace;text-align:right">
            <span style="color:var(--text-3);font-size:11.5px">s</span>
          </div>
        </div>
      </div>
      <div style="display:flex;gap:8px">
        <button onclick="_enApplyAddStint()" style="flex:1;padding:8px;border-radius:6px;border:0.5px solid #F5A623;background:#F5A62322;color:#F5A623;font-size:11.5px;cursor:pointer;font-family:sans-serif">Añadir</button>
        <button onclick="_enDismissOverlay()" style="flex:1;padding:8px;border-radius:6px;border:0.5px solid #2a2b2e;background:transparent;color:var(--text-3);font-size:11.5px;cursor:pointer;font-family:sans-serif">Cancelar</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
}

function _enApplyAddStint(){
  const cfg=window.AppState?.config;
  const pilotos=cfg?.pilotos||[];
  const pidx=parseInt(document.getElementById('en-add-pidx')?.value)||0;
  if(!pilotos[pidx])return;
  const durMin=parseInt(document.getElementById('en-add-durmin')?.value)||0;
  const durSec=parseInt(document.getElementById('en-add-dursec')?.value)||0;
  const pitMin=parseInt(document.getElementById('en-add-pitmin')?.value)||0;
  const pitSec=parseInt(document.getElementById('en-add-pitsec')?.value)||0;
  EnSession.stintHistory.push({
    pilot:pilotos[pidx].name,
    pilotIdx:pidx,
    durationMs:(durMin*60+durSec)*1000,
    laps:0,
    avg:null,
    best:null,
    posIn:null,
    posOut:null,
    pitStopMs:(pitMin*60+pitSec)*1000,
    endTime:new Date().toLocaleTimeString('es-ES',{hour:'2-digit',minute:'2-digit'}),
  });
  _enDismissOverlay();
  _enRender();
  _enSaveRaceState();
}

// ── Historial de vueltas (click en consistencia) ─────────────────────────
function _enShowLapHistory(dorsal, ev){
  ev.stopPropagation();
  const kart=EnSession.data.equipos.find(e=>e.dorsal===dorsal);
  if(!kart||!kart.lapHistory||!kart.lapHistory.length)return;

  const trackAvg=_enTrackAvgLive(EnSession.data.equipos);
  const hist=kart.lapHistory.filter(t=>t<180);
  const best=Math.min(...hist);
  const worst=Math.max(...hist);
  const avg=hist.reduce((a,b)=>a+b,0)/hist.length;
  const range=worst-best;
  const cons=_enCons(kart.lapHistory);

  let overlay=document.getElementById('en-pilot-overlay');
  if(overlay)overlay.remove();
  overlay=document.createElement('div');
  overlay.id='en-pilot-overlay';
  overlay.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,0.7);display:flex;align-items:center;justify-content:center;z-index:999;';

  let lapsHtml='';
  hist.forEach((t,i)=>{
    let col='#9ca3af';
    if(trackAvg){
      const d=t-trackAvg;
      if(d<-0.5)col='#c084fc';
      else if(d<-0.2)col='#22c55e';
      else if(d>0.5)col='#ef4444';
      else if(d>0.2)col='#fbbf24';
    }
    const isBest=Math.abs(t-best)<0.001;
    const isWorst=Math.abs(t-worst)<0.001;
    lapsHtml+=`<div style="display:flex;justify-content:space-between;padding:3px 8px;border-radius:4px;${isBest?'background:#22c55e15;':''}${isWorst?'background:#ef444415;':''}">
      <span style="color:var(--text-3);font-size:11.5px;font-family:sans-serif">${hist.length-i}</span>
      <span style="color:${col};font-family:monospace;font-size:13.5px;font-weight:${isBest||isWorst?'600':'400'}">${_enFmt(t)}</span>
    </div>`;
  });

  const kc=_enKartColor(dorsal, kart.catColor);
  const quality=_enEffectiveQuality(dorsal, kart, trackAvg);
  const qBadge=quality==='good'?'🟢':quality==='bad'?'🔴':'⚪';

  overlay.innerHTML=`
    <div class="sp-modal" style="border-radius:12px;padding:24px;max-width:320px;width:90%;max-height:80vh;display:flex;flex-direction:column;">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:14px">
        <div style="width:32px;height:32px;border-radius:6px;background:${kc.bg};color:${kc.text};border:1.5px solid ${kc.border};display:flex;align-items:center;justify-content:center;font-weight:700;font-size:14.5px">${dorsal}</div>
        <div style="flex:1">
          <div style="font-size:14.5px;color:var(--text-1);font-family:sans-serif">${_esc(kart.name)}</div>
          <div style="font-size:11.5px;color:var(--text-3);font-family:sans-serif">${qBadge} ${cons?cons.label:'—'} · Rango: ${range.toFixed(3)}s</div>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-bottom:14px">
        <div style="text-align:center">
          <div style="font-size:11.5px;color:var(--text-3);font-family:sans-serif">Media</div>
          <div style="font-size:13.5px;color:var(--blue);font-family:monospace">${_enFmt(avg)}</div>
        </div>
        <div style="text-align:center">
          <div style="font-size:11.5px;color:var(--text-3);font-family:sans-serif">Mejor</div>
          <div style="font-size:13.5px;color:#22c55e;font-family:monospace">${_enFmt(best)}</div>
        </div>
        <div style="text-align:center">
          <div style="font-size:11.5px;color:var(--text-3);font-family:sans-serif">Peor</div>
          <div style="font-size:13.5px;color:#ef4444;font-family:monospace">${_enFmt(worst)}</div>
        </div>
      </div>
      <div style="font-size:11.5px;color:var(--text-3);margin-bottom:6px;font-family:sans-serif">Últimas ${hist.length} vueltas (reciente arriba)</div>
      <div style="overflow-y:auto;flex:1;display:flex;flex-direction:column-reverse;gap:2px">
        ${lapsHtml}
      </div>
      <button onclick="_enDismissOverlay()" style="width:100%;margin-top:12px;padding:8px;border-radius:6px;border:0.5px solid #2a2b2e;background:transparent;color:var(--text-3);font-size:11.5px;cursor:pointer;font-family:sans-serif">Cerrar</button>
    </div>`;
  document.body.appendChild(overlay);
}

// ── Cambio manual (botón) ────────────────────────────────────────────────
function _enChangePilot(){
  const cfg=window.AppState?.config;
  const pilotos=cfg?.pilotos||[];
  const myDorsal=cfg?.myDorsal;
  const myK=EnSession.data.equipos.find(e=>e.dorsal===myDorsal);

  // Guardar stint actual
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
      avg:_enAvg5(myK?.lapHistory),
      best:EnSession.stintBestLap,
      posIn:EnSession.posIn,
      posOut:myK?.pos||null,
      endTime:new Date().toLocaleTimeString('es-ES',{hour:'2-digit',minute:'2-digit'}),
    });
  }

  // Resetear stint
  EnSession.stintStart=Date.now();
  EnSession.stintFrozen=null;
  EnSession._myPitInDetected=false;
  EnSession.data._stintStartTours=myK?.tours||0;
  EnSession.posIn=myK?.pos||null;
  EnSession.stintBestLap=null;
  EnSession.stintLapTimes=[];
  EnSession.data._lastMyLap=null;
  _enSaveRaceState();

  _enShowPilotSelect(false);
}

// ── Render vista equipo ──────────────────────────────────────────────────
function _enRenderTeam(myKart, trackAvg){
  const cfg=window.AppState?.config;
  const pilotos=cfg?.pilotos||[];
  const currentPilot=pilotos[EnSession.currentPilot]||{name:'Sin definir'};
  const stintMs=EnSession.stintFrozen?EnSession.stintFrozen:(EnSession.stintStart?(Date.now()-EnSession.stintStart):0);
  const stintLaps=_enStintLaps(myKart);
  const colors=['#F5A623','#22c55e','#f97316','#c084fc','#f87171','#fbbf24'];

  let html='';

  // ── Piloto actual ──────────────────────────────────────────
  html+=`<div class="en-team-card">
    <div class="en-team-title">Piloto en pista</div>
    <div class="en-pilot-current">
      <div class="en-pilot-avatar" style="background:${colors[EnSession.currentPilot%colors.length]}">${_esc(currentPilot.name.charAt(0))}</div>
      <div class="en-pilot-info">
        <div class="en-pilot-name">${_esc(currentPilot.name)}</div>
        <div class="en-pilot-sub">Stint: ${_enFmtStint(stintMs)}${myKart?' · P'+myKart.pos:''}${EnSession.posIn?' (entró P'+EnSession.posIn+')':''}${EnSession.stintBestLap?' · Best: '+_enFmt(EnSession.stintBestLap):''}</div>
      </div>
      <span style="display:flex;gap:6px">${_enRadioBtnHtml()}<button class="en-change-btn" style="background:#F5A623;color:#fff" onclick="_enChangePilot()">🔄 Cambio</button></span>
    </div>
  </div>`;

  // ── Historial de stints ────────────────────────────────────
  html+=`<div class="en-team-card">
    <div style="display:flex;justify-content:space-between;align-items:center">
      <div class="en-team-title">Historial de stints</div>
      <span style="display:flex;gap:6px">
        ${(cfg&&!cfg.simMode&&cfg.slug!=='replay')?`<button id="en-recover-btn" onclick="_enRecoverStints()" title="Reconstruir los stints ya hechos desde los datos oficiales de Apex (piloto, duración, vueltas y parada)" style="font-size:11.5px;padding:3px 10px;border-radius:4px;border:0.5px solid #2a2b2e;background:#1a1b22;color:var(--text-2);cursor:pointer;font-family:sans-serif">⟲ Recuperar de la carrera</button>`:''}
        <button onclick="_enAddStint()" style="font-size:11.5px;padding:3px 10px;border-radius:4px;border:0.5px solid #2a2b2e;background:#1a1b22;color:var(--text-2);cursor:pointer;font-family:sans-serif">➕ Añadir</button>
      </span>
    </div>`;
  if(EnSession.stintHistory.length===0){
    html+=`<div style="font-size:11.5px;font-family:sans-serif;padding:8px 0">Sin stints completados todavía</div>`;
  } else {
    html+=`<div class="en-stint-row en-stint-head">
      <span>#</span><span>Piloto</span><span>Stint</span><span>Pit</span><span>Media</span><span>Mejor</span><span>Pos</span><span></span>
    </div>`;
    EnSession.stintHistory.forEach((s,i)=>{
      const col=colors[s.pilotIdx%colors.length];
      const posStr=s.posIn&&s.posOut?`P${s.posIn}→P${s.posOut}`:(s.posIn?`P${s.posIn}`:'—');
      const posCol=s.posIn&&s.posOut?(s.posOut<s.posIn?'var(--state-ok)':s.posOut>s.posIn?'var(--state-alert)':'var(--text-3)'):'var(--text-3)';
      const pitStr=s.pitStopMs?_enFmtStint(s.pitStopMs):'—';
      html+=`<div class="en-stint-row">
        <span style="color:${col};font-weight:600">${i+1}</span>
        <span style="color:var(--text-2)">${_esc(s.pilot)}</span>
        <span style="color:var(--text-3)">${_enFmtStint(s.durationMs)}</span>
        <span style="color:var(--text-3)">${pitStr}</span>
        <span style="color:var(--text-3)">${s.avg?_enFmt(s.avg):'—'}</span>
        <span style="color:var(--state-ok)">${s.best?_enFmt(s.best):'—'}</span>
        <span style="color:${posCol};font-size:11.5px">${posStr}</span>
        <span style="display:flex;gap:2px">
          <button onclick="_enStintDetail(${i})" style="font-size:11.5px;background:none;border:none;color:var(--blue);cursor:pointer;padding:2px" title="Detalle del stint">📊</button>
          <button onclick="_enEditStintPilot(${i})" style="font-size:11.5px;background:none;border:none;color:#F5A623;cursor:pointer;padding:2px" title="Editar stint">✏️</button>
          <button onclick="_enDeleteStint(${i})" style="font-size:11.5px;background:none;border:none;color:var(--text-3);cursor:pointer;padding:2px" title="Borrar stint">🗑</button>
        </span>
      </div>`;
    });
  }
  html+=`</div>`;

  // ── Estrategia de paradas ────────────────────────────────────
  if(EnBox.totalStops>0){
    const cfg=window.AppState?.config;
    const stintMaxMin=(cfg?.stintMax||999);
    const myKart=(EnSession.data.equipos||[]).find(e=>EnBoxModel.isMine(e,cfg?.myDorsal));
    // Mismo plan que la Recomendación táctica de Estrategia (EnBoxModel.stopPlan).
    const _clk=window.ApexClock;
    const plan=EnBoxModel.stopPlan({
      totalStops:EnBox.totalStops, standsCount:myKart?.standsCount||0, histLen:EnSession.stintHistory.length,
      raceRemMs:EnBoxModel.raceRemainingMs(_clk?{synced:_clk._synced,countUp:_clk.isCountUp(),remainingMs:_clk.remainingMs()}:null,(cfg?.duration||0)*3600*1000),
      stintMaxMs:stintMaxMin<999?stintMaxMin*60000:null,
      stintElapsedMs:EnSession.stintFrozen?EnSession.stintFrozen:(EnSession.stintStart?(Date.now()-EnSession.stintStart):0),
      pitMs:EnBox.pitDuration*1000,
    });
    const {stopsDone, stopsRemaining, strategic}=plan;
    const avgStintNeeded=plan.avgStintMin;

    // Colores
    const stratColor=strategic==null?'var(--text-3)':strategic>0?'var(--state-ok)':'var(--state-warn)';
    const avgColor=avgStintNeeded==null?'var(--text-3)':avgStintNeeded<stintMaxMin*0.7?'var(--state-ok)':avgStintNeeded<stintMaxMin?'var(--state-warn)':'var(--state-alert)';

    html+=`<div class="en-team-card">
      <div class="en-strat-title">Estrategia de paradas</div>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:12px;text-align:center">
        <div>
          <div style="font-size:11.5px;color:var(--text-3);font-family:sans-serif">Hechas</div>
          <div style="font-size:22px;font-weight:600;color:var(--text-2);font-family:monospace">${stopsDone}/${EnBox.totalStops}</div>
        </div>
        <div>
          <div style="font-size:11.5px;color:var(--text-3);font-family:sans-serif">Restantes</div>
          <div style="font-size:22px;font-weight:600;color:var(--blue);font-family:monospace">${stopsRemaining}</div>
        </div>
        <div>
          <div style="font-size:11.5px;color:var(--text-3);font-family:sans-serif">Estratégicas</div>
          <div style="font-size:22px;font-weight:600;color:${stratColor};font-family:monospace">${strategic==null?'—':strategic}</div>
        </div>
        <div>
          <div style="font-size:11.5px;color:var(--text-3);font-family:sans-serif">Stint medio</div>
          <div style="font-size:22px;font-weight:600;color:${avgColor};font-family:monospace">${avgStintNeeded==null?'—':avgStintNeeded+'m'}</div>
          <div style="font-size:11.5px;color:var(--text-3);font-family:sans-serif">máx ${stintMaxMin}m</div>
        </div>
      </div>
      ${strategic>0?`<div style="margin-top:10px;padding:6px 10px;border-radius:6px;background:#22c55e11;border:0.5px solid #22c55e33">
        <span style="font-size:11.5px;color:var(--state-ok);font-family:sans-serif">🎯 Tienes <b>${strategic}</b> parada${strategic>1?'s':''} estratégica${strategic>1?'s':''} disponible${strategic>1?'s':''} para cazar kart bueno</span>
      </div>`:strategic==null?`<div style="margin-top:10px;padding:6px 10px;border-radius:6px;border:0.5px solid var(--border)">
        <span style="font-size:11.5px;color:var(--text-3);font-family:sans-serif">Sin reloj de carrera: no se puede saber cuántas paradas te sobran</span>
      </div>`:`<div style="margin-top:10px;padding:6px 10px;border-radius:6px;background:#fbbf2411;border:0.5px solid #fbbf2433">
        <span style="font-size:11.5px;color:var(--state-warn);font-family:sans-serif">⚠ Sin paradas estratégicas — apura cada stint al máximo</span>
      </div>`}
    </div>`;
  }

  // ── Resumen por piloto ─────────────────────────────────────
  html+=`<div class="en-team-card">
    <div class="en-team-title">Resumen por piloto${EnBox.pilotMinTime?' · Mínimo: '+EnBox.pilotMinTime+' min':''}</div>`;
  const minMs=EnBox.pilotMinTime*60*1000;
  // Tiempo OFICIAL de Apex por piloto ([h:mm], solo resistencias por equipos):
  // no depende de haber marcado bien el piloto ni se pierde con un apagón.
  const _off=window.EnDriverTime?window.EnDriverTime.officialByPilot(myKart,pilotos):null;
  pilotos.forEach((p,idx)=>{
    const stints=EnSession.stintHistory.filter(s=>s.pilotIdx===idx);
    let totalMs=stints.reduce((a,s)=>a+s.durationMs,0);
    const offMin=_off?_off.minutes[idx]:null;
    const totalPitMs=stints.reduce((a,s)=>a+(s.pitStopMs||0),0);
    // Añadir stint actual si es el piloto en pista
    const isCurrent=idx===EnSession.currentPilot;
    // Hueco de relleno del setup ("Piloto 1") que nadie usa: con los pilotos
    // reales ya identificados por Apex solo estorba.
    // Basta con que Apex conozca la plantilla por cualquiera de sus dos vías:
    // los [h:mm] del feed en vivo o la plantilla de request.php.
    const _apexKnows=(_off&&_off.minutes.some(m=>m!=null))||!!(EnSession.apexTeam&&EnSession.apexTeam.drivers&&EnSession.apexTeam.drivers.length);
    if(_apexKnows&&offMin==null&&!stints.length&&!isCurrent&&window.EnDriverTime&&window.EnDriverTime.isPlaceholder(p.name))return;
    // Tiempo exacto de las paradas oficiales (ms); se usa solo si cuadra (±2 min)
    // con el contador en vivo [h:mm], que es el que nunca va con retraso.
    const exactMs=typeof _enApexPilotMs==='function'?_enApexPilotMs(p.name,isCurrent):null;
    const useExact=exactMs!=null&&(offMin==null||Math.abs(exactMs/60000-offMin)<=2);
    if(useExact) totalMs=exactMs;
    else if(offMin!=null) totalMs=offMin*60*1000;
    else if(isCurrent){
      const currentStintMs=EnSession.stintFrozen?EnSession.stintFrozen:(EnSession.stintStart?(Date.now()-EnSession.stintStart):0);
      totalMs+=currentStintMs;
    }
    const avgs=stints.filter(s=>s.avg).map(s=>s.avg);
    const avgAll=avgs.length?avgs.reduce((a,b)=>a+b,0)/avgs.length:null;
    const bests=stints.filter(s=>s.best).map(s=>s.best);
    const bestAll=bests.length?Math.min(...bests):null;
    const col=colors[idx%colors.length];

    // Tiempo restante al mínimo
    let remainStr='';
    let remainCol='#555';
    if(minMs>0){
      const remaining=minMs-totalMs;
      if(remaining<=0){remainStr='✅ Mínimo cumplido'; remainCol='var(--state-ok)';}
      else{remainStr='Faltan '+_enFmtStint(remaining); remainCol='var(--state-alert)';}
    }

    // Barra de progreso hacia mínimo
    const pct=minMs>0?Math.min(100,totalMs/minMs*100):0;

    const _pr=_enRatingOf(p.name);
    const _prObj=(_pr && typeof _pr==='object') ? _pr : null;
    const _prScore=_prObj?.score ?? (typeof _pr==='number'?_pr:null);
    const _scoreBadge=(val,max,label)=>{
      if(val==null) return '';
      const pct=val/max;
      const c=pct>=0.8?'var(--state-ok)':pct>=0.55?'#84cc16':pct>=0.35?'var(--state-warn)':pct>=0.15?'#f97316':'var(--state-alert)';
      return `<span style="font-size:11.5px;color:${c};font-family:monospace;font-weight:600" title="${label}: ${val}/${max}">${label} ${val}</span>`;
    };
    const _scoreRow=_prObj?`<div style="display:flex;gap:8px;margin-top:2px">${_scoreBadge(_prObj.pace_score,500,'Pace')}${_scoreBadge(_prObj.position_score,300,'Pos')}${_scoreBadge(_prObj.consistency_score,200,'Con')}</div>`:'';
    html+=`<div class="en-queue-item" style="flex-wrap:wrap">
      <div class="en-pilot-avatar" style="background:${col};width:34px;height:34px;font-size:14.5px">${_esc(p.name.charAt(0))}</div>
      <div style="flex:1;min-width:120px">
        <div style="font-size:14.5px;color:${isCurrent?'#d0d2db':'#9ca3af'};font-family:sans-serif">${_esc(p.name)}${isCurrent?' 🟢':''}</div>
        <div style="font-size:11.5px;color:var(--text-3);font-family:sans-serif">${stints.length} stints · ${useExact?_enFmtHms(exactMs)+' pista (oficial Apex)':offMin!=null?Math.floor(offMin/60)+':'+String(offMin%60).padStart(2,'0')+' h pista (oficial Apex)':_enFmtStint(totalMs)+' pista'}${totalPitMs?' · '+_enFmtStint(totalPitMs)+' pit':''}</div>
        ${_scoreRow}
      </div>
      <div style="text-align:right;min-width:90px">
        <div style="font-size:14.5px;color:var(--text-3);font-family:monospace">${avgAll?_enFmt(avgAll):'—'}</div>
        <div style="font-size:11.5px;color:var(--state-ok);font-family:monospace">${bestAll?_enFmt(bestAll):'—'}</div>
      </div>
      ${minMs>0?`<div style="width:100%;margin-top:4px">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <div style="flex:1;height:5px;border-radius:2px;background:#1e1f25;margin-right:8px"><div style="height:100%;border-radius:2px;background:${pct>=100?'#22c55e':'#F5A623'};width:${pct}%"></div></div>
          <span style="font-size:11.5px;color:${remainCol};font-family:sans-serif;white-space:nowrap">${remainStr}</span>
        </div>
      </div>`:''}
    </div>`;
  });
  // Pilotos que Apex ve en mi kart y no están en el setup (nombre distinto)
  if(_off&&_off.unmatched.length){
    html+=`<div style="font-size:11.5px;color:var(--text-3);font-family:sans-serif;margin-top:6px">Apex ve también: ${_off.unmatched.map(d=>_esc(d.name)+' '+Math.floor(d.min/60)+':'+String(d.min%60).padStart(2,'0')).join(' · ')}</div>`;
  }
  html+=`</div>`;

  return html;
}


// ── Ficha de cualquier equipo (solo lectura) ─────────────────────────────
// Se abre pulsando el nombre del piloto o del equipo en la Clasificación (el
// resto de la fila sigue fijando). Datos del logger: vueltas con su piloto y
// paradas de toda la sesión (EnTeamSheet.build). Sin logger no hay historial.
const _EN_SHEET_TH='padding:6px 8px;font-size:10px;color:var(--text-3);text-transform:uppercase;letter-spacing:.4px;font-weight:500';
const _EN_SHEET_TD='padding:6px 8px;font-size:12px;border-top:0.5px solid #1a1b22';

async function _enTeamSheet(dorsal, ev){
  if(ev)ev.stopPropagation();
  window.Blackbox?.event('user','team-sheet',{dorsal});
  EnUi.teamSheet={dorsal:String(dorsal), tab:'stints', pilot:null, data:null, error:null, loading:true};
  _enTeamSheetRender();
  try{
    const sd=await _enLoggerSessionData(20000);
    if(!EnUi.teamSheet||EnUi.teamSheet.dorsal!==String(dorsal))return;
    if(!sd){ EnUi.teamSheet.error='nologger'; }
    else EnUi.teamSheet.data=EnTeamSheet.build(sd.laps, sd.pits, {dorsal, now:Date.now(),
      raceStart:EnSession.raceStart?.at||(typeof Logger!=='undefined'?Logger._raceStart?.at:null)||undefined,
      cleanLaps:_enCleanLaps});
  }catch(e){
    console.error('[StintPro] Ficha de equipo:',e);
    if(EnUi.teamSheet)EnUi.teamSheet.error='red';
  }
  if(EnUi.teamSheet){ EnUi.teamSheet.loading=false; _enTeamSheetRender(); }
}
function _enTeamSheetTab(tab){ if(EnUi.teamSheet){ EnUi.teamSheet.tab=tab; _enTeamSheetRender(); } }
function _enTeamSheetPilot(name){
  if(!EnUi.teamSheet)return;
  EnUi.teamSheet.pilot=name||null; EnUi.teamSheet.tab='laps'; _enTeamSheetRender();
}
function _enTeamSheetClose(){
  EnUi.teamSheet=null;
  document.getElementById('en-team-sheet-overlay')?.remove();
}

// h:mm de carrera («5:42») a partir de un desfase en ms
function _enSheetHm(ms){
  if(ms==null||!Number.isFinite(ms))return'—';
  const m=Math.max(0,Math.round(ms/60000));
  return Math.floor(m/60)+':'+String(m%60).padStart(2,'0');
}

function _enTeamSheetRender(){
  const S=EnUi.teamSheet;
  let ov=document.getElementById('en-team-sheet-overlay');
  if(!S){ ov?.remove(); return; }
  if(!ov){
    ov=document.createElement('div');
    ov.id='en-team-sheet-overlay';
    ov.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,0.75);display:flex;align-items:center;justify-content:center;z-index:999;';
    ov.onclick=e=>{ if(e.target===ov)_enTeamSheetClose(); };
    document.body.appendChild(ov);
  }
  const e=(EnSession.data.equipos||[]).find(k=>String(k.dorsal)===S.dorsal)||{dorsal:S.dorsal};
  const kc=_enKartColor(S.dorsal, e.catColor);
  const team=e.teamName&&e.teamName!==e.name?e.teamName:(e.name||'');
  const D=S.data;
  const tabBtn=(id,lbl)=>`<button onclick="_enTeamSheetTab('${id}')" style="padding:6px 12px;border-radius:6px;border:0.5px solid ${S.tab===id?'#F5A623':'#2a2b2e'};background:${S.tab===id?'#F5A62318':'transparent'};color:${S.tab===id?'#F5A623':'var(--text-3)'};font-size:12px;cursor:pointer;font-family:sans-serif">${lbl}</button>`;

  let body;
  if(S.loading)body='<div style="padding:30px;text-align:center;color:var(--text-3);font-size:12px">Cargando la carrera del equipo…</div>';
  else if(S.error==='nologger')body=`<div style="padding:24px;text-align:center;color:var(--text-3);font-size:12px;line-height:1.6">La ficha completa necesita la conexión vía logger (es quien guarda las vueltas y paradas desde la salida).<br><button onclick="_enTeamSheetClose();_enShowLapHistory(${_esc(JSON.stringify(S.dorsal))},{stopPropagation(){}})" style="margin-top:10px;padding:6px 12px;border-radius:6px;border:0.5px solid #2a2b2e;background:transparent;color:var(--text-2);cursor:pointer">Ver las vueltas que tiene el panel</button></div>`;
  else if(S.error||!D)body='<div style="padding:24px;text-align:center;color:#ef4444;font-size:12px">No se pudo cargar la carrera del equipo. Vuelve a intentarlo en unos segundos.</div>';
  else if(!D.laps.length)body='<div style="padding:24px;text-align:center;color:var(--text-3);font-size:12px">Este equipo aún no tiene vueltas grabadas.</div>';
  else if(S.tab==='pilots')body=_enTeamSheetPilotsHtml(D);
  else if(S.tab==='laps')body=_enTeamSheetLapsHtml(D, S.pilot);
  else body=_enTeamSheetStintsHtml(D);

  const tot=D&&D.laps.length?`${D.totals.laps} vueltas · ${D.totals.stops} parada${D.totals.stops===1?'':'s'}${D.totals.avgStopMs?` (media ${_enFmtStint(D.totals.avgStopMs)})`:''} · mejor ${_enFmt(D.totals.best)} · ritmo ${_enFmt(D.totals.pace)}${D.inPit?' · <span style="color:#ef4444">en boxes</span>':''}`:'';
  ov.innerHTML=`
    <div class="sp-modal" style="border-radius:12px;padding:20px;width:min(680px,95vw);max-height:88vh;display:flex;flex-direction:column">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px">
        <div style="width:34px;height:26px;border-radius:6px;background:${kc.bg};color:${kc.text};border:1.5px solid ${kc.border};display:flex;align-items:center;justify-content:center;font-weight:700;font-size:14px">${_esc(S.dorsal)}</div>
        <div style="flex:1;min-width:0">
          <div style="font-size:15px;font-weight:600;color:var(--text-1);font-family:sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${_esc(team||'Equipo '+S.dorsal)}</div>
          <div style="font-size:11.5px;color:var(--text-3);font-family:sans-serif">${e.pos&&e.pos!==99?`P${e.pos} · `:''}${e.driver||e.name?`Ahora: ${_esc(e.driver||e.name)}`:''}</div>
        </div>
        <button onclick="_enTeamSheet(${_esc(JSON.stringify(S.dorsal))})" title="Actualizar" style="background:none;border:0.5px solid #2a2b2e;border-radius:6px;color:var(--text-3);font-size:13px;cursor:pointer;padding:3px 8px">↻</button>
        <button onclick="_enTeamSheetClose()" style="background:none;border:none;color:var(--text-3);font-size:18px;cursor:pointer;padding:4px">✕</button>
      </div>
      ${tot?`<div style="font-size:11.5px;color:var(--text-2);font-family:sans-serif;margin-bottom:10px">${tot}</div>`:''}
      <div style="display:flex;gap:6px;margin-bottom:10px">${tabBtn('stints','Stints y paradas')}${tabBtn('pilots','Pilotos')}${tabBtn('laps','Vueltas')}</div>
      <div style="overflow-y:auto;flex:1;min-height:0">${body}</div>
    </div>`;
}

function _enTeamSheetStintsHtml(D){
  const rows=[...D.stints].reverse().map(s=>`
    <tr style="${s.current?'background:#F5A62310':''}">
      <td style="${_EN_SHEET_TD};color:var(--text-3)">${s.n}</td>
      <td style="${_EN_SHEET_TD};color:var(--text-1)">${_esc(s.pilot||'—')}${s.current?' <span style="color:#F5A623;font-size:10.5px">en curso</span>':''}</td>
      <td style="${_EN_SHEET_TD};color:var(--text-3);font-family:monospace;text-align:right">${_enSheetHm(s.startOffsetMs)}</td>
      <td style="${_EN_SHEET_TD};color:var(--text-1);font-family:monospace;text-align:right">${_enFmtStint(s.durationMs)}</td>
      <td style="${_EN_SHEET_TD};color:var(--text-2);text-align:right">${s.laps}</td>
      <td style="${_EN_SHEET_TD};color:#22c55e;font-family:monospace;text-align:right">${s.best?_enFmt(s.best):'—'}</td>
      <td style="${_EN_SHEET_TD};color:var(--text-1);font-family:monospace;text-align:right">${s.pace?_enFmt(s.pace):'—'}</td>
      <td style="${_EN_SHEET_TD};color:var(--text-3);font-family:monospace;text-align:right">${s.pitStopMs!=null?_enFmtStint(s.pitStopMs):s.current?'':'—'}</td>
    </tr>`).join('');
  return `<table style="width:100%;border-collapse:collapse;font-family:sans-serif">
    <thead><tr>
      <th style="${_EN_SHEET_TH};text-align:left">#</th><th style="${_EN_SHEET_TH};text-align:left">Piloto</th>
      <th style="${_EN_SHEET_TH};text-align:right" title="Hora de carrera a la que salió">Salida</th>
      <th style="${_EN_SHEET_TH};text-align:right">Duración</th><th style="${_EN_SHEET_TH};text-align:right">Vtas</th>
      <th style="${_EN_SHEET_TH};text-align:right">Mejor</th>
      <th style="${_EN_SHEET_TH};text-align:right" title="Mediana de sus vueltas limpias">Ritmo</th>
      <th style="${_EN_SHEET_TH};text-align:right" title="Duración de la parada al final del stint">Parada</th>
    </tr></thead><tbody>${rows}</tbody></table>
    <div style="font-size:10.5px;color:var(--text-3);margin-top:8px;font-family:sans-serif">Más reciente arriba. Salida = hora de carrera. Ritmo = mediana de las vueltas limpias.</div>`;
}

function _enTeamSheetPilotsHtml(D){
  const rows=D.pilots.map(p=>`
    <tr onclick="_enTeamSheetPilot(${_esc(JSON.stringify(p.name))})" style="cursor:pointer" title="Ver sus vueltas">
      <td style="${_EN_SHEET_TD};color:var(--text-1)">${_esc(p.name)}</td>
      <td style="${_EN_SHEET_TD};color:var(--text-2);text-align:right">${p.stints}</td>
      <td style="${_EN_SHEET_TD};color:var(--text-1);font-family:monospace;text-align:right">${_enSheetHm(p.driveMs)}</td>
      <td style="${_EN_SHEET_TD};color:var(--text-2);text-align:right">${p.laps}</td>
      <td style="${_EN_SHEET_TD};color:#22c55e;font-family:monospace;text-align:right">${p.best?_enFmt(p.best):'—'}</td>
      <td style="${_EN_SHEET_TD};color:var(--text-1);font-family:monospace;text-align:right">${p.pace?_enFmt(p.pace):'—'}</td>
    </tr>`).join('');
  return `<table style="width:100%;border-collapse:collapse;font-family:sans-serif">
    <thead><tr>
      <th style="${_EN_SHEET_TH};text-align:left">Piloto</th><th style="${_EN_SHEET_TH};text-align:right">Stints</th>
      <th style="${_EN_SHEET_TH};text-align:right">Al volante</th><th style="${_EN_SHEET_TH};text-align:right">Vtas</th>
      <th style="${_EN_SHEET_TH};text-align:right">Mejor</th><th style="${_EN_SHEET_TH};text-align:right">Ritmo</th>
    </tr></thead><tbody>${rows}</tbody></table>
    <div style="font-size:10.5px;color:var(--text-3);margin-top:8px;font-family:sans-serif">Al volante = suma de sus stints (h:mm). Pulsa un piloto para ver sus vueltas.</div>`;
}

// Gráfico de ritmo: cada vuelta limpia es un punto (gris; las del piloto elegido
// en naranja) y la mediana de cada stint una raya azul. Hover = <title> nativo.
function _enTeamSheetChart(D, pilot){
  const L=D.laps.filter(l=>l.clean&&l.ts);
  if(L.length<3)return'';
  const W=620,H=190,pl=52,pr=8,pt=8,pb=22;
  const xs=L.map(l=>l.ts), ys=L.map(l=>l.sec).sort((a,b)=>a-b);
  const x0=Math.min(...xs), x1=Math.max(...xs)||x0+1;
  const lo=ys[Math.floor(ys.length*0.02)], hi=ys[Math.ceil(ys.length*0.98)-1];
  const pad=Math.max(0.2,(hi-lo)*0.08), y0=lo-pad, y1=hi+pad;
  const X=t=>pl+(t-x0)/(x1-x0||1)*(W-pl-pr), Y=s=>pt+(Math.min(Math.max(s,y0),y1)-y0)/(y1-y0)*(H-pt-pb);
  const t0=EnSession.raceStart?.at||null;
  let grid='';
  for(let i=0;i<=3;i++){
    const v=y0+(y1-y0)*i/3, y=Y(v);
    grid+=`<line x1="${pl}" x2="${W-pr}" y1="${y}" y2="${y}" stroke="#1e2130" stroke-width="1"/><text x="${pl-6}" y="${y+3.5}" fill="#6b7280" font-size="10" text-anchor="end" font-family="monospace">${_enFmt(v).replace(/(\.\d)\d\d$/,'$1')}</text>`;
  }
  const hrs=(x1-x0)/3.6e6, step=hrs>12?4:hrs>6?2:1;
  if(t0)for(let h=Math.ceil((x0-t0)/3.6e6/step)*step;t0+h*3.6e6<=x1;h+=step){
    const x=X(t0+h*3.6e6); grid+=`<text x="${x}" y="${H-6}" fill="#6b7280" font-size="10" text-anchor="middle" font-family="sans-serif">${h}h</text>`;
  }
  const dots=L.map(l=>{
    const sel=pilot&&l.pilot===pilot, dim=pilot&&!sel;
    return `<circle cx="${X(l.ts).toFixed(1)}" cy="${Y(l.sec).toFixed(1)}" r="${sel?2.6:2}" fill="${sel?'#e76624':'#8b93a7'}" fill-opacity="${dim?0.18:sel?0.95:0.55}" stroke="transparent" stroke-width="5"><title>Vuelta ${l.n} · ${_enFmt(l.sec)}\n${_esc(l.pilot||'—')} · stint ${l.stint}</title></circle>`;
  }).join('');
  const segs=D.stints.filter(s=>s.pace&&s.laps>=3).map(s=>{
    const a=X(Math.max(s.startTs,x0)), b=X(Math.min(s.endTs,x1));
    return `<line x1="${a.toFixed(1)}" x2="${b.toFixed(1)}" y1="${Y(s.pace).toFixed(1)}" y2="${Y(s.pace).toFixed(1)}" stroke="#338ced" stroke-width="2" stroke-linecap="round"><title>Stint ${s.n} · ${_esc(s.pilot||'—')} · ritmo ${_enFmt(s.pace)}</title></line>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="Ritmo de vuelta a lo largo de la carrera">${grid}${dots}${segs}</svg>
    <div style="display:flex;gap:14px;font-size:10.5px;color:var(--text-3);font-family:sans-serif;margin:2px 0 10px ${pl}px">
      <span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#8b93a7;margin-right:4px"></span>vuelta</span>
      ${pilot?`<span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#e76624;margin-right:4px"></span>${_esc(pilot)}</span>`:''}
      <span><span style="display:inline-block;width:12px;height:2px;background:#338ced;vertical-align:middle;margin-right:4px"></span>ritmo del stint</span>
    </div>`;
}

function _enTeamSheetLapsHtml(D, pilot){
  const names=D.pilots.map(p=>p.name);
  const sel=`<select onchange="_enTeamSheetPilot(this.value)" style="background:#0e0f11;color:var(--text-1);border:0.5px solid #2a2b2e;border-radius:6px;padding:4px 6px;font-size:12px">
    <option value="">Todos los pilotos</option>${names.map(n=>`<option value="${_esc(n)}"${n===pilot?' selected':''}>${_esc(n)}</option>`).join('')}</select>`;
  const list=[...D.laps].reverse().filter(l=>!pilot||l.pilot===pilot);
  const best=D.totals.best;
  const rows=list.map(l=>`
    <tr>
      <td style="${_EN_SHEET_TD};color:var(--text-3)">${l.n}</td>
      <td style="${_EN_SHEET_TD};font-family:monospace;text-align:right;color:${!l.clean?'var(--text-3)':l.sec===best?'#22c55e':'var(--text-1)'}">${_enFmt(l.sec)}${!l.clean&&l.sec>=120?' <span style="font-size:10px">(parada)</span>':''}</td>
      <td style="${_EN_SHEET_TD};color:var(--text-2)">${_esc(l.pilot||'—')}</td>
      <td style="${_EN_SHEET_TD};color:var(--text-3);text-align:right">${l.stint} · v${l.inStint}</td>
    </tr>`).join('');
  return `${_enTeamSheetChart(D, pilot)}
    <div style="margin-bottom:6px">${sel}</div>
    <table style="width:100%;border-collapse:collapse;font-family:sans-serif">
      <thead><tr><th style="${_EN_SHEET_TH};text-align:left">Vta</th><th style="${_EN_SHEET_TH};text-align:right">Tiempo</th>
      <th style="${_EN_SHEET_TH};text-align:left">Piloto</th><th style="${_EN_SHEET_TH};text-align:right">Stint · vuelta</th></tr></thead>
      <tbody>${rows}</tbody></table>`;
}
