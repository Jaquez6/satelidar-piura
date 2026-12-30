"""
Guarda en R2 tres vistas más del radar de Piura. La lluvia a 1.3° completa el mapa donde el ángulo de siempre (0.5°) no marca
(paquetes.py y actualizar.py); las otras dos solo se guardan, para probar si mejoran el movimiento de la lluvia:

  archivo/niveles/AAAA-MM-DD/HHMM_vel13.png   velocidad radial a 1.3°: si la lluvia se acerca al radar o se aleja, y qué tan rápido
  archivo/niveles/AAAA-MM-DD/HHMM_dbz13.png   lluvia a 1.3°, un poco más arriba que la de la página: pasa por encima de varios cerros
  archivo/niveles/AAAA-MM-DD/HHMM_dbz30.png   lluvia a 3.0°, más arriba todavía

Senamhi solo conserva 3 horas: lo que no se guarda se pierde. No se guarda la imagen original (medio MB) sino solo el dato, en
964 x 964 puntos, con la misma ubicación que el radar de la página: unos 67 KB entre las tres en una noche de mucha lluvia.
Lo corre todos.py aparte: si falla o demora, la página no se entera. Horas en UTC.
"""
import io
import json
import os
import re
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

import r2_sync
import radar_extract as rx

URL = os.environ.get("RADARES_URL", "https://radares-senamhi.jaquez6.workers.dev").rstrip("/")
CARPETA = r2_sync.ARCHIVO + "niveles/"
TOPE = 6                        # momentos por corrida: al empezar, o tras un corte, se pone al día de a pocos
ALCANZA = 55                    # segundos; todos.py corta a los 80
UA = "lluvia.pe/1.0 (proyecto personal; consulta cada 5 minutos; datos de Senamhi con credito)"

# Velocidad radial: se guarda el número de color, de 1 a 19 (0 = sin lluvia). El color k va de LIMITES[k-2] a LIMITES[k-1], en m/s.
# Negativo = se acerca al radar; el 10 es casi quieta. Una lluvia que cruza de costado también da casi 0
LIMITES = (-25, -20, -15, -10, -8, -6, -4, -2, -1, 1, 2, 4, 6, 8, 10, 15, 20, 25)
COLORES = np.array([
    (0, 242, 242), (0, 199, 199), (0, 149, 149), (0, 105, 105), (0, 209, 0), (3, 166, 3), (6, 123, 7), (9, 79, 10), (12, 69, 12), (192, 192, 192),
    (139, 0, 0), (169, 0, 0), (199, 0, 0), (227, 0, 0), (255, 0, 0), (145, 0, 145), (177, 26, 177), (210, 42, 210), (255, 59, 255)], np.int16)
TOLERANCIA = 12


def pedir(ruta):
    q = urllib.request.Request(URL + ruta, headers={"X-Clave": os.environ["RADARES_CLAVE"], "User-Agent": UA})
    with urllib.request.urlopen(q, timeout=20) as r:
        return r.read()


def clave(h, vista):
    """AAAAMMDD-HHMM y vista -> dónde se guarda en R2."""
    return f"{CARPETA}{h[:4]}-{h[4:6]}-{h[6:8]}/{h[9:]}_{vista}.png"


def velocidad(imagen):
    """PNG de Senamhi -> número de color por punto (964 x 964)."""
    im = Image.open(io.BytesIO(imagen)).convert("RGB")
    if im.size != (rx.REF_W, rx.REF_H):
        raise ValueError(f"tamaño inesperado {im.size}")
    a = np.asarray(im).astype(np.int16)
    for x0, y0, x1, y1 in rx.EXCLUIR:
        a = a.copy()
        a[y0:y1, x0:x1] = 1000                # logo y letreros
    a = a[rx.Y0:rx.Y0 + rx.LADO, rx.X0:rx.X0 + rx.LADO]
    mejor, k = np.full(a.shape[:2], 9999, np.int16), np.zeros(a.shape[:2], np.uint8)
    for i, c in enumerate(COLORES, 1):
        d = np.abs(a - c).sum(-1)
        si = d < mejor
        mejor[si], k[si] = d[si], i
    y, x = np.mgrid[rx.Y0:rx.Y0 + rx.LADO, rx.X0:rx.X0 + rx.LADO]
    k[(mejor > TOLERANCIA) | ((x - rx.CX) ** 2 + ((y - rx.CY) * rx.OVALO) ** 2 > rx.R_PX ** 2)] = 0
    return k


def lluvia(imagen):
    """PNG de Senamhi -> dBZ por punto (964 x 964), igual que lo que ya guarda la página."""
    with tempfile.TemporaryDirectory() as t:
        ruta = Path(t) / "x.png"
        ruta.write_bytes(imagen)
        return np.nan_to_num(rx.extraer(ruta)[1], nan=0.0).astype(np.uint8)


VISTAS = (("piura-vel", "RadarPIU_{}_RVel_E01p3.png", "vel13", velocidad), ("piura-medio", "RadarPIU_{}_HRef_E01p3_QC.png", "dbz13", lluvia),
          ("piura-alto", "RadarPIU_{}_HRef_E03p0_QC.png", "dbz30", lluvia))


def main():
    if not (r2_sync.configurado() and os.environ.get("RADARES_CLAVE")):
        return 0
    ini, s3 = time.time(), r2_sync._cliente()
    urls = json.loads(pedir(f"/{VISTAS[0][0]}/lista"))["data"]["images"]["urls"]      # una sola lista: las tres vistas son de los mismos momentos
    horas = sorted({m.group(1) for u in urls if (m := re.search(r"_(\d{8}-\d{4})_", u))})
    ya = {k for dia in {clave(h, "").rsplit("/", 1)[0] for h in horas} for k in r2_sync._listar(s3, dia + "/")}
    faltan = [h for h in horas if any(clave(h, v[2]) not in ya for v in VISTAS)]
    hechas, fallas = 0, []
    # Primero las más antiguas, que son las que Senamhi está por borrar, y siempre la última: si unas viejas fallan, no tapan lo nuevo
    for h in dict.fromkeys(faltan[:TOPE - 1] + faltan[-1:]):
        for radar, nombre, vista, leer in VISTAS:
            if clave(h, vista) in ya or time.time() - ini > ALCANZA:
                continue
            try:
                b = io.BytesIO()
                Image.fromarray(leer(pedir(f"/{radar}/imagen?f={nombre.format(h)}"))).save(b, "PNG", optimize=True)
                s3.put_object(Bucket=r2_sync._bucket(), Key=clave(h, vista), Body=b.getvalue(), ContentType="image/png")
                hechas += 1
            except Exception as e:                           # noqa: BLE001
                fallas.append(f"{h} {vista}: {type(e).__name__} {e}")
    print(f"Velocidad y ángulo alto: {hechas} guardadas, {max(0, len(faltan) - TOPE)} momentos por alcanzar" + (f"; {len(fallas)} fallas, la primera: {fallas[0]}" if fallas else "") + ".")
    return 0


if __name__ == "__main__":
    sys.exit(main())
