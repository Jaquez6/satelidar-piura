"""
Prueba qué tan confiable es la dirección de la lluvia, con los cuadros guardados en archivo/ de R2.
Solo lee: no cambia nada de la página. Se lanza a mano desde GitHub, pestaña Actions.
"""
import math
import os
import re
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import movimiento as mv
import probar_crecimiento
import probar_lento
import probar_variables
import probar_zonas
import r2_sync

DIAS = int(os.environ.get("DIAS") or 14)
RUMBOS = ["E", "SE", "S", "SO", "O", "NO", "N", "NE"]
PLAZOS = (15, 30, 60)


def rumbo(vx, vy):
    return RUMBOS[round(math.atan2(vy, vx) / (math.pi / 4)) % 8]


def cercano(cuadros, t):
    """El cuadro a 3 minutos o menos de t, o None."""
    for d in sorted(range(-3, 4), key=abs):
        c = cuadros.get(t + timedelta(minutes=d))
        if c is not None:
            return c
    return None


def evaluar(mallas):
    """{hora_utc: malla} -> lista de mediciones."""
    cuadros = {t: mv.Cuadro(m) for t, m in mallas.items()}
    medidas, filas = {}, []
    for t, c in cuadros.items():
        antes = {k: cercano(cuadros, t - timedelta(minutes=k)) for k in mv.ATRASOS}
        antes = {k: q for k, q in antes.items() if q}
        if mv.alcanza(antes):
            medidas[t] = mv.medir_todas(c, antes)
    for t, c in sorted(cuadros.items()):
        serie = [cercano(medidas, t - timedelta(minutes=5 * i)) for i in range(mv.SEGUIDOS)]
        if any(s is None for s in serie):
            continue
        for mancha, medida, d, _ in mv.direcciones(serie):
            m = {**medida, **(d or {}), "clara": bool(d), "t": t}
            y, x = mancha
            for h in PLAZOS:
                g = cercano(cuadros, t + timedelta(minutes=h))
                if not g:
                    continue
                yy = (y + round(m["vy"] * h / 60 / mv.KM)).astype(int)
                xx = (x + round(m["vx"] * h / 60 / mv.KM)).astype(int)
                m[f"mov{h}"] = float(g.cerca[yy, xx].mean())
                m[f"quieta{h}"] = float(g.cerca[y, x].mean())
                if h == 30:                              # ¿siguió hacia el mismo lado?
                    s = mv._calces(c, g, mancha, h)
                    k = int(s.argmax())
                    fx, fy = map(float, mv.VELOCIDADES[k])
                    if s[k] > mv.MIN_CALCE * c.suave[mancha].sum() and math.hypot(fx, fy) >= 6:
                        a = abs(math.atan2(fy, fx) - math.atan2(m["vy"], m["vx"]))
                        m["error"] = math.degrees(min(a, 2 * math.pi - a))
            filas.append(m)
    return filas


def media(filas, campo):
    v = [f[campo] for f in filas if campo in f]
    return f"{100 * sum(v) / len(v):.0f} %" if v else "-"


