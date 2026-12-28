// Total oficial del día (7 a. m. a 7 a. m.): lectura manual de las estaciones convencionales de Senamhi. Las trae manuales.js y las deja
// en R2; aquí se reparten: a la automática que está al lado o, si no hay ninguna, como estación aparte.
import { ALCANCE } from "./radares.js";
import { CONVENCIONALES } from "./convencionales.js";
import { CLAVE, cierreDe } from "./manuales.js";
const CERCA_KM = 1, DIAS = 4;

// Los nombres vienen en mayúsculas y sin tildes
const TILDES = { Oyotun: "Oyotún", Sipan: "Sipán", Limon: "Limón", Rio: "Río", Cordova: "Córdova", Pucara: "Pucará", Huangascar: "Huangáscar" };
export const nombrar = t => t.replace(/\(.*/, "").trim().toLowerCase().replace(/(^|[\s-])(\S)/g, (_, a, b) => a + b.toUpperCase())
  .replace(/ (De|Del|La|Las|Los|Y) /g, m => m.toLowerCase()).split(" ").map(p => TILDES[p] || p).join(" ");
const km = (a, b, c, d) => Math.hypot(a - c, (b - d) * Math.cos(a * Math.PI / 180)) * 111.2;

// Qué manuales tiene al lado cada automática, y cuáles van solas en cada radar. No cambia: se calcula una vez
let reparto = null;
function repartir(listas) {
  const lejos = (e, q) => Math.hypot(q[4] - e[4], q[5] - e[5]) * 111, juntas = [], solas = {};
  for (const e of Object.values(listas).flat()) {
    const cerca = CONVENCIONALES.map(q => [lejos(e, q), q[0]]).filter(x => x[0] <= CERCA_KM).sort((a, b) => a[0] - b[0]).map(x => x[1]);
    if (cerca.length) juntas.push([e[0], cerca]);
  }
  for (const [radar, lista] of Object.entries(listas)) {
    const [la, lo, alcance] = ALCANCE[radar];
    solas[radar] = CONVENCIONALES.filter(q => km(la, lo, q[4], q[5]) <= alcance && !lista.some(e => lejos(e, q) <= CERCA_KM)).map(q => [q[0], nombrar(q[3]), q[4], q[5]]);
  }
  return { juntas, solas };
}

// previo: { hora en que cierra el día: { código de la automática: mm } }. La hora va en horas desde 1970 (UTC).
// listas: { radar: sus estaciones automáticas }. Devuelve { oficial, manuales } y nunca lanza errores:
//   oficial: lo mismo que previo, con lo leído encima.
//   manuales: { radar: { cierre: [[código, nombre, latitud, longitud, mm], ...] } }: las que no tienen ninguna automática al lado. Van
//   también las de 0, para que una corrección a 0 borre lo anterior; las quita "vigentes" (estaciones.js)
export async function traerOficial(env, previo, listas, ahora) {
  const oficial = { ...previo }, manuales = {}, ultimo = cierreDe(ahora);
  for (const h of Object.keys(oficial)) if (ultimo - h >= DIAS * 24) delete oficial[h];
  try {
    const o = await env.DATOS.get(CLAVE);
    if (!o) return { oficial, manuales };
    const { dias } = await o.json(), { juntas, solas } = reparto || (reparto = repartir(listas));
    for (const cierre in dias) {
      const mm = dias[cierre];
      if (ultimo - cierre >= DIAS * 24) continue;
      const dia = {};
      for (const [codigo, cerca] of juntas) { const c = cerca.find(q => mm[q]); if (c) dia[codigo] = mm[c][0]; }
      if (Object.keys(dia).length) oficial[cierre] = { ...oficial[cierre], ...dia };
      for (const radar in solas) (manuales[radar] || (manuales[radar] = {}))[cierre] = solas[radar].filter(q => mm[q[0]]).map(q => [...q, mm[q[0]][0]]);
    }
  } catch (e) { console.log("Sin lecturas manuales por ahora: " + e.message); }
  return { oficial, manuales };
}
