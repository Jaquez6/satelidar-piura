"""
Pide la voz a ElevenLabs, frase por frase, y guarda cada una en R2 (archivo/voz/): una frase ya grabada no se vuelve a pagar.

  ELEVENLABS_CLAVE   clave de la cuenta. Sin ella, las frases que falten salen sin voz (sirve para probar)
  ELEVENLABS_VOZ     voz; por defecto, Fernando Martínez
  ELEVENLABS_MODELO  modelo; por defecto, eleven_multilingual_v2
"""
import hashlib
import json
import os

import urllib3

import r2_sync

VOZ = os.environ.get("ELEVENLABS_VOZ") or "dlGxemPxFMTY7iXagmOj"
MODELO = os.environ.get("ELEVENLABS_MODELO") or "eleven_multilingual_v2"
AJUSTES = {"stability": .42, "similarity_boost": .8, "style": .25, "use_speaker_boost": True}
CARPETA = "archivo/voz/"


def grabar(frases, carpeta, rehacer=()):
    """-> lista de archivos .mp3 (None = sin voz) y cuántas letras se pagaron. rehacer: números de frase (desde 1) que salieron mal."""
    clave = os.environ.get("ELEVENLABS_CLAVE", "").strip()
    s3 = r2_sync._cliente() if r2_sync.configurado() else None
    salida, letras = [], 0
    for i, texto in enumerate(frases):
        huella = hashlib.sha256(json.dumps([texto, VOZ, MODELO, AJUSTES], sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:24]
        archivo = carpeta / f"{huella}.mp3"
        if i + 1 not in rehacer:
            if not archivo.exists() and s3:
                try:
                    archivo.write_bytes(s3.get_object(Bucket=r2_sync._bucket(), Key=CARPETA + archivo.name)["Body"].read())
                except s3.exceptions.NoSuchKey:
                    pass
            if archivo.exists():
                salida.append(archivo)
                continue
        if not clave:
            salida.append(None)
            continue
        r = urllib3.request("POST", f"https://api.elevenlabs.io/v1/text-to-speech/{VOZ}?output_format=mp3_44100_128",
                            headers={"xi-api-key": clave}, json={"text": texto, "model_id": MODELO, "voice_settings": AJUSTES}, timeout=90, retries=False)
        if r.status != 200:
            raise RuntimeError(f"ElevenLabs respondió {r.status}: {r.data[:300].decode(errors='replace')}")
        archivo.write_bytes(r.data)
        letras += len(texto)
        if s3:
            s3.put_object(Bucket=r2_sync._bucket(), Key=CARPETA + archivo.name, Body=r.data, ContentType="audio/mpeg")
        salida.append(archivo)
    return salida, letras
