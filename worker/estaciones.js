// Lluvia medida (mm por hora) por las estaciones automáticas de Senamhi que están al alcance del radar.
// Lee el gráfico público de cada estación una vez por hora y guarda las últimas 96 horas en
// datos/lluvia.json (R2). La página suma esas horas: aquí no se calcula ni se corrige ningún valor.
// De la misma página salen la última temperatura y las de las horas anteriores; no cuesta consultas extra.
//
// Los códigos y lugares salen de https://www.senamhi.gob.pe/mapas/mapa-estaciones-2/ (23-dic-2026).
// Van en dos turnos, cada uno con su minuto en wrangler.jsonc: las que publican pronto y las que tardan más.
// [código, categoría, nombre, distrito, latitud, longitud]
import { traerOficial } from "./oficial.js";
const TURNOS = {
  "20 * * * *": [
    ["105134", "EMA", "Piura", "Castilla", -5.19323, -80.62098],
    ["105112", "EMA", "Miraflores", "Castilla", -5.17528, -80.61654],
    ["105143", "EMA", "San Miguel", "Catacaos", -5.24619, -80.68425],
    ["105144", "EMA", "Bernal", "Bernal", -5.45449, -80.74262],
    ["104109", "EAMA", "El Chira", "Marcavelica", -4.85519, -80.73433],
    ["105120", "EMA", "Chusis", "Sechura", -5.51694, -80.83361],
    ["104113", "EMA", "Partidor", "Las Lomas", -4.73197, -80.27978],
    ["104114", "EMA", "Alto de Poclus", "Frías", -4.91691, -79.89052],
    ["105145", "EMA", "Santo Domingo", "Santo Domingo", -5.03827, -79.87049],
    ["472761E6", "EAMA", "Huarmaca", "Huarmaca", -5.56586, -79.52544],
    ["103068", "EMA", "Puerto Pizarro", "Tumbes", -3.50396, -80.39538],
    ["105138", "EAMA", "La Estancia", "Olmos", -5.90559, -79.81241],
    ["106142", "EAMA", "Motupe", "Motupe", -6.16236, -79.7129],
    ["106137", "EMA", "Chiclayo", "Chiclayo", -6.78611, -79.85301],
    ["106147", "EMA", "Reque", "Eten", -6.88613, -79.8355],
    ["106148", "EMA", "Lambayeque", "San José", -6.73438, -79.90983],
    ["106140", "EMA", "Vista Florida", "Picsi", -6.72775, -79.78088],
    ["47269398", "EMA", "Jaén", "Jaén", -5.67667, -78.77418],
    ["4726706A", "EMA", "San Ignacio", "San Ignacio", -5.14422, -78.99989],
    ["105142", "EAMA", "San Miguel", "Chirinos", -5.24006, -78.91138],
    ["105140", "EAMA", "San Francisco", "Chirinos", -5.29849, -78.95164],
    ["105139", "EAMA", "Chirinos", "Chirinos", -5.30853, -78.89761],
    ["4726A602", "EMA", "Cutervo", "Cutervo", -6.37914, -78.81339]
  ],
  "50 * * * *": [
    ["472F6540", "EMA", "Chulucanas", "Chulucanas", -5.10844, -80.16954],
    ["472FD6CE", "EMA", "Lancones", "Lancones", -4.6429, -80.54716],
    ["472F7636", "EMA", "Morropón", "Morropón", -5.19465, -79.97107],
    ["472FA05E", "EMA", "Malacasí", "Salitral", -5.33977, -79.85794],
    ["472F95C4", "EMA", "Hacienda Bigote", "San Juan de Bigote", -5.32089, -79.78569],
    ["472FB328", "EMA", "Chalaco", "Chalaco", -5.03389, -79.83],
    ["472FF022", "EMA", "Sapillica", "Sapillica", -4.79639, -79.99972],
    ["472FC5B8", "EMA", "Paimas", "Paimas", -4.63439, -79.94581],
    ["47E281B0", "EMA", "Hualcuy", "Ayabaca", -4.74701, -79.60729],
    ["472FE354", "EMA", "Huancabamba", "Huancabamba", -5.24681, -79.45399],
    ["472F86B2", "EMA", "Canchaque", "San Miguel de El Faique", -5.40055, -79.6052],
    ["472F50DA", "EMA", "El Virrey", "Olmos", -5.53579, -79.98416],
    ["4726F67E", "EAMA", "Pasabar", "Olmos", -5.83714, -79.81911],
    ["47201542", "EMA", "Tongorrape", "Motupe", -6.06692, -79.68203],
    ["47E2F720", "EMA", "Tinajones", "Chongoyape", -6.65489, -79.42792],
    ["472EF2D8", "EMA", "Campamento Sede", "Tumbes", -3.55115, -80.42962],
    ["472F264A", "EMA", "Rica Playa", "Pampas de Hospital", -3.81333, -80.4575],
    ["472F43AC", "EMA", "Huásimo", "San Jacinto", -3.99815, -80.50392],
    ["472F00A6", "EMA", "Cabo Inga", "San Jacinto", -3.97878, -80.39944],
    ["472F13D0", "EMA", "Cañaveral", "Casitas", -3.93905, -80.65055],
    ["472F353C", "EMA", "Matapalo", "Matapalo", -3.68276, -80.19851],
    ["47E94706", "EMA", "Huambos", "Huambos", -6.45364, -78.96319],
    ["47E35522", "EMA", "La Muchala", "San Juan de Licupís", -6.47998, -79.22406],
    ["472C57D4", "EAMA", "Bagua", "Bagua Grande", -5.66145, -78.53403]
  ]
};
const CLAVE = "datos/lluvia.json", HORAS = 96, HORAS_T = 10, MAX_MM = 200;      // más de 200 mm en una hora no es creíble
const PAGINA = "https://www.senamhi.gob.pe/mapas/mapa-estaciones-2/map_red_graf.php";
const UA = "satelidar-piura/1.0 (proyecto personal; una consulta por hora; datos de Senamhi con credito)";

