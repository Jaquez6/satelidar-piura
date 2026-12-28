// Caudal o nivel de los ríos, medido cada hora por las estaciones hidrológicas de Senamhi, con sus umbrales amarillo, naranja y rojo.
// Guarda las últimas 72 horas en datos/rios.json (R2). Aquí no se calcula ni se corrige ningún valor.
//
// Sale del gráfico de cada estación en el mapa público de monitoreo hidrológico (senamhi.gob.pe/?p=monitoreo-hidrologico): trae unas
// 90 horas, así que una pasada perdida se recupera sola. Una estación se vuelve a pedir solo si todavía le falta la última hora.
//
// Van solo las que Senamhi muestra en ese mapa, y con la variable que usa ahí: C, caudal en m³/s; N, nivel en metros. Bocatoma
// Chipillico no está: el 27-dic-2026 daba 285 105 m³/s. Tambogrande sí, aunque no salga en su mapa, para decir que no hay dato: es
// una ciudad que se inunda y su ausencia se leería como "todo tranquilo".
// [código, variable, nombre, río, latitud, longitud]. Las primeras se piden antes
const RIOS = [
  ["210503", "C", "Puente Eguiguren", "Río Piura", -5.18792, -80.625],
  ["47E0415A", "C", "Puente Ñácara", "Río Piura", -5.11289, -80.17297],
  ["47E067B6", "N", "Salitral", "Río Piura", -5.346, -79.8376],
  ["47E0B1DE", "C", "Puente Simón Rodríguez", "Río Chira", -4.8801, -81.0216],
  ["4724A3F6", "C", "El Tigre", "Río Tumbes", -3.7688, -80.4568],
  ["47E9177A", "C", "El Ciruelo", "Río Chira", -4.29905, -80.16699],
  ["47E0522C", "C", "Tambogrande", "Río Piura", -4.93848, -80.34703],
  ["47E074C0", "C", "Hacienda Barrios", "Río Bigote", -5.2899, -79.6992],
  ["47E08444", "C", "San Pedro", "Río Charanal", -5.07954, -80.0162],
  ["47E0F2D4", "C", "Lagartera", "Río Chipillico", -4.7285, -80.06956],
  ["47E0D438", "C", "Alamor", "Río Alamor", -4.47749, -80.39788],
  ["47E09732", "C", "La Ardilla", "Río Chira", -4.4899, -80.3906],
  ["47E0C74E", "C", "Puente Macará", "Río Macará", -4.3927, -79.9644],
  ["47E01126", "C", "Cabo Inga", "Río Tumbes", -3.9786, -80.39925],
  ["106138", "N", "Puchaca", "Río La Leche", -6.37353, -79.46673],
  ["214600", "N", "Puente La Leche", "Río La Leche", -6.45222, -79.855],
  ["4724D566", "C", "Cirato", "Río Chancay", -6.65583, -79.07384],
  ["47E1C5B4", "C", "Cañad", "Río Cañad", -6.649, -78.9973],
  ["105136", "N", "Sauzal", "Río Huancabamba", -5.77168, -79.39769]
];
const CLAVE = "datos/rios.json", HORAS = 72, POR_PASADA = 6;
const CADA = 10, CADA_CALLADA = 60;          // minutos entre pedidos a una estación: si le falta la última hora, y si lleva más de 3 sin dar nada
const PEGADA = 6;                            // Tambogrande repetía 372,84 al fallar: si vuelve igual a ese, sigue sin contar
const TOPE = { C: 20000, N: 25 };            // más que esto no es creíble, aunque no tenga umbral
// Tambogrande: Senamhi la sacó de su lista el 23-dic-2026. Mientras no vuelva se usa el informe diario del Proyecto Especial Chira Piura
// (PECHP), que trae un solo dato, el de las 7 a. m., y suele salir entre las 8 y las 9:30. Va aparte, en "diario": sus cifras no son
// comparables con las de Senamhi (hasta 55 % de diferencia a la misma hora) y no se mezclan en el gráfico. El informe lo deja en R2
// tambogrande.py, desde GitHub: aquí no se puede pedir, porque el certificado de ese servidor llega incompleto (HTTP 526).
const TAMBOGRANDE = "47E0522C", UMBRAL_TAMBOGRANDE = [500, 700, 1200];      // por si Senamhi no los da: los publica en su gráfico y en la prensa
const DIARIO = "pechp/";                     // carpeta en R2
// Del mismo informe, dos puntos del Chira que Senamhi no mide: van en "diarias", sin umbral. Lugares: OpenStreetMap (la presa de Sullana, y
// el río al pie de la de Poechos). [código propio, CUENCA y ESTACION en el informe, nombre, río, latitud, longitud]
const DIARIAS = [
  ["PECHP-SULLANA", "PRESA SULLANA", "RÍO CHIRA(SULLANA)", "Sullana", "Río Chira", -4.8955, -80.7045],
  ["PECHP-POECHOS", "SALIDA DE RESERVORIO", "TOTAL RIO CHIRA", "Salida de Poechos", "Río Chira", -4.6831, -80.5228]
];
const PAGINA = "https://www.senamhi.gob.pe/mapas/mapa-monitoreohidro/include/mnt-grafica-new.php";
const UA = "satelidar-piura/1.0 (proyecto personal lluvia.pe; consulta cada hora por estacion; datos de Senamhi con credito)";

