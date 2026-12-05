"""Carga, reparación y análisis de una carrera grabada por el StintPro Logger.

Todo lo que el informe afirma con números sale de aquí. Convenciones:
- Vuelta oficial L: incluye las dos vueltas "ocultas" de cada parada (entrada y salida de box),
  que Apex no publica como tiempo de vuelta.
- T[d][L-1]: instante (s desde el cero de carrera) en que el kart d completa la vuelta oficial L.
- LOG[d]: [(t, tiempo_vuelta, L)] solo de las vueltas cronometradas.
- Hueco a igualdad de vuelta con un rival r: T[r][L-1] - T[yo][L-1]  (positivo = voy delante).
"""
import json, os, collections, bisect, unicodedata, urllib.request
import numpy as np

BASE = os.environ.get('STINTPRO_LOGGER_URL', 'https://stintpro.duckdns.org')
KEYFILE = os.path.expanduser('~/.config/stintpro/api_key')


def api_key():
    k = os.environ.get('STINTPRO_API_KEY')
    if not k and os.path.exists(KEYFILE):
        k = open(KEYFILE).read().strip()
    if not k:
        raise SystemExit(f'Falta la API key del logger: define STINTPRO_API_KEY o crea {KEYFILE}')
    return k


def api(path):
    req = urllib.request.Request(BASE + path, headers={'x-api-key': api_key()})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def sesiones(slug=None):
    """Sesiones del logger. La API solo devuelve las 200 últimas en total y las 50 últimas de cada circuito:
    con slug se unen las dos listas para llegar más atrás en ese circuito."""
    ses = {s['id']: s for s in api('/api/sessions')}
    if slug:
        ses.update({s['id']: s for s in api(f'/api/sessions/{slug}')})
    return sorted(ses.values(), key=lambda s: -s['id'])


def descargar(sid, carpeta, refrescar=False, slug=None):
    """Baja la sesión a la carpeta (caché). Devuelve los avisos sobre la calidad de lo descargado."""
    os.makedirs(carpeta, exist_ok=True)
    avisos = []
    f = os.path.join(carpeta, f'sesion-{sid}.json')
    previa = json.load(open(f)) if os.path.exists(f) else None
    # se vuelve a bajar si se pide, o si la copia se hizo con la sesión abierta o sin metadatos
    refrescar = refrescar or (previa is not None and (previa.get('is_active') or 'started_at' not in previa))
    for e in ('laps', 'pits', 'snapshot'):
        g = os.path.join(carpeta, f'{e}-{sid}.json')
        if refrescar or not os.path.exists(g):
            json.dump(api(f'/api/{e}/{sid}'), open(g, 'w'))
    if refrescar or previa is None:
        ses = [s for s in sesiones(slug or (previa or {}).get('slug')) if s['id'] == sid]
        if ses:
            previa = ses[0]
        else:
            # sesión más antigua que lo que lista la API: se reconstruye lo imprescindible del snapshot y las vueltas
            snap = json.load(open(os.path.join(carpeta, f'snapshot-{sid}.json')))
            laps = json.load(open(os.path.join(carpeta, f'laps-{sid}.json')))
            previa = {'id': sid, 'title': ' · '.join(t for t in (snap.get('title1'), snap.get('title2')) if t),
                      'started_at': min(l['timestamp'] for l in laps), 'sin_metadatos': True}
            if slug:
                previa['slug'] = slug
        json.dump(previa, open(f, 'w'))
    if previa.get('sin_metadatos'):
        avisos.append(f'la sesión {sid} ya no está en el listado del logger: falta el nombre del circuito (pásalo con --circuito) y la fecha sale de la primera vuelta')
    if previa.get('is_active'):
        avisos.append(f'la sesión {sid} sigue abierta en el logger: los datos pueden estar incompletos (se volverán a bajar en el próximo analiza)')
    return avisos


def fmt(s, dec=3):
    """Tiempo de vuelta en m:ss.sss (nunca segundos a pelo)."""
    return f"{int(s // 60)}:{s % 60:0{dec + 3 if dec else 2}.{dec}f}"


