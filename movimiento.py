"""
Mide hacia dónde y qué tan rápido se movió cada mancha de lluvia, comparando cuadros de radar.

No es un pronóstico: describe lo que ya pasó en los últimos 45 minutos.
Trabaja en una malla de unos 2 km por celda. Si el movimiento no es claro, no da dirección.
"""
import io
import json
import math
from datetime import datetime, timedelta

import numpy as np
from PIL import Image

import crecimiento
from procesar_cuadro import clases_de, maximo_3x3

LADO_PNG, PASO = 964, 4
N = LADO_PNG // PASO                          # malla de 241 x 241
KM = 250 / 482 * PASO                         # km por celda
MIN_CELDAS_QUIETA, MAX_KMH_QUIETA = 80, 6     # casi quieta: solo manchas grandes (unos 350 km²)
ATRASOS = (10, 15, 20, 30)                    # minutos hacia atrás con que se compara
MIN_CELDAS = 12                               # manchas más chicas (unos 50 km²) no se miden
MIN_CALCE, MAX_DIFERENCIA = 0.6, 16
SEGUIDOS, MIN_ACUERDO, MIN_KMH = 4, 0.85, 10   # cuadros seguidos que deben coincidir, y avance mínimo
REGLA = 5                                     # subirla cuando cambie la regla: vuelve a medir lo publicado
MARGEN = 40                                   # celdas de borde vacías: 60 km/h durante 60 min son 29

_v = np.arange(-60, 61, 4)
VELOCIDADES = np.array([(x, y) for x in _v for y in _v if x * x + y * y <= 3600], np.float32)


def leer(png, finos=None):
    """Imagen de lluvia de la página -> intensidad media por celda (0 = seco, 5 = muy fuerte)."""
    im = Image.open(io.BytesIO(png))
    nivel = clases_de(im.convert("RGBA")).astype(np.float32)
    if finos is None:                                   # un PNG dice con qué estilo se hizo; un WebP de paquetes.py, no
        finos = int(im.info.get("estilo", 1)) >= 5
    if finos:                                           # antes los puntos venían engordados: la regla se midió así
        nivel = maximo_3x3(nivel)
    nivel = nivel[:N * PASO, :N * PASO]
    return nivel.reshape(N, PASO, N, PASO).mean((1, 3))


class Cuadro:
    def __init__(self, malla):
        g = np.pad(malla, MARGEN)
        self.lluvia = g > 0.5
        self.cerca = np.zeros_like(self.lluvia)      # con lluvia a 2 celdas o menos
        suma, peso = np.zeros_like(g), 0
        for dy in range(-2, 3):
            for dx in range(-2, 3):
                k = 3 - max(abs(dx), abs(dy))
                m = np.roll(g, (dy, dx), (0, 1))
                suma += m * k
                peso += k
                self.cerca |= m > 0.5
        self.suave = np.minimum(suma / peso, 2.5)

    def manchas(self):
        """Lista de (filas, columnas) de cada mancha, de la más grande a la más chica."""
        pend, salida = self.cerca.copy(), []
        for y, x in zip(*np.nonzero(self.cerca)):
            if not pend[y, x]:
                continue
            pila, celdas = [(y, x)], []
            pend[y, x] = False
            while pila:
                j, i = pila.pop()
                if self.lluvia[j, i]:
                    celdas.append((j, i))
                for q in ((j + 1, i), (j - 1, i), (j, i + 1), (j, i - 1)):
                    if pend[q]:
                        pend[q] = False
                        pila.append(q)
            if len(celdas) >= MIN_CELDAS:
                salida.append(tuple(np.array(celdas).T))
        return sorted(salida, key=lambda c: -len(c[0]))


def _calces(cuadro, otro, mancha, minutos):
    """Cuánto coincide la mancha con otro cuadro para cada velocidad. minutos < 0 = hacia atrás."""
    y, x = mancha
    d = VELOCIDADES * minutos / 60 / KM
    yy = np.rint(y[None, :] + d[:, 1:2]).astype(int)
    xx = np.rint(x[None, :] + d[:, 0:1]).astype(int)
    return np.minimum(cuadro.suave[y, x][None, :], otro.suave[yy, xx]).sum(1)


def medir(cuadro, anteriores, mancha):
    """anteriores: {minutos: Cuadro}. -> dict (vx al este, vy al sur, en km/h). Es la medida de un solo cuadro:
    todavía no basta para mostrar una dirección (ver direcciones)."""
    s = {k: _calces(cuadro, c, mancha, -k) for k, c in anteriores.items()}
    total = sum(s.values())
    mejor = int(total.argmax())
    vx, vy = map(float, VELOCIDADES[mejor])
    reciente = VELOCIDADES[int(sum(v for k, v in s.items() if k <= 15).argmax())]
    antes = VELOCIDADES[int(sum(v for k, v in s.items() if k > 15).argmax())]
    calce = float(total[mejor] / (cuadro.suave[mancha].sum() * len(s)))
    fiable = calce > MIN_CALCE and math.hypot(*(reciente - antes)) <= MAX_DIFERENCIA
    return {"vx": vx, "vy": vy, "kmh": math.hypot(vx, vy), "calce": calce, "fiable": bool(fiable)}


