"""
Escribe el guion del video diario con lo que encontró detectar.py, y decide en qué segundo pasa cada cosa.

Las frases son nuestras; los datos solo llenan los espacios. No se pide visitar la página (César): el logo a la vista basta. No interviene ninguna IA que redacte: así no puede inventar.
Para agregar o cambiar frases, solo hay que tocar FRASES. La primera de cada grupo es la que aprobó César.
"""
import math
from datetime import datetime, timedelta, timezone

LIMA = timezone(timedelta(hours=-5))
CELESTE, ROJO, BLANCO = "#6cc6ff", "#ff5a5f", "#ffffff"
LARGO = 38                    # segundos: si el guion se pasa, se quita el contraste

# Lo que llueve en un mes normal, de enero a diciembre, en mm. Es lo que le da sentido al número. Piura: promedio que publica Senamhi en su
# página del pronóstico (sin periodo ni estación). Un lugar sin su dato oficial se queda sin esta frase: no se estima
NORMALES = {"Piura": [42, 41, 66, 53, 15, 7, 0, 0, 0, 1, 1, 9]}
MESES = "enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre".split()

# {c} lugar, {mm} milímetros, {t} en cuánto tiempo, {i} cuándo empezó, {f} hasta cuándo, {p} hora más fuerte, {n} días
FRASES = {
    "numero": ["En {c} cayeron {mm} {t}.", "{mm} cayeron en {c} {t}."],
    "racha": ["En la última semana, {c} ya tuvo {n} días con más de {tope} milímetros."],
    "normal": ["En un {mes} normal caen unos {n}, en todo el mes."],
    "avance": ["La lluvia empezó {i}, y siguió hasta {f}."],
    "sigue": ["La lluvia empezó {i}, y {f} seguía lloviendo."],
    "ratos": ["Llovió por ratos, desde {i} hasta {f}."],
    "pico": ["Lo más fuerte fue {p}: {mm} en una sola hora.", "La hora más fuerte fue {p}: cayeron {mm}."],
    "pico_medido": ["Lo más fuerte que se midió fue {p}: {mm} en una sola hora."],      # a la estación le falta alguna hora
    "otro": ["En {c} cayeron {mm}."],
    "otros": ["También llovió fuerte en {c}, con {mm}, y en {c2}, con {mm2}."],
    "contraste": ["En {c}, en cambio, la estación no registró lluvia."],
    "cierre_seco": ["{h}, en {c} ya no llovía."],
    "cierre_lluvia": ["{h}, en {c} seguía lloviendo."],
    "cierre": ["Así está el norte ahora."],          # si la estación y el radar no dicen lo mismo
}

# ---------------------------------------------------------------- Números y horas en palabras
_U = ("cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciséis diecisiete dieciocho diecinueve veinte "
      "veintiuno veintidós veintitrés veinticuatro veinticinco veintiséis veintisiete veintiocho veintinueve").split()
_D = {3: "treinta", 4: "cuarenta", 5: "cincuenta", 6: "sesenta", 7: "setenta", 8: "ochenta", 9: "noventa"}
_C = {1: "ciento", 2: "doscientos", 3: "trescientos", 4: "cuatrocientos", 5: "quinientos", 6: "seiscientos", 7: "setecientos", 8: "ochocientos", 9: "novecientos"}


