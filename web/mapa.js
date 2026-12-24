/* Mapa propio: ríos, vías, calles, drenes y límites, dibujados sobre las nubes.
   Los datos están en web/mapa/ y los crea generar_mapa.mjs a partir de OpenStreetMap.
   También dibuja la zona que el radar no ve bien y, al final, la lluvia (Lluvia).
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

  // ---------------------------------------------------------------- Zona que el radar no ve bien
  // Sacada de las imágenes de Senamhi ("topografía interceptada" y "región obstruida", ángulo 0.5°, dic 2026).
  // [azimut inicial, [distancia en km desde la que está tapado, cada medio grado]]
  const TAPADO = [[35.5,[154,154]],[42.5,[86,85,132,132]],[45.5,[84,86]],[49.5,[139,138,138,137,135,135,93,90,81,79,80,78,79,74,75,78,76,79,80,78,77,72,66,63,72,65,69,73,73,73,76,77,79,76,76,73,73,71,71,68,68,69,75,76,78,74,74,72,72,69,69,69,76,76,75,69,74,75,72,72,78,80,76,81,83,83,83,83,83,83,84,84,90,89,89,89,88,88,84,98,106,109,113,113,121,120,120,120,121,121,122,117,117,117,122,122,121,121,120,121,125,124,124,124,127,128,130,127,127,127,136,134,137,137,136,136,136,136,137,137,136,135,132,132,136,136,137,136,136,135,135,135,134,130,130,130,135,135,140,140,146,153,157,157]],[123.5,[162,162]],[125.5,[184,183,175,175,175,175,180,180]],[293.5,[8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8]],[332.5,[67,65,66,64,65,66]],[337.5,[67,67,67,67,67,67,68,68,68,68]]];
  const RADAR = { lat: -5.1671, lon: -80.6892, km: 250, grado: 250 / 482 * 214.4 };      // km por grado en la imagen de Senamhi
  const puntoRadar = (az, km) => { const a = az * Math.PI / 180; return [U(RADAR.lon + km * Math.sin(a) / RADAR.grado), V(RADAR.lat + km * Math.cos(a) / RADAR.grado)]; };
  let sombra = null;
  function formasSombra() {
    if (sombra) return sombra;
    sombra = TAPADO.map(([az, d]) => {
      const p = [];
      d.forEach((km, i) => p.push(puntoRadar(az + i * .5, km), puntoRadar(az + i * .5 + .5, km)));
      for (let a = az + d.length * .5; a >= az; a -= .5) p.push(puntoRadar(a, RADAR.km));
      return p;
    });
    const aro = [];
    for (let a = 360; a > 0; a -= 2) aro.push(puntoRadar(a, RADAR.km));
    sombra.push([[U(-86), V(0)], [U(-75), V(0)], [U(-75), V(-10)], [U(-86), V(-10)]], aro);   // fuera del alcance
    return sombra;
  }
  function sombrear(ctx, t, vista) {
    const x0 = vista[0] * t.k + t.x, y0 = vista[1] * t.k + t.y, x1 = vista[2] * t.k + t.x, y1 = vista[3] * t.k + t.y;
    ctx.save();
    ctx.beginPath();
    formasSombra().forEach(p => { p.forEach((q, i) => ctx[i ? "lineTo" : "moveTo"](q[0] * t.k + t.x, q[1] * t.k + t.y)); ctx.closePath(); });
    ctx.fillStyle = "rgba(150,150,157,.09)"; ctx.fill("evenodd");
    ctx.clip("evenodd");
    ctx.beginPath();                               // rayado fijo al mapa, para que no baile al moverlo
    const paso = 8, base = (((t.x + t.y) % paso) + paso) % paso, h = y1 - y0;
    for (let s = Math.floor((x0 + y0) / paso) * paso + base; s < x1 + y1 + paso; s += paso) { ctx.moveTo(s - y0, y0); ctx.lineTo(s - y0 - h, y1); }
    ctx.strokeStyle = "rgba(214,217,225,.2)"; ctx.lineWidth = 1; ctx.stroke();
    ctx.restore();
    ctx.save();                                    // hasta dónde llega el radar
    ctx.beginPath(); formasSombra()[TAPADO.length + 1].forEach((q, i) => ctx[i ? "lineTo" : "moveTo"](q[0] * t.k + t.x, q[1] * t.k + t.y)); ctx.closePath();
    ctx.setLineDash([4, 4]); ctx.strokeStyle = "rgba(214,217,225,.65)"; ctx.lineWidth = 1; ctx.stroke();
    ctx.restore();
  }
  function hayTapado(vista) {                      // ¿se ve algo de esa zona? (para la leyenda de lo que se exporta)
    const p = new Path2D(), x = document.createElement("canvas").getContext("2d"), k = 1e6, n = 24;
    formasSombra().forEach(f => { f.forEach((q, i) => p[i ? "lineTo" : "moveTo"](q[0] * k, q[1] * k)); p.closePath(); });
    let hay = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++)
      if (x.isPointInPath(p, (vista[0] + (vista[2] - vista[0]) * (i + .5) / n) * k, (vista[1] + (vista[3] - vista[1]) * (j + .5) / n) * k, "evenodd")) hay++;
    return hay >= 4;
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
    const velo = .42 * entre(acerc, 1.5, 4);       // de cerca oscurece un poco las nubes, para que se lea el mapa
    if (velo) { ctx.fillStyle = "rgba(11,15,20," + velo + ")"; ctx.fillRect(vista[0] * t.k + t.x, vista[1] * t.k + t.y, (vista[2] - vista[0]) * t.k, (vista[3] - vista[1]) * t.k); }
    sombrear(ctx, t, vista);
    preparar(ctx);
    if (camino(ctx, piezas, ["L"], t, vista, true)) { ctx.globalAlpha = .45; ctx.fillStyle = "#4b87b3"; ctx.fill(); }
    if (acerc >= CERCA && camino(ctx, piezas, ["M"], t, vista)) linea(ctx, "#8a98ab", .8, .16 + .24 * entre(acerc, CERCA, 4.6));
    ctx.restore();
  }

  function sobreLluvia(ctx, t, vista, acerc, ocupado, pantalla) {
    const { piezas, completo } = elegir(vista, acerc), f = entre(acerc, 0, 5);
    const trazo = (clases, ...estilo) => { if (camino(ctx, piezas, clases, t, vista)) linea(ctx, ...estilo); };
    preparar(ctx);
    if (completo) {
      trazo(["B"], "#0b0f14", 2.4, .35, 0, [5, 4]);          // los filos oscuros dejan leer el mapa sobre nubes blancas
      trazo(["B"], "#c7b9ff", 1.1, .6, 0, [5, 4]);
      trazo(["D"], "#c3ccd8", 1.2, .85, 1.8);
      trazo(["R"], "#8cc4ec", 1 + 1.1 * f, .7);
      if (acerc >= CERCA) trazo(["K", "Q"], "#5fd0ff", .6 + 1.3 * entre(acerc, CERCA, 5), .3 + .65 * entre(acerc, CERCA, 4.6), 1.4);
      if (acerc >= 2) trazo(["C"], "#dfe5ec", .5 + .8 * f, .2 + .35 * entre(acerc, 2, 4.5));
      trazo(["S"], "#f2f4f7", .7 + 1.4 * f, .4 + .4 * f, acerc > 3 ? 1.2 : 0);
      trazo(["P"], "#f0e2c4", .9 + 1.7 * f, .8, 1.2);
      trazo(["T"], "#f0e2c4", 1.3 + 1.9 * f, .8, 1.3);
      trazo(["N", "O"], "#ffffff", 1.7, .95, 2.4);
    } else {
      trazo(["R"], "#8cc4ec", .7, .3);
      trazo(["P"], "#f0e2c4", .8, .3);
      trazo(["T"], "#f0e2c4", 1.3, .7, 1.2);
    }
    rotular(ctx, (completo ? piezas : []).concat(AVISO), t, vista, acerc, ocupado || [], pantalla || vista);
    ctx.restore();
  }

  // Nombres de ríos, vías, avenidas y drenes: solo los que caben sin pisarse
  const AVISO = { o: {}, n: [[-5.42, -78.93], [-4.5, -79.02], [-5.12, -79.18], [-4.72, -79.55], [-5.6, -79.2], [-4.26, -82.03]].map(q => ({ t: "s", s: "Radar tapado", u: U(q[1]), v: V(q[0]) })) };
  const TIPOS = { s: [0, "#c3c6cf", "italic 600 "], r: [MEDIO, "#a8e6ff", "italic 600 "], v: [1.8, "#ffe9b8", "600 "], a: [3.9, "#ffe9b8", "600 "], k: [4.1, "#a8e6ff", "italic 600 "] };
  function rotular(ctx, piezas, t, vista, acerc, ocupado, pantalla) {
    const cajas = ocupado.slice(), puestos = [];
    const borde = [pantalla[0] * t.k + t.x, pantalla[1] * t.k + t.y, pantalla[2] * t.k + t.x, pantalla[3] * t.k + t.y];
    ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.globalAlpha = 1; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(8,12,18,.9)";
    const desde = q => q.t === "r" && !/^Río/.test(q.s) ? 2.8 : TIPOS[q.t][0];
    ["s", "r", "v", "a", "k"].forEach(tipo => {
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
    Lluvia.conectar(map);
    agregar("mapaBajo", 355, bajoLluvia);
    agregar("mapaAlto", 640, (ctx, t, vista, acerc, o) => {
      const c = elegir(vista, acerc).completo;
      if (c !== ocultas) { ocultas = c; setTimeout(() => viejas.forEach(([l, op]) => l.setStyle({ opacity: c ? 0 : op }))); }
      sobreLluvia(ctx, t, vista, acerc, cajasCiudades().map(q => [q[0] - o.x, q[1] - o.y, q[2] - o.x, q[3] - o.y]),
        (b => [(b.min.x + 2) / t.k, (b.min.y + 2) / t.k, (b.max.x - 2) / t.k, (b.max.y - 16) / t.k])(map.getPixelBounds()));
    });
    const alZoom = () => { map.getPane("lluvia").style.opacity = opacidadLluvia(map.getZoom() - map.getMinZoom()); };
    map.on("zoomend resize", alZoom); alZoom();
    const firma = L.control({ position: "bottomright" });
    firma.onAdd = () => { const d = L.DomUtil.create("div", "credito"); d.innerHTML = CREDITO; L.DomEvent.disableClickPropagation(d); return d; };
    firma.addTo(map);
  }
  const opacidadLluvia = acerc => 1 - .32 * entre(acerc, 1.5, 4);     // de cerca, la lluvia deja ver el mapa
  function muestraSombra(ctx, w, h) {              // cuadrito para la leyenda
    ctx.fillStyle = "#0e121a"; ctx.fillRect(0, 0, w, h); ctx.fillStyle = "rgba(140,140,146,.2)"; ctx.fillRect(0, 0, w, h);
    ctx.beginPath(); for (let s = 0; s < w + h; s += 7) { ctx.moveTo(s, 0); ctx.lineTo(s - h, h); }
    ctx.strokeStyle = "rgba(215,218,226,.5)"; ctx.lineWidth = 1; ctx.stroke();
  }
  const cargar = (vista, acerc) => inicio.then(() => Promise.all(necesarios(vista, acerc).map(traer)));
  return { Capa, muestraSombra, hayTapado, crear, cargar, bajoLluvia, sobreLluvia, opacidadLluvia, U, V, detallado: (vista, acerc) => elegir(vista, acerc).completo, fecha: () => indice && indice.fecha };
})();

/* Lluvia del radar, dibujada como formas (igual que las vías), no como imagen: se ve nítida con cualquier
   acercamiento y el borde mide siempre lo mismo. Las formas salen de la imagen del radar, que trae un color por
   intensidad; se calculan una vez por cuadro y se guardan. Se ven los cuadritos del radar, con las esquinas apenas redondeadas.
   También es el único lugar donde se eligen los colores de la lluvia en la página: la leyenda, la imagen,
   el video y el GIF los toman de CLASES. ORIGEN son los colores con que pinta procesar_cuadro.py. */
