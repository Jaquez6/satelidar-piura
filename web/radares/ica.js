/* Radar de Ica: todo lo que la página necesita saber de él. Lo demás del código es común a todos los radares.
   ciudades: siempre a la vista. cerca y masCerca: salen al acercar el mapa. [nombre, lat, lon]. Si dos chocan, gana la primera.
   Coordenadas: OpenStreetMap (ODbL).
   tapado: dónde no ve bien, según las imágenes de Senamhi ("topografía interceptada" y "región obstruida", 0.5°, dic 2026).
   [azimut inicial, [distancia en km desde la que está tapado, cada medio grado]] */
window.RADAR = {
  id: "ica", nombre: "Ica", mapa: "mapa/ica/", malla: 248, lado: 992,      // malla del movimiento: el lado de la imagen del radar entre 4
  vista: [[-16.3637, -78.0697], [-11.7303, -73.4363]],
  lat: -14.0490, lon: -75.7514, km: 250, gradoLon: 250 / 495.5 * 214.1, gradoLat: 250 / 483.8 * 214.1,
  kmTemperatura: 21,                                // la estación más cercana a la ciudad de Ica, Beta Santiago, está a 20,3 km
  fuera: [-81, -9, -70, -19],
  retraso: 20,                                      // minutos sin cuadro nuevo para avisarlo; lo normal es entre 5 y 11
  fuentes: "radar y estaciones de Senamhi", fuenteRadar: "imagen del radar de Senamhi en Ica",
  noVe: "Este radar ve bien solo la costa, de Cañete a Marcona, y una franja del mar. En la zona rayada (Huancavelica, Ayacucho, Huancayo y casi todo el mar) puede estar lloviendo sin que aparezca aquí.",
  movimiento: " Si no hay lluvia, no sale nada. En Ica usa las mismas reglas que Piura; las estamos ajustando con sus propias lluvias.",
  limites: "sobre todo en la sierra y en el mar",
  limpieza: "En Ica se quitan ecos que no parecen lluvia: interferencias del radar y lo que no tiene nubes encima. No se agrega ni se cambia ningún valor. " +
    'La imagen original está en <a href="https://www.senamhi.gob.pe/?p=satelites-radares" target="_blank" rel="noopener">Senamhi</a>.',
  ciudades: [["Ica",-14.0641,-75.7291],["Pisco",-13.7100,-76.2030],["Chincha",-13.4176,-76.1326],["Cañete",-13.0778,-76.3875],
    ["Nasca",-14.8277,-74.9371],["Marcona",-15.3620,-75.1671],["Ayacucho",-13.1604,-74.2257],["Huancayo",-12.0681,-75.2101],
    ["Huancavelica",-12.7873,-74.9731],["Puquio",-14.6940,-74.1242],["Lima",-12.0464,-77.0428]],
  cerca: [
    ["Palpa",-14.5337,-75.1852],["Huaytará",-13.6040,-75.3530],["Mala",-12.6578,-76.6323],["Yauyos",-12.4597,-75.9187],
    ["Castrovirreyna",-13.2818,-75.3184],["Imperial",-13.0610,-76.3529],["Santiago",-14.1876,-75.7142],["Chilca",-12.5186,-76.7381],
    ["Lircay",-12.9893,-74.7231],["Pampas",-12.3987,-74.8684],["Huanta",-12.9399,-74.2480],["Cangallo",-13.6293,-74.1436],
    ["Coracora",-15.0170,-73.7810],["Jauja",-11.7751,-75.5000],["Matucana",-11.8447,-76.3861],["Chosica",-11.9368,-76.6969],
    ["Bella Unión",-15.4502,-74.6578]
  ],
  masCerca: [
    ["Subtanjalla",-14.0185,-75.7584],["Guadalupe",-13.9860,-75.7729],["Los Molinos",-13.9329,-75.6710],["Ocucaje",-14.3471,-75.6718],
    ["Tate",-14.1525,-75.6916],["Villacurí",-13.9304,-75.9208],["Independencia",-13.6939,-76.0239],["Bernales",-13.7422,-75.9662],
    ["San Clemente",-13.6808,-76.1575],["Túpac Amaru",-13.7134,-76.1491],["Alto Larán",-13.4423,-76.0829],["Chincha Baja",-13.4590,-76.1616],
    ["Tambo de Mora",-13.4584,-76.1826],["Quilmaná",-12.9495,-76.3833],["Cerro Azul",-13.0249,-76.4793],["San Luis",-13.0511,-76.4306],
    ["Nuevo Imperial",-13.0763,-76.3177],["Pucusana",-12.4816,-76.7978],["Huancapi",-13.7525,-74.0663],["Huancasancos",-13.9199,-74.3339],
    ["Vilcas Huamán",-13.6531,-73.9538],["Querobamba",-14.0113,-73.8388],["Concepción",-11.9184,-75.3130],["Chupaca",-12.0617,-75.2876],
    ["Acobamba",-12.8426,-74.5691],["Churcampa",-12.7391,-74.3866],["Tambo",-12.9481,-74.0202],["San Miguel",-13.0121,-73.9806]
  ],
  temperatura: {                                    // ver radares/piura.js
    mar: [["San Juan","Mar San Juan de Marcona",-15.62,-75.75]]
  },
  avisos: [[-13.35, -75.0], [-14.3, -74.35], [-12.45, -75.45], [-15.2, -76.9], [-14.1, -77.2]],
  tapado: [[0,[5,5,5,5,15,15,15,15,15,14,14,14,14,14,13,14,14,14,14,14,14,14,14,14,14,14,14,14,14,14,14,14,14,14,14,14,14,14,14,14,14,14,14,15,16,16,16,16,16,16,16,17,17,12,12,5,5,5,5,5,5,24,24,21,21,18,14,12,12,12,12,12,12,12,12,11,11,11,11,11,11,11,11,11,11,11,11,11,11,11,11,11,11,11,8,8,8,8,8,8,9,9,9,9,9,9,9,5,5,5,5,5,5,5,5,5,5,5,8,8,8,8,8,6,6,6,6,6,6,6,6,6,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,8,8,11,11,11,11,11,11,11,11,11,11,11,5,5,6,6,6,6,9,10,10,12,12,12,12,12,12,12,13,13,13,13,13,14,22,34,38,38,38,38,37,37,37,37,37,34,34,34,34,34,37,38,38,33,33,38,38,38]],[178.5,[5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,5,6,6,6,6,7,7,7,7,7,7,8,8,8,8,8,8,8,8,9]],[317,[33,19,8,8,8,8,8,7,7,7,7,7,7,7,7,7,7,7,7,7,7,7,7]],[335.5,[50,34,34,33,33,33,33,33,34,34,33,33,33,33,33,33,33,33,33,33,32,32,33,33,33,33,32,32,32,31,29,28,28,28,28,27,25,25,23,20,20,20,20,20,20,20,20,5,5]]]
};
