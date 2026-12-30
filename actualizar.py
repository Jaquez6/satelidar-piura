"""
Actualiza el sitio con los cuadros más recientes de radar (Senamhi) y satélite (GOES-19).

Pensado para correr cada 10 minutos en GitHub Actions, pero también funciona en tu PC:

    py actualizar.py

Qué hace, en orden:
  1. Copia la página (carpeta web/) a _site/.
  2. Recupera los cuadros ya procesados del sitio publicado la vez anterior
     (así no se pierde el radar, que Senamhi solo guarda ~3 horas).
  3. Pide a Senamhi la lista de imágenes de radar y baja solo las nuevas.
  4. Para cada una, baja el satélite GOES-19 más cercano en el tiempo y arma las capas.
  5. Borra lo que ya pasó de la ventana de horas y reescribe el índice.

Variables de entorno opcionales:
  VENTANA_HORAS   horas de historial que se publican (por defecto 6)
  SITIO_URL       dirección del sitio publicado, para recuperar lo anterior
                  (en GitHub se deduce sola de GITHUB_REPOSITORY)
  SENAMHI_BASE    por defecto https://www.senamhi.gob.pe
  SALIDA          carpeta de salida (por defecto _site)
  RESPALDO_URL    segunda dirección para la lista y las imágenes, si falla la de siempre (la pone todos.py en Piura)

Requiere: numpy, Pillow, netCDF4 y los archivos del repositorio.
"""
import io
import json
import os
import re
import shutil
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from PIL import Image

import procesar_cuadro as pc
import radar_extract as rx
import satelite_extract as sx
import cerros
import guardar_niveles
import r2_sync
import rayos
import movimiento
import paquetes
import historial
import sin_radar
import udep
from radares import ACTUAL

RAIZ = Path(__file__).parent
SALIDA = Path(os.environ.get("SALIDA", "_site"))
DATOS = SALIDA / ACTUAL.datos
DESCARGAS = Path(os.environ.get("DESCARGAS", "descargas"))
VENTANA = timedelta(hours=float(os.environ.get("VENTANA_HORAS", "6")))
SENAMHI = os.environ.get("SENAMHI_BASE", "https://www.senamhi.gob.pe").rstrip("/")
MAX_DIF_SAT = timedelta(minutes=20)
CICLO, DEMORA = ACTUAL.ciclo, ACTUAL.demora               # segundos: Senamhi publica un cuadro cada 5 min, 3 min 38 s después de su hora (4 min 2 s el 27-dic)
LISTADO = 15                               # y aparece en la lista 18 a 31 s después de eso: antes de 15 no vale la pena preguntar
PACIENCIA, CADA = 90, 4                    # si aún no salió, cuánto se le espera y cada cuánto se vuelve a preguntar
# Cuando Senamhi viene atrasado: hasta cuándo se le espera, en segundos desde que arranca la corrida (la siguiente arranca a los 300),
# y cada cuánto se pregunta. Los demás radares tienen menos tiempo por el límite de todos.py
ESPERA_ATRASO, CADA_ATRASO = 200 if os.environ.get("RESPALDO_URL") else 100, 12
CORTE = 16 * 60                            # último cuadro más viejo que esto: es un corte, no un atraso
INICIO = time.time()
NUEVOS = []                                # los cuadros que publicó esta corrida

