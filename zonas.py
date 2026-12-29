"""
Mide hacia dónde avanza cada parte de una mancha de lluvia grande, por zonas de unos 50 km.

Una tormenta de cientos de km puede estar quieta en casi todo y avanzar solo por un borde: medida entera da 0 km/h.
Compara la zona completa, también lo seco. Si solo se mirara la lluvia del borde, siempre parecería que avanza hacia afuera.
Lo usan movimiento.py (para la página) y probar_zonas.py (para medir qué tanto acierta).

Medida con 7 días del archivo (22 al 28-dic-2026): el 88 % de 2 543 siguió hacia el mismo lado media hora después. En el norte la
lluvia va casi siempre al oeste, suroeste o noroeste; al norte acierta igual desde 10 km/h (87 % de 250). Al sur y sureste, que
fallan más, se les pide más velocidad, y al este y noreste no se muestran.
"""
import math

import numpy as np

import movimiento as mv
from radares import ACTUAL

BLOQUE = 12                                   # celdas (unos 25 km). Cada zona mide 2 x 2 bloques y se corre de bloque en bloque
LADO = (mv.N + 2 * mv.MARGEN) // BLOQUE       # bloques por lado
KM2_GRANDE = 1500                             # solo manchas más grandes que esto; las demás ya se miden enteras
MIN_BORDE = 3                                 # celdas de borde para que valga la pena dibujar
MIN_LLUVIA = 40                               # celdas de lluvia que debe tener la zona
MAX_ERROR = 0.45                              # diferencia aceptada entre los cuadros, frente a la lluvia de la zona
GANA = 0.2                                    # cuánto debe bajar el error frente a suponerla quieta
KMH_POR_RUMBO = ACTUAL.kmh_por_rumbo          # E, SE, S, SO, O, NO, N, NE: avance mínimo. None = no se muestra
KMH_SIGUE, GIRO_SIGUE = 7, 45                 # para no parpadear: con esto le basta a la que ya se mostraba
KM_BORDE = ACTUAL.alcance_km - 25 * ACTUAL.alcance_km / 250             # más lejos, la lluvia entra y sale por el límite del radar
VEL = np.array(sorted(mv.VELOCIDADES.tolist(), key=lambda v: math.hypot(*v)), np.float32)      # si empatan, gana la más lenta

# Avance lento, de 5 a 10 km/h (en prueba: la página todavía no lo usa). En 30 minutos se corre una o dos celdas y su rumbo sale al
# azar: por eso se compara con una hora entera y con velocidades más finas
ATRASOS_LENTO = (30, 45, 60)
MIN_KMH_LENTO, GANA_LENTO, DIFERENCIA_LENTO = 5, 0.2, 4      # avance mínimo, claridad, y cuánto pueden diferir los tres rumbos (km/h)
RUMBOS_LENTO = (3, 4, 5, 6)                   # SO, O, NO y N: en la primera prueba, hacia los demás falló mucho más
_f = np.arange(-24, 25, 2)
VEL_LENTO = np.array(sorted(((x, y) for x in _f for y in _f if x * x + y * y <= 576), key=lambda v: math.hypot(*v)), np.float32)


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


def _gana_lenta(e, bajo):                      # lo mismo que argmin, pero si casi empatan se queda con la más lenta
    return (e <= bajo + 1e-6).argmax(0)


def medir_lento(cuadro, anteriores):
    """Como medir(), para lluvia que avanza despacio. anteriores: los cuadros de ATRASOS_LENTO.
    -> dict de matrices: vx, vy (km/h), error, gana (cuánto baja el error frente a quieta) y difieren (km/h entre los rumbos que da cada cuadro)."""
    hay, total, rumbos = np.maximum(_por_zona(cuadro.suave), 1e-6), 0, []
    for minutos, otro in anteriores.items():
        d = np.rint(VEL_LENTO * minutos / 60 / mv.KM).astype(int)
        distintos, cual = np.unique(d, axis=0, return_inverse=True)
        e = np.stack([_por_zona(np.abs(cuadro.suave - np.roll(otro.suave, (dy, dx), (0, 1)))) for dx, dy in distintos])[cual.ravel()] / hay
        rumbos.append(VEL_LENTO[_gana_lenta(e, e.min(0))])
        total = total + e
    bajo = total.min(0)
    mejor = VEL_LENTO[_gana_lenta(total, bajo)]
    difieren = np.max([np.hypot(*np.moveaxis(a - b, -1, 0)) for a in rumbos for b in rumbos], 0)
    return {"vx": mejor[..., 0], "vy": mejor[..., 1], "error": bajo / len(anteriores), "gana": 1 - bajo / np.maximum(total[0], 1e-6), "difieren": difieren}


