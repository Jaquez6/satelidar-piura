"""
Le da a la página las últimas horas completas. Ella solo trae 6; lo anterior sale de archivo/historial/ (historial.py).

leer(clave) -> bytes o None es de dónde se lee: R2 o, para probar, una carpeta con el mismo orden.
"""
import json
import re
from datetime import datetime, timedelta, timezone

CARPETA = "archivo/historial/"


def _estado(texto):
    return {m[1]: json.loads(m[2]) for m in re.finditer(r"^window\.(\w+)=(.*);$", texto, re.M)}


def estado(leer, horas):
    """El estado.js de la página, con las horas viejas agregadas. Los paquetes viejos se piden en datos/hist/, que atiende generar.py."""
    e = _estado(leer("datos/estado.js").decode())
    ultimo = max(datetime.fromisoformat(c["radar_utc"]) for c in e["CUADROS"])
    desde, cuadros = ultimo - timedelta(hours=horas), {c["radar_utc"]: c for c in e["CUADROS"]}
    t = desde.replace(minute=0, second=0, microsecond=0)
    while t <= ultimo:
        dia, hh, clave = f"{t:%Y-%m-%d}", f"{t:%H}", f"{t:%Y%m%d%H}"
        # La hora más vieja de la página puede estar a medias: si ya se archivó, vale la archivada
        crudo = leer(f"{CARPETA}{dia}/{hh}.json") if clave <= min(e["PAQUETES"]["azul"]) or clave not in e["PAQUETES"]["azul"] else None
        if crudo:
            for c in json.loads(crudo)["cuadros"]:
                cuadros.setdefault(c["radar_utc"], c)
            for tipo in ("azul", "senamhi"):
                e["PAQUETES"][tipo][clave] = f"datos/hist/{dia}/{tipo}-{hh}.bin"
        t += timedelta(hours=1)
    e["CUADROS"] = sorted((c for k, c in cuadros.items() if datetime.fromisoformat(k) >= desde), key=lambda c: c["radar_utc"])
    e["SIN_RADAR"], e["EXTRA"], e["RAYOS"], e["MOVIMIENTO"] = [], {}, {"lista": []}, {}
    return "".join(f"window.{k}={json.dumps(v, separators=(',', ':'), ensure_ascii=False)};\n" for k, v in e.items()).encode()


def mm_semana(leer, hasta):
    """{código: {hora: mm}} de los 7 días anteriores a esa hora. hasta: horas desde 1970."""
    r = {}
    for d in range(8, -1, -1):
        dia = datetime.fromtimestamp(hasta * 3600, timezone.utc) - timedelta(days=d)
        crudo = leer(f"{CARPETA}{dia:%Y-%m-%d}/mm.json")
        if crudo:
            j = json.loads(crudo)
            for e in j["estaciones"]:
                r.setdefault(e["c"], {}).update({j["desde"] + i: x for i, x in enumerate(e["v"]) if x is not None})
    return r
