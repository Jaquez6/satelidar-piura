// Lecturas manuales de lluvia de Senamhi: el total de cada día, de 7 a. m. a 7 a. m. Las junta en R2 (CLAVE) y de ahí las reparte oficial.js.
//
// Dos fuentes de Senamhi, porque el 28-dic-2026 la primera dejó de decir qué estación es manual y no hubo ninguna en la página:
//   1. El servicio del Observatorio: una consulta trae todas. Si no dice el tipo, se reconoce la manual por sus coordenadas exactas;
//      las que comparten lugar con una automática se dejan para el gráfico.
//   2. El gráfico de cada estación en la web anterior, con el código de la manual. Trae un mes, así que también corrige los días de
//      atrás: Chulucanas del 25-dic pasó de 159,8 a 167,0. Es el que manda. Las "diferidas" no publican ahí a tiempo.
import { CONVENCIONALES } from "./convencionales.js";
const SERVICIO = "https://servicios.senamhi.gob.pe/api/meteorology/observations?variable=PREC&date=";
const GRAFICO = "https://www.senamhi.gob.pe/mapas/mapa-estaciones-2/map_red_graf.php";
const UA = "satelidar-piura/1.0 (proyecto personal lluvia.pe; unas pocas consultas al dia por estacion; datos de Senamhi con credito)";
export const CLAVE = "manuales/lecturas.json";      // fuera de datos/: no se sirve
const DIAS = 4, MAX_MM = 800, POR_PASADA = 8;       // POR_PASADA: gráficos cada 5 minutos
const DESDE = 450, FUERTE = 780;                    // minutos del día en Perú: antes de las 7:30 a. m. no sale nada; hasta la 1 p. m. se insiste más
const LLUVIA = "datos/lluvia.json";                 // las automáticas de Piura, para saber cuáles manuales salen muy bajas
const lugar = (la, lo) => la + "," + lo;
const POR_LUGAR = new Map(CONVENCIONALES.map(e => [lugar(e[4], e[5]), e]));
const valido = v => typeof v === "number" && v >= 0 && v <= MAX_MM;
const uno = v => Math.round(v * 10) / 10;           // 0,01 es llovizna que no se alcanza a medir: queda en 0

// Últimas 7 a. m. (12 UTC), en horas desde 1970. Un día se nombra por la hora en que cierra
export const cierreDe = ahora => Math.floor((Math.floor(ahora / 3600000) - 12) / 24) * 24 + 12;

// Gráfico de una estación -> Map(cierre, mm). La fecha que trae es la del día en que empieza. Vacío no es 0: no se incluye
export function leerGrafico(html) {
  const lista = (marca, desde) => {
    const i = desde < 0 ? -1 : html.indexOf(marca, desde), a = html.indexOf("[", i), b = html.indexOf("]", a);
    return i < 0 || a < 0 || b < 0 ? null : html.slice(a + 1, b).split(",").map(t => t.trim().replace(/^'|'$/g, "")).filter((t, k, l) => t !== "" || k < l.length - 1);
  };
  const c = html.indexOf("categories:"), dias = lista("categories:", c), mm = lista("data:", html.indexOf("name: 'Precip", c)), m = new Map();
  if (!dias || !mm || dias.length !== mm.length) throw new Error("respuesta inesperada");
  dias.forEach((d, i) => {
    const v = /^\d+(\.\d+)?$/.test(mm[i]) ? Number(mm[i]) : NaN, t = /^\d{4}-\d\d-\d\d$/.test(d) ? Date.parse(d + "T12:00:00Z") : NaN;
    if (valido(v) && Number.isFinite(t)) m.set(t / 3600000 + 24, uno(v));
  });
  return m;
}

// Respuesta del servicio para una fecha -> [[código, mm], ...]
export function leerServicio(json, fecha) {
  const d = json && json.data;
  if (!d || d.date !== fecha || !Array.isArray(d.stations)) throw new Error("respuesta de otra fecha");
  const l = [];
  for (const s of d.stations) {
    const e = POR_LUGAR.get(lugar(s.latitude, s.longitude));
    if (e && valido(s.value) && (s.stationType === "CONVENTIONAL" || s.stationType !== "AUTOMATIC" && !e[6])) l.push([e[0], uno(s.value)]);
  }
  return l;
}

