/* Genera el mapa propio (web/mapa/) con datos de OpenStreetMap.

   Uso, desde la carpeta del repositorio (necesita Node 18 o más):
       node generar_mapa.mjs           Piura, en web/mapa/
       node generar_mapa.mjs ica       otro radar de ZONAS, en web/mapa/ica/

   Lee los mosaicos públicos de OpenFreeMap (© OpenMapTiles, datos © OpenStreetMap, licencia ODbL),
   se queda solo con lo que usa la página y lo guarda en archivos pequeños:
     base.json     toda la zona: ríos, carreteras y lagunas (mapa completo)
     m-X-Y.json    acercamiento medio: vías, ríos, costa y límites
     c-X-Y.json    de cerca: calles, avenidas, drenes y quebradas de ciudades y pueblos
     indice.json   qué archivos hay y de qué fecha son los datos
   Si falta algo importante de esa zona ("control") no toca el mapa anterior. */

// El recuadro es la "ventana" de radares.py. radar: [lat, lon, km]; si está, las calles se guardan solo dentro de ese alcance.
const ZONAS = {
  piura: { oeste: -82.9373, este: -78.4411, sur: -7.4152, norte: -2.919, panamericana: "Panamericana Norte",
    control: ["Río Piura", "Río Chira", "Panamericana Norte", "Av. Sánchez Cerro"] },
  ica: { oeste: -78.0696, este: -73.4362, sur: -16.3637, norte: -11.7303, panamericana: "Panamericana Sur", radar: [-14.049, -75.7514, 250],
    control: ["Río Ica", "Río Pisco", "Panamericana Sur"] },
  // barrios: también las calles alrededor de cada distrito. celdaC: archivos más chicos, porque Lima tiene muchas más calles
  lima: { oeste: -77.0961, este: -75.9909, sur: -12.5159, norte: -11.4106, panamericana: "Panamericana", radar: [-11.9639, -76.5425, 62],
    barrios: true, celdaC: 12, control: ["Río Rímac", "Río Lurín"] },
};
let ZONA = ZONAS.piura;
const ORIGEN = "https://tiles.openfreemap.org";
const Q = 1024;                                    // precisión: partes por mosaico
const CELDA_M = 8, CELDA_C = 10;                   // tamaño de los archivos de cada nivel (zoom de mosaico)

// Correcciones de nombres. Se aplican siempre, así no se pierden al actualizar.
const CORREGIR = [
  [/^R[iì]o /, "Río "], [/Lambayegue/, "Lambayeque"], [/Interocéanica/, "Interoceánica"], [/Telefonica/, "Telefónica"],
  [/Japon\b/, "Japón"], [/^Avenida /, "Av. "], [/^(Carretera|Autopista) (Panamericana.*)$/, "$2"], [/^Panamericana$/, () => ZONA.panamericana],
  [/ \(Colector Este\)$/, ""], [/^[^;]*;\s*/, ""],
];
const nombre = n => CORREGIR.reduce((s, [a, b]) => s.replace(a, b), n.trim());

// ------------------------------------------------------------ Lector de mosaicos vectoriales (MVT)
const texto = new TextDecoder();
function campos(b, p, fin) {
  const r = [];
  const vi = () => { let v = 0, m = 1, x; do { x = b[p++]; v += (x & 127) * m; m *= 128; } while (x > 127); return v; };
  while (p < fin) {
    const k = vi(), f = Math.floor(k / 8), t = k & 7;
    if (t === 0) r.push([f, vi()]);
    else { const n = t === 2 ? vi() : t === 5 ? 4 : 8; r.push([f, [p, p + n]]); p += n; }
  }
  return r;
}
function enteros(b, [p, fin]) {
  const r = [];
  while (p < fin) { let v = 0, m = 1, x; do { x = b[p++]; v += (x & 127) * m; m *= 128; } while (x > 127); r.push(v); }
  return r;
}
const zz = n => (n >>> 1) ^ -(n & 1);
function leerMosaico(b, capas) {
  const salida = {};
  for (const [f, v] of campos(b, 0, b.length)) {
    if (f !== 3) continue;
    const partes = campos(b, ...v), nom = texto.decode(b.subarray(...partes.find(q => q[0] === 1)[1]));
    if (!capas.includes(nom)) continue;
    const claves = [], valores = [], feats = []; let ext = 4096;
    for (const [g, w] of partes) {
      if (g === 3) claves.push(texto.decode(b.subarray(...w)));
      else if (g === 4) { const q = campos(b, ...w)[0]; valores.push(q[0] === 1 ? texto.decode(b.subarray(...q[1])) : q[0] === 6 ? zz(q[1]) : q[1]); }
      else if (g === 2) feats.push(w);
      else if (g === 5) ext = w;
    }
    salida[nom] = feats.map(w => {
      let et = [], geo = [];
      for (const [g, x] of campos(b, ...w)) { if (g === 2) et = enteros(b, x); if (g === 4) geo = enteros(b, x); }
      const p = {}, lineas = []; let x = 0, y = 0, i = 0, l;
      for (let k = 0; k < et.length; k += 2) p[claves[et[k]]] = valores[et[k + 1]];
      while (i < geo.length) {
        const h = geo[i++], op = h & 7;
        if (op === 7) { if (l) l.push(l[0]); continue; }
        for (let k = h >> 3; k > 0; k--) { x += zz(geo[i++]); y += zz(geo[i++]); if (op === 1) lineas.push(l = []); l.push([x / ext, y / ext]); }
      }
      return { p, lineas };
    });
  }
  return salida;
}

