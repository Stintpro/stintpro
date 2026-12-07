// ── en-state.js — fragmento de endurance.js ──
// ── Endurance Dashboard v1.0 ─────────────────────────────────────────────────
// Basado en Sprint + funciones específicas de endurance

// ── Estado de sesión (se resetea entre carreras) ──────────────────────────
const EnSession = {
  data:             { equipos:[], leaderLap:0 }, // datos en vivo del conector
  colMapSeen:       {},   // último colMap no vacío recibido de Apex (uno vacío conserva el actual, uno no vacío lo sustituye entero)
  stintStart:       null,   // timestamp inicio stint de mi equipo
  stintFrozen:      null,   // ms congelados cuando acaba sesión
  _myPitInDetected: false,  // el freeze de stintFrozen viene de un pit-in real (no de fin de sesión)
  currentPilot:     0,      // índice del piloto actual
  stintHistory:     [],     // historial de stints completados
  posIn:            null,   // posición al entrar a pista
  stintBestLap:     null,   // mejor vuelta del stint actual
  stintLapTimes:    [],     // vueltas del stint actual
  linePasses:       {},     // dorsal → timestamp del último pase por meta
  pitOutCalibration:[],     // segundos entre pit out y siguiente pase por meta
  pitOutPending:    {},     // dorsal → timestamp del pit out (esperando primer pase)
  rivalPitOut:      {},     // dorsal → timestamp del último pit out
  pitCosts:         {},     // dorsal → [costes reales de parada en segundos (último |*| antes pit in → primer |*| tras pit out)]
  pitCounts:        {},     // dorsal → número de paradas
  pitInLastPass:    {},     // dorsal → timestamp del último |*| antes del pit in
  kartAutoState:    {},     // dorsal → {quality, badCount, stintStartIdx}
  lastTrackAvg:     null,   // último valor válido de media de pista (caché anti-parpadeo)
  myPitInAt:        null,   // timestamp real de mi pit-in (ancla el túnel de salida mientras estoy en boxes)
  raceStart:        null,   // {at, clock, source} salida oficial (com|) — ancla del stint 1
  flag:             null,   // bandera del panel de luces: 'green'|'red'|'yellow'|null
  raceStopped:      false,  // carrera detenida por bandera roja (con carrera activa)
  raceEvents:       [],     // eventos de detención/reanudación de la sesión
  messages:         [],     // sanciones y avisos de dirección de carrera (canal msg|), el más reciente primero
  msgUnread:        { mias: false, otras: false, general: false }, // luz del botón: roja parpadeante (mías) / ámbar rellena (aviso a todos) / ámbar fija (rivales)
};

// ── Historial de pilotos (logger o URL configurada en modo Apex/Replay) ──
let _enPilotHistory = null;      // null = no cargado, {} = cargado (puede estar vacío)
let _enPilotHistoryFetching = false;

async function _enFetchPilotHistory(karts, slug) {
  if (_enPilotHistoryFetching) return;
  const _rUrl = Logger?._serverUrl || (window.AppState?.loggerUrl || '').replace(/\/$/, '');
  if (!_rUrl) return;
  const names = karts.map(k => k.name).filter(n => n && n.length > 2);
  if (!names.length) return;
  _enPilotHistoryFetching = true;
  try {
    const encoded = names.map(n => encodeURIComponent(n)).join(',');
    const res = await fetch(`${_rUrl}/api/circuit/${slug}/pilots/batch?names=${encoded}`, {
      headers: await Logger._authHeaders(),
    });
    _enPilotHistory = res.ok ? await res.json() : {};
  } catch(e) { _enPilotHistory = {}; }
  _enPilotHistoryFetching = false;
}

// ── Ratings de pilotos — score 0-1000 por circuito ───────────────────────
// Cargado del logger si disponible, si no del caché localStorage (7 días)
let _enPilotRatings = {};        // nombre canónico → rating ({score,…} o número)

// Clave canónica de piloto: sin acentos, espacios colapsados, MAYÚSCULAS. Es la
// misma que usa el logger (scoring.js _canonName). Apex manda el nombre en vivo
// con acentos ("RUBEN CONCEIÇAO") y el logger lo guarda sin ellos ("RUBEN
// CONCEICAO"): buscando por nombre exacto el piloto se quedaba sin score y la
// calidad de kart le aplicaba la regla de "sin datos" (umbral ±1,0 s).
function _enCanonName(n){
  return String(n||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' ').trim().toUpperCase();
}
// Mapa de ratings con clave canónica, desde la lista del logger o desde un mapa
// ya guardado (caché de localStorage con las claves antiguas).
function _enRatingsMap(src){
  const map={};
  const put=(name,r)=>{ const k=_enCanonName(name); if(k&&!(k in map))map[k]=r; };
  if(Array.isArray(src))src.forEach(p=>{ if(p&&p.name)put(p.name,p); });
  else if(src&&typeof src==='object')Object.keys(src).forEach(k=>put(k,src[k]));
  return map;
}
// Rating de un piloto por su nombre tal cual llega de Apex (o null).
function _enRatingOf(name){
  if(name==null)return null;
  const R=_enPilotRatings;
  if(Object.prototype.hasOwnProperty.call(R,name))return R[name]??null;
  const k=_enCanonName(name);
  return Object.prototype.hasOwnProperty.call(R,k)?(R[k]??null):null;
}
let _enPilotRatingsFetching = false;
const _RATINGS_TTL = 7 * 24 * 3600 * 1000;

