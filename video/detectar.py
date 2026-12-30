"""
Busca una historia que contar en los mm medidos por las estaciones de Senamhi. Las reglas son de César (29-dic-2026).

  - Se cuentan las últimas 24 horas corridas, no el día oficial de 7 a 7: así una lluvia que cruza las 7 a. m. no queda partida.
  - Tope: 50 mm en los lugares de POPULARES y 100 mm en cualquier otro.
  - Si un lugar pasó su tope en 3 de los últimos 7 días, ya es común: el tope se duplica, y la racha se cuenta al 3.º, 5.º y 7.º día.
  - Varios lugares a la vez: un solo video, con el más fuerte de protagonista. Uno con datos en duda va después de los demás.
  - Lo dudoso no se calla: va como advertencia en la propuesta.

La hora de cada dato es en la que TERMINA la medición, en horas desde 1970 (UTC). Un vacío no es un cero.
"""
import math

# Lugar -> estaciones que hablan por él (nombre, distrito) y dónde se dibuja. Manda la que más midió
POPULARES = {
    "Piura": ([("Piura", "Castilla"), ("Miraflores", "Castilla"), ("San Miguel", "Catacaos")], (-5.1945, -80.6328)),
    "Chiclayo": ([("Chiclayo", "Chiclayo"), ("Reque", "Eten")], (-6.7714, -79.8409)),
    "Sullana": ([("El Chira", "Marcavelica")], (-4.9039, -80.6853)),
    "Tumbes": ([("Puerto Pizarro", "Tumbes"), ("Campamento Sede", "Tumbes")], (-3.5669, -80.4515)),
    "Chulucanas": ([("Chulucanas", "Chulucanas"), ("Puente Ñácara", "Chulucanas")], (-5.0956, -80.1625)),
}
TOPE_POPULAR, TOPE = 50, 100
COMUN, SEMANA, HITOS = 3, 7, (3, 5, 7)
ATRASO = 3                    # horas: una estación que calla más que esto no entra
FALTAN = 4                    # con más horas vacías que estas en el día, no se usa
IMPOSIBLE = 150               # mm en una hora: más que esto es una falla de la estación
CUENTA = .5                   # desde cuántos mm en una hora se considera que llovía, para decir cuándo empezó y terminó


def lugar_de(e):
    for nombre, (estaciones, sitio) in POPULARES.items():
        if (e["n"], e["d"]) in estaciones:
            return nombre, sitio, TOPE_POPULAR
    return e["n"], (e["la"], e["lo"]), TOPE


def valores(e, desde, a, b):
    return [e["v"][k - desde] if 0 <= k - desde < len(e["v"]) else None for k in range(a, b + 1)]


def ultima(e, desde):
    return next((desde + i for i in range(len(e["v"]) - 1, -1, -1) if e["v"][i] is not None), None)


def dudas(e, mm, fin):
    """Cuando la lectura manual del mismo sitio contradice a la automática."""
    avisos = []
    for cierre, lecturas in (mm.get("oficial") or {}).items():
        manual, c = lecturas.get(e["c"]), int(cierre)
        if manual is None or not fin - 48 < c <= fin:
            continue
        auto = sum(x or 0 for x in valores(e, mm["desde"], c - 23, c))
        if max(auto, manual) >= 20 and min(auto, manual) < max(auto, manual) / 4:
            avisos.append(f"{e['n']}: en el día que cerró a las 7 a. m. la automática marcó {auto:.1f} mm y la manual {manual:.1f}. No coinciden.".replace(f"{auto:.1f}", f"{auto:.1f}".replace(".", ",")).replace(f"{manual:.1f}", f"{manual:.1f}".replace(".", ",")))
    return avisos


def medir(e, mm, historia, ahora):
    """Las últimas 24 horas de una estación, o None si no se le puede creer. historia: {hora: mm} de los días ya guardados."""
    fin, desde = ultima(e, mm["desde"]), mm["desde"]
    if fin is None or ahora - fin > ATRASO:
        return None
    v = valores(e, desde, fin - 23, fin)
    if sum(x is None for x in v) > FALTAN or any(x is not None and x > IMPOSIBLE for x in v):
        return None
    nombre, sitio, tope = lugar_de(e)
    horas = {**historia, **{desde + i: x for i, x in enumerate(e["v"]) if x is not None}}
    dias = sum(sum(horas.get(k, 0) for k in range(fin - 24 * d - 23, fin - 24 * d + 1)) >= tope for d in range(SEMANA))
    return {"lugar": nombre, "distrito": e["d"], "estacion": e["n"], "sitio": sitio, "punto": (e["la"], e["lo"]), "fin": fin, "horas": v, "faltan": sum(x is None for x in v),
            "mm": round(sum(x or 0 for x in v), 1), "base": tope, "dias": dias, "e": e}