def palabras(n):
    if n < 30:
        return _U[n]
    if n < 100:
        return _D[n // 10] + (f" y {_U[n % 10]}" if n % 10 else "")
    if n == 100:
        return "cien"
    return _C[n // 100] + (f" {palabras(n % 100)}" if n % 100 else "")


def ante_nombre(n):
    """Delante de un sustantivo masculino: un milímetro, veintiún milímetros, treinta y un milímetros."""
    t = palabras(n)
    return t[:-9] + "veintiún" if t.endswith("veintiuno") else t[:-1] if t.endswith("uno") else t


def milimetros(mm, exacto=True):
    """exacto: 79,2 -> 'más de setenta y nueve'. Si no, redondeado."""
    n = int(mm) if exacto else round(mm)
    return ("más de " if exacto and round(mm - n, 1) else "") + ante_nombre(n) + (" milímetro" if n == 1 else " milímetros")


def lima(k):
    return datetime.fromtimestamp(k * 3600, LIMA)


def parte(h):
    return "de la noche" if h == 0 or h >= 19 else "de la madrugada" if h < 6 else "de la mañana" if h < 12 else "de la tarde"


def reloj(h):
    d = h % 12 or 12
    return ("la " if d == 1 else "las ") + palabras(d).replace("uno", "una")


def en_punto(k, articulo="a "):
    """'a las once de la mañana', 'el mediodía', 'la medianoche'."""
    h = lima(k).hour
    if h == 12:
        return ("al " if articulo else "el ") + "mediodía"
    if h == 0:
        return articulo + "la medianoche"
    return f"{articulo}{reloj(h)} {parte(h)}"


def cuando_empezo(k, ahora):
    """La hora k mide desde k-1. 'anoche, después de las ocho'"""
    a, hoy = lima(k - 1), lima(ahora).date()
    entre = f"después de {reloj(a.hour)}"
    ayer = (a.date() - hoy).days == -1
    if ayer:
        dia = "anoche" if a.hour >= 19 else "ayer en la tarde" if a.hour >= 12 else "ayer en la mañana" if a.hour >= 6 else "ayer en la madrugada"
    else:
        dia = "hoy en la madrugada" if a.hour < 6 else "esta mañana" if a.hour < 12 else "esta tarde" if a.hour < 19 else "esta noche"
    return f"{dia}, {entre}"


def franja(k):
    """'de ocho a nueve de la mañana'"""
    a, b = lima(k - 1).hour, lima(k).hour
    sin = lambda h: reloj(h).split(" ", 1)[1]
    fin = "mediodía" if b == 12 else f"medianoche" if b == 0 else None
    if fin:
        return f"de {sin(a)} {parte(a)} {'al' if b == 12 else 'a la'} {fin}"
    if parte(a) != parte(b):
        return f"de {sin(a)} {parte(a)} a {sin(b)} {parte(b)}"
    return f"de {sin(a)} a {sin(b)} {parte(b)}"


def corta(k):
    h = lima(k).hour
    return f"{h % 12 or 12} {'a. m.' if h < 12 else 'p. m.'}"


def reloj_corto(k):
    t = lima(k)
    return f"{t.hour % 12 or 12}:{t.minute:02d} {'a. m.' if t.hour < 12 else 'p. m.'}"


def nombre(m):
    """Un lugar poco conocido se dice con su distrito."""
    return m["lugar"] if m["base"] < 100 or m["lugar"] == m["distrito"] else f"{m['lugar']}, en {m['distrito']},"


# ---------------------------------------------------------------- Guion
def armar(h, seco=None, vuelta=0, radar=None):
    """h: lo que devuelve detectar.buscar. seco: {'lugar','sitio'} ya confirmado con el radar, o None. radar: si ahora ve lluvia encima.
    El orden es el que aprobó César: cuánto cayó, qué tan fuera de lo normal es, cómo pasó, dónde no, y cómo está ahora."""
    p, guion = h["protagonista"], []
    uno = lambda x: f"{x:.1f}".replace(".", ",")

    def decir(tipo, m=None, cartel=None, **q):
        v = FRASES[tipo][vuelta % len(FRASES[tipo])]
        t = v.format(**q).replace(",.", ".").replace(",,", ",").replace(",:", ":")
        guion.append({"tipo": tipo.split("_")[0] if tipo.startswith("cierre") else tipo, "voz": t[0].upper() + t[1:], "lugar": m and m["lugar"], "lat": m and m["sitio"][0], "lon": m and m["sitio"][1], "cartel": cartel and {**cartel, "punto": (m or p)["punto"], "lugar": (m or p)["lugar"]}, "texto": (t[0].upper() + t[1:]).replace("lluvia punto pe", "lluvia.pe")})

    largo = p["ter"] - p["ini"] + 1
    cartel = {"titulo": p["lugar"], "dato": uno(p["mm"]) + " mm", "nota": "en 24 horas", "color": CELESTE}
    if p["racha"]:
        decir("racha", p, cartel, c=nombre(p), n=palabras(p["racha"]), tope=palabras(p["base"]))
    else:
        decir("numero", p, cartel, c=nombre(p), mm=milimetros(p["mm"]), t="en menos de un día" if largo <= 20 else "en veinticuatro horas")
    mes = lima(h["hora"]).month - 1
    normal = NORMALES.get(p["lugar"], [None] * 12)[mes]
    if normal and p["mm"] > normal:
        decir("normal", p, {"titulo": f"Normal de {MESES[mes]}", "dato": f"{normal} mm", "nota": "en todo el mes", "color": BLANCO}, mes=MESES[mes], n=palabras(normal))
    contador = {"titulo": p["lugar"], "dato": "", "nota": f"desde las {corta(p['ini'] - 1)}".replace("las 1 ", "la 1 "), "color": CELESTE, "serie": p["serie"]}
    # Con la lluvia ya en marcha al abrir la ventana de 24 horas no se sabe cuándo empezó: no se dice
    if p["ini"] > p["fin"] - 22:
        i = cuando_empezo(p["ini"], h["hora"])
        if p["secas"] >= 4:
            decir("ratos", p, contador, i=i, f=en_punto(p["ter"], ""))
        elif p["sigue"]:
            decir("sigue", p, contador, i=i, f=en_punto(p["ter"]))
        else:
            decir("avance", p, contador, i=i, f=en_punto(p["ter"], ""))
    if p["picoMm"] >= 8 and largo >= 3:
        decir("pico_medido" if p["faltan"] else "pico", p, {"titulo": p["lugar"], "dato": uno(p["picoMm"]) + " mm", "nota": f"de {corta(p['pico'] - 1)} a {corta(p['pico'])}", "color": ROJO},
              p=franja(p["pico"]), mm=milimetros(p["picoMm"], False))
    o = [m for m in h["otros"] if not m.get("duda")]       # lo dudoso se avisa en la propuesta, no se dice en el video
    if len(o) == 1:
        decir("otro", o[0], {"titulo": o[0]["lugar"], "dato": uno(o[0]["mm"]) + " mm", "nota": "en 24 horas", "color": CELESTE}, c=nombre(o[0]), mm=milimetros(o[0]["mm"]))
    elif o:
        decir("otros", o[0], {"titulo": f"{o[0]['lugar']} · {o[1]['lugar']}", "dato": f"{uno(o[0]['mm'])} · {uno(o[1]['mm'])} mm", "nota": "en 24 horas", "color": CELESTE},
              c=nombre(o[0]), mm=milimetros(o[0]["mm"]), c2=nombre(o[1]), mm2=milimetros(o[1]["mm"]))
    if seco:
        decir("contraste", seco, {"titulo": seco["lugar"], "dato": "0 mm", "nota": "en 24 horas", "color": BLANCO}, c=seco["lugar"])
    ahora = "seco" if radar is False and p.get("seca") else "lluvia" if radar and p.get("seca") is False else None
    decir("cierre_" + ahora if ahora else "cierre", None, {"titulo": p["lugar"], "dato": uno(p["mm"]) + " mm", "nota": "en 24 horas", "color": CELESTE}, c=p["lugar"], h=en_punto(h["hora"]))
    if seco and sum(len(f["voz"]) for f in guion) / 15 + len(guion) * PAUSA + FINAL > LARGO:
        guion = [f for f in guion if f["tipo"] != "contraste"]
    return guion


# ---------------------------------------------------------------- Tiempos: la voz manda
PAUSA, INICIO, FINAL = .32, .25, 1.6
SALTO = 1.5                   # la transición de ahora al inicio de la lluvia
ABRE = 2.4                    # cuánto tarda el mapa en abrirse


def tiempos(h, guion, duraciones, fps):
    """Pone cada frase en su segundo, y con eso mueve la cámara y la hora que muestra el mapa."""
    p, t = h["protagonista"], INICIO
    for f, d in zip(guion, duraciones):
        f["ini"], f["fin"] = round(t, 3), round(t + d, 3)
        t = f["fin"] + PAUSA
    de = {f["tipo"]: f for f in guion}
    avance = de.get("avance") or de.get("sigue") or de.get("ratos")
    pico, cerca = de.get("pico") or de.get("pico_medido"), [f for f in guion if f["tipo"] in ("numero", "racha", "normal", "avance", "sigue", "ratos", "pico", "pico_medido")]
    abre = cerca[-1]["fin"] - 1.2                          # empieza antes de terminar: al nombrar otro lugar, ya está a la vista
    dura = math.ceil(max(guion[-1]["fin"] + FINAL, abre + ABRE + 3.5) * fps) / fps

    # La hora del mapa: [segundo, hora]. Abre con lo más fuerte, se salta al inicio de la lluvia y desde ahí el tiempo solo avanza:
    # rápido hasta la hora más fuerte, lento mientras se habla de ella, y otra vez rápido hasta ahora
    ahora, ini = h["hora"], h.get("desde") or p["ini"] - 1
    antes = max(i for i, f in enumerate(guion) if f["tipo"] in ("numero", "racha", "normal"))      # la última frase antes de contar la historia
    a = guion[antes + 1]["ini"] - .35
    hora = [[a, ini - .15], [a + SALTO * .6, ini]]
    if avance:
        meta = p["pico"] - 1 if pico and p["pico"] - 1 > ini else min(ini + 1, p["ter"]) if pico else p["ter"]
        hora.append([max(a + 3, avance["fin"]), meta])
    if pico:
        hora.append([max(hora[-1][0] + 1.5, pico["fin"]), max(p["pico"], hora[-1][1] + .3)])
    if ahora > hora[-1][1]:
        hora.append([dura - 1.4, ahora])
    dia = (lima(ini).date() - lima(ahora).date()).days
    # Abre con la tormenta en su hora más fuerte, no con el cielo de ahora, que puede estar ya despejado
    fuerte = max(p["pico"] - 1, ini)
    salto = {"ini": a, "fin": a + SALTO, "antes": [fuerte, fuerte + .5], "texto": f"{reloj_corto(ini)}",
             "titulo": ("Anoche" if lima(ini).hour >= 19 else "Ayer") if dia == -1 else "Hoy" if dia == 0 else f"{lima(ini).day} de diciembre"}

    # Un solo movimiento: se va abriendo sobre el lugar y al final suelta todo el norte
    lat, lon = p["sitio"]
    centro = [-5.17, max(-81.6, min(-79.8, lon))]
    a, b = 2.3, 1.35
    camara = [[-1, lat + .55 / 2 ** a, lon, a + .09], [0, lat + .55 / 2 ** a, lon, a],
              [abre, lat + .55 / 2 ** b + (centro[0] - lat) * .06, lon + (centro[1] - lon) * .06, b], [abre + ABRE, *centro, 0], [dura + 1, *centro, 0]]
    carteles, total = [], [[k, round(sum(x for _, x in p["serie"][:i + 1]), 1)] for i, (k, _) in enumerate(p["serie"])]
    for i, f in enumerate(guion):
        if f["tipo"] == "pico" or f["tipo"] == "pico_medido":
            continue                                       # va dentro del contador, para que no se corte
        hasta = guion[i + 1]["ini"] - .22 if i + 1 < len(guion) else dura + 1
        c = {**f["cartel"], "ini": f["ini"] - .2 if i else -1, "fin": hasta}
        if i == antes:
            c["fin"] = salto["ini"] + .15
        if "serie" in c:                                   # sube cuando la hora se completa, como mide la estación
            c.update(serie=total, ini=salto["ini"] + SALTO * .75, notas=[[0, c["nota"], "#cdd1d6"]])
            if pico:
                c["notas"].append([pico["ini"], pico["cartel"]["dato"] + " " + pico["cartel"]["nota"], ROJO])
                c["fin"] = pico["fin"] + .1
        carteles.append(c)
    lugares = [[f["lugar"], f["lat"], f["lon"]] for f in guion if f["lugar"]]
    return {"fps": fps, "dura": dura, "frases": guion, "camara": camara, "carteles": carteles, "hora": hora, "salto": salto, "lugares": lugares, "abre": abre}


# ---------------------------------------------------------------- Lo que acompaña al video
def _dia(k):
    meses = "enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre".split()
    t = lima(k)
    return f"{t.day} de {meses[t.month - 1]}, {corta(k)}"


def descripcion(h, guion):
    """El texto para TikTok y Facebook."""
    p = h["protagonista"]
    uno = lambda x: f"{x:.1f}".replace(".", ",")
    otros = [m for m in h["otros"] if not m.get("duda")] if any(f["tipo"] in ("otro", "otros") for f in guion) else []      # si César quitó esa frase, tampoco va aquí
    lineas = [f"{m['lugar']}: {uno(m['mm'])} mm" for m in [p, *otros]] + [f"{f['lugar']}: sin lluvia" for f in guion if f["tipo"] == "contraste"]
    marcas = " ".join(dict.fromkeys("#" + f["lugar"].replace(" ", "") for f in guion if f["lugar"]))
    return f"Lluvia en 24 horas, hasta el {_dia(h['hora'])}\n" + "\n".join(lineas) + f"\n\nFuente: estaciones y radar de Senamhi\nVoz: ElevenLabs\n\n#lluvia #Perú {marcas}"


def propuesta(h, guion):
    """El mensaje para decidir si se hace el video. Todavía no se ha gastado voz."""
    p = h["protagonista"]
    uno = lambda x: f"{x:.1f}".replace(".", ",")
    datos = [f"• {m['lugar']}: {uno(m['mm'])} mm en 24 h (estación {m['estacion']}, {m['distrito']}). Tope: {m['tope']} mm" for m in [p, *h["otros"]]]
    datos.append(f"• Lo más fuerte: {uno(p['picoMm'])} mm, de {corta(p['pico'] - 1)} a {corta(p['pico'])}")
    if p["dias"] > 1:
        datos.append(f"• {p['lugar']} pasó los {p['base']} mm en {p['dias']} de los últimos 7 días")
    letras = sum(len(f["voz"]) for f in guion)
    return (f"Propuesta de video · hasta el {_dia(h['hora'])}\n\n" + "\n".join(datos)
            + ("\n\nOJO\n" + "\n".join("• " + a for a in h["avisos"]) if h["avisos"] else "")
            + "\n\nGuion\n" + "\n".join(f"{i}. {f['voz']}" for i, f in enumerate(guion, 1)) + f"\n\n{letras} letras, unos {letras / 15 + len(guion) * PAUSA + FINAL:.0f} segundos.")
