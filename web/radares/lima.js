/* Radar de Lima: todo lo que la página necesita saber de él. Lo demás del código es común a todos los radares.
   ciudades: siempre a la vista. cerca y masCerca: salen al acercar el mapa. [nombre, lat, lon]. Si dos chocan, gana la primera.
   Coordenadas: OpenStreetMap (ODbL).
   tapado: dónde no ve bien, según las imágenes de Senamhi ("topografía interceptada" y "región obstruida", 2.0°, dic 2026).
   [azimut inicial, [distancia en km desde la que está tapado, cada medio grado]] */
window.RADAR = {
  id: "lima", nombre: "Lima", mapa: "mapa/lima/", malla: 123, lado: 984,
  vista: [[-12.5158, -77.0961], [-11.4106, -75.9909]],
  lat: -11.9639, lon: -76.5425, km: 60, gradoLon: 60 / 490.6 * 890.3, gradoLat: 60 / 482.9 * 890.3,
  kmTemperatura: 8,                                 // en la sierra, a pocos km la altura ya cambia mucho la temperatura
  fuera: [-79, -10, -74, -14],
  retraso: 45,                                      // este radar suele publicarse con 20 a 30 min de demora
  fuentes: "radar del IGP y estaciones, vía Senamhi", fuenteRadar: "imagen del radar del IGP en Santiago de Tuna, que publica Senamhi",
  noVe: "<b>Los datos del radar los publica Senamhi</b> y llegan sin filtrar: algunos cerros pueden verse como lluvia. " +
    "Este radar está en un cerro a 2900 m, cerca de Chosica, y alcanza 60 km: el Callao queda fuera. En la zona rayada (Matucana, San Mateo, Canta) puede estar lloviendo sin que aparezca aquí. " +
    "<b>La garúa casi nunca se ve:</b> cae de nubes más bajas que lo que mira el radar.",
  movimiento: " Si no hay lluvia, no sale nada. En Lima usa las mismas reglas que Piura; las estamos ajustando con sus propias lluvias.",
  limites: "sobre todo en la sierra y sobre la costa, donde mira a casi 5 km de altura",
  limpieza: "<b>Lima está en prueba.</b> Su radar llega sin filtrar: se quitan ecos que no parecen lluvia, como cerros, interferencias y lo que no tiene nubes encima. No se agrega ni se cambia ningún valor. " +
    'La imagen original está en el <a href="https://observatorio.senamhi.gob.pe" target="_blank" rel="noopener">Observatorio de Senamhi</a>.',
  ciudades: [["Lima",-12.0460,-77.0306],["Chosica",-11.9368,-76.6969],["Matucana",-11.8447,-76.3861],["San Mateo",-11.7586,-76.3000],
    ["Canta",-11.4674,-76.6243],["Huarochirí",-12.1371,-76.2327],["Lurín",-12.2742,-76.8703],["Cieneguilla",-12.1125,-76.8170],
    ["Comas",-11.9573,-77.0497],["Ate",-12.0260,-76.9189],["San Damián",-12.0174,-76.3918],["Yangas",-11.6955,-76.8466]],
  cerca: [
    ["Santa Eulalia",-11.9012,-76.6641],["Chaclacayo",-11.9757,-76.7699],["Huaycán",-12.0130,-76.8264],["San Juan de Lurigancho",-12.0017,-77.0084],
    ["Villa El Salvador",-12.2135,-76.9370],["Miraflores",-12.1206,-77.0295],["Los Olivos",-11.9917,-77.0709],["Carabayllo",-11.9007,-77.0330],
    ["Manchay",-12.1153,-76.8713],["Punta Hermosa",-12.3327,-76.8257],["San Bartolo",-12.3898,-76.7806],["Pucusana",-12.4816,-76.7978],
    ["Surco",-11.8839,-76.4403],["San Pedro de Casta",-11.7591,-76.5965],["Santa Rosa de Quives",-11.6677,-76.7877],["Casapalca",-11.6511,-76.2381],
    ["Tupicocha",-12.0006,-76.4742],["Langa",-12.1256,-76.4213],["Olleros",-12.2188,-76.5143],["Huanza",-11.6560,-76.5034],
    ["Huamantanga",-11.4989,-76.7491],["Arahuay",-11.6213,-76.6703],["Calahuaya",-12.2741,-76.4169],["Quinches",-12.3074,-76.1432]
  ],
  masCerca: [
    ["Ricardo Palma",-11.9237,-76.6650],["Carapongo",-12.0029,-76.8643],["Santa Clara",-12.0178,-76.8842],["La Molina",-12.0780,-76.9173],
    ["Santa Anita",-12.0494,-76.9646],["El Agustino",-12.0499,-76.9987],["Villa María del Triunfo",-12.1625,-76.9443],["San Juan de Miraflores",-12.1629,-76.9635],
    ["Santiago de Surco",-12.1278,-76.9864],["San Borja",-12.1071,-76.9988],["Surquillo",-12.1144,-77.0120],["La Victoria",-12.0641,-77.0296],
    ["Rímac",-12.0267,-77.0341],["Independencia",-11.9919,-77.0504],["San Martín de Porres",-11.9815,-77.0963],["Puente Piedra",-11.8668,-77.0778],
    ["Lince",-12.0825,-77.0310],["San Isidro",-12.0989,-77.0346],["Breña",-12.0588,-77.0459],["Jesús María",-12.0752,-77.0439],
    ["Pueblo Libre",-12.0778,-77.0622],["Magdalena",-12.0924,-77.0733],["San Miguel",-12.0728,-77.0954],["Barranco",-12.1497,-77.0213],
    ["Chorrillos",-12.1710,-77.0212],["Jicamarca",-11.9252,-76.9606],["Huachipa",-12.0169,-76.9484],["Monterrico",-12.0950,-76.9697],
    ["Punta Negra",-12.3656,-76.7952],["Trapiche",-11.7217,-76.9636],["Chaclla",-11.7434,-76.6499],["Huachupampa",-11.7209,-76.5883],
    ["Carampoma",-11.6560,-76.5165],["Chicla",-11.7050,-76.2686],["Lachaqui",-11.5529,-76.6269],["Santiago de Tuna",-11.9835,-76.5254]
  ],
  temperatura: {                                    // ver radares/piura.js. Callao, que tiene temperatura del mar, queda fuera de este mapa
    normales: {
      "Matucana": { c: "472CE45A", max: [null,null,null,null,null,null,null,null,null,null,null,20.9], min: [null,null,null,null,null,null,null,null,null,null,null,10.7] }
    }
  },
  avisos: [[-11.83, -76.22], [-12.12, -76.32], [-11.6, -76.42]],
  tapado: [[0,[14,14,14,14,14,15,15,15,15,15,15,16,16,16,16,16,16,16,16,15,14,14,13,13,13,13,13,13,13,13,14,14,14,14,14,14,15,15,16,15,15,15,15,15,13,13,13,13,13,13,13,13,14,14,16,16,16,16,17,1,17,17,16,16,16,16,16,16,16,15,15,16,15,15,15,15,15,15,16,16,15,15,15,15,15,15,22,22,21,21,21,20,34,34,11,8,8,8,7,7,7,7,7,7,7,7,7,8,8,8,8,8,8,8,8,8,8,8,1,1,7,8,8,8,8,6,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,2,2,2,2,2,2,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,3,3,3,3,4,4,4,4,4,4,4,4,4,4,4,4,4,4,1,1,1,1,1,1]],[160,[7,7,21,20,25,26]],[324,[24,24,24,24,24,24,24,24,26,26,26,24,1,30]],[336,[28,29,28,28,28,29,31,31,31,32,32,31,32,32,32,32,33,33,14,12,12,12,12,12,12,12,12,12,12,12,12,12,12,12,12,13,13,13,13,13,13,15,15,15,15,14,14,1]]]
};
