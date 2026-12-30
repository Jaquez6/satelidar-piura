# lluvia.pe · Piura

Mapa que junta el **satélite GOES-19** (nubes) con el **radar de Senamhi en Piura** (lluvia), para ver dónde llueve de verdad.
Se actualiza solo cada 10 minutos con GitHub Actions y se publica con GitHub Pages.

## Qué hay en cada archivo

- `todos.py`: lo que corre cada 5 minutos; lanza un proceso de `actualizar.py` por radar.
- `actualizar.py`: actualiza un radar (baja, procesa, publica la lista).
- `intermediario/`: Worker que alcanza los radares nuevos de Senamhi, que no responde a GitHub.
- `radares.py`: lo propio de cada radar (ubicación, imagen, recorte del satélite, carpetas). Agregar uno es agregar datos ahí.
- `limpieza.py`: quita ecos que no son lluvia (interferencias y cerros); hoy solo en Ica.
- `cerros.py`: aprende dónde hay ecos fijos, contando los que salen con cielo despejado.
- `procesar_cuadro.py`, `radar_extract.py`, `satelite_extract.py`: arman las capas de lluvia y nubes.
- `web/`: la página (`index.html`), Leaflet (`lib/`) y las fronteras (`datos/limites.js`).
- `web/radares/`: lo que la página necesita de cada radar (ciudades, zona tapada, textos).
- `generar_paginas.mjs`: arma `web/ica.html`, `web/lima.html` y `web/piura.html` desde `web/index.html`; corre solo al hacer deploy.
- `.github/workflows/actualizar.yml`: la programación de GitHub Actions.
- `video/`: videos para redes. Cada uno se piensa y se arma aparte, en `video/hechos/`, con las piezas comunes: `armar.py` (cortar la voz, tiempos, unir), `escena.js` (mapa) e `historia_dibujada.js` (dibujos). Primero se aprueban el guion y las imágenes fijas (`--fijas`). `detectar.py` tiene las reglas para saber cuándo hay una historia. `guion.py` y `generar.py` son la primera versión, que lo hacía todo sola: en pausa.