# Los campos que envía el visor de Senamhi (se vieron en la pestaña Red del navegador)
CAMPOS = {"localidad": ACTUAL.localidad, "producto": ACTUAL.producto, "nivel": ACTUAL.nivel}
PATRON = rf"Radar{ACTUAL.archivo}_(\d{{8}})-(\d{{4}})_{ACTUAL.sufijo}\.png$"
UA = "radar-piura-proyecto-personal/1.0 (consulta cada 5 min; datos de Senamhi con crédito)"
RELAY_URL = os.environ.get("RELAY_URL", "").rstrip("/")
RELAY_CLAVE = os.environ.get("RELAY_CLAVE", "")
# Una fuente es (dirección, clave). Sin dirección: directo a la web de Senamhi
PRINCIPAL = RELAY_URL, RELAY_CLAVE
RESPALDO = os.environ.get("RESPALDO_URL", "").rstrip("/"), os.environ.get("RESPALDO_CLAVE", "")
ATRASADA = timedelta(minutes=12)           # edad del último cuadro para consultar el respaldo; al día nunca pasa de unos 10
ESPERA = 12 if RESPALDO[0] else 60         # segundos sin respuesta para darla por caída: con respaldo no conviene esperar tanto; lo normal son 1 o 2
INSISTIR = 150                             # hasta cuándo se insiste con la imagen del cuadro más nuevo, en segundos desde que arranca la corrida

def log(*a):
    print(datetime.now(timezone.utc).strftime("%H:%M:%S"), *a, flush=True)


