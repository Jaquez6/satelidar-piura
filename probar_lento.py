"""
Prueba si se puede mostrar la lluvia que avanza despacio (5 a 10 km/h), midiendo una hora entera (ver medir_lento en zonas.py).
Caso que la motivó: 28-dic-2026, de 7:00 a 8:15 p. m. la lluvia subió hacia Piura a unos 8 km/h y la página no mostró estelas.
La llama probar_movimiento.py con los cuadros guardados en archivo/ de R2. Solo lee: no cambia nada de la página.
"""
import math
from datetime import timedelta

import numpy as np

import movimiento as mv
import probar_zonas as pz
import zonas

ELEGIDA = (zonas.GANA_LENTO, zonas.DIFERENCIA_LENTO)
REGLAS = [(g, d) for d in (4, 6) for g in (.15, .2, .3)]      # (cuánto más claro que quieta, cuánto difieren los rumbos)
HOY = "hoy"                                   # lo que la página ya muestra, medido con la misma vara
CADA = 10                                     # minutos: un cuadro sí y uno no, para que la prueba no tarde el doble
ADELANTE = 2.5                                # celdas (unos 5 km) donde se mira si ya llegó la lluvia
META = 75                                     # % que debe seguir hacia el mismo lado a 30 min para publicarla
LADOS = [(1, 0), (0, 1), (-1, 0), (0, -1)]


def _llego(cuadro, y, x, ux, uy):
    n = cuadro.lluvia.shape[0] - 1
    return float(cuadro.lluvia[np.rint(y + uy * ADELANTE).astype(int).clip(0, n), np.rint(x + ux * ADELANTE).astype(int).clip(0, n)].mean())


def evaluar(mallas, cercano):
    """{hora_utc: malla} -> una fila por zona con señal, y otra (regla None) por borde sin ninguna, para comparar."""
    cuadros = {t: mv.Cuadro(m) for t, m in mallas.items()}
    medidas, filas, antes = {}, [], {}

    def de_hoy(t):                            # la medición que ya usa la página; solo se calcula en los cuadros que hacen falta
        if t not in medidas:
            prev = {k: q for k in mv.ATRASOS if (q := cercano(cuadros, t - timedelta(minutes=k)))}
            medidas[t] = zonas.medir(cuadros[t], prev) if t in cuadros and mv.alcanza(prev) else None
        return medidas[t]

    ultimo = None
    for t, c in sorted(cuadros.items()):
        if ultimo and t - ultimo < timedelta(minutes=CADA - 3):
            continue
        prev = {k: cercano(cuadros, t - timedelta(minutes=k)) for k in zonas.ATRASOS_LENTO}
        luego = {h: cercano(cuadros, t + timedelta(minutes=h)) for h in (15, 30, 60)}
        if any(q is None for q in (*prev.values(), *luego.values())):
            continue
        ultimo = t
        lluvia = zonas.grandes(c)
        con = zonas._por_zona(lluvia.astype(np.float32)) >= zonas.MIN_LLUVIA
        filas.append({"t": t, "cuadro": True})
        if not con.any():
            antes = {}
            continue
        # Lo que muestra hoy la página en este cuadro
        horas = {h for i in range(mv.SEGUIDOS + 1) if (h := next((q for q in cuadros if abs(q - (t - timedelta(minutes=5 * i))) <= timedelta(minutes=3)), None))}
        serie = [m for h in sorted(horas, reverse=True) if (m := de_hoy(h))]
        if len(serie) >= mv.SEGUIDOS:
            hx, hy, hoy = zonas.senales(serie)[:3]
        else:
            hx = hy = np.zeros_like(con, float)
            hoy = np.zeros_like(con)
        m = zonas.medir_lento(c, prev)
        real = {30: zonas.medir_lento(luego[30], {30: c, 15: luego[15]}), 60: zonas.medir_lento(luego[60], {60: c, 30: luego[30]})}
        ahora = {}
        for regla in [HOY] + REGLAS:
            vx, vy, clara = (hx, hy, hoy) if regla == HOY else (m["vx"], m["vy"], zonas.lentas(m, *regla) & ~hoy)
            ahora[regla] = set()
            for i, j in zip(*np.nonzero(con & clara)):
                kmh = math.hypot(vx[i, j], vy[i, j])
                ux, uy = vx[i, j] / kmh, vy[i, j] / kmh
                y, x = zonas.borde(c, lluvia, i, j, ux, uy)
                if len(x) < zonas.MIN_BORDE:
                    continue
                ahora[regla].add((i, j))
                f = {"t": t, "regla": regla, "kmh": kmh, "vx": vx[i, j], "vy": vy[i, j], "y": y.mean(), "x": x.mean(),
                     "lugar": int(pz._lugar(y.mean(), x.mean())), "nueva": (i, j) not in antes.get(regla, ())}
                for h, r in real.items():
                    f[f"llego{h}"] = _llego(luego[h], y, x, ux, uy)
                    if r["error"][i, j] <= zonas.MAX_ERROR + .15:
                        rx, ry = r["vx"][i, j], r["vy"][i, j]
                        f[f"paro{h}"] = math.hypot(rx, ry) < 3
                        if not f[f"paro{h}"]:
                            a = abs(math.atan2(ry, rx) - math.atan2(vy[i, j], vx[i, j]))
                            f[f"error{h}"] = math.degrees(min(a, 2 * math.pi - a))
                filas.append(f)
        for i, j in zip(*np.nonzero(con & ~hoy)):
            if (i, j) in ahora[ELEGIDA]:
                continue
            for dx, dy in LADOS:
                y, x = zonas.borde(c, lluvia, i, j, dx, dy)
                if len(x) >= zonas.MIN_BORDE:
                    filas.append({"t": t, "regla": None, **{f"llego{h}": _llego(luego[h], y, x, dx, dy) for h in (30, 60)}})
        antes = ahora
    return filas


