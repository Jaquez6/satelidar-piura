"""
Satélite GOES-19 (canal 13, infrarrojo limpio) -> capa PNG recortada a Piura.

Lee un archivo netCDF de GOES-19 (producto ABI-L2-CMIPF, banda C13), remuestrea
la ventana de Piura a una grilla regular lat/lon y la pinta con la paleta oficial
de Senamhi para "Infrarrojo (Banda Limpia)" (temperatura de brillo en °C).

Dos formas de uso:

  1) Con un archivo ya descargado:
       python satelite_extract.py --archivo OR_ABI-L2-CMIPF-M6C13_G19_s....nc

  2) Descargando el cuadro más cercano a una hora UTC (hora GMT, la misma
     que usan los nombres de las imágenes del radar):
       python satelite_extract.py --hora 2026-12-08T00:50

Opciones útiles:
  --solo-frio -30   deja transparente todo lo más cálido que -30 °C
                    (queda solo el tope de nubes frías, para ponerlo sobre un mapa)
  --salida carpeta  carpeta donde se guardan los resultados (por defecto: salida)

Requiere: numpy, Pillow, netCDF4
"""
import argparse
import json
import math
import os
import re
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
from netCDF4 import Dataset
from PIL import Image

from radares import ACTUAL

# --- Ventana: la misma que cubre el radar (radares.py) ------------------------
OESTE, ESTE, SUR, NORTE = ACTUAL.ventana
PASO_GRADOS = 0.01          # ~1.1 km por píxel de salida (el satélite es de 2 km)

BUCKET = "noaa-goes19"
PRODUCTO = "ABI-L2-CMIPF"   # imágenes de nubes y humedad, disco completo
BANDA = "C13"

