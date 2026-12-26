"""
Quita de la capa de lluvia los ecos que no son lluvia: interferencias (rayos rectos que salen del radar) y cerros.
Solo para los radares con limpiar=True en radares.py. Hoy, Ica y Lima; Piura no pasa por aquí.

Nunca agrega ni cambia un valor: solo deja de mostrar. Los valores originales de Senamhi se siguen guardando en dbz/.

Una mancha se quita si cumple una de estas:
  1. No tiene nube encima: en 5 km a la redonda, el satélite no ve nada más frío que SIN_NUBE_C. Sin nube no llueve.
  2. Es parte de un rayo: es chica y en su misma dirección desde el radar hay otras manchas chicas a varias distancias,
     mientras que al menos un costado está casi vacío.
  3. Es una mota suelta de menos de MOTA puntos.
Y en Lima, que llega sin filtrar, dos más:
  4. Es una franja: larga, angosta y apuntando al radar (sin_franjas).
  5. Está donde casi siempre hay eco con cielo despejado: es un cerro (sin_cerros, cuando cerros.py juntó lo suficiente). Si alrededor
     del cerro llueve, se deja: la lluvia no tiene un hueco justo ahí.
Lo que está pegado a una lluvia que se queda, también se queda: es su borde.

Medido el 26-dic-2026: de 17 cuadros de Ica con el cielo casi despejado quita el 95 %. Aplicado a 6 horas de lluvia de Piura
quitaría el 3 % (y cerca de la mitad de eso no tenía nube encima). Los umbrales se eligieron ahí: revisarlos con lluvia de Ica.
"""
import math

import numpy as np

import radar_extract as rx
from radares import ACTUAL

SIN_NUBE_C, VECINDAD = 5.0, 5         # °C, y celdas del satélite (1,1 km) a la redonda
KM2 = ACTUAL.alcance_km ** 2 / (ACTUAL.radios[0] * ACTUAL.radios[1])      # km² por punto: 0,26 en Ica y 0,015 en Lima
GRANDE, MOTA, MIN_VECINA = (round(a / KM2) for a in ACTUAL.limpieza_km2)      # puntos: 120, 4 y 30 en Ica
PEGADA = 4                            # puntos: distancia para ser borde de otra
ANCHO, COSTADO, TRAMO_KM = 1.5, 6.0, ACTUAL.alcance_km / 25
LARGO_KM, VECES = ACTUAL.alcance_km / 40, 4      # una franja mide al menos esto hacia afuera, y tantas veces su ancho
MIN_CIELO, MIN_FIJO = 60, 0.4         # veces despejado para confiar en la cuenta, y en qué parte de esas hubo eco
MIN_TRAMOS, VACIO = 4, 0.4            # tramos con manchas en esa dirección, y qué parte de eso puede tener el costado


def _manchas(hay):
    """Grupos de puntos que se tocan (también en diagonal). -> (número de mancha por punto, [(filas, columnas), ...])"""
    nro, grupos = np.zeros(hay.shape, np.int32), []
    alto, ancho = hay.shape
    for y0, x0 in zip(*(q.tolist() for q in np.nonzero(hay))):
        if nro[y0, x0]:
            continue
        n, pila, puntos = len(grupos) + 1, [(y0, x0)], []
        nro[y0, x0] = n
        while pila:
            y, x = pila.pop()
            puntos.append((y, x))
            for j in range(max(y - 1, 0), min(y + 2, alto)):
                for i in range(max(x - 1, 0), min(x + 2, ancho)):
                    if hay[j, i] and not nro[j, i]:
                        nro[j, i] = n
                        pila.append((j, i))
        grupos.append(tuple(np.array(puntos).T))
    return nro, grupos


def _minimo_cerca(t, r):
    """El valor más frío a r celdas o menos, para cada celda."""
    for eje in (0, 1):
        g = np.pad(t, [(r, r) if e == eje else (0, 0) for e in (0, 1)], constant_values=np.inf)
        t = np.min([np.take(g, np.arange(t.shape[eje]) + k, axis=eje) for k in range(2 * r + 1)], axis=0)
    return t


def _es_franja(y, x):
    """¿Larga, angosta y apuntando al radar? y, x: sus puntos."""
    e, n = (x + rx.X0 - rx.CX) / ACTUAL.radios[0] * ACTUAL.alcance_km, (rx.CY - y - rx.Y0) / ACTUAL.radios[1] * ACTUAL.alcance_km
    r, a = np.hypot(e, n), np.arctan2(e.mean(), n.mean())
    if r.mean() < 2 * LARGO_KM:                                             # pegada al radar no se distingue
        return False
    hacia, lado = e * np.sin(a) + n * np.cos(a), e * np.cos(a) - n * np.sin(a)
    largo, ancho = np.ptp(np.percentile(hacia, (2, 98))), np.ptp(np.percentile(lado, (5, 95))) + math.sqrt(KM2)
    return bool(largo >= LARGO_KM and largo >= VECES * ancho)