// ------------------------------------------------------------ Simplificar y compactar
function simplificar(P, tol) {                     // Douglas-Peucker
  if (P.length < 3) return P;
  const queda = new Uint8Array(P.length), pila = [[0, P.length - 1]];
  queda[0] = queda[P.length - 1] = 1;
  while (pila.length) {
    const [a, b] = pila.pop(), dx = P[b][0] - P[a][0], dy = P[b][1] - P[a][1], l = Math.hypot(dx, dy);
    let m = 0, k = -1;
    for (let j = a + 1; j < b; j++) {
      const ex = P[j][0] - P[a][0], ey = P[j][1] - P[a][1], d = l ? Math.abs(ex * dy - ey * dx) / l : Math.hypot(ex, ey);
      if (d > m) { m = d; k = j; }
    }
    if (m > tol) { queda[k] = 1; pila.push([a, k], [k, b]); }
  }
  return P.filter((_, i) => queda[i]);
}
const AB = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
function cifrar(n) { n = n < 0 ? -2 * n - 1 : 2 * n; let s = ""; while (n >= 32) { s += AB[32 | (n & 31)]; n = Math.floor(n / 32); } return s + AB[n]; }

const dentro = ([x, y]) => x > 0 && x < 1 && y > 0 && y < 1;
function recortar(l) {                             // quita los tramos que quedan fuera del mosaico (se repiten en el vecino)
  const r = []; let act = null;
  for (let i = 1; i < l.length; i++) {
    const a = l[i - 1], b = l[i];
    const fuera = (a[0] <= 0 && b[0] <= 0) || (a[0] >= 1 && b[0] >= 1) || (a[1] <= 0 && b[1] <= 0) || (a[1] >= 1 && b[1] >= 1);
    if (fuera) { act = null; continue; }
    if (!act) r.push(act = [a]);
    act.push(b);
  }
  return r;
}

const via = p => /^(motorway|trunk)$/.test(p.class) ? "T" : p.class === "primary" ? "P" : "";
const REGLAS = {
  base: { z: 9, tol: 3, min: 60, capas: ["transportation", "waterway", "water"],
    clase: (c, p) => c === "transportation" ? via(p) : c === "waterway" ? (p.class === "river" ? "R" : "") : p.class === "lake" ? "L" : "" },
  medio: { z: 11, tol: 3, min: 14, capas: ["transportation", "transportation_name", "waterway", "water", "boundary", "place"],
    clase: (c, p) => c === "transportation" ? via(p) || (p.class === "secondary" ? "S" : p.class === "tertiary" ? "C" : "")
      : c === "waterway" ? (p.class === "river" ? "R" : "")
      : c === "water" ? (p.class === "ocean" ? "O" : /lake|river/.test(p.class) ? "L" : "")
      : c === "boundary" && !p.maritime ? (p.admin_level === 2 ? "N" : p.admin_level === 4 ? "D" : p.admin_level <= 8 ? "B" : "") : "" },
  cerca: { z: 13, tol: 3, min: 18, capas: ["transportation", "transportation_name", "waterway"],
    clase: (c, p) => c === "transportation" ? (p.class === "minor" ? "M" : "")
      : c === "waterway" ? (/^(canal|drain|ditch)$/.test(p.class) ? "K" : p.class === "stream" ? "Q" : "") : "" },
};
// Qué nombres se guardan: r = río o quebrada, k = dren o canal, v = vía principal, a = avenida
function rotulo(nivel, capa, p) {
  if (!p.name) return "";
  if (capa === "waterway") return p.class === "river" ? (nivel === "medio" ? "r" : "") : nivel === "cerca" ? "k" : "";
  if (capa === "transportation_name") {
    if (nivel === "medio") return /^(motorway|trunk)$/.test(p.class) && /Panamericana|Interoce|Paita|Evitamiento|Carretera/.test(p.name) ? "v" : "";
    if (nivel === "cerca") return /^(motorway|trunk|primary|secondary|tertiary)$/.test(p.class) && /^(Avenida|Av\.|Vía|Panam|Carretera|Autopista)/.test(p.name) ? "a" : "";
  }
  return "";
}

