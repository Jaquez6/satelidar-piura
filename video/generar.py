"""
El video diario de lluvia, en dos pasos, con la decisión de César en medio. Lo corre .github/workflows/video.yml.

  python video/generar.py --proponer   busca una historia en los mm (detectar.py), escribe el guion (guion.py) y lo manda por
                                       Telegram. No pide voz ni dibuja. Si no hay historia, no manda nada.
  python video/generar.py              hace el video de la última propuesta: pide la voz (voz.py), dibuja cada cuadro en un Chrome
                                       sin ventana (escena.js), los une con el sonido (sonido.py) y lo manda por Telegram.

La propuesta queda en R2, en archivo/voz/propuesta.json, y vence a las VENCE horas: después ya sería noticia vieja.

Variables: las de r2_sync.py y voz.py; TELEGRAM_TOKEN y TELEGRAM_CHAT; y, al hacer el video:
  CAMBIAR  "3: otra frase | 4:" cambia la 3 y quita la 4
  REHACER  "2,4" vuelve a grabar esas frases, porque la voz salió mal

Para probar: --datos carpeta (con datos/ y archivo/), --voces carpeta (1.wav, 2.wav…), --audio archivo, --fps, --turno.
"""
import argparse
import json
import os
import re
import subprocess
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

AQUI = Path(__file__).resolve().parent
RAIZ = AQUI.parent
sys.path[:0] = [str(RAIZ), str(AQUI)]

import imageio_ffmpeg  # noqa: E402
import urllib3  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

import detectar  # noqa: E402
import guion as g  # noqa: E402
import historia  # noqa: E402
import r2_sync  # noqa: E402
import sonido  # noqa: E402
import voz  # noqa: E402

FPS = 60
VENCE = 4                     # horas para aceptar una propuesta. Rehacer una frase se puede hasta el día siguiente
PROPUESTA = "archivo/voz/propuesta.json"
TOPE = 46e6                   # Telegram no acepta de un bot archivos de más de 50 MB
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()


# ---------------------------------------------------------------- La página, servida desde aquí mismo
class Servidor(ThreadingHTTPServer):
    daemon_threads = True
    leer = None               # de dónde salen los datos
    estado = None             # estado.js con las horas que hacen falta (historia.py)
    cuadros = None            # entrada de ffmpeg

    def traer(self, ruta):
        if ruta == "datos/estado.js":
            return self.estado
        if ruta.startswith("datos/hist/"):
            ruta = historia.CARPETA + ruta[len("datos/hist/"):]
        return self.leer(ruta)


def lector(carpeta):
    """clave -> bytes, de una carpeta o de R2. None si no existe."""
    if carpeta:
        return lambda clave: (carpeta / clave).read_bytes() if (carpeta / clave).is_file() else None
    s3 = r2_sync._cliente()

    def leer(clave):
        try:
            return s3.get_object(Bucket=r2_sync._bucket(), Key=clave)["Body"].read()
        except s3.exceptions.NoSuchKey:
            return None
    return leer


def guardar(carpeta, clave, valor):
    cuerpo = json.dumps(valor, ensure_ascii=False).encode()
    if carpeta:
        (carpeta / clave).parent.mkdir(parents=True, exist_ok=True)
        (carpeta / clave).write_bytes(cuerpo)
    else:
        r2_sync._cliente().put_object(Bucket=r2_sync._bucket(), Key=clave, Body=cuerpo, ContentType="application/json")


class Pedido(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def _dar(self, cuerpo, tipo="application/octet-stream"):
        self.send_response(200 if cuerpo is not None else 404)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(cuerpo or b"")))
        self.end_headers()
        self.wfile.write(cuerpo or b"")

    def do_GET(self):
        ruta = self.path.split("?")[0].lstrip("/")
        if ruta == "__video/Roboto-Bold.ttf":
            return self._dar((RAIZ / "fuentes/Roboto-Bold.ttf").read_bytes(), "font/ttf")
        if ruta.startswith("datos/") and not (RAIZ / "web" / ruta).is_file():
            return self._dar(self.server.traer(ruta))
        return super().do_GET()

    def do_POST(self):
        cuerpo = self.rfile.read(int(self.headers["Content-Length"]))
        self.server.cuadros.write(cuerpo)
        self._dar(b"")