def donde_hay_cerros(cuenta, forma):
    """cuenta: (cielo, eco) de cerros.py. -> puntos con eco fijo, o None si todavía no hay lo suficiente."""
    if cuenta is None or cuenta[1].shape != forma:
        return None
    cielo, eco = cuenta
    c = cielo[np.arange(forma[0])[:, None] * cielo.shape[0] // forma[0], np.arange(forma[1])[None] * cielo.shape[1] // forma[1]]
    fijo = (c >= MIN_CIELO) & (eco >= MIN_FIJO * c)
    return _agrandar(fijo, 2) if fijo.any() else None                       # el borde del cerro baila un poco


def _agrandar(m, r):
    for _ in range(r):
        g = np.pad(m, 1)
        m = g[1:-1, 1:-1] | g[:-2, 1:-1] | g[2:, 1:-1] | g[1:-1, :-2] | g[1:-1, 2:]
    return m


def _sin_cerros(hay, cerro):
    """Quita los puntos sobre un cerro, salvo que alrededor de ese cerro esté lloviendo."""
    sale = np.zeros_like(hay)
    for y, x in _manchas(cerro)[1]:
        a, b, c, d = max(y.min() - 6, 0), y.max() + 7, max(x.min() - 6, 0), x.max() + 7
        este = np.zeros(hay[a:b, c:d].shape, bool)
        este[y - a, x - c] = True
        aro = _agrandar(este, 5) & ~cerro[a:b, c:d]
        if not aro.any() or hay[a:b, c:d][aro].mean() < 0.5:
            sale[a:b, c:d] |= este
    return hay & ~sale


def quedan(dbz, temp_c, cuenta=None):
    """dbz: niveles por punto (0 = seco). temp_c: temperatura del satélite en su grilla. cuenta: la de cerros.py, si la hay.
    -> qué puntos se muestran."""
    hay = dbz > 0
    cerro = donde_hay_cerros(cuenta, hay.shape) if ACTUAL.sin_cerros else None
    if cerro is not None:
        hay = _sin_cerros(hay, cerro)
    nro, grupos = _manchas(hay)
    if not grupos:
        return hay
    frio = _minimo_cerca(np.where(np.isnan(temp_c), -np.inf, temp_c), VECINDAD)      # sin dato de nube no se quita nada
    cx, cy = rx.CX - rx.X0, rx.CY - rx.Y0
    n = np.array([len(y) for y, _ in grupos])
    x_km = np.array([(x - cx).mean() for _, x in grupos]) / ACTUAL.radios[0] * ACTUAL.alcance_km
    y_km = np.array([(y - cy).mean() for y, _ in grupos]) / ACTUAL.radios[1] * ACTUAL.alcance_km
    rumbo, tramo = np.degrees(np.arctan2(x_km, -y_km)) % 360, (np.hypot(x_km, y_km) // TRAMO_KM).astype(int)
    chica = n < GRANDE

    def tramos(hacia):
        d = np.abs((rumbo - hacia + 180) % 360 - 180)
        return len(set(tramo[chica & (d <= ANCHO)].tolist()))

    ky, kx = temp_c.shape[0] / hay.shape[0], temp_c.shape[1] / hay.shape[1]
    nublada, sigue = np.zeros(len(n), bool), np.zeros(len(n), bool)
    for k, (y, x) in enumerate(grupos):
        nublada[k] = frio[(y * ky).astype(int), (x * kx).astype(int)].min() <= SIN_NUBE_C
        if not nublada[k]:
            continue
        if not chica[k]:
            sigue[k] = True
            continue
        en_linea = tramos(rumbo[k])
        rayo = en_linea >= MIN_TRAMOS and min(tramos(rumbo[k] + COSTADO), tramos(rumbo[k] - COSTADO)) <= en_linea * VACIO
        sigue[k] = not rayo and n[k] >= MOTA and not (ACTUAL.sin_franjas and _es_franja(y, x))

    firme = np.concatenate([[False], sigue & (n >= MIN_VECINA)])[nro]
    alto, ancho = hay.shape
    for k in np.nonzero(nublada & ~sigue)[0]:
        y, x = grupos[k]
        for a in range(-PEGADA, PEGADA + 1, 2):
            for b in range(-PEGADA, PEGADA + 1, 2):
                j, i = y + a, x + b
                ok = (j >= 0) & (j < alto) & (i >= 0) & (i < ancho)
                if firme[j[ok], i[ok]].any():
                    sigue[k] = True
    return np.concatenate([[False], sigue])[nro]