async function _enFetchPilotRatings(slug) {
  if (_enPilotRatingsFetching) return;

  // Intentar del logger si está disponible (o URL configurada en AppState para modo Apex/Replay)
  const _rUrl = Logger?._serverUrl || (window.AppState?.loggerUrl || '').replace(/\/$/, '');
  if (_rUrl) {
    try {
      _enPilotRatingsFetching = true;
      const res = await fetch(`${_rUrl}/api/circuit/${slug}/pilot-ratings`, {
        headers: await Logger._authHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        const map = _enRatingsMap(data);
        _enPilotRatings = map;
        // Guardar en caché para cuando no haya logger
        try {
          localStorage.setItem(`stintpro_ratings_${slug}`, JSON.stringify({ ts: Date.now(), data: map }));
        } catch(e) {}
        _enPilotRatingsFetching = false;
        return;
      }
    } catch(e) {}
    _enPilotRatingsFetching = false;
  }

  // Fallback: caché localStorage
  try {
    const raw = localStorage.getItem(`stintpro_ratings_${slug}`);
    if (raw) {
      const { ts, data } = JSON.parse(raw);
      if (Date.now() - ts < _RATINGS_TTL) { _enPilotRatings = _enRatingsMap(data); return; }
    }
  } catch(e) {}
}

function _enScoreColor(score) {
  if (score == null) return '#475569';
  if (score >= 800)  return '#22c55e';
  if (score >= 600)  return '#84cc16';
  if (score >= 400)  return '#fbbf24';
  if (score >= 200)  return '#f97316';
  return '#ef4444';
}

// ── Configuración del box (persistente en la sesión) ──────────────────────
const EnBox = {
  config:         { type:'line', positions:4, columns:2 },
  grid:           null,  // box como rejilla fija de sitios (EnBoxModel.gridCreate) — el ESTADO
  queue:          [],    // derivada de grid: [{quality, dorsal, time, w}] con w = prob. de estar en el box
  queueInited:    false,
  swapped:        {},    // dorsal → true: su parada en curso ya hizo el intercambio en el pit in
  pending:        {},    // dorsal → {lapIdx}: sorteo a confirmar con el ritmo del rival (gridResolve)
  pitDuration:    180,   // duración de parada en segundos (marca la organización)
  _pitDurUserSet: false, // el usuario editó la duración a mano → no auto-sobrescribir con la de Apex (otr)
  pilotMinTime:   0,     // minutos mínimos por piloto
  totalStops:     3,     // paradas obligatorias totales de la carrera
  stratConfigured:false, // si el usuario ya configuró stint min/max
};

// ── Estado de la UI (display e interacción del usuario) ───────────────────
const EnUi = {
  tab:           'grid', // 'grid' | 'team' | 'strat' | 'adv'
  pinned:        null,   // dorsal fijado para seguimiento visual
  sortMode:      'pos',  // 'pos' | 'm5v'
  kartQuality:   {},     // dorsal → 'good'|'neutral'|'bad'|'auto'|null (overrides manuales)
  excludedFromAvg:{},    // dorsal → true si excluido de la media de pista
  excludedCategories:{}, // categoría → true si toda la clase se excluye de la media
};

// ── Timers (handles — no son estado de dominio) ───────────────────────────
let _enTimer      = null;
let _enLastRenderAt = 0;   // ts del último render en vivo — techo del throttle (_enScheduleRender)
let _enClockTimer = null;
let _enSimTimer   = null;
let _enBarTimer   = null;
let _enAdvRafId   = null;
let _enAdvPlanTimer = null;

// ── Estilos ───────────────────────────────────────────────────────────────
function _enInjectStyles(){
  if(document.getElementById('en-styles'))return;
  const s=document.createElement('style');
  s.id='en-styles';
  s.textContent=`
    /* El chrome compartido con el otro modo vive en src/panel.css.
       Aquí solo lo específico de endurance. */
    .en-kpis{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;width:100%;-webkit-app-region:no-drag;}
    .en-thead{display:grid;column-gap:10px;padding:5px 14px;border-bottom:0.5px solid #1a1b20;flex-shrink:0;overflow-x:auto;scrollbar-width:none;}
    .en-thead::-webkit-scrollbar{display:none;}
    .en-thead span{font-size:11.5px;color:var(--text-3);text-transform:uppercase;letter-spacing:0.5px;text-align:right;}
    .en-col-bar{position:relative;flex-shrink:0;}
    .en-col-btn{cursor:pointer;}
    .en-col-panel{position:absolute;z-index:50;top:30px;left:0;border:0.5px solid var(--glass-border);border-radius:10px;padding:10px 12px;display:flex;gap:18px;}
    .en-col-title{font-size:10px;color:#F5A623;text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px;white-space:nowrap;}
    .en-col-item{display:flex;align-items:center;gap:7px;font-size:12px;color:var(--text-2);padding:3px 0;cursor:pointer;white-space:nowrap;}
    .en-col-item.en-col-off{opacity:.45;cursor:default;}
    .sp-body{overflow-y:auto;overflow-x:auto;flex:1;}
    .en-row{display:grid;column-gap:10px;padding:4px 14px;border-bottom:0.5px solid #111213;align-items:center;cursor:pointer;position:relative;}
    .en-row:nth-child(odd){background:rgba(255,255,255,0.01);}
    .en-row:hover{background:#15161d!important;}
    .sp-cls{font-size:12px;color:var(--text-3);text-align:center;}
    /* Pantallas estrechas (iPad y similares, no afecta a Electron/desktop ≥1100px):
       columnas y fuentes del grid de clasificación reducidas para que las 13
       quepan sin solaparse ni cortarse fuera de la pantalla. */
    /* Un selector movido a un fichero que carga antes (panel.css) invierte su orden
       respecto a un @media que lo redeclara aquí: el @media y el selector base tienen
       que vivir en el mismo fichero, o el @media empieza a ganar donde antes perdía.
       .sp-pos, .sp-name, .sp-t y .sp-gap viven ahora en panel.css: sus reglas quedan
       fuera de este bloque a propósito, para no reactivar un tamaño que era letra
       muerta antes de esta rama. */
    /* Tramo medio (901–1180px, iPad en horizontal): la letra NO baja; solo se
       estrechan huecos y márgenes. Los anchos por columna salen de widthMid
       (en-columns.js) para que al piloto le queden >=200px a 1024px. */
    @media (max-width:1180px){
      .en-thead,.en-row{column-gap:6px;padding-left:10px;padding-right:10px;}
    }
    @media (max-width:900px){
      /* KPIs (iPad en vertical): 3 por fila en vez de 5 apretados; con 1fr a
         secas la baldosa con subtítulo largo empujaba la rejilla fuera de pantalla. */
      .en-kpis{grid-template-columns:repeat(3,minmax(0,1fr));}
      .en-thead,.en-row{column-gap:4px;padding-left:8px;padding-right:8px;}
      .en-thead span{font-size:10px;}
      .en-kart{width:26px;height:20px;font-size:12px;}
      .sp-vtas,.en-m5,.en-delta,.sp-pitc{font-size:12px;}
      /* Tiempos y gaps (iPad en vertical): a su tamaño de escritorio no caben en
         widthNarrow y se montaban en la columna vecina. Acotado a .en-row porque
         .sp-t/.sp-gap también los usa el panel sprint. */
      .en-row .sp-t,.en-row .sp-gap{font-size:12px;}
      .en-row .en-m5{font-size:11.5px;}
    }
    @media (max-width:600px){
      .en-kpis{grid-template-columns:repeat(2,minmax(0,1fr));}
    }
    .en-kart{display:inline-flex;align-items:center;justify-content:center;width:30px;height:22px;border-radius:5px;font-size:13.5px;font-weight:700;margin:auto;cursor:pointer;position:relative;}
    .en-kart-q{position:absolute;top:-3px;right:-3px;font-size:8.5px;line-height:1;}
    .en-kart-q-lean{width:8px;height:8px;border-radius:2px;background:#86efac;box-shadow:0 0 0 1px #14532d;}
    .en-info-btn{flex-shrink:0;font-size:11px;font-weight:700;color:#F5A623;background:#1a1500;border:1px solid #3a2800;border-radius:50%;width:16px;height:16px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;line-height:1;font-style:normal;}
    .en-info-btn:hover{background:#1a2d4a;}
    .sp-vtas{font-size:13.5px;color:var(--text-2);text-align:right;font-family:monospace;}
    /* Vueltas contadas por StintPro (Apex no manda contador en esta sesión):
       mismo gris apagado que las columnas calculadas, para que no se confunda
       con el dato oficial de un vistazo. */
    .sp-vtas-prop{color:var(--text-3);}
    .en-m5{font-size:13.5px;text-align:right;font-family:monospace;color:var(--text-3);}
    .en-delta{font-size:12.5px;text-align:right;font-family:monospace;}
    .sp-pitc{font-size:13.5px;color:var(--text-2);text-align:right;font-family:monospace;}
    .en-myrow{background:linear-gradient(90deg,rgba(245,166,35,0.28),rgba(245,166,35,0.07) 55%,transparent)!important;box-shadow:inset 4px 0 0 0 #F5A623;}
    .en-myrow:nth-child(odd){background:linear-gradient(90deg,rgba(245,166,35,0.32),rgba(245,166,35,0.08) 55%,transparent)!important;}
    /* Pestañas */
    .en-tabs{display:flex;border-bottom:0.5px solid #1a1b20;flex-shrink:0;}
    .en-tab{flex:1;padding:8px 0;text-align:center;font-size:12.5px;color:var(--text-3);cursor:pointer;font-family:sans-serif;transition:all .15s;border:0.5px solid transparent;}
    .en-tab:hover{color:var(--text-2);}
    .en-tab.active{color:#F5A623;border-color:var(--glass-border);border-radius:8px;}
    /* Vista equipo */
    .en-team{padding:14px 18px;overflow-y:auto;flex:1;}
    .en-team-card{border:0.5px solid var(--glass-border);border-radius:8px;padding:14px;margin-bottom:12px;}
    .en-team-title{font-size:12.5px;color:var(--text-3);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:10px;font-family:sans-serif;}
    .en-pilot-current{display:flex;align-items:center;gap:14px;margin-bottom:10px;}
    .en-pilot-avatar{width:36px;height:36px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:17.5px;font-weight:700;color:#fff;}
    .en-pilot-info{flex:1;}
    .en-pilot-name{font-size:16.5px;font-weight:500;color:var(--text-1);font-family:sans-serif;}
    .en-pilot-sub{font-size:12.5px;color:var(--text-3);font-family:sans-serif;margin-top:2px;}
    .en-change-btn{padding:8px 18px;border-radius:6px;border:none;font-size:13.5px;font-weight:600;cursor:pointer;font-family:sans-serif;transition:all .15s;}
    .en-queue-item{display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:0.5px solid #111;}
    .en-queue-item:last-child{border-bottom:none;}
    .en-queue-num{width:20px;height:20px;border-radius:50%;background:#1e1f25;color:var(--text-3);font-size:11.5px;display:flex;align-items:center;justify-content:center;font-weight:600;}
    .en-queue-name{font-size:14.5px;color:var(--text-2);font-family:sans-serif;flex:1;}
    .en-queue-stat{font-size:11.5px;color:var(--text-3);font-family:monospace;}
    .en-stint-row{display:grid;grid-template-columns:24px 1fr 62px 46px 82px 82px 64px 48px;padding:6px 0;border-bottom:0.5px solid #111;align-items:center;font-size:13.5px;font-family:monospace;}
    .en-stint-row:last-child{border-bottom:none;}
    .en-stint-head{color:var(--text-3);font-size:11.5px;text-transform:uppercase;font-family:sans-serif;letter-spacing:0.5px;}
    /* Estrategia */
    .en-strat{padding:14px 18px;overflow-y:auto;flex:1;}
    .en-strat-card{border:0.5px solid var(--glass-border);border-radius:8px;padding:14px;margin-bottom:12px;}
    .en-strat-title{font-size:12.5px;color:var(--text-3);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:10px;font-family:sans-serif;}
    .en-prob-bar{height:8px;border-radius:4px;background:#1e1f25;overflow:hidden;margin:8px 0;}
    .en-prob-fill{height:100%;border-radius:4px;transition:width 0.3s;}
    .en-pit-kart{display:inline-flex;align-items:center;justify-content:center;width:36px;height:28px;border-radius:6px;font-size:13.5px;font-weight:700;margin:3px;}
    .en-pred-row{display:flex;align-items:center;gap:10px;padding:6px 0;border-bottom:0.5px solid #111;font-family:sans-serif;}
    .en-pred-row:last-child{border-bottom:none;}
  `;
  document.head.appendChild(s);
}


// ── Vueltas restantes estimadas ──────────────────────────────────────────
function _enEstLaps(trackAvg){
  if(!trackAvg||!window.ApexClock||!window.ApexClock._synced)return null;
  const remaining=window.ApexClock.remainingMs();
  if(!remaining||remaining<=0||window.ApexClock.isCountUp())return null;
  return Math.floor(remaining/1000/trackAvg);
}

// ── Vueltas en stint actual (mi equipo) ──────────────────────────────────
function _enStintLaps(myKart){
  if(!myKart||!EnSession.stintStart)return 0;
  // null = base sin fijar. En el primer stint (sin paradas) la base es la salida
  // (0 vueltas); con paradas y sin pit-out visto, lo mejor que hay es el
  // contador actual (cuenta desde aquí: un mínimo).
  if(EnSession.data._stintStartTours==null&&myKart.tours>0){
    const firstStint=EnSession.stintHistory.length===0&&!(myKart.standsCount>0);
    EnSession.data._stintStartTours=firstStint?0:myKart.tours;
  }
  if(EnSession.data._stintStartTours==null)return 0;
  return Math.max(0, myKart.tours-EnSession.data._stintStartTours);
}

// ── Rebufo: quitar vueltas con tráfico (en-traffic.js) ─────────────────────
// Las vueltas en tren (rebufo, más rápidas) o bloqueadas (atascado, más
// lentas) no dicen nada del kart. Red de seguridad: si al quitarlas quedan
// menos de 3, se usan todas — un kart que va todo el stint en tren no se queda
// sin calidad. Sin motor cargado (tests, sprint) devuelve las vueltas intactas.
function _enTrafficFilter(dorsal, laps){
  const T=typeof EnTraffic!=='undefined'?EnTraffic:null;
  if(!T||!laps||!laps.length)return laps;
  const kept=laps.filter(t=>!T.isTraffic(dorsal,t));
  return kept.length>=3?kept:laps;
}

// Segundos con coma decimal (0,4) y regalo con signo tipográfico (−0,21).
function _enTrafficSec(x){ return x.toFixed(1).replace('.',','); }
function _enTrafficGift(g){ return (g<0?'−':'+')+Math.abs(g).toFixed(2).replace('.',','); }

// Glifo + tooltip de la ÚLTIMA vuelta de un kart: ≋ en tren, ▮ bloqueada,
// null si fue limpia o no hay dato. La coletilla "(fuera de calidad y media)"
// solo si el filtro la quitó de verdad (no con la red de seguridad activa).
function _enTrafficMark(e){
  const T=typeof EnTraffic!=='undefined'?EnTraffic:null;
  if(!T||!e||!e.lastLap)return null;
  const r=T.tagOf(e.dorsal, Math.round(e.lastLap*1000));
  if(!r||r.tag==='clean')return null;
  const hist=e.lapHistory||[];
  const tail=_enTrafficFilter(e.dorsal, hist)!==hist?' (fuera de calidad y media)':'';
  if(r.tag==='train'){
    const g=T.giftToday();
    const gift=g.giftSec==null?'midiendo…'
      :`${_enTrafficGift(g.giftSec)} s/vuelta · Vuelta limpia est.: ~${_enFmt(e.lastLap-g.giftSec)}`;
    return {glyph:'≋', tip:`En tren tras #${r.aheadDorsal} a ${_enTrafficSec(r.gapEnd)} s · Rebufo hoy: ${gift}${tail}`};
  }
  return {glyph:'▮', tip:`Bloqueado: alcanzó a #${r.aheadDorsal} (de ${_enTrafficSec(r.gapStart)} s a ${_enTrafficSec(r.gapEnd)} s)${tail}`};
}

// Línea "Rebufo hoy" del popup de Media pista (cadena vacía sin motor).
function _enTrafficGiftLine(){
  const T=typeof EnTraffic!=='undefined'?EnTraffic:null;
  if(!T)return'';
  const g=T.giftToday();
  if(g.giftSec==null)return`Rebufo hoy: midiendo… (${Math.min(g.nTrain,100)}/100 vueltas en tren)`;
  return`Rebufo hoy: ${_enTrafficGift(g.giftSec)} s/vuelta (${g.nTrain} en tren · ${g.nClean} limpias)`;
}

// ── Media de pista en vivo (usando últimas vueltas de todos) ──────────────
function _enTrackAvgLive(eq){
  const laps=[];
  eq.forEach(e=>{
    // Excluir: en pit, saliendo de pit, vueltas >180s, dorsales excluidos
    // manualmente, y karts cuya categoría esté excluida en bloque. Un kart sin
    // categoría nunca cae por esta última vía (solo por dorsal).
    const m5=_enAvg5(_enTrafficFilter(e.dorsal, e.lapHistory));
    const catExcluded=e.category&&EnUi.excludedCategories[e.category];
    if(m5&&m5<180&&!e.pit&&e.pitState!=='out'&&!EnUi.excludedFromAvg[e.dorsal]&&!catExcluded)laps.push(m5);
  });
  if(laps.length<2)return null;
  laps.sort((a,b)=>a-b);
  // Media recortada al 10%: descarta el 10% más rápido y el 10% más lento
  const cut=Math.max(1,Math.round(laps.length*0.1));
  const trimmed=laps.length>=3?laps.slice(cut, laps.length-cut):laps;
  const result=trimmed.reduce((a,b)=>a+b,0)/trimmed.length;
  EnSession.lastTrackAvg=result;
  return result;
}

// ── Color de categoría (acento sobre chip oscuro) ──────────────────────────
// Apex manda la categoría como el color del dorsal (ver notcToHex en
// apex-protocol.js). Ese #RRGGBB llega por e.catColor. Aquí se convierte en un
// acento que encaja con el cristal oscuro: el TONO de la categoría en el texto
// (+ tinte de fondo) y un borde medio. El borde solo se ve así cuando la calidad
// del kart es neutra: en el render (en-grid.js) la calidad buena/mala/regular
// pisa el borde (verde/amarillo/rojo), así que la categoría no compite con ella.
function _enHexToHsl(hex){
  const m=/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex||'');
  if(!m)return null;
  const r=parseInt(m[1],16)/255,g=parseInt(m[2],16)/255,b=parseInt(m[3],16)/255;
  const max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min;
  let h=0;
  if(d){
    if(max===r)h=((g-b)/d)%6;
    else if(max===g)h=(b-r)/d+2;
    else h=(r-g)/d+4;
    h*=60; if(h<0)h+=360;
  }
  const l=(max+min)/2;
  const s=d===0?0:d/(1-Math.abs(2*l-1));
  return {h,s,l};
}
function _catAccent(catColor){
  const hsl=_enHexToHsl(catColor); if(!hsl)return null;
  const h=Math.round(hsl.h);
  const css=(sat,lig)=>`hsl(${h},${Math.round(sat*100)}%,${Math.round(lig*100)}%)`;
  const s=Math.max(0.45,hsl.s);
  return {
    bg:     css(Math.min(s,0.55),0.13),  // tinte muy oscuro del tono
    text:   css(Math.min(s,0.90),0.68),  // versión clara y legible = señal de categoría
    border: css(Math.min(s,0.60),0.30),  // tono medio (solo visible en calidad neutra)
  };
}