CABEZA = ["| | Señales | Por cuadro | Siguió igual, 30 min | Al lado contrario | Se frenó | Siguió igual, 60 min | Al lado contrario | "
          "Ya llovía 5 km adelante, 30 min | 60 min |", "|---|---|---|---|---|---|---|---|---|---|"]


def _bien(q, h):
    return [f[f"error{h}"] <= 45 for f in q if f"error{h}" in f]


def _fila(nombre, q, n):
    igual = {h: f"{pz._pct(_bien(q, h))} de {len(_bien(q, h))}" for h in (30, 60)}
    otro = {h: pz._pct([f[f"error{h}"] > 90 for f in q if f"error{h}" in f]) for h in (30, 60)}
    return (f"| {nombre} | {len(q)} | {len(q) / max(1, n):.1f} | {igual[30]} | {otro[30]} | {pz._pct([f['paro30'] for f in q if 'paro30' in f])} | {igual[60]} | {otro[60]} | "
            f"{pz._pct([f['llego30'] for f in q])} | {pz._pct([f['llego60'] for f in q])} |")


def informe(filas):
    s = ["\n## Avance lento (5 a 10 km/h)"]
    con, base = [f for f in filas if f.get("regla")], [f for f in filas if "regla" in f and f["regla"] is None]
    q = [f for f in con if f["regla"] == ELEGIDA]
    if not _bien(q, 30):
        return "\n".join(s + ["\nNo hubo casos para medir."])
    cuadros = [f["t"] for f in filas if f.get("cuadro")]
    dia, n = lambda f: pz._local(f["t"]).date(), len(cuadros)
    bien, dias = 100 * np.mean(_bien(q, 30)), sorted({dia(f) for f in q})
    s += [f"\n**{'PASA' if bien >= META else 'NO PASA'}: {bien:.0f} % siguió hacia el mismo lado media hora después ({len(_bien(q, 30))} casos, {len(dias)} {'día' if len(dias) == 1 else 'días'}). La meta es {META} %.**",
          f"\nSolo cuenta zonas donde la página hoy no muestra estelas. En bordes sin ninguna señal ya llovía 5 km adelante en {pz._pct([f['llego30'] for f in base])} de los casos "
          f"a 30 min y en {pz._pct([f['llego60'] for f in base])} a 60 min.", "\n### Por regla\n", *CABEZA, _fila("Lo que muestra hoy la página", [f for f in con if f["regla"] == HOY], n)]
    for g, d in REGLAS:
        nombre = f"{g:.0%} más claro, rumbos a {d} km/h"
        s.append(_fila(f"**{nombre} (elegida)**" if (g, d) == ELEGIDA else nombre, [f for f in con if f["regla"] == (g, d)], n))
    s += [f"\nLa elegida: {pz._pct([f['nueva'] for f in q])} de las señales no estaba 10 minutos antes.", "\n### La elegida, por partes\n", *CABEZA]
    s += [_fila(f"{d:%d-%m}", [f for f in q if dia(f) == d], sum(pz._local(t).date() == d for t in cuadros)) for d in dias]
    s += [_fila(nombre, e, n) for a, b, nombre in [(5, 7, "5 a 7 km/h"), (7, 10, "7 a 10 km/h"), (10, 99, "10 km/h o más")] if (e := [f for f in q if a <= f["kmh"] < b])]
    s += [_fila(f"Rumbo {r}", e, n) for r in pz.RUMBOS if (e := [f for f in q if pz._rumbo(f) == r])]
    s += [_fila(nombre, e, sum(a <= pz._local(t).hour < b for t in cuadros)) for a, b, nombre in pz.BLOQUES if (e := [f for f in q if a <= pz._local(f["t"]).hour < b])]
    s += [_fila(lugar, e, n) for k, lugar in enumerate(pz.LUGARES) if (e := [f for f in q if f["lugar"] == k])]
    py, px = pz._celda(*pz.PIURA)
    cerca = [f for f in q if math.hypot(f["y"] - py, f["x"] - px) * mv.KM < 50]
    s += ["\n### La elegida, a menos de 50 km de Piura (las últimas 60)\n", "| Día y hora | Desde Piura | Rumbo | km/h | Ya llovía 5 km adelante, 30 min | 60 min |", "|---|---|---|---|---|---|"]
    for f in cerca[-60:]:
        lado = pz.RUMBOS[round(math.atan2(f["y"] - py, f["x"] - px) / (math.pi / 4)) % 8]
        s.append(f"| {pz._local(f['t']):%d-%m %H:%M} | {math.hypot(f['y'] - py, f['x'] - px) * mv.KM:.0f} km al {lado} | {pz._rumbo(f)} | {f['kmh']:.0f} | {f['llego30']:.0%} | {f['llego60']:.0%} |")
    return "\n".join(s)