const X = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z);
const Y = (lat, z) => { const s = Math.sin(lat * Math.PI / 180); return Math.floor((.5 - Math.log((1 + s) / (1 - s)) / 4 / Math.PI) * 2 ** z); };
const LON = u => u * 360 - 180, LAT = v => Math.atan(Math.sinh(Math.PI * (1 - 2 * v))) * 180 / Math.PI;

export async function generar(pedir, aviso = () => {}, radar = "piura") {
  ZONA = ZONAS[radar];
  const tj = JSON.parse(texto.decode(await pedir(ORIGEN + "/planet"))), plantilla = tj.tiles[0];
  const fecha = (plantilla.match(/planet\/(\d{8})/) || [])[1] || "";
  const archivos = {}, lugares = new Map();

  async function nivel(id, lista, celda) {
    const R = REGLAS[id], celdas = {};
    let hechos = 0;
    const cola = lista.slice();
    await Promise.all(Array.from({ length: 10 }, async () => {
      while (cola.length) {
        const [x, y] = cola.pop();
        let b = null;
        for (let i = 0; i < 4 && !b; i++) {
          try { b = await pedir(plantilla.replace("{z}", R.z).replace("{x}", x).replace("{y}", y)); }
          catch (e) { if (i === 3) throw e; await new Promise(ok => setTimeout(ok, 1500 * (i + 1))); }
        }
        const capas = leerMosaico(b, R.capas), f = 2 ** (R.z - celda), cx = Math.floor(x / f), cy = Math.floor(y / f);
        const K = celda ? celdas[cx + "-" + cy] ??= { o: {}, n: {} } : celdas.base ??= { o: {}, n: {} };
        const ox = celda ? cx * f : X(ZONA.oeste, R.z), oy = celda ? cy * f : Y(ZONA.norte, R.z);
        for (const c in capas) for (const { p, lineas } of capas[c]) {
          if (c === "place") {
            if ((ZONA.barrios ? /^(city|town|suburb)$/ : /^(city|town)$/).test(p.class) && p.name) { const q = lineas[0][0]; lugares.set(p.name + p.class, [LON((x + q[0]) / 2 ** R.z), LAT((y + q[1]) / 2 ** R.z), p.class]); }
            continue;
          }
          const t = R.clase(c, p);
          if (t) for (const l0 of lineas) for (const l of t === "L" ? [l0] : recortar(l0)) {
            let P = simplificar(l.map(q => [Math.round((x - ox + q[0]) * Q), Math.round((y - oy + q[1]) * Q)]), R.tol)
              .filter((q, i, a) => !i || q[0] !== a[i - 1][0] || q[1] !== a[i - 1][1]);
            let largo = 0;
            for (let i = 1; i < P.length; i++) largo += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
            if (P.length < 2 || (largo < R.min && !/[TPOND]/.test(t))) continue;
            let a = 0, d = 0, s = "";
            for (const q of P) { s += cifrar(q[0] - a) + cifrar(q[1] - d); a = q[0]; d = q[1]; }
            (K.o[t] ??= []).push(s);
          }
          const tipo = rotulo(id, c, p);
          if (tipo) for (const l of lineas) {
            const q = l[l.length >> 1];
            if (dentro(q)) (K.n[tipo + nombre(p.name)] ??= []).push([l.length, (x + q[0]) / 2 ** R.z, (y + q[1]) / 2 ** R.z]);
          }
        }
        if (++hechos % 100 === 0) aviso(id + ": " + hechos + " de " + lista.length);
      }
    }));
    for (const k in celdas) {
      const { o, n } = celdas[k];
      if (!Object.keys(o).length) continue;
      for (const t in o) o[t] = [...new Set(o[t])].sort().join(".");
      const rot = [];
      for (const t of Object.keys(n).sort()) {     // un nombre puede repetirse, pero no muy cerca de sí mismo
        const sep = id === "medio" ? .0009 : .00008, puestos = [];
        for (const [, u, v] of n[t].sort((a, b) => b[0] - a[0])) {
          if (puestos.length >= 4 || puestos.some(q => Math.hypot(q[0] - u, q[1] - v) < sep)) continue;
          puestos.push([u, v]); rot.push([t[0], t.slice(1), +LAT(v).toFixed(4), +LON(u).toFixed(4)]);
        }
      }
      const [cx, cy] = k === "base" ? [X(ZONA.oeste, R.z), Y(ZONA.norte, R.z)] : k.split("-").map(v => v * 2 ** (R.z - celda));
      archivos[(id === "base" ? "base" : id[0] + "-" + k) + ".json"] = JSON.stringify({ z: R.z, q: Q, x: cx, y: cy, o, n: rot });
    }
  }
  const rejilla = z => {
    const l = [];
    for (let x = X(ZONA.oeste, z); x <= X(ZONA.este, z); x++) for (let y = Y(ZONA.norte, z); y <= Y(ZONA.sur, z); y++) l.push([x, y]);
    return l;
  };
  await nivel("base", rejilla(REGLAS.base.z), 0);
  await nivel("medio", rejilla(REGLAS.medio.z), CELDA_M);
  const cerca = new Map(), z = REGLAS.cerca.z;
  for (const [lon, lat, clase] of lugares.values()) {
    const r = clase === "city" ? 2 : 1;
    if (lon < ZONA.oeste || lon > ZONA.este || lat < ZONA.sur || lat > ZONA.norte) continue;
    if (ZONA.radar && Math.hypot(lat - ZONA.radar[0], (lon - ZONA.radar[1]) * Math.cos(lat * Math.PI / 180)) * 111.2 > ZONA.radar[2]) continue;
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) cerca.set((X(lon, z) + i) + "/" + (Y(lat, z) + j), [X(lon, z) + i, Y(lat, z) + j]);
  }
  await nivel("cerca", [...cerca.values()], ZONA.celdaC || CELDA_C);

  // Control: que siga estando lo importante
  const todo = Object.values(archivos).join("");
  for (const s of ZONA.control)
    if (!todo.includes('"' + s + '"')) throw new Error("Falta «" + s + "» en los datos nuevos: no se cambia el mapa.");
  archivos["indice.json"] = JSON.stringify({ fecha: fecha.replace(/(....)(..)(..)/, "$1-$2-$3"), celdaM: CELDA_M, celdaC: ZONA.celdaC || CELDA_C,
    archivos: Object.keys(archivos).sort() });
  return archivos;
}

