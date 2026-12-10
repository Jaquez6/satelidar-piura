# Nubes y lluvia · Piura

Mapa que junta el **satélite GOES-19** (nubes) con el **radar de Senamhi en Piura** (lluvia), para ver dónde llueve de verdad.
Se actualiza solo cada 10 minutos con GitHub Actions y se publica con GitHub Pages.

## Cómo ponerlo en marcha (lo haces tú, una sola vez)

1. Crea un repositorio **público** en GitHub (por ejemplo `radar-piura`) y sube todo el contenido de esta carpeta.
2. En el repositorio: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Ve a la pestaña **Actions**, abre "Actualizar radar y satélite" y pulsa **Run workflow**. La primera vez tarda unos minutos
   (baja las últimas 3 horas de radar y sus satélites).
4. Cuando termine, tu página estará en `https://TU-USUARIO.github.io/NOMBRE-DEL-REPO/`.
5. Desde ahí se ejecuta solo cada 10 minutos.

## Cosas que debes saber

- GitHub **desactiva los workflows programados** de un repositorio público si pasan 60 días sin actividad.
  Si un día la página deja de actualizarse, entra a Actions y reactívalo (o haz cualquier cambio pequeño en el repo).
- Las ejecuciones programadas pueden retrasarse o saltarse alguna. No se pierde nada: Senamhi guarda unas 3 horas de radar
  y la siguiente ejecución recupera lo que falte.
- La página guarda las últimas 6 horas (cambia `VENTANA_HORAS` en `.github/workflows/actualizar.yml`). Cada hora de más suma unos 3 MB.
- El estado entre ejecuciones se guarda en la propia página publicada: cada ejecución baja de ahí lo anterior, agrega lo nuevo y vuelve a publicar.
  Nadie hace commits automáticos en tu repositorio.
- GitHub Pages no admite sitios comerciales ni de venta. Si algún día esto se monetiza, hay que moverlo.
- Los datos son de Senamhi (radar, reconstruido a partir de su imagen) y de NOAA (satélite). Mantén los créditos en la página.
  Conviene avisar a Senamhi de que consultas su visor cada 10 minutos.

## Probarlo en tu PC (opcional)

```
py -m pip install -r requirements.txt
py actualizar.py
```

Deja la página y los datos en la carpeta `_site`. Para verla, abre `_site/index.html`.

## Qué hay en cada archivo

- `actualizar.py`: lo que corre cada 10 minutos (baja, procesa, publica la lista).
- `procesar_cuadro.py`, `radar_extract.py`, `satelite_extract.py`: arman las capas de lluvia y nubes.
- `web/`: la página (`index.html`), Leaflet (`lib/`) y las fronteras (`datos/limites.js`).
- `.github/workflows/actualizar.yml`: la programación de GitHub Actions.
