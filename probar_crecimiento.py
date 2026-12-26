"""
Prueba cuándo conviene señalar que una mancha de lluvia creció, y qué le pasó después, según la hora del día.
La llama probar_movimiento.py con los cuadros guardados en archivo/ de R2. Solo lee: no cambia nada de la página.
"""
from collections import defaultdict
from datetime import timedelta

import movimiento as mv
from crecimiento import Mapa, crecio

KM2 = mv.KM ** 2
NORTE, SUR, OESTE, ESTE = -2.919, -7.4152, -82.9373, -78.4411      # recuadro del radar de Piura
BLOQUES = [("12 a 3 a. m.", 0, 3), ("3 a 6 a. m.", 3, 6), ("6 a 10 a. m.", 6, 10), ("10 a. m. a 2 p. m.", 10, 14),
           ("2 a 6 p. m.", 14, 18), ("6 p. m. a 12", 18, 24)]
REGLAS = [(50, 1), (130, 2), (130, 4), (350, 2), (350, 4)]         # (km² mínimos, cuadros seguidos)


def despues(m, luego, n):
    """Área que tiene más tarde la lluvia que quedó en ese lugar, frente a la de ahora. 0 = desapareció."""
    return luego.area(luego.tocan(m, {n})) / len(m.celdas[n][0])


def evaluar(mallas, cercano):
    """{hora_utc: malla} -> una fila por mancha y por regla cumplida. 'nueva': la señal no estaba en el cuadro anterior."""
    mapas = {t: Mapa(mv.Cuadro(m)) for t, m in mallas.items()}
    filas, racha, dadas = [], {}, defaultdict(set)      # racha: (hora, mancha) -> cuadros seguidos creciendo
    for t, m in sorted(mapas.items()):
        m5, m15, m30 = (cercano(mapas, t - timedelta(minutes=k)) for k in (5, 15, 30))
        completo = m5 is not None and m15 is not None and m30 is not None
        previo = next((h for h, q in mapas.items() if q is m5), None) if completo else None
        luego = {h: cercano(mapas, t + timedelta(minutes=h)) for h in (30, 60)}
        for n in range(1, len(m.celdas)):
            y, x = m.celdas[n]
            km2 = len(x) * KM2
            if km2 < REGLAS[0][0] or not completo:
                continue
            fila = {"t": t, "km2": km2, "lat": NORTE - (y.mean() - mv.MARGEN + .5) / mv.N * (NORTE - SUR),
                    "lon": OESTE + (x.mean() - mv.MARGEN + .5) / mv.N * (ESTE - OESTE), "regla": None}
            fila.update({f"r{h}": despues(m, q, n) for h, q in luego.items() if q is not None})
            filas.append(fila)
            if not crecio(m, m5, m15, m30, n):
                continue
            padres = m5.tocan(m, {n})
            racha[t, n] = 1 + max((racha.get((previo, p), 0) for p in padres), default=0)
            for minimo, seguidos in REGLAS:
                if km2 >= minimo and racha[t, n] >= seguidos:
                    dadas[minimo, seguidos].add((t, n))
                    antes = any((previo, p) in dadas[minimo, seguidos] for p in padres)
                    filas.append({**fila, "regla": (minimo, seguidos), "nueva": not antes})
    return filas


def _local(t):
    return t - timedelta(hours=5)


def _bloque(t):
    return next(b[0] for b in BLOQUES if b[1] <= _local(t).hour < b[2])


def _resultado(filas, plazo):
    v = [f[f"r{plazo}"] for f in filas if f"r{plazo}" in f]
    if not v:
        return "-"
    p = lambda si: f"{100 * sum(map(si, v)) / len(v):.0f} %"
    return f"{p(lambda r: r >= .8)} / {p(lambda r: 0 < r < .8)} / {p(lambda r: r == 0)} (de {len(v)})"


def informe(filas):
    todas, s = [f for f in filas if not f["regla"]], ["\n## Prueba de la lluvia que crece"]
    if not todas:
        return "\n".join(s + ["\nNo hubo cuadros suficientes para medir."])
    dias = sorted({_local(f["t"]).date() for f in todas})
    s += [f"\n{len(dias)} días, del {dias[0]:%d-%m} al {dias[-1]:%d-%m}. Hora de Perú.",
          "\nCada señal se cuenta una vez, cuando aparece. Resultado: **sigue igual o más grande / se achicó más de 20 % / desapareció**."]
    for minimo, seguidos in REGLAS:
        s += [f"\n### Desde {minimo} km², {seguidos} cuadro{'s' * (seguidos > 1)} seguido{'s' * (seguidos > 1)}\n",
              "| Hora | Manchas medidas | Señales | Días con señal | 30 min después | 60 min después |", "|---|---|---|---|---|---|"]
        for b in [q[0] for q in BLOQUES] + [None]:
            del_bloque = lambda f: b is None or _bloque(f["t"]) == b
            q = [f for f in filas if f["regla"] == (minimo, seguidos) and f["nueva"] and del_bloque(f)]
            n = sum(f["km2"] >= minimo and del_bloque(f) for f in todas)
            s.append(f"| {b or '**Todo el día**'} | {n} | {len(q)} | {len({_local(f['t']).date() for f in q})} | {_resultado(q, 30)} | {_resultado(q, 60)} |")
    s += ["\n### Señales de medianoche a 2 p. m. (130 km², 2 cuadros)\n", "Para buscarlas y ver si eran reales. 1.00 = mismo tamaño.\n",
          "| Día y hora | Lugar (lat, lon) | km² | A los 30 min | A los 60 min | ¿Pasa con 350 km² y 4 cuadros? |", "|---|---|---|---|---|---|"]
    estrictas = [(f["t"], f["lat"], f["lon"]) for f in filas if f["regla"] == (350, 4)]
    for f in filas:
        if f["regla"] == (130, 2) and f["nueva"] and _local(f["t"]).hour < 14:
            pasa = any(timedelta(0) <= t - f["t"] <= timedelta(minutes=60) and abs(a - f["lat"]) < .4 and abs(o - f["lon"]) < .4 for t, a, o in estrictas)
            v = [f"{f[k]:.2f}" if k in f else "-" for k in ("r30", "r60")]
            s.append(f"| {_local(f['t']):%d-%m %H:%M} | {f['lat']:.2f}, {f['lon']:.2f} | {f['km2']:.0f} | {v[0]} | {v[1]} | {'sí' if pasa else 'no'} |")
    return "\n".join(s)
