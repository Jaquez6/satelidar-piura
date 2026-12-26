# lluvia.pe · Piura

Mapa que junta el **satélite GOES-19** (nubes) con el **radar de Senamhi en Piura** (lluvia), para ver dónde llueve de verdad.
Se actualiza solo cada 10 minutos con GitHub Actions y se publica con GitHub Pages.

## Qué hay en cada archivo

- `todos.py`: lo que corre cada 5 minutos; lanza un proceso de `actualizar.py` por radar.
- `actualizar.py`: actualiza un radar (baja, procesa, publica la lista).
- `intermediario/`: Worker que alcanza los radares nuevos de Senamhi, que no responde a GitHub.
- `radares.py`: lo propio de cada radar (ubicación, imagen, recorte del satélite, carpetas). Agregar uno es agregar datos ahí.
- `limpieza.py`: quita ecos que no son lluvia (interferencias y cerros); hoy solo en Ica.
- `procesar_cuadro.py`, `radar_extract.py`, `satelite_extract.py`: arman las capas de lluvia y nubes.
- `web/`: la página (`index.html`), Leaflet (`lib/`) y las fronteras (`datos/limites.js`).
- `.github/workflows/actualizar.yml`: la programación de GitHub Actions.
