"""
Prueba qué tan confiable es medir por zonas las manchas de lluvia grandes (ver zonas.py).
La llama probar_movimiento.py con los cuadros guardados en archivo/ de R2. Solo lee: no cambia nada de la página.
"""
import math
from collections import defaultdict
from datetime import timedelta

import numpy as np

import movimiento as mv
import zonas

REGLAS = [(g, k) for k in (10, 15) for g in (.1, .2, .3)]      # (cuánto debe bajar el error frente a quieta, km/h mínimos)
BLOQUES = [(0, 6, "12 a 6 a. m."), (6, 12, "6 a. m. a 12"), (12, 18, "12 a 6 p. m."), (18, 24, "6 p. m. a 12")]
RUMBOS = ["E", "SE", "S", "SO", "O", "NO", "N", "NE"]
PAGINA = "pagina"                             # la regla que usa la página: zonas.senales
PIURA = (-5.194, -80.632)
# Comportamiento conocido en el norte (Rollenbeck y otros, 2022; estaciones de Senamhi, dic-2026): la lluvia nace por la tarde en
# la sierra y su pie, crece y baja hacia la costa y el mar por la noche. La prueba no lo da por hecho: mide cada rumbo aparte.
TIPICOS = ("SO", "O", "NO")
LUGARES = ["Sierra y pie de sierra", "Este (Chulucanas, Tambogrande)", "Costa (Piura, Sullana, Sechura)", "Mar"]
COSTA = np.array([(-7.4, -79.55), (-6.85, -79.94), (-6.5, -80.4), (-6.05, -81.1), (-5.8, -81.05), (-5.5, -80.9), (-5.1, -81.1), (-4.6, -81.3),
                  (-4.25, -81.25), (-4.1, -81.05), (-3.7, -80.7), (-3.4, -80.3), (-2.9, -80.1)])      # [lat, lon], aproximada
NORTE, SUR, OESTE, ESTE = -2.919, -7.4152, -82.9373, -78.4411


def _celda(lat, lon):
    return mv.MARGEN + (NORTE - lat) / (NORTE - SUR) * mv.N, mv.MARGEN + (lon - OESTE) / (ESTE - OESTE) * mv.N


def _lugar(y, x):
    """Índice en LUGARES de cada celda (y, x)."""
    lat = NORTE - (np.asarray(y) - mv.MARGEN) / mv.N * (NORTE - SUR)
    lon = OESTE + (np.asarray(x) - mv.MARGEN) / mv.N * (ESTE - OESTE)
    return np.select([lon < np.interp(lat, COSTA[:, 0], COSTA[:, 1]), lon < -80.45, lon < -79.95], [3, 2, 1], 0)


def _rumbo(f):
    return RUMBOS[round(math.atan2(f["vy"], f["vx"]) / (math.pi / 4)) % 8]