// Texto entre corchetes que sigue a "marca", como lista. "" si no está.
function lista(html, marca, desde) {
  const i = html.indexOf(marca, desde);
  if (i < 0) return [];
  const a = html.indexOf("[", i), b = html.indexOf("]", a);
  return a < 0 || b < 0 ? [] : html.slice(a + 1, b).split(",");
}

// Página de una estación -> Map(hora, mm). La hora es en la que TERMINA la medición, en horas desde 1970 (UTC).
// Una hora vacía no se incluye: vacío es "sin dato", no 0 mm.
export function leer(html, ahora) {
  const horas = new Map(), corte = html.indexOf("categories:");
  if (corte < 0) return horas;
  const etiquetas = lista(html, "categories:", 0);
  let serie = html.indexOf("name: 'Precip", corte);
  if (serie < 0) serie = html.indexOf('name: "Precip', corte);
  if (serie < 0) return horas;
  lista(html, "data:", serie).forEach((v, i) => {
    const texto = v.trim(), m = /(\d\d)\/(\d\d) (\d\d):00/.exec(etiquetas[i] || "");
    if (!m || texto === "" || texto === "null") return;
    const mm = Number(texto);
    if (!(mm >= 0 && mm <= MAX_MM)) return;
    let anio = new Date(ahora - 5 * 3600000).getUTCFullYear();     // la página no dice el año
    const en = a => Date.UTC(a, m[2] - 1, +m[1], +m[3] + 5);       // Perú = UTC-5
    if (en(anio) > ahora + 86400000) anio--;
    if (en(anio) <= ahora + 600000) horas.set(en(anio) / 3600000, mm);
  });
  return horas;
}

