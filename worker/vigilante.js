// Avisa por Telegram y correo cuando entra mucha gente, cuando parece un ataque o cuando el radar o los mm dejan de
// actualizarse.
// Solo avisa: no bloquea nada.
//
// Gente y ataques: cada 5 minutos mira los últimos 10 y compara dos cosas que da Cloudflare:
//   - pedidos: todo lo que se le pidió a lluvia.pe, venga de quien venga;
//   - gente: páginas abiertas en navegadores de verdad (Web Analytics; un programa que solo pide datos no aparece ahí).
// Con gente real los dos suben juntos. En un ataque suben los pedidos y la gente casi no.
//
// Claves (npx wrangler secret put NOMBRE): CF_TOKEN_LECTURA, CF_CUENTA, CF_ZONA, TELEGRAM_TOKEN, TELEGRAM_CHAT y
// CORREO_DESTINO. TELEGRAM_CHAT puede ser una persona o un grupo (los grupos llevan un número negativo).

const MINUTO = 60000, VENTANA = 10 * MINUTO, ATRASO = 3 * MINUTO;     // los datos de Cloudflare tardan un poco en llegar
const CLAVE = "vigilante/estado.json";
const MUCHA_GENTE = 200;             // páginas abiertas en 10 min; el pico del 24-dic fue de unas 35 a 50
const PEDIDOS_POR_APERTURA = 40;     // abrir la página y reproducir todo, con los archivos fijos incluidos
const PEDIDOS_POR_ABIERTA = 17;      // una pantalla que quedó abierta y visible, en 10 min
const MARGEN = 1.5, MINIMO_ATAQUE = 10000;
const CALMA = 3;                     // revisiones tranquilas seguidas (15 min) para dar por terminado un pico
const RADAR_VIEJO = 25 * MINUTO;     // edad del último cuadro para avisar; lo normal es que nunca pase de unos 14 min
const LIMA_VIEJO = 60 * MINUTO;     // la fuente de Lima ya viene con 20 a 30 min de atraso
const RESPALDO_LARGO = 60 * MINUTO, RESPALDO_VIGENTE = 15 * MINUTO;   // Piura con la fuente de respaldo; la nota se renueva cada 5 min
const RECORDAR_RADAR = 6 * 3600000;  // si sigue sin actualizarse, lo recuerda cada 6 horas

// mm: Senamhi publica por hora y suele tardar 1 o 2. Se avisa si más de la mitad de las estaciones que normalmente reportan
// lleva más de 3 horas y media sin una hora nueva, y se da por resuelto cuando quedan menos de la cuarta parte
const MM_VIEJO = 3.5 * 3600000, MM_PROCESO = 50 * MINUTO;

const CONSULTA = `query($zona: string!, $cuenta: string!, $desde: Time!, $hasta: Time!, $dia: Time!) { viewer {
  zones(filter: { zoneTag: $zona }) {
    total: httpRequestsAdaptiveGroups(limit: 1, filter: { datetime_geq: $desde, datetime_lt: $hasta, requestSource: "eyeball" }) { count }
    estados: httpRequestsAdaptiveGroups(limit: 20, orderBy: [count_DESC], filter: { datetime_geq: $desde, datetime_lt: $hasta, requestSource: "eyeball" }) { count dimensions { edgeResponseStatus } }
    paises: httpRequestsAdaptiveGroups(limit: 3, orderBy: [count_DESC], filter: { datetime_geq: $desde, datetime_lt: $hasta, requestSource: "eyeball" }) { count dimensions { clientCountryName } }
    ips: httpRequestsAdaptiveGroups(limit: 1, orderBy: [count_DESC], filter: { datetime_geq: $desde, datetime_lt: $hasta, requestSource: "eyeball" }) { count dimensions { clientIP } }
  }
  accounts(filter: { accountTag: $cuenta }) {
    ahora: rumPageloadEventsAdaptiveGroups(limit: 1, filter: { datetime_geq: $desde, datetime_lt: $hasta, requestHost: "lluvia.pe", bot: 0 }) { count }
    dia: rumPageloadEventsAdaptiveGroups(limit: 1, filter: { datetime_geq: $dia, datetime_lt: $hasta, requestHost: "lluvia.pe", bot: 0 }) { count }
    paisesGente: rumPageloadEventsAdaptiveGroups(limit: 1, orderBy: [count_DESC], filter: { datetime_geq: $desde, datetime_lt: $hasta, requestHost: "lluvia.pe", bot: 0 }) { count dimensions { countryName } }
    origenes: rumPageloadEventsAdaptiveGroups(limit: 3, orderBy: [count_DESC], filter: { datetime_geq: $desde, datetime_lt: $hasta, requestHost: "lluvia.pe", bot: 0 }) { count dimensions { refererHost } }
  }
} }`;

