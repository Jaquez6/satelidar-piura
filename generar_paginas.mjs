/* Arma la página de cada radar a partir de web/index.html: web/ica.html se ve en lluvia.pe/ica.
   Son la misma página; solo cambian los archivos de datos, el título y la vista previa al compartir.
   Corre solo antes de cada "npx wrangler deploy" (ver "build" en wrangler.jsonc). Los archivos que crea no se editan ni se suben a GitHub. */
import { readFileSync, writeFileSync } from "node:fs";

const PAGINAS = {
  piura: { ruta: "/", datos: "datos/", limites: "limites.js", nombre: "Piura", publicado: true },      // lluvia.pe/piura: siempre Piura, para compartir
  ica: { ruta: "/ica", datos: "datos/ica/", limites: "limites-ica.js", nombre: "Ica", publicado: true },
  lima: { ruta: "/lima", datos: "datos/lima/", limites: "limites-lima.js", nombre: "Lima", publicado: false,      // false: que los buscadores no lo muestren todavía
    textos: [["imagen del radar de <a", "imagen del radar del IGP que publica <a"], ["El radar alcanza 250 km", "El radar alcanza 60 km"]] }
};
const base = readFileSync(new URL("web/index.html", import.meta.url), "utf8");

for (const [id, p] of Object.entries(PAGINAS)) {
  let h = base;
  const cambiar = (de, a, veces = 1) => {
    if (h.split(de).length - 1 !== veces) throw new Error(`En index.html cambió «${de}»: revisa generar_paginas.mjs. No se publicó nada.`);
    h = h.split(de).join(a);
  };
  cambiar('data-radar="piura"', `data-radar="${id}"`);
  cambiar('src="radares/piura.js"', `src="radares/${id}.js"`);
  cambiar('src="datos/limites.js"', `src="datos/${p.limites}"`);
  cambiar("Lluvia en Piura", "Lluvia en " + p.nombre, 2);
  cambiar("dónde llueve en Piura", "dónde llueve en " + p.nombre, 2);
  cambiar('href="https://lluvia.pe/"', `href="https://lluvia.pe${p.ruta}"`);
  cambiar('content="https://lluvia.pe/"', `content="https://lluvia.pe${p.ruta}"`);
  cambiar("https://lluvia.pe/datos/previa.jpg", `https://lluvia.pe/${p.datos}previa.jpg`);
  for (const [de, a] of p.textos || []) cambiar(de, a);
  if (!p.publicado) cambiar('<meta name="theme-color"', '<meta name="robots" content="noindex">\n<meta name="theme-color"');
  writeFileSync(new URL(`web/${id}.html`, import.meta.url), h);
}
console.log("Páginas listas: " + Object.keys(PAGINAS).join(", "));
