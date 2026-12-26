"""
Rayos reales de GOES-19 (sensor GLM) -> datos/rayos.js

GLM publica un archivo cada 20 segundos con los destellos de todo el disco. Aquí se bajan
solo los que faltan desde la última vez, se recorta la ventana del radar y se guarda la lista.

Cada rayo es: [hora (segundos Unix, UTC), lat, lon, brillo (fJ), duración (ms), extensión (km²)]

Ojo con los datos:
  - "brillo" es la energía de LUZ que llega al satélite, no los amperios del rayo.
  - La posición es el centro del destello, con precisión de unos 8 km o más.
  - GLM no distingue si el rayo cayó a tierra o se quedó dentro de la nube.

Prueba suelta en tu PC (última hora):  py rayos.py
"""
import json
import os
import re
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
from netCDF4 import Dataset

import satelite_extract as sx

PRODUCTO = "GLM-L2-LCFA"
ARCHIVO = "rayos.js"
MARGEN = timedelta(minutes=10)     # el cuadro más viejo también muestra sus rayos previos
LOTE = 48                          # archivos que se bajan a la vez en memoria


def _leer_previo(ruta):
    if ruta.exists():
        m = re.search(r"=\s*(\{.*\})\s*;", ruta.read_text(encoding="utf-8"), re.S)
        if m:
            j = json.loads(m.group(1))
            return datetime.fromisoformat(j["hasta"]), j["lista"]
    return None, []


def _claves(desde, hasta):
    """Archivos GLM que empiezan después de 'desde', en orden."""
    claves = []
    t = desde.replace(minute=0, second=0, microsecond=0)
    while t <= hasta:
        claves += sx._listar(f"{PRODUCTO}/{t.year}/{t.timetuple().tm_yday:03d}/{t.hour:02d}/")
        t += timedelta(hours=1)
    con_hora = [(sx._hora_de_nombre(k), k) for k in claves if k.endswith(".nc")]
    return sorted((h, k) for h, k in con_hora if h and h > desde)


def _bajar(clave):
    carpeta = os.environ.get("RAYOS_COMPARTIDOS")      # la pone todos.py: cada archivo se baja una vez para todos los radares
    if not carpeta:
        return _pedir(clave)

    def guardar(tmp):
        contenido = _pedir(clave)
        if contenido is None:
            raise OSError("sin red")
        tmp.write_bytes(contenido)
    destino = Path(carpeta) / clave.rsplit("/", 1)[1]
    try:
        sx.una_vez(destino, guardar)
        return destino.read_bytes()
    except OSError:
        return None


def _pedir(clave):
    for intento in range(3):
        try:
            with urllib.request.urlopen(f"https://{sx.BUCKET}.s3.amazonaws.com/{clave}", timeout=30) as r:
                return r.read()
        except OSError:
            if intento == 2:
                return None


def _real(ds, nombre):
    """Entero sin signo guardado -> valor real (aplica escala y desplazamiento)."""
    v = ds[nombre]
    v.set_auto_maskandscale(False)
    return v[:].astype(np.uint16) * float(v.scale_factor) + float(v.add_offset)


def leer(contenido):
    """Bytes de un archivo GLM -> lista de rayos dentro de la ventana del radar."""
    with Dataset("glm.nc", memory=contenido) as ds:
        lat = np.ma.filled(ds["flash_lat"][:], np.nan)
        lon = np.ma.filled(ds["flash_lon"][:], np.nan)
        i = np.where((lat >= sx.SUR) & (lat <= sx.NORTE) & (lon >= sx.OESTE) & (lon <= sx.ESTE))[0]
        if not len(i):
            return []
        inicio = _real(ds, "flash_time_offset_of_first_event")
        fin = _real(ds, "flash_time_offset_of_last_event")
        energia = _real(ds, "flash_energy") * 1e15       # J -> fJ
        area = _real(ds, "flash_area") / 1e6             # m² -> km²
        base = datetime.fromisoformat(
            ds["flash_time_offset_of_first_event"].units.split("since ")[1].strip()
        ).replace(tzinfo=timezone.utc).timestamp()
    return [[int(base + inicio[k]), round(float(lat[k]), 3), round(float(lon[k]), 3),
             int(round(energia[k])), int(round((fin[k] - inicio[k]) * 1000)), int(round(area[k]))]
            for k in i]


def actualizar(carpeta_datos, ventana, log=print, tope=0):
    """Agrega a datos/rayos.js los rayos nuevos y quita los que salieron de la ventana.
    tope: máximo de archivos por corrida (0 = sin tope); lo que falte sigue en la próxima. -> cuántos quedaron pendientes"""
    ruta = Path(carpeta_datos) / ARCHIVO
    ahora = datetime.now(timezone.utc)
    corte = ahora - ventana - MARGEN
    hasta, lista = _leer_previo(ruta)
    hasta = max(hasta, corte) if hasta else corte

    pendientes = _claves(hasta, ahora)
    total = len(pendientes)
    if tope:
        pendientes = pendientes[:tope]
    leidos = nuevos = 0
    seguir = True
    with ThreadPoolExecutor(16) as hilos:
        for a in range(0, len(pendientes), LOTE):
            lote = pendientes[a:a + LOTE]
            for (hora, clave), contenido in zip(lote, hilos.map(_bajar, [k for _, k in lote])):
                if contenido is None:            # sin red: se reintenta en la próxima corrida
                    seguir = False
                    break
                try:
                    r = leer(contenido)
                    lista += r
                    nuevos += len(r)
                except Exception as e:           # noqa: BLE001  (archivo dañado: se salta)
                    log(f"  rayos: no pude leer {clave}: {e}")
                hasta = hora
                leidos += 1
            if not seguir:
                break

    minimo = corte.timestamp()
    lista = sorted(r for r in lista if r[0] >= minimo)
    ruta.parent.mkdir(parents=True, exist_ok=True)
    ruta.write_text("window.RAYOS = " + json.dumps({"hasta": hasta.isoformat(), "lista": lista},
                                                   separators=(",", ":")) + ";\n", encoding="utf-8")
    log(f"Rayos: {leidos} de {total} archivos leídos, {nuevos} rayos nuevos, {len(lista)} en la ventana.")
    return total - leidos


if __name__ == "__main__":
    actualizar(Path("salida"), timedelta(hours=1))