// Temperaturas de la página de una estación -> [[momento en ms, °C], ...]
function lecturasDe(html, ahora) {
  const corte = html.indexOf("categories:");
  if (corte < 0) return [];
  const serie = html.slice(corte).search(/name:\s*['"]Temperatura/);
  if (serie < 0) return [];
  const etiquetas = lista(html, "categories:", 0), lecturas = [];
  lista(html, "data:", corte + serie).forEach((v, i) => {
    const texto = v.trim(), m = /(\d\d)\/(\d\d) (\d\d):(\d\d)/.exec(etiquetas[i] || ""), t = Number(texto);
    if (!m || texto === "" || !(t > -10 && t < 50)) return;        // null y NaN tampoco pasan
    const anio = new Date(ahora - 5 * 3600000).getUTCFullYear(), en = a => Date.UTC(a, m[2] - 1, +m[1], +m[3] + 5, +m[4]);
    const ms = en(anio) > ahora + 86400000 ? en(anio - 1) : en(anio);
    if (ms <= ahora + 600000) lecturas.push([ms, t]);
  });
  return lecturas;
}

// Temperatura de cada hora -> Map(hora desde 1970, °C). En la hora h va la última lectura hecha hasta esa hora en punto.
export function temperaturaPorHora(html, ahora) {
  return new Map(lecturasDe(html, ahora).sort((a, b) => a[0] - b[0]).map(([ms, t]) => [Math.ceil(ms / 3600000), t]));
}

// Última temperatura de la estación -> [°C, minuto (desde 1970, UTC), mínima y máxima medidas ese día] o null.
// Mínima y máxima van en null si ese día hay menos de 3 horas de lecturas: todavía no dicen nada.
export function leerTemperatura(html, ahora) {
  const lecturas = lecturasDe(html, ahora);
  if (!lecturas.length) return null;
  const [ms, t] = lecturas.reduce((a, b) => b[0] > a[0] ? b : a), dia = x => Math.floor((x - 5 * 3600000) / 86400000);
  const hoy = lecturas.filter(q => dia(q[0]) === dia(ms)), dura = ms - Math.min(...hoy.map(q => q[0])), valores = hoy.map(q => q[1]);
  return [t, ms / 60000, ...(dura >= 3 * 3600000 ? [Math.min(...valores), Math.max(...valores)] : [null, null])];
}

export async function actualizar(cron, env, ahora = Date.now()) {
  const turno = TURNOS[cron];
  if (!turno) throw new Error("No hay estaciones para el turno " + cron);
  const guardado = await env.DATOS.get(CLAVE), previo = guardado ? await guardado.json() : { desde: 0, estaciones: [] };
  const hasta = Math.floor(ahora / 3600000), desde = hasta - HORAS + 1;
  const viejas = new Map(previo.estaciones.map(e => [e.c, e.v]));
  const temperaturas = new Map(previo.estaciones.map(e => [e.c, e.t || null]));
  // Las de las últimas horas (h), para que lo exportado muestre la de cada momento. desdeT: hora del primer valor
  const desdeT = hasta - HORAS_T + 1, viejasT = new Map(previo.estaciones.map(e => [e.c, e.h || []])), nuevasT = new Map();

  const nuevas = new Map();
  let fallos = 0;
  for (let i = 0; i < turno.length; i += 5) {                      // de 5 en 5, para no cargar a Senamhi
    await Promise.all(turno.slice(i, i + 5).map(async ([codigo, categoria]) => {
      try {
        const r = await fetch(`${PAGINA}?cod=${codigo}&estado=AUTOMATICA&tipo_esta=M&cate=${categoria}&cod_old=`,
          { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20000) });
        if (!r.ok) throw new Error("HTTP " + r.status);
        const html = await r.text(), t = leerTemperatura(html, ahora);
        nuevas.set(codigo, leer(html, ahora));
        nuevasT.set(codigo, temperaturaPorHora(html, ahora));
        if (t) temperaturas.set(codigo, t);
      } catch (e) { fallos++; console.log(`Sin respuesta de ${codigo}: ${e.message}`); }
    }));
  }
  if (fallos === turno.length) throw new Error("Senamhi no respondió para ninguna estación; se conserva lo anterior.");

  const estaciones = Object.values(TURNOS).flat().map(([c, , n, d, la, lo]) => {
    const vieja = viejas.get(c) || [], nueva = nuevas.get(c) || new Map();
    const v = Array.from({ length: HORAS }, (_, i) => nueva.get(desde + i) ?? vieja[desde + i - previo.desde] ?? null);
    const h = Array.from({ length: HORAS_T }, (_, i) => nuevasT.get(c)?.get(desdeT + i) ?? viejasT.get(c)?.[desdeT + i - previo.desdeT] ?? null);
    return { c, n, d, la, lo, v, t: temperaturas.get(c) || null, h };
  });
  const oficial = cron.startsWith("50") ? await traerOficial(previo.oficial, Object.values(TURNOS).flat(), ahora, UA) : previo.oficial || {};
  await env.DATOS.put(CLAVE, JSON.stringify({ hecho: Math.round(ahora / 1000), desde, desdeT, oficial, estaciones }),
    { httpMetadata: { contentType: "application/json; charset=utf-8", cacheControl: "public, max-age=0, s-maxage=60" } });
  console.log(`Lluvia: ${turno.length - fallos} de ${turno.length} estaciones leídas.`);
}
