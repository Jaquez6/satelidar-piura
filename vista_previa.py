"""
Arma la imagen que sale al compartir el enlace (WhatsApp, Facebook, etc.): datos/previa.jpg

Junta el último cuadro de radar y satélite, acercado a Piura, con el logo, el nombre y la
fecha y hora. La hora va grande a propósito: en un chat la imagen queda fija aunque pase el tiempo.
"""
import io
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

import paquetes
import procesar_cuadro as pc

RAIZ = Path(__file__).parent
ANCHO, ALTO = 1200, 630                       # medida que usan WhatsApp y Facebook
OESTE, NORTE, PX_GRADO = -82.55, -4.02, 330   # esquina de arriba a la izquierda y acercamiento
LIMA = timezone(timedelta(hours=-5))
DIAS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]
MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "set", "oct", "nov", "dic"]
CIUDADES = [("Piura", -5.1945, -80.6328, "d"), ("Sullana", -4.9039, -80.6853, "d"),
            ("Talara", -4.5772, -81.2719, "d"), ("Paita", -5.0892, -81.1144, "i"),
            ("Sechura", -5.5569, -80.8222, "d"), ("Chulucanas", -5.0956, -80.1625, "d"),
            ("Ayabaca", -4.6403, -79.7153, "d"), ("Huancabamba", -5.2383, -79.4506, "d")]


def _letra(tam):
    return ImageFont.truetype(str(RAIZ / "fuentes" / "Roboto-Bold.ttf"), tam)


def _punto(lat, lon):
    return (lon - OESTE) * PX_GRADO, (NORTE - lat) * PX_GRADO


def _recorte(contenido, lim, filtro):
    """La parte de una capa que entra en la vista, ya al tamaño final."""
    im = Image.open(io.BytesIO(contenido)).convert("RGBA")
    kx = im.width / (lim["este"] - lim["oeste"])
    ky = im.height / (lim["norte"] - lim["sur"])
    x, y = (OESTE - lim["oeste"]) * kx, (lim["norte"] - NORTE) * ky
    caja = (x, y, x + ANCHO / PX_GRADO * kx, y + ALTO / PX_GRADO * ky)
    return im.resize((ANCHO, ALTO), filtro, box=caja)


def _logo(d, x, y, celda):
    colores = {"V": (140, 230, 60), "A": (255, 224, 0), "N": (255, 140, 0)}
    for j, fila in enumerate(["..V..", ".VVV.", "VAAAV", "VANAV", "VAAAV", ".VVV."]):
        for i, c in enumerate(fila):
            if c in colores:
                a, b = x + i * (celda + 1), y + j * (celda + 1)
                d.rectangle((a, b, a + celda - 1, b + celda - 1), fill=colores[c])


def _hora(utc):
    t = datetime.fromisoformat(utc).astimezone(LIMA)
    return (f"{t.hour % 12 or 12}:{t.minute:02d} {'a' if t.hour < 12 else 'p'}. m.",
            f"{DIAS[t.weekday()]} {t.day} {MESES[t.month - 1]}")


def dibujar(radar, radar_lim, sat, sat_lim, radar_utc):
    """radar y sat: contenido de las imágenes (sat puede ser None) -> imagen de Pillow."""
    im = Image.new("RGBA", (ANCHO, ALTO), (14, 18, 26, 255))
    if sat:
        im.alpha_composite(_recorte(sat, sat_lim, Image.Resampling.BICUBIC))
    lluvia = io.BytesIO()
    pc.lluvia_grande(pc.clases_de(Image.open(io.BytesIO(radar)).convert("RGBA"))).save(lluvia, "PNG", compress_level=1)
    im.alpha_composite(_recorte(lluvia.getvalue(), radar_lim, Image.Resampling.BICUBIC))

    d = ImageDraw.Draw(im)
    texto = (RAIZ / "web" / "datos" / "limites.js").read_text(encoding="utf-8")
    limites = json.loads(texto[texto.index("=") + 1:].strip().rstrip(";"))
    for tipo, color, grosor in (("dep", (195, 204, 216), 1), ("pais", (255, 255, 255), 2)):
        for linea in limites[tipo]:                    # filo oscuro: así se lee también sobre nubes blancas
            d.line([_punto(*p) for p in linea], fill=(11, 15, 20), width=grosor + 3)
        for linea in limites[tipo]:
            d.line([_punto(*p) for p in linea], fill=color, width=grosor)

    for nombre, lat, lon, lado in CIUDADES:
        x, y = _punto(lat, lon)
        letra = _letra(30 if nombre in ("Piura", "Sullana") else 22)
        d.ellipse((x - 5, y - 5, x + 5, y + 5), fill="white", outline=(11, 15, 20), width=2)
        d.text((x + (11 if lado == "d" else -11), y), nombre, font=letra, fill="white",
               anchor="lm" if lado == "d" else "rm", stroke_width=3, stroke_fill=(11, 15, 20))

    # Recuadro con el nombre y la hora, sobre el mar
    hora, dia = _hora(radar_utc)
    capa = Image.new("RGBA", im.size)
    ImageDraw.Draw(capa).rounded_rectangle((24, 24, 374, 262), 18, fill=(16, 21, 28, 225))
    im.alpha_composite(capa)
    d = ImageDraw.Draw(im)
    _logo(d, 46, 46, 10)
    d.text((116, 78), "lluvia.pe", font=_letra(52), fill="white", anchor="lm")
    d.text((46, 166), hora, font=_letra(60), fill=(255, 224, 0), anchor="lm")
    d.text((46, 222), dia, font=_letra(32), fill=(232, 237, 243), anchor="lm")

    pie = "Radar de Senamhi y satélite GOES-19 · No es un aviso oficial"
    d.text((28, ALTO - 26), pie, font=_letra(20), fill=(200, 210, 222), anchor="lm",
           stroke_width=3, stroke_fill=(11, 15, 20))
    return im.convert("RGB")


def actualizar(datos, log=print):
    cuadros = paquetes._leer_js(datos / "index.js") or []
    if not cuadros:
        return
    c = max(cuadros, key=lambda q: q["radar_utc"])
    capas = paquetes._contenidos([c["radar"]] + ([c["sat"]] if c.get("sat") else []), datos)
    im = dibujar(capas[c["radar"]], c["radar_limites"], capas.get(c.get("sat")), c.get("sat_limites"),
                 c["radar_utc"])
    destino = datos / "previa.jpg"
    im.save(destino, "JPEG", quality=82, optimize=True)
    log(f"Vista previa lista ({destino.stat().st_size // 1024} KB).")