// ── Kart quality ──────────────────────────────────────────────────────────
// Con catColor (categoría de Apex) → acento de categoría: dos karts de la misma
// clase comparten tono (color PURO de categoría). Sin él (monoclase) → paleta
// decorativa por dorsal de siempre (cada kart un color, para seguirlo con la vista).
function _enKartColor(dorsal, catColor){
  if(catColor){ const a=_catAccent(catColor); if(a) return a; }
  const colors=[
    {bg:'#0f1e2e',text:'#60a5fa',border:'#1e3f60'},
    {bg:'#2a0f0f',text:'#f87171',border:'#5f1e1e'},
    {bg:'#0f2a15',text:'#86efac',border:'#1e5f2a'},
    {bg:'#2a2a0f',text:'#fde68a',border:'#5f5a1e'},
    {bg:'#1a0f2a',text:'#c4b5fd',border:'#3a1e5f'},
    {bg:'#0f1a2a',text:'#93c5fd',border:'#1e3a5f'},
    {bg:'#2a1a0f',text:'#fdba74',border:'#5f3a1e'},
    {bg:'#0f2a2a',text:'#6ee7b7',border:'#1e5f5f'},
    {bg:'#2a0f20',text:'#f9a8d4',border:'#5f1e3a'},
    {bg:'#1a2a0f',text:'#bef264',border:'#3a5f1e'},
    {bg:'#1f0f2a',text:'#d8b4fe',border:'#4a1e5f'},
    {bg:'#0f2a20',text:'#5eead4',border:'#1e5f4a'},
    {bg:'#2a1f0f',text:'#fcd34d',border:'#5f4a1e'},
    {bg:'#0f1f2a',text:'#7dd3fc',border:'#1e4a5f'},
    {bg:'#2a0f15',text:'#fda4af',border:'#5f1e2a'},
  ];
  const n=parseInt(dorsal)||0;
  return colors[n%colors.length];
}

