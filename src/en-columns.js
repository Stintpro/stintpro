// ── en-columns.js — catálogo de columnas del dashboard de clasificación ──
// Funciona en browser (window.EnColumns) y Node.js (module.exports).
// Sin dependencias de DOM: las funciones `cell`/`head` solo construyen strings.
//
// POR QUÉ EXISTE:
//   Las columnas estaban cableadas en tres sitios (grid-template-columns de
//   en-state.js, _enTheadHtml y _enRenderRow de en-grid.js). Eso impedía
//   ocultarlas y, peor, hacía que el dashboard rellenara huecos que Apex no
//   manda (Vueltas mostraba el conteo local desde la conexión, no el oficial).
//   Ver docs/superpowers/specs/2026-08-30-columnas-dashboard-design.md
//
// CONTRATO DE UNA COLUMNA:
//   id           identificador estable — se persiste en localStorage
//   label        texto de cabecera
//   align        alineación de la cabecera ('left'|'center'|'right')
//   width        ancho CSS en pantalla ancha (>1180px)
//   widthMid     ancho CSS en 901–1180px (iPad en horizontal): letra normal,
//                anchos ajustados al contenido real para que el piloto respire
//   widthNarrow  ancho CSS en ≤900px
//   source       'apex' (pinta un dato de Apex) | 'stintpro' (lo calculamos)
//   fixed        true → no se puede desmarcar
//   default      false → no entra en la selección por defecto
//   requires     null (siempre disponible) | (colMap) => boolean
//   head         opcional, (sortMode) => HTML interno de la cabecera
//   cell         (e, d) => HTML de la celda. `e` es el equipo del snapshot,
//                `d` los valores derivados de _enDeriveRow().