def coma(v, n=1, signo=True):
    return (f"{v:+.{n}f}" if signo else f"{v:.{n}f}").replace('.', ',').replace('-', '−')


class Carrera:
    def __init__(self, carpeta, carrera, crono=None, crono_alias=None):
        L = lambda e, i: json.load(open(os.path.join(carpeta, f'{e}-{i}.json')))
        self.id, self.crono_id = carrera, crono
        self.sesion = L('sesion', carrera)
        self.snap, self.pits_raw = L('snapshot', carrera), L('pits', carrera)
        laps = L('laps', carrera)
        self.avisos, self.reparaciones = [], []
        # --- cero de carrera: relanzamiento si hubo parón largo al principio; si no, primer paso por meta
        first = min(l['timestamp'] for l in laps)
        self.relanzada, presalida = None, False
        ev = self.snap.get('raceEvents') or []
        for e in ev:
            if e['type'] == 'resumed' and e.get('durationMs', 0) > 60000 and e['time'] - first < 15 * 60000:
                # relanzamiento de verdad solo si el campo llegó a pasar por meta antes del parón. Si antes solo hay
                # pasos sueltos (un kart que cruza al formar la parrilla, con la sesión ya abierta), el parón es la
                # espera en parrilla: la carrera empieza en la reanudación y no se cuenta como relanzada.
                antes = {l['dorsal'] for l in laps if l['timestamp'] < e['time'] - e['durationMs']}
                if 2 * len(antes) >= len({l['dorsal'] for l in laps}):
                    self.relanzada = dict(paron_s=e['durationMs'] / 1000, tras_s=(e['time'] - e['durationMs'] - first) / 1000)
                t0 = e['time']
                presalida = not self.relanzada
        previos = collections.Counter(l['dorsal'] for l in laps if self.relanzada is None and presalida and l['timestamp'] <= t0)
        if self.relanzada or presalida:
            laps = [l for l in laps if l['timestamp'] > t0]
            self.pits = [p for p in self.pits_raw if p['timestamp'] > t0 + 60000]
        else:
            t0, self.pits = first, self.pits_raw
        self.t0 = t0
        self.names = {l['dorsal']: l['name'] for l in laps}
        # --- pasos por meta, quitando duplicados
        by = collections.defaultdict(list)
        for l in sorted(laps, key=lambda l: l['timestamp']):
            t, v, K = (l['timestamp'] - t0) / 1000, l['lap_time_ms'] / 1000, by[l['dorsal']]
            if K and (t - K[-1][0] < 20 or (abs(v - K[-1][1]) < 1e-6 and t - K[-1][0] < 34.5)):
                self.reparaciones.append(('duplicado', l['dorsal'], round(t, 1)))
                continue
            K.append((t, v))
        self.by = by
        # --- paradas (in/out emparejados, solo paradas reales)
        self.stops = collections.defaultdict(list)
        for p in sorted(self.pits, key=lambda p: p['timestamp']):
            t, S = (p['timestamp'] - t0) / 1000, self.stops[p['dorsal']]
            if p['event_type'] == 'in':
                S.append([t, None, None])
            elif S and S[-1][1] is None:
                S[-1][1], S[-1][2] = t, p.get('duration_ms')
        for d in list(self.stops):
            self.stops[d] = [s for s in self.stops[d] if s[1] and s[1] - s[0] > 60]
        # --- vueltas oficiales
        self.eq = {e['dorsal']: e for e in self.snap['equipos']}
        self.orden = [e['dorsal'] for e in self.snap['equipos']]
        self.tours = {d: e['tours'] for d, e in self.eq.items()}
        # sin columna de vueltas en el cronometraje (sprints de Cabanillas) `tours` no es un contador oficial:
        # manda el total de vueltas del registro, sin los pasos anteriores a la salida
        if 'tlp' not in (self.snap.get('colMap') or {}) and all(e.get('lapTotal') is not None for e in self.eq.values()):
            self.tours = {d: e['lapTotal'] - previos.get(d, 0) for d, e in self.eq.items()}
        allv = sorted(v for K in by.values() for _, v in K)
        self.vuelta_tipo = allv[len(allv) // 2]
        self.T, self.LOG = {}, {}

        def reconstruir(d, K, estricto):
            """Vueltas oficiales del kart d. estricto: solo se inserta un paso perdido si la cuenta oficial lo pide."""
            rep = []
            ev = [(t, v, True) for t, v in K if not any(a < t < b - 0.5 and t - a > 5 for a, b, _ in self.stops[d])]
            for a, b, _ in self.stops[d]:
                ev.append((a, None, False))
                nxt = [(t, v) for t, v, ok in ev if ok and t > b]
                if nxt:
                    t, v = min(nxt)
                    if v < 0.75 * self.vuelta_tipo:
                        # la vuelta de salida (de la salida del pit a meta) quedó registrada: el logger descarta las de
                        # menos de 20 s, pero con la pista lenta (lluvia) pasan. Es el paso oculto de salida, no una vuelta.
                        ev.remove((t, v, True))
                        ev.append((t, None, False))
                    else:
                        ev.append((t - v, None, False))
            ev.sort(key=lambda e: e[0])
            Td = [e[0] for e in ev]
            i = 0
            vt = {t: v for t, v, ok in ev if ok}
            # paso por meta no registrado: hueco de ~2 vueltas entre pasos y la vuelta siguiente es normal
            # (la cuenta oficial del snapshot puede llegar atrasada en la última vuelta, así que no basta con ella)
            while i < len(Td) - 1:
                # referencia local: la vuelta siguiente (con lluvia la vuelta tipo en seco no sirve para medir el hueco)
                ref = vt.get(Td[i + 1]) if vt.get(Td[i + 1]) and vt[Td[i + 1]] < 1.6 * self.vuelta_tipo else self.vuelta_tipo
                if (1.85 * ref < Td[i + 1] - Td[i] < 2.15 * ref
                        and (len(Td) < self.tours.get(d, 0)
                             or (not estricto and (vt.get(Td[i + 1]) or 99 * self.vuelta_tipo) < 1.4 * self.vuelta_tipo))):
                    Td.insert(i + 1, (Td[i] + Td[i + 1]) / 2)
                    rep.append(('no registrado', d, round(Td[i + 1], 1)))
                i += 1
            log, k = [], 0
            for t, v, ok in ev:
                if not ok:
                    continue
                while abs(Td[k] - t) > 1e-6:
                    k += 1
                log.append((t, v, k + 1))
            return Td, log, rep

        reps = {}
        for d, K in by.items():
            self.T[d], self.LOG[d], reps[d] = reconstruir(d, K, False)
        # Un paso insertado que deja al kart con más vueltas que alguien clasificado por delante contradice la
        # clasificación oficial: el cronometraje tampoco contó ese paso. Manda la clasificación oficial (las
        # posiciones del informe son las del cronometraje), así que ese kart se rehace sin el paso de más.
        delante = None
        lid0 = next((d for d in self.orden if d in self.T), None)
        # solo si la cuenta oficial es fiable: en algunas sesiones el snapshot se queda una vuelta atrás hasta para el líder
        fiable = lid0 is not None and len(self.T[lid0]) == self.tours.get(lid0)
        for d in self.orden if fiable else []:
            if d not in self.T:
                continue
            if delante is not None and len(self.T[d]) > delante and len(self.T[d]) > self.tours.get(d, 0) and reps[d]:
                Td, log, rep = reconstruir(d, by[d], True)
                for x in reps[d]:
                    if x not in rep:
                        self.reparaciones.append(('paso no contado por el cronometraje', d, x[2]))
                self.T[d], self.LOG[d], reps[d] = Td, log, rep
            n_d = max(len(self.T[d]), self.tours.get(d, 0))
            delante = n_d if delante is None else min(delante, n_d)
        for d in by:
            self.reparaciones += reps[d]
            if d in self.tours and len(self.T[d]) != self.tours[d]:
                self.avisos.append(f'kart {d}: {len(self.T[d])} vueltas reconstruidas frente a {self.tours[d]} oficiales')
        # --- enganche tardío: el logger abrió la sesión con la carrera en marcha (p. ej. tras un reinicio o un corte).
        # A casi todos los karts les faltan las mismas primeras vueltas frente a la cuenta oficial. Se anteponen
        # estimadas (hacia atrás con su primera vuelta cronometrada), sin tiempo, para conservar la numeración oficial,
        # y el cero pasa a la salida estimada.
        self.previas, self.enganche = {}, None
        falta = {d: self.tours[d] - len(self.T[d]) for d in self.T if d in self.tours}
        if (self.relanzada is None and not presalida and falta
                and 2 * sum(1 for k in falta.values() if k >= 2) >= len(falta)):
            # vueltas previas de cada kart: desde una salida común (mediana de las que sugiere cada kart), no desde
            # la cuenta oficial, que puede llevar vueltas descontadas por sanción o pasos perdidos a mitad de carrera
            v0 = {d: self.LOG[d][0][1] if self.LOG[d] and self.LOG[d][0][2] == 1 else self.vuelta_tipo for d in falta}
            s0 = float(np.median([self.T[d][0] - k * v0[d] for d, k in falta.items() if k > 0]))
            falta = {d: max(0, round((self.T[d][0] - s0) / v0[d])) for d in falta}
            for d, k in falta.items():
                if k <= 0:
                    continue
                v0d = v0[d]
                self.T[d] = [self.T[d][0] - v0d * j for j in range(k, 0, -1)] + self.T[d]
                self.LOG[d] = [(t, v, L + k) for t, v, L in self.LOG[d]]
                self.previas[d] = k
                self.avisos = [a for a in self.avisos if not a.startswith(f'kart {d}:')]
                if len(self.T[d]) != self.tours[d]:
                    self.avisos.append(f'kart {d}: {len(self.T[d])} vueltas reconstruidas frente a {self.tours[d]} oficiales')
            s = min(T[0] for T in self.T.values()) - self.vuelta_tipo     # salida estimada
            for d in self.T:
                self.T[d] = [t - s for t in self.T[d]]
                self.LOG[d] = [(t - s, v, L) for t, v, L in self.LOG[d]]
            for d in self.by:
                self.by[d] = [(t - s, v) for t, v in self.by[d]]
            for d in self.stops:
                self.stops[d] = [[a - s, b - s, x] for a, b, x in self.stops[d]]
            self.t0 = t0 = t0 + s * 1000
            self.enganche = dict(min=-s / 60, vueltas=max(self.previas.values()))
        # paso por meta no registrado al principio o al final: el kart está en la vuelta del líder según la diferencia oficial,
        # pero le falta el paso final; se reconstruye con el paso del líder + su diferencia oficial
        lid = self.orden[0]
        for e in self.snap['equipos']:
            d, g = e['dorsal'], e.get('gap') or ''
            if d == lid or d not in self.T or 'v' in g or not g.startswith('+') or len(self.T[d]) != len(self.T[lid]) - 1:
                continue
            t = self.T[lid][-1] + float(g)
            primeros = sorted(T[0] for T in self.T.values())
            if 0.8 * self.vuelta_tipo < t - self.T[d][-1] < 1.6 * self.vuelta_tipo:
                self.T[d].append(t)
                self.reparaciones.append(('no registrado', d, round(t, 1)))
            elif self.T[d][0] - primeros[len(primeros) // 2] > 0.8 * self.vuelta_tipo and self.LOG[d]:
                # le falta el primer paso (fin de la vuelta 1): se reconstruye restando su primera vuelta cronometrada
                t = self.T[d][0] - self.LOG[d][0][1]
                self.T[d].insert(0, t)
                self.LOG[d] = [(a, v, L + 1) for a, v, L in self.LOG[d]]
                self.reparaciones.append(('no registrado', d, round(t, 1)))
                self.avisos = [a for a in self.avisos if not a.startswith(f'kart {d}:')]
                if len(self.T[d]) != self.tours.get(d):
                    self.avisos.append(f'kart {d}: {len(self.T[d])} vueltas reconstruidas frente a {self.tours[d]} oficiales')
        # un paso por meta registrado a destiempo aparece como duplicado + no registrado: no es una anomalía doble
        nor = {(d, t) for k, d, t in self.reparaciones if k == 'no registrado'}
        self.reparaciones = [(k, d, t) for k, d, t in self.reparaciones
                             if not (k == 'duplicado' and any(d == d2 and abs(t - t2) < 15 for d2, t2 in nor))]
        self.fin = max(max(t) for t in self.T.values())
        self.la = {d: {l: v for _, v, l in self.LOG[d]} for d in self.T}
        self.fpos = {e['dorsal']: e['pos'] for e in self.snap['equipos']}
        calc = self.pos_en(self.fin + 1)
        ok = [d for d in self.orden if d in self.T and len(self.T[d]) == self.tours[d]]
        mal = [d for a, d in zip(sorted(ok, key=lambda d: calc[d]), ok) if a != d]
        if mal:
            self.avisos.append('la clasificación reconstruida no coincide con la oficial en los karts ' + ', '.join(mal))
        self.allc = sorted((t, d) for d in by for t, _ in by[d])
        self._tsall = [a for a, _ in self.allc]
        # --- crono
        self.q = None
        if crono:
            qs, ql = L('snapshot', crono), L('laps', crono)
            # en alquiler el kart cambia entre crono y carrera: se casa por nombre de piloto, no por dorsal
            clave = lambda n: unicodedata.normalize('NFKD', n or '').encode('ascii', 'ignore').decode().upper().strip()
            porn = {clave(n): d for d, n in self.names.items()}
            # crono_alias {kart del crono: dorsal de carrera}: piloto que rodó el crono en un kart sin su nombre
            a_carrera = lambda dq, n: (crono_alias or {}).get(dq) or porn.get(clave(n), dq if dq not in self.names or clave(self.names[dq]) == clave(n) else 'Q' + dq)
            eqs = [e for e in qs['equipos'] if e.get('bestLap') and e.get('tours')]
            base = eqs[0]['bestLap']
            qn = {l['dorsal']: l['name'] for l in ql}
            qb = collections.defaultdict(list)
            for l in ql:
                qb[a_carrera(l['dorsal'], l['name'])].append(l['lap_time_ms'] / 1000)
            num = lambda g: float(g) if g and g[0] == '+' and 'v' not in g else 0.0
            dq = {e['dorsal']: a_carrera(e['dorsal'], e.get('name') or qn.get(e['dorsal'])) for e in eqs}
            best = {dq[e['dorsal']]: base + num(e['gap']) for e in eqs}
            pos = {dq[e['dorsal']]: e['pos'] for e in eqs}
            # snapshot del crono pisado por otra sesión (p. ej. la salida de la carrera con el crono aún abierto):
            # su orden y sus diferencias no son de mejor vuelta. Mandan las vueltas registradas del crono.
            mal_q = sum(1 for e in eqs if e.get('bestLap') and abs(best[dq[e['dorsal']]] - e['bestLap']) > 0.002)
            if 2 * mal_q > len(eqs):
                best = {d: min(v) for d, v in qb.items() if d in dq.values()}
                pos = {d: i + 1 for i, d in enumerate(sorted(best, key=best.get))}
                eqs = sorted(eqs, key=lambda e: best.get(dq[e['dorsal']], 999))
                self.avisos.append('la clasificación guardada del crono no corresponde a mejores vueltas (el registro la pisó al empezar la carrera): el crono se ordena por la mejor vuelta registrada de cada kart')
            self.q = dict(pos=pos,
                          best=best,
                          kart={v: k for k, v in dq.items()},
                          laps=dict(qb), orden=[dq[e['dorsal']] for e in eqs])

    # ---------- utilidades ----------
    def nombre(self, d, corto=False):
        """Nombre del piloto; corto = 'dorsal Apellido' (con inicial si el apellido se repite)."""
        al = getattr(self, 'alias', {}).get(d)
        n = al or self.names.get(d, d).title()
        if not corto:
            return n
        if al:
            return f"{d} {al}"                   # alias elegido a mano (p. ej. nombre de equipo): tal cual
        p = n.split()
        ap = p[-1] if len(p[-1]) > 2 else n
        rep = sum(1 for x in self.names if (getattr(self, 'alias', {}).get(x) or self.names[x].title()).split()[-1] == p[-1])
        return f"{d} {p[0][0]}. {ap}" if rep > 1 and len(p) > 1 else f"{d} {ap}"

    def pos_en(self, t):
        r = []
        for d, Td in self.T.items():
            k = bisect.bisect_right(Td, t + 1e-6)
            r.append((-k, Td[k - 1] if k else 0, d))
        r.sort()
        return {d: i + 1 for i, (_, _, d) in enumerate(r)}

    def vueltas(self, d):
        """Vueltas completadas: las reconstruidas si el snapshot oficial se quedó atrás (último paso sin contar)."""
        return max(self.tours.get(d, 0), len(self.T.get(d, [])))

    def ocultas(self, d):
        logged = set(self.la[d])
        return [l for l in range(self.previas.get(d, 0) + 1, len(self.T[d]) + 1) if l not in logged]

    def paradas_vuelta(self, d):
        """Pares (vuelta de entrada, vuelta de salida) de cada parada."""
        o = self.ocultas(d)
        return [(a, b) for a, b in zip(o, o[1:]) if b == a + 1][:len(self.stops[d]) or None]

    def stints(self, d):
        """[(L_ini, L_fin)] de cada stint, por huecos de numeración en las vueltas cronometradas."""
        Ls = sorted(self.la[d])
        out, a = [], Ls[0]
        for x, y in zip(Ls, Ls[1:]):
            if y - x > 1 and (x + 1, x + 2) in self.paradas_vuelta(d):
                out.append((a, x)); a = y
        out.append((a, Ls[-1]))
        return out

    def limpias(self, d, tope=None):
        """Tiempos de vuelta sin la salida ni la primera vuelta de cada stint (ni vueltas atípicas)."""
        tope = tope or self.vuelta_tipo + 1.6
        ini = {a for a, _ in self.stints(d)}
        return [v for l, v in self.la[d].items() if l not in ini and v < tope]

    def stats(self, d):
        x = self.limpias(d) or sorted(self.la[d].values())   # kart muy lento: ninguna vuelta bajo el tope
        return dict(media=float(np.mean(x)), mediana=float(np.median(x)), q1=float(np.percentile(x, 25)),
                    q3=float(np.percentile(x, 75)), mejor=min(self.la[d].values()), sd=float(np.std(x)), n=len(x))

    def stint_stats(self, d):
        out = []
        for a, b in self.stints(d):
            x = [self.la[d][l] for l in range(a + 1, b + 1) if l in self.la[d]] or [self.la[d][a]]
            out.append(dict(ini=a, fin=b, n=b - a + 1, media=float(np.mean(x)), mediana=float(np.median(x)),
                            mejor=min(x), sd=float(np.std(x))))
        return out

    def ciclos(self, d):
        """Paso completo por box: de la última vuelta antes de entrar a la primera cronometrada tras salir."""
        Td = self.T[d]
        return [Td[b] - Td[a - 2] for a, b in self.paradas_vuelta(d) if a >= 2 and b < len(Td)]

    def estado(self, d, L):
        """Nº de paradas completadas en la vuelta L, o None si está en plena parada."""
        n = 0
        for a, b in self.paradas_vuelta(d):
            if L in (a, b):
                return None
            if L > b:
                n += 1
        return n

    def hueco(self, yo, r, L):
        if L > len(self.T[yo]) or L > len(self.T[r]):
            return None
        return self.T[r][L - 1] - self.T[yo][L - 1]

    def comparable(self, yo, r, L):
        if L <= max(self.previas.get(yo, 0), self.previas.get(r, 0)):
            return False                         # vueltas sin grabar (enganche tardío): pasos estimados
        a, b = self.estado(yo, L), self.estado(r, L)
        return a is not None and a == b and self.hueco(yo, r, L) is not None

    def tramos_comparables(self, yo, r):
        n = min(len(self.T[yo]), len(self.T[r]))
        out, cur = [], None
        for L in range(1, n + 1):
            if self.comparable(yo, r, L):
                cur = [L, L] if cur is None else [cur[0], L]
            elif cur:
                out.append(tuple(cur)); cur = None
        if cur:
            out.append(tuple(cur))
        return [t for t in out if t[1] - t[0] >= 1]

    def hueco_oficial(self, yo, r):
        """Diferencia oficial en meta (positivo = acabo delante). None si no están en la misma vuelta."""
        base, grupo = {}, 0
        for e in self.snap['equipos']:
            g = e.get('gap') or ''
            if 'v' in g:
                grupo += 1; base[e['dorsal']] = (grupo, 0.0)
            else:
                base[e['dorsal']] = (grupo, float(g) if g else 0.0)
        if base[yo][0] != base[r][0]:
            return None
        return base[r][1] - base[yo][1]

    def cascada(self, yo, r, cortes=None):
        """Descompone la evolución del hueco con r en tramos comparables y fases de paradas descompasadas.
        cortes: vueltas donde partir además los tramos en pista (en una sprint sin paradas, las fases de la carrera)."""
        tr = []
        for a, b in self.tramos_comparables(yo, r):
            cs = [a] + sorted(c for c in cortes or [] if a < c < b) + [b]
            tr += list(zip(cs, cs[1:]))
        if not tr:
            return []
        g = lambda L: self.hueco(yo, r, L)
        pasos = [dict(tipo='abs', etiqueta=f'Hueco\nvuelta {tr[0][0]}', valor=g(tr[0][0]))]
        for i, (a, b) in enumerate(tr):
            if i and tr[i - 1][1] != a:
                pa, pb = tr[i - 1][1], a
                pasos.append(dict(tipo='d', etiqueta=f'Paradas\ndescompasadas\n(v{pa}-{pb})', valor=g(pb) - g(pa), fase='paradas', ini=pa, fin=pb))
            if b > a:
                pasos.append(dict(tipo='d', etiqueta=f'En pista\n(v{a}-{b})', valor=g(b) - g(a), fase='pista', ini=a, fin=b))
        of = self.hueco_oficial(yo, r)
        final = of if of is not None else g(tr[-1][1])
        pasos[-1]['valor'] += final - g(tr[-1][1])     # cuadra con la diferencia oficial
        pasos.append(dict(tipo='abs', etiqueta='Hueco\nen meta', valor=final, oficial=of is not None))
        return pasos

    def vecinos(self, yo, t):
        j = bisect.bisect_left(self._tsall, t - 1e-6)
        while self.allc[j][1] != yo:
            j += 1
        a = self.allc[j - 1] if j else None
        b = self.allc[j + 1] if j + 1 < len(self.allc) else None
        return ((a[1], t - a[0]) if a else (None, None)), ((b[1], b[0] - t) if b else (None, None))

    def eventos(self, yo):
        """Cambios de orden con cada kart a igualdad de vuelta (adelantamientos reales, no por paradas)."""
        out = []
        for r in self.T:
            if r == yo:
                continue
            prev = None   # último hueco claro (|g| > 0,15 s); los empates de resolución no cuentan como cambio
            for L in range(1, min(len(self.T[yo]), len(self.T[r])) + 1):
                if not self.comparable(yo, r, L):
                    prev = None; continue
                g = self.hueco(yo, r, L)
                if abs(g) > 30:
                    prev = None; continue
                if abs(g) <= 0.15:
                    continue
                if prev and L - prev[0] <= 3 and (prev[1] > 0) != (g > 0):
                    out.append((L, r, 'adelanto a' if g > 0 else 'me pasa'))
                prev = (L, g)
        return sorted(out)
