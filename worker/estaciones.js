// Lluvia medida (mm por hora) y temperatura de las estaciones automáticas de Senamhi que están al alcance del radar.
// Guarda las últimas 96 horas en datos/lluvia.json (R2). La página suma esas horas: aquí no se calcula ni se corrige ningún valor.
//
// Pasa cada 5 minutos (wrangler.jsonc) y usa dos fuentes de Senamhi, con los mismos códigos y los mismos valores:
//   1. El servicio del Observatorio (observatorio.senamhi.gob.pe): dos consultas, lluvia y temperatura, traen todas las
//      estaciones. Da solo la última hora de cada una, y cada estación entra a su propio ritmo; por eso se pasa seguido.
//   2. El gráfico de cada estación, en la web anterior: trae 24 horas. Se abre solo para rellenar horas que faltan, o para
//      todo si el servicio deja de responder.
//
// Códigos y lugares: https://www.senamhi.gob.pe/mapas/mapa-estaciones-2/ (23-dic-2026) y el Observatorio (26-dic-2026).
// [código, categoría para el gráfico, nombre, distrito, latitud, longitud]
import { traerOficial } from "./oficial.js";
import { OTROS } from "./radares.js";
const ESTACIONES = [
    ["105134", "EMA", "Piura", "Castilla", -5.19323, -80.62098],
    ["105112", "EMA", "Miraflores", "Castilla", -5.17528, -80.61654],
    ["105143", "EMA", "San Miguel", "Catacaos", -5.24619, -80.68425],
    ["105144", "EMA", "Bernal", "Bernal", -5.45449, -80.74262],
    ["104109", "EAMA", "El Chira", "Marcavelica", -4.85519, -80.73433],
    // Chusis: con las coordenadas de la manual (105105). Senamhi ubica la automática a 2,6 km (-5.51694, -80.83361), pero miden casi lo
    // mismo cada día y la vecina Bernal no: es el mismo sitio. Así oficial.js las une en una sola
    ["105120", "EMA", "Chusis", "Sechura", -5.52756, -80.81275],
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
    ["4726A602", "EMA", "Cutervo", "Cutervo", -6.37914, -78.81339],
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
    ["472C57D4", "EAMA", "Bagua", "Bagua Grande", -5.66145, -78.53403],
    ["47E3055E", "EMA", "Chancay Baños", "Chancaybaños", -6.57489, -78.86721],
    // De ríos: también miden lluvia. "" = no tienen gráfico de lluvia en la web anterior
    ["47E0522C", "", "Tambogrande", "Tambogrande", -4.93848, -80.34703],
    ["47E0415A", "", "Puente Ñácara", "Chulucanas", -5.1128, -80.17296],
    ["47E0B1DE", "", "Puente Simón Rodríguez", "Amotape", -4.87999, -81.02038],
    ["47E08444", "", "San Pedro", "Morropón", -5.07954, -80.0162],
    ["47E037CA", "", "Corral del Medio", "Santa Catalina de Mossa", -5.18871, -79.89148],
    ["47E067B6", "", "Salitral", "Salitral", -5.34602, -79.83761],
    ["47E074C0", "", "Hacienda Barrios", "San Juan de Bigote", -5.2895, -79.69909],
    ["47E0E1A2", "", "Bocatoma Chipillico", "Las Lomas", -4.7142, -80.11825],
    ["47E0F2D4", "", "Lagartera", "Las Lomas", -4.7285, -80.06956],
    ["47E09732", "", "La Ardilla", "Lancones", -4.49094, -80.38819],
    ["47E0D438", "", "Alamor", "Lancones", -4.47749, -80.39788],
    ["47E9177A", "", "El Ciruelo", "Suyo", -4.29899, -80.1673],
    ["47E0C74E", "", "Puente Macará", "Suyo", -4.39338, -79.96412],
    ["4724A3F6", "", "El Tigre", "San Jacinto", -3.7687, -80.45689],
    ["47E024BC", "", "Puente Tumbes", "Tumbes", -3.5709, -80.4609],
    ["105136", "", "Sauzal", "San Felipe", -5.77168, -79.39769],
    ["47E1D6C2", "", "Puente San Carlos", "Llama", -6.61515, -79.27136],
    ["4724D566", "", "Cirato", "Catache", -6.65583, -79.07384],
    ["47E1C5B4", "", "Cañad", "Catache", -6.64934, -78.99733],
    ["47E1E358", "", "Puente Amban", "Chancaybaños", -6.58271, -78.91262],
    ["221008", "", "Cacao", "Colasay", -5.88406, -78.96256],
    ["472A571A", "", "Huallape", "Santa Rosa", -5.45077, -78.69579],
    ["472B607A", "", "Corral Quemado", "Cumba", -5.75461, -78.69208],
    ["472B3006", "", "Cumba", "Toribio Casanova", -5.94135, -78.66413],
    ["472B55E0", "", "Puente Salinas Amojao", "Santa Rosa", -5.45096, -78.4894]
];
const DE_PIURA = new Set(ESTACIONES.map(e => e[0]));
const SERVICIO = "https://servicios.senamhi.gob.pe/api/station/variables/";
const RELLENOS = 6, RESCATE = 10;       // gráficos por pasada: para rellenar huecos, y cuando el servicio no responde
const SIN_SERVICIO = 3;          // fallas seguidas del servicio (15 min) para pasar a los gráficos
const CLAVE = "datos/lluvia.json", HORAS = 96, HORAS_T = 30, MAX_MM = 200;      // más de 200 mm en una hora no es creíble
const PAGINA = "https://www.senamhi.gob.pe/mapas/mapa-estaciones-2/map_red_graf.php";
const UA = "satelidar-piura/1.0 (proyecto personal; consulta cada 5 minutos; datos de Senamhi con credito)";
const UA_MAR = "satelidar-piura/1.0 (proyecto personal lluvia.pe; consulta cada 3 horas; datos de la DHN con credito)";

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

