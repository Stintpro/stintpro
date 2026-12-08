# CLAUDE.md — StintPro: Estrategia de Karting en Tiempo Real

## Visión general

StintPro es una aplicación web (desplegada en Vercel) para estrategia en carreras de karting endurance. Se conecta al sistema de cronometraje **Apex Timing** (livetiming WebSocket) y transforma los datos brutos en decisiones estratégicas: calidad de karts, probabilidad de box, clasificación estimada, plan de paradas y proyección de tráfico.

**Claim:** "Decisión informada en 2 segundos"

## Arquitectura

```
┌──────────────────────────────────────────────────────┐
│  StintPro App (web, Vercel)                           │
│  ├── Setup → configura circuito, pilotos, dorsal     │
│  ├── Sprint Dashboard → sesiones cortas              │
│  └── Endurance Dashboard → carreras largas           │
│       ├── Clasificación (grid 13 columnas)           │
│       ├── Mi equipo (stints, pilotos, paradas)       │
│       ├── Estrategia (pool box, probabilidad, reco.) │
│       └── Avanzado (túnel salida, plan paradas)      │
└────────┬─────────────────────────┬───────────────────┘
         │ WebSocket directo       │ WebSocket vía Logger (por defecto)
         │ (fallback si cae VPS)   │
         ▼                         ▼
   Apex Timing Server      StintPro Logger (VPS Hetzner)
   (circuito)              (systemd, node, better-sqlite3)
                           └── Graba los circuitos 24/7
                           └── App web + API REST + WS relay
```