function _enToggleQuality(dorsal, ev){
  ev.stopPropagation();
  const cur=EnUi.kartQuality[dorsal]||null;
  if(!cur)EnUi.kartQuality[dorsal]='good';
  else if(cur==='good')EnUi.kartQuality[dorsal]='neutral';
  else if(cur==='neutral')EnUi.kartQuality[dorsal]='bad';
  else if(cur==='bad')EnUi.kartQuality[dorsal]='auto';
  else EnUi.kartQuality[dorsal]=null;
  _enRender();
}

// ── Máquina de estados del stint (pit in/out) ────────────────────────────
// Debe correr en CADA tick, incluso con override manual activo, para que
// stintStartIdx siga al kart físico. Sin esto, al volver de un override a
// 'auto' se evaluarían vueltas del kart anterior como si fueran del actual (B4).
// Devuelve el objeto de estado del dorsal (nunca null si e.lapHistory existe).
const _EN_LAP_CAP=1500; // tope de lapHistory (apex-protocol.js / _enMergeLapHistory)
function _enTrackKartStint(e){
  if(!e||!e.lapHistory)return null;
  if(!EnSession.kartAutoState[e.dorsal])EnSession.kartAutoState[e.dorsal]={quality:null,badCount:0,stintStartIdx:0};
  const state=EnSession.kartAutoState[e.dorsal];

  // Historial lleno (tope de 1500): cada vuelta nueva entra por el final y la
  // más antigua sale por delante, así que la longitud no cambia y el índice
  // absoluto de inicio de stint hay que correrlo una posición por vuelta.
  // Una vuelta nueva = cambio de lastLapAt (pase por meta).
  const len=e.lapHistory.length;
  if(len>=_EN_LAP_CAP&&state._seenLen>=_EN_LAP_CAP&&e.lastLapAt&&state._seenLapAt&&e.lastLapAt!==state._seenLapAt){
    state.stintStartIdx=Math.max(0,(state.stintStartIdx||0)-1);
  }
  state._seenLen=len;
  if(e.lastLapAt)state._seenLapAt=e.lastLapAt;

  // Pit IN: guardar calidad previa (para tracking de box)
  if(e.pitState==='in'){
    // Kart rechazado (stint corto sin deuda, marcado en el pit in por
    // _enRejectionAtPitIn): manda sobre la calidad por vueltas del kart que deja.
    if(state.quality&&!state.rejected)state.prePitQuality=state.quality;
    // Norma del equipo: al ENTRAR (una sola vez aunque 'in' dure varios ticks)
    // se guarda el Δ del stint que acaba, si fue un stint de verdad. Los
    // rechazos (pocas vueltas) no son la norma del equipo.
    if(!state._stintRecorded){
      if(state.curN>=_EN_NORM_MIN_LAPS&&Number.isFinite(state.curD)){
        (state.stintNorms||(state.stintNorms=[])).push(state.curD);
        if(state.stintNorms.length>30)state.stintNorms.shift();
        if(state.curDrv){
          const dn=(state.drvNorms||(state.drvNorms={}));
          (dn[state.curDrv]||(dn[state.curDrv]=[])).push(state.curD);
          if(dn[state.curDrv].length>15)dn[state.curDrv].shift();
        }
      }
      state._stintRecorded=true;
    }
    return state;
  }

  // Pit OUT: kart NUEVO → reset total SOLO en la transición
  if(e.pitState==='out'){
    if(state._lastPitState!=='out'){
      state.quality=null;
      state.badCount=0;
      state.prePitQuality=null;
      state.stintStartIdx=e.lapHistory.length; // las vueltas anteriores son del kart viejo
      state.lastEvalKey=null;                  // fuerza reevaluar el kart nuevo (gate B1)
      state.curD=null; state.curN=0;           // Δ del stint nuevo, aún sin vueltas
      state.rejected=null;                     // la marca de rechazo era del kart viejo
      state.lastCalc=null;                     // números del kart viejo
      state._stintRecorded=false;              // stintNorms se conserva: es del equipo
    }
    state._lastPitState='out';
    // 'out' puede persistir muchos ticks sin sr/su. No reseteamos de nuevo:
    // si ya hay vueltas del kart nuevo se evalúa normal, si no, retorna null abajo.
  } else {
    state._lastPitState=e.pitState||null;
    // De vuelta en pista (aunque Apex se saltara el 'out'): la marca de rechazo
    // era del kart que dejó en el box, no del que lleva ahora.
    if(!e.pitState&&!e.pit)state.rejected=null;
  }
  return state;
}

