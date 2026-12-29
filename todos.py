"""
Actualiza todos los radares en una misma corrida: un proceso por radar (actualizar.py), a la vez.

  - Las nubes y los rayos se bajan de NOAA una sola vez para todos (satelite_extract.una_vez).
  - Piura manda: corre como siempre y su resultado es el de la corrida. Los demás van con menos prioridad y con límite de
    tiempo; si uno falla o se cuelga, queda anotado en el registro y los otros siguen.

Sin la clave RADARES_CLAVE solo corre Piura. Prueba suelta:  py todos.py
"""
import os
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

from radares import RADARES

RAIZ = Path(__file__).parent
PRINCIPAL = "piura"
LIMITE = 170                    # segundos para los demás radares; la corrida se repite cada 5 minutos
INTERMEDIARIO = os.environ.get("RADARES_URL", "https://radares-senamhi.jaquez6.workers.dev").rstrip("/")


def entorno(radar, compartida):
    e = {**os.environ, "RADAR": radar, "RAYOS_COMPARTIDOS": str(compartida), "PYTHONIOENCODING": "utf-8"}
    if radar != PRINCIPAL:
        e.update(SALIDA=f"_site-{radar}", RELAY_URL=f"{INTERMEDIARIO}/{RADARES[radar].intermediario or radar}", RELAY_CLAVE=os.environ["RADARES_CLAVE"])
    elif os.environ.get("RADARES_CLAVE"):          # Piura sale de la web anterior de Senamhi; si falla, del mismo servicio que Ica y Lima
        e.update(RESPALDO_URL=f"{INTERMEDIARIO}/{radar}", RESPALDO_CLAVE=os.environ["RADARES_CLAVE"])
    return e


def correr(radar, compartida, resultado):
    """Corre un radar guardando lo que escribe, para mostrarlo junto y al final."""
    ini, orden = time.time(), [sys.executable, str(RAIZ / "actualizar.py")]
    if os.name == "posix":
        orden = ["nice", "-n", "10"] + orden
    p = subprocess.Popen(orden, env=entorno(radar, compartida), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                         text=True, encoding="utf-8", errors="replace")
    try:
        texto, codigo = p.communicate(timeout=LIMITE)[0], p.returncode
    except subprocess.TimeoutExpired:
        p.kill()
        texto, codigo = p.communicate()[0], f"cortado a los {LIMITE} s"
    resultado[radar] = codigo, texto, time.time() - ini


def aparte(archivo, nombre, salida):
    """Lo que no va con el cuadro del radar: el informe del PECHP y lo que solo se archiva (guardar_niveles.py). Si falla, solo queda anotado."""
    try:
        p = subprocess.run([sys.executable, str(RAIZ / archivo)], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=80,
                           env={**os.environ, "PYTHONIOENCODING": "utf-8"}, text=True, encoding="utf-8", errors="replace")
        if p.stdout.strip():
            salida.append(("" if p.returncode == 0 else nombre + ": ") + p.stdout.strip().splitlines()[-1])
    except Exception as e:                                   # noqa: BLE001
        salida.append(f"{nombre}: {type(e).__name__}")


def main():
    otros = [r for r in RADARES if r != PRINCIPAL] if os.environ.get("RADARES_CLAVE") else []
    resultado, informe = {}, []
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as carpeta:
        hilos = [threading.Thread(target=correr, args=(r, carpeta, resultado)) for r in otros] + [
            threading.Thread(target=aparte, args=(*q, informe)) for q in (("tambogrande.py", "Tambogrande"), ("guardar_niveles.py", "Velocidad y ángulo alto"))]      # ("vientos.py", "Vientos"): apagado, ver radares/piura.js
        for h in hilos:
            h.start()
        codigo = subprocess.run([sys.executable, str(RAIZ / "actualizar.py")], env=entorno(PRINCIPAL, carpeta)).returncode
        for h in hilos:
            h.join()
    print(*informe, sep="\n", end="\n" if informe else "", flush=True)
    for r in otros:
        cod, texto, seg = resultado.get(r, ("no arrancó", "", 0))
        print(f"::group::{r} ({seg:.0f} s)\n{texto}\n::endgroup::")
        if cod != 0:
            print(f"::warning title=Radar {r}::No se actualizó: {cod}. Piura no se afecta.")
    return codigo


if __name__ == "__main__":
    sys.exit(main())
