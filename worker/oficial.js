// Total oficial del día (7 a. m. a 7 a. m.): lectura manual de las estaciones convencionales de Senamhi.
// Sale por la mañana en el visor "Monitoreo meteorológico" de observatorio.senamhi.gob.pe. Una sola consulta
// trae todas las estaciones. Es el servicio que usa esa web: si cambia o falla, la página sigue con las automáticas.
import { ALCANCE } from "./radares.js";
const SERVICIO = "https://servicios.senamhi.gob.pe/api/meteorology/observations?variable=PREC&date=";
const CERCA_KM = 1, DIAS = 4, MAX_MM = 800;

// Los nombres vienen en mayúsculas, sin tildes y con la ñ como "?"
const TILDES = { Oyotun: "Oyotún", Sipan: "Sipán", Limon: "Limón", Rio: "Río", Cordova: "Córdova", Pucara: "Pucará", Huangascar: "Huangáscar" };
export const nombrar = t => t.replace(/\(.*/, "").trim().replace(/\?/g, "ñ").toLowerCase().replace(/(^|[\s-])(\S)/g, (_, a, b) => a + b.toUpperCase())
  .replace(/ (De|Del|La|Las|Los|Y) /g, m => m.toLowerCase()).split(" ").map(p => TILDES[p] || p).join(" ");
const km = (a, b, c, d) => Math.hypot(a - c, (b - d) * Math.cos(a * Math.PI / 180)) * 111.2;

// previo: { hora en que cierra el día: { código de la automática: mm } }. La hora va en horas desde 1970 (UTC).
// listas: { radar: sus estaciones automáticas }. Devuelve { oficial, manuales } y nunca lanza errores:
//   oficial: lo mismo que previo, con el último día cerrado si ya se publicó.
//   manuales: { radar: { cierre: [[código, nombre, latitud, longitud, mm], ...] } }, solo si se consultó ahora: las que tienen lectura
//   manual y ninguna automática al lado. Las que marcaron 0 no van: llenarían el mapa sin decir nada.
export async function traerOficial(previo, listas, ahora, agente) {
  const oficial = { ...previo }, manuales = {}, estaciones = Object.values(listas).flat(), salida = { oficial, manuales };
  const hora = Math.floor(ahora / 3600000), cierre = Math.floor((hora - 12) / 24) * 24 + 12;   // últimas 7 a. m. (12 UTC)
  for (const h of Object.keys(oficial)) if (cierre - h >= DIAS * 24) delete oficial[h];
  // Se llama cada 5 minutos. De 7 a. m. a mediodía, que es cuando sale y se completa, consulta cada 10; después, una vez por hora:
  // hasta las 6 p. m. si ya está, por si corrigen algo, y sin parar si todavía falta
  const pasadas = hora - cierre, turno = Math.floor(ahora / 300000) % 12;
  if (pasadas < 5 ? turno % 2 : turno !== 10 || (oficial[cierre] && pasadas > 11)) return salida;
  try {
    const fecha = new Date((cierre - 24) * 3600000).toISOString().slice(0, 10);
    const r = await fetch(SERVICIO + fecha, { headers: { "User-Agent": agente }, signal: AbortSignal.timeout(20000) });
    if (r.status === 404) { console.log("Total oficial del " + fecha + ": aún no publicado."); return salida; }
    if (!r.ok) throw new Error("HTTP " + r.status);
    const datos = (await r.json()).data;
    if (!datos || datos.date !== fecha) throw new Error("respuesta de otra fecha");
    const leidas = datos.stations.filter(s => s.stationType === "CONVENTIONAL" && s.value >= 0 && s.value <= MAX_MM && s.value !== null);
    const dia = {};
    for (const [codigo, , , , la, lo] of estaciones) {
      const cerca = leidas.map(s => [Math.hypot(s.latitude - la, s.longitude - lo) * 111, s.value])
        .filter(x => x[0] <= CERCA_KM).sort((a, b) => a[0] - b[0])[0];
      if (cerca) dia[codigo] = cerca[1];
    }
    if (Object.keys(dia).length) oficial[cierre] = dia;
    for (const [radar, lista] of Object.entries(listas)) {
      const [la, lo, alcance] = ALCANCE[radar];
      manuales[radar] = { [cierre]: leidas.filter(s => s.value > 0 && km(la, lo, s.latitude, s.longitude) <= alcance &&
        !lista.some(e => Math.hypot(s.latitude - e[4], s.longitude - e[5]) * 111 <= CERCA_KM))
        .map(s => [String(s.code), nombrar(s.name), s.latitude, s.longitude, s.value]) };
    }
    console.log("Total oficial del " + fecha + ": " + Object.keys(dia).length + " estaciones.");
  } catch (e) { console.log("Sin total oficial por ahora: " + e.message); }
  return salida;
}
