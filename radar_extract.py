"""
Extrae la capa de lluvia (dBZ) de una imagen PNG del radar de Senamhi
(el de Piura, si no se indica otro en la variable RADAR) y la convierte en:
  - un PNG RGBA transparente solo con la lluvia
  - un JSON con los límites geográficos (lat/lon) y metadatos

Uso:
    python radar_extract.py RadarPIU_20261208-0050_HRef_E00p5_QC.png
    python radar_extract.py imagen.png --salida carpeta --min-dbz 12
"""
import argparse
import json
import math
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from PIL import Image

from radares import ACTUAL

# --- Geometría de la imagen: la de cada radar está en radares.py -------------
REF_W, REF_H = ACTUAL.tamano
RADAR_LON, RADAR_LAT = ACTUAL.lon, ACTUAL.lat
CX, CY = ACTUAL.centro                     # centro del radar en píxeles
PX_PER_DEG = ACTUAL.px_por_grado
R_PX = ACTUAL.radios[0]                    # el alcance del radar en píxeles, a lo ancho
OVALO = ACTUAL.radios[0] / ACTUAL.radios[1]      # cuánto más ancho que alto se ve ese alcance
X0, Y0 = int(CX - ACTUAL.medio), int(CY - ACTUAL.medio)      # esquina del recorte
EXCLUIR = ACTUAL.excluir                   # textos y logos cuyos colores pueden confundirse con la paleta de dBZ
LADO = int(CX + ACTUAL.medio) - X0         # lado del recorte: 964 puntos en Piura

# Paleta de la barra de colores: (límite inferior dBZ, RGB) según la leyenda
PALETA = [
    (2,  (0, 60, 255)),
    (7,  (0, 199, 199)),
    (12, (0, 168, 172)),
    (18, (0, 130, 97)),
    (21, (0, 150, 55)),
    (23, (0, 192, 39)),
    (28, (0, 232, 10)),
    (34, (36, 255, 36)),
    (37, (255, 255, 30)),
    (39, (255, 230, 0)),
    (44, (255, 188, 0)),
    (50, (255, 152, 0)),
    (53, (255, 94, 0)),
    (55, (242, 15, 0)),
    (60, (187, 0, 58)),
    (66, (255, 0, 255)),
]
TOLERANCIA = 28  # distancia máxima de color para aceptar un píxel como lluvia


def hora_desde_nombre(nombre):
    """RadarPIU_20261208-0050_... -> datetime UTC (None si no coincide)."""
    m = re.search(r"(\d{8})-(\d{4})", nombre)
    if not m:
        return None
    return datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M").replace(
        tzinfo=timezone.utc
    )


def px_a_lonlat(x, y):
    lon = RADAR_LON + (x - CX) / PX_PER_DEG
    lat = RADAR_LAT - (y - CY) / PX_PER_DEG
    return lon, lat


def extraer(ruta_png, min_dbz=2.0):
    img = Image.open(ruta_png).convert("RGB")
    if img.size != (REF_W, REF_H):
        raise ValueError(
            f"Tamaño inesperado {img.size}; se esperaba {(REF_W, REF_H)}. "
            "Hay que recalibrar la geometría."
        )
    rgb = np.asarray(img).astype(np.int16)

    # Distancia de cada píxel a cada color de la paleta
    colores = np.array([c for _, c in PALETA], dtype=np.int16)          # (16,3)
    dist = np.abs(rgb[:, :, None, :] - colores[None, None, :, :]).sum(axis=3)
    idx = dist.argmin(axis=2)
    mejor = dist.min(axis=2)
    es_lluvia = mejor <= TOLERANCIA
    dbz = np.array([d for d, _ in PALETA], dtype=np.float32)[idx]

    # Solo dentro del círculo que alcanza el radar
    yy, xx = np.mgrid[0:REF_H, 0:REF_W]
    es_lluvia &= (xx - CX) ** 2 + ((yy - CY) * OVALO) ** 2 <= R_PX ** 2

    # Quitar logo, leyendas y etiquetas
    for x0, y0, x1, y1 in EXCLUIR:
        es_lluvia[y0:y1, x0:x1] = False

    es_lluvia &= dbz >= min_dbz

    # Recorte al cuadrado del círculo
    x0, x1, y0, y1 = X0, X0 + LADO, Y0, Y0 + LADO
    mask = es_lluvia[y0:y1, x0:x1]
    dbz_c = np.where(mask, dbz[y0:y1, x0:x1], np.nan)

    rgba = np.zeros((y1 - y0, x1 - x0, 4), dtype=np.uint8)
    rgba[mask, :3] = colores[idx[y0:y1, x0:x1]][mask].astype(np.uint8)
    rgba[mask, 3] = 230

    oeste, norte = px_a_lonlat(x0, y0)
    este, sur = px_a_lonlat(x1, y1)
    meta = {
        "radar": {"lon": RADAR_LON, "lat": RADAR_LAT, "alcance_km": ACTUAL.alcance_km},
        "limites": {"oeste": oeste, "este": este, "sur": sur, "norte": norte},
        "pixeles_lluvia": int(mask.sum()),
        "dbz_max": float(np.nanmax(dbz_c)) if mask.any() else None,
    }
    return rgba, dbz_c, meta


