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
import radar_extract as rx
from procesar_cuadro import clases_de, maximo_3x3
from radares import ACTUAL

PASO = ACTUAL.paso                            # puntos de la imagen por celda
N = rx.LADO // PASO                           # malla de 241 x 241 en Piura
LADO_PNG = N * PASO
KM = ACTUAL.alcance_km / math.sqrt(ACTUAL.radios[0] * ACTUAL.radios[1]) * PASO      # km por celda
MIN_CELDAS_QUIETA, MAX_KMH_QUIETA = 80, 6     # casi quieta: solo manchas grandes (unos 350 km²)
ATRASOS = (10, 15, 20, 30)                    # minutos hacia atrás con que se compara
MIN_CELDAS = 12                               # manchas más chicas (unos 50 km²) no se miden
MIN_CALCE, MAX_DIFERENCIA = 0.6, 16
SEGUIDOS, MIN_ACUERDO, MIN_KMH = 4, 0.85, 10   # cuadros seguidos que deben coincidir, y avance mínimo
REGLA = 7                                     # subirla cuando cambie la regla: vuelve a medir lo publicado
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
MIN_PUNTOS_CRECE, MAX_PUNTOS_CRECE = 8, 56      # con menos de 8 parecen palos sueltos: no se señala
SEPARA_LEJOS, SEPARA_CERCA = 13, 7            # en puntos de la imagen (0,5 km): con el mapa completo y de cerca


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


def _hacia_afuera(cuadro, mancha, libre):
    """Por celda de la mancha: hacia dónde hay menos lluvia (ux, uy) y si a esas distancias ya no llueve."""
    y, x = mancha
    gy = cuadro.suave[y + 1, x] - cuadro.suave[y - 1, x]
    gx = cuadro.suave[y, x + 1] - cuadro.suave[y, x - 1]
    largo = np.hypot(gx, gy)
    ok = largo > 0
    ux, uy = -gx / np.where(ok, largo, 1), -gy / np.where(ok, largo, 1)
    for d in libre:
        ok &= ~cuadro.lluvia[np.rint(y + uy * d).astype(int), np.rint(x + ux * d).astype(int)]
    return ux, uy, ok


def borde_que_crecio(cuadro, mancha, antes, png):
    """Puntos pegados al borde por donde avanzó la mancha desde antes (dónde llovía hace 30 min), con su rumbo hacia afuera.
    -> [cuántos bastan con el mapa completo, x, y, rumbo, x, y, rumbo, ...], o vacío si son pocos.
    x, y en puntos de la imagen (964 x 964). rumbo de 0 a 31: 0 = este, 8 = sur. Van ordenados para que los
    primeros ya queden repartidos por todo el borde."""
    y, x = mancha
    ux, uy, ok = _hacia_afuera(cuadro, mancha, (1.5, 2.5))
    if (ok & ~antes[y, x]).sum() >= MIN_PUNTOS_CRECE:
        ok &= ~antes[y, x]
    if not ok.any():
        return []
    ux, uy = ux[ok], uy[ok]
    px, py = ((q[ok] - MARGEN) * PASO + (PASO - 1) / 2 for q in (x, y))
    llueve = clases_de(Image.open(io.BytesIO(png)).convert("RGBA")) > 0
    paso = np.arange(3 * PASO)[:, None]                 # se sale de la lluvia paso a paso, en la imagen fina
    fx, fy = (np.clip(np.rint(p + u * paso).astype(int), 0, LADO_PNG - 1) for p, u in ((px, ux), (py, uy)))
    ultimo = np.where(llueve[fy, fx], paso, 0).max(0) + 1
    p = np.rint(np.stack([px + ux * ultimo, py + uy * ultimo], 1)).astype(int)
    rumbo = np.rint(np.arctan2(uy, ux) / math.pi * 16).astype(int) % 32
    # El siguiente es siempre el más lejano de los ya elegidos
    orden, lejos, bastan = [0], np.hypot(*(p - p[0]).T), 0
    while len(orden) < MAX_PUNTOS_CRECE and lejos.max() >= SEPARA_CERCA:
        k = int(lejos.argmax())
        if lejos[k] < SEPARA_LEJOS and not bastan:
            bastan = len(orden)
        orden.append(k)
        lejos = np.minimum(lejos, np.hypot(*(p - p[k]).T))
    if len(orden) < MIN_PUNTOS_CRECE:
        return []
    return [max(bastan or len(orden), MIN_PUNTOS_CRECE)] + [int(v) for k in orden for v in (*p[k], rumbo[k])]


