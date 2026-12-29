"""
¿Mejoran las estelas si además del radar se mira la hora, el viento o si la mancha crece? Usa las señales de probar_lento.py.
El viento es calculado, no medido: modelo europeo (ECMWF), por medio de Open-Meteo. La llama probar_movimiento.py. Solo lee.
"""
import json
import math
import urllib.parse
import urllib.request

import numpy as np

import movimiento as mv
import probar_lento as pl
import probar_zonas as pz
import vientos

ALTURAS = {850: "1,5 km", 700: "3 km", 600: "4,4 km", 500: "5,8 km", 400: "7,5 km", 300: "9,5 km", 200: "12 km"}      # hPa
MEZCLA = (700, 600, 500)                      # de 3 a 6 km: donde los estudios dicen que el viento guía a la lluvia


def traer(dias):
    """{hPa: (este, norte)}, cada uno [hora, fila, columna] en km/h, y la primera hora (segundos desde 1970 / 3600)."""
    puntos = [(vientos.NORTE - f * vientos.PASO, vientos.OESTE + c * vientos.PASO) for f in range(vientos.FILAS) for c in range(vientos.COLS)]
    q = {"latitude": ",".join(f"{a:g}" for a, _ in puntos), "longitude": ",".join(f"{o:g}" for _, o in puntos),
         "hourly": ",".join(f"wind_{v}_{n}hPa" for n in ALTURAS for v in ("speed", "direction")), "models": vientos.BASE,
         "past_days": dias + 1, "forecast_days": 1, "timeformat": "unixtime", "wind_speed_unit": "kmh"}
    with urllib.request.urlopen(urllib.request.Request(vientos.URL + "?" + urllib.parse.urlencode(q, safe=","), headers={"User-Agent": vientos.UA}), timeout=120) as r:
        d = json.load(r)
    capas = {}
    for n in ALTURAS:
        v, g = (np.array([p["hourly"][f"wind_{x}_{n}hPa"] for p in d], float).T.reshape(-1, vientos.FILAS, vientos.COLS) for x in ("speed", "direction"))
        capas[n] = (-v * np.sin(np.radians(g)), -v * np.cos(np.radians(g)))      # la dirección que publican es de dónde viene
    return capas, d[0]["hourly"]["time"][0] // 3600


def poner_viento(filas, capas, desde):
    for f in filas:
        lat = pz.NORTE - (f["y"] - mv.MARGEN) / mv.N * (pz.NORTE - pz.SUR)
        lon = pz.OESTE + (f["x"] - mv.MARGEN) / mv.N * (pz.ESTE - pz.OESTE)
        h, i, j = round(f["t"].timestamp() / 3600) - desde, round((vientos.NORTE - lat) / vientos.PASO), round((lon - vientos.OESTE) / vientos.PASO)
        i, j = min(max(i, 0), vientos.FILAS - 1), min(max(j, 0), vientos.COLS - 1)
        for n, (u, v) in capas.items():
            if 0 <= h < len(u) and np.isfinite(u[h, i, j]):
                f[f"w{n}"] = (float(u[h, i, j]), float(v[h, i, j]))
        w = [f[f"w{n}"] for n in MEZCLA if f"w{n}" in f]
        if len(w) == len(MEZCLA):
            f["mezcla"] = tuple(np.mean(w, 0))


def _coseno(f, clave):
    """1 = el viento va hacia donde va la señal; -1 = al contrario."""
    u, v = f[clave]
    return (u * f["vx"] - v * f["vy"]) / max(1e-6, math.hypot(u, v) * math.hypot(f["vx"], f["vy"]))      # vy crece hacia el sur


def _acierto(q):
    return f"{pz._pct([f['error30'] <= 45 for f in q])} de {len(q)} ({pz._pct([f['error30'] > 90 for f in q])} al contrario)"


# Qué mira cada modelo
def _radar(f):
    a = math.atan2(f["vy"], f["vx"])
    return [f["kmh"] / 10, math.cos(a), math.sin(a), f["claro"], f["hora_entera"], f["nueva"]]


def _hora(f):
    a = 2 * math.pi * (pz._local(f["t"]).hour + f["t"].minute / 60) / 24
    return [math.cos(a), math.sin(a)]


def _viento(f):
    return [_coseno(f, "mezcla"), math.hypot(*f["mezcla"]) / 10, _coseno(f, "w850"), _coseno(f, "w300")]


MODELOS = {"Solo radar": [_radar], "Radar y hora": [_radar, _hora], "Radar y viento": [_radar, _viento], "Radar y si crece": [_radar, lambda f: [f["crece"]]],
           "Todo junto": [_radar, _hora, _viento, lambda f: [f["crece"]]]}


