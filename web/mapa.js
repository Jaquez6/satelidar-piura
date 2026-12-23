/* Mapa propio: ríos, vías, calles, drenes y límites, dibujados sobre las nubes.
   Los datos están en web/mapa/ y los crea generar_mapa.mjs a partir de OpenStreetMap.
   Lo usan el mapa de la página y el GIF. "acerc" = niveles de zoom desde el mapa completo. */
window.Mapa = (function () {
  "use strict";
  const MEDIO = 1.3, CERCA = 3.2;                  // desde qué acercamiento aparece cada nivel
  const RUTA = "mapa/";
  const CREDITO = '© <a href="https://openmaptiles.org" target="_blank" rel="noopener">OpenMapTiles</a> © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
  const archivos = new Map(), avisar = new Set();  // nombre -> datos (null mientras llega)
  let indice = null;

  // ---------------------------------------------------------------- Datos
  const AB = {};
  [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"].forEach((c, i) => { AB[c] = i; });
  function descifrar(j) {                          // deja las coordenadas de 0 a 1 (Mercator de todo el mundo)
    const esc = 1 / (j.q * 2 ** j.z), o = {};
    for (const t in j.o) o[t] = j.o[t].split(".").map(s => {
      const p = [], b = [9, 9, -9, -9];
      let v = 0, m = 1, x = j.x * j.q, y = j.y * j.q, par = false;
      for (let i = 0; i < s.length; i++) {
        const d = AB[s[i]]; v += (d & 31) * m; m *= 32;
        if (d >= 32) continue;
        const n = v & 1 ? -(v + 1) / 2 : v / 2; v = 0; m = 1;
        if (par) {
          y += n; const u = x * esc, w = y * esc; p.push(u, w);
          if (u < b[0]) b[0] = u; if (w < b[1]) b[1] = w; if (u > b[2]) b[2] = u; if (w > b[3]) b[3] = w;
        } else x += n;
        par = !par;
      }
      return { p, b };
    });
    return { o, n: (j.n || []).map(q => ({ t: q[0], s: q[1], u: U(q[3]), v: V(q[2]) })) };
  }
  const U = lon => (lon + 180) / 360;
  const V = lat => .5 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / 2 / Math.PI;

  const esperas = new Map();
  function traer(nombre) {
    if (!esperas.has(nombre)) {
      archivos.set(nombre, null);
      esperas.set(nombre, fetch(RUTA + nombre).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(j => { archivos.set(nombre, descifrar(j)); avisar.forEach(f => f()); })
        .catch(() => { setTimeout(() => esperas.delete(nombre), 20000); }));      // sin red: se reintenta luego
    }
    return esperas.get(nombre);
  }
  const inicio = fetch(RUTA + "indice.json").then(r => r.json()).then(j => { indice = j; j.hay = new Set(j.archivos); return traer("base.json"); })
    .catch(() => { /* sin mapa propio la página funciona igual */ });

  function celdas(letra, vista) {                  // archivos de un nivel que tocan lo que se ve
    if (!indice) return [];
    const n = 2 ** (letra === "m" ? indice.celdaM : indice.celdaC), r = [];
    for (let x = Math.floor(vista[0] * n); x <= Math.floor(vista[2] * n); x++)
      for (let y = Math.floor(vista[1] * n); y <= Math.floor(vista[3] * n); y++) {
        const f = letra + "-" + x + "-" + y + ".json";
        if (indice.hay.has(f)) r.push(f);
      }
    return r;
  }
  function necesarios(vista, acerc) {
    return (acerc >= MEDIO ? celdas("m", vista) : ["base.json"]).concat(acerc >= CERCA ? celdas("c", vista) : []);
  }
  // Datos por usar. Mientras llega el nivel medio, sigue el general.
  function elegir(vista, acerc) {
    const medio = acerc >= MEDIO ? celdas("m", vista) : [];
    medio.forEach(traer);
    const completo = medio.length > 0 && medio.every(f => archivos.get(f));
    const cerca = acerc >= CERCA ? celdas("c", vista) : [];
    cerca.forEach(traer);
    return { completo, piezas: (completo ? medio : ["base.json"]).concat(cerca).map(f => archivos.get(f)).filter(Boolean) };
  }

  // ---------------------------------------------------------------- Dibujo
  const entre = (v, a, b) => Math.max(0, Math.min(1, (v - a) / (b - a)));
  // t = { k, x, y }: píxel = coordenada * k + x (o y). vista = [oeste, norte, este, sur] en 0..1
  function camino(ctx, piezas, clases, t, vista, cerrar) {
    let hay = false;
    ctx.beginPath();
    piezas.forEach(d => clases.forEach(c => (d.o[c] || []).forEach(({ p, b }) => {
      if (b[2] < vista[0] || b[0] > vista[2] || b[3] < vista[1] || b[1] > vista[3]) return;
      hay = true;
      ctx.moveTo(p[0] * t.k + t.x, p[1] * t.k + t.y);
      for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i] * t.k + t.x, p[i + 1] * t.k + t.y);
      if (cerrar) ctx.closePath();
    })));
    return hay;
  }
  function linea(ctx, color, ancho, alfa, borde, guion) {
    if (borde) { ctx.globalAlpha = alfa * .7; ctx.strokeStyle = "#0b0f14"; ctx.lineWidth = ancho + borde; ctx.stroke(); }
    ctx.globalAlpha = alfa; ctx.strokeStyle = color; ctx.lineWidth = ancho;
    if (guion) ctx.setLineDash(guion);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  function preparar(ctx) { ctx.save(); ctx.lineJoin = ctx.lineCap = "round"; }

  function bajoLluvia(ctx, t, vista, acerc) {      // calles y lagunas: la lluvia va encima
    const { piezas } = elegir(vista, acerc);
    preparar(ctx);
    if (camino(ctx, piezas, ["L"], t, vista, true)) { ctx.globalAlpha = .45; ctx.fillStyle = "#4b87b3"; ctx.fill(); }
    if (acerc >= CERCA && camino(ctx, piezas, ["M"], t, vista)) linea(ctx, "#8a98ab", .8, .16 + .24 * entre(acerc, CERCA, 4.6));
    ctx.restore();
  }

  function sobreLluvia(ctx, t, vista, acerc, ocupado) {
    const { piezas, completo } = elegir(vista, acerc), f = entre(acerc, 0, 5);
    const trazo = (clases, ...estilo) => { if (camino(ctx, piezas, clases, t, vista)) linea(ctx, ...estilo); };
    preparar(ctx);
    if (completo) {
      trazo(["B"], "#c7b9ff", 1.1, .45, 0, [5, 4]);
      trazo(["D"], "#8d99a8", 1, .7);
      trazo(["R"], "#8cc4ec", 1 + 1.1 * f, .7);
      if (acerc >= CERCA) trazo(["K", "Q"], "#5fd0ff", .6 + 1.3 * entre(acerc, CERCA, 5), .3 + .65 * entre(acerc, CERCA, 4.6), 1.4);
      if (acerc >= 2) trazo(["C"], "#dfe5ec", .5 + .8 * f, .2 + .35 * entre(acerc, 2, 4.5));
      trazo(["S"], "#f2f4f7", .7 + 1.4 * f, .4 + .4 * f, acerc > 3 ? 1.2 : 0);
      trazo(["P"], "#f0e2c4", .9 + 1.7 * f, .8, 1.2);
      trazo(["T"], "#f0e2c4", 1.3 + 1.9 * f, .8, 1.3);
      trazo(["N", "O"], "#e6edf5", 1.4, .8);
    } else {
      trazo(["R"], "#8cc4ec", .7, .3);
      trazo(["P"], "#f0e2c4", .8, .3);
      trazo(["T"], "#f0e2c4", 1.3, .7, 1.2);
    }
    if (completo) rotular(ctx, piezas, t, vista, acerc, ocupado || []);
    ctx.restore();
  }

  // Nombres de ríos, vías, avenidas y drenes: solo los que caben sin pisarse
  const TIPOS = { r: [MEDIO, "#a8e6ff", "italic 600 "], v: [1.8, "#ffe9b8", "600 "], a: [3.9, "#ffe9b8", "600 "], k: [4.1, "#a8e6ff", "italic 600 "] };
  function rotular(ctx, piezas, t, vista, acerc, ocupado) {
    const cajas = ocupado.slice(), puestos = [];
    const borde = [vista[0] * t.k + t.x, vista[1] * t.k + t.y, vista[2] * t.k + t.x, vista[3] * t.k + t.y];
    ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.globalAlpha = 1; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(8,12,18,.9)";
    const desde = q => q.t === "r" && !/^Río/.test(q.s) ? 2.8 : TIPOS[q.t][0];
    ["r", "v", "a", "k"].forEach(tipo => {
      ctx.font = TIPOS[tipo][2] + "10.5px system-ui, sans-serif"; ctx.fillStyle = TIPOS[tipo][1];
      piezas.forEach(d => d.n.forEach(q => {
        if (q.t !== tipo || q.s.length > 34 || acerc < desde(q) || q.u < vista[0] || q.u > vista[2] || q.v < vista[1] || q.v > vista[3]) return;
        const x = q.u * t.k + t.x, y = q.v * t.k + t.y, w = ctx.measureText(q.s).width / 2 + 5, c = [x - w, y - 9, x + w, y + 9];
        if (c[0] < borde[0] || c[2] > borde[2] || c[1] < borde[1] || c[3] > borde[3]) return;      // no cortar nombres
        if (cajas.some(o => c[0] < o[2] && c[2] > o[0] && c[1] < o[3] && c[3] > o[1])) return;
        if (puestos.some(o => o[0] === q.s && Math.hypot(o[1] - x, o[2] - y) < 260)) return;
        cajas.push(c); puestos.push([q.s, x, y]);
        ctx.strokeText(q.s, x, y); ctx.fillText(q.s, x, y);
      }));
    });
  }

  // ---------------------------------------------------------------- En la página
  const Capa = L.Path.extend({                     // una sola pieza que dibuja todo lo visible
    initialize(dibujar, opciones) { L.setOptions(this, opciones); this.dibujar = dibujar; },
    _project() { this._pxBounds = L.bounds([-1e8, -1e8], [1e8, 1e8]); },
    _update() { this._updatePath(); },
    _updatePath() { const R = this._renderer; if (R._drawing) this.dibujar(R); },
    _containsPoint() { return false; }
  });
  function crear(map, cajasCiudades) {
    const viejas = [];                             // fronteras simples de index.html: de cerca las reemplaza el mapa propio
    map.eachLayer(l => { if (l instanceof L.Polyline && !(l instanceof L.Polygon) && l.options.pane === "lineas") viejas.push([l, l.options.opacity]); });
    let ocultas = false;
    const agregar = (nombre, z, hacer) => {
      map.createPane(nombre).style.zIndex = z;
      const capa = new Capa(R => {
        const k = 256 * 2 ** map.getZoom(), o = map.getPixelOrigin(), b = R._bounds;
        const t = { k, x: -o.x, y: -o.y }, vista = [(b.min.x + o.x) / k, (b.min.y + o.y) / k, (b.max.x + o.x) / k, (b.max.y + o.y) / k];
        hacer(R._ctx, t, vista, map.getZoom() - map.getMinZoom(), o);
      }, { pane: nombre, renderer: L.canvas({ pane: nombre, padding: .1 }), interactive: false }).addTo(map);
      avisar.add(() => { if (map.getSize().x > 20) capa.redraw(); });
      return capa;
    };
    agregar("mapaBajo", 355, bajoLluvia);
    agregar("mapaAlto", 640, (ctx, t, vista, acerc, o) => {
      const c = elegir(vista, acerc).completo;
      if (c !== ocultas) { ocultas = c; setTimeout(() => viejas.forEach(([l, op]) => l.setStyle({ opacity: c ? 0 : op }))); }
      sobreLluvia(ctx, t, vista, acerc, cajasCiudades().map(q => [q[0] - o.x, q[1] - o.y, q[2] - o.x, q[3] - o.y]));
    });
    const alZoom = () => { map.getPane("radar").style.opacity = opacidadLluvia(map.getZoom() - map.getMinZoom()); };
    map.on("zoomend resize", alZoom); alZoom();
    const firma = L.control({ position: "bottomright" });
    firma.onAdd = () => { const d = L.DomUtil.create("div", "credito"); d.innerHTML = CREDITO; L.DomEvent.disableClickPropagation(d); return d; };
    firma.addTo(map);
  }
  const opacidadLluvia = acerc => 1 - .32 * entre(acerc, 1.5, 4);     // de cerca, la lluvia deja ver el mapa
  const cargar = (vista, acerc) => inicio.then(() => Promise.all(necesarios(vista, acerc).map(traer)));
  return { crear, cargar, bajoLluvia, sobreLluvia, opacidadLluvia, U, V, detallado: (vista, acerc) => elegir(vista, acerc).completo, fecha: () => indice && indice.fecha };
})();
