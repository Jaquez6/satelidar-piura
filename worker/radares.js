// Centro y alcance de cada radar [latitud, longitud, km], como en web/radares/: qué estaciones manuales le tocan (oficial.js)
export const ALCANCE = { piura: [-5.1671, -80.6892, 250], ica: [-14.0490, -75.7514, 250], lima: [-11.9639, -76.5425, 60] };

// Estaciones de los radares que no son Piura (las de Piura están en estaciones.js). Mismo formato:
// [código, categoría para el gráfico ("" = no se usa), nombre, distrito, latitud, longitud]
// Ica: las que miden lluvia o temperatura a 250 km o menos del radar, según el catálogo del Observatorio (26-dic-2026).
// Distritos: ubigeo del INEI.
export const OTROS = {
  ica: [
    ["111293", "", "Apata", "Apata", -11.85277, -75.36357],
    ["472A446C", "", "Beta Santiago", "Santiago", -14.23739, -75.67022],
    ["472364DC", "", "Carania", "Carania", -12.3444, -75.87215],
    ["113249", "", "Cañete", "Imperial", -13.07475, -76.33042],
    ["114122", "", "Ccontacc", "Lucanas", -14.5423, -74.2642],
    ["47284198", "", "Challaca", "Santiago de Chocorvos", -13.7898, -75.417],
    ["472811E4", "", "Challaca M", "Santiago de Chocorvos", -13.7905, -75.3821],
    ["112269", "", "Cochabamba Grande", "Tayacaja", -12.19238, -74.51493],
    ["4728A26A", "", "Conta", "Alto Laran", -13.43936, -75.97517],
    ["4728F216", "", "Córdova", "Córdova", -14.03333, -75.16667],
    ["4728C78C", "", "Cusicancha", "San Antonio de Cusicancha", -13.48333, -75.3],
    ["4728B11C", "", "Fonagro", "Chincha Baja", -13.45935, -76.15243],
    ["47290068", "", "Huac-Huas", "Huac-Huas", -14.12861, -74.94583],
    ["47292684", "", "Huachos", "Huachos", -13.21667, -75.53333],
    ["213503", "", "Huamaní", "San José de Los Molinos", -13.84386, -75.58944],
    ["472722EC", "", "Huancavelica", "Ascensión", -12.77163, -75.01237],
    ["472DF5D6", "", "Huaytapallana", "Huancayo", -11.92717, -75.06186],
    ["114121", "", "Huray Huma", "Coracora", -14.564, -73.5558],
    ["112281", "", "Las Palmas", "Santiago de Surco", -12.15675, -77.01303],
    ["111296", "", "Mantaro", "El Mantaro", -11.83382, -75.39073],
    ["111294", "", "Muqui", "Muqui", -11.82102, -75.43101],
    ["114136", "", "Palpa", "Palpa", -14.54935, -75.18921],
    ["114140", "", "Pampa Blanca", "Río Grande", -14.23722, -75.10389],
    ["4729D600", "", "Pampa Cangallo", "Los Morochucos", -13.56184, -74.19889],
    ["114127", "", "Pampa Galeras", "Lucanas", -14.66917, -74.40361],
    ["112277", "", "Pantanos de Villa", "Chorrillos", -12.21142, -76.98797],
    ["250900", "", "Puente Pampas", "Ocros", -13.43493, -73.82737],
    ["4728E160", "", "San Pedro de Huacarpana", "San Pedro de Huacarpana", -13.04889, -75.64806],
    ["113248", "", "Santa Cruz de Hospicio", "Paras", -13.4383, -74.7993],
    ["4729131E", "", "Santiago de Chocorvos", "Santiago de Chocorvos", -13.83333, -75.25],
    ["472CA750", "", "Santiago de Tuna", "Santiago de Tuna", -11.9832, -76.5242],
    ["113246", "", "Tancayllo", "Uranmarca", -13.63523, -73.69004]
  ],
  // Lima: las del alcance del radar (60 km) y las de Lima ciudad que quedan justo al borde
  lima: [
    ["112181", "", "Campo de Marte", "Jesús María", -12.07056, -77.04314],
    ["111286", "", "Carabayllo", "Carabayllo", -11.90219, -77.03364],
    ["472D73C2", "", "Casapalca", "Chicla", -11.638, -76.23325],
    ["112278", "", "Ceres", "Ate", -12.02867, -76.92711],
    ["47278214", "", "Chosica", "Lurigancho", -11.92986, -76.68964],
    ["4725F170", "", "Huaros", "Huaros", -11.40744, -76.57584],
    ["112281", "", "Las Palmas", "Santiago de Surco", -12.15675, -77.01303],
    ["472CE45A", "", "Matucana", "Matucana", -11.83911, -76.378],
    ["112277", "", "Pantanos de Villa", "Chorrillos", -12.21142, -76.98797],
    ["111287", "", "Puente Piedra", "Puente Piedra", -11.86325, -77.07413],
    ["112267", "", "San Juan de Lurigancho", "San Juan de Lurigancho", -11.98164, -76.99925],
    ["112265", "", "San Martín de Porres", "San Martín de Porres", -12.00889, -77.08447],
    ["212605", "", "San Mateo", "San Mateo", -11.76012, -76.30111],
    ["472EC742", "", "San Mateo de Otao", "San Mateo de Otao", -11.847, -76.56359],
    ["112208", "", "Santa Anita", "Santa Anita", -12.04302, -76.97144],
    ["472E24B0", "", "Santa Eulalia", "Santa Eulalia", -11.92, -76.66664],
    ["472CA750", "", "Santiago de Tuna", "Santiago de Tuna", -11.9832, -76.5242],
    ["472AC278", "", "Von Humboldt", "La Molina", -12.08221, -76.93944],
    ["111290", "", "Ñaña", "Lurigancho", -11.98744, -76.84194]
  ]
};
