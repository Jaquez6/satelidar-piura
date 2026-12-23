/* Mapa propio: ríos, vías, calles, drenes y límites, dibujados sobre las nubes.
   Los datos están en web/mapa/ y los crea generar_mapa.mjs a partir de OpenStreetMap.
   También dibuja la zona que el radar no ve bien y, al final, la lluvia con contornos suaves (Suave).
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
    ctx.fillStyle = "rgba(150,150,157,.27)"; ctx.fill("evenodd");
    ctx.clip("evenodd");
    ctx.beginPath();                               // rayado fijo al mapa, para que no baile al moverlo
    const paso = 8, base = (((t.x + t.y) % paso) + paso) % paso, h = y1 - y0;
    for (let s = Math.floor((x0 + y0) / paso) * paso + base; s < x1 + y1 + paso; s += paso) { ctx.moveTo(s - y0, y0); ctx.lineTo(s - y0 - h, y1); }
    ctx.strokeStyle = "rgba(214,217,225,.3)"; ctx.lineWidth = 1; ctx.stroke();
    ctx.restore();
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
    Suave.conectar(map);
    agregar("mapaBajo", 355, bajoLluvia);
    agregar("mapaAlto", 640, (ctx, t, vista, acerc, o) => {
      const c = elegir(vista, acerc).completo;
      if (c !== ocultas) { ocultas = c; setTimeout(() => viejas.forEach(([l, op]) => l.setStyle({ opacity: c ? 0 : op }))); }
      sobreLluvia(ctx, t, vista, acerc, cajasCiudades().map(q => [q[0] - o.x, q[1] - o.y, q[2] - o.x, q[3] - o.y]),
        (b => [(b.min.x + 2) / t.k, (b.min.y + 2) / t.k, (b.max.x - 2) / t.k, (b.max.y - 16) / t.k])(map.getPixelBounds()));
    });
    const alZoom = () => { map.getPane("lluviaSuave").style.opacity = map.getPane("radar").style.opacity = opacidadLluvia(map.getZoom() - map.getMinZoom()); };
    map.on("zoomend resize", alZoom); alZoom();
    const firma = L.control({ position: "bottomright" });
    firma.onAdd = () => { const d = L.DomUtil.create("div", "credito"); d.innerHTML = CREDITO; L.DomEvent.disableClickPropagation(d); return d; };
    firma.addTo(map);
  }
  const opacidadLluvia = acerc => 1 - .32 * entre(acerc, 1.5, 4);     // de cerca, la lluvia deja ver el mapa
  function muestraSombra(ctx, w, h) {              // cuadrito para la leyenda
    ctx.fillStyle = "#0e121a"; ctx.fillRect(0, 0, w, h); ctx.fillStyle = "rgba(140,140,146,.3)"; ctx.fillRect(0, 0, w, h);
    ctx.beginPath(); for (let s = 0; s < w + h; s += 7) { ctx.moveTo(s, 0); ctx.lineTo(s - h, h); }
    ctx.strokeStyle = "rgba(215,218,226,.5)"; ctx.lineWidth = 1; ctx.stroke();
  }
  const cargar = (vista, acerc) => inicio.then(() => Promise.all(necesarios(vista, acerc).map(traer)));
  return { Capa, muestraSombra, crear, cargar, bajoLluvia, sobreLluvia, opacidadLluvia, U, V, detallado: (vista, acerc) => elegir(vista, acerc).completo, fecha: () => indice && indice.fecha };
})();

/* Lluvia con contornos suaves. El radar da un dato cada medio kilómetro: al acercarse se veían cuadros.
   Aquí cada nivel de lluvia se redondea y se dibuja a la resolución de la pantalla, sin inventar niveles
   ni mover la lluvia (el borde cambia menos que el tamaño de un cuadro). Usa la tarjeta gráfica (WebGL 2);
   si el equipo no puede, se ve como antes. */
