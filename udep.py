"""
Radar de la UDEP (Estación Científica Ramón Mugica, Universidad de Piura): reemplaza al de Senamhi en Piura mientras este falta.

Con permiso de la ECRMM: por correo (28-dic-2026) para usarlo durante un corte de Senamhi y, ampliado el 30-dic-2026 (lo confirmó César),
para consultarlo siempre y guardar sus imágenes. Una consulta cada 5 minutos, con su crédito y enlace en el mapa y en todo lo que se
exporta. Se guardan todas, pero solo se muestran en los momentos en que falta Senamhi; las de las últimas 24 horas quedan en la línea.
No van a los paquetes, ni entran al movimiento, a los dBZ guardados ni a los mm.

Su imagen muestra solo el momento actual, en mm/h, con 7 colores planos y hasta 70 km. Aquí se pasa a los colores de la página, con puntos
del mismo tamaño que los de Senamhi. Se guarda en datos/udep/UDEP_AAAAMMDD-HHMM.png y reconstruir_indice (actualizar.py) la une a su momento.
"""
import io
import os
import re
import urllib.request
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime

import numpy as np
from PIL import Image

import procesar_cuadro as pc

URL = "https://ecrmm.udep.edu.pe/Radar/src/live/radar.webp"
UA = "lluvia.pe/1.0 (proyecto personal, con permiso de la ECRMM; una consulta cada 5 minutos)"
DEMORA = timedelta(minutes=3, seconds=40)      # de la hora escrita en la imagen a la del archivo (medido el 30-dic-2026: 3:25 y 3:56)
ATRASADA = timedelta(minutes=15)               # si la imagen es más vieja que esto, su radar está parado: no se guarda
GUARDAR = timedelta(hours=26)                  # lo que muestra la línea de la página (24 horas) y un poco más (historial.A_LA_VISTA)

# Geometría, medida con las líneas de grados de la imagen. Los límites que usa la página están en web/radares/piura.js (respaldo)
TAMANO, CENTRO, RADIO = (3000, 2400), (1255, 1227), 1076
LADO = 270                                     # puntos del recorte: 0,52 km cada uno, como los de Senamhi
MUESTRAS = 6                                   # por lado, dentro de cada punto

# Color de su leyenda (mm/h) -> categoría de la página (procesar_cuadro.CLASES_LLUVIA), por la relación usual Z = 200 R^1,6
COLORES = (((135, 207, 250), 0),               # 0,1 a 1: Llovizna
           ((0, 0, 255), 1),                   # 1 a 5: Ligera
           ((0, 255, 0), 2),                   # 5 a 10: Moderada
           ((255, 255, 0), 3), ((255, 166, 0), 3),      # 10 a 50: Fuerte
           ((255, 0, 0), 4), ((128, 0, 128), 4))        # más de 50: Muy fuerte
TOLERANCIA = 60


def hora_de(nombre):
    m = re.match(r"UDEP_(\d{8}-\d{4})\.png$", nombre)
    return datetime.strptime(m[1], "%Y%m%d-%H%M").replace(tzinfo=timezone.utc) if m else None


def convertir(crudo):
    """Su imagen -> PNG transparente, solo con la lluvia, en los colores de la página."""
    im = Image.open(io.BytesIO(crudo))
    if im.size != TAMANO:
        raise ValueError(f"la imagen cambió de tamaño: {im.size}")
    n = LADO * MUESTRAS
    d = np.floor((np.arange(n) + .5) / n * 2 * RADIO).astype(int) - RADIO
    a = np.asarray(im.convert("RGB")).astype(int)[np.ix_(CENTRO[1] + d, CENTRO[0] + d)]
    dist = np.stack([np.abs(a - c).sum(axis=2) for c, _ in COLORES])
    clase = np.where(dist.min(axis=0) <= TOLERANCIA, np.array([k for _, k in COLORES])[dist.argmin(axis=0)], -1)
    linea = (np.ptp(a, axis=2) < 12) & (np.abs(a[..., 0] - 176) < 12)      # las líneas de grados van encima de la lluvia: no cuentan
    por_punto = lambda m: m.reshape(LADO, MUESTRAS, LADO, MUESTRAS).sum(axis=(1, 3))
    cuenta = np.stack([por_punto(clase == k) for k in range(len(pc.CLASES_LLUVIA))])
    hay = cuenta.sum(axis=0) * 2 >= np.maximum(MUESTRAS ** 2 - por_punto(linea), 1)
    y, x = np.mgrid[0:LADO, 0:LADO] - (LADO - 1) / 2
    hay &= np.hypot(x, y) <= LADO / 2
    sale = np.zeros((LADO, LADO, 4), np.uint8)
    sale[hay] = np.array([(*rgb, 255) for _, rgb, _ in pc.CLASES_LLUVIA], np.uint8)[cuenta.argmax(axis=0)[hay]]
    b = io.BytesIO()
    Image.fromarray(sale, "RGBA").save(b, "PNG", optimize=True)
    return b.getvalue(), int(hay.sum())


def _pedir(url, cabeceras, espera):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA, **cabeceras}), timeout=espera) as r:
        return r.read(), parsedate_to_datetime(r.headers["Last-Modified"])


def bajar(log):
    """La imagen de ahora y la hora de su archivo. Si su servidor no responde a GitHub, va por el intermediario."""
    try:
        return _pedir(URL, {}, 10)
    except Exception as e:                                   # noqa: BLE001
        if not os.environ.get("RADARES_CLAVE"):
            raise
        log(f"La UDEP no respondió directo ({type(e).__name__}: {e}). Pruebo por el intermediario.")
    base = os.environ.get("RADARES_URL", "https://radares-senamhi.jaquez6.workers.dev").rstrip("/")
    return _pedir(base + "/udep/imagen", {"X-Clave": os.environ["RADARES_CLAVE"]}, 25)


def traer(datos, log, ahora=None):
    """Guarda la lluvia que la UDEP muestra ahora, en su momento de 5 minutos, y borra las que ya salieron de las 24 horas."""
    ahora = ahora or datetime.now(timezone.utc)
    carpeta = datos / "udep"
    for p in carpeta.glob("UDEP_*.png"):
        if (t := hora_de(p.name)) and ahora - t > GUARDAR:
            p.unlink()
    crudo, archivo = bajar(log)
    hora = archivo - DEMORA
    if ahora - hora > ATRASADA:
        log(f"UDEP: su última imagen es de cerca de las {hora:%H:%M} UTC; está atrasada y no se guarda.")
        return
    t = datetime.fromtimestamp(round(hora.timestamp() / 300) * 300, timezone.utc)
    ruta = carpeta / f"UDEP_{t:%Y%m%d-%H%M}.png"
    if ruta.exists():
        log(f"UDEP: todavía no hay una imagen más nueva que la de las {t:%H:%M} UTC.")
        return
    png, puntos = convertir(crudo)
    carpeta.mkdir(parents=True, exist_ok=True)
    ruta.write_bytes(png)
    log(f"UDEP: lluvia de las {t:%H:%M} UTC guardada ({puntos} puntos, {len(png) // 1024 + 1} KB).")
