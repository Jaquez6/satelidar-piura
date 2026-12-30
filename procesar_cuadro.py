"""
Procesa UN cuadro (radar + satélite) con el estilo visual definido para la página:

  - Satélite como CONTEXTO, en un solo tono (azul pizarra) y también en gris y
    con la paleta de Senamhi (la página deja elegir entre los tres).
  - Lluvia del radar como PROTAGONISTA: 5 clases con colores vivos, celdas un poco
    más gruesas y borde oscuro fino. Se oculta la lluvia menor a 12 dBZ.
  - Un dato calculado: qué parte de la nube fría tiene lluvia.

Uso (desde la carpeta del proyecto, la que tiene index_v2.html):

  # Baja solo el satélite más cercano a la hora del radar:
  py procesar_cuadro.py --radar RadarPIU_20261208-0050_HRef_E00p5_QC.png

  # Con un archivo de satélite que ya tienes:
  py procesar_cuadro.py --radar RadarPIU_...png --nc OR_ABI-L2-CMIPF-M6C13_G19_s....nc

Después ejecuta:  py construir_indice.py   (para que la página vea el cuadro nuevo)

Requiere: numpy, Pillow, netCDF4 y los archivos radar_extract.py y satelite_extract.py
(los mismos que ya usas; este script los reutiliza, no los modifica).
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
from PIL.PngImagePlugin import PngInfo
from netCDF4 import Dataset

import radar_extract as rx
import satelite_extract as sx
from radares import ACTUAL

# ------------------------------------------------------------------ Estilo ---
MIN_DBZ = 12.0   # la lluvia más débil que esto no se dibuja (limpia el ruido)

# Clases de lluvia: (límite inferior en dBZ, color RGB, nombre)
CLASES_LLUVIA = [
    (12, (140, 230, 60), "Llovizna"),
    (20, (255, 224, 0), "Ligera"),
    (30, (255, 140, 0), "Moderada"),
    (40, (232, 30, 40), "Fuerte"),
    (50, (255, 50, 210), "Muy fuerte"),
]

# Rampas de un solo tono para el satélite: posición 0 = cálido/bajo, 1 = frío/alto
RAMPAS_SAT = {
    "azul": [(0.0, (14, 18, 26)), (0.45, (88, 107, 131)), (1.0, (226, 234, 243))],
    "gris": [(0.0, (16, 17, 19)), (0.45, (104, 106, 111)), (1.0, (232, 233, 236))],
}
RANGO_SAT, CURVA_SAT = 77.0, 0.92      # de 10 °C a -67 °C; una curva menor que 1 carga más las nubes

# Aspecto de los cuadros. Cada imagen lleva su número; paquetes.py repinta las que tengan uno anterior.
ESTILO = "5"
MARCA = PngInfo()
MARCA.add_text("estilo", ESTILO)
_RAMPAS_1 = {                          # estilo 1 (hasta el 24-dic-2026): solo para repintar lo ya publicado
    "azul": [(0.0, (14, 18, 26)), (0.5, (62, 84, 112)), (1.0, (185, 205, 230))],
    "gris": [(0.0, (16, 17, 19)), (0.5, (78, 80, 84)), (1.0, (205, 207, 212))],
}
# Paleta de Senamhi (versión "suave", la que te gustó): (°C, RGB)
SENAMHI_SUAVE = [
    (-89, (113, 34, 187)), (-85, (146, 46, 207)), (-80, (217, 68, 242)),
    (-75, (228, 52, 50)), (-70, (254, 124, 122)), (-65, (1, 53, 220)),
    (-60, (3, 120, 238)), (-55, (0, 189, 255)), (-50, (4, 211, 6)),
    (-45, (170, 254, 45)), (-40, (231, 230, 11)), (-35, (164, 164, 1)),
    (-30, (253, 176, 27)), (-25, (226, 131, 6)), (-20, (178, 92, 20)),
    (-15, (124, 62, 16)), (-10, (66, 35, 3)), (-5, (120, 120, 120)),
    (0, (111, 111, 111)), (5, (101, 101, 101)), (10, (92, 92, 92)),
    (15, (82, 82, 82)), (20, (68, 68, 68)), (25, (59, 59, 59)),
    (30, (46, 46, 46)), (35, (29, 29, 29)), (40, (18, 18, 18)), (50, (0, 0, 0)),
]

UMBRAL_FRIO_C = -40.0       # "nube fría" para el dato
AREA_MIN_DATO_KM2 = 1000.0  # con menos nube fría que esto, el porcentaje no es representativo


# ------------------------------------------------------------- Utilidades ---
def _desplazar(a, dy, dx, relleno):
    """a desplazada dy,dx con 'relleno' en los bordes (sin dependencias externas)."""
    h, w = a.shape
    out = np.full_like(a, relleno)
    ys, ye = max(dy, 0), h + min(dy, 0)
    xs, xe = max(dx, 0), w + min(dx, 0)
    out[ys:ye, xs:xe] = a[ys - dy:ye - dy, xs - dx:xe - dx]
    return out


def maximo_3x3(a):
    """Filtro de máximo 3x3: engorda las celdas de lluvia 1 píxel."""
    res = a.copy()
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            res = np.maximum(res, _desplazar(a, dy, dx, a.min()))
    return res


# ------------------------------------------------------------------- Radar ---
# Un tono por cada nivel del radar de Senamhi, dentro de los colores de CLASES_LLUVIA
TONOS = {12: (92, 178, 58), 18: (140, 230, 60), 21: (238, 238, 80), 23: (255, 224, 0), 28: (255, 196, 0),
         34: (255, 165, 20), 37: (255, 140, 0), 39: (245, 110, 0), 44: (232, 30, 40), 50: (255, 80, 190),
         53: (255, 50, 210), 55: (235, 30, 215), 60: (210, 20, 220), 66: (180, 20, 230)}


def capa_lluvia(dbz):
    """dbz (964x964, un nivel de Senamhi por punto) -> RGBA. Los puntos van tal cual, sin engordar."""
    d = np.nan_to_num(dbz, nan=0.0).astype(np.uint8)
    tabla = np.zeros((256, 4), np.uint8)
    for nivel, color in TONOS.items():
        tabla[nivel] = (*color, 255)
    return tabla[d]


def pintar_lluvia(clase):
    """Clase por punto (0 = seco) -> RGBA con el color de su clase. Solo si no hay niveles guardados."""
    tabla = np.array([(0, 0, 0, 0)] + [(*c, 255) for _, c, _ in CLASES_LLUVIA], np.uint8)
    return tabla[clase]


def capa_de_archivo(png_dbz):
    """La misma capa, a partir de los niveles guardados en archivo/dbz (ahí faltan los puntos bajo las líneas)."""
    d = np.asarray(Image.open(png_dbz)).astype(np.uint8)
    d = np.where(d >= MIN_DBZ, d, 0).astype(np.uint8)
    g, hueco = np.pad(d, 2), d == 0
    n, m = d.shape
    corrida = lambda a, b: g[2 + a:2 + a + n, 2 + b:2 + b + m]
    lleno = d.copy()
    for a, b in ((1, 0), (0, 1), (1, 1), (1, -1)):       # huecos de 1 a 3 puntos con lluvia a ambos lados
        for p, q in ((1, 1), (1, 2), (2, 1), (2, 2)):
            x, y = corrida(-a * p, -b * p), corrida(a * q, b * q)
            lleno = np.where(hueco & (x > 0) & (y > 0), np.maximum(lleno, np.minimum(x, y)), lleno)
    return capa_lluvia(lleno)


DE_ARRIBA = 254                        # opacidad de los puntos que vienen del ángulo de más arriba. A la vista es igual que 255


def completar_arriba(im, png_dbz):
    """Imagen de lluvia de un cuadro + lluvia del ángulo de más arriba (ACTUAL.completa) -> (imagen, puntos agregados).

    El ángulo de la página manda: solo se agrega donde no marca nada. Lo agregado queda señalado con DE_ARRIBA, para que el
    movimiento se siga midiendo como siempre (clases_de no lo cuenta).
    """
    a, b = np.array(im.convert("RGBA")), capa_de_archivo(png_dbz)
    y, x = np.mgrid[0:a.shape[0], 0:a.shape[1]]
    km = np.hypot(x + rx.X0 - rx.CX, (y + rx.Y0 - rx.CY) * rx.OVALO) / rx.R_PX * ACTUAL.alcance_km
    pon = (a[..., 3] == 0) & (b[..., 3] > 0) & (km <= ACTUAL.completa[3])
    a[pon] = b[pon]
    a[pon, 3] = DE_ARRIBA
    return Image.fromarray(a, "RGBA"), int(pon.sum())


def clases_de(rgba):
    """Imagen de lluvia ya pintada (cualquier estilo) -> clase por píxel, 0 = seco, borde o agregado por completar_arriba."""
    a = np.asarray(rgba)
    junto = (a[..., 0].astype(np.int32) << 16) | (a[..., 1].astype(np.int32) << 8) | a[..., 2]
    a = a.astype(np.float32)
    brillo = a[..., :3].max(-1)
    clase = np.zeros(brillo.shape, np.uint8)
    y, x = np.nonzero((a[..., 3] >= 128) & (a[..., 3] != DE_ARRIBA) & (brillo > 110))
    # Los estilos 2 y 3 mezclaban colores en los bordes: se toma el tono más parecido, sin contar cuánto negro tenga
    colores = np.array([c for _, c, _ in CLASES_LLUVIA], np.float32)
    colores /= colores.max(-1, keepdims=True)
    tono = a[y, x, :3] / brillo[y, x, None]
    clase[y, x] = 1 + ((tono[:, None] - colores) ** 2).sum(-1).argmin(-1)
    for nivel, (r, g, b) in TONOS.items():               # estilo 5: el tono exacto de cada nivel
        clase[(junto == (r << 16 | g << 8 | b)) & (a[..., 3] == 255)] = sum(nivel >= lim for lim, _, _ in CLASES_LLUVIA)
    return clase


def repintar(im, modo, png_dbz=None):
    """Pasa una imagen ya publicada al estilo actual. modo: 'lluvia', 'azul', 'gris' o 'senamhi' (no cambia).
    png_dbz: archivo con los niveles del radar, si se tiene."""
    estilo = im.info.get("estilo", "1")
    if modo == "senamhi" or estilo == ESTILO:
        return im
    a = np.asarray(im.convert("RGBA"))
    if modo == "lluvia":
        return Image.fromarray(capa_de_archivo(png_dbz) if png_dbz else pintar_lluvia(clases_de(a)), "RGBA")
    if estilo != "1":                                    # las nubes no cambian desde el estilo 2
        return im
    nivel = np.linspace(0, 1, 1500)                      # color -> nivel -> temperatura
    pos = [p[0] for p in _RAMPAS_1[modo]]
    suma = sum(np.interp(nivel, pos, [p[1][i] for p in _RAMPAS_1[modo]]) for i in range(3))
    temp = 10.0 - 85.0 * np.interp(a[..., :3].sum(-1), suma, nivel) ** (1 / 1.15)
    salida = pintar_satelite(temp, modo)
    salida[..., 3] = a[..., 3]
    return Image.fromarray(salida, "RGBA")


# ---------------------------------------------------------------- Satélite ---
def leer_temperatura(ruta_nc):
    """Archivo GOES-19 -> matriz de temperatura (°C) sobre la grilla del radar."""
    lons = np.arange(sx.OESTE + sx.PASO_GRADOS / 2, sx.ESTE, sx.PASO_GRADOS)
    lats = np.arange(sx.NORTE - sx.PASO_GRADOS / 2, sx.SUR, -sx.PASO_GRADOS)
    LON, LAT = np.meshgrid(lons, lats)
    with Dataset(ruta_nc) as ds:
        proy = ds["goes_imager_projection"]
        xt, yt = sx.lonlat_a_scan(LON, LAT, proy)
        x_arr = np.ma.filled(ds["x"][:], np.nan).astype(np.float64)
        y_arr = np.ma.filled(ds["y"][:], np.nan).astype(np.float64)
        ix = np.where((x_arr >= xt.min()) & (x_arr <= xt.max()))[0]
        iy = np.where((y_arr >= yt.min()) & (y_arr <= yt.max()))[0]
        if len(ix) < 2 or len(iy) < 2:
            raise RuntimeError("El archivo no cubre la ventana del radar.")
        i0, i1 = max(ix.min() - 3, 0), min(ix.max() + 4, len(x_arr))
        j0, j1 = max(iy.min() - 3, 0), min(iy.max() + 4, len(y_arr))
        cmi = np.ma.filled(ds["CMI"][j0:j1, i0:i1].astype(np.float32), np.nan)
        x_sub, y_sub = x_arr[i0:i1], y_arr[j0:j1]
    temp = cmi - 273.15
    fx = np.interp(xt, x_sub, np.arange(len(x_sub)))
    fy = np.interp(yt, y_sub[::-1], np.arange(len(y_sub))[::-1])
    x0 = np.clip(np.floor(fx).astype(int), 0, len(x_sub) - 2)
    y0 = np.clip(np.floor(fy).astype(int), 0, len(y_sub) - 2)
    dx, dy = fx - x0, fy - y0
    return (temp[y0, x0] * (1 - dx) * (1 - dy) + temp[y0, x0 + 1] * dx * (1 - dy)
            + temp[y0 + 1, x0] * (1 - dx) * dy + temp[y0 + 1, x0 + 1] * dx * dy)


def pintar_satelite(temp_c, modo):
    """temp_c -> RGBA. modo: 'azul', 'gris' o 'senamhi'."""
    t = np.nan_to_num(temp_c, nan=50.0)
    if modo == "senamhi":
        tk = np.array([p[0] for p in SENAMHI_SUAVE], dtype=np.float32)
        rg = np.array([p[1] for p in SENAMHI_SUAVE], dtype=np.float32)
        rgb = np.stack([np.interp(t, tk, rg[:, i]) for i in range(3)], -1)
    else:
        nivel = np.clip((10.0 - t) / RANGO_SAT, 0, 1) ** CURVA_SAT      # más frío = más claro
        pos = [p[0] for p in RAMPAS_SAT[modo]]
        cs = np.array([p[1] for p in RAMPAS_SAT[modo]], dtype=np.float32)
        rgb = np.stack([np.interp(nivel, pos, cs[:, i]) for i in range(3)], -1)
    alfa = np.where(np.isnan(temp_c), 0, 255).astype(np.uint8)
    return np.dstack([rgb.astype(np.uint8), alfa])


# -------------------------------------------------------------------- Dato ---
def calcular_dato(temp_c, dbz):
    """Qué parte de la nube fría (<= -40 °C) tiene lluvia, dentro del alcance del radar."""
    n_lat, n_lon = temp_c.shape
    lons = sx.OESTE + (np.arange(n_lon) + 0.5) * sx.PASO_GRADOS
    lats = sx.NORTE - (np.arange(n_lat) + 0.5) * sx.PASO_GRADOS
    LON, LAT = np.meshgrid(lons, lats)

    # Dentro del círculo del radar
    dist_km = np.hypot((LON - rx.RADAR_LON) * 111.19 * math.cos(math.radians(rx.RADAR_LAT)),
                       (LAT - rx.RADAR_LAT) * 111.19)
    dentro = dist_km <= ACTUAL.alcance_km

    # Lluvia (máximo en una ventana 3x3 del radar) muestreada en cada celda del satélite
    d = np.nan_to_num(dbz, nan=0.0)
    dmax = maximo_3x3(d)
    px = np.rint((LON - rx.RADAR_LON) * rx.PX_PER_DEG + rx.CX - rx.X0).astype(int)   # columna en el recorte
    py = np.rint(-(LAT - rx.RADAR_LAT) * rx.PX_PER_DEG + rx.CY - rx.Y0).astype(int)  # fila en el recorte
    ok = (px >= 0) & (px < dmax.shape[1]) & (py >= 0) & (py < dmax.shape[0])
    lluvia = np.zeros_like(dentro)
    lluvia[ok] = dmax[py[ok], px[ok]] >= MIN_DBZ

    frio = (temp_c <= UMBRAL_FRIO_C) & dentro
    celda_km2 = (sx.PASO_GRADOS * 111.19) ** 2 * math.cos(math.radians(rx.RADAR_LAT))
    area_frio = float(frio.sum() * celda_km2)
    dato = {
        "umbral_frio_c": UMBRAL_FRIO_C,
        "umbral_dbz": MIN_DBZ,
        "area_fria_km2": round(area_frio),
        "area_fria_con_lluvia_km2": round(float((frio & lluvia).sum() * celda_km2)),
        "pct_fria_con_lluvia": None,
    }
    if area_frio >= AREA_MIN_DATO_KM2:
        dato["pct_fria_con_lluvia"] = round(100.0 * float((frio & lluvia).sum()) / float(frio.sum()), 1)
    return dato


# ------------------------------------------------------------------ Proceso ---
def hora_radar(nombre):
    m = re.search(r"(\d{8})-(\d{4})", nombre)
    if not m:
        raise ValueError("No pude leer la hora en el nombre del radar (esperaba AAAAMMDD-HHMM).")
    return datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M").replace(tzinfo=timezone.utc)


def guardar_dbz(dbz, base, carpeta_datos):
    d_dbz = carpeta_datos / "dbz"
    d_dbz.mkdir(parents=True, exist_ok=True)
    Image.fromarray(np.nan_to_num(dbz, nan=0.0).astype(np.uint8)).save(d_dbz / f"{base}_dbz.png")


def guardar_satelite(temp_c, nombre_nc, hora_sat_iso, carpeta_datos):
    """Las nubes de un momento, en los tres estilos que ofrece la página."""
    base_s = Path(nombre_nc).stem
    d_sat = carpeta_datos / "sat"
    d_sat.mkdir(parents=True, exist_ok=True)
    for modo, sufijo in (("azul", "_sat"), ("gris", "_sat_gris"), ("senamhi", "_sat_senamhi")):
        Image.fromarray(pintar_satelite(temp_c, modo), "RGBA").save(
            d_sat / f"{base_s}{sufijo}.png", pnginfo=MARCA)
    meta_s = {
        "satelite": "GOES-19",
        "banda": "C13 (10.33 µm, infrarrojo limpio)",
        "hora_inicio_barrido_utc": hora_sat_iso,
        "limites": {"oeste": sx.OESTE, "este": sx.ESTE, "sur": sx.SUR, "norte": sx.NORTE},
        "tamano_px": [int(temp_c.shape[1]), int(temp_c.shape[0])],
        "paso_grados": sx.PASO_GRADOS,
        "temp_min_c": float(np.nanmin(temp_c)),
        "temp_max_c": float(np.nanmax(temp_c)),
        "archivo_origen": Path(nombre_nc).name,
    }
    (d_sat / f"{base_s}_sat.json").write_text(
        json.dumps(meta_s, indent=2, ensure_ascii=False), encoding="utf-8")


def generar(ruta_radar, temp_c, nombre_nc, hora_sat_iso, carpeta_datos, cuenta_cerros=None):
    ruta_radar = Path(ruta_radar)
    _, dbz_todo, meta_r = rx.extraer(ruta_radar, 2.0)

    # --- archivo para calcular mm: los 16 niveles, sin engordar (0 = sin lluvia) ---
    guardar_dbz(dbz_todo, ruta_radar.stem, carpeta_datos)

    # La página sigue igual que antes: solo desde MIN_DBZ
    visible = np.nan_to_num(dbz_todo, nan=0.0) >= MIN_DBZ
    dbz = np.where(visible, dbz_todo, np.nan)
    completo = rx.completar(ruta_radar, dbz_todo, MIN_DBZ)      # para la página; los demás datos van sin completar
    if ACTUAL.limpiar:
        se_ve = completo >= MIN_DBZ
        try:
            import limpieza
            queda = limpieza.quedan(np.where(se_ve, completo, 0), temp_c, cuenta_cerros)
        except Exception as e:                              # noqa: BLE001  (ante la duda se muestra tal como viene)
            print(f"  sin limpiar: {type(e).__name__}: {e}")
            queda = se_ve
        meta_r["puntos_limpiados"] = int(se_ve.sum() - queda.sum())
        completo, visible = np.where(queda, completo, 0), visible & queda
        dbz = np.where(visible, dbz_todo, np.nan)
    meta_r["pixeles_lluvia"] = int(visible.sum())
    meta_r["dbz_max"] = float(dbz_todo[visible].max()) if visible.any() else None

    # --- radar ---
    base_r = ruta_radar.stem
    d_radar = carpeta_datos / "radar"
    d_radar.mkdir(parents=True, exist_ok=True)
    nombre_png_r = f"{base_r}_lluvia.png"
    Image.fromarray(capa_lluvia(np.where(completo >= MIN_DBZ, completo, 0)), "RGBA").save(d_radar / nombre_png_r, pnginfo=MARCA)
    meta_r["hora_utc"] = hora_radar(ruta_radar.name).isoformat()
    meta_r["archivo_origen"] = ruta_radar.name
    meta_r["min_dbz"] = MIN_DBZ
    (d_radar / f"{base_r}_lluvia.json").write_text(
        json.dumps(meta_r, indent=2, ensure_ascii=False), encoding="utf-8")

    guardar_satelite(temp_c, nombre_nc, hora_sat_iso, carpeta_datos)

    # --- dato "nube fría vs lluvia" (se guarda en datos/extra.js, junto a los demás cuadros) ---
    dato = calcular_dato(temp_c, dbz)
    ruta_extra = carpeta_datos / "extra.js"
    extra = {}
    if ruta_extra.exists():
        m = re.search(r"=\s*(\{.*\})\s*;", ruta_extra.read_text(encoding="utf-8"), re.S)
        if m:
            extra = json.loads(m.group(1))
    extra[nombre_png_r] = dato
    ruta_extra.write_text("window.EXTRA = " + json.dumps(extra, indent=1, ensure_ascii=False) + ";\n",
                          encoding="utf-8")
    return dato


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--radar", type=Path, required=True, help="PNG del radar de Senamhi")
    ap.add_argument("--nc", type=Path, help="archivo .nc de GOES-19 (si no, se baja el más cercano)")
    ap.add_argument("--datos", type=Path, default=Path(__file__).parent / "datos",
                    help="carpeta de salida (por defecto: datos junto a este script)")
    ap.add_argument("--descargas", type=Path, default=Path(__file__).parent / "descargas")
    a = ap.parse_args()

    if a.nc:
        ruta_nc = a.nc
    else:
        ruta_nc = sx.descargar_cercano(hora_radar(a.radar.name), a.descargas)

    temp_c = leer_temperatura(ruta_nc)
    hora_s = sx._hora_de_nombre(Path(ruta_nc).name)
    dato = generar(a.radar, temp_c, Path(ruta_nc).name,
                   hora_s.isoformat() if hora_s else None, a.datos)
    print("Listo. Dato:", json.dumps(dato, ensure_ascii=False))
    print("Ahora ejecuta:  py construir_indice.py")


if __name__ == "__main__":
    sys.exit(main())