def evaluar(mallas, cercano, medidas):
    """{hora_utc: malla} -> una fila por zona con señal (regla) o con borde pero sin ella (regla None, para comparar).
    En medidas deja zonas.medir() de cada cuadro, para las otras pruebas."""
    cuadros = {t: mv.Cuadro(m) for t, m in mallas.items()}
    filas, antes = [], defaultdict(set)
    for t, c in cuadros.items():
        prev = {k: q for k in mv.ATRASOS if (q := cercano(cuadros, t - timedelta(minutes=k)))}
        if mv.alcanza(prev):
            medidas[t] = zonas.medir(c, prev)
    for t, c in sorted(cuadros.items()):
        serie = [cercano(medidas, t - timedelta(minutes=5 * i)) for i in range(mv.SEGUIDOS)]
        otra = cercano(medidas, t - timedelta(minutes=5 * mv.SEGUIDOS))
        if any(s is None for s in serie):
            continue
        lluvia = zonas.grandes(c)
        con = zonas._por_zona(lluvia.astype(np.float32)) >= zonas.MIN_LLUVIA
        luego = {h: cercano(cuadros, t + timedelta(minutes=h)) for h in (30, 60)}
        # Hacia dónde fue de verdad en la media hora siguiente: el mismo cálculo, con el cuadro de 30 min después
        real = zonas.medir(luego[30], {30: c, 15: q}) if luego[30] and (q := cercano(cuadros, t + timedelta(minutes=15))) else None
        ahora = defaultdict(set)
        filas.append({"t": t, "regla": None, "area": np.bincount(_lugar(*np.nonzero(c.lluvia)), minlength=4) * mv.KM ** 2})
        for regla in REGLAS + [PAGINA]:
            vx, vy, clara = zonas.senales(serie + ([otra] if otra else []))[:3] if regla == PAGINA else zonas.direcciones(serie, *regla)
            for i, j in zip(*np.nonzero(con & clara)):
                kmh = math.hypot(vx[i, j], vy[i, j])
                ux, uy = vx[i, j] / kmh, vy[i, j] / kmh
                y, x = zonas.borde(c, lluvia, i, j, ux, uy)
                if len(x) < zonas.MIN_BORDE:
                    continue
                ahora[regla].add((i, j))
                f = {"t": t, "regla": regla, "kmh": kmh, "vx": vx[i, j], "vy": vy[i, j], "y": y.mean(), "x": x.mean(), "lugar": int(_lugar(y.mean(), x.mean())),
                     "nueva": (i, j) not in antes[regla]}
                for h, q in luego.items():     # ¿ya llueve a la mitad de lo que habría avanzado?
                    if q:
                        d = 1 + kmh * h / 60 / 2 / mv.KM
                        f[f"llego{h}"] = float(q.lluvia[np.rint(y + uy * d).astype(int).clip(0, q.lluvia.shape[0] - 1),
                                                       np.rint(x + ux * d).astype(int).clip(0, q.lluvia.shape[1] - 1)].mean())
                if real:
                    rx, ry = real["vx"][i, j], real["vy"][i, j]
                    if math.hypot(rx, ry) >= 6 and real["error"][i, j] <= zonas.MAX_ERROR:
                        a = abs(math.atan2(ry, rx) - math.atan2(vy[i, j], vx[i, j]))
                        f["error"] = math.degrees(min(a, 2 * math.pi - a))
                    elif real["error"][i, j] <= zonas.MAX_ERROR:
                        f["paro"] = True       # se frenó
                filas.append(f)
        # Comparación: bordes de manchas grandes sin señal, avanzando lo mismo que una señal típica (15 km/h)
        for i, j in zip(*np.nonzero(con)):
            if (i, j) in ahora[REGLAS[0]] or not luego[30]:
                continue
            y0 = [k for k, (dx, dy) in enumerate([(1, 0), (0, 1), (-1, 0), (0, -1)])
                  if len(zonas.borde(c, lluvia, i, j, dx, dy)[0]) >= zonas.MIN_BORDE]
            for k in y0:
                dx, dy = [(1, 0), (0, 1), (-1, 0), (0, -1)][k]
                y, x = zonas.borde(c, lluvia, i, j, dx, dy)
                f = {"t": t, "regla": None}
                for h, q in luego.items():
                    if q:
                        d = 1 + 15 * h / 60 / 2 / mv.KM
                        f[f"llego{h}"] = float(q.lluvia[np.rint(y + dy * d).astype(int), np.rint(x + dx * d).astype(int)].mean())
                filas.append(f)
        antes = ahora
    return filas


def _local(t):
    return t - timedelta(hours=5)


def _pct(v):
    return f"{100 * sum(v) / len(v):.0f} %" if v else "-"


def _fila(nombre, q, cuadros):
    err = [f["error"] <= 45 for f in q if "error" in f]
    otro = [f["error"] > 90 for f in q if "error" in f]
    return (f"| {nombre} | {len(q)} | {len(q) / max(1, cuadros):.1f} | {_pct(err)} de {len(err)} | {_pct(otro)} | {_pct([f.get('paro', False) for f in q])} | "
            f"{_pct([f['llego30'] for f in q if 'llego30' in f])} | {_pct([f['llego60'] for f in q if 'llego60' in f])} |")


CABEZA = ["| | Señales | Por cuadro | Siguió igual a 30 min (45° o menos) | Se fue al lado contrario (más de 90°) | Se frenó | "
          "La lluvia avanzó, 30 min | 60 min |", "|---|---|---|---|---|---|---|---|"]