window.Lluvia = (function () {
  "use strict";
  const ORIGEN = [[140, 230, 60], [255, 224, 0], [255, 140, 0], [232, 30, 40], [255, 50, 210]];
  const CLASES = [
    { nombre: "Llovizna", rango: "12–20 dBZ", color: [140, 230, 60] },
    { nombre: "Ligera", rango: "20–30 dBZ", color: [255, 224, 0] },
    { nombre: "Moderada", rango: "30–40 dBZ", color: [255, 140, 0] },
    { nombre: "Fuerte", rango: "40–50 dBZ", color: [232, 30, 40] },
    { nombre: "Muy fuerte", rango: "más de 50 dBZ", color: [255, 50, 210] }
  ];
  const BORDE = "rgba(5,5,8,.9)";
  const css = k => "rgb(" + k.color.join(",") + ")";

  // ---------------------------------------------------------------- De la imagen a las formas
  const conocidos = new Map();                     // color de un píxel -> clase (0 = seco)
  function claseDe(c) {
    let k = conocidos.get(c);
    if (k !== undefined) return k;
    const p = [c & 255, c >> 8 & 255, c >> 16 & 255], b = Math.max(...p);
    k = 0;
    if ((c >>> 24) >= 128 && b > 110) {            // el tono más parecido: sirve también con imágenes de bordes mezclados
      let m = Infinity;
      ORIGEN.forEach((o, i) => { const t = Math.max(...o), d = o.reduce((a, v, j) => a + (v / t - p[j] / b) ** 2, 0); if (d < m) { m = d; k = i + 1; } });
    }
    if (conocidos.size > 5000) conocidos.clear();
    conocidos.set(c, k);
    return k;
  }
  const FRANJA = 64;                               // filas que se leen por vez
  let hoja = null;
  // Va por partes: cada "yield" es un punto donde se puede soltar la pantalla y seguir después
  function* trazar(im) {                           // -> { n, al, capas: un Path2D por intensidad }
    const n = im.naturalWidth, al = im.naturalHeight, A = n + 2, z = new Uint8Array(A * (al + 2));
    if (!hoja) hoja = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    let x0 = n, x1 = -1, y0 = al, y1 = -1, tope = 0, antes = 0, k = 0;
    for (let base = 0; base < al; base += FRANJA) {
      if (hoja.canvas.width !== n) { hoja.canvas.width = n; hoja.canvas.height = FRANJA; }
      hoja.clearRect(0, 0, n, FRANJA); hoja.drawImage(im, 0, -base);
      const px = new Uint32Array(hoja.getImageData(0, 0, n, FRANJA).data.buffer), filas = Math.min(FRANJA, al - base);
      for (let y = base, q = 0; y < base + filas; y++) for (let x = 0; x < n; x++, q++) {
        const c = px[q];
        if (!c) continue;
        if (c !== antes) { antes = c; k = claseDe(c); }
        if (!k) continue;
        z[(y + 1) * A + x + 1] = k;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (k > tope) tope = k;
      }
      yield;
    }
    const capas = [];
    for (let v = 1; v <= tope; v++) capas.push(yield* contorno(z, A, v, x0 + 1, y0 + 1, x1 + 1, y1 + 1));
    return { n, al, capas };
  }
  // Recorre el borde de todo lo que tenga intensidad v o más. Cada esquina guarda por dónde sigue el borde:
  // 1 derecha, 2 abajo, 4 izquierda, 8 arriba (la lluvia queda siempre a la derecha).
  function* contorno(z, A, v, x0, y0, x1, y1) {
    const sale = new Uint8Array(z.length), forma = new Path2D(), paso = [1, A, -1, -A];
    for (let y = y0; y <= y1; y++) {
      for (let q = y * A + x0, f = y * A + x1; q <= f; q++) {
        if (z[q] < v) continue;
        if (z[q - A] < v) sale[q] |= 1;
        if (z[q + 1] < v) sale[q + 1] |= 2;
        if (z[q + A] < v) sale[q + A + 1] |= 4;
        if (z[q - 1] < v) sale[q + A] |= 8;
      }
      if (y % 32 === 0) yield;
    }
    for (let y = y0; y <= y1 + 1; y++) for (let s = y * A + x0, f = y * A + x1 + 1; s <= f; s++) while (sale[s]) {
      const xs = [], ys = [];
      let q = s, d = 0;
      while (!(sale[q] >> d & 1)) d++;
      do {
        sale[q] &= ~(1 << d); xs.push(q % A - 1); ys.push((q / A | 0) - 1); q += paso[d];
        for (const g of [1, 0, 3, 2]) if (sale[q] >> ((d + g) & 3) & 1) { d = (d + g) & 3; break; }
      } while (q !== s || (sale[s] >> d & 1));
      redondear(forma, xs, ys);
      if (xs.length > 60) yield;
    }
    return forma;
  }
  // Deja los cuadritos del radar tal cual y solo les redondea un poco las esquinas
  const ESQUINA = .7;                              // radio, en píxeles del radar (un cuadrito mide unos 3)
  function redondear(forma, xs, ys) {
    const n = xs.length, ex = [], ey = [];
    for (let j = 0; j < n; j++) {                  // solo las esquinas: los tramos rectos no cuentan
      const a = j ? j - 1 : n - 1, b = j + 1 < n ? j + 1 : 0;
      if (xs[b] - xs[j] !== xs[j] - xs[a] || ys[b] - ys[j] !== ys[j] - ys[a]) { ex.push(xs[j]); ey.push(ys[j]); }
    }
    const m = ex.length;
    for (let j = 0; j < m; j++) {
      const a = j ? j - 1 : m - 1, b = j + 1 < m ? j + 1 : 0;
      const da = Math.abs(ex[a] - ex[j]) + Math.abs(ey[a] - ey[j]), db = Math.abs(ex[b] - ex[j]) + Math.abs(ey[b] - ey[j]);
      const r = Math.min(ESQUINA, da / 2, db / 2);
      forma[j ? "lineTo" : "moveTo"](ex[j] + (ex[a] - ex[j]) / da * r, ey[j] + (ey[a] - ey[j]) / da * r);
      forma.quadraticCurveTo(ex[j], ey[j], ex[j] + (ex[b] - ex[j]) / db * r, ey[j] + (ey[b] - ey[j]) / db * r);
    }
    forma.closePath();
  }
  const listas = new Map();                        // dirección de la imagen -> formas
  function guardar(im, f) {
    if (listas.size >= 120) listas.delete(listas.keys().next().value);
    listas.set(im.src, f);
    return f;
  }
  function formas(im) {                            // de una vez: para lo que se exporta
    const f = listas.get(im.src);
    if (f) return f;
    const g = trazar(im);
    let p; do p = g.next(); while (!p.done);
    return guardar(im, p.value);
  }
  async function formasDeAPocos(im) {              // en la página: cada 4 ms suelta la pantalla
    const g = trazar(im);
    for (;;) {
      const fin = performance.now() + 4;
      let p; do p = g.next(); while (!p.done && performance.now() < fin);
      if (p.done) return guardar(im, p.value);
      await new Promise(r => setTimeout(r, 0));
    }
  }

  // ---------------------------------------------------------------- Dibujo
  let aparte = null;
  // Dibuja la lluvia (imagen o formas ya listas) en el rectángulo (x, y, w, h) de ctx
  function dibujar(ctx, im, x, y, w, h) {
    const f = im.capas ? im : formas(im), alfa = ctx.globalAlpha;
    if (!f.capas.length) return;
    if (alfa < 1) {                                // transparente: se arma aparte, para que no se sumen los colores
      if (!aparte) aparte = document.createElement("canvas").getContext("2d");
      const c = ctx.canvas;
      aparte.canvas.width = c.width; aparte.canvas.height = c.height;
      aparte.setTransform(ctx.getTransform());
      dibujar(aparte, f, x, y, w, h);
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(aparte.canvas, 0, 0); ctx.restore();
      return;
    }
    const e = w / f.n;                             // píxeles de pantalla por píxel del radar
    ctx.save();
    ctx.translate(x, y); ctx.scale(e, h / f.al);
    f.capas.forEach((c, i) => { ctx.fillStyle = css(CLASES[i]); ctx.fill(c); });
    ctx.lineJoin = "round"; ctx.strokeStyle = BORDE; ctx.lineWidth = Math.min(1, .45 + .2 * e) / e;
    ctx.stroke(f.capas[0]);
    ctx.restore();
  }

  // En la página: ocupa el lugar de la capa de radar de index.html, que sigue mandando qué imagen toca
  const mapas = new Map();
  function conectar(map) {
    map.createPane("lluvia").style.zIndex = 361;
    map.getPane("radar").style.display = "none";       // la capa original queda solo como fuente de la imagen
    const e = { f: null, capa: null };
    e.lienzo = new Mapa.Capa(R => {
      if (!e.f || !e.capa || !map.hasLayer(e.capa)) return;
      const b = e.capa.getBounds(), p = map.latLngToLayerPoint(b.getNorthWest()), q = map.latLngToLayerPoint(b.getSouthEast());
      R._ctx.globalAlpha = e.capa.options.opacity;
      dibujar(R._ctx, e.f, p.x, p.y, q.x - p.x, q.y - p.y);
      R._ctx.globalAlpha = 1;
    }, { pane: "lluvia", renderer: L.canvas({ pane: "lluvia", padding: .1 }), interactive: false }).addTo(map);
    mapas.set(map, e);
  }
  function reemplazar(map, capa) {
    const e = mapas.get(map);
    e.capa = capa;
    const redibujar = () => { if (map.getSize().x > 20) e.lienzo.redraw(); };
    capa.setUrl = u => {
      capa._url = u;
      const listo = f => { if (capa._url === u) { e.f = f; redibujar(); } };
      const src = new URL(u, location.href).href;
      if (listas.has(src)) { listo(listas.get(src)); return capa; }      // ya calculada: no se vuelve a abrir la imagen
      const im = new Image();
      im.src = u;
      im.decode().then(() => { if (capa._url === u) return formasDeAPocos(im).then(listo); }).catch(() => { /* no llegó: queda la anterior */ });
      return capa;
    };
    capa.setOpacity = o => { if (capa.options.opacity !== o) { capa.options.opacity = o; redibujar(); } return capa; };
    capa.on("add remove", redibujar);
  }
  return { CLASES, css, conectar, reemplazar, dibujar };
})();
