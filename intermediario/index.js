// Intermediario de los radares de Ica y Lima, y respaldo del de Piura (que sale de senamhi-prueba): Senamhi no responde a los servidores de GitHub, pero sí a Cloudflare.
// Solo lee, solo estos radares, y solo con la clave (cabecera X-Clave; se guarda con: npx wrangler secret put CLAVE).
//   /{radar}/lista                 lista de imágenes, con la misma forma que el intermediario de Piura
//   /{radar}/imagen?f={archivo}    una imagen de esa lista
const SERVICIO = "https://servicios.senamhi.gob.pe/api/";
const UA = "lluvia.pe/1.0 (proyecto personal; consulta cada 5 minutos; datos de Senamhi con credito)";
const RADARES = {
  "piura": { consulta: "station=PIU&product=HRef_QC&level=E00p5", carpeta: "PIU/HRef/PPI/00p5", nombre: /^RadarPIU_\d{8}-\d{4}_HRef_E00p5_QC\.png$/ },
  // Solo se archivan, para probar si mejoran el movimiento o completan el mapa (guardar_niveles.py): velocidad radial, y la lluvia más arriba
  "piura-vel": { consulta: "station=PIU&product=RVel&level=E01p3", carpeta: "PIU/RVel/PPI/01p3", nombre: /^RadarPIU_\d{8}-\d{4}_RVel_E01p3\.png$/ },
  "piura-medio": { consulta: "station=PIU&product=HRef_QC&level=E01p3", carpeta: "PIU/HRef/PPI/01p3", nombre: /^RadarPIU_\d{8}-\d{4}_HRef_E01p3_QC\.png$/ },
  "piura-alto": { consulta: "station=PIU&product=HRef_QC&level=E03p0", carpeta: "PIU/HRef/PPI/03p0", nombre: /^RadarPIU_\d{8}-\d{4}_HRef_E03p0_QC\.png$/ },
  "ica": { consulta: "station=ICA&product=HRef_QC&level=E00p5", carpeta: "ICA/HRef/PPI/00p5", nombre: /^RadarICA_\d{8}-\d{4}_HRef_E00p5_QC\.png$/ },
  "lima": { consulta: "station=LIM&product=HRef&level=E00p0", carpeta: "LIM/HRef/PPI/00p0", nombre: /^RadarLima_\d{8}-\d{4}_HRef_E00p0\.png$/ },
  "lima-2": { consulta: "station=LIM&product=HRef&level=E02p0", carpeta: "LIM/HRef/PPI/02p0", nombre: /^RadarLima_\d{8}-\d{4}_HRef_E02p0\.png$/ },
};
// Radar de la Universidad de Piura, con su permiso: solo mientras falta el de Senamhi (udep.py).   /udep/imagen
const UDEP = "https://ecrmm.udep.edu.pe/Radar/src/live/radar.webp";
const UA_UDEP = "lluvia.pe/1.0 (proyecto personal, con permiso de la ECRMM; una consulta cada 5 minutos, solo si falta el radar de Senamhi)";
const error = (texto, codigo) => new Response(texto, { status: codigo });
const pedir = ruta => fetch(SERVICIO + ruta, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(25000) });

export default {
  async fetch(request, env) {
    if (request.method !== "GET") return error("Método no permitido", 405);
    if (!env.CLAVE || request.headers.get("X-Clave") !== env.CLAVE) return error("Sin permiso", 403);
    const url = new URL(request.url), [, id, accion, ...resto] = url.pathname.split("/");
    const radar = Object.hasOwn(RADARES, id) && !resto.length ? RADARES[id] : null;
    if (id === "udep" && accion === "imagen" && !resto.length) try {
      const r = await fetch(UDEP, { headers: { "User-Agent": UA_UDEP }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) return error("La UDEP respondió " + r.status, 502);
      return new Response(r.body, { headers: { "Content-Type": "image/webp", "Last-Modified": r.headers.get("Last-Modified") || "" } });
    } catch (e) { return error("La UDEP no respondió: " + e.message, 502); }
    try {
      if (radar && accion === "lista") {
        const r = await pedir("meteorology/radars/images?" + radar.consulta);
        if (!r.ok) return error("Senamhi respondió " + r.status, 502);
        const { data } = await r.json();
        const urls = (data || []).map(x => x.url).filter(u => radar.nombre.test(u.split("/").pop()));
        return Response.json({ status: "OK", data: { images: { urls } } });
      }
      const archivo = url.searchParams.get("f") || "";
      if (radar && accion === "imagen" && radar.nombre.test(archivo)) {
        const r = await pedir("remote-sensing/sat/radar/" + radar.carpeta + "/" + archivo);
        if (!r.ok) return error("Senamhi respondió " + r.status, 502);
        return new Response(r.body, { headers: { "Content-Type": "image/png" } });
      }
    } catch (e) { return error("Senamhi no respondió: " + e.message, 502); }
    return error("No encontrado", 404);
  },
};