async function medir(env, ahora) {
  const iso = t => new Date(t).toISOString().slice(0, 19) + "Z", hasta = ahora - ATRASO;
  const r = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST", headers: { Authorization: "Bearer " + env.CF_TOKEN_LECTURA, "Content-Type": "application/json" },
    body: JSON.stringify({ query: CONSULTA, variables: { zona: env.CF_ZONA, cuenta: env.CF_CUENTA,
      desde: iso(hasta - VENTANA), hasta: iso(hasta), dia: iso(hasta - 23 * 3600000) } }),
    signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (j.errors && j.errors.length) throw new Error(j.errors[0].message);
  const z = j.data && j.data.viewer.zones[0], c = j.data && j.data.viewer.accounts[0];
  if (!r.ok || !z || !c) throw new Error("Cloudflare respondió " + r.status + " sin datos: revisa la zona, la cuenta y los permisos");
  const n = l => l && l.length ? l[0].count : 0;
  return {
    pedidos: n(z.total), gente: n(c.ahora), dia: n(c.dia),
    frenados: (z.estados || []).filter(e => [403, 429].includes(e.dimensions.edgeResponseStatus)).reduce((a, e) => a + e.count, 0),
    pais: z.paises[0] && z.paises[0].dimensions.clientCountryName, delPais: n(z.paises),
    ip: z.ips[0] && z.ips[0].dimensions.clientIP, deIp: n(z.ips),
    paisGente: c.paisesGente[0] && c.paisesGente[0].dimensions.countryName, delPaisGente: n(c.paisesGente),
    origenes: (c.origenes || []).map(o => [o.dimensions.refererHost || "enlace directo o WhatsApp", o.count]),
  };
}

// Lo más que podría pedir la gente: quienes acaban de abrir, más todos los que abrieron hoy si siguieran con la página visible
export const esperados = m => m.gente * PEDIDOS_POR_APERTURA + m.dia * PEDIDOS_POR_ABIERTA;

export function clasificar(m, antes) {
  if (m.pedidos >= MINIMO_ATAQUE && m.pedidos > MARGEN * esperados(m)) return "ataque";
  return m.gente >= (antes === "gente" ? MUCHA_GENTE / 2 : MUCHA_GENTE) ? "gente" : null;
}

const num = x => Math.round(x).toLocaleString("es-PE"), pct = (a, b) => b ? Math.round(100 * a / b) + " %" : "0 %";
const hora = t => new Date(t).toLocaleTimeString("es-PE", { timeZone: "America/Lima", hour: "numeric", minute: "2-digit", hour12: true });
const pais = c => { try { return new Intl.DisplayNames("es", { type: "region" }).of(c); } catch (e) { return c || "sin país"; } };

export function redactar(tipo, m, extra = "") {
  const deGente = m.gente ? `${pct(m.delPaisGente, m.gente)} desde ${pais(m.paisGente)}. Llegaron por: ${m.origenes.map(o => `${o[0]} (${num(o[1])})`).join(", ")}.` : "";
  const cifras = `En 10 minutos: ${num(m.pedidos)} pedidos y ${num(m.gente)} páginas abiertas en navegadores reales.`;
  if (tipo === "gente") return ["Mucha gente en lluvia.pe",
    `${cifras}\n${deGente}` + (m.deIp > m.pedidos * .3 ? `\nUna sola IP junta el ${pct(m.deIp, m.pedidos)} de los pedidos: puede ser un auditorio o una universidad.` : "") +
    `\nParece público de verdad. No tienes que hacer nada.${extra}`];
  if (tipo === "ataque") return ["Posible ataque a lluvia.pe",
    `${cifras}\nCon esa gente se esperarían como mucho ${num(esperados(m))} pedidos.\n` +
    `${pct(m.delPais, m.pedidos)} viene de ${pais(m.pais)}. La IP que más pide es ${m.ip} (${pct(m.deIp, m.pedidos)}).\n` +
    `Cloudflare ya frenó el ${pct(m.frenados, m.pedidos)}.\n` +
    `Revisa en Cloudflare: lluvia.pe, Security, Analytics. No se bloqueó nada por este aviso.${extra}`];
  return ["Vigilante de lluvia.pe activo", `${cifras}\nEn las últimas 23 horas: ${num(m.dia)} páginas abiertas.\nTe avisaré con más de ${MUCHA_GENTE} páginas abiertas en 10 minutos o si los pedidos no cuadran con la gente.`];
}

