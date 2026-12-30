/* Mapa propio: ríos, vías, calles, drenes y límites, dibujados sobre las nubes.
   Los datos están en web/mapa/ y los crea generar_mapa.mjs a partir de OpenStreetMap.
   También dibuja la zona que el radar no ve bien y, al final, la lluvia (Lluvia).
   Lo usan el mapa de la página y el GIF. "acerc" = niveles de zoom desde el mapa completo. */
window.Mapa = (function () {
  "use strict";
  const MEDIO = 1.3, CERCA = 3.2;                  // desde qué acercamiento aparece cada nivel
  const RUTA = window.RADAR.mapa;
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
      esperas.set(nombre, Red.pedir(RUTA + nombre, null, 40000).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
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
  const { tapado: TAPADO } = window.RADAR, R0 = window.RADAR;             // sus datos están en radares/
  const puntoRadar = (az, km) => { const a = az * Math.PI / 180; return [U(R0.lon + km * Math.sin(a) / R0.gradoLon), V(R0.lat + km * Math.cos(a) / R0.gradoLat)]; };
  // El radar que reemplaza al de Senamhi (RADAR.respaldo): lo de afuera de su alcance va oscuro, sin rayado
  let conRespaldo = false, aroRespaldo = null;
  function sombrearRespaldo(ctx, t) {
    const r = R0.respaldo, [o, n, e, s] = R0.fuera, ir = (q, i) => ctx[i ? "lineTo" : "moveTo"](q[0] * t.k + t.x, q[1] * t.k + t.y);
    if (!aroRespaldo) {
      aroRespaldo = [];
      for (let a = 0; a < 360; a += 2) aroRespaldo.push([U(r.lon + r.km * Math.sin(a * Math.PI / 180) / r.gradoLon), V(r.lat + r.km * Math.cos(a * Math.PI / 180) / r.gradoLat)]);
    }
    ctx.save();
    ctx.beginPath(); [[U(o), V(n)], [U(e), V(n)], [U(e), V(s)], [U(o), V(s)]].forEach(ir); ctx.closePath(); aroRespaldo.forEach(ir); ctx.closePath();
    ctx.fillStyle = "rgba(11,15,20,.5)"; ctx.fill("evenodd");
    ctx.beginPath(); aroRespaldo.forEach(ir); ctx.closePath();
    ctx.setLineDash([5, 5]); ctx.strokeStyle = "rgba(255,255,255,.75)"; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.restore();
  }
  const esRespaldo = solo => !!R0.respaldo && (solo ? !!solo.respaldo : conRespaldo);
  let sombra = null;
  function formasSombra() {
    if (sombra) return sombra;
    sombra = TAPADO.map(([az, d]) => {
      const p = [];
      d.forEach((km, i) => p.push(puntoRadar(az + i * .5, km), puntoRadar(az + i * .5 + .5, km)));
      for (let a = az + d.length * .5; a >= az; a -= .5) p.push(puntoRadar(a, R0.km));
      return p;
    });
    const aro = [];
    for (let a = 360; a > 0; a -= 2) aro.push(puntoRadar(a, R0.km));
    const [o, n, e, s] = R0.fuera;
    sombra.push([[U(o), V(n)], [U(e), V(n)], [U(e), V(s)], [U(o), V(s)]], aro);   // fuera del alcance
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

  // solo: { radar: false } deja el mapa sin lo propio del radar (zona tapada y alcance), para exportar un momento que solo tiene nubes.
  // { respaldo: true }: la lluvia es del otro radar
  function bajoLluvia(ctx, t, vista, acerc, solo) {      // vías, calles y lagunas: la lluvia va encima
    const { piezas, completo } = elegir(vista, acerc);
    const velo = .42 * entre(acerc, 1.5, 4);       // de cerca oscurece un poco las nubes, para que se lea el mapa
    if (velo) { ctx.fillStyle = "rgba(11,15,20," + velo + ")"; ctx.fillRect(vista[0] * t.k + t.x, vista[1] * t.k + t.y, (vista[2] - vista[0]) * t.k, (vista[3] - vista[1]) * t.k); }
    if (esRespaldo(solo)) sombrearRespaldo(ctx, t); else if (!solo || solo.radar !== false) sombrear(ctx, t, vista);
    preparar(ctx);
    if (camino(ctx, piezas, ["L"], t, vista, true)) { ctx.globalAlpha = .45; ctx.fillStyle = "#4b87b3"; ctx.fill(); }
    if (completo) {                                // en el mapa completo no van: ensucian y no ayudan a ubicarse
      const g = entre(acerc, CERCA, 4.6), via = (clases, ancho, alfa, borde) => { if (camino(ctx, piezas, clases, t, vista)) linea(ctx, "#dde3ea", ancho, alfa, borde); };
      if (acerc >= CERCA) {
        via(["M"], .7, .08 + .1 * g, 0);
        via(["C"], .8, .14 + .2 * g, 0);
        via(["S"], .9 + .3 * g, .25 + .3 * g, .8);
      }
      via(["T", "P"], .9 + .7 * entre(acerc, MEDIO, 5) + .6 * g, .5 + .45 * g, .9);
    }
    ctx.restore();
  }

  function sobreLluvia(ctx, t, vista, acerc, ocupado, pantalla, solo) {
    const { piezas, completo } = elegir(vista, acerc), f = entre(acerc, 0, 5);
    const trazo = (clases, ...estilo) => { if (camino(ctx, piezas, clases, t, vista)) linea(ctx, ...estilo); };
    preparar(ctx);
    if (completo) {
      trazo(["B"], "#0b0f14", 2.4, .35, 0, [5, 4]);          // los filos oscuros dejan leer el mapa sobre nubes blancas
      trazo(["B"], "#c7b9ff", 1.1, .6, 0, [5, 4]);
      trazo(["D"], "#c3ccd8", 1.2, .85, 1.8);
      trazo(["R"], "#8cc4ec", 1 + 1.1 * f, .7);
      if (acerc >= CERCA) trazo(["K", "Q"], "#5fd0ff", .6 + 1.3 * entre(acerc, CERCA, 5), .3 + .65 * entre(acerc, CERCA, 4.6), 1.4);
      trazo(["N", "O"], "#ffffff", 1.7, .95, 2.4);
    } else trazo(["R"], "#8cc4ec", .7, .3);
    rotular(ctx, (completo ? piezas : []).concat(esRespaldo(solo) || solo && solo.radar === false ? [] : AVISO), t, vista, acerc, ocupado || [], pantalla || vista);
    ctx.restore();
  }

  // Nombres de ríos, vías, avenidas y drenes: solo los que caben sin pisarse
  const AVISO = { o: {}, n: R0.avisos.map(q => ({ t: "s", s: "Radar tapado", u: U(q[1]), v: V(q[0]) })) };
  const TIPOS = { s: [0, "#c3c6cf", "italic 600 "], r: [MEDIO, "#a8e6ff", "italic 600 "], v: [CERCA, "#dde3ea", "500 "], a: [4.3, "#dde3ea", "500 "], k: [4.1, "#a8e6ff", "italic 600 "] };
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
    agregar("mapaBajo", 355, (ctx, t, vista, acerc) => bajoLluvia(ctx, t, vista, acerc));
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
  const repintar = () => avisar.forEach(f => f());
  return { Capa, repintar, ponerRespaldo: si => { if (si !== conRespaldo) { conRespaldo = si; repintar(); } }, muestraSombra, hayTapado, crear, cargar, bajoLluvia, sobreLluvia, opacidadLluvia, U, V, detallado: (vista, acerc) => elegir(vista, acerc).completo, fecha: () => indice && indice.fecha };
})();

/* Lluvia del radar: los mismos puntos de Senamhi, sin engordar ni suavizar, con un contorno sutil. Los colores ya vienen en la imagen
   (TONOS, en procesar_cuadro.py: uno por nivel). CLASES son las cinco categorías de la leyenda, que usan la
   página, la imagen, el video y el GIF; si cambia un color, hay que cambiarlo en los dos sitios. */
window.Lluvia = (function () {
  "use strict";
  const CLASES = [
    { nombre: "Llovizna", rango: "12–20 dBZ", color: [140, 230, 60] },
    { nombre: "Ligera", rango: "20–30 dBZ", color: [255, 224, 0] },
    { nombre: "Moderada", rango: "30–40 dBZ", color: [255, 140, 0] },
    { nombre: "Fuerte", rango: "40–50 dBZ", color: [232, 30, 40] },
    { nombre: "Muy fuerte", rango: "más de 50 dBZ", color: [255, 50, 210] }
  ];
  const css = k => "rgb(" + k.color.join(",") + ")";

  // Contorno que separa la lluvia de las nubes: [grosor en píxeles de pantalla, fuerza]. Translúcido, para que sea sutil.
  // "Infrarrojo" (colores de Senamhi) lo necesita más marcado: usa los mismos verdes, amarillos y naranjas que la lluvia.
  const CONTORNO = { azul: [.6, .36], gris: [.6, .36], senamhi: [1.1, .46] };
  // Igual en todos los acercamientos. Solo con el mapa completo baja: ahí los puntos son más chicos que el propio
  // contorno, hay muchos bordes juntos y a plena fuerza se vería negro y sucio.
  function fuerza(punto, tope) {                       // punto: cuánto mide en pantalla un punto del radar
    return tope * Math.min(1, Math.max(.45, punto / 2));
  }
  const siluetas = new WeakMap();                      // la lluvia de cada imagen en negro: se arma una vez y sirve al mover el mapa
  function silueta(im) {
    let c = siluetas.get(im);
    if (!c) {
      c = document.createElement("canvas"); c.width = im.naturalWidth; c.height = im.naturalHeight;
      const k = c.getContext("2d");
      k.drawImage(im, 0, 0);
      k.globalCompositeOperation = "source-in"; k.fillStyle = "rgb(5,5,8)"; k.fillRect(0, 0, c.width, c.height);
      siluetas.set(im, c);
    }
    return c;
  }
  // Dibuja la imagen del radar en (x, y, w, h) de ctx, con puntos nítidos al acercarse y su contorno: la silueta
  // negra corrida hacia las cuatro esquinas y, encima, la lluvia. Se repite cada vez que se mueve el mapa: que sea liviano.
  function dibujar(ctx, im, x, y, w, h, modo) {
    const t = ctx.getTransform(), alfa = ctx.globalAlpha, [grosor, tope] = CONTORNO[modo] || CONTORNO.azul, f = fuerza(w / im.naturalWidth, tope);
    let d = ctx;
    if (alfa < 1) {                                    // se arma aparte, para que el negro no se vea a través de la lluvia
      const c = document.createElement("canvas"); c.width = ctx.canvas.width; c.height = ctx.canvas.height;
      d = c.getContext("2d"); d.setTransform(t);
    }
    d.save();
    const s = silueta(im), g = Math.max(1, Math.round(grosor * t.a)) / t.a;
    d.imageSmoothingEnabled = false; d.globalAlpha = f;
    if (w < im.naturalWidth) {                         // de lejos bastan dos copias en diagonal: se ve igual y pesa la mitad
      d.globalAlpha = 1 - (1 - f) ** 2;
      for (const i of [-g, g]) d.drawImage(s, x + i, y + i, w, h);
    } else for (const i of [-g, g]) for (const j of [-g, g]) d.drawImage(s, x + i, y + j, w, h);
    d.globalAlpha = 1;
    d.imageSmoothingEnabled = w * t.a < im.naturalWidth;                      // de lejos no cabe un punto por píxel: se promedia
    d.imageSmoothingQuality = "high";
    d.drawImage(im, x, y, w, h);
    d.restore();
    if (d !== ctx) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(d.canvas, 0, 0); ctx.restore(); }
  }

  // En la página: ocupa el lugar de la capa de radar de index.html, que sigue mandando qué imagen toca
  const mapas = new Map();
  let fondo = "azul";                                  // colores del satélite que se está viendo
  const alAbrir = [];                                  // a quién avisar cuando ya se ve la lluvia pedida
  let abriendo = 0;                                    // imágenes que todavía se están abriendo
  function conectar(map) {
    map.createPane("lluvia").style.zIndex = 361;
    map.getPane("radar").style.display = "none";       // la capa original queda solo como fuente de la imagen
    const e = { im: null, capa: null };
    e.lienzo = new Mapa.Capa(R => {
      if (!e.im || !e.capa || !map.hasLayer(e.capa)) return;
      const b = e.capa.getBounds(), p = map.latLngToLayerPoint(b.getNorthWest()), q = map.latLngToLayerPoint(b.getSouthEast());
      R._ctx.globalAlpha = e.capa.options.opacity;
      dibujar(R._ctx, e.im, p.x, p.y, q.x - p.x, q.y - p.y, fondo);
      R._ctx.globalAlpha = 1;
    }, { pane: "lluvia", renderer: L.canvas({ pane: "lluvia", padding: .1 }), interactive: false }).addTo(map);
    mapas.set(map, e);
  }
  function ponerFondo(modo) {
    if (modo === fondo) return;
    fondo = modo;
    mapas.forEach((e, map) => { if (map.getSize().x > 20) e.lienzo.redraw(); });
  }
  function reemplazar(map, capa) {
    const e = mapas.get(map);
    e.capa = capa;
    const redibujar = () => { if (map.getSize().x > 20) e.lienzo.redraw(); };
    capa.setUrl = u => {
      capa._url = u;
      const im = new Image();
      im.src = u;                                      // decode() la abre sin trabar la pantalla
      abriendo++;
      const pedida = capa.pedida;
      im.decode().then(() => { if (capa._url === u) { e.im = im; capa.lista = pedida; redibujar(); alAbrir.forEach(f => f()); } }).catch(() => { /* no llegó: queda la anterior */ })
        .finally(() => { abriendo--; });
      return capa;
    };
    capa.setOpacity = o => { if (capa.options.opacity !== o) { capa.options.opacity = o; redibujar(); } return capa; };
    capa.on("add remove", redibujar);
  }
  // Qué estaciones tienen lluvia del radar encima, a CERCA_KM o menos -> Set de códigos. im: la imagen; l: sus límites.
  // Copia solo un cuadradito por estación y lee todos juntos: así no se lee la imagen entera
  const CERCA_KM = 2.5, recorte = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  function encima(im, l, estaciones) {
    const hay = new Set();
    if (!im || !estaciones.length) return hay;
    const W = im.naturalWidth, H = im.naturalHeight, r = Math.max(1, Math.round(CERCA_KM / ((l.norte - l.sur) * 111.2) * H)), n = 2 * r + 1, k = recorte.canvas;
    k.width = n * estaciones.length; k.height = n;                             // cambiar la medida también lo limpia
    estaciones.forEach((e, i) => recorte.drawImage(im, Math.round((e.lo - l.oeste) / (l.este - l.oeste) * W) - r, Math.round((l.norte - e.la) / (l.norte - l.sur) * H) - r, n, n, i * n, 0, n, n));
    try {
      const d = recorte.getImageData(0, 0, k.width, n).data;
      for (let p = 3; p < d.length; p += 4) if (d[p]) hay.add(estaciones[Math.floor((p >> 2) % k.width / n)].c);
    } catch (e) { /* imagen de otro sitio: el navegador no deja leerla */ }
    return hay;
  }
  return { CLASES, css, conectar, reemplazar, ponerFondo, dibujar, ocupada: () => abriendo > 0, alAbrir: f => { alAbrir.push(f); }, encima, imagen: map => mapas.get(map).im };
})();