# Paleta oficial de Senamhi (GOES-19 "Infrarrojo (Banda Limpia)").
# Tomada píxel por píxel de la barra de colores de su visor: una entrada cada
# 0.25 °C desde -90 °C hasta +50 °C, con sus cortes duros en -80, -70, -55, -35
# y -10 °C. Cada color son 6 caracteres hexadecimales (RRGGBB).
PALETA_T0, PALETA_PASO = -90.0, 0.25
PALETA_HEX = (
    "5a28a95a28a96523af6120b26828bc6c26b86f23bb7024bc7526c07d28c37f27c38026c3822bc8872ecc8b2ecb8c2aca"
    "912ecf9933d29a33d59c31d2a033d4a535d5a635dba536daa936dbb63ae3b83be3b83be2be41e8c33ee9c23fe9c23fe9"
    "cf44f1d143f1d541f1d642f2da43f4e049fadf47f8e046f8e32c85cb0401d00008c50200c90908d00e0acd100ecc1010"
    "cc1011d61c20d51d20d51f21d31e20dc2a2adb2c2ad82b2ae33635e23938e13939df3839e54341e34443e04645e24546"
    "e74b4aee5452ec5451ea5551f05a57f26260f26261f16263f56767fa6d6ef86e70f67073f47073fe7d7efe7d7efc7d81"
    "1900a20806c10002c30200cc000bce000cd5000ece000ecd0012cc031ad1011cd0001acf0120d20228d6002ad60029d5"
    "032ed80237d90337d90238d8033bda0344e00146df0144dd0046dd0252e50152e40251e3015ee2035ee2025fe0025fe0"
    "0269e6046be9016ce6016ce60170e60478ea0179e90079e9027fe90384ef0287ec008aec008eee0096f60097f50097f4"
    "0098f302a4fa00a5fa03a4f500a5f302b3f900b2f902b2f900c1f704befe00c2fc01c0ff007f4a06820b067f0b07810c"
    "08880c0c900e09930906950a079e0a02ad0203ac0305aa0605b20309bf050bbe0807c10305c4010dd3070ad20403d406"
    "07d2041adc0f18e20e1ae00d35eb193ee8163bea153de9144be9155ff22261ee1e60ee1e71ec2085f72f87f62b85f629"
    "8df52aabfe31aafc2badfd36bef848fdfc6ffdfd6efefe6afefe67f5f85af5f856f5f855eef242eef33beef13eeef03e"
    "e9ed28e8ec24e8eb25e9eb25e8e91de1e413e3e50ce2e60edfe20bdbdb03dbdb02dadb02d9d804cecd00cece00ccce02"
    "cdce06bec000bfc101bfc004bfc106b1b200b1b100b1b100a7a907a5a404a4a802a2a301edcf4ff7c957ffc75bffc65b"
    "ffc455fec14fffc14dffc04bfebf45fabd3bfdbb37febb39fcb838fab52dfcb42ffdb431fdb32ef9af23faaf21ffb022"
    "fca818fcaa15fca812fda911fea507fda304fea501fea302fba105f49901f49800f49802f49706ed8f03ed8e08eb930a"
    "eb8f0fe28616e18511e5860de38213da7914da7913da7911dc7a16d37013d47118d36f19cc6717cb661bca651bca651a"
    "c15e16bf5e1abe5f1bbd5e1cb95e1db55818b45b16b45a16b25a1bad541aac5618aa5518a7561aa151179f4f179e5019"
    "9e511a964a11944b13934b14934c158a44108a45128a4416833f117f3d0f804011813e13773a0f713c0e723a10743a10"
    "6f381168360c65370c66360c64340b5b2f065b2f08592f09562f074e2a024c29024a29054c2a044123003d2400412400"
    "3d250883827e848183837f7e7f7f7f7d7d7d7e7e7e7f7f7f7d7d7d7c7c7c7c7c7c7c7c7c7b7b7b7b7b7b7b7b7b7b7b7b"
    "7b7b7b797979797979787878797979777777767676777777767676757575757575767676737373727272727272727272"
    "7070706f6f6f7070707070707070707070706f6f6f6f6f6f6e6e6e6e6e6e6e6e6e6c6c6c6c6c6c6b6b6b6a6a6a6b6b6b"
    "6a6a6a696969696969696969696969676767666666676767656565656565656565656565646464646464646464646464"
    "6363636262626262626262626262626060606060606060605f5f5f5e5e5e5e5e5e5e5e5e5e5e5e5c5c5c5c5c5c5c5c5c"
    "5c5c5c5858585b5b5b5a5a5a585858575757575757575757565656565656565656565656555555545454535353545454"
    "5454545252525252525252525151515050504f4f4f5050505050504d4d4d4d4d4d4d4d4d4b4b4b4a4a4a4949494a4a4a"
    "494949484848484848484848484848464646464646464646454545444444434343434343424242404040404040404040"
    "3f3f3f3c3c3c3c3c3c3d3d3d3d3d3d3939393a3a3a3a3a3a393939393939393939393939363636373737363636373737"
    "3535353333333232323232323232322f2f2f3030303030302f2f2f2d2d2d2e2e2e2e2e2e2e2e2e2a2a2a2a2a2a2b2b2b"
    "292929272727282828282828282828272727272727272727252525242424242424242424232323212121222222222222"
    "2121211e1e1e1e1e1e1e1e1e1e1e1e1c1c1c1d1d1d1d1d1d1d1d1d1b1b1b1b1b1b1b1b1b1a1a1a1919191919191a1a1a"
    "1818181717171717171717171616161414141414141414141414141212121313131313131313130f0f0f0f0f0f101010"
    "0f0f0f0e0e0e0e0e0e0e0e0e0e0e0e0d0d0d0d0d0d0d0d0d0b0b0b0a0a0a0a0a0a0a0a0a090909080808080808080808"
    "070707060606060606060606050505020202020202030303020202010101010101010101000000000000000000000000"
    "000000"
)
_PALETA = np.array(
    [[int(PALETA_HEX[i:i+2], 16), int(PALETA_HEX[i+2:i+4], 16), int(PALETA_HEX[i+4:i+6], 16)]
     for i in range(0, len(PALETA_HEX), 6)], dtype=np.uint8)


# --- Descarga ----------------------------------------------------------------
def _hora_de_nombre(clave):
    """OR_ABI-...-M6C13_G19_s20263420050203_e..._c....nc -> datetime UTC."""
    m = re.search(r"_s(\d{4})(\d{3})(\d{2})(\d{2})(\d{2})", clave)
    if not m:
        return None
    a, doy, h, mi, s = map(int, m.groups())
    return datetime(a, 1, 1, tzinfo=timezone.utc) + timedelta(
        days=doy - 1, hours=h, minutes=mi, seconds=s
    )