async function telegram(env, texto, chat = env.TELEGRAM_CHAT.trim()) {
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: chat, text: texto }),
    signal: AbortSignal.timeout(15000) });
  if (r.ok) return;
  const j = await r.json().catch(() => ({})), nuevo = j.parameters && j.parameters.migrate_to_chat_id;
  if (nuevo && String(nuevo) !== chat) return telegram(env, texto, String(nuevo));      // Telegram a veces le cambia el número a un grupo
  throw new Error(`Telegram respondió ${r.status} ${j.description || ""}`);
}

async function avisar(env, [titulo, texto]) {
  texto = texto.replace(/m\.\./g, "m.");          // "p. m." ya trae su punto
  const envios = [];
  if (env.TELEGRAM_TOKEN && env.TELEGRAM_CHAT) envios.push(telegram(env, titulo + "\n\n" + texto));
  if (env.CORREO && env.CORREO_DESTINO) envios.push(Promise.resolve().then(() => env.CORREO.send({
    from: { email: "alerta@lluvia.pe", name: "Vigilante lluvia.pe" }, to: env.CORREO_DESTINO, subject: titulo, text: texto })));
  const fallas = (await Promise.allSettled(envios)).filter(r => r.status === "rejected").map(r => r.reason.code || r.reason.message);
  fallas.forEach(f => console.log("No salió un aviso: " + f));
  if (!envios.length || fallas.length === envios.length) throw new Error("El aviso no salió por ningún lado");
}

// ¿Sigue saliendo el radar? Mira la hora del último cuadro publicado y cuándo corrió el proceso que los arma
// campo: dónde se recuerda el aviso de ese radar
async function revisarRadar(env, e, ahora, nombre = "", archivo = "datos/estado.js", campo = "radar", ruta = "lluvia.pe", limite = RADAR_VIEJO) {
  const o = await env.DATOS.get(archivo);
  if (!o) return;
  const s = e[campo], horas = [...(await o.text()).matchAll(/"radar_utc": ?"([^"]+)"/g)].map(q => Date.parse(q[1]));
  const ultimo = horas.length ? Math.max(...horas) : s ? s.desde : NaN;      // tras 6 horas de corte ya no queda ningún cuadro de radar
  if (!Number.isFinite(ultimo)) return;
  const edad = ahora - ultimo, min = Math.round(edad / MINUTO), hace = min < 120 ? `${min} minutos` : `${Math.round(min / 60)} horas`;
  if (edad >= limite) {
    if (s && ahora - s.recordado < RECORDAR_RADAR) return;
    const corre = ahora - o.uploaded.getTime() < 15 * MINUTO;
    await avisar(env, [s ? `El radar${nombre} sigue sin actualizarse` : `El radar${nombre || " de lluvia.pe"} dejó de actualizarse`,
      `El último cuadro es de las ${hora(ultimo)}, hace ${hace}.\n` + (corre
        ? "Tu proceso sí está corriendo, así que lo más probable es que Senamhi no esté publicando, o que falle el intermediario. Suele volver solo."
        : `Tu proceso no publica nada desde las ${hora(o.uploaded)}. Revisa GitHub, pestaña Actions: puede haber fallado, o puede haber vencido el token que lo dispara.`) +
      `\n${ruta} sigue abierta, con las nubes y los rayos, y avisa desde qué hora falta el radar.`]);
    e[campo] = { desde: s ? s.desde : ultimo, recordado: ahora };
  } else if (s) {
    await avisar(env, [`El radar${nombre || " de lluvia.pe"} volvió`, `Ya hay un cuadro de las ${hora(ultimo)}. Estuvo sin cuadros nuevos desde las ${hora(s.desde)}.`]);
    e[campo] = null;
  }
}

