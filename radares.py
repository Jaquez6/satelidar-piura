"""
Lo propio de cada radar: dónde está, cómo viene su imagen, qué recorte del satélite le toca y dónde se guarda.
El resto del código no nombra ningún radar: agregar uno debería ser agregar datos aquí.

Cada proceso trabaja con un solo radar, el de la variable de entorno RADAR ("piura" si no se indica). todos.py los lanza.
Medidas de Ica y Lima: tomadas el 26-dic-2026 de sus imágenes (borde del alcance y marcas de grados).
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
    ciclo: int                    # segundos entre cuadros. 0 = irregular: no se espera al que toca
    demora: int                   # segundos desde la hora del cuadro hasta que Senamhi lo publica
    # --- Ubicación, y geometría de la imagen en píxeles
    lat: float
    lon: float
    alcance_km: int
    tamano: tuple                 # (ancho, alto)
    centro: tuple                 # (x, y) del radar
    px_por_grado: float           # mapa plano: mismo valor en lon y lat
    radios: tuple                 # el alcance en píxeles, a lo ancho y a lo alto: lejos del ecuador se ve como un óvalo
    medio: float                  # medio lado del recorte cuadrado que se usa; el lado debe ser múltiplo de 4
    excluir: tuple                # (x0, y0, x1, y1): textos y logos cuyos colores se confunden con la lluvia
    # --- Recorte del satélite y de los rayos (oeste, este, sur, norte)
    ventana: tuple
    # --- Dónde se guarda en R2. "datos/" es lo que lee la página; "archivo/", lo permanente
    datos: str
    guardado: str
    copia_pintada: bool           # guardar además cada imagen suelta ya coloreada (repite lo que hay en dbz/ e historial/)
    limpiar: bool                 # quitar de lo que se muestra los ecos que no son lluvia (limpieza.py)
    aprender: bool                # contar los ecos con cielo despejado, para ubicar los cerros (cerros.py)
    publico: bool                 # False = se guarda en silencio: sin aviso de caché
    # --- Topes por corrida, para que ponerse al día la primera vez no choque con el límite de tiempo de todos.py
    tope_cuadros: int
    tope_rayos: int               # archivos de 20 segundos; 0 = sin tope
    # --- Otros niveles que solo se archivan: (nombre en el intermediario, sufijo)
    otros_niveles: tuple
    # --- Movimiento: avance mínimo en km/h hacia E, SE, S, SO, O, NO, N, NE. None = no se muestra
    # Vacío = no se mide: la regla se calibró con tormentas de Piura y con cuadros cada 5 minutos exactos
    kmh_por_rumbo: tuple
    # --- Imagen al compartir el enlace: esquina oeste y norte, píxeles por grado y ciudades (nombre, lat, lon, lado del texto). Vacío = no se arma
    previa: tuple
    previa_ciudades: tuple
    previa_grandes: tuple         # las que van con letra más grande
    limites: str = "limites.js"   # fronteras, en web/datos/
    credito: str = "Radar de Senamhi y satélite GOES-19"
    intermediario: str = ""       # su nombre en intermediario/index.js, si no es el id
    paso: int = 4                 # puntos de la imagen por celda al medir el movimiento. El lado del recorte debe ser múltiplo
    # --- limpieza.py: hasta qué tamaño (km²) una mancha puede ser parte de un rayo; mota suelta; vecina que la salva; y si se quitan
    # también las manchas largas y angostas que apuntan al radar, y los ecos fijos que aprendió cerros.py
    limpieza_km2: tuple = (31.2, 1.0, 7.8)
    sin_franjas: bool = False
    sin_cerros: bool = False
    # --- Ángulo de más arriba que completa la lluvia donde el de la página no marca nada: (nombre en el intermediario, sufijo de la
    # imagen, nombre en archivo/niveles/, hasta cuántos km del radar: más lejos mira demasiado alto). Vacío = no se completa
    completa: tuple = ()
    udep: bool = False            # mientras falte Senamhi, usar el radar de la Universidad de Piura (udep.py)


RADARES = {r.id: r for r in (
    Radar(
        id="piura",
        localidad="PIU", archivo="PIU", producto="HRef_QC", nivel="E00p5", sufijo="HRef_E00p5_QC",
        ciclo=300, demora=218,
        lat=-5.1671, lon=-80.6892, alcance_km=250,          # indicado en la propia imagen
        tamano=(1204, 1296), centro=(564.0, 679.0), px_por_grado=214.4, radios=(482.0, 482.0), medio=482.0,
        excluir=(
            (840, 168, 1072, 275),   # logo Senamhi
            (55, 180, 290, 275),     # leyenda de regiones
            (55, 1085, 330, 1210),   # fecha y hora grandes
            (0, 195, 60, 1090),      # etiquetas de latitud (3° S ... 7° S)
            (0, 1210, 1072, 1248),   # etiquetas de longitud (83° W ... 79° W)
        ),
        ventana=(-82.9373, -78.4411, -7.4152, -2.9190),
        completa=("piura-medio", "HRef_E01p3_QC", "dbz13", 150), udep=True,
        datos="datos/", guardado="archivo/", copia_pintada=True, limpiar=False, aprender=False, publico=True,
        tope_cuadros=40, tope_rayos=0, otros_niveles=(),
        kmh_por_rumbo=(None, 15, 15, 10, 10, 10, 10, None),      # al norte pedía 15; con 7 días de archivo, desde 10 acierta 87 % de 250
        previa=(-82.55, -4.02, 330),
        previa_ciudades=(
            ("Piura", -5.1945, -80.6328, "d"), ("Sullana", -4.9039, -80.6853, "d"),
            ("Talara", -4.5772, -81.2719, "d"), ("Paita", -5.0892, -81.1144, "i"),
            ("Sechura", -5.5569, -80.8222, "d"), ("Chulucanas", -5.0956, -80.1625, "d"),
            ("Ayabaca", -4.6403, -79.7153, "d"), ("Huancabamba", -5.2383, -79.4506, "d")),
        previa_grandes=("Piura", "Sullana"),
    ),
    Radar(
        id="ica",
        localidad="ICA", archivo="ICA", producto="HRef_QC", nivel="E00p5", sufijo="HRef_E00p5_QC",
        ciclo=300, demora=218,
        lat=-14.0490, lon=-75.7514, alcance_km=250,
        tamano=(1237, 1296), centro=(578.34, 679.43), px_por_grado=214.1, radios=(495.5, 483.8), medio=496.0,
        excluir=(
            (865, 168, 1101, 275),   # logo Senamhi
            (55, 180, 295, 275),     # leyenda de regiones
            (55, 1085, 335, 1210),   # fecha y hora grandes
            (0, 195, 60, 1110),      # etiquetas de latitud
            (0, 1210, 1101, 1256),   # etiquetas de longitud
        ),
        ventana=(-78.0696, -73.4362, -16.3637, -11.7303),
        datos="datos/ica/", guardado="archivo/ica/", copia_pintada=False, limpiar=True, aprender=True, publico=True,
        tope_cuadros=6, tope_rayos=240, otros_niveles=(),
        kmh_por_rumbo=(None, 15, 15, 10, 10, 10, 15, None),      # parecidas a las de Piura, mientras se juntan lluvias de Ica para calibrarlo
        previa=(-78.05, -12.93, 300),
        previa_ciudades=(
            ("Ica", -14.0641, -75.7291, "d"), ("Pisco", -13.7100, -76.2030, "d"), ("Chincha", -13.4176, -76.1326, "d"),
            ("Cañete", -13.0778, -76.3875, "d"), ("Nasca", -14.8277, -74.9371, "d"), ("Palpa", -14.5337, -75.1852, "d"),
            ("Ayacucho", -13.1604, -74.2257, "i"), ("Puquio", -14.6940, -74.1242, "i")),
        previa_grandes=("Ica", "Pisco"),
        limites="limites-ica.js",
    ),
    # Lima es del IGP: alcance corto, sin filtrar (muestra ecos de cerros e interferencias) y con otro ritmo.
    # Se muestra el nivel de 2.0°, que ve bien el 50 % del círculo; el de 0.0° ve el 33 %, todo dentro de lo que ve el otro, pero mira
    # más bajo sobre la costa. Se guardan los dos, para compararlos cuando llueva (César, 26-dic-2026).
    Radar(
        id="lima", intermediario="lima-2",
        localidad="LIM", archivo="Lima", producto="HRef", nivel="E02p0", sufijo="HRef_E02p0",
        ciclo=0, demora=0,
        lat=-11.9639, lon=-76.5425, alcance_km=60,
        tamano=(1226, 1296), centro=(571.90, 687.62), px_por_grado=890.3, radios=(490.6, 482.9), medio=492.0,
        excluir=(
            (860, 168, 1092, 275),   # logo Senamhi
            (55, 180, 295, 275),     # leyenda de regiones
            (55, 1085, 335, 1210),   # fecha y hora grandes
            (0, 195, 60, 1110),      # etiquetas de latitud
            (0, 1210, 1092, 1256),   # etiquetas de longitud
            (900, 1110, 1092, 1185),  # logo IGP
        ),
        ventana=(-77.0961, -75.9909, -12.5159, -11.4106),
        datos="datos/lima/", guardado="archivo/lima/", copia_pintada=False, limpiar=True, aprender=True, publico=True,
        tope_cuadros=6, tope_rayos=240, otros_niveles=(("lima", "HRef_E00p0"),),
        kmh_por_rumbo=(None, 15, 15, 10, 10, 10, 15, None), paso=8,      # reglas de Piura, sin calibrar
        limpieza_km2=(12.0, 0.3, 3.0), sin_franjas=True, sin_cerros=True,
        previa=(-77.0955, -11.66, 1090),
        previa_ciudades=(
            ("Lima", -12.0460, -77.0306, "d"), ("Chosica", -11.9368, -76.6969, "d"), ("Matucana", -11.8447, -76.3861, "d"),
            ("Cieneguilla", -12.1125, -76.8170, "d"), ("San Mateo", -11.7586, -76.3000, "i"), ("Huaycán", -12.0130, -76.8264, "d"),
            ("Comas", -11.9573, -77.0497, "d")),
        previa_grandes=("Lima", "Chosica"),
        limites="limites-lima.js", credito="Radar del IGP y Senamhi, y satélite GOES-19",
    ),
)}

ACTUAL = RADARES[os.environ.get("RADAR") or "piura"]      # un nombre mal escrito debe fallar, no caer en Piura