def alcanza(anteriores):
    """Se tolera que falte uno de los cuadros anteriores, pero no los dos recientes ni los dos antiguos."""
    return len(anteriores) >= 3


def medir_todas(cuadro, anteriores):
    return [(m, medir(cuadro, anteriores, m)) for m in cuadro.manchas()]


def _misma(mancha, medidas):
    """La medida de esta mancha en el cuadro anterior: la que más se superpone, o None."""
    mejor, cuanto = None, 0
    for otra, m in medidas:
        mascara = np.zeros((N + 2 * MARGEN,) * 2, bool)
        mascara[otra] = True
        n = int(mascara[mancha].sum())
        if n > cuanto and n > 0.3 * min(len(mancha[0]), len(otra[0])):
            mejor, cuanto = (otra, m), n
    return mejor


def direcciones(serie):
    """serie: medir_todas() de los últimos SEGUIDOS cuadros, el más nuevo primero.
    -> [(mancha, medida, dirección o None, quieta)]. Hay dirección solo si las medidas seguidas coinciden
    y la lluvia avanza de verdad: en una mancha casi quieta, un cuadro suelto apunta a cualquier lado."""
    salida = []
    for mancha, m in serie[0]:
        cadena = [(mancha, m)]
        for medidas in serie[1:]:
            previa = _misma(cadena[-1][0], medidas)
            if not previa:
                break
            cadena.append(previa)
        ms, d, quieta = [q for _, q in cadena], None, False
        if len(ms) == SEGUIDOS and m["fiable"] and sum(q["fiable"] for q in ms) >= SEGUIDOS - 1:
            vx, vy = (sum(q[c] for q in ms) / SEGUIDOS for c in ("vx", "vy"))
            kmh, media = math.hypot(vx, vy), sum(q["kmh"] for q in ms) / SEGUIDOS
            if kmh >= MIN_KMH and kmh >= MIN_ACUERDO * media:
                d = {"vx": vx, "vy": vy, "kmh": kmh}
            # Entre "quieta" y "avanza" queda una franja sin nada, para que no salte de una a otra
            quieta = kmh <= MAX_KMH_QUIETA and media <= MAX_KMH_QUIETA + 2 and len(mancha[0]) >= MIN_CELDAS_QUIETA
        salida.append((mancha, m, d, quieta))
    return salida


# ------------------------------------------------------------------ Para la página ---
MAX_PUNTOS = 24                               # puntos de borde que se envían por mancha
MAX_PUNTOS_QUIETA = 36
MAX_PUNTOS_CRECE = 24


def borde(cuadro, mancha, m):
    """Puntos del lado por donde avanza la mancha: hacia adelante no hay más lluvia. -> [x, y, x, y, ...]"""
    y, x = mancha
    ux, uy = m["vx"] / m["kmh"], m["vy"] / m["kmh"]
    libre = np.ones(len(x), bool)
    for d in (1.5, 2.5, 3.5, 4.5, 5.5):
        libre &= ~cuadro.lluvia[np.rint(y + uy * d).astype(int), np.rint(x + ux * d).astype(int)]
    x, y = x[libre] - MARGEN, y[libre] - MARGEN
    if len(x) > MAX_PUNTOS:                   # repartidos a lo ancho del frente
        orden = np.argsort(x * -uy + y * ux)[np.linspace(0, len(x) - 1, MAX_PUNTOS).astype(int)]
        x, y = x[orden], y[orden]
    return np.stack([x, y], 1).ravel().tolist()


