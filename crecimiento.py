"""
Dice si una mancha de lluvia creció hacia varios lados en los últimos 30 minutos, comparando cuadros de radar.
No es un pronóstico. Lo usan movimiento.py (para la página) y probar_crecimiento.py (para medir qué tan seguido se mantiene).

Regla elegida con 4 días del archivo (22 al 25-dic-2026): una hora después, el 85 % seguía igual o más grande.
De madrugada y por la mañana la lluvia chica suele perderse, así que ahí se pide una mancha mayor.
"""
import math

import numpy as np

from radares import ACTUAL

KM = ACTUAL.alcance_km / math.sqrt(ACTUAL.radios[0] * ACTUAL.radios[1]) * ACTUAL.paso      # km por celda, como en movimiento.py
SUBE_30, SUBE_15 = 1.3, 1.1                   # área frente a la de hace 30 y 15 minutos
NO_BAJA = 0.97                                # frente al cuadro anterior: si se achica, la señal se quita
LADOS, PARTE = 3, 0.12                        # lados con al menos 12 % de lo que creció
KM_BORDE, MAX_BORDE = ACTUAL.alcance_km - 12 * ACTUAL.alcance_km / 250, 0.25      # lluvia que entra por el límite del radar no es crecimiento
SEGUIDOS = 2                                  # cuadros seguidos que debe cumplirse
KM2_DE_DIA, KM2_DE_NOCHE = 130, 350           # tamaño mínimo: de 10 a. m. a medianoche, y de medianoche a 10 a. m.


def km2_minimos(hora_utc):
    return KM2_DE_NOCHE if (hora_utc.hour - 5) % 24 < 10 else KM2_DE_DIA      # hora de Perú


class Mapa:
    """Las manchas de un cuadro, numeradas desde 1. La lluvia separada por 4 celdas o menos es una sola."""

    def __init__(self, c):                              # c: Cuadro de movimiento.py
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
    medio = (m.lluvia.shape[0] - 1) / 2
    if (np.hypot(y - medio, x - medio) * KM > KM_BORDE).mean() > MAX_BORDE:
        return False
    if not viejas:
        return True
    vy, vx = (np.concatenate([m30.celdas[k][c] for k in viejas]).mean() for c in (0, 1))
    lado = ((np.arctan2(y - vy, x - vx) + math.pi) // (math.pi / 2)).astype(int) % 4
    return bool((np.bincount(lado, minlength=4) / len(x) >= PARTE).sum() >= LADOS)


def que_crecieron(mapas, hora, cercano):
    """Números de las manchas de ese cuadro que merecen la señal. mapas(hora) da su Mapa; cercano(hora), el cuadro más próximo."""
    def crecen(h):
        antes = [cercano(h, k) for k in (5, 15, 30)]
        if None in antes:
            return set()
        m, previos = mapas(h), [mapas(q) for q in antes]
        return {n for n in range(1, len(m.celdas)) if len(m.celdas[n][0]) * KM ** 2 >= 50 and crecio(m, *previos, n)}

    m, h = mapas(hora), hora
    vivas = {n for n in crecen(hora) if len(m.celdas[n][0]) * KM ** 2 >= km2_minimos(hora)}
    cadena = {n: {n} for n in vivas}
    for _ in range(SEGUIDOS - 1):             # la misma mancha, cuadro por cuadro hacia atrás
        if not cadena:
            break
        previa = cercano(h, 5)
        if previa is None:
            return set()
        antes = crecen(previa)
        cadena = {n: q for n, s in cadena.items() if (q := mapas(previa).tocan(mapas(h), s) & antes)}
        h = previa
    return set(cadena)