def _listar(prefijo):
    url = (f"https://{BUCKET}.s3.amazonaws.com/?list-type=2&prefix="
           + urllib.parse.quote(prefijo))
    with urllib.request.urlopen(url, timeout=60) as r:
        raiz = ET.fromstring(r.read())
    ns = {"s3": "http://s3.amazonaws.com/doc/2006-03-01/"}
    return [k.text for k in raiz.findall(".//s3:Contents/s3:Key", ns)]


def una_vez(destino, bajar, paciencia=40):
    """Baja un archivo una sola vez aunque varios procesos lo necesiten (todos.py corre un proceso por radar).

    El primero que llega lo baja y los demás lo esperan. Si ese se cae o tarda más de la cuenta, cada uno lo baja por su lado:
    así un radar con problemas no detiene a los otros. bajar(ruta) debe escribir en la ruta que recibe.
    """
    if destino.exists():
        return
    aviso, limite = destino.with_name(destino.name + ".bajando"), time.time() + paciencia
    try:
        os.close(os.open(aviso, os.O_CREAT | os.O_EXCL))
        mio = True
    except FileExistsError:
        mio = False
        while aviso.exists() and not destino.exists() and time.time() < limite:
            time.sleep(0.1)
    try:
        if not destino.exists():
            tmp = destino.with_name(f"{destino.name}.{os.getpid()}")
            bajar(tmp)
            os.replace(tmp, destino)      # aparece completo o no aparece
    finally:
        if mio:
            aviso.unlink(missing_ok=True)


def prefijo_de(hora):
    """Carpeta de NOAA con los archivos de esa hora."""
    return f"{PRODUCTO}/{hora.year}/{hora.timetuple().tm_yday:03d}/{hora.hour:02d}/"


def es_del_canal(clave):
    return f"{BANDA}_G19" in clave and clave.endswith(".nc")


def bajar_clave(clave, carpeta):
    carpeta.mkdir(parents=True, exist_ok=True)
    destino = carpeta / Path(clave).name
    una_vez(destino, lambda tmp: urllib.request.urlretrieve(f"https://{BUCKET}.s3.amazonaws.com/{clave}", tmp))
    return destino


def descargar_cercano(hora_utc, carpeta):
    """Baja el archivo C13 de disco completo cuya hora de inicio esté más cerca."""
    claves = []
    for delta in (-1, 0, 1):   # la hora pedida y sus vecinas
        claves += _listar(prefijo_de(hora_utc + timedelta(hours=delta)))
    claves = [k for k in claves if es_del_canal(k)]
    if not claves:
        raise RuntimeError("No encontré archivos GOES-19 C13 para esa hora.")
    mejor = min(claves, key=lambda k: abs(_hora_de_nombre(k) - hora_utc))
    return bajar_clave(mejor, carpeta)


# --- Geometría GOES (fórmulas de la guía oficial PUG) ------------------------
def lonlat_a_scan(lon, lat, proy):
    """lon/lat en grados -> ángulos de escaneo (x, y) en radianes."""
    r_eq = float(proy.semi_major_axis)
    r_pol = float(proy.semi_minor_axis)
    H = float(proy.perspective_point_height) + r_eq
    lam0 = math.radians(float(proy.longitude_of_projection_origin))
    e2 = (r_eq**2 - r_pol**2) / r_eq**2
    lam, phi = np.radians(lon), np.radians(lat)
    phi_c = np.arctan((r_pol**2 / r_eq**2) * np.tan(phi))
    r_c = r_pol / np.sqrt(1.0 - e2 * np.cos(phi_c) ** 2)
    sx = H - r_c * np.cos(phi_c) * np.cos(lam - lam0)
    sy = -r_c * np.cos(phi_c) * np.sin(lam - lam0)
    sz = r_c * np.sin(phi_c)
    y = np.arctan(sz / sx)
    x = np.arcsin(-sy / np.sqrt(sx**2 + sy**2 + sz**2))
    return x, y


def colorear(temp_c):
    """Temperaturas (°C) -> RGB uint8 con la paleta de Senamhi (sin mezclar los cortes)."""
    idx = np.rint((np.asarray(temp_c) - PALETA_T0) / PALETA_PASO).astype(int)
    return _PALETA[np.clip(idx, 0, len(_PALETA) - 1)]


