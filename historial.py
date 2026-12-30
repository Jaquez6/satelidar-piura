"""
Guarda para siempre todo lo que hace falta para volver a ver un día pasado, en archivo/historial/ de R2.
La página solo tiene las últimas 6 horas, y los mm de las estaciones, las últimas 96: lo demás se perdería.

  archivo/historial/AAAA-MM-DD/HH.json          cuadros, datos extra, rayos y movimiento de esa hora
  archivo/historial/AAAA-MM-DD/azul-HH.bin      radar y nubes de esa hora, el mismo paquete que usa la página
  archivo/historial/AAAA-MM-DD/gris-HH.bin      nubes en blanco y negro
  archivo/historial/AAAA-MM-DD/senamhi-HH.bin   nubes con colores Senamhi
  archivo/historial/AAAA-MM-DD/mm.json          mm y temperatura por hora de cada estación, y total oficial

Todo eso es privado. La página ve solo una copia de las últimas 24 horas en datos/pasado/, con los mismos nombres; lo más viejo se borra de ahí.

Fechas y horas en UTC (Perú + 5). Cada hora se guarda una sola vez, cuando ya cerró. Los mm se completan durante 4 días,
porque Senamhi a veces publica tarde. El formato de los paquetes está en paquetes.py; el de los mm, en worker/estaciones.js.
"""
import json
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from botocore.exceptions import ClientError

import r2_sync
from paquetes import _leer_js

CARPETA = r2_sync.ARCHIVO + "historial/"
PUBLICA = r2_sync.PREFIJO + "pasado/"
A_LA_VISTA = timedelta(hours=25)      # lo que muestra la línea de la página (24 horas) y un poco más, para quien la tiene abierta
CERRADA = timedelta(minutes=30)       # espera tras terminar la hora: llegan el último cuadro, sus nubes y sus rayos
COMPACTO = {"separators": (",", ":"), "ensure_ascii": False}


def _leer(s3, clave):
    """El JSON guardado, o None si no existe. Cualquier otra falla se lanza: así nunca se pisa algo que no se pudo leer."""
    try:
        return json.loads(s3.get_object(Bucket=r2_sync._bucket(), Key=clave)["Body"].read())
    except ClientError as e:
        if e.response["Error"]["Code"] in ("NoSuchKey", "404"):
            return None
        raise


def _existe(s3, clave):
    try:
        s3.head_object(Bucket=r2_sync._bucket(), Key=clave)
        return True
    except ClientError as e:
        if e.response["Error"]["Code"] in ("NoSuchKey", "NotFound", "404"):
            return False
        raise


def _escribir(s3, clave, valor):
    s3.put_object(Bucket=r2_sync._bucket(), Key=clave, Body=json.dumps(valor, **COMPACTO).encode(),
                  ContentType="application/json; charset=utf-8", CacheControl="public, max-age=3600")


def _guardar_hora(s3, hora, estado, sin=()):
    """Copia los paquetes de esa hora y, al final, su JSON: si el JSON está, la hora quedó completa."""
    carpeta, hh, clave = f"{CARPETA}{hora:%Y-%m-%d}/", f"{hora:%H}", f"{hora:%Y%m%d%H}"
    for tipo, horas in estado["PAQUETES"].items():
        if clave in horas:
            s3.copy_object(Bucket=r2_sync._bucket(), Key=f"{carpeta}{tipo}-{hh}.bin",
                           CopySource={"Bucket": r2_sync._bucket(), "Key": horas[clave]})
    cuadros = [c for c in estado["CUADROS"] if datetime.fromisoformat(c["radar_utc"]).strftime("%Y%m%d%H") == clave]
    momentos, nombres = {c["radar_utc"] for c in cuadros}, {c["radar"].rsplit("/", 1)[1] for c in cuadros}

    def de_la_hora(m):          # crecio y quietas llevan dentro otra tabla por cuadro; "regla" y otros valores sueltos se copian
        return {k: de_la_hora(v) if isinstance(v, dict) else v for k, v in m.items() if k in momentos or not k.startswith("20")}

    ini = hora.timestamp()
    _escribir(s3, f"{carpeta}{hh}.json", {
        "cuadros": cuadros,
        "extra": {k: v for k, v in estado["EXTRA"].items() if k in nombres},
        "rayos": [r for r in estado["RAYOS"].get("lista", []) if ini <= r[0] < ini + 3600],
        "movimiento": de_la_hora(estado["MOVIMIENTO"]),
        # Lo de la UDEP no se guarda: su permiso es solo para mostrarlo durante el corte
        **({"sin_radar": [{k: v for k, v in s.items() if k != "udep"} for s in sin]} if sin else {})})