def contorno(cuadro, mancha, antes=None):
    """Puntos separados alrededor de toda la mancha, justo afuera. -> [x, y, x, y, ...]
    Con antes (dónde llovía hace 30 min), solo los del borde que avanzó y con su rumbo hacia afuera, de 0 a 31:
    [x, y, rumbo, ...]. 0 = este, 8 = sur."""
    y, x = mancha
    gy = cuadro.suave[y + 1, x] - cuadro.suave[y - 1, x]
    gx = cuadro.suave[y, x + 1] - cuadro.suave[y, x - 1]
    largo = np.hypot(gx, gy)
    ok = largo > 0
    ux, uy = -gx / np.where(ok, largo, 1), -gy / np.where(ok, largo, 1)      # hacia donde hay menos lluvia
    for d in (1.5, 2.5, 3.5, 4.5, 5.5):
        ok &= ~cuadro.lluvia[np.rint(y + uy * d).astype(int), np.rint(x + ux * d).astype(int)]
    maximo = MAX_PUNTOS_QUIETA if antes is None else MAX_PUNTOS_CRECE
    if antes is not None and (ok & ~antes[y, x]).sum() >= 8:
        ok &= ~antes[y, x]
    puntos = np.stack([np.rint(x + ux * 1.5), np.rint(y + uy * 1.5)], 1)[ok].astype(int) - MARGEN
    if antes is not None:
        puntos = np.column_stack([puntos, np.rint(np.arctan2(uy, ux)[ok] / math.pi * 16).astype(int) % 32])
    puntos = puntos[((puntos[:, :2] >= 0) & (puntos[:, :2] < N)).all(1)]
    separa = 4
    while True:
        elegidos = []
        for p in puntos:
            if all((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 >= separa ** 2 for q in elegidos):
                elegidos.append(p)
                if len(elegidos) > maximo:
                    break
        if len(elegidos) <= maximo:
            return [int(v) for p in elegidos for v in p]
        separa += 1


def actualizar(datos, log=print):
    """Agrega a datos/movimiento.js los cuadros que faltan. Usa solo cuadros de radar ya publicados."""
    import paquetes

    cuadros = {c["radar_utc"]: c["radar"] for c in paquetes._leer_js(datos / "index.js") or []}
    ruta = datos / "movimiento.js"
    previo = paquetes._leer_js(ruta) or {}
    previo = previo if previo.get("regla") == REGLA else {}
    hechos = {k: v for k, v in previo.items() if k in cuadros}
    quietas = {k: v for k, v in previo.get("quietas", {}).items() if k in cuadros}      # aparte: contorno de cada una
    crecen = {k: v for k, v in previo.get("crecen", {}).items() if k in cuadros}      # borde que avanzó, con su rumbo
    horas = {datetime.fromisoformat(k): k for k in cuadros}

    def cercano(t):                           # el cuadro a 3 minutos o menos
        q = min(horas, key=lambda h: abs(h - t))
        return q if abs(q - t) <= timedelta(minutes=3) else None

    def antes(t):
        q = {a: cercano(t - timedelta(minutes=a)) for a in ATRASOS}
        return {a: h for a, h in q.items() if h}

    faltan = {}
    for t, k in horas.items():
        serie = [cercano(t - timedelta(minutes=5 * i)) for i in range(SEGUIDOS)]
        if k not in hechos and all(serie) and len(set(serie)) == SEGUIDOS and all(alcanza(antes(h)) for h in serie):
            faltan[t] = serie
    medir_en = {h for serie in faltan.values() for h in serie}
    usados = medir_en | {p for h in medir_en for p in antes(h).values()}

    def hace(h, minutos):                     # para crecimiento.py: solo cuadros ya leídos
        q = cercano(h - timedelta(minutes=minutos))
        return q if q in usados and q != h else None
    png = paquetes._contenidos(sorted(cuadros[horas[h]] for h in usados), datos) if usados else {}
    listos = {h: Cuadro(leer(png[cuadros[horas[h]]], finos=True)) for h in usados}
    medidas = {h: medir_todas(listos[h], {a: listos[p] for a, p in antes(h).items()}) for h in medir_en}
    mapas = {}

    def mapa(h):
        if h not in mapas:
            mapas[h] = crecimiento.Mapa(listos[h])
        return mapas[h]

    for t, serie in faltan.items():
        hechos[horas[t]] = []
        crecieron = crecimiento.que_crecieron(mapa, t, hace)
        for mancha, _, d, quieta in direcciones([medidas[h] for h in serie]):
            # Una sola señal por mancha: manda el rumbo; después, si creció; al final, si está casi quieta
            if not d and int(mapa(t).nro[mancha[0][0], mancha[1][0]]) in crecieron:
                puntos = contorno(listos[t], mancha, listos[hace(t, 30)].lluvia)
                if puntos:
                    crecen.setdefault(horas[t], []).append(puntos)
                    continue
            if quieta:
                quietas.setdefault(horas[t], []).append(contorno(listos[t], mancha))
            puntos = borde(listos[t], mancha, d) if d else []
            if puntos:
                hechos[horas[t]].append([round(d["vx"]), round(d["vy"]), puntos])
    hechos.update(regla=REGLA, quietas=quietas, crecen=crecen)
    ruta.write_text("window.MOVIMIENTO = " + json.dumps(hechos, separators=(",", ":")) + ";\n", encoding="utf-8")
    log(f"Movimiento: {len(faltan)} cuadros medidos.")
