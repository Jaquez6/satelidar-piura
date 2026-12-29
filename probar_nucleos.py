"""
Prueba si siguiendo solo la parte fuerte de la lluvia salen más estelas, y mide en cuánta de la lluvia que avanzó sale alguna.
De noche las manchas se juntan y medidas enteras parecen quietas; sus núcleos fuertes pueden mostrar hacia dónde va cada parte.
La llama probar_movimiento.py con los cuadros guardados en archivo/ de R2. Solo lee: no cambia nada de la página.

Todo lo de abajo se fijó el 28-dic-2026, antes de ver un solo resultado con núcleos. Si se cambia algo mirando unos días, se decide con otros.
"""
import io
import math
import os
from datetime import date, timedelta

import numpy as np
from PIL import Image

import movimiento as mv
import probar_lento as pl
import probar_zonas as pz
import zonas
from procesar_cuadro import maximo_3x3

FUERTE = 34                                   # dBZ. Senamhi no da niveles entre 28 y 34: pedir 30 es lo mismo que pedir 34
# Solo para comparar: si alguno sale mejor, hay que comprobarlo con días nuevos. Con más de 8 días se omiten, para no pasar de 40 minutos
OTROS = (28, 39) if int(os.environ.get("DIAS") or 14) <= 8 else ()
MIN_NUCLEO = 12                               # celdas fuertes que debe tener la zona (unos 50 km²)
CERCA_KM = 10                                 # una estela cuenta para un tramo del borde si está a esta distancia o menos
LADO_IGUAL = math.cos(math.radians(46))       # y si va hacia ese lado (45° o menos)
AVANZO = .5                                   # parte del tramo donde, una hora después, ya llovía 5 km más adelante
NUEVOS = date(2026, 12, 29)                   # los rumbos que se aceptan se eligieron mirando los días anteriores
MIN_CASOS, META, MAX_CONTRARIO, MIN_VENTAJA, MIN_COBERTURA = 100, 75, 10, 15, 5

HOY, LENTA, NUCLEOS = "hoy", "lenta", "nucleos"
JUNTAS = {"**Las estelas de hoy**": (HOY,), "Hoy + avance lento": (HOY, LENTA), f"**Hoy + núcleos ({FUERTE} dBZ)**": (HOY, NUCLEOS),
          "Hoy + avance lento + núcleos": (HOY, LENTA, NUCLEOS), **{f"Hoy + núcleos ({u} dBZ)": (HOY, u) for u in OTROS}}
SOLO_HOY, CON_NUCLEOS, TODAS = list(JUNTAS)[0], list(JUNTAS)[2], list(JUNTAS)[3]
NOMBRES = {HOY: "Las estelas de hoy", LENTA: "Avance lento, donde hoy no sale nada", NUCLEOS: f"**Núcleos de {FUERTE} dBZ, donde hoy no sale nada**",
           **{u: f"Núcleos de {u} dBZ" for u in OTROS}}


def leer(png):
    """Niveles guardados en archivo/dbz -> {umbral: malla}. Mismo tratamiento que la imagen de la página (mv.leer)."""
    d = np.asarray(Image.open(io.BytesIO(png))).astype(np.float32)[:mv.LADO_PNG, :mv.LADO_PNG]
    mallas = {}
    for u in (FUERTE, *OTROS):
        nivel = maximo_3x3(np.where(d >= u, np.minimum(1 + (d - u) / 10, 2.5), 0).astype(np.float32))
        mallas[u] = nivel.reshape(mv.N, mv.PASO, mv.N, mv.PASO).mean((1, 3)).astype(np.float32)
    return mallas


