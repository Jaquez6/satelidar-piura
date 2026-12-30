"""
Sincroniza los datos del sitio con Cloudflare R2 (API compatible con S3).

- bajar(): trae de R2 la ventana vigente (datos/, o la carpeta de su radar) para seguir trabajando sobre ella.
- subir(): sube lo nuevo, reemplaza los índices, borra de datos/ lo que salió de la
  ventana y guarda una copia permanente del radar en archivo/AAAA-MM-DD/.

Variables de entorno:
  R2_ENDPOINT           https://<ID_DE_CUENTA>.r2.cloudflarestorage.com
  R2_ACCESS_KEY_ID      clave de acceso del token de R2
  R2_SECRET_ACCESS_KEY  clave secreta del token de R2
  R2_BUCKET             nombre del bucket (por defecto satelidar-datos)
  CF_ZONA               identificador de zona de lluvia.pe en Cloudflare
  CF_TOKEN_CACHE        token que solo puede borrar caché en esa zona
Sin las dos últimas todo funciona igual, pero cada visita lee el índice de R2.
"""
import json
import os
import re
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

import boto3
from botocore.config import Config

from radares import ACTUAL

HILOS = 24                 # transferencias a la vez
GRACIA = timedelta(minutes=15)   # lo reemplazado no se borra enseguida: alguien puede tener todavía el índice anterior

PREFIJO = ACTUAL.datos              # "datos/" en Piura
ARCHIVO = ACTUAL.guardado           # "archivo/" en Piura
SUBCARPETAS = ("radar/", "sat/", "paq/", "udep/")
INDICES = ("index.js", "extra.js", "rayos.js", "estado.js", "movimiento.js", "previa.jpg")
TIPOS = {".png": "image/png", ".jpg": "image/jpeg", ".json": "application/json",
         ".js": "application/javascript; charset=utf-8"}


def configurado():
    return all(os.environ.get(k) for k in ("R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"))


def _bucket():
    return os.environ.get("R2_BUCKET", "satelidar-datos")


def _cliente():
    return boto3.client(
        "s3",
        endpoint_url=os.environ["R2_ENDPOINT"],
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
        region_name="auto",
        config=Config(max_pool_connections=HILOS),
    )


def _es_dato(rel):
    return rel in INDICES or rel.startswith(SUBCARPETAS)


def _con_cache():
    return bool(os.environ.get("CF_ZONA") and os.environ.get("CF_TOKEN_CACHE"))


def _cache_indice():
    """Con aviso de caché, todos comparten una copia del índice en Cloudflare; dura 1 min por si el aviso fallara."""
    return "public, max-age=0, s-maxage=60" if _con_cache() else "no-cache"


def renovar_cache(rutas=(PREFIJO + "estado.js",)):
    """Le pide a Cloudflare que suelte su copia del índice, para que el cuadro nuevo se vea al instante."""
    pedido = urllib.request.Request(
        f"https://api.cloudflare.com/client/v4/zones/{os.environ['CF_ZONA']}/purge_cache",
        data=json.dumps({"prefixes": ["datos.lluvia.pe/" + r for r in rutas]}).encode(),
        headers={"Authorization": "Bearer " + os.environ["CF_TOKEN_CACHE"], "Content-Type": "application/json"})
    with urllib.request.urlopen(pedido, timeout=15) as r:
        if not json.load(r).get("success"):
            raise RuntimeError("Cloudflare no aceptó renovar la caché")


def _listar(s3, prefijo):
    """Lo que hay en R2: clave -> fecha en que se subió."""
    claves = {}
    for pagina in s3.get_paginator("list_objects_v2").paginate(Bucket=_bucket(), Prefix=prefijo):
        for o in pagina.get("Contents", []):
            claves[o["Key"]] = o["LastModified"]
    return claves


def _poner(s3, clave, archivo, es_indice):
    s3.upload_file(str(archivo), _bucket(), clave, ExtraArgs={
        "ContentType": TIPOS.get(archivo.suffix, "application/octet-stream"),
        # Los índices cambian cada 5 min; los cuadros nunca cambian una vez hechos.
        "CacheControl": _cache_indice() if es_indice else "public, max-age=86400, immutable",
    })