def lentas(m, gana=GANA_LENTO, difieren=DIFERENCIA_LENTO, min_kmh=MIN_KMH_LENTO):
    """m: medir_lento(). -> dónde el avance lento es claro."""
    return (np.hypot(m["vx"], m["vy"]) >= min_kmh) & (m["gana"] >= gana) & (m["difieren"] <= difieren) & (m["error"] <= MAX_ERROR + .15)


def lentas_firmes(serie):
    """Segunda versión, para que no parpadee. serie: medir_lento() de ahora y de hace 10 y 20 minutos (el último puede faltar).
    Aparece si es clara y hace 10 minutos ya apuntaba al mismo lado; después se queda aunque un cuadro salga flojo."""
    rumbo = np.rint(np.arctan2(serie[0]["vy"], serie[0]["vx"]) / (math.pi / 4)).astype(int) % 8
    def giro(a, b):
        return np.abs(np.degrees((np.arctan2(a["vy"], a["vx"]) - np.arctan2(b["vy"], b["vx"]) + math.pi) % (2 * math.pi) - math.pi))
    flojas = [lentas(m, .1, 8, 4) for m in serie]
    alguna = np.any([lentas(m) & (giro(serie[0], m) <= GIRO_SIGUE) for m in serie], 0)
    return flojas[0] & flojas[1] & (giro(serie[0], serie[1]) <= GIRO_SIGUE) & alguna & np.isin(rumbo, RUMBOS_LENTO)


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


def senales(serie):
    """Lo que se muestra. serie: medir() del cuadro y de los SEGUIDOS anteriores, el más nuevo primero (el último puede faltar).
    -> (vx, vy, señal, quieta), una celda por zona."""
    def claras(s):
        vx, vy, clara = direcciones(s, GANA)
        rumbo = np.rint(np.arctan2(vy, vx) / (math.pi / 4)).astype(int) % 8
        minimo = np.array([k or np.inf for k in KMH_POR_RUMBO])[rumbo]
        return vx, vy, clara & (np.hypot(vx, vy) >= minimo), minimo < np.inf
    vx, vy, senal, vale = claras(serie[:mv.SEGUIDOS])
    kmh = np.hypot(vx, vy)
    if len(serie) > mv.SEGUIDOS:                        # la que se veía en el cuadro anterior no se apaga por un cuadro flojo
        ax, ay, estaba, _ = claras(serie[1:mv.SEGUIDOS + 1])
        giro = np.abs(np.degrees((np.arctan2(vy, vx) - np.arctan2(ay, ax) + math.pi) % (2 * math.pi) - math.pi))
        senal = senal | (estaba & vale & (kmh >= KMH_SIGUE) & (giro <= GIRO_SIGUE) & (serie[0]["error"] <= MAX_ERROR))
    media = np.mean([np.hypot(s["vx"], s["vy"]) for s in serie[:mv.SEGUIDOS]], 0)
    quieta = ~senal & serie[0]["fiable"] & (kmh <= mv.MAX_KMH_QUIETA) & (media <= mv.MAX_KMH_QUIETA + 2)
    return vx, vy, senal, quieta


def de_mancha(cuadro, mancha, vistas):
    """vistas: lo que da senales(). -> ([[vx, vy, [x, y, x, y, ...]], ...] de las partes que avanzan,
    [x, y, ...] del contorno que está quieto), en la malla de la página."""
    vx, vy, senal, quieta = vistas
    lluvia = np.zeros_like(cuadro.lluvia)
    lluvia[mancha] = True
    partes = []
    for i, j in zip(*np.nonzero(senal & (_por_zona(lluvia.astype(np.float32)) >= MIN_LLUVIA))):
        kmh = math.hypot(vx[i, j], vy[i, j])
        y, x = borde(cuadro, lluvia, i, j, vx[i, j] / kmh, vy[i, j] / kmh)
        if len(x) < MIN_BORDE:
            continue
        if len(x) > mv.MAX_PUNTOS:                      # repartidos a lo ancho del frente
            orden = np.argsort(x * -vy[i, j] + y * vx[i, j])[np.linspace(0, len(x) - 1, mv.MAX_PUNTOS).astype(int)]
            y, x = y[orden], x[orden]
        partes.append([round(float(vx[i, j])), round(float(vy[i, j])), (np.stack([x, y], 1) - mv.MARGEN).ravel().tolist()])
    puntos = np.array(mv.contorno(cuadro, mancha)).reshape(-1, 2)
    zona = np.clip((puntos + mv.MARGEN - BLOQUE // 2) // BLOQUE, 0, LADO - 2)
    return partes, puntos[quieta[zona[:, 1], zona[:, 0]]].ravel().tolist()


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
