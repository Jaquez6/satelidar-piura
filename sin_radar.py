"""
Cuando el radar deja de llegar, la página sigue con lo que no depende de Senamhi: las nubes y los rayos de NOAA.

Aquí se decide en qué momentos faltó el radar y se bajan las nubes de esos momentos. Van en una lista aparte (SIN_RADAR, en
estado.js): los cuadros de radar no se tocan, y vigilante.js, movimiento.py e historial.py los siguen viendo igual que siempre.
Si el radar llega después, su cuadro ocupa ese lugar. Con el radar al día no se hace nada ni se pide nada.
"""
import json
import re
import urllib.error
from datetime import datetime, timedelta, timezone

import procesar_cuadro as pc
import satelite_extract as sx
from radares import ACTUAL

PASO = timedelta(minutes=5)
# Sin cuadros por más que esto es un corte. Lo normal en Piura e Ica es que el último tenga entre 5 y 11 min; Lima suele venir 20 a 30 min
# tarde. Donde hay respaldo (la UDEP solo muestra el momento actual) se decide antes, para perder lo menos posible
FALTA = timedelta(minutes=11 if ACTUAL.udep else 15 if ACTUAL.ciclo else 45)
# Un salto entre dos cuadros que ya llegaron. Con respaldo basta con que falte uno (10 min), para llenarlo con la UDEP
HUECO = timedelta(minutes=8) if ACTUAL.udep else FALTA
JUNTO = timedelta(minutes=3)               # a menos de esto de un cuadro de radar no hace falta otro
CERCA = timedelta(minutes=6)               # hay una imagen de nubes cada 10 min: si la más cercana está más lejos, falta bajar una
TOPE = 6                                   # imágenes de nubes por corrida, las más nuevas primero; las demás, en las siguientes
RECIENTE = timedelta(minutes=1)            # los rayos llegan con unos 40 segundos de demora


def causa(error):
    """Por qué no llega, para decirlo en la página: "caido" si Senamhi no responde, "atrasado" si responde, pero sin cuadros nuevos o diciendo
    que no tiene imágenes (así contesta mientras vuelve de un corte).

    "" si la falla puede ser nuestra (la clave o la dirección del intermediario): ahí no se culpa a Senamhi.
    """
    if error is None:
        return "atrasado"
    if isinstance(error, urllib.error.HTTPError):
        try:
            detalle = error.read(200).decode("utf-8", "replace")      # el intermediario dice qué le contestó Senamhi
        except Exception:                                    # noqa: BLE001
            detalle = ""
        return "atrasado" if "respondió 4" in detalle else "caido" if error.code >= 500 else ""
    if isinstance(error, urllib.error.URLError):
        error = error.reason
    return "caido" if isinstance(error, TimeoutError) else ""


def causas(faltan, hay, lista, error, estado):
    """La causa de cada momento sin radar. hay: horas de los cuadros que tenemos; lista: las que ofrece Senamhi ahora; estado: el índice
    anterior, para no olvidar lo que ya se sabía cuando el corte termina."""
    try:
        previas = {datetime.fromisoformat(s["utc"]): s.get("causa") for s in
                   json.loads(re.search(r"window\.SIN_RADAR=(\[.*?\]);\n", estado.read_text(encoding="utf-8"))[1])}
    except Exception:                                        # noqa: BLE001  (primera vez, o un índice anterior a esto)
        previas = {}
    ultimo, ahora = max(hay, default=None), causa(error)
    salida = {}
    for t in faltan:
        if ultimo is None or t > ultimo:                     # el corte de ahora
            salida[t] = ahora or previas.get(t)
        elif lista and lista[0] < t < lista[-1] and min(abs(x - t) for x in lista) >= JUNTO:
            salida[t] = "atrasado"                           # su propia lista salta de antes a después: no lo publicó
        else:
            salida[t] = previas.get(t)
    return salida


def momentos(horas, ahora, ventana):
    """horas: las de los cuadros de radar que hay -> momentos, cada 5 minutos, en que el radar falta."""
    horas = sorted(h for h in horas if h >= ahora - ventana)
    salida = []
    for i, (antes, despues) in enumerate(zip([ahora - ventana] + horas, horas + [ahora])):
        if despues - antes <= (HUECO if 0 < i < len(horas) else FALTA):
            continue
        t = datetime.fromtimestamp((antes.timestamp() // 300 + 1) * 300, timezone.utc)
        while t <= (ahora - RECIENTE if despues == ahora else despues - JUNTO):
            if t - antes >= JUNTO:
                salida.append(t)
            t += PASO
    return salida


def bajar_nubes(faltan, datos, descargas, temperaturas, log):
    """Prepara las imágenes de satélite que hagan falta para esos momentos."""
    hay = [h for p in (datos / "sat").glob("*_sat.png") if (h := sx._hora_de_nombre(p.name))]
    sin = [t for t in faltan if not any(abs(h - t) <= CERCA for h in hay)]
    if not sin:
        return
    claves = {}
    for h in sorted({(t + d).replace(minute=0, second=0, microsecond=0) for t in sin for d in (-2 * PASO, 2 * PASO)}):
        claves.update({sx._hora_de_nombre(k): k for k in sx._listar(sx.prefijo_de(h)) if sx.es_del_canal(k)})
    pedir = []
    for t in reversed(sin):
        h = min(claves, key=lambda x: abs(x - t), default=None)
        if h and abs(h - t) <= 4 * PASO and h not in pedir and h not in hay:
            pedir.append(h)
    for h in pedir[:TOPE]:
        ruta = sx.bajar_clave(claves[h], descargas / "goes")
        if str(ruta) not in temperaturas:
            temperaturas[str(ruta)] = pc.leer_temperatura(ruta)
        pc.guardar_satelite(temperaturas[str(ruta)], ruta.name, h.isoformat(), datos)
    log(f"Sin radar: {len(faltan)} momentos solo con nubes y rayos; {len(pedir[:TOPE])} imágenes de nubes nuevas"
        + (f", quedan {len(pedir) - TOPE}." if len(pedir) > TOPE else "."))