def bajar(carpeta_datos: Path):
    """Trae de R2 lo necesario para seguir: índices y .json. Devuelve cuántos archivos hay.

    Las imágenes ya hechas no se bajan: basta saber que existen, así que se deja un
    archivo vacío con su nombre. subir() nunca sube esos archivos vacíos.
    """
    s3 = _cliente()
    pequenos, n = [], 0
    for clave in _listar(s3, PREFIJO):
        rel = clave[len(PREFIJO):]
        if not _es_dato(rel):
            continue
        destino = carpeta_datos / rel
        destino.parent.mkdir(parents=True, exist_ok=True)
        if rel.endswith((".png", ".bin")):
            destino.touch()
        else:
            pequenos.append((clave, destino))
        n += 1

    def traer(par):
        par[1].write_bytes(s3.get_object(Bucket=_bucket(), Key=par[0])["Body"].read())

    with ThreadPoolExecutor(HILOS) as hilos:
        list(hilos.map(traer, pequenos))
    return n

def subir(carpeta_datos: Path):
    """Deja datos/ en R2 igual que la carpeta local. Devuelve (subidos, archivados, borrados)."""
    s3 = _cliente()
    remoto = _listar(s3, PREFIJO)
    locales = {}
    for f in carpeta_datos.rglob("*"):
        if f.is_file():
            rel = f.relative_to(carpeta_datos).as_posix()
            if _es_dato(rel):
                locales[rel] = f

    subidos = archivados = 0
    nuevos = []                                      # (clave, archivo)
    # 0) Malla de dBZ para calcular mm: va solo al archivo permanente, no a la página.
    for f in sorted((carpeta_datos / "dbz").glob("*_dbz.png")):
        m = re.search(r"_(\d{4})(\d{2})(\d{2})-\d{4}_", f.name)
        if m:
            nuevos.append((f"{ARCHIVO}dbz/{m.group(1)}-{m.group(2)}-{m.group(3)}/{f.name}", f))
            archivados += 1
    # 1) Primero los cuadros nuevos, para que el índice nunca apunte a algo que falta.
    for rel, f in sorted(locales.items()):
        if rel in INDICES or PREFIJO + rel in remoto or f.stat().st_size == 0:
            continue
        nuevos.append((PREFIJO + rel, f))
        subidos += 1
        if ACTUAL.copia_pintada and rel.startswith("radar/"):
            m = re.search(r"_(\d{4})(\d{2})(\d{2})-\d{4}_", f.name)
            if m:
                nuevos.append((f"{ARCHIVO}{m.group(1)}-{m.group(2)}-{m.group(3)}/{f.name}", f))
                archivados += 1
    indices = [(PREFIJO + rel, locales[rel]) for rel in INDICES if rel in locales]
    subidos += len(indices)
    with ThreadPoolExecutor(HILOS) as hilos:         # a la vez; list() espera a todos y lanza el error si alguno falló
        list(hilos.map(lambda q: _poner(s3, *q, False), nuevos))
        # 2) Después los índices.
        list(hilos.map(lambda q: _poner(s3, *q, True), indices))
    if _con_cache() and ACTUAL.publico:
        try:
            renovar_cache()
            print("Caché del índice renovada.")
        except Exception as e:                              # noqa: BLE001
            print(f"No pude renovar la caché del índice (se renueva sola en 1 min): {e}")
    # 3) Al final, borrar de datos/ lo que ya salió de la ventana (el archivo/ no se toca).
    limite = datetime.now(timezone.utc) - GRACIA
    sobran = [k for k, fecha in remoto.items()
              if _es_dato(k[len(PREFIJO):]) and k[len(PREFIJO):] not in locales and fecha < limite]
    for i in range(0, len(sobran), 1000):
        s3.delete_objects(Bucket=_bucket(),
                          Delete={"Objects": [{"Key": k} for k in sobran[i:i + 1000]], "Quiet": True})
    return subidos, archivados, len(sobran)