// ------------------------------------------------------------ Al ejecutarlo en la PC
if (typeof process !== "undefined" && process.argv && /generar_mapa\.mjs$/.test(process.argv[1] || "")) {
  const fs = await import("node:fs"), radar = process.argv[2] || "piura", destino = "web/mapa" + (radar === "piura" ? "" : "/" + radar);
  if (!ZONAS[radar]) { console.error("No conozco ese radar. Opciones: " + Object.keys(ZONAS).join(", ")); process.exit(1); }
  if (!fs.existsSync("web")) { console.error("Ejecútalo desde la carpeta del repositorio."); process.exit(1); }
  const archivos = await generar(async u => {
    const r = await fetch(u);
    if (!r.ok) throw new Error(r.status + " " + u);
    return new Uint8Array(await r.arrayBuffer());
  }, console.log, radar);
  const peso = o => Object.values(o).reduce((s, t) => s + t.length, 0);
  if (fs.existsSync(destino)) {
    const antes = Object.fromEntries(fs.readdirSync(destino).filter(f => f.endsWith(".json")).map(f => [f, fs.readFileSync(destino + "/" + f, "utf8")]));
    if (peso(archivos) < peso(antes) * .8) { console.error("El mapa nuevo pesa mucho menos que el anterior: no se cambia."); process.exit(1); }
    for (const f in antes) if (!(f in archivos)) fs.unlinkSync(destino + "/" + f);
  }
  fs.mkdirSync(destino, { recursive: true });
  for (const f in archivos) fs.writeFileSync(destino + "/" + f, archivos[f]);
  console.log("Listo: " + Object.keys(archivos).length + " archivos, " + Math.round(peso(archivos) / 1024) + " KB.");
}
