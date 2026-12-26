"""
Prueba cuándo conviene señalar que una mancha de lluvia creció, y qué le pasó después, según la hora del día.
La llama probar_movimiento.py con los cuadros guardados en archivo/ de R2. Solo lee: no cambia nada de la página.
"""
import math
from collections import defaultdict
from datetime import timedelta

import numpy as np

import movimiento as mv

SUBE_30, SUBE_15 = 1.3, 1.1                   # área frente a la de hace 30 y 15 minutos
NO_BAJA = 0.97                                # frente al cuadro anterior: si se achica, la señal se quita
LADOS, PARTE = 3, 0.12                        # lados con al menos 12 % de lo que creció
KM_BORDE, MAX_BORDE = 238, 0.25               # lluvia que entra por el límite del radar (250 km) no es crecimiento
KM2 = mv.KM ** 2
NORTE, SUR, OESTE, ESTE = -2.919, -7.4152, -82.9373, -78.4411      # recuadro del radar de Piura
BLOQUES = [("12 a 3 a. m.", 0, 3), ("3 a 6 a. m.", 3, 6), ("6 a 10 a. m.", 6, 10), ("10 a. m. a 2 p. m.", 10, 14),
           ("2 a 6 p. m.", 14, 18), ("6 p. m. a 12", 18, 24)]
REGLAS = [(50, 1), (130, 2), (130, 4), (350, 2), (350, 4)]         # (km² mínimos, cuadros seguidos)


class Mapa:
    """Las manchas de un cuadro, numeradas desde 1. La lluvia separada por 4 celdas o menos es una sola."""

    def __init__(self, malla):
        c = mv.Cuadro(malla)
        self.lluvia, self.nro, self.celdas = c.lluvia, np.zeros(c.lluvia.shape, np.int32), [None]
        for y, x in zip(*np.nonzero(c.lluvia)):
            if self.nro[y, x]:
                continue
            n, pila, celdas = len(self.celdas), [(y, x)], []
            self.nro[y, x] = n
            while pila:
                j, i = pila.pop()
                if c.lluvia[j, i]:
                    celdas.append((j, i))
                for q in ((j + 1, i), (j - 1, i), (j, i + 1), (j, i - 1)):
                    if c.cerca[q] and not self.nro[q]:
                        self.nro[q] = n
                        pila.append(q)
            self.celdas.append(tuple(np.array(celdas).T))

    def area(self, nros):
        return sum(len(self.celdas[n][0]) for n in nros)

    def tocan(self, otro, nros):
        """Qué manchas de este cuadro se superponen con esas manchas de otro cuadro."""
        r = set()
        for n in nros:
            r.update(np.unique(self.nro[otro.celdas[n]]).tolist())
        return r - {0}


def razon(m, antes, n):
    """Área frente a la de antes. Cuenta juntas las manchas que se unieron o se partieron. inf = antes no había nada."""
    a = antes.tocan(m, {n})
    return (m.area(m.tocan(antes, a) | {n}) / antes.area(a), a) if a else (math.inf, a)