def juntar_mm(guardado, nuevo, dia):
    """Une lo que ya estaba guardado de ese día (días desde 1970, UTC) con la ventana actual. Un vacío nunca borra un dato."""
    estaciones = {e["c"]: e for e in (guardado or {}).get("estaciones", [])}
    for e in nuevo["estaciones"]:
        previa = estaciones.get(e["c"], {})
        fila = {k: e[k] for k in ("c", "n", "d", "la", "lo")}
        for campo, desde in (("v", nuevo["desde"]), ("h", nuevo["desdeT"])):
            viejos, lista = previa.get(campo) or [None] * 24, e.get(campo) or []
            fila[campo] = []
            for i in range(24):
                j = dia * 24 + i - desde
                valor = lista[j] if 0 <= j < len(lista) else None
                fila[campo].append(viejos[i] if valor is None else valor)
        if previa or any(x is not None for x in fila["v"] + fila["h"]):
            estaciones[e["c"]] = fila
    oficial = dict((guardado or {}).get("oficial", {}))
    oficial.update({k: v for k, v in (nuevo.get("oficial") or {}).items() if int(k) // 24 == dia})
    junto = {"desde": dia * 24, "oficial": oficial, "estaciones": list(estaciones.values())}
    manuales = dict((guardado or {}).get("manuales", {}))       # estaciones que solo tienen lectura manual
    manuales.update({k: v for k, v in (nuevo.get("manuales") or {}).items() if int(k) // 24 == dia})
    if manuales:
        junto["manuales"] = manuales
    return junto


def _guardar_mm(s3):
    nuevo = _leer(s3, r2_sync.PREFIJO + "lluvia.json")
    if not nuevo:
        return 0
    cambios = 0
    for dia in range(nuevo["desde"] // 24, (nuevo["desde"] + len(nuevo["estaciones"][0]["v"]) - 1) // 24 + 1):
        clave = f"{CARPETA}{datetime.fromtimestamp(dia * 86400, timezone.utc):%Y-%m-%d}/mm.json"
        guardado = _leer(s3, clave)
        junto = juntar_mm(guardado, nuevo, dia)
        if junto["estaciones"] and junto != guardado:
            _escribir(s3, clave, junto)
            cambios += 1
    return cambios


def _publicar(s3, ahora):
    """Deja en datos/pasado/ solo las horas que la página puede mostrar. Devuelve (copiados, borrados)."""
    desde = ahora - A_LA_VISTA
    hay = set()
    for dia in {desde.date(), ahora.date()}:
        for clave in r2_sync._listar(s3, f"{CARPETA}{dia:%Y-%m-%d}/"):
            m = re.search(r"(\d{4}-\d\d-\d\d)/(?:\w+-)?(\d\d)\.(?:json|bin)$", clave)
            if m and datetime.fromisoformat(f"{m.group(1)}T{m.group(2)}:59:59+00:00") >= desde:
                hay.add(clave[len(CARPETA):])
    puestos = {k[len(PUBLICA):] for k in r2_sync._listar(s3, PUBLICA)}

    def copia(k):
        s3.copy_object(Bucket=r2_sync._bucket(), Key=PUBLICA + k, CopySource={"Bucket": r2_sync._bucket(), "Key": CARPETA + k})

    faltan, sobran = hay - puestos, [PUBLICA + k for k in puestos - hay]
    with ThreadPoolExecutor(8) as hilos:             # primero los paquetes: el JSON de una hora nunca apunta a algo que falta
        list(hilos.map(copia, [k for k in faltan if k.endswith(".bin")]))
        list(hilos.map(copia, [k for k in faltan if k.endswith(".json")]))
    for i in range(0, len(sobran), 1000):
        s3.delete_objects(Bucket=r2_sync._bucket(), Delete={"Objects": [{"Key": k} for k in sobran[i:i + 1000]], "Quiet": True})
    return len(faltan), len(sobran)


def actualizar(datos, ventana, log=print, ahora=None):
    """Va después de r2_sync.subir: copia dentro de R2 lo que ya está publicado."""
    ahora, s3 = ahora or datetime.now(timezone.utc), r2_sync._cliente()
    hora = (ahora - CERRADA).replace(minute=0, second=0, microsecond=0) - timedelta(hours=1)      # la última hora cerrada
    estado, guardadas = None, 0
    # Hacia atrás, mientras la hora siga entera en la ventana: así se recupera solo si el proceso estuvo caído un rato
    while hora >= ahora - ventana:
        # Si a esa hora le faltó el radar, se espera a que esté por salir de la ventana: Senamhi puede completarla después
        sin = [c for c in _leer_js(datos / "sin_radar.js") or [] if datetime.fromisoformat(c["utc"]).strftime("%Y%m%d%H") == f"{hora:%Y%m%d%H}"]
        alguno = any(re.sub(r"\D", "", c["radar_utc"])[:10] == f"{hora:%Y%m%d%H}" for c in _leer_js(datos / "index.js") or [])
        espera = (sin or not alguno) and hora - timedelta(hours=1) >= ahora - ventana
        if not espera and not _existe(s3, f"{CARPETA}{hora:%Y-%m-%d}/{hora:%H}.json"):
            estado = estado or {k: _leer_js(datos / f) or {} for k, f in (
                ("CUADROS", "index.js"), ("EXTRA", "extra.js"), ("RAYOS", "rayos.js"), ("MOVIMIENTO", "movimiento.js"))}
            if "PAQUETES" not in estado:
                texto = (datos / "estado.js").read_text(encoding="utf-8")
                estado["PAQUETES"] = json.loads(texto.split("window.PAQUETES=", 1)[1].split(";\n", 1)[0])
            _guardar_hora(s3, hora, estado, sin)
            guardadas += 1
        hora -= timedelta(hours=1)
    antes = ahora - timedelta(hours=12)              # si falta una hora de hace rato, la copia pública está incompleta
    if guardadas or not _existe(s3, f"{PUBLICA}{antes:%Y-%m-%d/%H}.json"):      # una vez por hora
        mm, (copiados, borrados) = _guardar_mm(s3), _publicar(s3, ahora)
        log(f"Historial: {guardadas} horas guardadas, mm de {mm} días al día. A la vista: {copiados} archivos copiados y {borrados} borrados.")
    return guardadas