def de_hoy(c, serie_manchas, serie_zonas):
    """Las estelas que dibuja la página en este cuadro: lo mismo que hace mv.actualizar. -> [(vx, vy, y, x)]"""
    salida, vistas = [], None
    for mancha, _, d, _ in mv.direcciones(serie_manchas):
        if len(mancha[0]) * mv.KM ** 2 >= zonas.KM2_GRANDE:
            vistas = vistas or zonas.senales(serie_zonas)
            partes = zonas.de_mancha(c, mancha, vistas)[0]
            if partes:
                salida += partes
                continue
        if d and (puntos := mv.borde(c, mancha, d)):
            salida.append([d["vx"], d["vy"], puntos])
    return [(vx, vy, *(np.array(p, float).reshape(-1, 2).T[::-1] + mv.MARGEN)) for vx, vy, p in salida]


def _cerca(y, x, py, px):
    """¿Hay algún punto (py, px) a CERCA_KM o menos de estas celdas?"""
    return bool((((y[:, None] - py) ** 2 + (x[:, None] - px) ** 2) * mv.KM ** 2 <= CERCA_KM ** 2).any())


def _lento(m, r):
    """¿Se pudo medir, y qué ángulo hace con r? -> (paró, grados) o None"""
    return None if m is None else (math.hypot(*m) < 3, abs(math.degrees((math.atan2(m[1], m[0]) - math.atan2(r[1], r[0]) + math.pi) % (2 * math.pi) - math.pi)))