> **NAS retirado.** El logger vivió al principio en un NAS UGREEN (Docker, ARM,
> sql.js) accesible solo en red local / Tailscale. Como no daba portabilidad al
> circuito, se migró al **VPS Hetzner** (ver [VPS](#logger-vps--rol-y-fiabilidad)),
> que es hoy la **única** infraestructura viva. El NAS ya no se usa.

### Modos de conexión

1. **Vía Logger (por defecto)** — WebSocket al VPS Hetzner (`stintpro.duckdns.org` vía nginx→localhost:3000, TLS). El logger graba desde el inicio, así que conectando tarde tienes todo el historial. Da portabilidad total: funciona desde el circuito por internet.
2. **Directo a Apex (fallback)** — WebSocket al servidor del circuito. Sin dependencia del VPS: es la red de seguridad si el VPS cae en pleno evento. Pierdes el historial previo (arranca en blanco).

## Estructura de archivos

### App web (`karting-v10/`, servida desde `src/` en Vercel)

| Archivo | Función |
|---|---|
| `package.json` | Dependencias de las funciones `api/` (Anthropic SDK, firebase-admin) |
| `src/index.html` | HTML base, carga todos los scripts |
| `src/styles.css` | Estilos globales (tema oscuro) |
| `src/app.js` | Orquestador: carga circuitos, decide sprint/endurance |
| `src/state.js` | Estado global (AppState) |
| `src/setup.js` | Pantalla de configuración (circuito, pilotos, dorsal) |
| `src/circuits.js` | Lista de circuitos guardados (localStorage) |
| `src/clock.js` | ApexClock: reloj sincronizado con countdown de Apex |
| `src/helpers.js` | Utilidades (formateo, parseo) |
| `src/apex-connector.js` | Conector WebSocket a Apex Timing (parser del protocolo) |
| `src/logger-connector.js` | Conector WebSocket al Logger (VPS) |
| `src/sprint.js` | Dashboard Sprint completo |
| `src/endurance.js` | Dashboard Endurance completo (~2700 líneas) |

### Logger VPS (`stintpro-logger/`)

| Archivo | Función |
|---|---|
| `server.js` | Express + WebSocket server, gestión de sesiones |
| `db.js` | Capa SQLite (better-sqlite3 en el VPS x86; escritura a disco directa con WAL) |
| `apex-connector.js` | Conector a Apex (versión servidor, sin DOM) |
| `config.json` | Lista de circuitos a monitorizar |
| `package.json` | Dependencias (express, ws, better-sqlite3; sql.js queda solo como rollback histórico del NAS) |
| `start.sh` | Script de arranque (histórico Docker; en el VPS corre bajo systemd) |

## Dominio: Karting Endurance

### Conceptos clave

- **Stint**: periodo que un piloto está en pista entre paradas
- **Stint mínimo/máximo**: límites de tiempo en pista marcados por la organización
- **Parada obligatoria**: duración FIJA marcada por la organización (ej: 2 min). El equipo espera con timer a que pase el tiempo. El coste es constante.
- **Paradas totales**: la organización marca cuántas (ej: 11 en 9h)
- **Box**: zona donde están los karts de reserva. Tres configuraciones:
  - **Línea**: cola FIFO, solo el primero accesible
  - **Batería**: todos accesibles por sorteo aleatorio
  - **Columnas**: fila 1 accesible (sorteo), filas 2+ bloqueadas
- **M5v**: media de las últimas 5 vueltas limpias (outliers filtrados)
- **Delta pista**: diferencia entre M5v del kart y mediana de todos los karts
- **Mediana**: más robusta que media aritmética (no se contamina con outliers)
- **`|*|`**: mensaje de pase por línea de meta en Apex (timestamp real de posición física)

### Umbrales de calidad de karts

| Calidad | Condición (piloto regular, rango <0.5s) | Condición (errático, rango ≥0.5s) |
|---|---|---|
| Bueno 🟩 | M5v < media_pista - 0.5s | Mejor vuelta stint < media_pista - 0.5s |
| Neutro 🟨 | entre -0.5s y +0.5s | entre -0.5s y +0.5s |
| Malo 🟥 | M5v > media_pista + 0.5s | Mejor vuelta stint > media_pista + 0.5s |

**Regla vigente (2026-11, medida en la 26H Alcanede — `tools/_replays/alcanede-calidad/`):**
- **Dónde vive (2026-12-07):** la regla entera (calentamiento, normas, umbrales, histéresis, `cleanLaps`) está en **`src/kart-quality.js`** (`KartQuality`, sin DOM ni estado global), con **copia idéntica** en `stintpro-logger/kart-quality.js`; `tests/kart-quality-shared.test.js` falla si difieren. `en-state.js` solo aporta el estado por dorsal (`EnSession.kartAutoState`), el filtro de tráfico, el piloto del stint y los overrides manuales. Cambiar la regla = editar `src/kart-quality.js` y copiarlo al logger. Lo mismo con `en-traffic.js` y `en-quality-history.js` (el logger también los usa; el test los vigila).
- **El logger la calcula (fase 2, 2026-12-07):** `stintpro-logger/quality-monitor.js` hace lo mismo que el panel (`_enAutoKartQuality` + `_enTrackAvgLive`, con filtro de tráfico) con cada estado del parser. Va con cada kart en `live` y en el snapshot inicial como `kq: {q, lean, mode, own, norm, nNorm, n, drv}` y cada stint cerrado (pit in) se guarda en `kart_quality_stints` (primer color a las 5 vueltas y color final). `GET /api/kart-quality/:sessionId`. Al reanudar sesión tras un reinicio siembra las normas desde lo grabado. Diferencias a propósito con el panel: el piloto es siempre el nombre de Apex y no hay exclusiones ni overrides manuales. Comparado con el panel en 6 carreras: 0 diferencias en 5,9 M comparaciones; ~0,1-0,2 ms por evento (la M5v de cada kart se guarda: solo cambia la del que cruza meta). **El panel aún NO enseña `kq`** (fase 3).
- **Fase 3 en SOMBRA (2026-12-08):** `src/en-kq-shadow.js` + `_enKqShadowCheck` (en-strategy.js) comparan en cada mensaje del logger el `kq` con el color automático del panel (incluido el verde claro). Una diferencia que dura >10 s va a la caja negra (`kq:diff` con los números de los dos y los segundos desde la conexión; `kq:match` al cerrarse); resumen en consola con `EnSession.kqShadow.stats()`. No compara mi kart (el panel usa el piloto de la barra) ni nada con exclusiones en la media de pista. El panel SIGUE enseñando su color. Siguiente paso, tras revisar una carrera real: prioridad manual > logger > local (mi kart y exclusiones, siempre local).
- **Stint medido igual que la norma + 5 vueltas (2026-12-07):** el Δ del stint actual usa la misma mediana que la norma (sin las 2 primeras vueltas si hay >4) y no se opina hasta `MIN_CLEAN=5` vueltas limpias. Banco `tools/_replays/detector-banco.js` (6 carreras): malos 48 → 55 % con un 27 % menos de falsas alarmas; buenos 68 → 67 %. Queda un sesgo de +0,10 s hacia malo (calentamiento corto fuera de Alcanede).
- **Calentamiento:** a cada vuelta limpia del stint se le resta la curva tras la parada (v1 0,36 · v2 0,19 · v3 0,13 · v4 0,08 · v5 0,06 s) antes de comparar.
- **Norma, por orden de preferencia** (umbral **±0,2 s**; solo cuentan los stints de ≥8 vueltas limpias, así que los rechazos cortos no entran):
  1. **Norma del piloto:** si el dorsal ha mostrado ≥2 nombres de piloto y el piloto actual ya tiene un stint suyo. En mi equipo el piloto es el elegido en el panel (`EnSession.currentPilot`), porque Apex a veces solo manda el nombre del equipo.
  2. **Norma del equipo:** con ≥2 stints previos del dorsal.
  3. **Sin norma:** Δ frente a la pista con umbral fijo de **+1,0 s** y **solo se marca MALO** (nunca bueno), «provisional» en el tooltip. Prueba neutral 2026-11-22 (30H Campillos, 24H KIP, 7H Los Santos; `tools/_replays/blr-modelo/`): frente a la pista un «bueno» acertaba el 14-15 % (azar 33 %) porque mide al piloto rápido. La tabla de arriba es histórica.
- **El score del piloto NO interviene en la calidad.** Prueba neutral (mismo piloto con karts distintos, 10 carreras): como umbral bajaba el acierto al 42 % (el azar es el 33 %) y como ritmo esperado no predecía (r −0,38). Se usa solo en el ranking de pilotos.
- **Kart rechazado** (`EnBoxModel.rejectedStint` + `_enRejectionAtPitIn`): en el pit in, si el stint duró < 50 % del stint medio disponible del equipo (según sus paradas pendientes y el reloj), NO es su 1er stint y la deuda no le obligaba (disponible ≥ 60 % del nominal de la carrera), el kart que deja se marca 🟥 aunque no tenga vueltas medibles. Solo si su calidad por vueltas es desconocida o neutra y sin override manual. Necesita paradas totales, duración de carrera y reloj configurados.
- **Bueno desde −0,15 s (2026-12-06, a petición del usuario):** `_EN_GOOD_THR=0.15` solo para el verde (`thrGood` en `_enQualityCalc`); el malo sigue en +0,2 s. En la 25H Gran Canaria sale ~1 bueno más por hora; los que entran entre −0,15 y −0,20 aciertan menos (34-44 % medido, azar 33 %).
- **Piloto sin stints propios → su «bueno» es verde claro (2026-12-06):** si el dorsal cambia de piloto y el actual aún no tiene stints, solo hay norma del equipo (`c.newDrv` en `_enQualityCalc`); ahí un bueno acertaba como el azar (GC 44 %, Campillos 32 %, Los Santos 29 %, KIP 62 %) → queda `neutral` + verde claro con tooltip «No pasa a verde fuerte…». Los malos no cambian. Dorsales con un solo nombre (equipo) no se ven afectados. Probadas y DESCARTADAS ese día (sin mejora): percentil/mejor mitad, quitar tráfico por hueco en meta, más vueltas, norma reciente/tendencia, corregir alineación en pista, tiempos absolutos. Scripts: tools/_replays/grancanaria-25h/{opts,recent,lineup2,split}.py.
- **Probable bueno (verde claro, solo visual, 2026-12-06):** kart NORMAL que va entre 0,10 y 0,15 s más rápido que su norma (piloto o equipo). Borde y cuadrito verde claro + tooltip «PROBABLE BUENO»; para la cola del box, la probabilidad de kart bueno y la estrategia sigue siendo `neutral` (`_enQualityLean`). Bajar el «bueno» a −0,10 añadía karts que acertaban solo el 34-44 % (azar 33 %) en Gran Canaria, 24H KIP y 7H Los Santos.
- **Ficha de equipo (cualquier dorsal, 2026-12-06):** pulsar el nombre/equipo en la Clasificación abre un modal de solo lectura (`_enTeamSheet` en en-team.js) con pestañas Stints y paradas · Pilotos · Vueltas (+ gráfico de vueltas limpias con el ritmo de cada stint). Se arma con `/api/laps` + `/api/pits` del logger (`_enLoggerSessionData`, caché compartida con las normas de calidad) mediante `EnTeamSheet.build` (en-team-sheet.js, puro; un `in` sin `out` seguido de ≥2 vueltas cuenta como salida perdida). Sin logger (simulación/replay) muestra aviso + botón al historial de vueltas. No fija la fila.
- **Normas desde el historial** (`src/en-quality-history.js`, 2026-12-06): al conectar vía logger (o recargar), `_enLoadQualityHistory` descarga `/api/laps` + `/api/pits` de la sesión y reconstruye las normas de equipo y piloto de los stints cerrados antes de que la página empezara a mirar (`EnSession._liveSince`); los posteriores los apunta el vivo. Antes, conectar tarde dejaba todo neutro (25H Gran Canaria, h20: 0 buenos → con historial 5 buenos/6 malos). Directo a Apex sigue sin historial.

- La calidad se evalúa SOLO con vueltas del kart actual (desde último pit out)
- Kart bueno se mantiene verde hasta que entra en boxes (no degrada a neutro)
- Override manual: click en dorsal cicla auto → bueno → neutro → malo → auto
- Degradación: si M5v > stintBest + 2.0s → malo

### Cola del box (modelo FIFO dinámico)

- **Pit IN** → el kart entregado se añade al FINAL de la cola (cola CRECE sin límite)
- **Pit OUT** → el equipo se lleva el PRIMERO de la cola (cola DECRECE)
- Las "posiciones" configuradas definen los karts de reserva iniciales y la zona accesible, NO limitan la cola
- Si toda la cola es de karts "unknown" → muestra "SIN DATOS DE BOX" en vez de probabilidad ficticia

### Deuda de paradas

Concepto crucial: quien apura stint máximo acumula paradas pendientes. Al final de carrera el tiempo no da para cumplirlas con stints decentes.

**Fórmula del techo de stint de un rival:**
```
techo = elapsed + T_restante − paradas_pendientes × (parada + stint_mínimo)
techo_final = min(stint_máximo, techo)
```

Mientras cabe el máximo → marca máximo. Cuando la deuda aprieta → el techo cae y el countdown se acorta con ⚠.

**Ejemplo:** carrera 9h, parada 2min, 11 paradas, stint máx 75min:
- Tiempo de pista total: 9h − 11×2min = 8h 38min
- Un rival con 4/11 paradas a falta de 2h → su stint medio disponible cae a ~12min

### Topología del circuito (offset pit exit → meta)

La meta puede estar lejos del pit. La app auto-calibra el offset midiendo el tiempo entre `so` (pit out) y el primer `|*|` (pase por meta) de cualquier kart que pare. Con 2+ paradas observadas queda calibrado.

## Protocolo Apex Timing

### Mensajes principales

| Formato | Significado |
|---|---|
| `grid\|...` | Grid inicial con columnas mapeadas |
| `r1\|*\|67234\|` | Kart r1 pasa por meta, vuelta en ms |
| `r1\|c3\|si\|` | Celda c3 de r1, valor "si" (pit in) |
| `dyn1\|countdown\|5400000` | Countdown de sesión en ms |
| `r1\|#\|5` | Posición directa: kart r1 es P5 |

### Códigos de estado (columna grp/sta)

| Código | Significado |
|---|---|
| `si` | Pit IN |
| `so` | Pit OUT |
| `sr` | En pista (running) |
| `su` | En pista (running) |
| `ss` | Bandera (vuelta inválida) |
| `sf` | Sesión finalizada (checkered) |

**Solo se aceptan los códigos catalogados** (`STATE_CODES` en `apex-protocol.js`). Apex cuela en esta columna tokens que no son estado de carrera y asignarlos dejaba a `k.state` en un valor que nadie reconoce: como la salida de boxes solo se limpia con `sr`/`su`, el kart se quedaba marcado en pit indefinidamente. Cualquier token no catalogado se ignora (queda en `k._unknownState` para diagnóstico).

### Tipos de celda (colMap dinámico del grid)

| dtype | Celda |
|---|---|
| `rk` | Posición |
| `no` | Dorsal (número) |
| `dr` | Nombre/equipo |
| `llp` | Última vuelta (tiempo) |
| `blp` | Mejor vuelta |
| `gap` | Gap al líder |
| `int` | Intervalo al de delante |
| `lc` | Vueltas completadas |
| `sc` | Stands count (paradas oficiales) |

### Conocido y deliberadamente NO usado

Descifrado al pasar el detector de novedades (2026-07-20). Se documenta para no volver a investigarlo; **nada de esto se implementa**:

| Qué | Significado | Por qué no se usa |
|---|---|---|
| `sl` (col. `sta`) | Kart lento/doblado | No es estado de carrera. Se ignora a propósito |
| `rku` + `rkb`/`rkw`/`rke` | Variación de posiciones vs. parrilla: `rkb`=N ganadas, `rkw`=N perdidas, `rke`=sin cambio | Solo formato competición; ningún circuito de resistencia lo emite |
| `nat` | Nacionalidad (bandera) | NO siempre vacía (Cronosystem/24H KIP la manda: FRA/POR/ESP…); se mapea en `colMap.nat` pero ningún consumidor la usa aún |
| Tablas `br*` / `cr*` (`gridb`/`gridc`) | Mejores por sector / clasificación acumulada del campeonato | Formato competición, no resistencia |
| `s1` / `s2` / `s3` | Tiempos por sector | **Se GUARDAN desde 2026-12-07** (`laps.s1_ms/s2_ms/s3_ms`, también desde request.php en el relleno de huecos): `onLap` los pasa como 9º argumento, solo si los tres suman la vuelta ±50 ms (Apex vacía S2/S3 al empezar la vuelta siguiente; el parser también los borra). La app no los muestra; se acumulan para medir si separan kart de piloto. En la HEAT 3A de Sevilla, 167/171 vueltas con sectores; las 4 sin ellos eran vueltas duplicadas o sin S1/S2 |
| `css\|<clase>\|<reglas>` | Apex define clases CSS al vuelo y las manda como "token" de la celda (a veces con espacio delante) | Es estilo, no protocolo |

Todo ello está catalogado en `stintpro-logger/tools/novelty-baseline.json` para que el detector no lo vuelva a reportar.

## Pestañas del dashboard endurance

### 📊 Clasificación
- Grid de 13 columnas: flash, pos, kart, equipo, vtas, última, mejor, M5v, Δpista, gap, int, consist, pit
- Toggle Pos/M5v clicable en header (banner azul inconfundible en modo M5v)
- Tooltip en dorsal al pasar ratón: explica POR QUÉ ese kart es bueno/malo/neutro
- Click en dorsal: override manual de calidad
- Click en fila: pin para seguimiento visual

### 👥 Mi equipo
- Popup de selección de piloto al hacer pit out
- Historial de stints editable con botón 📊 (detalle con vueltas)
- Confirmación antes de borrar stint (popup)
- Resumen por piloto (tiempos acumulados)
- Config de paradas obligatorias

### 🎯 Estrategia
- Config: tipo box, posiciones, stint min/max, dorsal, duración parada
- Popup recordatorio de configurar stint al entrar primera vez
- Cola del box visual con colores de calidad
- Clasificación estimada normalizada por paradas (standsCount oficial)
- Recomendación táctica integrada con semáforo de stint. **Desde 2026-12-07 decide solo con la calidad de mi kart, el stint mínimo y las paradas de sobra**: kart malo + paradas de sobra → «Recházalo» siempre; bueno → «Exprímelo»; neutro → «Sigue». El % de acceso a kart bueno, la «Previsión de box» y el «Espera X min» se retiraron: la cola del box acierta como el azar en 6 carreras reales (r ≤ 0,14). La cabecera «Estado de Box» muestra solo cuántos karts buenos/neutros/malos hay ahora en boxes.

### 🔬 Avanzado
- Config duración de parada (separada del re-render)
- Túnel de salida de box: proyección visual de karts ±20s del punto de reentrada
  - Auto-calibración del offset pit exit → meta
  - Semáforo: 🟢 aire limpio / 🟡 moderado / 🔴 denso
  - Hueco en segundos por delante y detrás
- Plan de paradas restantes: hechas/total, faltan, stint medio disponible, ¿Apurar máx?
  - Semáforo viabilidad: 🟢 holgado / 🟡 ajustado / 🔴 imposible
- Rivales comprometidos por deuda de paradas

## Reglas de negocio confirmadas

1. La duración de parada es FIJA (la organización pone timer obligatorio) → coste constante
2. NO hay banderas ni neutralizaciones en rental endurance
3. Una subida colectiva de tiempos = lluvia, no bandera
4. El `|*|` registra pases por meta en tiempo real (usable para orden físico)
5. La meta puede estar lejos del pit (offset auto-calibrable)
6. `standsCount` de Apex es la fuente de verdad para paradas (oficial, correcto aunque conectes tarde)
7. La recomendación táctica SIEMPRE verifica el semáforo de stint antes de sugerir parar
8. Max 10 pilotos por equipo, max 1500 vueltas de historial

## Patrones de desarrollo

### Verificación de sintaxis
```bash
node -e "const fs=require('fs'); const code=fs.readFileSync('src/endurance.js','utf8'); try{new Function(code);console.log('OK')}catch(e){console.log('ERROR:',e.message)}"
```

### Reemplazos grandes
Para cambios de muchas líneas, usar Python heredoc scripts en vez de sed — más fiable.

### Zip para el usuario
```bash
cd /path/to/project && rm -f output.zip && zip -r output.zip karting-v10/
```

## Blindaje de errores

- El handler de datos tiene try/catch global: una excepción en tracking NUNCA congela el dashboard
- El render (`_enRender`) tiene try/catch por sección: un error en estrategia no rompe la clasificación
- `console.error('[StintPro] ...')` para diagnóstico sin congelar la UI

## Cosas a tener en cuenta

### Conector Apex (`apex-connector.js`)
- **Fallback de tiempos desde `|*|`**: si las celdas `llp` no llegan (colMap roto/circuito sin mapear), el tiempo de vuelta se extrae del mensaje `|*|` (ms validados 20-300s)
- **Anti-duplicado**: si llega `llp` con la misma vuelta (±0.05s) que ya registró `|*|` → REFINA en vez de duplicar
- **Detección de estado por código**: `si/so/sr/su/sd/ss/sf/gs/gf/gl/gm` se procesan aunque la columna no esté mapeada
- **IP del NAS codificada como char array** en setup.js (ofuscación ligera)

### ApexClock
- `sync(ms, mode)`: sincroniza con countdown de Apex
- `reset()`: desincroniza (display "—") sin matar timer ni callbacks — para cambio de sesión
- `remainingMs()`: ms restantes (null si no sincronizado)
- `isCountUp()`: true si es cronómetro ascendente

### Calidad de karts (`_enAutoKartQuality`)
- Evalúa SOLO vueltas del kart actual (desde `stintStartIdx` que se fija en pit out)
- Pit OUT resetea calidad solo en la TRANSICIÓN (flag `_lastPitState`) — el estado 'out' persiste varios ticks
- Sin norma y con rodada irregular (rango ≥0,5 s): usa la mejor vuelta del stint en vez de M5v
- Kart bueno se mantiene sticky hasta pit in

### Logger — comportamiento (corre en el VPS)
- Corre bajo **systemd** en el VPS Hetzner (x86) con **better-sqlite3** (escritura a disco directa con WAL). La migración desde sql.js es de 2026-07-15. Ver [[project-stintpro-dbmigration]].
- Solo crea sesión cuando detecta primera vuelta real (no al recibir grid → fix micro-sesiones)
- GET `/api/cleanup` borra sesiones sin vueltas
- CORS habilitado para acceso desde navegador

> **Histórico NAS (retirado):** el logger nació en un UGREEN NAS (ARM) sobre
> Docker `node:latest`, con `sql.js` (better-sqlite3 no compilaba en ARM) y acceso
> por Tailscale (IP 100.71.53.12). Solo era alcanzable en red local / Tailscale, sin
> portabilidad al circuito — por eso se creó el VPS, que lo reemplazó por completo.
> El NAS ya no se usa; estos datos quedan solo como referencia de rollback.

### Logger VPS — rol y fiabilidad
- El VPS es ahora la raíz de la aplicación web StintPro (no solo un relay/logger del NAS)
- **Riesgos de fiabilidad conocidos:**
  - ~~Pérdida de hasta 2 min de vueltas en crash~~ RESUELTO 2026-07-15: la migración a better-sqlite3 escribe cada vuelta a disco al instante (antes sql.js volcaba el fichero entero cada 2 min y `insertLap` no tocaba disco)
  - ~~Handshake colgado deja un circuito muerto en silencio~~ RESUELTO 2026-07-20: `_connect()` no tenía timeout, así que un socket que se quedaba en CONNECTING sin emitir `open`/`error`/`close` nunca reconectaba (el backoff solo colgaba de `close`). Ahora hay timeout de 20s → `terminate()` + reconexión con el mismo backoff de 5s, y el arranque de monitores va escalonado 300ms para no abrir 18 handshakes simultáneos contra el mismo host de Apex
  - Reinicio del servidor rompe la sesión activa (sessionId vive en memoria del CircuitMonitor)
  - Dos features del app NO portadas al logger: fallback de tiempos desde `|*|` y detección de estado por código

### Filtro de sesiones por título — whitelist DESCARTADO (revisión 2026-07-29)
- **Problema original:** se temía que algunos circuitos mezclaran categorías no-alquiler (motos, competición) y contaminaran los históricos de pilotos.
- **Paso 1 (implementado, se queda):** `apex-protocol.js` parsea `title1||` y `title2||` del mensaje `init` de Apex y los expone en `getState()`. `circuit-monitor.js` los combina como `"título1 · título2"` al crear la sesión ([circuit-monitor.js:271](stintpro-logger/circuit-monitor.js:271)). `db.js` los guarda en `sessions.title` (columna con migración automática). Aplica a **todos** los circuitos. El título llega por `title1||<valor>`/`title2||<valor>` dentro del `init|r|`, antes del `grid|` (ej. Henakart: `title1=85 PRO`, `title2=CARRERA`).
- **Paso 2 (whitelist por título) — DESCARTADO.** Al revisar TODOS los títulos reales de la BD del VPS (2026-07-29):
  - **Casi todo lo etiquetado es rental karting relevante** y hay que conservarlo: carreras por categoría de peso (`czck`, `CATEGORIA NNkg` — son alquiler, NO federado) y las ligas/series (`SUMMER`, `MOBIS`, `RKT 2026`, `SENIOR KRT`, `FP`, `PRO`). Todas ruedan en banda de alquiler.
  - Un whitelist `titleIncludes` tiraría datos buenos y **no discrimina los ~81 sesiones sin título de Campillos** (8.666 vueltas `null`).
  - Los verdaderos vehículos distintos (`2T`/`rotax`/`biplaza`/`moto`) ya se limpiaron (julio 2026) y no reaparecen.
- **Criterio vigente:** el título es **metadato útil**, no puerta de filtrado. Lo no-alquiler se depura **post-hoc con backup** por dos únicos discriminadores fiables: (a) vehículo distinto por título explícito (2T/rotax/biplaza/moto) y (b) **anomalía de ritmo** (vueltas imposibles para la banda del circuito). Borrado por `DELETE /api/sessions/:id` con cabecera `x-api-key`; hacer siempre backup del `.db` antes.

## Marca

- **Nombre:** StintPro
- **Colores:** azul #5b8dee, verde #22c55e, amarillo #fbbf24, rojo #ef4444, dark #0e0f11
- **Tema:** oscuro (background #08090a)

## Roadmap (cribado 2026-08-01)

**Filtro rector:** el **panel en vivo se mantiene despiadado** — algo entra en él solo
si cambia una decisión que tomas mirándolo en carrera ("decisión en 2 segundos"). Lo
que es útil pero no decide en vivo va a **otra superficie** (prep / repaso / producto
aparte), donde no roba atención al panel. Útil ≠ va en el panel.

### 🟢 Panel en vivo — construir (mueve una decisión)
- **Fetch HTTP snapshot al conectar directo a Apex** — red de seguridad si el VPS cae
  en circuito (ya ha salvado alguna carrera). Rellena el historial al vuelo en modo directo.
- **Reset manual de cola FIFO** — airbag: cuando la cola del box se desincroniza de la
  realidad, restaura la fiabilidad de la probabilidad de kart bueno.
- **Countdown a ventana de pit (grid)** — que **complemente** la "Previsión de box", no
  que repita el mismo número en otro sitio.
- **Ritmo de caza del rival directo** — cierre de gap al de delante/detrás: decide
  empujar o guardar, y si el adelantamiento cabe antes de la próxima parada.
- **Alertas sonoras** — techo estricto de **2 eventos** (tu ventana de pit + undercut de
  rival). Te alcanzan cuando NO miras la pantalla. Más de 2 = fatiga → esterilidad.
- **Versión web para iPad** — el VPS ya sirve web; es sobre todo trabajo responsive.
  Real porque a veces se lleva el iPad al muro.

### 🟡 Otras superficies — útil basta (FUERA del panel en vivo)
- **Ficha rival histórica** → superficie de **pre-carrera** (briefing). Si intenta vivir
  en el grid en vivo, roba atención → ahí sí muere.
- **Timeline de eventos** → superficie de **post-carrera** (debrief). No como scroll en
  vivo (se solaparía con las alertas).
- **Lluvia** → NO un "modo" aparte: el detector ya existe ([en-ai-alerts.js](src/en-ai-alerts.js)).
  Lo útil es que la lluvia detectada **afloje los umbrales de calidad de kart** (con lluvia
  los tiempos se dispersan y un kart bueno parece malo). Refinar lo existente, no crear superficie.
- **Directorio equipos/pilotos** → **producto aparte** en el VPS, no apéndice del dashboard.
  Ya se abandonó una vez (rama de junio); retomar solo de forma consciente.

### ⚪ Negocio — decidir por si se vende, no por eficacia
- Sistema de licencias con expiración (online + gracia 7 días)
- Exportación PDF post-carrera (útil solo si el equipo realmente hace *debrief*; si no, muere)

### 🔴 Descartadas
- **Alerta de degradación del propio kart** — las sensaciones del piloto + los tiempos ya lo cubren.
- **VPS público / landing** como "pendiente" — el VPS ya es la raíz viva y `landing.html` ya existe.

### Robustez del logger (VPS) — pendiente de confirmar si hace falta
Dos features viven en el conector del app pero **no** en el logger del VPS: **fallback de
tiempos desde `|*|`** y **detección de estado por código**. Portarlas mejoraría la calidad
del dato grabado **solo si** algún circuito que graba el VPS tuviera el colMap roto.
Confirmar primero que ese caso ocurre en producción; si no ocurre, no tocar. (El NAS, donde
originalmente se planteó portarlas, está retirado — no es el objetivo.)