# --- Proceso principal -------------------------------------------------------
def procesar(ruta_nc, solo_frio=None):
    lons = np.arange(OESTE + PASO_GRADOS / 2, ESTE, PASO_GRADOS)
    lats = np.arange(NORTE - PASO_GRADOS / 2, SUR, -PASO_GRADOS)   # norte -> sur
    LON, LAT = np.meshgrid(lons, lats)

    with Dataset(ruta_nc) as ds:
        proy = ds["goes_imager_projection"]
        xt, yt = lonlat_a_scan(LON, LAT, proy)

        x_arr = np.ma.filled(ds["x"][:], np.nan).astype(np.float64)
        y_arr = np.ma.filled(ds["y"][:], np.nan).astype(np.float64)

        # Ventana de la imagen que realmente necesitamos (más 3 píxeles de margen)
        ix = np.where((x_arr >= xt.min()) & (x_arr <= xt.max()))[0]
        iy = np.where((y_arr >= yt.min()) & (y_arr <= yt.max()))[0]
        if len(ix) < 2 or len(iy) < 2:
            raise RuntimeError("El archivo no cubre la ventana del radar.")
        i0, i1 = max(ix.min() - 3, 0), min(ix.max() + 4, len(x_arr))
        j0, j1 = max(iy.min() - 3, 0), min(iy.max() + 4, len(y_arr))

        cmi = ds["CMI"][j0:j1, i0:i1]                  # K (netCDF4 aplica scale/offset)
        cmi = np.ma.filled(cmi.astype(np.float32), np.nan)
        x_sub, y_sub = x_arr[i0:i1], y_arr[j0:j1]
        nombre_origen = Path(ruta_nc).name

    temp_c = cmi - 273.15

    # Índices fraccionarios dentro de la ventana
    fx = np.interp(xt, x_sub, np.arange(len(x_sub)))
    fy = np.interp(yt, y_sub[::-1], np.arange(len(y_sub))[::-1])

    # Interpolación bilineal
    x0 = np.clip(np.floor(fx).astype(int), 0, len(x_sub) - 2)
    y0 = np.clip(np.floor(fy).astype(int), 0, len(y_sub) - 2)
    dx, dy = fx - x0, fy - y0
    t = (temp_c[y0, x0] * (1 - dx) * (1 - dy) + temp_c[y0, x0 + 1] * dx * (1 - dy)
         + temp_c[y0 + 1, x0] * (1 - dx) * dy + temp_c[y0 + 1, x0 + 1] * dx * dy)

    rgb = colorear(np.nan_to_num(t, nan=50.0))
    alfa = np.where(np.isnan(t), 0, 255).astype(np.uint8)
    if solo_frio is not None:
        alfa = np.where(t <= solo_frio, alfa, 0).astype(np.uint8)
    rgba = np.dstack([rgb, alfa])

    hora = _hora_de_nombre(nombre_origen)
    meta = {
        "satelite": "GOES-19",
        "banda": "C13 (10.33 µm, infrarrojo limpio)",
        "hora_inicio_barrido_utc": hora.isoformat() if hora else None,
        "limites": {"oeste": OESTE, "este": ESTE, "sur": SUR, "norte": NORTE},
        "tamano_px": [int(rgba.shape[1]), int(rgba.shape[0])],
        "paso_grados": PASO_GRADOS,
        "temp_min_c": float(np.nanmin(t)),
        "temp_max_c": float(np.nanmax(t)),
        "solo_frio_c": solo_frio,
        "archivo_origen": nombre_origen,
    }
    return rgba, meta


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--archivo", type=Path, help="archivo .nc de GOES-19 ya descargado")
    g.add_argument("--hora", help="hora UTC (GMT), ej. 2026-12-08T00:50")
    ap.add_argument("--salida", type=Path, default=Path("salida"))
    ap.add_argument("--descargas", type=Path, default=Path("descargas"))
    ap.add_argument("--solo-frio", type=float, default=None, metavar="GRADOS_C")
    a = ap.parse_args()

    if a.archivo:
        ruta = a.archivo
    else:
        hora = datetime.fromisoformat(a.hora).replace(tzinfo=timezone.utc)
        ruta = descargar_cercano(hora, a.descargas)

    rgba, meta = procesar(ruta, a.solo_frio)
    a.salida.mkdir(parents=True, exist_ok=True)
    base = Path(ruta).stem
    Image.fromarray(rgba, "RGBA").save(a.salida / f"{base}_sat.png")
    (a.salida / f"{base}_sat.json").write_text(
        json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(meta, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    sys.exit(main())