def buscar(mm, historias, turno, contado=None):
    """-> la historia para proponer, o None. turno: 'manana' o 'mediodia'. contado: rachas ya contadas, {lugar: días}."""
    ahora = max((ultima(e, mm["desde"]) or 0) for e in mm["estaciones"])
    medidas = [m for m in (medir(e, mm, historias.get(e["c"], {}), ahora) for e in mm["estaciones"]) if m]
    lugares = {}
    for m in medidas:                                      # por cada lugar, la estación que más midió
        if m["lugar"] not in lugares or m["mm"] > lugares[m["lugar"]]["mm"]:
            lugares[m["lugar"]] = m
    pasan = []
    for m in lugares.values():
        comun = m["dias"] >= COMUN
        m["tope"] = m["base"] * (2 if comun else 1)
        m["racha"] = m["dias"] if comun and m["dias"] in HITOS and m["mm"] >= m["base"] and (contado or {}).get(m["lugar"]) != m["dias"] else 0
        if m["mm"] >= m["tope"] or m["racha"]:
            pasan.append(m)
    siete = (ahora - 12) // 24 * 24 + 12                   # las últimas 7 a. m. de Lima
    if turno == "mediodia":                                # el del mediodía es solo si después de las 7 siguió lloviendo
        pasan = [m for m in pasan if sum(x or 0 for k, x in zip(range(m["fin"] - 23, m["fin"] + 1), m["horas"]) if k > siete) >= 5]
    if not pasan:
        return None
    pasan.sort(key=lambda m: (bool(dudas(m["e"], mm, m["fin"])), -m["mm"]))
    p = pasan[0]
    hora = {k: x or 0 for k, x in zip(range(p["fin"] - 23, p["fin"] + 1), p["horas"])}
    mojadas = [k for k, x in hora.items() if x >= CUENTA]
    pico = max(hora, key=hora.get)
    p.update(ini=mojadas[0], ter=mojadas[-1], sigue=mojadas[-1] >= p["fin"], secas=sum(mojadas[0] < k < mojadas[-1] and x < CUENTA for k, x in hora.items()),
             pico=pico, picoMm=hora[pico], serie=[[k, hora[k]] for k in sorted(hora)])
    otros = [m for m in pasan[1:] if _km(m["sitio"], p["sitio"]) > 15][:2]
    # Dónde no cayó nada: la estación del lugar marcó 0 en las mismas 24 horas y sin vacíos. El radar lo confirma después (escena.js)
    secos = [n for n in ("Chiclayo", "Tumbes", "Sullana", "Piura", "Chulucanas") if n in lugares and n != p["lugar"]
             and all(m["mm"] == 0 and not m["faltan"] for m in medidas if m["lugar"] == n)]
    avisos = [a for m in [p, *otros] for a in dudas(m["e"], mm, m["fin"])]
    for m in [p, *otros]:
        if m["faltan"]:
            avisos.append(f"{m['estacion']}: {'le falta 1' if m['faltan'] == 1 else 'le faltan ' + str(m['faltan'])} de las 24 horas; pudo caer más.")
    limpio = lambda m: {**{k: x for k, x in m.items() if k not in ("e", "horas")}, "duda": bool(dudas(m["e"], mm, m["fin"])), "seca": all(x == 0 for x in m["horas"][-2:]) or (None if not m["horas"][-1] else False)}
    return {"turno": turno, "hora": ahora, "protagonista": limpio(p), "otros": [limpio(m) for m in otros],
            "secos": [{"lugar": n, "sitio": lugares[n]["sitio"], "punto": lugares[n]["punto"]} for n in secos], "avisos": avisos}


def _km(a, b):
    return math.hypot(a[0] - b[0], (a[1] - b[1]) * math.cos(math.radians(a[0]))) * 111.2