(function (root, factory) {
  // En Electron el renderer tiene 'module' pero también 'window' → usar el path
  // de browser cuando hay DOM, igual que apex-protocol.js.
  if (typeof module !== 'undefined' && module.exports && typeof window === 'undefined') {
    module.exports = factory();
  } else {
    root.EnColumns = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const COLUMNS = [
    {
      id: 'dot', label: '', align: 'center',
      width: '20px', widthMid: '18px', widthNarrow: '16px',
      source: 'stintpro', fixed: true,
      // Sin requires a propósito: el parser deduce el estado también sin
      // grp/sta, por los códigos sueltos y la secuencia si→so
      // (src/apex-protocol.js:208). Además es fija: hacerla desaparecer
      // descuadraría la rejilla por un dato secundario.
      requires: null,
      cell: (e, d) => `<div class="sp-dot" style="background:${d.dotColor}"></div>`,
    },
    {
      id: 'pos', label: 'Pos', align: 'center',
      width: '42px', widthMid: '34px', widthNarrow: '30px',
      source: 'apex', fixed: true,
      requires: cm => !!cm.rk,
      head: sortMode => `<span style="cursor:pointer;color:${sortMode === 'pos' ? '#F5A623' : 'var(--text-3)'};text-decoration:underline dotted;text-underline-offset:3px" onclick="_enToggleSort()" title="Ordenar por posición real">Pos${sortMode === 'pos' ? ' ▼' : ''}</span>`,
      cell: (e, d) => `<div class="sp-pos">${e.pos === 99 ? '—' : e.pos}${d.arrow}</div>`,
    },
    {
      id: 'kart', label: 'Kart', align: 'right',
      width: '42px', widthMid: '38px', widthNarrow: '34px',
      source: 'apex', fixed: true,
      requires: cm => !!cm.no,
      cell: (e, d) => `<div><div class="en-kart" style="background:${d.kc.bg};color:${d.kc.text};border:1.5px solid ${d.kartBorder}" onclick="_enToggleQuality(${_esc(JSON.stringify(String(e.dorsal)))},event)" title="${_esc(d.tooltip)}">${_esc(e.dorsal)}${d.qualityBadge}</div></div>`,
    },
    {
      id: 'driver', label: 'Piloto', align: 'left',
      width: '1fr', widthMid: '1fr', widthNarrow: '1fr',
      source: 'apex', fixed: true,
      requires: cm => !!cm.dr,
      cell: (e, d) => `<div class="sp-name">${d.chkBadge}<span style="cursor:pointer" onclick="_enTeamSheet(${_esc(JSON.stringify(String(e.dorsal)))},event)" title="Ver ficha del equipo">${_esc(e.name)}</span>${d.pitBadge}${d.fixBadge}${_enPilotHistory?.[e.name] ? `<span class="en-info-btn" onclick="_enShowPilotHistory(${_esc(JSON.stringify(e.name || ''))},event)" title="Ver historial">ℹ</span>` : ''}</div>`,
    },
    {
      id: 'team', label: 'Equipo', align: 'left',
      width: 'minmax(0,120px)', widthMid: 'minmax(0,90px)', widthNarrow: 'minmax(0,60px)',
      source: 'stintpro',
      requires: null,
      cell: (e, d) => `<div class="sp-name" style="font-size:12px;color:var(--text-3);cursor:pointer" onclick="_enTeamSheet(${_esc(JSON.stringify(String(e.dorsal)))},event)" title="Ver ficha del equipo">${(() => { const tn = (e.teamName && e.teamName !== e.name) ? e.teamName : null; return tn ? _esc(tn) : '—'; })()}</div>`,
    },
    {
      id: 'class', label: 'Clase', align: 'center',
      width: '64px', widthMid: '50px', widthNarrow: '46px',
      // Sin `default:false`: se selecciona por defecto, pero `requires` la deja
      // oculta salvo que Apex mande la columna de categoría. Efecto neto: aparece
      // sola en carreras multicategoría (PRO/AM, cilindradas) y sigue invisible
      // en monoclase, sin que el usuario tenga que descubrir el panel ⚙️.
      source: 'apex',
      requires: cm => !!cm.class,
      cell: (e, d) => `<div class="sp-cls">${e.category ? _esc(e.category) : '—'}</div>`,
    },
    {
      id: 'classPos', label: 'Pos. clase', align: 'center',
      width: '46px', widthMid: '40px', widthNarrow: '36px',
      // La calculamos con la posición y la clase: Sevilla la manda sin data-type
      // solo en competición, y así vale en cualquier carrera multicategoría.
      source: 'stintpro', default: false,
      requires: cm => !!cm.class,
      head: () => `<span title="Posición dentro de la clase">P.Cl</span>`,
      cell: (e, d) => `<div class="sp-cls">${d.classPos || '—'}</div>`,
    },
    {
      id: 'tours', label: 'Vtas', align: 'right',
      width: '44px', widthMid: '36px', widthNarrow: '30px',
      source: 'apex',
      // Esta columna NO se oculta nunca, y la razón está medida sobre los raw
      // logs del VPS (rkc, agosto 2026): Apex manda el contador oficial en 11 de
      // 13 layouts, pero lo quita justo en las CARRERAS —cambia "Tours" por
      // "Péna."— y además conmuta de layout a mitad de sesión (init|r| ↔ init|p|)
      // con el mismo título. Ocultarla haría que parpadease en plena carrera, y
      // en esas carreras nuestro conteo es el único número que existe: en las 24h
      // de rkc ni el propio Apex enseñaba vueltas.
      // Lo que cambia es la FUENTE, no la existencia: d.toursSrc dice cuál es.
      requires: null,
      cell: (e, d) => {
        // 'apex': contador oficial → se pinta exactamente como siempre.
        if (d.toursSrc === 'apex') return `<div class="sp-vtas">${e.tours}</div>`;
        // 'suelo': directo a Apex con la sesión ya rodando. Solo hemos visto las
        // vueltas desde que conectamos, así que el número es un mínimo, no un total.
        const suelo = d.toursSrc === 'suelo';
        const aviso = suelo
          ? 'Apex no manda contador y conectamos con la sesión empezada · mínimo de vueltas vistas por StintPro'
          : 'Apex no manda contador en esta sesión · vueltas contadas por StintPro';
        return `<div class="sp-vtas sp-vtas-prop" title="${aviso}">${suelo ? '≥' : ''}${e.tours}</div>`;
      },
    },
    {
      id: 'last', label: 'Última', align: 'right',
      width: '86px', widthMid: '80px', widthNarrow: '66px',
      source: 'apex',
      requires: cm => !!cm.llp,
      // Glifo de rebufo (≋ tren / ▮ bloqueo) tras el tiempo: gris tenue, no
      // compite con el color de la vuelta (morada/verde/ámbar/roja).
      cell: (e, d) => `<div class="sp-t" style="color:${e.lastLap ? d.lastCol : '#2d2f38'}">${_enFmt(e.lastLap)}${d.traffic ? `<span class="sp-traffic" title="${_esc(d.traffic.tip)}" style="color:#9ca3af;font-size:10px;margin-left:2px;cursor:help">${d.traffic.glyph}</span>` : ''}</div>`,
    },
    {
      id: 'best', label: 'Mejor', align: 'right',
      width: '86px', widthMid: '76px', widthNarrow: '62px',
      source: 'apex',
      requires: cm => !!cm.blp,
      cell: (e, d) => `<div class="sp-t" style="color:${e.bestLap ? d.bestCol : '#2d2f38'}">${_enFmt(e.bestLap)}</div>`,
    },
    {
      id: 'm5v', label: 'M5v', align: 'right',
      width: '78px', widthMid: '78px', widthNarrow: '64px',
      source: 'stintpro',
      requires: null,
      head: sortMode => `<span style="cursor:pointer;color:${sortMode === 'm5v' ? '#F5A623' : 'rgba(245,166,35,0.55)'};text-decoration:underline dotted;text-underline-offset:3px" onclick="_enToggleSort()" title="Ordenar por media de 5 vueltas (ritmo real)">M5v${sortMode === 'm5v' ? ' ▼' : ''}</span>`,
      cell: (e, d) => `<div class="en-m5" style="color:${d.m5Col}">${d.avg5 ? _enFmt(d.avg5) : '—'}<span style="color:${d.trend.color};font-size:10px;margin-left:2px">${d.trend.arrow}</span></div>`,
    },
    {
      id: 'delta', label: 'Δ Pista', align: 'right',
      width: '62px', widthMid: '52px', widthNarrow: '44px',
      source: 'stintpro',
      requires: null,
      cell: (e, d) => `<div class="en-delta" style="color:${d.deltaCol}">${d.deltaStr}</div>`,
    },
    {
      id: 'gap', label: 'Gap', align: 'right',
      width: '64px', widthMid: '62px', widthNarrow: '51px',
      source: 'apex',
      requires: cm => !!cm.gap,
      cell: (e, d) => `<div class="sp-gap">${d.gapHtml}</div>`,
    },
    {
      id: 'int', label: 'Int', align: 'right',
      width: '62px', widthMid: '60px', widthNarrow: '51px',
      source: 'apex',
      requires: cm => !!cm.int,
      cell: (e, d) => `<div class="sp-gap">${e.interval || '—'}</div>`,
    },
    {
      id: 'score', label: 'Score', align: 'right',
      width: '68px', widthMid: '50px', widthNarrow: '48px',
      source: 'stintpro',
      requires: null,
      cell: (e, d) => `<div class="sp-cons" style="cursor:pointer" onclick="_enShowLapHistory(${_esc(JSON.stringify(String(e.dorsal)))},event)" title="Ver vueltas de la sesión">${(() => { const r = _enRatingOf(e.name); const s = typeof r === 'object' ? r?.score : r; return s != null ? `<span style="color:${_enScoreColor(s)};font-weight:600;font-size:12px">${s}</span>` : '<span style="color:#2d2f38">—</span>'; })()}</div>`,
    },
    {
      id: 'pit', label: 'Pit', align: 'right',
      width: '38px', widthMid: '30px', widthNarrow: '30px',
      // El contador lo llevamos nosotros, pero se alimenta de la columna pit
      // de Apex: sin ella el número sería siempre 0.
      source: 'stintpro',
      requires: cm => !!cm.pit,
      cell: (e, d) => `<div class="sp-pitc">${e.standsCount || 0}</div>`,
    },
  ];

  // Una reconexión manda un colMap vacío (el parser lo vacía al resetear) y hay
  // que conservar el anterior hasta que Apex reenvíe el grid. Pero un colMap NO
  // vacío es siempre el grid completo de la sesión (setGrid lo construye entero
  // de una vez) — nunca es parcial, así que sustituye sin mezclar. Esto es lo
  // que hace desaparecer las columnas de la sesión anterior cuando Apex arranca
  // una sesión nueva con menos dtypes.
  function mergeColMap(prev, next) {
    if (next && Object.keys(next).length) return next;
    return prev || {};
  }

  // dorsal → posición dentro de su clase, según la posición general de Apex.
  function classPositions(eq) {
    const out = {};
    const siguiente = {};
    const conPos = (eq || []).filter(e => e.category && e.pos && e.pos !== 99);
    for (const e of conPos.sort((a, b) => a.pos - b.pos)) {
      siguiente[e.category] = (siguiente[e.category] || 0) + 1;
      out[e.dorsal] = siguiente[e.category];
    }
    return out;
  }

  function isAvailable(col, colMap) {
    if (!col.requires) return true;
    return !!col.requires(colMap || {});
  }

  // Una columna se ve si el usuario la marcó (o es fija) Y Apex da su dato.
  function visibleColumns(colMap, selectedIds) {
    const sel = new Set(selectedIds || []);
    return COLUMNS.filter(c => (c.fixed || sel.has(c.id)) && isAvailable(c, colMap));
  }

  // tramo: false → escritorio · 'mid' → 901–1180px · true | 'narrow' → ≤900px
  function gridTemplate(cols, tramo) {
    const key = tramo === 'mid' ? 'widthMid' : tramo ? 'widthNarrow' : 'width';
    return cols.map(c => c[key]).join(' ');
  }

  function theadHtml(cols, sortMode) {
    return cols.map(c => {
      const inner = c.head ? c.head(sortMode) : c.label;
      return `<span style="text-align:${c.align}">${inner}</span>`;
    }).join('');
  }

  function rowCells(cols, e, d) {
    return cols.map(c => c.cell(e, d)).join('');
  }

  // HTML del panel de selección. Función pura: el cableado de eventos vive en
  // en-grid.js. Las no disponibles salen deshabilitadas CON el motivo, para que
  // la ausencia no parezca un bug de la app.
  function panelHtml(colMap, selectedIds) {
    const sel = new Set(selectedIds || []);
    const fila = c => {
      const disponible = isAvailable(c, colMap);
      const marcada    = c.fixed || (sel.has(c.id) && disponible);
      const bloqueada  = c.fixed || !disponible;
      // El motivo va en el title, no en el cuerpo del panel: como texto suelto
      // partía las filas en varias líneas y el panel se volvía ilegible.
      const motivo     = c.fixed ? 'Siempre visible: sin ella la tabla no identifica a nadie'
                       : !disponible ? 'Apex no manda esta columna en la sesión actual' : '';
      return `<label class="en-col-item${bloqueada ? ' en-col-off' : ''}" data-col="${c.id}"`
           + (motivo ? ` title="${motivo}"` : '') + `>`
           + `<input type="checkbox"${marcada ? ' checked' : ''}${bloqueada ? ' disabled' : ''}`
           + ` onchange="_enSetColumn('${c.id}',this.checked)">`
           + `<span>${c.label}</span>`
           + `</label>`;
    };
    // Sin etiqueta no hay nada que ofrecer al usuario (el punto de estado), así
    // que esas columnas no salen en el panel.
    const grupo = (titulo, src) =>
      `<div class="en-col-group"><div class="en-col-title">${titulo}</div>`
      + COLUMNS.filter(c => c.source === src && c.label).map(fila).join('')
      + `</div>`;
    return `<div class="en-col-panel" id="en-col-panel">`
         + grupo('De Apex', 'apex')
         + grupo('De StintPro', 'stintpro')
         + `</div>`;
  }

  const STORAGE_KEY = 'stintpro_columns';
  const VERSION     = 2;

  // Columnas "promovidas" a visible-por-defecto DESPUÉS de haber existido como
  // opcionales (default:false). Sin esto, un cambio de defecto solo alcanza a las
  // instalaciones nuevas: en un dispositivo con selección ya guardada, `known`
  // trata la columna como conocida-y-rechazada y nunca aparecería. `migrate` las
  // añade UNA vez a las selecciones de versiones anteriores. Siguen protegidas por
  // su `requires`, así que solo se ven cuando Apex manda el dato.
  //   v2 → 'class' (categoría PRO/AM, cilindrada): aparece sola en multicategoría.
  const PROMOTED = { 2: ['class'] };

  function defaultSelection() {
    return COLUMNS.filter(c => c.default !== false).map(c => c.id);
  }

  // Reconcilia lo guardado con el catálogo actual:
  //  · ids que ya no existen  → fuera
  //  · columnas añadidas al catálogo desde el último guardado (no están en
  //    `known`) → entran visibles salvo que su default sea false
  //  · columnas que el usuario desmarcó (sí están en `known`) → siguen fuera
  function migrate(stored) {
    if (!stored || !Array.isArray(stored.cols)) return defaultSelection();
    const catalogo = new Set(COLUMNS.map(c => c.id));
    // Sin `known` (formato antiguo) se asume que conocía todo el catálogo: así
    // no se le reactivan al usuario columnas que había quitado.
    const conocidas = new Set(Array.isArray(stored.known) ? stored.known : COLUMNS.map(c => c.id));
    const kept  = stored.cols.filter(id => catalogo.has(id));
    const nuevas = COLUMNS
      .filter(c => c.default !== false && !conocidas.has(c.id))
      .map(c => c.id);
    // Promoción por versión: columnas que pasaron a defecto tras un bump de VERSION.
    const storedV = Number(stored.v) || 1;
    const promovidas = [];
    for (let v = storedV + 1; v <= VERSION; v++)
      for (const id of (PROMOTED[v] || []))
        if (catalogo.has(id)) promovidas.push(id);
    return Array.from(new Set(kept.concat(nuevas, promovidas)));
  }

  function loadSelection() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultSelection();
      return migrate(JSON.parse(raw));
    } catch (e) {
      // Sin localStorage (Node, modo privado) o JSON corrupto → defecto
      return defaultSelection();
    }
  }

  function saveSelection(ids) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        v: VERSION, cols: ids, known: COLUMNS.map(c => c.id),
      }));
    } catch (e) { /* preferencia visual: si no se puede guardar, se sigue */ }
  }

  return { COLUMNS, isAvailable, visibleColumns, gridTemplate, theadHtml, rowCells,
           defaultSelection, migrate, loadSelection, saveSelection, STORAGE_KEY, mergeColMap,
           panelHtml, classPositions };
});