def informe(filas):
    s = ["\n## Prueba por zonas (manchas grandes)"]
    con = [f for f in filas if f["regla"]]
    if not con:
        return "\n".join(s + ["\nNo hubo señales para medir."])
    n = len({f["t"] for f in filas})
    base = [f for f in filas if not f["regla"]]
    s += ["\n\"La lluvia avanzó\": parte del borde donde ya llovía a la mitad de la distancia esperada. "
          f"Sin señal, a 15 km/h: {_pct([f['llego30'] for f in base if 'llego30' in f])} a 30 min y "
          f"{_pct([f['llego60'] for f in base if 'llego60' in f])} a 60 min.", "\n### Por regla\n", *CABEZA]
    for g, k in REGLAS:
        s.append(_fila(f"{g:.0%} más claro que quieta, {k} km/h", [f for f in con if f["regla"] == (g, k)], n))
    q = [f for f in con if f["regla"] == PAGINA]
    s.append(_fila("**La de la página**", q, n))
    s += [f"\nEn la de la página aparecen de nuevo: {_pct([f['nueva'] for f in q])}.", "\n### La de la página, por rumbo\n", *CABEZA]
    s += [_fila(r, d, n) for r in RUMBOS if (d := [f for f in q if _rumbo(f) == r])]
    for regla in ((.2, 10), (.2, 15)):
        q = [f for f in con if f["regla"] == regla]
        s += [f"\n### Detalle: {regla[0]:.0%} y {regla[1]} km/h\n", *CABEZA]
        for dia in sorted({_local(f["t"]).date() for f in q}):
            s.append(_fila(f"{dia:%d-%m}", [f for f in q if _local(f["t"]).date() == dia], len({f["t"] for f in filas if _local(f["t"]).date() == dia})))
        for a, b, nombre in BLOQUES:
            s.append(_fila(nombre, [f for f in q if a <= _local(f["t"]).hour < b], len({f["t"] for f in filas if a <= _local(f["t"]).hour < b})))
        s.append(f"\nAparecen de nuevo (no estaban en el cuadro anterior): {_pct([f['nueva'] for f in q])}.")
    s += ["\n### ¿Se cumple el patrón? Lluvia media por lugar y hora (km² con lluvia en el radar)\n",
          "| Hora | " + " | ".join(LUGARES) + " |", "|---" * 5 + "|"]
    for h in range(0, 24, 3):
        a = [f["area"] for f in filas if "area" in f and h <= _local(f["t"]).hour < h + 3]
        if a:
            s.append(f"| {h} a {h + 3} h | " + " | ".join(f"{v:.0f}" for v in np.mean(a, 0)) + " |")
    s += ["\n### Rumbos típicos (al oeste, suroeste y noroeste) frente a los demás\n", "Si los demás fallan más, se les puede pedir más claridad.\n", *CABEZA]
    for g in (.1, .2, .3):
        q = [f for f in con if f["regla"] == (g, 10)]
        s.append(_fila(f"Típicos, {g:.0%}", [f for f in q if _rumbo(f) in TIPICOS], n))
        s.append(_fila(f"Los demás, {g:.0%}", [f for f in q if _rumbo(f) not in TIPICOS], n))
    q = [f for f in con if f["regla"] == (.2, 10)]
    s += ["\n### Por rumbo (20 % y 10 km/h)\n", *CABEZA] + [_fila(r, [f for f in q if _rumbo(f) == r], n) for r in RUMBOS]
    s += ["\n### Por lugar y hora (20 % y 10 km/h)\n", *CABEZA]
    for k, lugar in enumerate(LUGARES):
        for a, b, nombre in BLOQUES:
            d = [f for f in q if f["lugar"] == k and a <= _local(f["t"]).hour < b]
            if d:
                s.append(_fila(f"{lugar}, {nombre}", d, len({f["t"] for f in filas if a <= _local(f["t"]).hour < b})))
    py, px = _celda(*PIURA)
    s += ["\n### Señales de la página a menos de 50 km de Piura\n", "Para revisar el caso del 25-12, cerca de las 8:30 p. m.\n",
          "| Día y hora | Desde Piura | Rumbo | km/h | La lluvia avanzó, 30 min |", "|---|---|---|---|---|"]
    cerca = [f for f in con if f["regla"] == PAGINA and math.hypot(f["y"] - py, f["x"] - px) * mv.KM < 50]
    for f in cerca[-60:]:
        lado = RUMBOS[round(math.atan2(f["y"] - py, f["x"] - px) / (math.pi / 4)) % 8]
        rumbo = _rumbo(f)
        s.append(f"| {_local(f['t']):%d-%m %H:%M} | {math.hypot(f['y'] - py, f['x'] - px) * mv.KM:.0f} km al {lado} | {rumbo} | {f['kmh']:.0f} | "
                 + (f"{f['llego30']:.0%} |" if "llego30" in f else "- |"))
    return "\n".join(s)
