"""
El sonido del video: la voz, frase por frase, sobre un fondo de lluvia hecho aquí mismo (sin música ni grabaciones ajenas).
La lluvia crece con el relato y baja mientras alguien habla. Al abrirse el mapa suena un golpe de aire.
"""
import json
import subprocess

import numpy as np
from scipy.signal import butter, fftconvolve, sosfilt

R = 48000


def _filtro(x, a, b=None, tipo="bandpass"):
    return sosfilt(butter(2, [a, b] if b else a, tipo, fs=R, output="sos"), x, axis=0)


def leer(ffmpeg, archivo):
    """Un audio cualquiera -> mono a 48 kHz, sin el silencio de los extremos y con el mismo volumen que los demás."""
    r = subprocess.run([ffmpeg, "-v", "error", "-i", str(archivo), "-ac", "1", "-ar", str(R), "-f", "f32le", "-"], capture_output=True, check=True)
    y = np.frombuffer(r.stdout, np.float32).astype(np.float64)
    fuerte = np.abs(y) > max(.004, np.abs(y).max() * .02)
    if not fuerte.any():
        raise RuntimeError(f"{archivo} está en silencio")
    a, b = fuerte.argmax(), len(y) - fuerte[::-1].argmax()
    y = y[max(0, a - int(.03 * R)):min(len(y), b + int(.09 * R))].copy()
    n = int(.012 * R)
    y[:n] *= np.linspace(0, 1, n)
    y[-n:] *= np.linspace(1, 0, n)
    return y * .115 / np.sqrt((y[np.abs(y) > .02 * np.abs(y).max()] ** 2).mean())


def partir(ffmpeg, archivo, textos):
    """El guion grabado de corrido -> un audio por frase. Corta en las pausas largas; de las que hay, elige las que mejor calzan con lo que
    debería durar cada frase, porque una coma también puede sonar como una pausa larga."""
    y, n = leer(ffmpeg, archivo), len(textos)
    paso = int(.01 * R)
    rms = np.sqrt(np.convolve(y ** 2, np.ones(paso * 3) / paso / 3, "same"))[::paso]
    calla = rms < np.percentile(rms, 90) * .06
    bordes = np.flatnonzero(np.diff(np.r_[0, calla.astype(int), 0]))
    pausas = [(a * paso, b * paso) for a, b in zip(bordes[::2], bordes[1::2]) if a > 0 and b < len(calla) and (b - a) * .01 >= .18]
    if len(pausas) < n - 1:
        raise SystemExit(f"En el audio encontré {len(pausas)} pausas y hacen falta {n - 1}: graba con una pausa entre frases.")
    # Camino más barato: cada frase debe durar según sus letras, y se prefieren las pausas largas
    letras, voz = np.array([len(t) for t in textos], float), len(y) - sum(b - a for a, b in pausas)
    meta = letras / letras.sum() * voz
    corte = [(0, 0), *pausas, (len(y), len(y))]
    habla = lambda i, j: corte[j][0] - corte[i][1] - sum(corte[k][1] - corte[k][0] for k in range(i + 1, j))
    mejor = {0: (0.0, [0])}
    for f in range(n):
        nuevo = {}
        for i, (costo, via) in mejor.items():
            for j in range(i + 1, len(corte)):
                if (j == len(corte) - 1) != (f == n - 1):
                    continue
                c = costo + ((habla(i, j) - meta[f]) / meta[f]) ** 2 * 4 - (min((corte[j][1] - corte[j][0]) / R, 1.2) * 2 if f < n - 1 else 0)
                if j not in nuevo or c < nuevo[j][0]:
                    nuevo[j] = (c, [*via, j])
        mejor = nuevo
    via = mejor[len(corte) - 1][1]
    margen = int(.05 * R)
    trozos = [y[max(0, corte[i][1] - margen):min(len(y), corte[j][0] + margen)].copy() for i, j in zip(via, via[1:])]
    for t in trozos:
        k = int(.012 * R)
        t[:k] *= np.linspace(0, 1, k)
        t[-k:] *= np.linspace(1, 0, k)
    return trozos


