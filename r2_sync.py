"""
Sincroniza los datos del sitio con Cloudflare R2 (API compatible con S3).

- bajar(): trae de R2 la ventana vigente (datos/) para seguir trabajando sobre ella.
- subir(): sube lo nuevo, reemplaza los índices, borra de datos/ lo que salió de la
  ventana y guarda una copia permanente del radar en archivo/AAAA-MM-DD/.

Variables de entorno:
  R2_ENDPOINT           https://<ID_DE_CUENTA>.r2.cloudflarestorage.com
  R2_ACCESS_KEY_ID      clave de acceso del token de R2
  R2_SECRET_ACCESS_KEY  clave secreta del token de R2
  R2_BUCKET             nombre del bucket (por defecto satelidar-datos)
"""
import os
import re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import boto3
from botocore.config import Config

HILOS = 24                 # transferencias a la vez

PREFIJO = "datos/"
ARCHIVO = "archivo/"
SUBCARPETAS = ("radar/", "sat/", "paq/")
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


def _listar(s3, prefijo):
    claves = set()
    for pagina in s3.get_paginator("list_objects_v2").paginate(Bucket=_bucket(), Prefix=prefijo):
        for o in pagina.get("Contents", []):
            claves.add(o["Key"])
    return claves


def _poner(s3, clave, archivo, es_indice):
    s3.upload_file(str(archivo), _bucket(), clave, ExtraArgs={
        "ContentType": TIPOS.get(archivo.suffix, "application/octet-stream"),
        # Los índices cambian cada 10 min; los cuadros nunca cambian una vez hechos.
        "CacheControl": "no-cache" if es_indice else "public, max-age=86400, immutable",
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
    # 0) Malla de dBZ para calcular mm: va solo al archivo permanente, no a la página.
    for f in sorted((carpeta_datos / "dbz").glob("*_dbz.png")):
        m = re.search(r"_(\d{4})(\d{2})(\d{2})-\d{4}_", f.name)
        if m:
            _poner(s3, f"{ARCHIVO}dbz/{m.group(1)}-{m.group(2)}-{m.group(3)}/{f.name}", f, False)
            archivados += 1
    # 1) Primero los cuadros nuevos, para que el índice nunca apunte a algo que falta.
    for rel, f in sorted(locales.items()):
        if rel in INDICES or PREFIJO + rel in remoto or f.stat().st_size == 0:
            continue
        _poner(s3, PREFIJO + rel, f, False)
        subidos += 1
        if rel.startswith("radar/"):
            m = re.search(r"_(\d{4})(\d{2})(\d{2})-\d{4}_", f.name)
            if m:
                _poner(s3, f"{ARCHIVO}{m.group(1)}-{m.group(2)}-{m.group(3)}/{f.name}", f, False)
                archivados += 1
    # 2) Después los índices.
    for rel in INDICES:
        if rel in locales:
            _poner(s3, PREFIJO + rel, locales[rel], True)
            subidos += 1
    # 3) Al final, borrar de datos/ lo que ya salió de la ventana (el archivo/ no se toca).
    sobran = [k for k in remoto if _es_dato(k[len(PREFIJO):]) and k[len(PREFIJO):] not in locales]
    for i in range(0, len(sobran), 1000):
        s3.delete_objects(Bucket=_bucket(),
                          Delete={"Objects": [{"Key": k} for k in sobran[i:i + 1000]], "Quiet": True})
    return subidos, archivados, len(sobran)