// ── Calidad automática del kart ──────────────────────────────────────────

// Calidad de un tramo de vueltas suelto (p.ej. el stint en que un rival llevó el
// kart que dejó en el box), sin tocar el estado vivo de ese dorsal ni sus
// overrides manuales: se evalúa con una clave temporal y se borra.
// Vuelta rápida del stint ACTUAL de un kart (segundos o null): sus vueltas desde
// el último pit out (stintStartIdx), limpias como en EnBoxModel.stintBest.
function _enStintBestOf(e){
  if(!e||!e.lapHistory||!window.EnBoxModel)return null;
  const st=EnSession.kartAutoState[e.dorsal];
  const from=Math.min(st?.stintStartIdx||0, e.lapHistory.length);
  return EnBoxModel.stintBest(e.lapHistory.slice(from));
}

function _enQualityOfLaps(e, laps, trackAvg){
  if(!laps||laps.length<_EN_MIN_CLEAN)return null;
  const key='__tramo_'+(e&&e.dorsal);
  try{ return _enAutoKartQuality({dorsal:key, name:e&&e.name, lapHistory:laps, pitState:null}, trackAvg); }
  finally{ delete EnSession.kartAutoState[key]; }
}

// Regla medida en la 26H Alcanede (2026-11, tools/_replays/alcanede-calidad):
//  · Calentamiento: tras cada parada las vueltas lanzadas van más lentas sin que
//    el kart tenga culpa (v1 +0,36 · v2 +0,19 · v3 +0,13 · v4 +0,08 · v5 +0,06).
//  · Norma del equipo: frente a la media de pista se mide sobre todo al equipo
//    (y a su categoría); frente a sus propios stints anteriores se mide el kart.
//    Con ±0,2 s acierta el 67 % de los "malo" y el 81 % de los "bueno" a 5
//    vueltas (la regla de pista: 59 % y casi nunca marcaba buenos).
const _EN_WARMUP=[0.36,0.19,0.13,0.08,0.06];
const _EN_NORM_MIN_LAPS=8;    // vueltas limpias para que un stint cuente como norma
const _EN_NORM_MIN_STINTS=2;  // stints previos para usar la norma (si no, pista)
const _EN_NORM_THR=0.2;
// Bueno con algo más de margen (2026-12-06, a petición del usuario: «que pille
// alguno más»); el malo sigue en 0,2 s.
const _EN_GOOD_THR=0.15;
const _EN_TRACK_THR=1.0;      // sin norma: Δ frente a la pista, solo casos claros
// Vueltas limpias del stint antes de opinar (2026-12-07; antes 3). Banco
// tools/_replays/detector-banco.js, 6 carreras: con 3 vueltas el detector daba
// 2,7 malos por cada bueno y los malos acertaban el 48 % (azar 33 %); a 5
// vueltas, y midiendo el stint igual que la norma, aciertan el 55 % con un 27 %
// menos de falsas alarmas; los buenos siguen en el 67 %.
const _EN_MIN_CLEAN=5;