// La página de una estación -> { horas: Map(hora desde 1970, UTC -> valor), umbrales: [amarillo, naranja, rojo] o null }
export function leerRio(html, variable, ahora) {
  const a = html.indexOf("var data = {"), b = html.indexOf("\n", a);      // todo en una línea
  if (a < 0 || b < 0) throw new Error("respuesta inesperada");
  const d = JSON.parse(html.slice(a + 11, b).trim().replace(/;$/, ""));
  if (d.variable !== (variable === "C" ? "CAUDAL" : "NIVEL")) throw new Error("respondió otra variable: " + d.variable);
  const u = ["amarillo", "naranja", "rojo"].map(k => { const l = d[k] || [], v = l.length ? l[l.length - 1][1] : null; return typeof v === "number" && v > 0 ? v : null; });
  const umbrales = u.every(x => x !== null) && u[0] < u[1] && u[1] < u[2] ? u : null, horas = new Map();
  const tope = Math.min(TOPE[variable], umbrales ? umbrales[2] * 6 : Infinity);
  for (const [ms, v] of d.dato || []) {
    const hora = ms / 3600000 + 5;                          // viene la hora de Perú escrita como si fuera UTC
    if (Number.isInteger(hora) && hora * 3600000 <= ahora + 600000 && typeof v === "number" && v >= 0 && v <= tope) horas.set(hora, Math.round(v * 100) / 100);
  }
  return { horas, umbrales };
}