def _lluvia(semilla, n):
    r = np.random.default_rng(semilla)
    w = r.normal(size=n)
    base = .55 * _filtro(w, 350, 2600) + .35 * _filtro(w, 2600, 9000) + .5 * _filtro(r.normal(size=n), 90, 350)
    gotas = np.zeros(n)
    for p in r.integers(0, n - 2400, int(125 * n / R)):
        k = int(r.integers(250, 1100))
        q = np.arange(k) / R
        gotas[p:p + k] += r.uniform(.03, .3) * np.sin(2 * np.pi * r.uniform(900, 4200) * q) * np.exp(-q * r.uniform(250, 900))
    x = np.arange(0, n / R + 1, .7)
    return base * (1 + .12 * np.interp(np.arange(n) / R, x, r.normal(size=len(x)))) * .16 + gotas * .11


def fondo(plan):
    n = int(plan["dura"] * R)
    t = np.arange(n) / R
    g = np.random.default_rng(7)
    abre, dura = plan["abre"], plan["dura"]
    habla = [f["ini"] for f in plan["frases"] if f["ini"] < abre - .5]
    nivel = [(0, .4), (max(.8, habla[1] if len(habla) > 1 else abre - 1), .6), (max(1.2, abre - .8), .85), (abre + .5, .95), (dura - .8, .95), (dura, 0)]
    x = np.stack([_lluvia(s, n) for s in (1, 2)], 1) * np.interp(t, *zip(*nivel))[:, None]
    if plan.get("salto"):                                                    # el paso de ahora a anoche: un soplo suave
        c = (plan["salto"]["ini"] + plan["salto"]["fin"]) / 2
        x += _filtro(g.normal(size=(n, 2)), 180, 900) * (np.exp(-(((t - c) / .33) ** 2)) * .34)[:, None]
    golpe = abre + .15
    sube = np.where((t > golpe - 1.05) & (t < golpe), np.clip((t - golpe + 1.05) / 1.05, 0, 1) ** 2.6, 0) + np.where(t >= golpe, np.exp(-np.maximum(t - golpe, 0) * 2.6), 0)
    w = g.normal(size=(n, 2))
    x += (.5 * _filtro(w, 500, 1800) + .35 * _filtro(w, 1800, 6500)) * sube[:, None] * .36
    q = np.maximum(t - golpe, 0)
    grave = np.where(t >= golpe, np.sin(2 * np.pi * (46 * q + 14 * (1 - np.exp(-q * 5)) / 5)) * np.exp(-q * 2.1) * (1 - np.exp(-q * 90)), 0) * .42
    base = sum(a * np.sin(2 * np.pi * h * t + p) for h, a, p in ((73.4, 1, 0), (110, .7, 1), (146.8, .45, 2), (220.2, .18, .5))) * .022
    x += (grave + base * np.interp(t, [0, 4, abre, dura - .8, dura], [.3, .7, 1, 1, 0]))[:, None]
    return np.tanh(x * .85)


def mezclar(ffmpeg, plan, voces, salida):
    """voces: lista de audios ya leídos, uno por frase (None = sin voz). Deja un .m4a con el volumen que usan las redes."""
    x = fondo(plan)
    n = len(x)
    voz = np.zeros(n)
    for f, y in zip(plan["frases"], voces):
        if y is not None:
            k = int(f["ini"] * R)
            m = min(len(y), n - k)
            voz[k:k + m] += y[:m]
    if voz.any():
        voz = _filtro(voz, 75, None, "highpass")
        h = np.hanning(int(.18 * R))
        habla = fftconvolve((np.abs(voz) > .012).astype(float), h / h.sum(), "same").clip(0, 1)
        x = voz[:, None] + x * (1 - .55 * habla)[:, None]
    x = np.tanh(x * 1.15) / 1.15
    crudo, entrada, meta = x.astype(np.float32).tobytes(), ["-f", "f32le", "-ar", str(R), "-ac", "2", "-i", "-"], "loudnorm=I=-14:TP=-1.5:LRA=11"
    # Dos pasadas: la primera mide y la segunda corrige con exactitud
    m = subprocess.run([ffmpeg, "-hide_banner", *entrada, "-af", meta + ":print_format=json", "-f", "null", "-"], input=crudo, capture_output=True, check=True).stderr.decode()
    m = json.loads(m[m.rindex("{"):m.rindex("}") + 1])
    ajuste = f"{meta}:measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}:measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true"
    subprocess.run([ffmpeg, "-y", "-v", "error", *entrada, "-af", ajuste + ",aresample=48000", "-c:a", "aac", "-b:a", "192k", str(salida)], input=crudo, check=True)