// Prueba neutral (2026-11-10, 10 carreras con nombre de piloto: mismo piloto con
// karts distintos): comparar a cada piloto con SUS stints anteriores acierta el
// 59 % de los malos y el 66 % de los buenos; la norma del equipo, 49 % / 55 %.
// El score histórico del piloto NO entra: como umbral bajaba al 42 % (azar 33 %)
// y como ritmo esperado no predecía (r −0,38). Se queda para el ranking.
//
// Clave del piloto del stint: en mi equipo, el piloto elegido en el panel
// (Apex a menudo solo manda el nombre del equipo); en los demás, el nombre que
// manda Apex. La norma por piloto solo se usa si el dorsal ha mostrado ≥2
// nombres: con uno solo, ese nombre es el del equipo.
function _enStintDriverKey(e){
  const cfg=typeof window!=='undefined'?window.AppState?.config:null;
  if(cfg&&cfg.myDorsal!=null&&String(e.dorsal).trim()===String(cfg.myDorsal).trim()){
    const p=cfg.pilotos?.[EnSession.currentPilot]?.name;
    if(p)return _enCanonName(p);
  }
  const n=e.driver||e.name;
  return n?_enCanonName(n):null;
}

function _enMedianOf(a){
  if(!a.length)return NaN;
  const b=[...a].sort((x,y)=>x-y), m=b.length>>1;
  return b.length%2?b[m]:(b[m-1]+b[m])/2;
}

// Datos de la decisión de calidad: los usan _enAutoKartQuality y el tooltip,
// así el color y su explicación salen siempre de los mismos números (B3).
function _enQualityCalc(e, state, clean, trackAvg){
  const corr=clean.map((t,i)=>t-(_EN_WARMUP[i]||0));
  const avg5raw=clean.slice(-5).reduce((a,b)=>a+b,0)/Math.min(5,clean.length);
  const degraded=avg5raw>Math.min(...clean)+2.0;  // degradación mecánica
  // Δ del stint para la norma: sin las 2 primeras vueltas, si hay de sobra
  const dNorm=_enMedianOf(corr.length>4?corr.slice(2):corr)-trackAvg;

  // El stint actual se mide IGUAL que la norma (sin las 2 primeras vueltas): con
  // todas, el calentamiento que la tabla no corrige del todo hacía ver el kart
  // ~0,26 s más lento que su norma de media y sobraban «malos» (banco 2026-12-07).
  const own=med=>dNorm-med;
  const dn=state?.drvNorms?.[state?.curDrv]||[];
  const multiDrv=state?.drvSeen&&Object.keys(state.drvSeen).length>=2;
  if(multiDrv&&dn.length>=1){
    const norm=_enMedianOf(dn);
    return {mode:'driver', own:own(norm), norm, nNorm:dn.length, drv:state.curDrv, threshold:_EN_NORM_THR, thrGood:_EN_GOOD_THR, degraded, dNorm, n:clean.length};
  }
  const norms=state?.stintNorms||[];
  if(norms.length>=_EN_NORM_MIN_STINTS){
    const norm=_enMedianOf(norms);
    // newDrv: el dorsal cambia de piloto pero ESTE aún no tiene stints: solo hay
    // norma del equipo. Ahí un «bueno» acierta como el azar (GC 44 %, Campillos
    // 32 %, Los Santos 29 %; KIP 62 %) → se queda en verde claro (2026-12-06).
    return {mode:'norm', own:own(norm), norm, nNorm:norms.length, threshold:_EN_NORM_THR, thrGood:_EN_GOOD_THR, newDrv:!!multiDrv, drv:state?.curDrv, degraded, dNorm, n:clean.length};
  }

  // Sin norma (inicio de carrera, conectar tarde): Δ frente a la pista con un
  // umbral ancho, que solo marca los casos claros y SOLO como malo (frente a
  // la pista un «bueno» es casi siempre un piloto rápido). Piloto regular → M5v;
  // irregular → mejor vuelta del stint.
  const last5=corr.slice(-5);
  const avg5=last5.reduce((a,b)=>a+b,0)/last5.length;
  const stintBest=Math.min(...corr), mx=Math.max(...corr);
  const isReliable=(mx-stintBest)<0.5;
  const ref=isReliable?avg5:stintBest;
  return {mode:'track', ref, delta:ref-trackAvg, avg5, stintBest, isReliable, threshold:_EN_TRACK_THR, degraded, dNorm, n:clean.length};
}