// Última temperatura de cada hora (h) -> [°C, minuto desde 1970 (UTC), mínima y máxima medidas ese día] o null.
// Mínima y máxima van en null si ese día hay menos de 4 horas medidas: todavía no dicen nada.
export function resumenT(h, desdeT) {
  let i = h.length - 1;
  while (i >= 0 && h[i] === null) i--;
  if (i < 0) return null;
  const dia = k => Math.floor((desdeT + k - 5) / 24), hoy = h.filter((x, k) => x !== null && dia(k) === dia(i));
  return [h[i], (desdeT + i) * 60, ...(hoy.length >= 4 ? [Math.min(...hoy), Math.max(...hoy)] : [null, null])];
}

// Una variable del servicio del Observatorio -> Map(código, [hora desde 1970, valor]) con la última hora de cada estación
export function leerServicio(json, minimo, maximo, ahora) {
  const l = json && json.data, m = new Map();
  if (!Array.isArray(l) || l.length < 50) throw new Error("respuesta inesperada");
  for (const { stationId, lastValidAt, value } of l) {
    const hora = Date.parse(lastValidAt + "-05:00") / 3600000;             // viene en hora de Perú, sin zona
    if (Number.isInteger(hora) && hora * 3600000 <= ahora + 600000 && typeof value === "number" && value >= minimo && value <= maximo) m.set(String(stationId), [hora, value]);
  }
  return m;
}
async function pedirServicio(variable, minimo, maximo, ahora, crudo) {
  const r = await fetch(SERVICIO + variable + "/stations", { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const texto = await r.text(), leido = leerServicio(JSON.parse(texto), minimo, maximo, ahora);
  crudo[variable] = texto;
  return leido;
}

// Temperatura del mar y cuánto se aparta de lo normal: la publica la Marina de Guerra (DHN), un valor por día y puerto, con 1 o 2 días de
// retraso. Se consulta cada 3 horas, o cada hora si falló. Se lee solo la primera tabla ("últimos 4 días"): la segunda repite el día anterior.
const MAR = "https://www.naylamp.dhn.mil.pe/tsm_tabla.php", CADA_MAR = 180, CADA_MAR_FALLA = 60;
// La página -> { puerto: [°C, diferencia con lo normal, "AAAA-MM-DD"] }, con el último día que tenga valor
export function leerMar(html) {
  const a = html.indexOf("<table"), tabla = a < 0 ? "" : html.slice(a, html.indexOf("</table>", a));
  const dias = [...tabla.matchAll(/<th[^>]*>\s*(\d\d)\/(\d\d)\/(\d{4})\s*<\/th>/g)].map(m => `${m[3]}-${m[2]}-${m[1]}`), l = {};
  for (const [, fila] of tabla.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const [nombre, ...v] = [...fila.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(m => m[1].replace(/<[^>]*>/g, "").trim());
    if (!nombre || v.length !== dias.length * 2) continue;
    const num = s => /^[+-]?\d+([.,]\d+)?$/.test(s) ? Number(s.replace(",", ".")) : NaN;
    for (let i = dias.length - 1; i >= 0; i--) {
      const t = num(v[2 * i]), d = num(v[2 * i + 1]);
      if (t > 8 && t < 40 && Math.abs(d) < 20) { l[nombre] = [t, d, dias[i]]; break; }
    }
  }
  if (!Object.keys(l).length) throw new Error("respuesta inesperada");
  return l;
}
// Lo guardado, { g: minuto de la última consulta, l: lo leído }, o lo nuevo si ya toca. Si falla, queda lo último: cada valor lleva su fecha
async function traerMar(previo, minuto) {
  if (previo && minuto - previo.g < CADA_MAR) return previo;
  try {
    const r = await fetch(MAR, { headers: { "User-Agent": UA_MAR }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return { g: minuto, l: leerMar(await r.text()) };
  } catch (err) {
    console.log("Temperatura del mar: " + err.message);
    return { g: minuto - CADA_MAR + CADA_MAR_FALLA, l: (previo && previo.l) || {} };
  }
}

// Cada cuántos minutos conviene abrir el gráfico de una estación, o 0 si no hace falta. v: sus horas, hasta "hasta"
export function espera(v, sinServicio) {
  const dia = v.slice(-24), vacia = x => x === null;
  let u = dia.length - 1;
  while (u >= 0 && vacia(dia[u])) u--;
  if (u < 0) return 360;                                           // callada todo el día: cada 6 horas
  if (sinServicio && u < dia.length - 1) return 30;
  // Hueco: una hora vacía con otra posterior ya medida, o que lleva 3 horas sin llegar. La reciente se busca más seguido
  const huecos = dia.map((x, i) => vacia(x) && (i < u || i < dia.length - 3) ? i : -1).filter(i => i >= 0);
  return !huecos.length ? 0 : huecos.at(-1) >= dia.length - 6 ? 60 : 240;
}

// Guarda la respuesta tal cual, con las estaciones de todo el Perú, en archivo/estaciones/AAAA-MM-DD/HH.json (UTC). De ahí salen los
// mm de los otros radares (actualizarOtros), sin volver a preguntarle a Senamhi. Un archivo por hora, que se renueva cada 5 min; lo que
// una estación publica tarde queda en el siguiente (cada valor trae su propia hora en lastValidAt, en hora de Perú).
const archivoPais = ahora => { const h = new Date(ahora).toISOString(); return `archivo/estaciones/${h.slice(0, 10)}/${h.slice(11, 13)}.json`; };
async function guardarPais(env, crudo, ahora) {
  if (!crudo.LLUVIA && !crudo.TEMPERATURA) return;
  await env.DATOS.put(archivoPais(ahora),
    `{"lluvia":${crudo.LLUVIA || null},"temperatura":${crudo.TEMPERATURA || null},"oficial":${JSON.stringify(crudo.oficial || {})},"manuales":${JSON.stringify(crudo.manuales || {})},"mar":${JSON.stringify(crudo.mar || null)}}`,
    { httpMetadata: { contentType: "application/json; charset=utf-8" } }).catch(e => console.log("No pude guardar las estaciones del país: " + e.message));
}

// Estaciones con solo lectura manual: lo guardado con lo recién leído encima, sin los días que ya salieron de la ventana ni las que
// marcaron 0, que llenarían el mapa sin decir nada
function vigentes(hasta, ...partes) {
  const dias = {};
  for (const p of partes) for (const cierre in p || {}) if (hasta - cierre < HORAS) {
    const m = dias[cierre] || (dias[cierre] = new Map());
    for (const q of p[cierre]) m.set(q[0], q);
  }
  return Object.fromEntries(Object.entries(dias).map(([cierre, m]) => [cierre, [...m.values()].filter(q => q[4] > 0)]));
}

export async function actualizar(env, ahora = Date.now()) {
  const guardado = await env.DATOS.get(CLAVE), previo = guardado ? await guardado.json() : { desde: 0, desdeT: 0, estaciones: [] };
  const hasta = Math.floor(ahora / 3600000), desde = hasta - HORAS + 1, desdeT = hasta - HORAS_T + 1, minuto = Math.floor(ahora / 60000);
  const viejas = new Map(previo.estaciones.map(e => [e.c, e]));
  const correr = (l, antes, inicio, n) => Array.from({ length: n }, (_, i) => (l || [])[inicio + i - antes] ?? null);
  const estaciones = ESTACIONES.map(([c, , n, d, la, lo]) => {
    const e = viejas.get(c) || {};
    return { c, n, d, la, lo, v: correr(e.v, previo.desde, desde, HORAS), t: null, h: correr(e.h, previo.desdeT, desdeT, HORAS_T), g: e.g || 0 };
  });
  const poner = (l, inicio, hora, valor) => { if (hora >= inicio && hora - inicio < l.length) l[hora - inicio] = valor; };

  const crudo = {};
  const elMar = traerMar(previo.mar, minuto);                        // va en paralelo y nunca falla: no demora ni detiene lo demás
  const [lluvia, temperatura] = await Promise.allSettled([pedirServicio("LLUVIA", 0, MAX_MM, ahora, crudo), pedirServicio("TEMPERATURA", -10, 50, ahora, crudo)]);
  if (lluvia.status === "fulfilled") for (const e of estaciones) { const q = lluvia.value.get(e.c); if (q) poner(e.v, desde, ...q); }
  else console.log("Servicio de lluvia: " + lluvia.reason.message);
  if (temperatura.status === "fulfilled") for (const e of estaciones) { const q = temperatura.value.get(e.c); if (q) poner(e.h, desdeT, ...q); }
  else console.log("Servicio de temperatura: " + temperatura.reason.message);
  const sinServicio = lluvia.status === "fulfilled" ? 0 : (previo.sinServicio || 0) + 1, rescate = sinServicio >= SIN_SERVICIO;

  // Gráficos: primero las que llevan más tiempo sin abrirse
  const porAbrir = estaciones.map((e, i) => [e, ESTACIONES[i][1]]).filter(([e, categoria]) => {
    const cada = categoria && espera(e.v, rescate);
    return cada && minuto - e.g >= cada - 1;
  }).sort((a, b) => a[0].g - b[0].g).slice(0, rescate ? RESCATE : RELLENOS);
  let fallos = 0;
  for (let i = 0; i < porAbrir.length; i += 5) {                   // de 5 en 5, para no cargar a Senamhi
    await Promise.all(porAbrir.slice(i, i + 5).map(async ([e, categoria]) => {
      e.g = minuto;
      try {
        const r = await fetch(`${PAGINA}?cod=${e.c}&estado=AUTOMATICA&tipo_esta=M&cate=${categoria}&cod_old=`,
          { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20000) });
        if (!r.ok) throw new Error("HTTP " + r.status);
        const html = await r.text();
        leer(html, ahora).forEach((mm, hora) => poner(e.v, desde, hora, mm));
        temperaturaPorHora(html, ahora).forEach((t, hora) => poner(e.h, desdeT, hora, t));
      } catch (err) { fallos++; console.log(`Sin gráfico de ${e.c}: ${err.message}`); }
    }));
  }
  for (const e of estaciones) e.t = resumenT(e.h, desdeT);

  // Trae las de todos los radares de una vez: aquí quedan las de Piura y el resto va al archivo del país
  const { oficial, manuales: { piura, ...otros } } = await traerOficial(env, previo.oficial, { piura: ESTACIONES, ...OTROS }, ahora);
  const manuales = vigentes(hasta, previo.manuales, piura);
  crudo.manuales = otros;
  const mar = crudo.mar = await elMar;
  crudo.oficial = {};
  for (const cierre in oficial) {
    const mias = Object.entries(oficial[cierre]).filter(([c]) => DE_PIURA.has(c)), otras = Object.entries(oficial[cierre]).filter(([c]) => !DE_PIURA.has(c));
    if (otras.length) crudo.oficial[cierre] = Object.fromEntries(otras);
    if (mias.length) oficial[cierre] = Object.fromEntries(mias); else delete oficial[cierre];
  }
  await guardarPais(env, crudo, ahora);
  // "lectura": [consultas, fallas] de esta pasada, para los avisos del vigilante
  const lectura = rescate ? [porAbrir.length || 1, porAbrir.length ? fallos : 1] : [1, sinServicio ? 1 : 0];
  const contenido = o => JSON.stringify([o.desde, o.desdeT, o.oficial, o.manuales, o.lectura, o.sinServicio, o.mar, o.estaciones]);
  const nuevo = { hecho: Math.round(ahora / 1000), desde, desdeT, oficial, manuales, lectura, sinServicio, mar, estaciones };
  // Si nada cambió no se guarda, salvo cada 15 minutos: así el vigilante sabe que el proceso sigue vivo
  if (contenido(nuevo) === contenido(previo) && nuevo.hecho - previo.hecho < 840) return;
  await env.DATOS.put(CLAVE, JSON.stringify(nuevo),
    { httpMetadata: { contentType: "application/json; charset=utf-8", cacheControl: "public, max-age=0, s-maxage=60" } });
  console.log(`Lluvia guardada. Gráficos abiertos: ${porAbrir.length}, con falla: ${fallos}.`);
}

// mm y temperatura de los otros radares, en datos/{radar}/lluvia.json, con el mismo formato que el de Piura. Corre en otro turno
// (wrangler.jsonc), un minuto después: así cada uno tiene su propio tiempo de CPU. Lee lo que ya se guardó del país; no consulta a Senamhi.
export async function actualizarOtros(env, ahora = Date.now()) {
  const o = await env.DATOS.get(archivoPais(ahora));
  if (!o || ahora - o.uploaded.getTime() > 600000) return console.log("Otros radares: no hay lectura nueva del país.");
  const pais = await o.json();
  const lluvia = pais.lluvia ? leerServicio(pais.lluvia, 0, MAX_MM, ahora) : new Map(), temperatura = pais.temperatura ? leerServicio(pais.temperatura, -10, 50, ahora) : new Map();
  const hasta = Math.floor(ahora / 3600000), desde = hasta - HORAS + 1, desdeT = hasta - HORAS_T + 1;
  for (const [radar, lista] of Object.entries(OTROS)) {
    const clave = `datos/${radar}/lluvia.json`, guardado = await env.DATOS.get(clave), previo = guardado ? await guardado.json() : { desde: 0, desdeT: 0, estaciones: [] };
    const viejas = new Map(previo.estaciones.map(e => [e.c, e]));
    const armar = (l, antes, inicio, n, q) => Array.from({ length: n }, (_, i) => q && q[0] === inicio + i ? q[1] : (l || [])[inicio + i - antes] ?? null);
    const estaciones = lista.map(([c, , n, d, la, lo]) => {
      const e = viejas.get(c) || {}, h = armar(e.h, previo.desdeT, desdeT, HORAS_T, temperatura.get(c));
      return { c, n, d, la, lo, v: armar(e.v, previo.desde, desde, HORAS, lluvia.get(c)), t: resumenT(h, desdeT), h };
    });
    const suyas = new Set(lista.map(e => e[0])), oficial = {};
    for (const origen of [previo.oficial || {}, pais.oficial || {}]) for (const cierre in origen) {
      if (hasta - cierre >= HORAS) continue;
      const q = Object.entries(origen[cierre]).filter(([c]) => suyas.has(c));
      if (q.length) oficial[cierre] = { ...oficial[cierre], ...Object.fromEntries(q) };
    }
    const manuales = vigentes(hasta, previo.manuales, (pais.manuales || {})[radar]);
    const mar = radar === "ica" && (pais.mar || previo.mar) || undefined;      // el mapa de Lima no llega al mar que mide la Marina
    const nuevo = { hecho: Math.round(ahora / 1000), desde, desdeT, oficial, manuales, mar, estaciones };
    const contenido = x => JSON.stringify([x.desde, x.desdeT, x.oficial, x.manuales, x.mar, x.estaciones]);
    if (contenido(nuevo) === contenido(previo) && nuevo.hecho - previo.hecho < 840) continue;
    await env.DATOS.put(clave, JSON.stringify(nuevo),
      { httpMetadata: { contentType: "application/json; charset=utf-8", cacheControl: "public, max-age=0, s-maxage=60" } });
  }
}