def _aprender(X, y):
    """Regresión logística con freno, para que no memorice."""
    media, escala = X.mean(0), X.std(0) + 1e-6
    A = np.c_[np.ones(len(X)), (X - media) / escala]
    b, freno = np.zeros(A.shape[1]), np.diag([0] + [5.] * X.shape[1])
    for _ in range(25):
        p = 1 / (1 + np.exp(-np.clip(A @ b, -30, 30)))
        b -= np.linalg.solve(A.T @ (A * (p * (1 - p))[:, None]) + freno + 1e-6 * np.eye(len(b)), A.T @ (p - y) + freno @ b)
    return lambda Z: np.c_[np.ones(len(Z)), (Z - media) / escala] @ b


def _ordena(nota, y):
    """De dos señales, una buena y una mala, cuántas veces le pone mejor nota a la buena. 50 % = al azar."""
    orden = nota.argsort().argsort() + 1
    a, m = y.sum(), len(y) - y.sum()
    return (orden[y].sum() - a * (a + 1) / 2) / (a * m) if a and m else float("nan")


def _modelos(q):
    y, dias = np.array([f["error30"] <= 45 for f in q]), np.array([pz._local(f["t"]).toordinal() for f in q])
    s = ["\nCada día se evalúa con lo aprendido solo en los otros días.\n", "| | Distingue buenas de malas (50 % = al azar) | Acierto con todas | Sin el 20 % menos seguro | Sin el 40 % |", "|---|---|---|---|---|"]
    if len(set(dias)) < 3 or y.all() or not y.any():
        return ["\nFaltan días para esta parte."]
    for nombre, partes in MODELOS.items():
        X = np.array([[v for p in partes for v in p(f)] for f in q], float)
        nota = np.zeros(len(q))
        for d in set(dias):
            nota[dias == d] = _aprender(X[dias != d], y[dias != d])(X[dias == d])
        orden = nota.argsort()[::-1]
        mejores = [f"{100 * y[orden[:max(1, int(len(q) * k))]].mean():.0f} %" for k in (1, .8, .6)]
        s.append(f"| {nombre} | {100 * _ordena(nota, y):.0f} % | " + " | ".join(mejores) + " |")
    return s


def informe(filas, dias):
    s = ["\n## ¿Ayudan el viento, la hora o si la mancha crece?"]
    con = [f for f in filas if f.get("regla") in (pl.HOY, pl.ELEGIDA) and "error30" in f]
    try:
        poner_viento(con, *traer(dias))
    except Exception as e:                    # sin viento, lo demás de la prueba sirve igual
        return "\n".join(s + [f"\nNo se pudo traer el viento: {type(e).__name__} {e}"])
    con = [f for f in con if "mezcla" in f and all(f"w{n}" in f for n in ALTURAS)]
    s.append("\n\"Acierto\": siguió hacia el mismo lado a 30 min. El viento es del modelo europeo, no medido.")
    for regla, nombre in ((pl.HOY, "Las estelas de hoy"), (pl.ELEGIDA, "Avance lento, todos los rumbos")):
        q = [f for f in con if f["regla"] == regla]
        if len(q) < 30:
            s.append(f"\n### {nombre}\n\nMuy pocos casos ({len(q)}).")
            continue
        s += [f"\n### {nombre}: acierto según hacia dónde va el viento\n", "| Altura | Coinciden (45° o menos) | Viento hacia el mismo lado | De costado | Viento al contrario |", "|---|---|---|---|---|"]
        for clave, altura in [("mezcla", "**3 a 6 km, promedio**")] + [(f"w{n}", a) for n, a in ALTURAS.items()]:
            c = np.array([_coseno(f, clave) for f in q])
            partes = [[f for f, k in zip(q, si) if k] for si in (c >= .707, (c < .707) & (c >= 0), c < 0)]
            s.append(f"| {altura} | {100 * len(partes[0]) / len(q):.0f} % | " + " | ".join(map(_acierto, partes)) + " |")
        s += [f"\n### {nombre}: acierto según la hora y si crece\n", "| | Acierto |", "|---|---|"]
        s += [f"| {n} | {_acierto(e)} |" for a, b, n in pz.BLOQUES if (e := [f for f in q if a <= pz._local(f["t"]).hour < b])]
        s += [f"| {n} | {_acierto(e)} |" for n, a, b in (("Se achica", -9, -.15), ("Igual", -.15, .15), ("Crece", .15, 9)) if (e := [f for f in q if a <= f["crece"] < b])]
        s += [f"\n### {nombre}: juntando variables"] + _modelos(q)
    return "\n".join(s)
