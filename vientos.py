"""
Trae el viento a unos 4 y 10 km de altura sobre el mapa de Piura y lo deja en R2, en datos/vientos.json. Lo usa web/vientos.js.

Es viento calculado, no medido: modelo europeo (ECMWF), por medio de Open-Meteo (gratis sin fines comerciales, con crédito). Se eligió
comparándolo con 30 globos sonda de Trujillo y con los vientos del satélite. A 4 km se queda corto más seguido: ahí solo se muestra donde
el modelo alemán (ICON) y el americano (GFS) van hacia el mismo lado, a 45 grados o menos entre sí ("ok").

Se pide cada 3 horas y trae varias horas por delante, así que si un pedido falla no se nota: se repite en la corrida siguiente.
Lo corre todos.py. Prueba suelta, sin R2: escribe vientos.json en esta carpeta:  py vientos.py
"""
import json
import math
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

URL = "https://api.open-meteo.com/v1/forecast"
UA = "satelidar-piura/1.0 (proyecto personal lluvia.pe; un pedido cada 3 horas; datos de Open-Meteo con credito)"
CLAVE, MARCA = "datos/vientos.json", "vientos/ultimo_pedido"
CADA, REINTENTO = 3 * 60, 15               # minutos
NORTE, OESTE, PASO, FILAS, COLS = -2.5, -83.0, .5, 11, 11       # malla: cubre el alcance del radar
ANTES, DESPUES = 8, 9                      # horas: la línea de tiempo abarca 6
CAPAS = {"medios": (700, 600), "altos": (300, 200)}      # hPa: 3 a 4,4 km y 9 a 12 km
BASE, OTROS = "ecmwf_ifs025", ("icon_global", "gfs_global")


def pedir(modelos, niveles):
    """Lista de puntos (de norte a sur y de oeste a este), cada uno con sus horas, tal como responde Open-Meteo."""
    puntos = [(NORTE - f * PASO, OESTE + c * PASO) for f in range(FILAS) for c in range(COLS)]
    q = {"latitude": ",".join(f"{a:g}" for a, _ in puntos), "longitude": ",".join(f"{o:g}" for _, o in puntos),
         "hourly": ",".join(f"wind_{v}_{n}hPa" for n in niveles for v in ("speed", "direction")),
         "models": ",".join(modelos), "past_hours": ANTES, "forecast_hours": DESPUES, "timeformat": "unixtime", "wind_speed_unit": "kmh"}
    with urllib.request.urlopen(urllib.request.Request(URL + "?" + urllib.parse.urlencode(q, safe=","), headers={"User-Agent": UA}), timeout=30) as r:
        d = json.load(r)
    if not isinstance(d, list) or len(d) != len(puntos):
        raise RuntimeError("respuesta inesperada")
    return d


def hacia(horas, i, niveles, modelo=""):
    """(km/h al este, km/h al norte) hacia donde va el viento, promedio de esos niveles. None si falta alguno."""
    u = v = 0
    for n in niveles:
        s, d = (horas[f"wind_{x}_{n}hPa{modelo}"][i] for x in ("speed", "direction"))
        if s is None or d is None:
            return None
        u -= s * math.sin(math.radians(d)) / len(niveles)      # la dirección que publican es de dónde viene
        v -= s * math.cos(math.radians(d)) / len(niveles)
    return u, v


def mismo_lado(vientos):
    """Si todos van hacia el mismo lado: a 45 grados o menos, de dos en dos."""
    if any(w is None or math.hypot(*w) < .1 for w in vientos):
        return False
    a = [math.atan2(*w) for w in vientos]
    return all(math.cos(x - y) >= math.cos(math.pi / 4) for i, x in enumerate(a) for y in a[:i])


def armar(base, otros, ahora):
    tiempos = base[0]["hourly"]["time"]
    if otros[0]["hourly"]["time"] != tiempos:
        raise RuntimeError("los modelos no traen las mismas horas")
    salida = {"hecho": int(ahora), "desde": tiempos[0] // 3600, "malla": [NORTE, OESTE, PASO, FILAS, COLS], "medios": [], "altos": [], "ok": []}
    for i in range(len(tiempos)):
        for capa, niveles in CAPAS.items():
            w = [hacia(p["hourly"], i, niveles) for p in base]
            if None in w:
                raise RuntimeError(f"faltan datos en {capa}")
            salida[capa].append([round(x) for q in w for x in q])
        medios = CAPAS["medios"]
        salida["ok"].append("".join(str(int(mismo_lado([hacia(p["hourly"], i, medios)] + [hacia(o["hourly"], i, medios, "_" + m) for m in OTROS])))
                                    for p, o in zip(base, otros)))
    return salida


def toca(ahora, guardados):
    """Si ya hay que pedir. guardados: clave -> segundos desde 1970 en que se guardó."""
    pasaron = lambda k: (ahora - guardados.get(k, 0)) / 60
    return pasaron(CLAVE) >= CADA - 1 and pasaron(MARCA) >= REINTENTO - 1


def traer(ahora):
    return armar(pedir([BASE], sorted({n for c in CAPAS.values() for n in c})), pedir(OTROS, CAPAS["medios"]), ahora)


def main():
    ahora = time.time()
    import r2_sync
    if not r2_sync.configurado():
        Path("vientos.json").write_text(json.dumps(traer(ahora), separators=(",", ":")))
        print("Escrito vientos.json")
        return
    s3 = r2_sync._cliente()
    if not toca(ahora, {k: f.timestamp() for p in (CLAVE, MARCA) for k, f in r2_sync._listar(s3, p).items()}):
        return
    s3.put_object(Bucket=r2_sync._bucket(), Key=MARCA, Body=b"-")      # antes de pedir: si falla, se espera un poco
    d = traer(ahora)
    s3.put_object(Bucket=r2_sync._bucket(), Key=CLAVE, Body=json.dumps(d, separators=(",", ":")).encode(), ContentType="application/json",
                  CacheControl="public, max-age=300")
    print(f"Vientos: guardados, {len(d['altos'])} horas.")


if __name__ == "__main__":
    sys.exit(main())
