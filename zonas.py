"""
Mide hacia dónde avanza cada parte de una mancha de lluvia grande, por zonas de unos 50 km.

Una tormenta de cientos de km puede estar quieta en casi todo y avanzar solo por un borde: medida entera da 0 km/h.
Compara la zona completa, también lo seco. Si solo se mirara la lluvia del borde, siempre parecería que avanza hacia afuera.
En prueba: todavía no lo usa la página (ver probar_zonas.py).
"""
import math

import numpy as np

import movimiento as mv

BLOQUE = 12                                   # celdas (unos 25 km). Cada zona mide 2 x 2 bloques y se corre de bloque en bloque
LADO = (mv.N + 2 * mv.MARGEN) // BLOQUE       # bloques por lado
KM2_GRANDE = 1500                             # solo manchas más grandes que esto; las demás ya se miden enteras
MIN_LLUVIA = 40                               # celdas de lluvia que debe tener la zona
MAX_ERROR = 0.45                              # diferencia aceptada entre los cuadros, frente a la lluvia de la zona
KM_BORDE = 225                                # más lejos, la lluvia entra y sale por el límite del radar
VEL = np.array(sorted(mv.VELOCIDADES.tolist(), key=lambda v: math.hypot(*v)), np.float32)      # si empatan, gana la más lenta


def _por_zona(a):
    b = a[:LADO * BLOQUE, :LADO * BLOQUE].reshape(LADO, BLOQUE, LADO, BLOQUE).sum((1, 3))
    return b[:-1, :-1] + b[1:, :-1] + b[:-1, 1:] + b[1:, 1:]


def medir(cuadro, anteriores):
    """anteriores: {minutos: Cuadro}. -> dict de matrices, una celda por zona: vx, vy (km/h), error, quieta y fiable.
    quieta: el error si no se hubiera movido. Cuánto baja de ahí al error dice qué tan claro es el movimiento."""
    peso = _por_zona(cuadro.suave)
    hay = np.maximum(peso, 1e-6)
    suma = {True: 0, False: 0}                # por separado, los cuadros recientes y los antiguos
    for minutos, otro in anteriores.items():
        d = np.rint(VEL * minutos / 60 / mv.KM).astype(int)
        distintos, cual = np.unique(d, axis=0, return_inverse=True)
        e = np.stack([_por_zona(np.abs(cuadro.suave - np.roll(otro.suave, (dy, dx), (0, 1)))) for dx, dy in distintos])
        suma[minutos <= 15] = suma[minutos <= 15] + e[cual.ravel()] / hay
    total = (suma[True] + suma[False]) / len(anteriores)
    mejor = total.argmin(0)
    a, b = VEL[suma[True].argmin(0)], VEL[suma[False].argmin(0)]
    error = np.take_along_axis(total, mejor[None], 0)[0]
    return {"vx": VEL[mejor][..., 0], "vy": VEL[mejor][..., 1], "error": error, "quieta": total[0],
            "fiable": (error <= MAX_ERROR) & (np.hypot(*np.moveaxis(a - b, -1, 0)) <= mv.MAX_DIFERENCIA)}


def grandes(cuadro):
    """Dónde hay lluvia de manchas grandes."""
    g = np.zeros_like(cuadro.lluvia)
    for m in cuadro.manchas():
        if len(m[0]) * mv.KM ** 2 >= KM2_GRANDE:
            g[m] = True
    return g


def direcciones(serie, gana, min_kmh=mv.MIN_KMH):
    """serie: medir() de los últimos SEGUIDOS cuadros, el más nuevo primero. gana: cuánto debe bajar el error frente a quieta.
    -> (vx, vy, clara). Pide lo mismo que las manchas enteras: que los cuadros seguidos coincidan y que avance de verdad."""
    vx, vy = (np.mean([s[c] for s in serie], 0) for c in ("vx", "vy"))
    kmh, media = np.hypot(vx, vy), np.mean([np.hypot(s["vx"], s["vy"]) for s in serie], 0)
    gano = np.mean([1 - s["error"] / np.maximum(s["quieta"], 1e-6) for s in serie], 0)
    clara = serie[0]["fiable"] & (sum(s["fiable"].astype(int) for s in serie) >= mv.SEGUIDOS - 1)
    return vx, vy, clara & (kmh >= min_kmh) & (kmh >= mv.MIN_ACUERDO * media) & (gano >= gana)


def borde(cuadro, lluvia, i, j, ux, uy):
    """Celdas (y, x) del centro de la zona por donde avanza: hacia adelante ya no llueve."""
    y0, x0 = i * BLOQUE + BLOQUE // 2, j * BLOQUE + BLOQUE // 2
    y, x = np.nonzero(lluvia[y0:y0 + BLOQUE, x0:x0 + BLOQUE])
    y, x = y + y0, x + x0
    medio = mv.MARGEN + (mv.N - 1) / 2
    libre = np.hypot(y - medio, x - medio) * mv.KM < KM_BORDE
    for d in (1.5, 2.5, 3.5, 4.5, 5.5):
        libre &= ~cuadro.lluvia[np.rint(y + uy * d).astype(int), np.rint(x + ux * d).astype(int)]
    return y[libre], x[libre]