function _enAutoKartQuality(e, trackAvg){
  if(!trackAvg||!e.lapHistory||e.lapHistory.length<3)return null;

  const state=_enTrackKartStint(e);
  if(!state)return null;

  // En boxes: mostrar la calidad previa (el kart entregado, para tracking de box)
  if(e.pitState==='in')return state.prePitQuality||state.quality||null;

  // Solo vueltas del KART ACTUAL (desde el último pit out)
  const startIdx=Math.min(state.stintStartIdx||0, e.lapHistory.length);
  const stintLaps=_enTrafficFilter(e.dorsal, e.lapHistory.slice(startIdx));
  const clean=_enCleanLaps(stintLaps);
  if(clean.length<_EN_MIN_CLEAN)return null;

  // Gate B1: la histéresis (badCount) y el cálculo avanzan SOLO cuando entra
  // una vuelta nueva. La función se llama 6-8 veces por render (grid +
  // estrategia); sin este gate el badCount subía en cada llamada y las "5
  // vueltas de gracia" del kart bueno se gastaban en 1-2 s con los mismos
  // datos. Ahora la histéresis cuenta vueltas reales, no renders.
  //
  // La llave incluye stintStartIdx (no solo la longitud) para que CUALQUIER
  // cambio de kart invalide el caché, incluidos los escritores externos del
  // índice — p.ej. la reconstrucción desde stintLapCount al reconectar con el
  // logger (en-strategy.js, snapshot _isHistory), que no conoce este caché.
  // Con el historial lleno la longitud no crece, pero stintStartIdx se corre
  // con cada vuelta nueva (_enTrackKartStint), así que la llave sigue cambiando.
  const evalKey=startIdx+':'+e.lapHistory.length;
  if(state.lastEvalKey===evalKey)return state.quality;
  state.lastEvalKey=evalKey;

  const drv=_enStintDriverKey(e);
  if(drv)(state.drvSeen||(state.drvSeen={}))[drv]=1;
  state.curDrv=drv;
  const c=_enQualityCalc(e, state, clean, trackAvg);
  state.curD=c.dNorm; state.curN=c.n;
  state.lastCalc=c;   // el tooltip explica ESTOS números, los que decidieron el color

  let instant=null;
  if(c.mode==='norm'||c.mode==='driver'){
    if(c.own<-(c.thrGood??c.threshold))instant=c.newDrv?'neutral':'good';
    else if(c.own>c.threshold)instant='bad';
  } else {
    // Sin norma solo se marca MALO. Prueba neutral 2026-11-22 (30H Campillos,
    // 24H KIP, 7H Los Santos; tools/_replays/blr-modelo): frente a la pista un
    // kart «bueno» acertaba el 14-15 % (azar 33 %) porque mide al piloto rápido;
    // los «malo» sí aciertan. Bueno solo con norma del piloto o del equipo.
    if(c.delta>c.threshold)instant='bad';
  }
  if(c.degraded)instant='bad';

  // Si no es bueno ni malo → neutro
  if(!instant)instant='neutral';

  // Kart bueno: aguanta 5 vueltas nuevas consecutivas fuera del umbral antes de bajar
  // (el gate B1 garantiza que cada incremento de badCount es una vuelta real)
  if(state.quality==='good'){
    if(instant==='good'){state.badCount=0;return'good';}
    state.badCount=(state.badCount||0)+1;
    if(state.badCount<5)return'good';
  }

  // Si no era bueno, actualizar directamente
  state.quality=instant;
  state.badCount=0;
  return instant;
}

// ── Calidad efectiva (manual > auto) ─────────────────────────────────────
function _enEffectiveQuality(dorsal, e, trackAvg){
  const manual=EnUi.kartQuality[dorsal];
  if(manual==='good'||manual==='neutral'||manual==='bad'){
    // B4: aunque el display use el valor manual, seguimos rastreando el kart
    // físico (pit in/out → stintStartIdx) para que al volver a 'auto' la
    // evaluación no arrastre vueltas del kart anterior.
    _enTrackKartStint(e);
    return manual;
  }
  if(manual==='auto'||!manual)return _enAutoKartQuality(e, trackAvg);
  return 'neutral';
}

// «Probable bueno» (2026-12-06, a petición del usuario): kart NORMAL que va
// entre 0,10 y 0,15 s más rápido de lo que suele ir su piloto (o equipo). Solo
// es visual (verde claro + tooltip): la calidad sigue siendo 'neutral' para la
// cola del box, la probabilidad de kart bueno y la estrategia. Medido en 3
// carreras (Gran Canaria, 24H KIP, 7H Los Santos): bajar el «bueno» a −0,10
// añadía karts que acertaban solo el 34-44 % (azar 33 %; el verde fuerte, 63-65 %).
const _EN_LEAN_THR=0.1;
function _enQualityLeanOf(c){
  return !!c&&(c.mode==='driver'||c.mode==='norm')&&!c.degraded&&c.own<-_EN_LEAN_THR
    &&(c.own>=-(c.thrGood??c.threshold)||(c.mode==='norm'&&!!c.newDrv));
}
function _enQualityLean(dorsal, e){
  const manual=EnUi.kartQuality[dorsal];
  if(manual==='good'||manual==='neutral'||manual==='bad')return false;
  const st=EnSession.kartAutoState?.[dorsal];
  if(!st||st.quality!=='neutral'||e?.pitState==='in')return false;
  return _enQualityLeanOf(st.lastCalc);
}

function _enQualityBadge(dorsal, e, trackAvg){
  const manual=EnUi.kartQuality[dorsal];
  const effective=_enEffectiveQuality(dorsal, e, trackAvg);
  const isManual=manual==='good'||manual==='neutral'||manual==='bad';
  if(effective==='good')return`<span class="en-kart-q">${isManual?'🟢':'🟩'}</span>`;
  if(effective==='neutral'&&_enQualityLean(dorsal, e))return`<span class="en-kart-q en-kart-q-lean"></span>`;
  if(effective==='neutral')return`<span class="en-kart-q">${isManual?'🟡':'🟨'}</span>`;
  if(effective==='bad')return`<span class="en-kart-q">${isManual?'🔴':'🟥'}</span>`;
  return'';
}