// El informe de un día (AAAA-MM-DD) -> { h: hora desde 1970 de las 7 a. m., v, max } o null si no trae esa estación
export function leerDiario(csv, dia, cuenca = "RÍO PIURA", estacion = "TAMBOGRANDE") {
  const filas = csv.replace(/^\uFEFF/, "").split(/\r?\n/).map(l => (l.match(/("[^"]*"|[^,]*)(,|$)/g) || []).map(c => c.replace(/,$/, "").replace(/^"|"$/g, "").trim()));
  const col = n => filas[0].indexOf(n), [F, C, E, U, A, M] = ["FECHA", "CUENCA", "ESTACION", "UNIDAD_MEDIDA", "CAUDAL07H", "MAXIMO24H"].map(col);
  if ([F, C, E, U, A, M].includes(-1)) throw new Error("respuesta inesperada");
  const f = filas.find(l => l[E] === estacion && l[C] === cuenca);
  if (!f) return null;
  if (f[F] !== dia.split("-").reverse().join("/") || f[U] !== "m3/s") throw new Error("otra fecha o unidad: " + f[F] + " " + f[U]);
  const num = t => t && Number(t) > 0 && Number(t) <= TOPE.C ? Number(t) : null, v = num(f[A]), max = num(f[M]);
  return v === null ? null : { h: Date.parse(dia + "T12:00:00Z") / 3600000, v, max: max !== null && max >= v ? max : null };
}
const diaDe = ms => new Date(ms - 5 * 3600000).toISOString().slice(0, 10);      // en hora de Perú
// Busca en R2 el informe de hoy si a alguna todavía le falta. Guarda los dos últimos de cada una. -> true si hay algo nuevo
// l: [[dónde se guarda, con su lista "datos", CUENCA, ESTACION], ...]
async function actualizarDiario(env, l, ahora) {
  const dia = diaDe(ahora), siete = Date.parse(dia + "T12:00:00Z") / 3600000, faltan = l.filter(([d]) => !d.datos.some(x => x.h === siete));
  if (!faltan.length) return false;
  try {
    const o = await env.DATOS.get(DIARIO + dia + ".csv");
    if (!o) return false;                                   // aún no sale
    const texto = await o.text();
    let hay = false;
    for (const [d, cuenca, estacion] of faltan) {
      const x = leerDiario(texto, dia, cuenca, estacion);
      if (x) { d.datos = d.datos.concat(x).sort((a, b) => a.h - b.h).slice(-2); hay = true; }
    }
    return hay;
  } catch (err) { console.log(`Informe del PECHP del ${dia}: ${err.message}`); return false; }
}

const ultima = v => { let i = v.length - 1; while (i >= 0 && v[i] === null) i--; return i; };
const pegada = v => { const l = v.filter(x => x !== null).slice(-PEGADA); return l.length === PEGADA && l.every(x => x === l[0]); };

export async function actualizarRios(env, ahora = Date.now()) {
  const guardado = await env.DATOS.get(CLAVE), previo = guardado ? await guardado.json() : { desde: 0, estaciones: [] };
  const hasta = Math.floor(ahora / 3600000), desde = hasta - HORAS + 1, minuto = Math.floor(ahora / 60000);
  const viejas = new Map(previo.estaciones.map(e => [e.c, e]));
  const estaciones = RIOS.map(([c, u, n, r, la, lo]) => {
    const e = viejas.get(c) || {};
    return { c, u, n, r, la, lo, um: e.um || (c === TAMBOGRANDE ? UMBRAL_TAMBOGRANDE : null), v: Array.from({ length: HORAS }, (_, i) => (e.v || [])[desde + i - previo.desde] ?? null), g: e.g || 0 };
  });
  const porPedir = estaciones.filter(e => {
    const falta = HORAS - 1 - ultima(e.v);
    return falta > 0 && minuto - e.g >= (falta <= 3 || !e.g ? CADA : CADA_CALLADA) - 1;
  }).sort((a, b) => a.g - b.g).slice(0, POR_PASADA);
  const diario = { datos: previo.diario?.datos || [] }, anteriores = new Map((previo.diarias || []).map(e => [e.c, e.datos]));
  const diarias = DIARIAS.map(([c, , , n, r, la, lo]) => ({ c, u: "C", n, r, la, lo, datos: anteriores.get(c) || [] }));
  const cambio = await actualizarDiario(env, [[diario, "RÍO PIURA", "TAMBOGRANDE"], ...diarias.map((d, i) => [d, DIARIAS[i][1], DIARIAS[i][2]])], ahora);
  if (!porPedir.length && !cambio) return;
  let fallos = 0;
  const hora = new Date(ahora - ahora % 3600000).toISOString().slice(0, 19).replace("T", " ");
  await Promise.all(porPedir.map(async e => {
    e.g = minuto;
    try {
      const r = await fetch(`${PAGINA}?id=${e.c}&fecha_hora=${encodeURIComponent(hora)}&variable=${e.u === "C" ? "CAUDAL" : "NIVEL"}&variable_opcion=${e.u}`,
        { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const { horas, umbrales } = leerRio(await r.text(), e.u, ahora);
      if (umbrales) e.um = umbrales;
      const v = e.v.slice();
      horas.forEach((x, h) => { if (h >= desde && h <= hasta) v[h - desde] = x; });
      e.v = e.c === TAMBOGRANDE && pegada(v) ? v.fill(null) : v;
    } catch (err) { fallos++; console.log(`Río ${e.c}: ${err.message}`); }
  }));
  await env.DATOS.put(CLAVE, JSON.stringify({ hecho: Math.round(ahora / 1000), desde, estaciones, diario, diarias }),
    { httpMetadata: { contentType: "application/json; charset=utf-8", cacheControl: "public, max-age=0, s-maxage=60" } });
  console.log(`Ríos: ${porPedir.length} pedidas, ${fallos} con falla.`);
}
