/* Radar de Piura: todo lo que la página necesita saber de él. Lo demás del código es común a todos los radares.
   ciudades: siempre a la vista. cerca y masCerca: salen al acercar el mapa. [nombre, lat, lon]. Si dos chocan, gana la primera.
   Coordenadas: GeoNames (CC BY 4.0) y Wikidata (CC0).
   tapado: dónde no ve bien, según las imágenes de Senamhi ("topografía interceptada" y "región obstruida", 0.5°, dic 2026).
   [azimut inicial, [distancia en km desde la que está tapado, cada medio grado]] */
window.RADAR = {
  id: "piura", nombre: "Piura", mapa: "mapa/", malla: 241, lado: 964,      // malla del movimiento: el lado de la imagen del radar entre 4
  vista: [[-7.4152, -82.9373], [-2.9190, -78.4411]],
  lat: -5.1671, lon: -80.6892, km: 250, gradoLon: 250 / 482 * 214.4, gradoLat: 250 / 482 * 214.4,      // km por grado en la imagen de Senamhi
  alMar: .38,                                       // al exportar la zona completa, cuánto se corre el mapa hacia el este (0 = centrado)
  kmTemperatura: 20,                                // hasta qué distancia una estación representa a un lugar
  fuera: [-86, 0, -75, -10],                        // recuadro que cubre todo lo que se ve: oeste, norte, este, sur
  // Estaciones de mm casi en el mismo sitio (Puente Ñácara está a 600 m de Chulucanas): sale una sola, la primera, y la otra queda de respaldo.
  // Solo a menos de 1 km: más lejos puede llover distinto de verdad. [código de la que manda, código del respaldo]
  parejas: [["472F6540", "47E0415A"]],
  retraso: 20,                                      // minutos sin cuadro nuevo para avisarlo; lo normal es entre 5 y 11
  // Radar que reemplaza al de Senamhi mientras falta (udep.py). El crédito y el enlace son la condición de su permiso: van siempre que se vea
  respaldo: { nombre: "Radar UDEP", aviso: "Radar de la UDEP", lat: -5.1702, lon: -80.6392, km: 70, gradoLat: 110.57, gradoLon: 110.57,
    limites: { sur: -5.8033, oeste: -81.2723, norte: -4.5371, este: -80.0061 },
    credito: "Radar de lluvias: Estación Científica Ramón Mugica, Universidad de Piura", enlace: "https://ecrmm.udep.edu.pe/Radar/lluvia.html" },
  // Enlace que sale en el aviso si tampoco está el de la UDEP
  otroRadar: '<a href="https://ecrmm.udep.edu.pe/Radar/lluvia.html" target="_blank" rel="noopener">Ver radar UDEP</a>',
  fuentes: "radar y estaciones de Senamhi", fuenteRadar: "imagen del radar de Senamhi en Piura",
  noVe: "En la zona rayada (Ayabaca, Huancabamba, Jaén) puede estar lloviendo sin que aparezca aquí.</p><p class=\"nota\">Donde el radar no ve lluvia cerca del suelo, usamos lo que mide más arriba. Ahí puede verse lluvia que todavía no llega al suelo.",
  movimiento: "",
  limites: "sobre todo en la sierra y lejos de Piura",
  limpieza: "Donde el ángulo más bajo del radar (0,5°) no marca lluvia, se completa con el siguiente (1,3°), hasta 150 km del radar. Las dos son mediciones de Senamhi; la unión la hace esta página. Cuando falta el radar de Senamhi se muestra el de la Estación Científica Ramón Mugica de la Universidad de Piura, con su permiso: alcanza 70 km y mide en mm/h, que aquí se pasan a las mismas categorías de lluvia.",
  ciudades: [["Tumbes",-3.5669,-80.4515],["Máncora",-4.1031,-81.0453],["Talara",-4.5772,-81.2719],
    ["Paita",-5.0892,-81.1144],["Sullana",-4.9039,-80.6853],["Piura",-5.1945,-80.6328],["Sechura",-5.5569,-80.8222],
    ["Chulucanas",-5.0956,-80.1625],["Ayabaca",-4.6403,-79.7153],["Huancabamba",-5.2383,-79.4506],
    ["Jaén",-5.7083,-78.8083],["Chiclayo",-6.7714,-79.8409]],
  cerca: [
    ["Castilla",-5.2016,-80.6225],["Catacaos",-5.2653,-80.6750],["Tambogrande",-4.9269,-80.3447],
    ["La Unión",-5.4020,-80.7420],["Lambayeque",-6.7010,-79.9060],["Las Lomas",-4.6530,-80.2470],
    ["Morropón",-5.1870,-79.9710],["Querecotillo",-4.8380,-80.6460],["La Arena",-5.3465,-80.7095],
    ["Motupe",-6.1520,-79.7140],["Olmos",-5.9850,-79.7450],["Ferreñafe",-6.6390,-79.7890],
    ["Zorritos",-3.6800,-80.6780],["Zarumilla",-3.5030,-80.2730],["Los Órganos",-4.1780,-81.1250],
    ["Negritos",-4.6540,-81.3050],["Huarmaca",-5.5660,-79.5220],["Canchaque",-5.3730,-79.6000],
    ["San Ignacio",-5.1460,-79.0010],["Chongoyape",-6.6410,-79.3890],["Chepén",-7.2240,-79.4250],
    ["Cutervo",-6.3670,-78.8500],["Machala",-3.2590,-79.9610],["Loja",-3.9930,-79.2040],
    ["Macará",-4.3820,-79.9440],["Cariamanga",-4.3280,-79.5560]
  ],
  masCerca: [
    ["26 de Octubre",-5.1814,-80.6715],["Bellavista",-4.8901,-80.6807],["Marcavelica",-4.8780,-80.7050],
    ["Salitral",-4.8574,-80.6812],["Cura Mori",-5.3202,-80.6635],["El Tallán",-5.4170,-80.6670],
    ["Vice",-5.4170,-80.7830],["Bernal",-5.4500,-80.7500],["San Cristo",-5.4939,-80.7411],
    ["La Huaca",-4.9120,-80.9600],["Colán",-5.0082,-81.0676],["Tamarindo",-4.8770,-80.9730],
    ["Amotape",-4.8820,-81.0160],["Vichayal",-4.8653,-81.0719],["San Jacinto",-4.8430,-80.8760],
    ["Sojo",-4.9010,-80.8160],["Malingas",-4.9523,-80.2503],["Yapatera",-5.0575,-80.1381],
    ["La Matanza",-5.2107,-80.0884],["Buenos Aires",-5.2610,-79.9640],["Salitral",-5.3416,-79.8324],
    ["Bigote",-5.3191,-79.7863],["El Faique",-5.4019,-79.6062],["Paltashaco",-5.1000,-79.8830],
    ["Santo Domingo",-5.0260,-79.8740],["Chalaco",-5.0390,-79.7940],["Yamango",-5.1780,-79.7500],
    ["Frías",-4.9300,-79.9480],["Pacaipampa",-4.9950,-79.6680],["Lagunas",-4.7890,-79.8440],
    ["Sapillica",-4.7780,-79.9830],["Paimas",-4.6270,-79.9450],["Suyo",-4.5140,-80.0030],
    ["Montero",-4.6310,-79.8290],["Jililí",-4.5830,-79.7970],["Sapalache",-5.1510,-79.4350],
    ["Sóndor",-5.3120,-79.4060],["Sondorillo",-5.3390,-79.4300],["Lobitos",-4.4570,-81.2850],
    ["El Alto",-4.2690,-81.2170],["Cancas",-3.9470,-80.9420],["Aguas Verdes",-3.4810,-80.2450],
    ["Papayal",-3.5970,-80.2090],["Matapalo",-3.6830,-80.1990],["Caleta La Cruz",-3.6380,-80.5920],
    ["San Jacinto",-3.6420,-80.4480],["Cañaveral",-3.9420,-80.6510],["Huaquillas",-3.4750,-80.2310],
    ["Santa Rosa",-3.4490,-79.9600],["Pasaje",-3.3260,-79.8070],["Piñas",-3.6810,-79.6810],
    ["Celica",-4.1030,-79.9570],["Catacocha",-4.0500,-79.6490],["Catamayo",-3.9870,-79.3590],
    ["Zamora",-4.0670,-78.9550],["Salas",-6.2750,-79.6040],["Jayanca",-6.3910,-79.8220],
    ["Pacora",-6.4290,-79.8390],["Túcume",-6.5060,-79.8570],["Mochumí",-6.5440,-79.8620],
    ["Mórrope",-6.5350,-80.0110],["Pimentel",-6.8370,-79.9340],["Monsefú",-6.8740,-79.8690],
    ["Eten",-6.9080,-79.8640],["Reque",-6.8660,-79.8180],["Pomalca",-6.7680,-79.7770],
    ["Zaña",-6.9190,-79.5820],["Oyotún",-6.8440,-79.3010],["Mocupe",-6.9890,-79.6190],
    ["Guadalupe",-7.2500,-79.4830],["Pacanga",-7.1670,-79.5000],["Pacasmayo",-7.4010,-79.5710],
    ["Bagua",-5.6330,-78.5340],["Bellavista",-5.6640,-78.6770],["Chirinos",-5.3050,-78.8980],
    ["Pomahuaca",-5.9290,-79.2260],["Chota",-6.5500,-78.6500],["Bambamarca",-6.6830,-78.5330]
  ],
  rios: true,                                       // botón "Ríos": caudal y nivel (rios.js y worker/rios.js)
  vientos: false,                                  // apagado: la lluvia no siempre sigue al viento. Para volver: true aquí y vientos.py en todos.py
  temperatura: {
    // Lo normal de cada mes, de enero a diciembre: temperatura máxima y mínima promedio 1991-2020 (Senamhi, normales climatológicas:
    // https://repositorio.senamhi.gob.pe). c: la estación automática del mismo sitio, que es la que se compara. null: sin dato, no se compara
    normales: {
      "Tumbes": { c: "103068", max: [32.8,null,null,null,null,null,null,null,null,null,null,32.4], min: [23.4,null,null,null,null,null,null,null,null,null,null,22.5] },      // Puerto Pizarro
      "Sullana": { c: "104109", max: [34.5,null,null,null,null,null,null,null,null,null,null,33.1], min: [21.7,null,null,null,null,null,null,null,null,null,null,19.7] },      // El Chira (normal de Mallares)
      "Piura": { c: "105143", max: [33.9,null,null,null,null,null,null,null,null,null,null,32.1], min: [21.2,null,null,null,null,null,null,null,null,null,null,19.1] },      // San Miguel, Catacaos
      "Catacaos": { c: "105143", max: [33.9,null,null,null,null,null,null,null,null,null,null,32.1], min: [21.2,null,null,null,null,null,null,null,null,null,null,19.1] },      // San Miguel, Catacaos
      "Sechura": { c: "105120", max: [31.9,null,null,null,null,null,null,null,null,null,null,30.1], min: [21.7,null,null,null,null,null,null,null,null,null,null,19.6] },      // Chusis
      "Huancabamba": { c: "472FE354", max: [24.3,null,null,null,null,null,null,null,null,null,null,24.9], min: [13.4,null,null,null,null,null,null,null,null,null,null,13.4] },      // Huancabamba
      "Jaén": { c: "47269398", max: [31.4,null,null,null,null,null,null,null,null,null,null,31.6], min: null },      // Jaén: solo hay normal de máximas
      "Chiclayo": { c: "106148", max: [28.5,null,null,null,null,null,null,null,null,null,null,26.5], min: [20.3,null,null,null,null,null,null,null,null,null,null,18.4] },      // Lambayeque
      "Lambayeque": { c: "106148", max: [28.5,null,null,null,null,null,null,null,null,null,null,26.5], min: [20.3,null,null,null,null,null,null,null,null,null,null,18.4] }      // Lambayeque
    },
    sin: ["Ayabaca"],                               // su estación más cercana, Hualcuy, está 660 m más abajo: marca varios grados de más
    // Temperatura del mar (Marina de Guerra, DHN): [nombre en su tabla, cómo se muestra, lat y lon del número, mar adentro]
    mar: [["Talara","Mar Talara",-4.60,-81.98],["Paita","Mar Paita",-5.10,-82.02],["I. Lobos de Afuera","Mar Lobos de Afuera",-6.88,-80.95]]
  },
  avisos: [[-5.42, -78.93], [-4.5, -79.02], [-5.12, -79.18], [-4.72, -79.55], [-5.6, -79.2], [-4.26, -82.03]],
  tapado: [[35.5,[154,154]],[42.5,[86,85,132,132]],[45.5,[84,86]],[49.5,[139,138,138,137,135,135,93,90,81,79,80,78,79,74,75,78,76,79,80,78,77,72,66,63,72,65,69,73,73,73,76,77,79,76,76,73,73,71,71,68,68,69,75,76,78,74,74,72,72,69,69,69,76,76,75,69,74,75,72,72,78,80,76,81,83,83,83,83,83,83,84,84,90,89,89,89,88,88,84,98,106,109,113,113,121,120,120,120,121,121,122,117,117,117,122,122,121,121,120,121,125,124,124,124,127,128,130,127,127,127,136,134,137,137,136,136,136,136,137,137,136,135,132,132,136,136,137,136,136,135,135,135,134,130,130,130,135,135,140,140,146,153,157,157]],[123.5,[162,162]],[125.5,[184,183,175,175,175,175,180,180]],[293.5,[8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8]],[332.5,[67,65,66,64,65,66]],[337.5,[67,67,67,67,67,67,68,68,68,68]]]
};