def abrir_pagina(p, servidor):
    navegador = p.chromium.launch(channel=os.environ.get("CANAL", "chrome"))
    pagina = navegador.new_page(viewport={"width": 1000, "height": 800}, locale="es-PE", timezone_id="America/Lima")
    base = f"http://127.0.0.1:{servidor.server_port}/"
    pagina.route("**/*", lambda r: r.continue_() if r.request.url.startswith((base, "blob:", "data:")) else r.abort())
    pagina.goto(base + "index.html")
    pagina.add_script_tag(path=str(AQUI / "historia_dibujada.js"))
    pagina.add_script_tag(path=str(AQUI / "escena.js"))
    pagina.wait_for_function("VIDEO.listo()", timeout=60000)
    return navegador, pagina


# ---------------------------------------------------------------- Telegram
def telegram(metodo, **campos):
    token, chat = os.environ.get("TELEGRAM_TOKEN", "").strip(), os.environ.get("TELEGRAM_CHAT", "").strip()
    if not (token and chat):
        print("Sin TELEGRAM_TOKEN o TELEGRAM_CHAT: no se manda nada.")
        return
    r = urllib3.request("POST", f"https://api.telegram.org/bot{token}/{metodo}", fields={"chat_id": chat, **campos}, timeout=180, retries=False)
    if r.status != 200:
        raise RuntimeError(f"Telegram respondió {r.status}: {r.data[:200].decode(errors='replace')}")


def proponer(o, leer, servidor):
    mm = json.loads(leer("datos/lluvia.json"))
    hasta = mm["desde"] + len(mm["estaciones"][0]["v"]) - 1
    previa = json.loads(leer(PROPUESTA) or b"{}")
    # Las rachas ya contadas valen una semana: después, la misma cuenta vuelve a ser noticia
    contado = {k: v for k, v in previa.get("contado", {}).items() if time.time() - v[1] < 7 * 86400}
    turno = o.turno or ("manana" if g.lima(hasta).hour < 10 else "mediodia")
    h = detectar.buscar(mm, historia.mm_semana(leer, hasta), turno, {k: v[0] for k, v in contado.items()})
    if not h:
        return print("No hay una historia que proponer.")
    p, seco = h["protagonista"], None
    servidor.estado = historia.estado(leer, h["hora"] - p["ini"] + 3)
    with sync_playwright() as pw:
        navegador, pagina = abrir_pagina(pw, servidor)
        if h["secos"]:
            confirmados = pagina.evaluate("l => VIDEO.secos(l)", h["secos"])
            seco = next((q for q in h["secos"] if q["lugar"] in confirmados), None)
        if pagina.evaluate("s => VIDEO.tapado(...s)", p["sitio"]):
            h["avisos"].append(f"El radar no ve bien {p['lugar']}: en el mapa puede salir con poca lluvia.")
        radar = None if pagina.evaluate("s => VIDEO.tapado(...s)", p["sitio"]) else pagina.evaluate("s => VIDEO.llueve(...s)", p["sitio"])
        hueco = pagina.evaluate("([a, b]) => VIDEO.hueco(a, b)", [p["ini"] - 1, h["hora"]])
        if hueco >= 60:
            h["avisos"].append(f"Faltan cuadros del radar: el hueco más largo es de {hueco // 60} h {hueco % 60:02d} min. En el video dirá que no hay radar.")
        navegador.close()
    vuelta = previa.get("vuelta", -1) + 1
    guion = g.armar(h, seco, vuelta, radar)
    if p["racha"]:
        contado[p["lugar"]] = [p["racha"], time.time()]
    guardar(o.datos, PROPUESTA, {"cuando": time.time(), "vuelta": vuelta, "contado": contado, "historia": h, "guion": guion})
    texto = g.propuesta(h, guion)
    print(texto)
    telegram("sendMessage", text=texto)


def cambiar(guion, pedido):
    """'3: otra frase | 4:' -> cambia la 3 y quita la 4. La primera y la última no se quitan."""
    quitar = set()
    for parte in filter(None, (x.strip() for x in pedido.split("|"))):
        m = re.fullmatch(r"(\d+)\s*:\s*(.*)", parte, re.S)
        if not m or not 1 <= int(m[1]) <= len(guion):
            raise SystemExit(f"No entiendo el cambio «{parte}». Ejemplo: 3: otra frase | 4:")
        i = int(m[1]) - 1
        if m[2]:
            guion[i]["voz"] = m[2]
            guion[i]["texto"] = m[2].replace("lluvia punto pe", "lluvia.pe")
        elif 0 < i < len(guion) - 1:
            quitar.add(i)
    return [f for i, f in enumerate(guion) if i not in quitar]


