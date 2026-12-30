"""Arma un video a partir de un plan (tiempos, escenas y cámara) y de las frases ya cortadas. Cada video tiene su propio archivo en video/hechos/,
que sirve de punto de partida para el siguiente: cambian la idea, las frases y los dibujos; el logo, el mapa, la voz y el sonido salen de aquí.
Escenas dibujadas: historia_dibujada.js. Escena "mapa": escena.js, con d.mapa = { nubes: "infrarrojo" | "azul", radarDesde, hora }.
"""
import argparse
import base64
import json
import math
import subprocess
import sys
import threading
from datetime import datetime
from pathlib import Path

import numpy as np
from playwright.sync_api import sync_playwright

sys.path[:0] = [str(Path(__file__).resolve().parent), str(Path(__file__).resolve().parent.parent)]
import generar as G
import historia
import sonido

FPS = 30


def opciones(texto):
    a = argparse.ArgumentParser(description=texto)
    a.add_argument("--audio", required=True, help="el guion grabado de corrido, con una pausa entre frases")
    a.add_argument("--arreglos", help="otra grabación, solo con las frases que se cambiaron")
    a.add_argument("--datos", type=Path, help="carpeta con datos/ y archivo/, en vez de R2")
    a.add_argument("--salida", type=Path, default=G.RAIZ / "_video")
    a.add_argument("--fijas", action="store_true", help="solo imágenes fijas, para aprobar antes de armar")
    return a.parse_args()


def voces(audio, textos, arreglos=None, nuevas=None):
    """Corta la grabación en frases. nuevas: {número de frase: texto} de lo regrabado, que entra con el mismo volumen."""
    v = sonido.partir(G.FFMPEG, audio, textos)
    if arreglos and nuevas:
        fuerza = lambda y: np.sqrt(np.mean(y[np.abs(y) > .02] ** 2))
        igual = np.mean([fuerza(a) for i, a in enumerate(v) if i not in nuevas])
        for i, a in zip(nuevas, sonido.partir(G.FFMPEG, arreglos, list(nuevas.values()))):
            v[i] = a * igual / fuerza(a)
    return v


def tiempos(textos, voz, pausa=.45, extra={}, inicio=.35, cola=2.2):
    """Cuándo empieza y termina cada frase. extra: {número de frase: segundos de más después de ella}"""
    t, fr = inicio, []
    for i, (x, a) in enumerate(zip(textos, voz)):
        d = len(a) / 48000
        fr.append(dict(tipo="f", voz=x, ini=round(t, 3), fin=round(t + d, 3), lugar=None))
        t += d + pausa + extra.get(i, 0)
    return fr, round(math.ceil((fr[-1]["fin"] + cola) * FPS) / FPS, 4)


def armar(o, plan, voz, desde, fotos=()):
    """desde: primera hora de radar y nubes (horas desde 1970, UTC). fotos: segundos de las imágenes fijas."""
    leer = G.lector(o.datos)
    ultima = max(datetime.fromisoformat(c["radar_utc"]) for c in historia._estado(leer("datos/estado.js").decode())["CUADROS"]).timestamp() / 3600
    sv = G.Servidor(("127.0.0.1", 0), lambda *x, **k: G.Pedido(*x, directory=str(G.RAIZ / "web"), **k))
    sv.leer, sv.estado = leer, historia.estado(leer, max(1, ultima - desde))
    threading.Thread(target=sv.serve_forever, daemon=True).start()
    o.salida.mkdir(exist_ok=True)
    with sync_playwright() as pw:
        _, pg = G.abrir_pagina(pw, sv)
        pg.on("pageerror", lambda e: print("ERROR", e))
        pg.evaluate("p => VIDEO.preparar(p)", plan)
        if o.fijas:
            for i, t in enumerate(fotos):
                x = pg.evaluate("t => { VIDEO.dibujar(t); return VIDEO.lienzo.toDataURL('image/jpeg', .9); }", t)
                (o.salida / f"fija{i:02d}.jpg").write_bytes(base64.b64decode(x.split(",")[1]))
            return
        son, v, n = o.salida / "sonido.m4a", o.salida / "lluvia-pe.mp4", round(plan["dura"] * plan["fps"])
        sonido.mezclar(G.FFMPEG, plan, voz, son)
        ff = subprocess.Popen([G.FFMPEG,'-y','-v','error','-f','image2pipe','-c:v','mjpeg','-framerate',str(plan['fps']),'-i','-','-i',str(son),'-vf','scale=in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p','-c:v','libx264','-preset','medium','-crf','18','-maxrate','14M','-bufsize','14M','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-c:a','copy','-movflags','+faststart',str(v)], stdin=subprocess.PIPE)
        sv.cuadros = ff.stdin
        for i in range(0, n, 60):
            pg.evaluate("([a, b]) => VIDEO.tramo(a, b)", [i, min(n, i + 60)])
        ff.stdin.close()
        if ff.wait():
            raise SystemExit("ffmpeg falló")
        print("Listo:", v, round(v.stat().st_size / 1e6, 1), "MB,", plan["dura"], "s")