// ¿Piura lleva más de una hora con la fuente de respaldo? La nota la escribe actualizar.py solo mientras la usa. Avisa una vez por corte
async function revisarRespaldo(env, e, ahora) {
  const o = await env.DATOS.get("vigilante/respaldo.json");
  if (!o) return;
  if (ahora - o.uploaded.getTime() > RESPALDO_VIGENTE) { e.respaldo = null; return; }
  const { desde, motivo } = await o.json();
  if (e.respaldo || ahora - Date.parse(desde) < RESPALDO_LARGO) return;
  await avisar(env, ["El radar de Piura está usando el respaldo",
    `La web anterior de Senamhi falla desde las ${hora(desde)}: ${motivo}.\nLos cuadros siguen llegando por el servicio nuevo, el mismo de Ica y Lima. No tienes que hacer nada: cuando la anterior vuelva, se usa otra vez sola.\nSi dura varios días, puede que la hayan apagado.`]);
  e.respaldo = desde;
}

// ¿Siguen llegando los mm? Distingue si falla nuestro proceso, si Senamhi no responde o si responde sin datos nuevos
export function estadoMm(d, ahora) {
  const hoy = Math.floor(ahora / 3600000), base = hoy - 30 - d.desde;
  const normales = d.estaciones.filter(e => e.v.slice(Math.max(0, base), Math.max(0, base + 24)).filter(x => x !== null).length >= 12);
  const ultimas = normales.map(e => { let i = e.v.length - 1; while (i >= 0 && e.v[i] === null) i--; return (d.desde + i) * 3600000; });
  const [pedidas, fallos] = d.lectura || [0, 0];
  return { total: normales.length, viejas: ultimas.filter(t => ahora - t > MM_VIEJO).length, ultima: Math.max(0, ...ultimas),
    parado: ahora - d.hecho * 1000 > MM_PROCESO, hecho: d.hecho * 1000, mudo: pedidas > 0 && fallos >= pedidas / 2 };
}
async function revisarMm(env, e, ahora) {
  if (Math.floor(ahora / (5 * MINUTO)) % 3 !== 2) return;      // basta cada 15 min
  const o = await env.DATOS.get("datos/lluvia.json");
  if (!o) return;
  const d = await o.json(), m = estadoMm(d, ahora), s = e.mm;
  // El servicio del Observatorio trae todo en una consulta; sin él se sigue con los gráficos, pero no hay estaciones de ríos
  if (d.sinServicio >= 12 && !e.servicio) {
    await avisar(env, ["Falla el servicio de estaciones del Observatorio", "Hace una hora que Senamhi no responde por ahí. Los mm siguen con los gráficos de su web anterior, sin las estaciones de ríos (Tambogrande, Puente Ñácara y otras).\nSi dura más de un día, puede que hayan cambiado la dirección."]);
    e.servicio = true;
  } else if (e.servicio && d.sinServicio === 0) {
    await avisar(env, ["Volvió el servicio de estaciones del Observatorio", "Ya llegan otra vez todas las estaciones, también las de ríos."]);
    e.servicio = false;
  }
  if (m.parado || m.total >= 10 && m.viejas > m.total / 2) {
    if (s && ahora - s.recordado < RECORDAR_RADAR) return;
    await avisar(env, [s ? "Los mm siguen sin actualizarse" : "Los mm de lluvia.pe se atrasaron", m.parado
      ? `Tu proceso no lee las estaciones desde las ${hora(m.hecho)}. Revisa en Cloudflare: Workers, satelidar-piura, Logs.`
      : `${m.viejas} de ${m.total} estaciones llevan más de 3 horas y media sin datos nuevos. Lo último es de las ${hora(m.ultima)}.\n` + (m.mudo
        ? "Senamhi no está respondiendo. Suele volver solo; si dura mucho, puede haber cambiado su página o habernos bloqueado."
        : "Senamhi responde, pero sin horas nuevas: lo más probable es que esté atrasado. Se completará solo cuando publique.")]);
    e.mm = { desde: s ? s.desde : ahora, recordado: ahora };
  } else if (s && m.viejas <= m.total / 4) {
    await avisar(env, ["Los mm de lluvia.pe volvieron", `Ya llegan datos nuevos. El aviso empezó a las ${hora(s.desde)}.`]);
    e.mm = null;
  }
}

