"""
Mide hacia dónde y qué tan rápido se movió cada mancha de lluvia, comparando cuadros de radar.

No es un pronóstico: describe lo que ya pasó en los últimos 30 minutos.
Trabaja en una malla de unos 2 km por celda. Si el movimiento no es claro, no da dirección.
"""
import io
import json
import math
from datetime import datetime, timedelta

import numpy as np
from PIL import Image

from procesar_cuadro import CLASES_LLUVIA

LADO_PNG, PASO = 964, 4
N = LADO_PNG // PASO                          # malla de 241 x 241
KM = 250 / 482 * PASO                         # km por celda
ATRASOS = (10, 15, 20, 30)                    # minutos hacia atrás con que se compara
MIN_CELDAS = 12                               # manchas más chicas (unos 50 km²) no se miden
MIN_CALCE, MAX_DIFERENCIA, MIN_KMH = 0.6, 16, 6
MARGEN = 40                                   # celdas de borde vacías: 60 km/h durante 60 min son 29

_v = np.arange(-60, 61, 4)
VELOCIDADES = np.array([(x, y) for x in _v for y in _v if x * x + y * y <= 3600], np.float32)


def leer(png):
    """PNG de lluvia de la página -> intensidad media por celda (0 = seco, 5 = muy fuerte)."""
    a = np.asarray(Image.open(io.BytesIO(png)).convert("RGBA"))[:N * PASO, :N * PASO]
    nivel = np.zeros(a.shape[:2], np.float32)
    for i, (_, color, _) in enumerate(CLASES_LLUVIA, 1):
        nivel[(a[..., :3] == color).all(-1) & (a[..., 3] == 255)] = i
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
    """anteriores: {minutos: Cuadro} con todos los ATRASOS. -> dict (vx al este, vy al sur, en km/h)."""
    s = {k: _calces(cuadro, anteriores[k], mancha, -k) for k in ATRASOS}
    total = sum(s.values())
    mejor = int(total.argmax())
    vx, vy = map(float, VELOCIDADES[mejor])
    reciente = VELOCIDADES[int((s[10] + s[15]).argmax())]
    antes = VELOCIDADES[int((s[20] + s[30]).argmax())]
    calce = float(total[mejor] / (cuadro.suave[mancha].sum() * len(ATRASOS)))
    kmh = math.hypot(vx, vy)
    clara = calce > MIN_CALCE and math.hypot(*(reciente - antes)) <= MAX_DIFERENCIA and kmh >= MIN_KMH
    return {"vx": vx, "vy": vy, "kmh": kmh, "calce": calce, "clara": bool(clara)}


# ------------------------------------------------------------------ Para la página ---
MAX_PUNTOS = 24                               # puntos de borde que se envían por mancha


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


def actualizar(datos, log=print):
    """Agrega a datos/movimiento.js los cuadros que faltan. Usa solo cuadros de radar ya publicados."""
    import paquetes

    cuadros = {c["radar_utc"]: c["radar"] for c in paquetes._leer_js(datos / "index.js") or []}
    ruta = datos / "movimiento.js"
    hechos = {k: v for k, v in (paquetes._leer_js(ruta) or {}).items() if k in cuadros}
    horas = {datetime.fromisoformat(k): k for k in cuadros}

    def cercano(t):                           # el cuadro a 3 minutos o menos
        q = min(horas, key=lambda h: abs(h - t))
        return horas[q] if abs(q - t) <= timedelta(minutes=3) else None

    faltan = {}
    for t, k in horas.items():
        previos = {a: cercano(t - timedelta(minutes=a)) for a in ATRASOS}
        if k not in hechos and all(previos.values()):
            faltan[k] = previos
    usados = sorted({cuadros[k] for k in faltan} | {cuadros[p] for q in faltan.values() for p in q.values()})
    png = paquetes._contenidos(usados, datos) if usados else {}
    listos = {n: Cuadro(leer(b)) for n, b in png.items()}
    for k, previos in faltan.items():
        c, antes = listos[cuadros[k]], {a: listos[cuadros[p]] for a, p in previos.items()}
        hechos[k] = []
        for mancha in c.manchas():
            m = medir(c, antes, mancha)
            puntos = borde(c, mancha, m) if m["clara"] else []
            if puntos:
                hechos[k].append([round(m["vx"]), round(m["vy"]), puntos])
    ruta.write_text("window.MOVIMIENTO = " + json.dumps(hechos, separators=(",", ":")) + ";\n", encoding="utf-8")
    log(f"Movimiento: {len(faltan)} cuadros medidos.")