// Manuales que marcan bastante menos que la automática de al lado: Senamhi a veces publica primero una parte del día y luego lo corrige. El
// 30-dic-2026 Chulucanas salió con 9,2 mm (de 7 a. m. a 7 p. m.) y más tarde con 210,7; la automática marcaba 203,3. -> Set de códigos
export function dudosas(hoy, lluvia, cierre) {
  const s = new Set();
  for (const e of (lluvia && lluvia.estaciones) || []) {
    let auto = 0;
    for (let h = cierre - 23; h <= cierre; h++) auto += e.v[h - lluvia.desde] || 0;
    if (auto < 3) continue;
    for (const q of CONVENCIONALES) {
      const mm = hoy[q[0]];
      if (mm && auto - mm[0] >= 3 && mm[0] < auto * .7 && Math.hypot(q[4] - e.la, q[5] - e.lo) * 111 <= 1) s.add(q[0]);
    }
  }
  return s;
}

// Corre cada 5 minutos (index.js). Guarda { dias: { cierre: { código: [mm, "g" o "s"] } }, g: { código: minuto del último pedido }, s }
export async function actualizarManuales(env, ahora = Date.now()) {
  const minuto = Math.floor(ahora / 60000), delDia = (minuto + 1140) % 1440, cierre = cierreDe(ahora);
  if (delDia < DESDE) return;
  const guardado = await env.DATOS.get(CLAVE), e = guardado ? await guardado.json() : { dias: {}, g: {}, s: 0 };
  for (const k in e.dias) if (cierre - k >= DIAS * 24) delete e.dias[k];
  const hoy = e.dias[cierre] || (e.dias[cierre] = {}), temprano = delDia < FUERTE;
  let servicio = 0, fallos = 0, pedido = false;

  if (minuto - e.s >= (temprano ? 10 : 60) - 1 && delDia < 1260) {
    e.s = minuto; pedido = true;
    const fecha = new Date((cierre - 24) * 3600000).toISOString().slice(0, 10);
    try {
      const r = await fetch(SERVICIO + fecha, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20000) });
      if (r.status !== 404) {                                // 404: aún no publica ese día
        if (!r.ok) throw new Error("HTTP " + r.status);
        for (const [c, mm] of leerServicio(await r.json(), fecha)) if (!hoy[c] || hoy[c][1] === "s") { hoy[c] = [mm, "s"]; servicio++; }
      }
    } catch (err) { console.log("Manuales, servicio: " + err.message); }
  }

  // Gráficos: primero las que no tienen nada, luego las dudosas y, entre iguales, las que esperan hace más. Las demás se repasan un par de
  // veces, por si Senamhi las corrige
  let raras = new Set();
  try { const l = await env.DATOS.get(LLUVIA); if (l) raras = dudosas(hoy, await l.json(), cierre); } catch (err) { console.log("Manuales, comparación: " + err.message); }
  const cada = c => !hoy[c] ? temprano ? 30 : 120 : raras.has(c) ? temprano ? 20 : 60 : temprano ? 180 : 360;
  const orden = c => !hoy[c] ? 0 : raras.has(c) ? 1 : 2;
  const porPedir = CONVENCIONALES.filter(([c, , tipo]) => tipo === "R" && minuto - (e.g[c] || 0) >= cada(c) - 1)
    .sort((a, b) => orden(a[0]) - orden(b[0]) || (e.g[a[0]] || 0) - (e.g[b[0]] || 0)).slice(0, POR_PASADA);
  await Promise.all(porPedir.map(async ([c, cate]) => {
    e.g[c] = minuto;
    try {
      const r = await fetch(`${GRAFICO}?cod=${c}&estado=REAL&tipo_esta=M&cate=${cate}&cod_old=`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error("HTTP " + r.status);
      leerGrafico(await r.text()).forEach((mm, k) => { if (k <= cierre && cierre - k < DIAS * 24) (e.dias[k] || (e.dias[k] = {}))[c] = [mm, "g"]; });
    } catch (err) { fallos++; console.log(`Manual ${c}: ${err.message}`); }
  }));
  if (!pedido && !porPedir.length) return;
  await env.DATOS.put(CLAVE, JSON.stringify(e), { httpMetadata: { contentType: "application/json; charset=utf-8" } });
  console.log(`Manuales: ${servicio} del servicio, ${porPedir.length} gráficos, ${fallos} con falla, ${raras.size} en duda. Del último día hay ${Object.keys(hoy).length}.`);
}