def hacer(o, leer, servidor):
    q = json.loads(leer(PROPUESTA) or b"{}")
    rehacer = {int(x) for x in re.findall(r"\d+", os.environ.get("REHACER", ""))}
    pasaron = (time.time() - q.get("cuando", 0)) / 3600
    if "guion" not in q or pasaron > (24 if rehacer else VENCE):
        texto = "No hice el video: no hay una propuesta vigente."
        print(texto)
        return telegram("sendMessage", text=texto)
    h, guion = q["historia"], cambiar(q["guion"], os.environ.get("CAMBIAR", ""))
    textos = [f["voz"] for f in guion]
    print("Guion:", *(f"  {i}. {t}" for i, t in enumerate(textos, 1)), sep="\n")
    if sum(map(len, textos)) > 700:
        raise SystemExit("El guion pasa de 700 letras: saldría muy largo. No se pidió la voz.")
    guardar(o.datos, PROPUESTA, {**q, "guion": guion})       # con los cambios: así "rehacer" repite este mismo

    if o.audio:
        archivos, letras = sonido.partir(FFMPEG, o.audio, textos), 0
    elif o.voces:
        archivos, letras = [o.voces / f"{i}.wav" for i in range(1, len(textos) + 1)], 0
    else:
        archivos, letras = voz.grabar(textos, o.salida, rehacer)
    audios = archivos if o.audio else [f and sonido.leer(FFMPEG, f) for f in archivos]
    # Sin voz se calcula lo que duraría, para poder ver el video igual
    plan = g.tiempos(h, guion, [len(y) / sonido.R if y is not None else len(t) / 15 for y, t in zip(audios, textos)], o.fps)
    (o.salida / "plan.json").write_text(json.dumps(plan, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"Duración: {plan['dura']:.1f} s · letras pagadas: {letras}")
    audio, video = o.salida / "sonido.m4a", o.salida / "lluvia-pe.mp4"
    sonido.mezclar(FFMPEG, plan, audios, audio)

    servidor.estado = historia.estado(leer, h["hora"] - h["protagonista"]["ini"] + 3 + pasaron)
    with sync_playwright() as pw:
        navegador, pagina = abrir_pagina(pw, servidor)
        pagina.evaluate("p => VIDEO.preparar(p)", plan)
        total, inicio = round(plan["dura"] * o.fps), time.time()
        tasa = int(min(16e6, TOPE * 8 / plan["dura"] - 3e5))
        ff = subprocess.Popen([
            FFMPEG, "-y", "-v", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", str(o.fps), "-i", "-", "-i", str(audio),
            "-vf", "scale=in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p",
            "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-maxrate", str(tasa), "-bufsize", str(tasa), "-colorspace", "bt709",
            "-color_primaries", "bt709", "-color_trc", "bt709", "-c:a", "copy", "-movflags", "+faststart", str(video)], stdin=subprocess.PIPE)
        servidor.cuadros = ff.stdin
        for i in range(0, total, 60):
            pagina.evaluate("([a, b]) => VIDEO.tramo(a, b)", [i, min(total, i + 60)])
        ff.stdin.close()
        if ff.wait():
            raise RuntimeError("ffmpeg no pudo armar el video")
        navegador.close()
    print(f"{total} cuadros en {time.time() - inicio:.0f} s · {video.stat().st_size / 1e6:.1f} MB")
    texto = g.descripcion(h, guion)
    (o.salida / "descripcion.txt").write_text(texto, encoding="utf-8")
    telegram("sendVideo", caption=texto, supports_streaming="true", width="1080", height="1920", duration=str(round(plan["dura"])),
             video=(video.name, video.read_bytes(), "video/mp4"))


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--proponer", action="store_true")
    a.add_argument("--turno", choices=("manana", "mediodia"))
    a.add_argument("--datos", type=Path, help="carpeta con datos/ y archivo/, en vez de R2")
    a.add_argument("--voces", type=Path, help="carpeta con 1.wav, 2.wav… en vez de ElevenLabs")
    a.add_argument("--audio", type=Path, help="el guion entero grabado de corrido, con una pausa entre frases")
    a.add_argument("--fps", type=int, default=FPS)
    a.add_argument("--salida", type=Path, default=RAIZ / "_video")
    o = a.parse_args()
    o.salida.mkdir(parents=True, exist_ok=True)
    servidor = Servidor(("127.0.0.1", 0), lambda *x, **k: Pedido(*x, directory=str(RAIZ / "web"), **k))
    servidor.leer = lector(o.datos)
    threading.Thread(target=servidor.serve_forever, daemon=True).start()
    (proponer if o.proponer else hacer)(o, servidor.leer, servidor)


if __name__ == "__main__":
    main()