# ------------------------------------------------------------------- Red ---
def pedir(url, datos=None, cabeceras=None, timeout=ESPERA):
    req = urllib.request.Request(url, data=datos, headers={"User-Agent": UA, **(cabeceras or {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def nombre_cuadro(t):
    return f"Radar{ACTUAL.archivo}_{t:%Y%m%d-%H%M}_{ACTUAL.sufijo}"


def lista_radar(fuente=PRINCIPAL):
    """Pide a Senamhi la lista de imágenes -> [(hora_utc, url_relativa)]."""
    direccion, clave = fuente
    if direccion:
        j = json.loads(pedir(f"{direccion}/lista", cabeceras={"X-Clave": clave}).decode("utf-8"))
        if j.get("status") != "OK":
            raise RuntimeError(f"El intermediario respondió algo inesperado: {str(j)[:200]}")
        salida = []
        for u in j["data"]["images"]["urls"]:
            m = re.search(PATRON, u)
            if m:
                t = datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M").replace(tzinfo=timezone.utc)
                salida.append((t, u))
        return sorted(salida)
    borde = "----radarpiura" + uuid.uuid4().hex
    cuerpo = "".join(f'--{borde}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'
                     for k, v in CAMPOS.items()) + f"--{borde}--\r\n"
    crudo = pedir(f"{SENAMHI}/include/satelites/ajax_radares_get_imagenes.php",
                  datos=cuerpo.encode(),
                  cabeceras={"Content-Type": f"multipart/form-data; boundary={borde}",
                             "Accept": "application/json, text/javascript, */*; q=0.01",
                             "Referer": f"{SENAMHI}/?p=satelites-radares"})
    j = json.loads(crudo.decode("utf-8"))
    if j.get("status") != "OK":
        raise RuntimeError(f"Senamhi respondió algo inesperado: {str(j)[:200]}")
    salida = []
    for u in j["data"]["images"]["urls"]:
        m = re.search(PATRON, u)
        if m:
            t = datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M").replace(tzinfo=timezone.utc)
            salida.append((t, u))
    return sorted(salida)

# -------------------------------------------------------- Estado anterior ---
def sitio_anterior():
    url = os.environ.get("SITIO_URL")
    if url:
        return url.rstrip("/") + "/"
    repo = os.environ.get("GITHUB_REPOSITORY")      # dueño/repositorio
    if repo and "/" in repo:
        dueno, nombre = repo.split("/", 1)
        return f"https://{dueno.lower()}.github.io/{nombre}/"
    return None


def _bajar(base, rel, destino_raiz):
    destino = destino_raiz / rel
    destino.parent.mkdir(parents=True, exist_ok=True)
    destino.write_bytes(pedir(base + rel))


def restaurar():
    log("Radar vía intermediario (Cloudflare)" if RELAY_URL else "Radar directo a Senamhi")
    """Baja del sitio publicado los cuadros que siguen dentro de la ventana."""
    base = sitio_anterior()
    if not base:
        log("Sin sitio anterior (primera vez o ejecución local): se empieza de cero.")
        return
    try:
        texto = pedir(base + ACTUAL.datos + "index.js").decode("utf-8")
        cuadros = json.loads(re.search(r"=\s*(\[.*\])\s*;", texto, re.S).group(1))
    except Exception as e:                                   # noqa: BLE001
        log(f"No pude leer el sitio anterior ({e}); se empieza de cero.")
        return
    corte = datetime.now(timezone.utc) - VENTANA
    n = 0
    for c in cuadros:
        if datetime.fromisoformat(c["radar_utc"]) < corte:
            continue
        archivos = [c["radar"], c["radar"][:-4] + ".json"]
        if c.get("sat"):
            b = c["sat"][:-len("_sat.png")]
            archivos += [c["sat"], b + "_sat_gris.png", b + "_sat_senamhi.png", b + "_sat.json"]
        try:
            for rel in archivos:
                if not (SALIDA / rel).exists():
                    _bajar(base, rel, SALIDA)
            n += 1
        except Exception as e:                               # noqa: BLE001
            log(f"  no pude recuperar {c['radar']}: {e}")
    try:
        _bajar(base, ACTUAL.datos + "extra.js", SALIDA)
    except Exception:                                        # noqa: BLE001
        pass
    log(f"Recuperados {n} cuadros del sitio anterior.")


# ------------------------------------------------------------------ Índice ---
def _hora_radar(nombre):
    m = re.search(r"_(\d{8})-(\d{4})_", nombre)
    return (datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M").replace(tzinfo=timezone.utc)
            if m else None)


def _hora_sat(nombre):
    return sx._hora_de_nombre(nombre)


def _limites(png):
    j = png.with_suffix(".json")
    return json.loads(j.read_text(encoding="utf-8"))["limites"] if j.exists() else None


def reconstruir_indice(sin=(), causas=None):
    """Borra lo viejo, empareja radar con satélite y escribe datos/index.js y extra.js.

    sin: momentos sin radar (sin_radar.py). Van aparte, en sin_radar.js, que paquetes.py junta en estado.js. -> (cuadros, los de sin)
    causas: por qué faltó el radar en cada momento, si se sabe (sin_radar.causas).
    """
    corte = datetime.now(timezone.utc) - VENTANA
    radares = []
    for p in sorted((DATOS / "radar").glob("*_lluvia.png")):
        t = _hora_radar(p.name)
        if t and t >= corte and ACTUAL.sufijo in p.name:      # si cambió el ángulo que se muestra, los anteriores salen
            radares.append((t, p))
        else:
            p.unlink(missing_ok=True)
            p.with_suffix(".json").unlink(missing_ok=True)
    sats = sorted((_hora_sat(p.name), p) for p in (DATOS / "sat").glob("*_sat.png") if _hora_sat(p.name))

    cuadros, solos, usados = [], [], set()

    def nubes(t):
        cerca = min(sats, key=lambda s: abs(s[0] - t), default=None)
        sat = cerca if cerca and abs(cerca[0] - t) <= MAX_DIF_SAT else None
        if sat:
            usados.add(sat[1].name[:-len("_sat.png")])
        return {"sat_utc": sat[0].isoformat() if sat else None,
                "sat": f"{ACTUAL.datos}sat/{sat[1].name}" if sat else None,
                "sat_limites": _limites(sat[1]) if sat else None}

    for t, p in radares:
        cuadros.append({"radar_utc": t.isoformat(), "radar": f"{ACTUAL.datos}radar/{p.name}", "radar_limites": _limites(p), **nubes(t)})
    de_udep = {udep.hora_de(p.name): p for p in (DATOS / "udep").glob("UDEP_*.png")}
    for t in sin:
        n = nubes(t)
        if n["sat"]:                          # sin nubes tampoco hay qué mostrar
            solos.append({"utc": t.isoformat(), **n, **({"causa": causas[t]} if (causas or {}).get(t) else {}),
                          **({"udep": f"{ACTUAL.datos}udep/{de_udep.pop(t).name}"} if t in de_udep else {})})
    for p in de_udep.values():                # volvió Senamhi, o ya salió de la ventana
        p.unlink()
    (DATOS / "sin_radar.js").write_text("window.SIN_RADAR = " + json.dumps(solos) + ";\n", encoding="utf-8")

    # Satélites que ningún cuadro usa: fuera
    for f in (DATOS / "sat").iterdir():
        base = re.sub(r"_sat(_gris|_senamhi)?\.(png|json)$", "", f.name)
        if base not in usados:
            f.unlink()

    # Datos extra solo de los cuadros que quedan
    extra = {}
    ruta_extra = DATOS / "extra.js"
    if ruta_extra.exists():
        m = re.search(r"=\s*(\{.*\})\s*;", ruta_extra.read_text(encoding="utf-8"), re.S)
        if m:
            extra = json.loads(m.group(1))
    extra = {k: v for k, v in extra.items() if any(c["radar"].endswith("/" + k) for c in cuadros)}
    ruta_extra.write_text("window.EXTRA = " + json.dumps(extra, indent=1, ensure_ascii=False) + ";\n",
                          encoding="utf-8")
    (DATOS / "index.js").write_text(
        "window.CUADROS = " + json.dumps(cuadros, indent=1, ensure_ascii=False) + ";\n", encoding="utf-8")
    return cuadros, solos


def ultimo_publicado():
    """La hora del cuadro de radar más nuevo que ya tiene la página, o None."""
    return max((t for p in (DATOS / "radar").glob("*_lluvia.png") if ACTUAL.sufijo in p.name and (t := _hora_radar(p.name))), default=None)


def cuadro_que_toca():
    """El que Senamhi ya debería haber publicado, o el que sale en los próximos 40 segundos, si viene con su demora normal."""
    return datetime.fromtimestamp((time.time() + 40 - DEMORA) // CICLO * CICLO, timezone.utc)


def lista_con_el_ultimo(fuente=PRINCIPAL):
    """La lista de Senamhi. Si no trae nada nuevo, espera un poco y vuelve a preguntar.

    Si trae uno que la página no tiene, se publica ya, aunque no sea el que toca: cuando Senamhi viene atrasado, esperar al
    siguiente demora los dos. Si su último cuadro ya es muy viejo hay un corte, y esperar no sirve.
    """
    if not CICLO:                             # ritmo irregular: no se sabe cuál toca
        return lista_radar(fuente)
    toca, tengo = cuadro_que_toca(), ultimo_publicado()
    al_dia = tengo is None or tengo >= toca - timedelta(seconds=CICLO)
    if al_dia:                                # antes de esta hora no vale la pena preguntar
        time.sleep(max(0, toca.timestamp() + DEMORA + LISTADO - time.time()))
    normal = toca.timestamp() + DEMORA + PACIENCIA
    limite = max(normal, INICIO + ESPERA_ATRASO)
    while True:
        lista = lista_radar(fuente)
        ultimo, ahora = lista[-1][0] if lista else None, time.time()
        cada = CADA if al_dia and not NUEVOS and ahora < normal else CADA_ATRASO
        if ultimo is None or ultimo >= toca or tengo is None or ultimo > tengo or ahora - ultimo.timestamp() > CORTE or ahora + cada > limite:
            return lista
        log(f"Aún no hay cuadro nuevo (toca el de las {toca:%H:%M}); vuelvo a preguntar en {cada} s.")
        time.sleep(cada)


def elegir_lista():
    """La lista y la fuente de donde salió -> (lista, fuente, motivo del respaldo o None).

    Siempre se prueba primero la de siempre. Al respaldo solo se le pregunta si esa falla o se quedó sin cuadros nuevos, y
    solo se usa si trae uno más reciente: si están iguales, el corte es del radar.
    """
    lista, error = [], None
    try:
        lista = lista_con_el_ultimo()
    except Exception as e:                                   # noqa: BLE001
        if not RESPALDO[0]:
            raise
        error = e
    ultimo = lista[-1][0] if lista else None
    if not RESPALDO[0] or ultimo and datetime.now(timezone.utc) - ultimo <= ATRASADA:
        return lista, PRINCIPAL, None
    motivo = (f"no respondió bien ({type(error).__name__}: {error})" if error
              else f"su último cuadro es de las {ultimo:%H:%M} UTC" if ultimo else "su lista llegó vacía")
    log(f"La web anterior de Senamhi: {motivo}. Pregunto al respaldo.")
    try:
        otra = lista_con_el_ultimo(RESPALDO)
    except Exception as e:                                   # noqa: BLE001
        log(f"El respaldo tampoco respondió: {type(e).__name__}: {e}")
        otra = []
        if error and not sin_radar.causa(error):             # el que diga mejor qué pasó
            error = e
    if otra and (ultimo is None or otra[-1][0] > ultimo):
        return otra, RESPALDO, motivo
    if error:
        raise error
    return lista, PRINCIPAL, None


def bajar_imagen(fuente, nombre, url):
    direccion, clave = fuente
    crudo = pedir(f"{direccion}/imagen?f={nombre}", cabeceras={"X-Clave": clave}) if direccion else pedir(SENAMHI + url)
    if not crudo.startswith(b"\x89PNG"):
        raise RuntimeError("lo que llegó no es una imagen")
    return crudo


def traer_imagen(fuente, nombre, url, insistir):
    """La imagen y de qué fuente salió -> (imagen, fuente, falla de la otra o None). Si una no la entrega, prueba la otra.

    insistir: con el cuadro más nuevo se repite la ronda. A veces la lista lo trae antes de que la imagen esté, o falla solo un
    rato: el 28-dic el respaldo dio error 22 segundos y, por no volver a la de siempre, el cuadro salió 6 minutos tarde.
    """
    fuentes = [fuente] + [f for f in (PRINCIPAL, RESPALDO) if f != fuente] if RESPALDO[0] else [fuente]
    primera = None
    while True:
        for f in fuentes:
            try:
                return bajar_imagen(f, nombre, url), f, primera
            except Exception as e:                           # noqa: BLE001
                ultima = f"{type(e).__name__}: {e}"
                if primera is None:
                    primera = ultima
                    log(f"  {nombre}: {'la web anterior' if f == PRINCIPAL else 'el respaldo'} no la entregó ({ultima}).")
        if not insistir or time.time() + CADA > INICIO + INSISTIR:
            raise RuntimeError(ultima)
        time.sleep(CADA)


def pedir_arriba(t, caja):
    """Baja la lluvia del ángulo de más arriba (ACTUAL.completa) de ese momento. Corre a la vez que lo demás; deja en caja los niveles o la falla.
    Senamhi lo publica en el mismo segundo que el de siempre."""
    radar, sufijo = ACTUAL.completa[:2]
    for vuelta in range(2):
        try:
            imagen = guardar_niveles.pedir(f"/{radar}/imagen?f=Radar{ACTUAL.archivo}_{t:%Y%m%d-%H%M}_{sufijo}.png")
            b = io.BytesIO()
            Image.fromarray(guardar_niveles.lluvia(imagen)).save(b, "PNG", optimize=True)
            caja["png"] = b.getvalue()
            return
        except Exception as e:                               # noqa: BLE001
            caja["falla"] = f"{type(e).__name__}: {e}"
            if not vuelta:
                time.sleep(3)


def completar(t, hilo, caja):
    """Agrega esa lluvia al cuadro recién hecho. Si no llegó, el cuadro sale como siempre y paquetes.py lo completa en la corrida siguiente."""
    hilo.join(8)
    if "png" not in caja:
        log(f"  sin el ángulo de más arriba ({caja.get('falla', 'no llegó a tiempo')}): se completa en la próxima.")
        return
    ruta = DATOS / "radar" / f"{nombre_cuadro(t)}_lluvia.png"
    im, puntos = pc.completar_arriba(Image.open(ruta), io.BytesIO(caja["png"]))
    im.save(ruta, pnginfo=pc.MARCA)
    log(f"  completado con el ángulo de más arriba: {puntos} puntos.")
    if r2_sync.configurado():                                # así guardar_niveles.py no lo vuelve a pedir
        r2_sync._cliente().put_object(Bucket=r2_sync._bucket(), Key=guardar_niveles.clave(f"{t:%Y%m%d-%H%M}", ACTUAL.completa[2]),
                                      Body=caja["png"], ContentType="image/png")


def anotar_respaldo(motivo):
    """Deja en R2 desde cuándo se usa el respaldo; worker/vigilante.js avisa si pasa de una hora.

    Solo se llama cuando se usó. Al volver la fuente de siempre no se escribe nada: la nota queda vieja y deja de contar.
    """
    s3, clave, ahora = r2_sync._cliente(), "vigilante/respaldo.json", datetime.now(timezone.utc)
    desde = ahora.isoformat()
    try:
        o = s3.get_object(Bucket=r2_sync._bucket(), Key=clave)
        if ahora - o["LastModified"] < timedelta(minutes=15):          # viene de la corrida anterior: es el mismo corte
            desde = json.loads(o["Body"].read())["desde"]
    except s3.exceptions.NoSuchKey:
        pass
    s3.put_object(Bucket=r2_sync._bucket(), Key=clave, ContentType="application/json",
                  Body=json.dumps({"desde": desde, "motivo": motivo}, ensure_ascii=False).encode())
    log(f"Radar por el respaldo desde {desde[:16]} UTC.")


def archivar_nivel(base, sufijo, temperaturas):
    """Guarda en archivo/ los niveles (dBZ) de otro ángulo del radar, para compararlos después. No van a la página."""
    urls = json.loads(pedir(f"{base}/lista", cabeceras={"X-Clave": RELAY_CLAVE}).decode("utf-8"))["data"]["images"]["urls"]
    nombres = sorted(u.rsplit("/", 1)[1] for u in urls if u.endswith(sufijo + ".png") and _hora_radar(u))
    ya = set()
    if r2_sync.configurado() and nombres:
        for dia in {f"{_hora_radar(n):%Y-%m-%d}" for n in nombres}:
            ya |= {k.rsplit("/", 1)[1] for k in r2_sync._listar(r2_sync._cliente(), f"{r2_sync.ARCHIVO}dbz/{dia}/")}
    faltan = [n for n in nombres if n[:-4] + "_dbz.png" not in ya][-ACTUAL.tope_cuadros:]
    for nombre in faltan:
        ruta = DESCARGAS / "radar" / nombre
        ruta.parent.mkdir(parents=True, exist_ok=True)
        ruta.write_bytes(pedir(f"{base}/imagen?f={nombre}", cabeceras={"X-Clave": RELAY_CLAVE}))
        dbz = rx.extraer(ruta)[1]
        pc.guardar_dbz(dbz, ruta.stem, DATOS)
        if ACTUAL.aprender:
            ruta_nc = sx.descargar_cercano(_hora_radar(nombre), DESCARGAS / "goes")
            if str(ruta_nc) not in temperaturas:
                temperaturas[str(ruta_nc)] = pc.leer_temperatura(ruta_nc)
            cerros.anotar(sufijo, dbz, temperaturas[str(ruta_nc)])
    log(f"Nivel {sufijo}: {len(faltan)} cuadros archivados.")


# ---------------------------------------------------------------- Principal ---
def main():
    if SALIDA.exists():
        shutil.rmtree(SALIDA)
    shutil.copytree(RAIZ / "web", SALIDA)
    (DATOS / "radar").mkdir(parents=True, exist_ok=True)
    (DATOS / "sat").mkdir(parents=True, exist_ok=True)

    n_r2 = r2_sync.bajar(DATOS) if r2_sync.configurado() else 0
    if n_r2:
        log(f"Recuperados {n_r2} archivos desde R2.")
    else:
        restaurar()

    ahora, falla = datetime.now(timezone.utc), None
    try:
        lista, fuente, motivo = elegir_lista()
    except Exception as e:                                   # noqa: BLE001
        falla = e
        log(f"No pude pedir la lista a Senamhi: {e}")
        lista, fuente, motivo = None, PRINCIPAL, None
    responde, lista = lista is not None, lista or []
    lista = [(t, u) for t, u in lista if t >= ahora - VENTANA]
    nuevos = [(t, u) for t, u in lista
              if not (DATOS / "radar" / f"{nombre_cuadro(t)}_lluvia.png").exists()]
    log(f"Senamhi: {len(lista)} cuadros en la ventana, {len(nuevos)} nuevos.")

    cuenta = None          # ecos fijos que ya aprendió cerros.py
    if ACTUAL.sin_cerros and nuevos and r2_sync.configurado():
        try:
            cuenta = cerros.leer(ACTUAL.sufijo)
        except Exception as e:                               # noqa: BLE001
            log(f"No pude leer la cuenta de cerros: {type(e).__name__}: {e}")

    temperaturas = {}      # archivo .nc -> matriz (para no leer dos veces el mismo satélite)
    hechos = 0
    for t, url in nuevos[-ACTUAL.tope_cuadros:]:
        nombre = f"{nombre_cuadro(t)}.png"
        hilo, caja = None, {}
        try:
            ruta_radar = DESCARGAS / "radar" / nombre
            ruta_radar.parent.mkdir(parents=True, exist_ok=True)
            imagen, de, falla_imagen = traer_imagen(fuente, nombre, url, bool(RESPALDO[0]) and t == lista[-1][0])
            if fuente == PRINCIPAL and de == RESPALDO:       # y las que falten, también
                fuente, motivo = RESPALDO, f"no entregó una imagen ({falla_imagen})"
            ruta_radar.write_bytes(imagen)
            if ACTUAL.completa and t == lista[-1][0] and os.environ.get("RADARES_CLAVE"):      # los anteriores, si faltan, los completa paquetes.py
                hilo = threading.Thread(target=pedir_arriba, args=(t, caja), daemon=True)
                hilo.start()

            ruta_nc = sx.descargar_cercano(t, DESCARGAS / "goes")
            clave = str(ruta_nc)
            if clave not in temperaturas:
                temperaturas[clave] = pc.leer_temperatura(ruta_nc)
            hora_s = sx._hora_de_nombre(Path(ruta_nc).name)
            pc.generar(ruta_radar, temperaturas[clave], Path(ruta_nc).name,
                       hora_s.isoformat() if hora_s else None, DATOS, cuenta)
            if ACTUAL.aprender:
                cerros.anotar(ACTUAL.sufijo, rx.extraer(ruta_radar)[1], temperaturas[clave])
            if hilo:
                try:
                    completar(t, hilo, caja)
                except Exception as e:                       # noqa: BLE001
                    log(f"  no se pudo completar: {type(e).__name__}: {e}")
            hechos += 1
            NUEVOS.append(t)
            log(f"  listo {nombre}")
        except Exception as e:                               # noqa: BLE001
            log(f"  FALLÓ {nombre}: {type(e).__name__}: {e}")

    for otro, sufijo in ACTUAL.otros_niveles if RELAY_URL and responde else ():      # si la lista falló, esta también: no esperar de nuevo
        try:
            archivar_nivel(RELAY_URL.rsplit("/", 1)[0] + "/" + otro, sufijo, temperaturas)
        except Exception as e:                               # noqa: BLE001
            log(f"No pude archivar el nivel {sufijo}: {type(e).__name__}: {e}")

    sin, causas = [], {}
    try:
        hay = [t for p in (DATOS / "radar").glob("*_lluvia.png") if ACTUAL.sufijo in p.name and (t := _hora_radar(p.name))]
        sin = sin_radar.momentos(hay, datetime.now(timezone.utc), VENTANA)
        if sin:
            causas = sin_radar.causas(sin, hay, [t for t, _ in lista], falla, DATOS / "estado.js")
            sin_radar.bajar_nubes(sin, DATOS, DESCARGAS, temperaturas, log)
    except Exception as e:                                   # noqa: BLE001
        log(f"No pude preparar las nubes del corte: {type(e).__name__}: {e}")
    if ACTUAL.udep and sin:
        try:
            udep.traer(sin, DATOS, log)
        except Exception as e:                               # noqa: BLE001
            log(f"No pude traer el radar de la UDEP: {type(e).__name__}: {e}")

    cuadros, solos = reconstruir_indice(sin, causas)
    log(f"Publicando {len(cuadros)} cuadros ({hechos} nuevos en esta ejecución)" + (f" y {len(solos)} sin radar." if solos else "."))
    if not cuadros and not solos:
        log("No hay ningún cuadro que publicar.")
        return 1
    rayos_faltan = 0
    try:
        rayos_faltan = rayos.actualizar(DATOS, VENTANA, log, ACTUAL.tope_rayos)
    except Exception as e:                                  # noqa: BLE001
        log(f"No pude actualizar los rayos: {e}")        
    if ACTUAL.kmh_por_rumbo:
        try:
            movimiento.actualizar(DATOS, log)
        except Exception as e:                              # noqa: BLE001
            log(f"No pude medir el movimiento: {e}")
    paquetes.actualizar(DATOS, log)
    if ACTUAL.previa:
        try:
            import vista_previa              # aquí, porque necesita los datos de "previa"
            vista_previa.actualizar(DATOS, log)
        except Exception as e:                              # noqa: BLE001
            log(f"No pude armar la vista previa: {e}")
    if r2_sync.configurado():
        s, a, b = r2_sync.subir(DATOS)
        log(f"R2: {s} subidos, {a} archivados, {b} borrados.")
        if motivo:
            print(f"::warning title=Radar {ACTUAL.id} por el respaldo::La web anterior de Senamhi: {motivo}", flush=True)
            try:
                anotar_respaldo(motivo)
            except Exception as e:                          # noqa: BLE001
                log(f"No pude anotar el uso del respaldo: {type(e).__name__}: {e}")
        try:
            cerros.guardar(log)
        except Exception as e:                              # noqa: BLE001
            log(f"No pude guardar la cuenta de cerros: {type(e).__name__}: {e}")
        # Una hora guardada ya no se rehace: con topes, primero hay que ponerse al día
        if ACTUAL.tope_rayos and (len(nuevos) > ACTUAL.tope_cuadros or rayos_faltan > 15):
            log(f"Poniéndose al día: faltan {len(nuevos) - hechos} cuadros y {rayos_faltan} archivos de rayos.")
            return 0
        try:
            historial.actualizar(DATOS, VENTANA, log)
        except Exception as e:                              # noqa: BLE001
            log(f"No pude guardar el historial (se reintenta en la próxima): {type(e).__name__}: {e}")
    return 0


def correr():
    """Una pasada y, si Senamhi viene atrasado, otra: la primera publica lo que ya hay y la segunda espera al siguiente."""
    codigo = main()
    if CICLO and codigo == 0:
        tengo = ultimo_publicado()
        if (NUEVOS and tengo and tengo < cuadro_que_toca() and time.time() - tengo.timestamp() < CORTE
                and time.time() < INICIO + ESPERA_ATRASO - 30):
            log("Senamhi viene atrasado: espero el siguiente en esta misma corrida.")
            codigo = main()
    return codigo


if __name__ == "__main__":
    sys.exit(correr())