window.Suave = (function () {
  "use strict";
  const VERT = "#version 300 es\nin vec2 p; out vec2 q; void main(){ q = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }";
  // Paso 1: de colores a niveles (una máscara por cada "al menos este nivel")
  const NIVELES = `#version 300 es
  precision highp float; in vec2 q; uniform sampler2D foto; layout(location=0) out vec4 a; layout(location=1) out vec4 b;
  float es(vec3 c, vec3 d) { return step(distance(c, d / 255.), .05); }
  void main() {
    vec4 f = texture(foto, q); float v = 0.;
    if (f.a > .95) v = es(f.rgb, vec3(140,230,60)) + 2.*es(f.rgb, vec3(255,224,0)) + 3.*es(f.rgb, vec3(255,140,0)) + 4.*es(f.rgb, vec3(232,30,40)) + 5.*es(f.rgb, vec3(255,50,210));
    a = step(vec4(.5,1.5,2.5,3.5), vec4(v)); b = vec4(step(4.5, v), 0., 0., 1.);
  }`;
  // Paso 2: suavizar (B-spline cúbica) y pintar con bordes nítidos
  const PINTAR = `#version 300 es
  precision highp float; in vec2 q; uniform sampler2D a, b; uniform vec4 zona; uniform vec2 lado; uniform float ligero; out vec4 color;
  vec4 suave(sampler2D s, vec2 uv) {
    vec2 x = uv * lado - .5, i = floor(x), f = x - i, g = 1. - f;
    vec2 w0 = g*g*g/6., w1 = (4. - 6.*f*f + 3.*f*f*f)/6., w2 = (4. - 6.*g*g + 3.*g*g*g)/6., w3 = f*f*f/6.;
    vec2 s0 = w0 + w1, s1 = w2 + w3, p0 = (i - .5 + w1/s0) / lado, p1 = (i + 1.5 + w3/s1) / lado;
    return s0.y*(s0.x*texture(s, p0) + s1.x*texture(s, vec2(p1.x, p0.y))) + s1.y*(s0.x*texture(s, vec2(p0.x, p1.y)) + s1.x*texture(s, p1));
  }
  vec4 mas(sampler2D s, vec2 uv) {       // un poco más de redondeo, para que no queden escalones
    if (ligero > .5) return suave(s, uv);
    vec2 d = .75 / lado;
    return .25*(suave(s, uv + d) + suave(s, uv - d) + suave(s, uv + vec2(d.x, -d.y)) + suave(s, uv + vec2(-d.x, d.y)));
  }
  void main() {
    vec2 uv = mix(zona.xy, zona.zw, vec2(q.x, 1. - q.y));
    vec4 m = mas(a, uv); float m5 = mas(b, uv).r;
    vec4 w = max(fwidth(m), 1e-4), d = (m - .5) / w; float d5 = (m5 - .5) / max(fwidth(m5), 1e-4);   // distancia al borde, en píxeles
    vec3 c = vec3(140,230,60);
    c = mix(c, vec3(255,224,0), clamp(d.y + .5, 0., 1.)); c = mix(c, vec3(255,140,0), clamp(d.z + .5, 0., 1.));
    c = mix(c, vec3(232,30,40), clamp(d.w + .5, 0., 1.)); c = mix(c, vec3(255,50,210), clamp(d5 + .5, 0., 1.));
    float dentro = clamp(d.x + .5, 0., 1.), borde = m.x > .02 ? .85 * clamp(d.x + 2.1, 0., 1.) : 0.;
    float al = max(dentro, borde); color = vec4(mix(vec3(5,5,8), c, dentro) / 255. * al, al);
    if (uv.x < 0. || uv.y < 0. || uv.x > 1. || uv.y > 1.) color = vec4(0.);
  }`;

  let G = null, lienzo = null;
  let lento = false; const tiempos = [];           // se mide al inicio: si el equipo tarda, se usa la versión ligera
  function iniciar() {
    lienzo = document.createElement("canvas");
    const gl = lienzo.getContext("webgl2", { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false });
    if (!gl) return null;
    const armar = frag => {
      const p = gl.createProgram();
      [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]].forEach(([t, s]) => {
        const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h);
        if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(h));
        gl.attachShader(p, h);
      });
      gl.bindAttribLocation(p, 0, "p"); gl.linkProgram(p);
      return p;
    };
    const textura = filtro => {
      const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filtro); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filtro);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    const niveles = armar(NIVELES), pintar = armar(PINTAR), foto = textura(gl.NEAREST), a = textura(gl.LINEAR), b = textura(gl.LINEAR);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    lienzo.addEventListener("webglcontextlost", () => { G = null; });
    const u = (p, n) => gl.getUniformLocation(p, n);
    return { gl, niveles, pintar, foto, a, b, fb: gl.createFramebuffer(), w: 0, h: 0, imagen: null,
      uFoto: u(niveles, "foto"), uA: u(pintar, "a"), uB: u(pintar, "b"), uZona: u(pintar, "zona"), uLado: u(pintar, "lado"), uLigero: u(pintar, "ligero") };
  }
  try { G = iniciar(); } catch (e) { console.warn("Sin contornos suaves:", e); }

  function subir(im) {                             // imagen -> máscaras (una vez por cuadro)
    const { gl } = G, w = im.naturalWidth, h = im.naturalHeight;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, G.foto);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im);
    if (G.w !== w || G.h !== h) [G.a, G.b].forEach(t => { gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); });
    G.w = w; G.h = h;
    gl.bindFramebuffer(gl.FRAMEBUFFER, G.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, G.a, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, G.b, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.viewport(0, 0, w, h);
    gl.useProgram(G.niveles); gl.bindTexture(gl.TEXTURE_2D, G.foto); gl.uniform1i(G.uFoto, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    G.imagen = im;
  }
  // Dibuja la imagen del radar en (x, y, w, h) de ctx; solo calcula el recorte que se ve [x0, y0, x1, y1].
  function dibujar(ctx, im, x, y, w, h, ver, escala) {
    const X0 = Math.max(x, ver[0]), Y0 = Math.max(y, ver[1]), X1 = Math.min(x + w, ver[2]), Y1 = Math.min(y + h, ver[3]);
    if (X1 <= X0 || Y1 <= Y0) return;
    if (!G) { ctx.drawImage(im, x, y, w, h); return; }
    const { gl } = G, W = Math.ceil((X1 - X0) * escala), H = Math.ceil((Y1 - Y0) * escala);
    if (G.imagen !== im) subir(im);
    if (lienzo.width < W || lienzo.height < H) { lienzo.width = Math.max(lienzo.width, W); lienzo.height = Math.max(lienzo.height, H); }
    gl.viewport(0, lienzo.height - H, W, H);
    gl.enable(gl.SCISSOR_TEST); gl.scissor(0, lienzo.height - H, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.SCISSOR_TEST);
    gl.useProgram(G.pintar);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, G.a); gl.uniform1i(G.uA, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, G.b); gl.uniform1i(G.uB, 1);
    gl.uniform4f(G.uZona, (X0 - x) / w, (Y0 - y) / h, (X0 + W / escala - x) / w, (Y0 + H / escala - y) / h);
    gl.uniform2f(G.uLado, G.w, G.h);
    gl.uniform1f(G.uLigero, lento ? 1 : 0);
    const inicio = performance.now();
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (tiempos.length < 4) {
      gl.readPixels(0, lienzo.height - 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));   // espera a que termine
      tiempos.push(performance.now() - inicio);
      if (tiempos.length === 4) lento = Math.min(...tiempos.slice(1)) > 25;
    }
    ctx.drawImage(lienzo, 0, 0, W, H, X0, Y0, W / escala, H / escala);
  }

  // En la página: ocupa el lugar de la capa de radar de index.html, que sigue mandando qué imagen toca
  const mapas = new Map();
  function conectar(map) {
    if (!G) { map.createPane("lluviaSuave"); return; }
    map.createPane("lluviaSuave").style.zIndex = 361;
    map.getPane("radar").style.display = "none";       // la capa original queda solo como fuente de la imagen
    const e = { im: null, capa: null };
    e.lienzo = new Mapa.Capa(R => {
      if (!e.im || !e.capa || !map.hasLayer(e.capa)) return;
      const b = e.capa.getBounds(), p = map.latLngToLayerPoint(b.getNorthWest()), q = map.latLngToLayerPoint(b.getSouthEast()), v = R._bounds;
      R._ctx.globalAlpha = e.capa.options.opacity;
      dibujar(R._ctx, e.im, p.x, p.y, q.x - p.x, q.y - p.y, [v.min.x, v.min.y, v.max.x, v.max.y], window.devicePixelRatio > 1 && !lento ? 2 : 1);
      R._ctx.globalAlpha = 1;
    }, { pane: "lluviaSuave", renderer: L.canvas({ pane: "lluviaSuave", padding: .1 }), interactive: false }).addTo(map);
    mapas.set(map, e);
  }
  function reemplazar(map, capa) {
    const e = mapas.get(map);
    if (!e) return;
    e.capa = capa;
    const redibujar = () => { if (map.getSize().x > 20) e.lienzo.redraw(); };
    capa.setUrl = u => {
      capa._url = u;
      const im = new Image();
      im.onload = () => { if (capa._url === u) { e.im = im; redibujar(); } };
      im.src = u;
      return capa;
    };
    capa.setOpacity = o => { if (capa.options.opacity !== o) { capa.options.opacity = o; redibujar(); } return capa; };
    capa.on("add remove", redibujar);
  }
  return { conectar, reemplazar, dibujar };
})();