// Textos llanos (2026-12-06, a petición del usuario): qué le pasa al kart en
// palabras de muro, sin «Δ», «norma» ni «umbral». Los números son los mismos
// que deciden el color (_enQualityCalc, B3).
const _EN_Q_LABEL={good:'BUENO',neutral:'NORMAL',bad:'MALO'};
function _enQs(v, dec=2){ return Math.abs(v).toFixed(dec).replace('.',','); }
// «0,60 s más rápido que la media» / «igual que la media»
function _enQVsAvg(v, dec=2){
  if(Math.abs(v)<0.05)return 'igual que la media';
  return `${_enQs(v,dec)} s más ${v<0?'rápido':'lento'} que la media`;
}
// Apellido legible del piloto: «GALINDO CARLOS» → «Galindo», «ZHDAN-PUSHKIN» → «Zhdan-Pushkin»
function _enQDriverShort(n){
  const w=String(n||'').trim().split(/\s+/)[0]||'';
  return w?w.toLowerCase().replace(/(^|[-'])(\p{L})/gu,(m,p,l)=>p+l.toUpperCase()):'El piloto';
}

function _enQualityTooltip(dorsal, e, trackAvg){
  const manual=EnUi.kartQuality[dorsal];
  if(manual==='good'||manual==='neutral'||manual==='bad')
    return `${_EN_Q_LABEL[manual]}\nPuesto a mano. Pulsa el dorsal para cambiarlo.`;

  // Kart que acaba de soltar en boxes por rechazo (ver _enRejectionAtPitIn)
  const _rj=EnSession.kartAutoState?.[dorsal]?.rejected;
  if(_rj&&e.pitState==='in'){
    return `MALO\nLo han devuelto: paró a los ${_rj.stintMin.toFixed(0)} min pudiendo aguantar ${_rj.availMin.toFixed(0)}.`
      +`\nCuando un equipo suelta un kart tan pronto, suele ser 0,4 s peor.`;
  }

  // B3: usar EXACTAMENTE los mismos datos que la decisión (_enAutoKartQuality):
  // solo vueltas del stint actual y el mismo criterio de fiabilidad.
  const state=EnSession.kartAutoState?.[dorsal];
  const stintStartIdx=state?.stintStartIdx||0;
  const stintLaps=_enTrafficFilter(e.dorsal, (e.lapHistory||[]).slice(stintStartIdx));
  const cleanStint=_enCleanLaps(stintLaps);
  const n=cleanStint.length;

  if(n<_EN_MIN_CLEAN)return `SIN DATOS\nLleva ${n} vuelta${n===1?'':'s'} con este kart; necesita ${_EN_MIN_CLEAN} para opinar.`;
  if(!trackAvg)return 'SIN DATOS\nAún no hay media de pista con la que comparar.';

  const effective=_enEffectiveQuality(dorsal, e, trackAvg);
  // Los números de la última evaluación (la que dio el color). Recalcular con la
  // media de pista de ahora podía contradecir al color: «MALO» y «a su ritmo».
  const len=(e.lapHistory||[]).length;
  const evalKey=Math.min(stintStartIdx, len)+':'+len;
  const c=(state?.lastCalc&&state.lastEvalKey===evalKey)?state.lastCalc:_enQualityCalc(e, state, cleanStint, trackAvg);
  const label=_EN_Q_LABEL[effective]||'SIN DATOS';
  const fewNote=n<5?`\nOjo: solo lleva ${n} vueltas con este kart, todavía puede cambiar.`:'';
  const degrNote=c.degraded?'\nOjo: sus últimas vueltas van más de 2 s por encima de su mejor vuelta. Puede tener un problema.':'';
  const notes=degrNote+fewNote;

  if(c.mode==='driver'||c.mode==='norm'){
    const isDrv=c.mode==='driver';
    const who=isDrv?_enQDriverShort(c.drv):'El equipo';
    const cur=c.norm+c.own;                 // ritmo de este stint frente a la pista
    const teamOnlyFast=!!c.newDrv&&c.own<-(c.thrGood??c.threshold);   // bueno sin datos del piloto → verde claro
    const fast=c.own<-(c.thrGood??c.threshold)&&!teamOnlyFast, slow=c.own>c.threshold;
    const newName=c.drv?_enQDriverShort(c.drv):'este piloto';
    const whyNotGreen=`\nNo pasa a verde fuerte: es el primer stint de ${newName} y solo se puede comparar con el equipo, y así un «bueno» acierta poco. Para el box cuenta como normal.`;
    let txt;
    if(fast||slow){
      txt=`${who} va ${_enQs(c.own)} s más ${fast?'rápido':'lento'} de lo que suele ir.`
        +(isDrv?`\nCon otros karts va ${_enQVsAvg(c.norm)}; con este, ${_enQVsAvg(cur)}.`
               :`\nEn sus stints anteriores iba ${_enQVsAvg(c.norm)}; con este kart, ${_enQVsAvg(cur)}.`);
    } else if(effective==='neutral'&&_enQualityLean(dorsal, e)&&_enQualityLeanOf(c)){
      return `PROBABLE BUENO\n${who} va ${_enQs(c.own)} s más rápido de lo que suele ir: puede ser buen kart, aún no es seguro.`
        +(isDrv?`\nCon otros karts va ${_enQVsAvg(c.norm)}; con este, ${_enQVsAvg(cur)}.`
               :`\nEn sus stints anteriores iba ${_enQVsAvg(c.norm)}; con este kart, ${_enQVsAvg(cur)}.`)
        +(teamOnlyFast?whyNotGreen:`\nPasa a verde fuerte si llega a ${_enQs(c.thrGood??c.threshold)} s. Para el box sigue contando como normal.`)
        +`\n${isDrv?`Comparado con ${c.nNorm>1?`sus ${c.nNorm} stints anteriores`:'su stint anterior'}.`:`Comparado con ${c.nNorm} stints del equipo.`}${notes}`;
    } else if(teamOnlyFast){
      txt=`${who} va ${_enQs(c.own)} s más rápido de lo que suele ir.`
        +`\nEn sus stints anteriores iba ${_enQVsAvg(c.norm)}; con este kart, ${_enQVsAvg(cur)}.`+whyNotGreen;
    } else {
      txt=`${who} va a su ritmo de siempre (${_enQs(c.own)} s más ${c.own<0?'rápido':'lento'}).`
        +((c.thrGood??c.threshold)===c.threshold?`\nPara cambiar de color tiene que separarse más de ${_enQs(c.threshold,1)} s.`
          :`\nPara cambiar de color tiene que ir ${_enQs(c.thrGood)} s más rápido o ${_enQs(c.threshold,1)} s más lento.`);
      if(effective==='good')txt+='\nSigue en verde: fue bueno y tiene que ir 5 vueltas seguidas a ritmo normal para bajar.';
    }
    const src=isDrv
      ?`Comparado con ${c.nNorm>1?`sus ${c.nNorm} stints anteriores`:'su stint anterior'}, sin contar las vueltas en frío tras la parada.`
      :`Comparado con ${c.nNorm} stints del equipo (${Object.keys(state?.drvSeen||{}).length>=2?'aún no hay stints anteriores de este piloto':'no se sabe qué piloto lleva'}).`;
    return `${label}\n${txt}\n${src}${notes}`;
  }

  // Sin stints anteriores: frente a la pista, solo se marca malo.
  if(c.delta>c.threshold){
    return `${label} (provisional)\nVa ${_enQs(c.delta,1)} s más lento que la media de pista. Aún no hay stints anteriores`
      +` para comparar, pero tanta diferencia apunta al kart.${notes}`;
  }
  return `${label} (provisional)\nAún no hay stints anteriores con los que comparar.`
    +`\nVa ${_enQVsAvg(c.delta,1).replace('que la media','que la media de pista')}. Solo lo marcaría malo a partir de ${_enQs(c.threshold,0)} s,`
    +` porque contra la pista se mide más al piloto que al kart.${notes}`;
}

if (typeof module !== 'undefined') {
  module.exports = { _enTrafficFilter, _enTrafficMark, _enTrafficGiftLine, _enAutoKartQuality, _enEffectiveQuality, _enQualityTooltip, _enQualityLean, _enTrackAvgLive, _enKartColor, EnSession, EnUi, _enPilotRatings, _enCanonName, _enRatingsMap, _enRatingOf };
}

