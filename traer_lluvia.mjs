// Trae ahora mismo los mm de las estaciones de Senamhi, sin esperar al turno automático del Worker.
// Uso, desde la carpeta del repositorio:   node traer_lluvia.mjs
// Usa el mismo código del Worker (worker/estaciones.js) y sube el resultado a R2 con tu sesión de wrangler.
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { actualizar } from "./worker/estaciones.js";

const PAGINA = "https://satelidar-piura.jaquez6.workers.dev/datos/lluvia.json";
let texto = null;

// Lo ya guardado se conserva: se lee de la página publicada (404 = todavía no hay nada)
const r = await fetch(PAGINA, { cache: "no-store" });
if (r.ok) texto = await r.text();
else if (r.status !== 404) throw new Error("No pude leer lo ya guardado (HTTP " + r.status + "). No se cambió nada.");

const env = { DATOS: {
  get: async () => texto && { json: async () => JSON.parse(texto) },
  put: async (_, nuevo) => { texto = nuevo; }
} };
await actualizar("20 * * * *", env);
await actualizar("50 * * * *", env);

const archivo = join(tmpdir(), "lluvia.json");
writeFileSync(archivo, texto);
execSync(`npx wrangler r2 object put satelidar-datos/datos/lluvia.json --file "${archivo}" --content-type "application/json; charset=utf-8" --cache-control no-cache --remote`, { stdio: "inherit" });
console.log("Listo. Recarga la página para ver los mm.");
