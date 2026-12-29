"""
Guarda para siempre todo lo que hace falta para volver a ver un día pasado, en archivo/historial/ de R2.
La página solo tiene las últimas 6 horas, y los mm de las estaciones, las últimas 96: lo demás se perdería.

  archivo/historial/AAAA-MM-DD/HH.json          cuadros, datos extra, rayos y movimiento de esa hora
  archivo/historial/AAAA-MM-DD/azul-HH.bin      radar y nubes de esa hora, el mismo paquete que usa la página
  archivo/historial/AAAA-MM-DD/gris-HH.bin      nubes en blanco y negro
  archivo/historial/AAAA-MM-DD/senamhi-HH.bin   nubes con colores Senamhi
  archivo/historial/AAAA-MM-DD/mm.json          mm y temperatura por hora de cada estación, y total oficial
  archivo/historial/dias.json                   qué días están guardados y dónde llovió más en cada uno

Todo eso es privado. La página ve solo una copia de los últimos 3 días en datos/pasado/, con los mismos nombres; lo más viejo se borra de ahí.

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
A_LA_VISTA = 3                        # días pasados que se pueden ver en la página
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


def _escribir(s3, clave, valor, dura=3600):
    s3.put_object(Bucket=r2_sync._bucket(), Key=clave, Body=json.dumps(valor, **COMPACTO).encode(),
                  ContentType="application/json; charset=utf-8", CacheControl=f"public, max-age={dura}")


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
        **({"sin_radar": sin} if sin else {})})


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


# ---------------------------------------------------------------- Lista de días
SIETE = 12                            # el día de lluvia va de 7 a. m. a 7 a. m. (12 UTC), como lo cuenta Senamhi
RECIENTES, PRIMERA_VEZ = 5, 60        # días que se vuelven a mirar cada hora, porque Senamhi corrige; y hasta dónde se busca si no hay lista
MINIMO_HORAS = 12                     # con menos horas de radar guardadas, ese día no se ofrece


def mas_lluvia(partes, h0, cuantos=3):
    """[[lugar, mm, 1 si es la lectura manual], ...] de un día, de mayor a menor, o None si no hay mediciones. partes: los mm.json de sus dos
    días UTC. Manda la lectura manual; la automática se usa solo si no le falta ninguna hora pegada a la lluvia, igual que en el mapa."""
    v, nombres, oficial, manuales = {}, {}, {}, []
    for p in filter(None, partes):
        oficial.update(p.get("oficial", {}).get(str(h0 + 24), {}))
        manuales += p.get("manuales", {}).get(str(h0 + 24), [])
        for e in p["estaciones"]:
            nombres[e["c"]] = e["n"]
            v.setdefault(e["c"], {}).update({p["desde"] + i: x for i, x in enumerate(e["v"])})
    r = [(m[1], m[4], 1) for m in manuales] + [(nombres[c], mm, 1) for c, mm in oficial.items() if c in nombres]
    for c, serie in v.items():
        if c in oficial:
            continue
        dia = [serie.get(h) for h in range(h0 + 1, h0 + 25)]          # cada dato lleva la hora en que termina
        if all(x is None for x in dia):
            continue
        if any(x is None and any(y for y in dia[max(0, i - 6):i + 2]) for i, x in enumerate(dia)):
            continue
        r.append((nombres[c], round(sum(x or 0 for x in dia), 1), 0))
    if not r:
        return None
    return [list(x) for x in sorted(r, key=lambda x: -x[1]) if x[1] > 0][:cuantos]


def _ultimo_dia(ahora):
    """Hora en que empezó el último día que ya terminó."""
    return int((ahora - CERRADA).timestamp() // 3600 - SIETE) // 24 * 24 + SIETE - 24


def _guardar_dias(s3, ahora):
    """Pone al día la lista y la devuelve."""
    guardada = _leer(s3, CARPETA + "dias.json")
    lista = {d["h"]: d for d in (guardada or {}).get("dias", [])}
    ultimo = _ultimo_dia(ahora)

    def carpeta(h):
        return f"{CARPETA}{datetime.fromtimestamp(h * 3600, timezone.utc):%Y-%m-%d}/"

    for h0 in range(ultimo, ultimo - 24 * (RECIENTES if lista else PRIMERA_VEZ), -24):
        claves = set(r2_sync._listar(s3, carpeta(h0))) | set(r2_sync._listar(s3, carpeta(h0 + 24)))
        horas = sum(f"{carpeta(h)}{h % 24:02d}.json" in claves for h in range(h0, h0 + 24))
        if horas < MINIMO_HORAS:
            continue
        dia = {"h": h0}
        lluvia = mas_lluvia([_leer(s3, carpeta(h) + "mm.json") for h in (h0, h0 + 24)], h0)
        if lluvia is not None:
            dia["l"] = lluvia
        lista[h0] = dia
    nueva = {"dias": [lista[h] for h in sorted(lista, reverse=True)]}
    if nueva["dias"] and nueva != guardada:
        _escribir(s3, CARPETA + "dias.json", nueva, 300)
    return nueva["dias"]


def _publicar(s3, dias, ahora):
    """Deja en datos/pasado/ solo lo que la página puede mostrar: los últimos días y lo que va del de hoy. Devuelve (copiados, borrados)."""
    desde = _ultimo_dia(ahora) - 24 * (A_LA_VISTA - 1)
    # Los mm van desde el día anterior, porque el mapa muestra también el total de "ayer"
    hay = {}
    for dia in range(desde // 24 - 1, int(ahora.timestamp()) // 86400 + 1):
        for clave, fecha in r2_sync._listar(s3, f"{CARPETA}{datetime.fromtimestamp(dia * 86400, timezone.utc):%Y-%m-%d}/").items():
            m = re.search(r"(\d\d)\.(json|bin)$", clave)
            if clave.endswith("/mm.json") or m and dia * 24 + int(m.group(1)) >= desde:
                hay[clave[len(CARPETA):]] = fecha
    puestos = r2_sync._listar(s3, PUBLICA)
    copiar = [k for k, fecha in hay.items() if PUBLICA + k not in puestos or puestos[PUBLICA + k] < fecha]

    def copia(k):
        s3.copy_object(Bucket=r2_sync._bucket(), Key=PUBLICA + k, CopySource={"Bucket": r2_sync._bucket(), "Key": CARPETA + k})

    with ThreadPoolExecutor(8) as hilos:             # primero los paquetes: el JSON de una hora nunca apunta a algo que falta
        list(hilos.map(copia, [k for k in copiar if k.endswith(".bin")]))
        list(hilos.map(copia, [k for k in copiar if not k.endswith(".bin")]))
    lista = {"dias": [d for d in dias if d["h"] >= desde]}
    if lista != _leer(s3, PUBLICA + "dias.json"):
        _escribir(s3, PUBLICA + "dias.json", lista, 300)
    sobran = [k for k in puestos if k[len(PUBLICA):] not in hay and k != PUBLICA + "dias.json"]
    for i in range(0, len(sobran), 1000):
        s3.delete_objects(Bucket=r2_sync._bucket(), Delete={"Objects": [{"Key": k} for k in sobran[i:i + 1000]], "Quiet": True})
    return len(copiar), len(sobran)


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
    if guardadas or not _existe(s3, PUBLICA + "dias.json"):      # una vez por hora
        mm, dias = _guardar_mm(s3), _guardar_dias(s3, ahora)
        copiados, borrados = _publicar(s3, dias, ahora)
        log(f"Historial: {guardadas} horas guardadas, mm de {mm} días al día, {len(dias)} días guardados. A la vista: {copiados} archivos copiados y {borrados} borrados.")
    return guardadas
