"""
Lo propio de cada radar: dónde está, cómo viene su imagen, qué recorte del satélite le toca y dónde se guarda.
El resto del código no nombra ningún radar: agregar uno debería ser agregar datos aquí.

Cada proceso trabaja con un solo radar, el de la variable de entorno RADAR ("piura" si no se indica).
"""
import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Radar:
    id: str
    # --- Cómo lo nombra Senamhi. Una imagen se llama Radar{archivo}_AAAAMMDD-HHMM_{sufijo}.png
    localidad: str
    archivo: str
    producto: str
    nivel: str
    sufijo: str
    ciclo: int                    # segundos entre cuadros
    demora: int                   # segundos desde la hora del cuadro hasta que Senamhi lo publica
    # --- Ubicación, y geometría de la imagen en píxeles
    lat: float
    lon: float
    alcance_km: int
    tamano: tuple                 # (ancho, alto)
    centro: tuple                 # (x, y) del radar
    px_por_grado: float           # mapa plano: mismo valor en lon y lat
    radio_px: float               # el alcance, en píxeles
    excluir: tuple                # (x0, y0, x1, y1): textos y logos cuyos colores se confunden con la lluvia
    # --- Recorte del satélite y de los rayos (oeste, este, sur, norte)
    ventana: tuple
    # --- Dónde se guarda en R2. "datos/" es lo que lee la página; "archivo/", lo permanente
    datos: str
    guardado: str
    copia_pintada: bool           # guardar además cada imagen suelta ya coloreada (repite lo que hay en dbz/ e historial/)
    # --- Movimiento: avance mínimo en km/h hacia E, SE, S, SO, O, NO, N, NE. None = no se muestra
    kmh_por_rumbo: tuple
    # --- Imagen al compartir el enlace: esquina oeste y norte, píxeles por grado y ciudades (nombre, lat, lon, lado del texto)
    previa: tuple
    previa_ciudades: tuple
    previa_grandes: tuple         # las que van con letra más grande


RADARES = {r.id: r for r in (
    Radar(
        id="piura",
        localidad="PIU", archivo="PIU", producto="HRef_QC", nivel="E00p5", sufijo="HRef_E00p5_QC",
        ciclo=300, demora=218,
        lat=-5.1671, lon=-80.6892, alcance_km=250,          # indicado en la propia imagen
        tamano=(1204, 1296), centro=(564.0, 679.0), px_por_grado=214.4, radio_px=482.0,
        excluir=(
            (840, 168, 1072, 275),   # logo Senamhi
            (55, 180, 290, 275),     # leyenda de regiones
            (55, 1085, 330, 1210),   # fecha y hora grandes
            (0, 195, 60, 1090),      # etiquetas de latitud (3° S ... 7° S)
            (0, 1210, 1072, 1248),   # etiquetas de longitud (83° W ... 79° W)
        ),
        ventana=(-82.9373, -78.4411, -7.4152, -2.9190),
        datos="datos/", guardado="archivo/", copia_pintada=True,
        kmh_por_rumbo=(None, 15, 15, 10, 10, 10, 15, None),
        previa=(-82.55, -4.02, 330),
        previa_ciudades=(
            ("Piura", -5.1945, -80.6328, "d"), ("Sullana", -4.9039, -80.6853, "d"),
            ("Talara", -4.5772, -81.2719, "d"), ("Paita", -5.0892, -81.1144, "i"),
            ("Sechura", -5.5569, -80.8222, "d"), ("Chulucanas", -5.0956, -80.1625, "d"),
            ("Ayabaca", -4.6403, -79.7153, "d"), ("Huancabamba", -5.2383, -79.4506, "d")),
        previa_grandes=("Piura", "Sullana"),
    ),
)}

ACTUAL = RADARES[os.environ.get("RADAR") or "piura"]      # un nombre mal escrito debe fallar, no caer en Piura
