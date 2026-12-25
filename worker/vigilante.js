// Avisa por Telegram y correo cuando entra mucha gente o cuando parece un ataque. Solo avisa: no bloquea nada.
//
// Cada 5 minutos mira los últimos 10 y compara dos cosas que da Cloudflare:
//   - pedidos: todo lo que se le pidió a lluvia.pe, venga de quien venga;
//   - gente: páginas abiertas en navegadores de verdad (Web Analytics; un programa que solo pide datos no aparece ahí).
// Con gente real los dos suben juntos. En un ataque suben los pedidos y la gente casi no.
//
// Claves (npx wrangler secret put NOMBRE): CF_TOKEN_LECTURA, CF_CUENTA, CF_ZONA, TELEGRAM_TOKEN, TELEGRAM_CHAT y
// CORREO_DESTINO. Sin CF_TOKEN_LECTURA no hace nada.

const MINUTO = 60000, VENTANA = 10 * MINUTO, ATRASO = 3 * MINUTO;     // los datos de Cloudflare tardan un poco en llegar
const CLAVE = "vigilante/estado.json";
const MUCHA_GENTE = 200;             // páginas abiertas en 10 min; el pico del 24-dic fue de unas 35 a 50
const PEDIDOS_POR_APERTURA = 40;     // abrir la página y reproducir todo, con los archivos fijos incluidos
const PEDIDOS_POR_ABIERTA = 17;      // una pantalla que quedó abierta y visible, en 10 min
const MARGEN = 1.5, MINIMO_ATAQUE = 10000;
const CALMA = 3;                     // revisiones tranquilas seguidas (15 min) para dar por terminado un pico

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

async function avisar(env, [titulo, texto]) {
  const envios = [];
  if (env.TELEGRAM_TOKEN && env.TELEGRAM_CHAT) envios.push(fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT, text: titulo + "\n\n" + texto }),
    signal: AbortSignal.timeout(15000) }).then(r => { if (!r.ok) throw new Error("Telegram respondió " + r.status); }));
  if (env.CORREO && env.CORREO_DESTINO) envios.push(Promise.resolve().then(() => env.CORREO.send({
    from: { email: "alerta@lluvia.pe", name: "Vigilante lluvia.pe" }, to: env.CORREO_DESTINO, subject: titulo, text: texto })));
  const fallas = (await Promise.allSettled(envios)).filter(r => r.status === "rejected").map(r => r.reason.code || r.reason.message);
  fallas.forEach(f => console.log("No salió un aviso: " + f));
  if (!envios.length || fallas.length === envios.length) throw new Error("El aviso no salió por ningún lado");
}

export async function vigilar(env, ahora = Date.now()) {
  if (!env.CF_TOKEN_LECTURA) return;
  const guardado = await env.DATOS.get(CLAVE), previo = guardado ? await guardado.json() : {};
  const e = { activo: false, tipo: null, calma: 0, fallas: 0, ...previo };
  const guardar = () => env.DATOS.put(CLAVE, JSON.stringify(e), { httpMetadata: { contentType: "application/json" } });
  let m;
  try { m = await medir(env, ahora); } catch (err) {
    console.log("No pude medir: " + err.message);
    e.fallas++;
    if (e.fallas === (e.activo ? 6 : 1)) await avisar(env, ["El vigilante de lluvia.pe no puede ver", `No pudo leer los datos de Cloudflare: ${err.message}\nHasta que se arregle no podrá avisarte de picos ni ataques.`]);
    return guardar();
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
  if (JSON.stringify(e) !== JSON.stringify(previo)) await guardar();
}