def mediana(v):
    return sorted(v)[len(v) // 2] if v else 0


def fila_de(nombre, filas):
    claras = [f for f in filas if f["clara"]]
    r = Counter(rumbo(f["vx"], f["vy"]) for f in claras).most_common(3)
    err = [f["error"] for f in claras if "error" in f]
    bien = f"{100 * sum(e <= 45 for e in err) / len(err):.0f} % de {len(err)}" if err else "-"
    return (f"| {nombre} | {len(filas)} | {len(claras)} | {' '.join(f'{a} {b}' for a, b in r) or '-'} | "
            f"{mediana([f['kmh'] for f in claras]):.0f} | {bien} | "
            + " | ".join(f"{media(claras, f'mov{h}')} / {media(claras, f'quieta{h}')}" for h in PLAZOS) + " |")


def informe(filas):
    cab = ["Manchas", "Con dirección", "Rumbos", "km/h (mediana)", "Siguió igual a 30 min (45° o menos)",
           "15 min mov/quieta", "30 min", "60 min"]
    def tabla(titulo, grupos):
        return [f"\n### {titulo}\n", "| | " + " | ".join(cab) + " |", "|" + "---|" * (len(cab) + 1)] + \
               [fila_de(n, g) for n, g in grupos if g]
    dias, claras = defaultdict(list), [f for f in filas if f["clara"]]
    for f in filas:
        dias[(f["t"] - timedelta(hours=5)).strftime("%a %d-%m")].append(f)
    return "\n".join(
        ["## Prueba del movimiento de la lluvia"]
        + tabla("Por día (hora de Perú)", list(dias.items()) + [("**Total**", filas)])
        + tabla("Por velocidad (solo con dirección clara)", [
            ("Lenta (menos de 15)", [f for f in claras if f["kmh"] < 15]),
            ("Media (15 a 30)", [f for f in claras if 15 <= f["kmh"] < 30]),
            ("Rápida (30 o más)", [f for f in claras if f["kmh"] >= 30])]))


def medir_dia(dia, claves):
    """Todas las pruebas de un día. claves: {hora: archivo}, con un rato antes y después para que no falten cuadros."""
    s3 = r2_sync._cliente()
    ini = datetime(dia.year, dia.month, dia.day, tzinfo=timezone.utc)
    fin = ini + timedelta(days=1)
    with ThreadPoolExecutor(r2_sync.HILOS) as hilos:
        datos = hilos.map(lambda k: s3.get_object(Bucket=r2_sync._bucket(), Key=k)["Body"].read(), claves.values())
        mallas = {t: mv.leer(b) for t, b in zip(claves, datos)}
    pruebas = (evaluar(mallas), probar_crecimiento.evaluar(mallas, cercano), probar_zonas.evaluar(mallas, cercano), probar_lento.evaluar(mallas, cercano))
    return dia, len(mallas), [[f for f in filas if ini <= f["t"] < fin] for filas in pruebas]


def main():
    s3, desde = r2_sync._cliente(), datetime.now(timezone.utc) - timedelta(days=DIAS)
    claves = {}
    for d in range(DIAS + 1):
        dia = (desde + timedelta(days=d)).strftime("%Y-%m-%d")
        for k in r2_sync._listar(s3, f"{r2_sync.ARCHIVO}{dia}/"):
            m = re.search(r"_(\d{8})-(\d{4})_.*_lluvia\.png$", k)
            if m:
                t = datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M").replace(tzinfo=timezone.utc)
                claves[t] = k
    print(f"{len(claves)} cuadros en el archivo.", flush=True)

    # Cada día por separado, varios a la vez: el Action se corta a los 40 minutos
    filas, crecen, zonas, lentas = [], [], [], []
    borde = timedelta(minutes=80)
    dias = sorted({t.date() for t in claves})
    partes = [{t: k for t, k in sorted(claves.items())
               if (ini := datetime(d.year, d.month, d.day, tzinfo=timezone.utc)) - borde <= t < ini + timedelta(days=1) + borde} for d in dias]
    with ProcessPoolExecutor(os.cpu_count()) as procesos:
        for dia, cuantos, medidas in procesos.map(medir_dia, dias, partes):
            for lista, nuevas in zip((filas, crecen, zonas, lentas), medidas):
                lista += nuevas
            print(f"{dia}: {cuantos} cuadros, {len(medidas[0])} manchas", flush=True)

    texto = probar_lento.informe(lentas) + "\n" + probar_variables.informe(lentas, DIAS) + "\n\n" + informe(filas) + "\n" + probar_crecimiento.informe(crecen) + "\n" + probar_zonas.informe(zonas)
    print(texto)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write(texto + "\n")


if __name__ == "__main__":
    main()
