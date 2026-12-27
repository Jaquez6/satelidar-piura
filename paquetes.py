"""
Junta los cuadros en paquetes por hora, para que una visita haga pocos pedidos.

Sin esto, ver la animación completa pide más de 100 imágenes sueltas. Con esto:
  datos/estado.js              índice, datos extra, rayos y lista de paquetes, todo en un archivo
  datos/paq/azul-HORA-X.bin    radar y satélite azul de esa hora
  datos/paq/gris-HORA-X.bin    satélite en blanco y negro   (solo se pide si alguien lo elige)
  datos/paq/senamhi-HORA-X.bin satélite con colores Senamhi (igual)

Las imágenes van en WebP, que pesa bastante menos: el radar sin ninguna pérdida y el satélite con
una pérdida que no se nota. Los PNG sueltos siguen existiendo: si un paquete falla, la página los usa.

Formato del paquete: 4 bytes con el largo del índice, el índice en JSON [[archivo, inicio, largo], ...]
y después las imágenes, una tras otra.
"""
import hashlib
import io
import json
import re
from concurrent.futures import ThreadPoolExecutor

from PIL import Image

import procesar_cuadro as pc
import r2_sync

TIPOS = {"azul": "_sat.png", "gris": "_sat_gris.png", "senamhi": "_sat_senamhi.png"}


def _leer_js(ruta):
    """window.ALGO = {...};  ->  el valor (None si el archivo no existe)."""
    if not ruta.exists():
        return None
    texto = ruta.read_text(encoding="utf-8")
    return json.loads(texto[texto.index("=") + 1:].strip().rstrip(";"))


def _modo(nombre):
    if nombre.startswith(r2_sync.PREFIJO + "radar/"):
        return "lluvia"
    return "gris" if nombre.endswith("_sat_gris.png") else "senamhi" if nombre.endswith("_sat_senamhi.png") else "azul"


def _webp(contenido, modo, dbz=None):
    salida = io.BytesIO()
    im = pc.repintar(Image.open(io.BytesIO(contenido)), modo, dbz)      # lo publicado con un aspecto anterior
    if modo == "lluvia":
        im.save(salida, "WEBP", lossless=True, quality=60, method=4)
    else:
        im.save(salida, "WEBP", quality=80, method=4)
    return salida.getvalue()


def _niveles(s3, nombre):
    """Los niveles del radar de un cuadro ya publicado, guardados en archivo/dbz (None si no están)."""
    m = re.search(r"([^/]*_(\d{4})(\d{2})(\d{2})-\d{4}_[^/]*)_lluvia\.png$", nombre)
    try:
        clave = f"{r2_sync.ARCHIVO}dbz/{m[2]}-{m[3]}-{m[4]}/{m[1]}_dbz.png"
        return io.BytesIO(s3.get_object(Bucket=r2_sync._bucket(), Key=clave)["Body"].read())
    except Exception:                                       # noqa: BLE001
        return None


def _contenidos(archivos, datos):
    """Nombre -> bytes. Las imágenes viejas no están en el disco (archivo vacío): se piden a R2."""
    s3 = r2_sync._cliente() if r2_sync.configurado() else None

    def leer(nombre):                                   # nombre: "datos/radar/..."
        f = datos / nombre[len(r2_sync.PREFIJO):]
        if f.exists() and f.stat().st_size:
            crudo = f.read_bytes()
        elif s3:
            crudo = s3.get_object(Bucket=r2_sync._bucket(), Key=nombre)["Body"].read()
        else:
            raise FileNotFoundError(nombre)
        dbz = None
        if s3 and _modo(nombre) == "lluvia" and Image.open(io.BytesIO(crudo)).info.get("estilo") != pc.ESTILO:
            dbz = _niveles(s3, nombre)
        return _webp(crudo, _modo(nombre), dbz)

    with ThreadPoolExecutor(r2_sync.HILOS) as hilos:
        return dict(zip(archivos, hilos.map(leer, archivos)))


def actualizar(datos, log=print):
    cuadros = _leer_js(datos / "index.js") or []
    solos = _leer_js(datos / "sin_radar.js") or []             # momentos con nubes y sin radar (sin_radar.py)
    carpeta = datos / "paq"
    carpeta.mkdir(parents=True, exist_ok=True)
    existentes = {f.name for f in carpeta.glob("*.bin")}

    # Qué archivos lleva cada paquete
    contenido = {}
    for c in cuadros + solos:
        hora = re.sub(r"\D", "", c.get("radar_utc") or c["utc"])[:10]            # AAAAMMDDHH, en UTC
        for tipo, sufijo in TIPOS.items():
            lista = contenido.setdefault((tipo, hora), [])
            nuevos = [c["radar"]] if tipo == "azul" and "radar" in c else []
            if c.get("sat"):
                nuevos.append(c["sat"].replace("_sat.png", sufijo))
            lista += [n for n in nuevos if n not in lista]
    primera = min((h for _, h in contenido), default="")

    indice, faltan = {t: {} for t in TIPOS}, {}
    for (tipo, hora), lista in contenido.items():
        if not lista:
            continue
        huella = f"e{pc.ESTILO}" + hashlib.md5("\n".join(lista).encode()).hexdigest()[:8]   # si cambia el aspecto, se rearma
        nombre = f"{tipo}-{hora}-{huella}.bin"
        if hora == primera:                                      # la hora más vieja solo pierde cuadros:
            previo = [e for e in existentes if e.startswith(f"{tipo}-{hora}-e{pc.ESTILO}")]
            nombre = previo[0] if previo else nombre             # sirve el paquete que ya estaba
        indice[tipo][hora] = r2_sync.PREFIJO + "paq/" + nombre
        if nombre not in existentes:
            faltan[nombre] = lista

    imagenes = _contenidos(sorted({a for lista in faltan.values() for a in lista}), datos) if faltan else {}
    for nombre, lista in faltan.items():
        tabla, cuerpo = [], b""
        for a in lista:
            tabla.append([a, len(cuerpo), len(imagenes[a])])
            cuerpo += imagenes[a]
        cabeza = json.dumps(tabla, separators=(",", ":")).encode()
        (carpeta / nombre).write_bytes(len(cabeza).to_bytes(4, "little") + cabeza + cuerpo)

    vigentes = {r.rsplit("/", 1)[1] for t in indice.values() for r in t.values()}
    for f in carpeta.glob("*.bin"):
        if f.name not in vigentes:
            f.unlink()

    compacto = {"separators": (",", ":"), "ensure_ascii": False}
    partes = {"CUADROS": cuadros, "SIN_RADAR": solos, "EXTRA": _leer_js(datos / "extra.js") or {}, "PAQUETES": indice}
    rayos = _leer_js(datos / "rayos.js")
    if rayos:
        partes["RAYOS"] = rayos
    partes["MOVIMIENTO"] = _leer_js(datos / "movimiento.js") or {}
    (datos / "estado.js").write_text(
        "".join(f"window.{k}={json.dumps(v, **compacto)};\n" for k, v in partes.items()), encoding="utf-8")
    log(f"Paquetes: {len(vigentes)} vigentes, {len(faltan)} armados en esta ejecución.")
