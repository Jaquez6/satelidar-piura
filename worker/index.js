// Entrega los datos (cuadros e índices) guardados en R2.
// La página (carpeta web/) la sirve Cloudflare directo como archivos estáticos;
// este código solo se ejecuta cuando lo pedido no es uno de esos archivos.
import { actualizar, actualizarOtros } from "./estaciones.js";
import { vigilar } from "./vigilante.js";
import { actualizarRios } from "./rios.js";
import { actualizarManuales } from "./manuales.js";

const PERMITIDO = /^datos\/(?:ica\/|lima\/)?(lluvia\.json|rios\.json|vientos\.json|index\.js|extra\.js|rayos\.js|estado\.js|previa\.jpg|paq\/[\w.-]+|radar\/[\w.-]+|sat\/[\w.-]+|udep\/[\w.-]+)$/;

export default {
  async scheduled(evento, env) {
    if (evento.cron.startsWith("*/5")) {                          // cada 5 min: avisa si hay mucha gente o un ataque; después, lecturas manuales de lluvia
      try { await vigilar(env); } finally { await actualizarManuales(env); }
      return;
    }
    if (evento.cron.startsWith("2-")) {
      try { await actualizarOtros(env); } finally { await actualizarRios(env); }      // mm y temperatura de los demás radares; después, los ríos
      return;
    }
    await actualizar(env);      // también cada 5 min, un minuto después: milímetros y temperatura de las estaciones de Senamhi
  },
  async fetch(request, env) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Método no permitido", { status: 405 });
    }
    const clave = new URL(request.url).pathname.slice(1);
    if (!PERMITIDO.test(clave)) {
      return new Response("No encontrado", { status: 404 });
    }
    const objeto = await env.DATOS.get(clave);
    if (!objeto) {
      return new Response("No encontrado", { status: 404 });
    }
    const cabeceras = new Headers();
    objeto.writeHttpMetadata(cabeceras);   // tipo de archivo y caché, guardados al subir
    cabeceras.set("etag", objeto.httpEtag);
    cabeceras.set("X-Content-Type-Options", "nosniff");
    return new Response(request.method === "HEAD" ? null : objeto.body, { headers: cabeceras });
  },
};