def evaluar(mallas, fuertes, cercano, manchas, por_zonas):
    """mallas: {hora: malla de la página}; fuertes: {hora: leer()}; manchas y por_zonas: lo que ya midieron las otras pruebas.
    -> filas de señales (con 'regla') y una por cuadro con cuánto borde avanzó y en cuánto había estelas ('borde')."""
    horas = sorted(t for t in mallas if t in fuertes)
    cuadros = {t: mv.Cuadro(mallas[t]) for t in horas}
    nucleos = {u: {t: mv.Cuadro(fuertes[t][u]) for t in horas} for u in (FUERTE, *OTROS)}
    guardado, filas, ultimo = {}, [], None
    py, px = pz._celda(*pz.PIURA)

    def atras(q, t, minutos):
        return {k: v for k in minutos if (v := cercano(q, t - timedelta(minutes=k)))}

    def una_vez(que, u, t):
        """Mide una sola vez por cuadro. que: 'rapido' o 'lento'; u: umbral, o None para toda la lluvia."""
        if (que, u, t) not in guardado:
            q, minutos = nucleos[u] if u else cuadros, mv.ATRASOS if que == "rapido" else zonas.ATRASOS_LENTO
            antes = atras(q, t, minutos) if t in q else {}
            listo = mv.alcanza(antes) and (que == "rapido" or len(antes) == len(minutos))
            guardado[que, u, t] = (zonas.medir if que == "rapido" else zonas.medir_lento)(q[t], antes) if listo else None
        return guardado[que, u, t]

    def hora(t):
        return next((h for d in sorted(range(-3, 4), key=abs) if (h := t + timedelta(minutes=d)) in cuadros), None)

    def serie(mide, t, saltos):
        s = [mide(h) if (h := hora(t - timedelta(minutes=k))) else None for k in saltos]
        while s and s[-1] is None:
            s.pop()
        return [] if any(m is None for m in s) else s

    for t in horas:
        if ultimo and t - ultimo < timedelta(minutes=pl.CADA - 3):
            continue
        c, luego = cuadros[t], {k: cercano(cuadros, t + timedelta(minutes=k)) for k in (15, 30, 60)}
        serie_m, serie_z = (serie(q.get, t, range(0, 5 * n, 5)) for q, n in ((manchas, mv.SEGUIDOS), (por_zonas, mv.SEGUIDOS + 1)))
        if any(q is None for q in luego.values()) or len(serie_m) < mv.SEGUIDOS or len(serie_z) < mv.SEGUIDOS:
            continue
        ultimo = t
        grande, chica = np.zeros_like(c.lluvia), np.zeros_like(c.lluvia)
        for m, _ in serie_m[0]:
            (grande if len(m[0]) * mv.KM ** 2 >= zonas.KM2_GRANDE else chica)[m] = True
        estelas = {HOY: de_hoy(c, serie_m, serie_z)}
        con = zonas._por_zona(grande.astype(np.float32)) >= zonas.MIN_LLUVIA
        hoy = zonas.senales(serie_z)[2]

        def nuevas(vx, vy, clara):            # solo donde hoy no se dibuja nada
            salida = []
            for i, j in zip(*np.nonzero(con & clara & ~hoy)):
                kmh = math.hypot(vx[i, j], vy[i, j])
                y, x = zonas.borde(c, grande, i, j, vx[i, j] / kmh, vy[i, j] / kmh)
                if len(x) >= zonas.MIN_BORDE and not any(_cerca(y, x, e[2], e[3]) for e in estelas[HOY]):
                    salida.append((float(vx[i, j]), float(vy[i, j]), y.astype(float), x.astype(float)))
            return salida

        lento = serie(lambda h: una_vez("lento", None, h), t, (0, 10, 20)) if con.any() else []
        estelas[LENTA] = nuevas(lento[0]["vx"], lento[0]["vy"], zonas.lentas_firmes(lento)) if len(lento) > 1 else []
        for u in (FUERTE, *OTROS):
            hay = zonas._por_zona((nucleos[u][t].lluvia & grande).astype(np.float32)) >= MIN_NUCLEO
            estelas[NUCLEOS if u == FUERTE else u] = []
            if not (con & hay).any():
                continue
            # Primero la regla de la página, aplicada a los núcleos; donde no dé nada, la del avance lento
            vx, vy, clara = np.zeros(con.shape), np.zeros(con.shape), np.zeros(con.shape, bool)
            if len(s := serie(lambda h: una_vez("lento", u, h), t, (0, 10, 20))) > 1:
                vx, vy, clara = s[0]["vx"], s[0]["vy"], zonas.lentas_firmes(s)
            if len(s := serie(lambda h: una_vez("rapido", u, h), t, range(0, 5 * mv.SEGUIDOS + 5, 5))) >= mv.SEGUIDOS:
                ax, ay, a, _ = zonas.senales(s)
                vx, vy, clara = np.where(a, ax, vx), np.where(a, ay, vy), clara | a
            estelas[NUCLEOS if u == FUERTE else u] = nuevas(vx, vy, clara & hay)

        # Hacia dónde fue después, medido igual para todas: con toda la lluvia. Y aparte, el núcleo
        t30, algo = hora(t + timedelta(minutes=30)), any(estelas.values())
        real = zonas.medir_lento(luego[30], {30: c, 15: luego[15]}) if algo else None
        n = nucleos[FUERTE]
        real_n = zonas.medir_lento(n[t30], {30: n[t], 15: cercano(n, t + timedelta(minutes=15))}) if estelas[NUCLEOS] else None
        real60 = zonas.medir_lento(luego[60], {60: c, 30: luego[30]}) if grande.any() or chica.any() else None

        def en(r, i, j):
            return (float(r["vx"][i, j]), float(r["vy"][i, j])) if r is not None and r["error"][i, j] <= zonas.MAX_ERROR + .15 else None

        for regla, lista in estelas.items():
            for vx, vy, y, x in lista:
                kmh = math.hypot(vx, vy)
                i, j = (int(np.clip((q.mean() - zonas.BLOQUE / 2) // zonas.BLOQUE, 0, zonas.LADO - 2)) for q in (y, x))
                f = {"t": t, "regla": regla, "vx": vx, "vy": vy, "kmh": kmh, "y": y.mean(), "x": x.mean(),
                     **{f"llego{h}": pl._llego(luego[h], y, x, vx / kmh, vy / kmh) for h in (30, 60)}}
                for clave, r in (("30", real), ("_nucleo", real_n if regla == NUCLEOS else None)):
                    if q := _lento(en(r, i, j), (vx, vy)):
                        f["paro" + clave] = q[0]
                        if not q[0]:
                            f["error" + clave] = q[1]
                filas.append(f)

        # Cobertura: cada tramo del borde de la lluvia, mirando a los cuatro lados
        borde = {}                            # (grupo, juntas) -> celdas [avanzó, con estela, con estela al contrario, no avanzó, con estela]
        toda = grande | chica
        for i, j in np.ndindex(zonas.LADO - 1, zonas.LADO - 1):
            b = slice(i * zonas.BLOQUE + zonas.BLOQUE // 2, (i + 1) * zonas.BLOQUE + zonas.BLOQUE // 2), slice(j * zonas.BLOQUE + zonas.BLOQUE // 2, (j + 1) * zonas.BLOQUE + zonas.BLOQUE // 2)
            if not toda[b].any():
                continue
            es_grande = grande[b].sum() >= chica[b].sum()
            for dx, dy in pl.LADOS:
                y, x = zonas.borde(c, toda, i, j, dx, dy)
                if len(x) < zonas.MIN_BORDE:
                    continue
                avanzo = pl._llego(luego[60], y, x, dx, dy) >= AVANZO
                m = en(real60, i, j)
                viajo = avanzo and m is not None and math.hypot(*m) >= zonas.MIN_KMH_LENTO and (m[0] * dx + m[1] * dy) / math.hypot(*m) >= LADO_IGUAL
                hacia = {r: [(e[0] * dx + e[1] * dy) / math.hypot(e[0], e[1]) for e in q if _cerca(y, x, e[2], e[3])] for r, q in estelas.items()}
                grupos = ["todo", "grandes" if es_grande else "chicas"] + (["viajo"] if viajo else [])
                if math.hypot(y.mean() - py, x.mean() - px) * mv.KM < 50:
                    grupos.append("piura")
                for nombre, reglas in JUNTAS.items():
                    cosenos = [k for r in reglas for k in hacia[r]]
                    con_estela, contraria = any(k >= LADO_IGUAL for k in cosenos), any(k <= -LADO_IGUAL for k in cosenos)
                    suma = np.array([avanzo, avanzo and con_estela, avanzo and contraria and not con_estela, not avanzo, not avanzo and con_estela], float) * len(x)
                    for g in grupos:
                        borde[g, nombre] = borde.get((g, nombre), 0) + suma
        filas.append({"t": t, "borde": borde})
    return filas


# ------------------------------------------------------------------ Informe ---
def _suma(cuadros, grupo, nombre):
    return sum((f["borde"][grupo, nombre] for f in cuadros if (grupo, nombre) in f["borde"]), np.zeros(5))


def _de(a, b):
    return f"{100 * a / b:.0f} %" if b else "-"


def _cubierto(cuadros, grupo, nombre):
    s = _suma(cuadros, grupo, nombre)
    return 100 * s[1] / s[0] if s[0] else float("nan")


CABEZA = ["| | Señales | Por cuadro | Siguió igual, 30 min | Al lado contrario | Se frenó | No se pudo medir | Ya llovía 5 km adelante, 30 min | 60 min |",
          "|---|---|---|---|---|---|---|---|---|"]


def _fila(nombre, q, n):
    err = [f["error30"] for f in q if "error30" in f]
    return (f"| {nombre} | {len(q)} | {len(q) / max(1, n):.1f} | {pz._pct([e <= 45 for e in err])} de {len(err)} | {pz._pct([e > 90 for e in err])} | "
            f"{pz._pct([f['paro30'] for f in q if 'paro30' in f])} | {pz._pct(['paro30' not in f for f in q])} | {pz._pct([f['llego30'] for f in q])} | {pz._pct([f['llego60'] for f in q])} |")


def _condiciones(q, cuadros):
    """Lo que debe cumplir para publicarse. -> [(texto, cumple)]"""
    err = [f["error30"] for f in q if "error30" in f]
    s = _suma(cuadros, "todo", SOLO_HOY)
    base = 100 * s[0] / max(1, s[0] + s[3])   # borde que avanza, en general
    bien, otro = (100 * np.mean([p(e) for e in err]) if err else float("nan") for p in (lambda e: e <= 45, lambda e: e > 90))
    llego = 100 * np.mean([f["llego60"] >= AVANZO for f in q]) if q else float("nan")
    antes, ahora = (_cubierto(cuadros, "todo", k) for k in (SOLO_HOY, CON_NUCLEOS))
    return [(f"Siguió hacia el mismo lado media hora después: {bien:.0f} % de {len(err)} (meta, {META} % o más)", bien >= META),
            (f"Fue al lado contrario: {otro:.0f} % (meta, {MAX_CONTRARIO} % o menos)", otro <= MAX_CONTRARIO),
            (f"La lluvia avanzó en una hora donde salió la estela: {llego:.0f} %; en cualquier borde, {base:.0f} % (meta, {MIN_VENTAJA} puntos más)", llego >= base + MIN_VENTAJA),
            (f"Lluvia que avanzó y tuvo alguna estela: de {antes:.0f} a {ahora:.0f} % (meta, {MIN_COBERTURA} puntos más)", ahora - antes >= MIN_COBERTURA)]


def informe(filas, sin_dbz=0):
    s = ["## Núcleos fuertes y cobertura"]
    con, cuadros = [f for f in filas if "regla" in f], [f for f in filas if "borde" in f]
    if not cuadros:
        return "\n".join(s + ["\nNo hubo cuadros para medir."])
    def dia(f):
        return pz._local(f["t"]).date()
    def nuevo(f):
        return dia(f) >= NUEVOS
    grupo = {r: [f for f in con if f["regla"] == r] for r in NOMBRES}
    casos = sum("error30" in f and nuevo(f) for f in grupo[NUCLEOS])
    if casos < MIN_CASOS:
        s.append(f"\n**FALTAN DÍAS NUEVOS: {casos} casos desde el {NUEVOS:%d-%m}; hacen falta {MIN_CASOS}.** Los días anteriores salen abajo y sirven para saber si vale la pena, "
                 "pero no deciden: los rumbos que se aceptan se eligieron mirándolos.")
    else:
        c = _condiciones([f for f in grupo[NUCLEOS] if nuevo(f)], [f for f in cuadros if nuevo(f)])
        s += [f"\n**{'PASA' if all(k for _, k in c) else 'NO PASA'}, con los días desde el {NUEVOS:%d-%m}:**\n"] + [f"- {'Sí' if k else 'NO'}. {x}" for x, k in c]
    c = _condiciones(grupo[NUCLEOS], cuadros)
    s += [f"\nCon todos los días cumple {sum(k for _, k in c)} de {len(c)}:\n"] + [f"- {'Sí' if k else 'NO'}. {x}" for x, k in c]
    s.append(f"\n{len(cuadros)} cuadros medidos, uno cada {pl.CADA} minutos." + (f" {sin_dbz} cuadros del archivo no tienen dBZ guardados y no entran." if sin_dbz else ""))

    s += ["\n### Cobertura: de la lluvia que avanzó en la hora siguiente, en cuánta salió alguna estela hacia ese lado\n",
          f"Avanzó: una hora después llovía 5 km más adelante en la mitad del tramo o más. Incluye lluvia que solo creció, así que no se espera llegar a 100 %. Con estela: a {CERCA_KM} km o menos.\n",
          "| | Toda la lluvia | Manchas grandes | Manchas chicas | Solo la que se desplazó | A menos de 50 km de Piura | Salió al lado contrario | Salió donde no avanzó |", "|---|---|---|---|---|---|---|---|"]
    for nombre in JUNTAS:
        t = _suma(cuadros, "todo", nombre)
        s.append(f"| {nombre} | " + " | ".join(_de(*_suma(cuadros, g, nombre)[[1, 0]]) for g in ("todo", "grandes", "chicas", "viajo", "piura")) + f" | {_de(t[2], t[0])} | {_de(t[4], t[3])} |")

    s += ["\n### Acierto de cada estela\n", *CABEZA] + [_fila(NOMBRES[r], q, len(cuadros)) for r, q in grupo.items()]
    q = [f for f in grupo[NUCLEOS] if "error_nucleo" in f]
    s.append(f"\nMirando solo el núcleo y no toda la lluvia, siguió hacia el mismo lado en {pz._pct([f['error_nucleo'] <= 45 for f in q])} de {len(q)}.")

    s += [f"\n### Núcleos de {FUERTE} dBZ, por partes\n", *CABEZA]
    dias = sorted({dia(f) for f in cuadros})
    partes = [(f"{d:%d-%m}", lambda f, d=d: dia(f) == d) for d in dias] + [(n, lambda f, a=a, b=b: a <= pz._local(f["t"]).hour < b) for a, b, n in pz.BLOQUES]
    s += [_fila(n, e, sum(map(si, cuadros))) for n, si in partes if (e := [f for f in grupo[NUCLEOS] if si(f)])]
    s += [_fila(n, e, len(cuadros)) for a, b, n in ((0, 7, "Menos de 7 km/h"), (7, 10, "7 a 10 km/h"), (10, 99, "10 km/h o más")) if (e := [f for f in grupo[NUCLEOS] if a <= f["kmh"] < b])]
    s += [_fila(f"Rumbo {r}", e, len(cuadros)) for r in pz.RUMBOS if (e := [f for f in grupo[NUCLEOS] if pz._rumbo(f) == r])]
    s += ["\n### Cobertura por día y hora (toda la lluvia)\n", "| | Hoy | Hoy + núcleos | Hoy + avance lento + núcleos |", "|---|---|---|---|"]
    for n, si in partes:
        if e := [f for f in cuadros if si(f)]:
            s.append(f"| {n} | " + " | ".join(_de(*_suma(e, "todo", k)[[1, 0]]) for k in (SOLO_HOY, CON_NUCLEOS, TODAS)) + " |")

    py, px = pz._celda(*pz.PIURA)
    def cerca(q):
        return [f for f in q if math.hypot(f["y"] - py, f["x"] - px) * mv.KM < 50]
    def lista(q):
        t = ["| Día y hora | Regla | Desde Piura | Rumbo | km/h | Ya llovía 5 km adelante, 30 min | 60 min |", "|---|---|---|---|---|---|---|"]
        for f in q:
            lado = pz.RUMBOS[round(math.atan2(f["y"] - py, f["x"] - px) / (math.pi / 4)) % 8]
            t.append(f"| {pz._local(f['t']):%d-%m %H:%M} | {({HOY: 'hoy', LENTA: 'lento', NUCLEOS: 'núcleos'})[f['regla']]} | {math.hypot(f['y'] - py, f['x'] - px) * mv.KM:.0f} km al {lado} | "
                     f"{pz._rumbo(f)} | {f['kmh']:.0f} | {f['llego30']:.0%} | {f['llego60']:.0%} |")
        return t
    caso = [f for f in cerca(con) if f["regla"] in (HOY, LENTA, NUCLEOS) and dia(f) == date(2026, 12, 28) and 1840 <= int(f"{pz._local(f['t']):%H%M}") <= 2030]
    s += ["\n### El caso de Piura: 28-dic, de 6:40 a 8:30 p. m., a menos de 50 km\n"] + (lista(caso) if caso else ["Ninguna regla dio señal, o ese día no está en la prueba."])
    s += ["\n### Núcleos a menos de 50 km de Piura (las últimas 40)\n"] + lista(cerca(grupo[NUCLEOS])[-40:])
    return "\n".join(s)