def completar(ruta_png, dbz, min_dbz=12.0):
    """Devuelve dbz con lo que Senamhi tapa al dibujar líneas y nombres encima de la lluvia.

    1. Las líneas y los bordes de las letras son semitransparentes: debajo se ve el color de la lluvia,
       solo que más oscuro. De ahí se recupera el dato.
    2. Las letras negras y los límites blancos sí lo tapan: ahí se usa el nivel de los puntos vecinos.
    No toca ningún punto donde la imagen muestra tierra, mar o zona tapada.
    """
    x0, y0, lado = X0, Y0, LADO
    rgb = np.asarray(Image.open(ruta_png).convert("RGB")).astype(np.float32)
    rgb = rgb[y0:y0 + lado, x0:x0 + lado]
    todo = np.nan_to_num(dbz, nan=0.0).astype(np.float32)
    dentro = np.ones(todo.shape, bool)
    for a0, b0, a1, b1 in EXCLUIR:
        dentro[max(b0 - y0, 0):max(b1 - y0, 0), max(a0 - x0, 0):max(a1 - x0, 0)] = False
    yy, xx = np.mgrid[0:lado, 0:lado]
    dentro &= (xx + x0 - CX) ** 2 + ((yy + y0 - CY) * OVALO) ** 2 <= R_PX ** 2
    mayor, menor = rgb.max(-1), rgb.min(-1)
    viveza = (mayor - menor) / np.maximum(mayor, 1)       # la lluvia es de color vivo; tierra, mar y letras no
    libre = dentro & (todo == 0)

    y, x = np.nonzero(libre & (viveza > 0.75) & (mayor > 70))
    if len(y):
        tonos = np.array([c for _, c in PALETA], np.float32)
        tonos /= tonos.max(-1, keepdims=True)
        dif = ((rgb[y, x, None] / mayor[y, x, None, None] - tonos) ** 2).sum(-1)
        nivel = np.array([d for d, _ in PALETA], np.float32)[dif.argmin(-1)]
        # 7 y 12 dBZ tienen casi el mismo tono: se distinguen por el brillo (las líneas dejan un 81 %)
        nivel = np.where((nivel == 7) | (nivel == 12), np.where(mayor[y, x] > 150, 7, 12), nivel)
        ok = dif.min(-1) < 0.02
        todo[y[ok], x[ok]] = nivel[ok]

    mar = (rgb[..., 2] >= mayor) & (viveza < 0.4)
    letra = dentro & (todo == 0) & ((mayor < 70) | (menor > 235) | ((viveza > 0.36) & ~mar))
    for _ in range(3):
        g = np.pad(todo, 1)
        v = np.stack([g[1 + a:lado + 1 + a, 1 + b:lado + 1 + b] for a in (-1, 0, 1) for b in (-1, 0, 1) if a or b])
        k = (v >= min_dbz).sum(0)
        orden = np.sort(np.where(v >= min_dbz, v, -1), 0)[::-1]
        medio = np.take_along_axis(orden, (k // 2).clip(0, 7)[None], 0)[0]
        todo = np.where(letra & (todo == 0) & (k >= 4), medio, todo)
    return todo


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("imagen", type=Path)
    ap.add_argument("--salida", type=Path, default=Path("salida"))
    ap.add_argument("--min-dbz", type=float, default=2.0,
                    help="ignora lluvia por debajo de este dBZ (sube a 12 para limpiar ruido)")
    a = ap.parse_args()

    rgba, dbz, meta = extraer(a.imagen, a.min_dbz)
    t = hora_desde_nombre(a.imagen.name)
    if t:
        meta["hora_utc"] = t.isoformat()
    meta["archivo_origen"] = a.imagen.name

    a.salida.mkdir(parents=True, exist_ok=True)
    base = a.imagen.stem
    Image.fromarray(rgba, "RGBA").save(a.salida / f"{base}_lluvia.png")
    (a.salida / f"{base}_lluvia.json").write_text(
        json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    print(json.dumps(meta, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    sys.exit(main())