def contorno(cuadro, mancha):
    """Puntos separados alrededor de toda la mancha, justo afuera. -> [x, y, x, y, ...]"""
    y, x = mancha
    ux, uy, ok = _hacia_afuera(cuadro, mancha, (1.5, 2.5, 3.5, 4.5, 5.5))
    puntos = np.stack([np.rint(x + ux * 1.5), np.rint(y + uy * 1.5)], 1)[ok].astype(int) - MARGEN
    puntos = puntos[((puntos >= 0) & (puntos < N)).all(1)]
    separa = 4
    while True:
        elegidos = []
        for p in puntos:
            if all((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 >= separa ** 2 for q in elegidos):
                elegidos.append(p)
                if len(elegidos) > MAX_PUNTOS_QUIETA:
                    break
        if len(elegidos) <= MAX_PUNTOS_QUIETA:
            return [int(v) for p in elegidos for v in p]
        separa += 1


def actualizar(datos, log=print):
    """Agrega a datos/movimiento.js los cuadros que faltan. Usa solo cuadros de radar ya publicados."""
    import paquetes
    import zonas                              # aquí, porque zonas.py usa este archivo

    cuadros = {c["radar_utc"]: c["radar"] for c in paquetes._leer_js(datos / "index.js") or []}
    ruta = datos / "movimiento.js"
    previo = paquetes._leer_js(ruta) or {}
    previo = previo if previo.get("regla") == REGLA else {}
    hechos = {k: v for k, v in previo.items() if k in cuadros}
    quietas = {k: v for k, v in previo.get("quietas", {}).items() if k in cuadros}      # aparte: contorno de cada una
    crecen = {k: v for k, v in previo.get("crecio", {}).items() if k in cuadros}      # borde que avanzó, con su rumbo
    horas = {datetime.fromisoformat(k): k for k in cuadros}

    def cercano(t):                           # el cuadro a 3 minutos o menos
        q = min(horas, key=lambda h: abs(h - t))
        return q if abs(q - t) <= timedelta(minutes=3) else None

    def antes(t):
        # Con el tiempo real entre cuadros: en Lima no vienen cada 5 minutos exactos
        q = [cercano(t - timedelta(minutes=a)) for a in ATRASOS]
        return {round((t - h).total_seconds() / 60): h for h in q if h and h < t}

    faltan = {}
    for t, k in horas.items():
        serie = [cercano(t - timedelta(minutes=5 * i)) for i in range(SEGUIDOS)]
        if k not in hechos and all(serie) and len(set(serie)) == SEGUIDOS and all(alcanza(antes(h)) for h in serie):
            faltan[t] = serie
    medir_en = {h for serie in faltan.values() for h in serie}
    otros = {h for t in faltan if (h := cercano(t - timedelta(minutes=5 * SEGUIDOS))) and h != faltan[t][-1] and alcanza(antes(h))}
    usados = medir_en | otros | {p for h in medir_en | otros for p in antes(h).values()}

    def hace(h, minutos):                     # para crecimiento.py: solo cuadros ya leídos
        q = cercano(h - timedelta(minutes=minutos))
        return q if q in usados and q != h else None
    png = paquetes._contenidos(sorted(cuadros[horas[h]] for h in usados), datos) if usados else {}
    listos = {h: Cuadro(leer(png[cuadros[horas[h]]], finos=True)) for h in usados}
    medidas = {h: medir_todas(listos[h], {a: listos[p] for a, p in antes(h).items()}) for h in medir_en}
    mapas, por_zonas = {}, {}

    def en_zonas(h):
        if h not in por_zonas:
            por_zonas[h] = zonas.medir(listos[h], {a: listos[p] for a, p in antes(h).items()})
        return por_zonas[h]

    def mapa(h):
        if h not in mapas:
            mapas[h] = crecimiento.Mapa(listos[h])
        return mapas[h]

    for t, serie in faltan.items():
        hechos[horas[t]] = []
        crecieron = crecimiento.que_crecieron(mapa, t, hace)
        quinto, vistas = cercano(t - timedelta(minutes=5 * SEGUIDOS)), None
        for mancha, _, d, quieta in direcciones([medidas[h] for h in serie]):
            # Una mancha grande puede estar quieta en casi todo y avanzar por un borde: se mide por zonas
            if len(mancha[0]) * KM ** 2 >= zonas.KM2_GRANDE:
                vistas = vistas or zonas.senales([en_zonas(h) for h in serie + ([quinto] if quinto in otros else [])])
                partes, quieto = zonas.de_mancha(listos[t], mancha, vistas)
                quieta = False                # los puntos van solo en las zonas quietas
                if partes or not d:
                    hechos[horas[t]] += partes
                    crecio_entera = not partes and int(mapa(t).nro[mancha[0][0], mancha[1][0]]) in crecieron
                    if quieto and not crecio_entera:
                        quietas.setdefault(horas[t], []).append(quieto)
                    if partes:
                        continue
            # Una sola señal por mancha: manda el rumbo; después, si creció; al final, si está casi quieta
            if not d and int(mapa(t).nro[mancha[0][0], mancha[1][0]]) in crecieron:
                puntos = borde_que_crecio(listos[t], mancha, listos[hace(t, 30)].lluvia, png[cuadros[horas[t]]])
                if puntos:
                    crecen.setdefault(horas[t], []).append(puntos)
                    continue
            if quieta:
                quietas.setdefault(horas[t], []).append(contorno(listos[t], mancha))
            puntos = borde(listos[t], mancha, d) if d else []
            if puntos:
                hechos[horas[t]].append([round(d["vx"]), round(d["vy"]), puntos])
    hechos.update(regla=REGLA, quietas=quietas, crecio=crecen)
    ruta.write_text("window.MOVIMIENTO = " + json.dumps(hechos, separators=(",", ":")) + ";\n", encoding="utf-8")
    log(f"Movimiento: {len(faltan)} cuadros medidos.")