export async function vigilar(env, ahora = Date.now()) {
  const guardado = await env.DATOS.get(CLAVE), previo = guardado ? await guardado.json() : {};
  const e = { activo: false, tipo: null, calma: 0, fallas: 0, radar: null, ica: null, lima: null, respaldo: null, mm: null, servicio: false, ...previo };
  try {
    if (env.TELEGRAM_CHAT && e.chat !== env.TELEGRAM_CHAT) {                              // sirve de prueba al cambiar de chat o grupo
      if (e.activo) await avisar(env, ["Los avisos de lluvia.pe llegan aquí", "Este chat recibirá los avisos de mucha gente, posibles ataques y radar sin actualizar."]);
      e.chat = env.TELEGRAM_CHAT;
    }
    await revisarRadar(env, e, ahora);
  } catch (err) { console.log("Radar: " + err.message); }
  try {                                                                                    // los demás, cada 15 min
    if (Math.floor(ahora / (5 * MINUTO)) % 3 === 1) await revisarRadar(env, e, ahora, " de Ica", "datos/ica/index.js", "ica", "lluvia.pe/ica");
  } catch (err) { console.log("Radar de Ica: " + err.message); }
  try {
    if (Math.floor(ahora / (5 * MINUTO)) % 3 === 0) await revisarRadar(env, e, ahora, " de Lima", "datos/lima/index.js", "lima", "lluvia.pe/lima", LIMA_VIEJO);
  } catch (err) { console.log("Radar de Lima: " + err.message); }
  try { await revisarRespaldo(env, e, ahora); } catch (err) { console.log("Respaldo: " + err.message); }
  try { await revisarMm(env, e, ahora); } catch (err) { console.log("mm: " + err.message); }
  try { if (env.CF_TOKEN_LECTURA) await revisarGente(env, e, ahora); } finally {
    if (JSON.stringify(e) !== JSON.stringify(previo)) await env.DATOS.put(CLAVE, JSON.stringify(e), { httpMetadata: { contentType: "application/json" } });
  }
}

async function revisarGente(env, e, ahora) {
  let m;
  try { m = await medir(env, ahora); } catch (err) {
    console.log("No pude medir: " + err.message);
    e.fallas++;
    if (e.fallas === (e.activo ? 6 : 1)) await avisar(env, ["El vigilante de lluvia.pe no puede ver", `No pudo leer los datos de Cloudflare: ${err.message}\nHasta que se arregle no podrá avisarte de picos ni ataques.`]);
    return;
  }
  console.log(`Pedidos ${m.pedidos}, gente ${m.gente}, en el día ${m.dia}, frenados ${m.frenados}`);
  if (e.activo && e.fallas >= 6) await avisar(env, ["El vigilante de lluvia.pe volvió a ver", "Ya lee de nuevo los datos de Cloudflare."]);
  e.fallas = 0;
  if (!e.activo) { await avisar(env, redactar("activo", m)); e.activo = true; }

  const tipo = clasificar(m, e.tipo);
  if (tipo && (tipo !== e.tipo && !(e.tipo === "ataque" && tipo === "gente"))) {       // empieza, o pasa de gente a ataque
    await avisar(env, redactar(tipo, m));
    Object.assign(e, { tipo, desde: ahora, recordado: ahora, calma: 0, maxPedidos: m.pedidos, maxGente: m.gente });
  } else if (tipo && tipo === e.tipo) {
    Object.assign(e, { calma: 0, maxPedidos: Math.max(e.maxPedidos, m.pedidos), maxGente: Math.max(e.maxGente, m.gente) });
    if (tipo === "ataque" && ahora - e.recordado >= 3600000) {                          // si sigue, lo recuerda cada hora
      await avisar(env, redactar("ataque", m, `\nEmpezó a las ${hora(e.desde)} y sigue`));
      e.recordado = ahora;
    }
  } else if (e.tipo && ++e.calma >= CALMA) {
    await avisar(env, [e.tipo === "ataque" ? "Terminó el posible ataque a lluvia.pe" : "Bajó la gente en lluvia.pe",
      `Empezó a las ${hora(e.desde)} y ya terminó. Lo más alto en 10 minutos: ${num(e.maxPedidos)} pedidos y ${num(e.maxGente)} páginas abiertas.`]);
    Object.assign(e, { tipo: null, calma: 0 });
  }
}
