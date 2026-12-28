"""
Trae el informe diario de caudales del Proyecto Especial Chira Piura (PECHP) y lo deja tal cual en R2, en pechp/AAAA-MM-DD.csv.
De ahí lo lee worker/rios.js para Tambogrande, porque Senamhi retiró esa estación de su lista.

Lo pide GitHub y no el Worker porque a ese servidor le falta enviar su certificado intermedio, y Cloudflare lo rechaza (HTTP 526).
La conexión se verifica igual: el certificado que falta es público y está en certificados/. Vence el 2-nov-2027; si el PECHP
cambia de autoridad antes, esto falla y hay que poner el nuevo. No quitar la verificación.

Lo corre todos.py. Prueba suelta, sin R2: muestra la fila de Tambogrande de un día:  py tambogrande.py 2026-12-27
"""
import csv
import io
import ssl
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

URL = "https://servicios.regionpiura.gob.pe/datosh/csv/"
CERTIFICADO = Path(__file__).parent / "certificados" / "thawte-tls-rsa-ca-g1.pem"
UA = "satelidar-piura/1.0 (proyecto personal lluvia.pe; un informe al dia; datos del PECHP con credito)"
CARPETA, MARCA = "pechp/", "pechp/ultimo_pedido"
DESDE, FUERTE = 7 * 60 + 30, 13 * 60       # minutos del día en Perú: antes no sale; hasta la 1 p. m. se pide más seguido
CADA, CADA_TARDE = 15, 60                  # minutos entre pedidos mientras falta el informe


def pedir(dia):
    """El informe de un día (AAAA-MM-DD), o None si todavía no sale."""
    seguro = ssl.create_default_context()
    seguro.load_verify_locations(CERTIFICADO)
    try:
        with urllib.request.urlopen(urllib.request.Request(URL + dia, headers={"User-Agent": UA}), timeout=20, context=seguro) as r:
            crudo = r.read(200_000)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise
    if b"CAUDAL07H" not in crudo[:400]:
        raise RuntimeError("lo que llegó no es el informe")
    return crudo


def fila(crudo):
    """La fila de Tambogrande como diccionario, o {} si no está."""
    return next((f for f in csv.DictReader(io.StringIO(crudo.decode("utf-8-sig"))) if f["ESTACION"] == "TAMBOGRANDE"), {})


def toca(ahora, guardados):
    """El día que hay que pedir, o None. guardados: clave -> cuándo se guardó, de lo que hay en pechp/."""
    peru = ahora - timedelta(hours=5)
    dia, minuto = f"{peru:%Y-%m-%d}", peru.hour * 60 + peru.minute
    if minuto < DESDE or f"{CARPETA}{dia}.csv" in guardados:
        return None
    cada = CADA if minuto < FUERTE else CADA_TARDE
    if MARCA in guardados and ahora - guardados[MARCA] < timedelta(minutes=cada - 1):
        return None
    return dia


def main():
    if len(sys.argv) > 1:
        crudo = pedir(sys.argv[1])
        print(fila(crudo) or "Sin Tambogrande." if crudo else "Todavía no sale.")
        return
    import r2_sync
    if not r2_sync.configurado():
        return
    s3, ahora = r2_sync._cliente(), datetime.now(timezone.utc)
    dia = toca(ahora, r2_sync._listar(s3, CARPETA))
    if not dia:
        return
    s3.put_object(Bucket=r2_sync._bucket(), Key=MARCA, Body=dia.encode())      # antes de pedir: si falla, tampoco se insiste
    crudo = pedir(dia)
    if crudo and not fila(crudo).get("CAUDAL07H"):           # salió sin su dato: se vuelve a mirar, por si lo completan
        crudo = None
    if crudo:
        s3.put_object(Bucket=r2_sync._bucket(), Key=f"{CARPETA}{dia}.csv", Body=crudo, ContentType="text/csv; charset=utf-8")
    print(f"Tambogrande, informe del {dia}: " + ("guardado." if crudo else "todavía no sale."))


if __name__ == "__main__":
    main()