def crecio(m, m5, m15, m30, n):
    """¿La mancha n creció hacia varios lados en la última media hora?"""
    r30, viejas = razon(m, m30, n)
    if r30 < SUBE_30 or razon(m, m15, n)[0] < SUBE_15 or razon(m, m5, n)[0] < NO_BAJA:
        return False
    y, x = m.celdas[n]
    nueva = ~m30.lluvia[y, x]
    y, x = y[nueva], x[nueva]
    if not len(x):
        return False
    medio = mv.MARGEN + (mv.N - 1) / 2
    if (np.hypot(y - medio, x - medio) * mv.KM > KM_BORDE).mean() > MAX_BORDE:
        return False
    if not viejas:
        return True
    vy, vx = (np.concatenate([m30.celdas[k][c] for k in viejas]).mean() for c in (0, 1))
    lado = ((np.arctan2(y - vy, x - vx) + math.pi) // (math.pi / 2)).astype(int) % 4
    return bool((np.bincount(lado, minlength=4) / len(x) >= PARTE).sum() >= LADOS)


def despues(m, luego, n):
    """Área que tiene más tarde la lluvia que quedó en ese lugar, frente a la de ahora. 0 = desapareció."""
    return luego.area(luego.tocan(m, {n})) / len(m.celdas[n][0])


def evaluar(mallas, cercano):
    """{hora_utc: malla} -> una fila por mancha y por regla cumplida. 'nueva': la señal no estaba en el cuadro anterior."""
    mapas = {t: Mapa(m) for t, m in mallas.items()}
    filas, racha, dadas = [], {}, defaultdict(set)      # racha: (hora, mancha) -> cuadros seguidos creciendo
    for t, m in sorted(mapas.items()):
        m5, m15, m30 = (cercano(mapas, t - timedelta(minutes=k)) for k in (5, 15, 30))
        completo = m5 is not None and m15 is not None and m30 is not None
        previo = next((h for h, q in mapas.items() if q is m5), None) if completo else None
        luego = {h: cercano(mapas, t + timedelta(minutes=h)) for h in (30, 60)}
        for n in range(1, len(m.celdas)):
            y, x = m.celdas[n]
            km2 = len(x) * KM2
            if km2 < REGLAS[0][0] or not completo:
                continue
            fila = {"t": t, "km2": km2, "lat": NORTE - (y.mean() - mv.MARGEN + .5) / mv.N * (NORTE - SUR),
                    "lon": OESTE + (x.mean() - mv.MARGEN + .5) / mv.N * (ESTE - OESTE), "regla": None}
            fila.update({f"r{h}": despues(m, q, n) for h, q in luego.items() if q is not None})
            filas.append(fila)
            if not crecio(m, m5, m15, m30, n):
                continue
            padres = m5.tocan(m, {n})
            racha[t, n] = 1 + max((racha.get((previo, p), 0) for p in padres), default=0)
            for minimo, seguidos in REGLAS:
                if km2 >= minimo and racha[t, n] >= seguidos:
                    dadas[minimo, seguidos].add((t, n))
                    antes = any((previo, p) in dadas[minimo, seguidos] for p in padres)
                    filas.append({**fila, "regla": (minimo, seguidos), "nueva": not antes})
    return filas


def _local(t):
    return t - timedelta(hours=5)


def _bloque(t):
    return next(b[0] for b in BLOQUES if b[1] <= _local(t).hour < b[2])


def _resultado(filas, plazo):
    v = [f[f"r{plazo}"] for f in filas if f"r{plazo}" in f]
    if not v:
        return "-"
    p = lambda si: f"{100 * sum(map(si, v)) / len(v):.0f} %"
    return f"{p(lambda r: r >= .8)} / {p(lambda r: 0 < r < .8)} / {p(lambda r: r == 0)} (de {len(v)})"


def informe(filas):
    todas, s = [f for f in filas if not f["regla"]], ["\n## Prueba de la lluvia que crece"]
    if not todas:
        return "\n".join(s + ["\nNo hubo cuadros suficientes para medir."])
    dias = sorted({_local(f["t"]).date() for f in todas})
    s += [f"\n{len(dias)} días, del {dias[0]:%d-%m} al {dias[-1]:%d-%m}. Hora de Perú.",
          "\nCada señal se cuenta una vez, cuando aparece. Resultado: **sigue igual o más grande / se achicó más de 20 % / desapareció**."]
    for minimo, seguidos in REGLAS:
        s += [f"\n### Desde {minimo} km², {seguidos} cuadro{'s' * (seguidos > 1)} seguido{'s' * (seguidos > 1)}\n",
              "| Hora | Manchas medidas | Señales | Días con señal | 30 min después | 60 min después |", "|---|---|---|---|---|---|"]
        for b in [q[0] for q in BLOQUES] + [None]:
            del_bloque = lambda f: b is None or _bloque(f["t"]) == b
            q = [f for f in filas if f["regla"] == (minimo, seguidos) and f["nueva"] and del_bloque(f)]
            n = sum(f["km2"] >= minimo and del_bloque(f) for f in todas)
            s.append(f"| {b or '**Todo el día**'} | {n} | {len(q)} | {len({_local(f['t']).date() for f in q})} | {_resultado(q, 30)} | {_resultado(q, 60)} |")
    s += ["\n### Señales de medianoche a 2 p. m. (130 km², 2 cuadros)\n", "Para buscarlas y ver si eran reales. 1.00 = mismo tamaño.\n",
          "| Día y hora | Lugar (lat, lon) | km² | A los 30 min | A los 60 min | ¿Pasa con 350 km² y 4 cuadros? |", "|---|---|---|---|---|---|"]
    estrictas = [(f["t"], f["lat"], f["lon"]) for f in filas if f["regla"] == (350, 4)]
    for f in filas:
        if f["regla"] == (130, 2) and f["nueva"] and _local(f["t"]).hour < 14:
            pasa = any(timedelta(0) <= t - f["t"] <= timedelta(minutes=60) and abs(a - f["lat"]) < .4 and abs(o - f["lon"]) < .4 for t, a, o in estrictas)
            v = [f"{f[k]:.2f}" if k in f else "-" for k in ("r30", "r60")]
            s.append(f"| {_local(f['t']):%d-%m %H:%M} | {f['lat']:.2f}, {f['lon']:.2f} | {f['km2']:.0f} | {v[0]} | {v[1]} | {'sí' if pasa else 'no'} |")
    return "\n".join(s)
