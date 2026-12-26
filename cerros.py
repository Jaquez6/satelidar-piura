"""
Aprende dónde están los ecos fijos de un radar (cerros, edificios), para poder quitarlos cuando está nublado.

Idea: lo que el radar marca donde el satélite ve cielo despejado no es lluvia. Por cada punto se cuenta cuántas veces estuvo
despejado y en cuántas de esas hubo eco. Donde casi siempre lo hay, es un cerro. Con nubes encima no se cuenta nada, así que
una lluvia larga no se confunde con un cerro.

Junta la cuenta en archivo/{radar}/cerros-{sufijo}.npz de R2. La usa limpieza.py en los radares con sin_cerros=True (Lima).
  cielo   veces despejado, en la grilla del satélite
  eco     veces con eco de MIN_DBZ o más estando despejado, por punto de la imagen del radar
"""
import io

import numpy as np
from botocore.exceptions import ClientError

import limpieza
import r2_sync

MIN_DBZ = 12
pendientes = {}                       # sufijo -> [(dbz, temperatura), ...] de esta corrida


def anotar(sufijo, dbz, temp_c):
    pendientes.setdefault(sufijo, []).append((np.nan_to_num(dbz, nan=0.0) >= MIN_DBZ, temp_c))


def sumar(cielo, eco, hay, temp_c):
    """Agrega un cuadro a la cuenta (cambia cielo y eco)."""
    # Sin dato de nube no se sabe si estaba despejado: no cuenta
    despejado = limpieza._minimo_cerca(np.where(np.isnan(temp_c), -np.inf, temp_c), limpieza.VECINDAD) > limpieza.SIN_NUBE_C
    cielo += despejado
    y, x = np.nonzero(hay)
    ok = despejado[y * temp_c.shape[0] // hay.shape[0], x * temp_c.shape[1] // hay.shape[1]]
    eco[y[ok], x[ok]] += 1


def leer(sufijo):
    """La cuenta guardada en R2 -> (cielo, eco), o None si todavía no existe."""
    try:
        with np.load(io.BytesIO(r2_sync._cliente().get_object(Bucket=r2_sync._bucket(),
                                                              Key=f"{r2_sync.ARCHIVO}cerros-{sufijo}.npz")["Body"].read())) as z:
            return z["cielo"], z["eco"]
    except ClientError as e:                         # solo si no existe: una falla de red se lanza
        if e.response["Error"]["Code"] in ("NoSuchKey", "404"):
            return None
        raise


def guardar(log=print):
    """Suma los cuadros nuevos a lo guardado en R2. Va después de publicar."""
    s3 = r2_sync._cliente()
    for sufijo, cuadros in pendientes.items():
        clave = f"{r2_sync.ARCHIVO}cerros-{sufijo}.npz"
        cielo, eco = leer(sufijo) or (np.zeros(cuadros[0][1].shape, np.uint16), np.zeros(cuadros[0][0].shape, np.uint16))
        for hay, temp_c in cuadros:
            sumar(cielo, eco, hay, temp_c)
        b = io.BytesIO()
        np.savez_compressed(b, cielo=cielo, eco=eco)
        s3.put_object(Bucket=r2_sync._bucket(), Key=clave, Body=b.getvalue(), ContentType="application/octet-stream")
        log(f"Cerros {sufijo}: {len(cuadros)} cuadros más; hasta {int(cielo.max())} despejados, {len(b.getvalue()) // 1024} KB.")
    pendientes.clear()
