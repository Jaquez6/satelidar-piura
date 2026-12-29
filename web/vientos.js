/* Viento sobre el mapa, a unos 4 o 10 km de altura: estelas finas de color que avanzan hacia donde va. Es calculado, no medido: modelo
   europeo (ECMWF), con datos de Open-Meteo. Lo deja vientos.py en datos/vientos.json y se pide recién al encender el botón.
   Nunca se ve junto con el movimiento de la lluvia: sus estelas se confundirían, y el viento no es el rumbo de la lluvia.
   Solo en los radares que llevan "vientos: true" (radares/*.js): en Piura se comprobó el modelo; en los demás, todavía no.
   Archivo: { desde: hora desde 1970, malla: [norte, oeste, paso, filas, columnas], medios y altos: por hora [este, norte, ...] en km/h,
   ok: por hora, "1" donde los tres modelos coinciden (solo se usa a 4 km) } */
window.Vientos = (function () {
  "use strict";
  const HAY = !!RADAR.vientos, CADA = 1800000, FUENTE = "system-ui, sans-serif";
  const CAPAS = {
    medios: { color: "120,215,255", km: 4, que: ["Vientos medios", "suelen mover la lluvia"] },
    altos: { color: "205,185,255", km: 10, que: ["Vientos altos", "suelen mover las nubes altas"] }
  };
  const RASTRO = .24, CELDA = 24, PAUSA = 48;        // qué queda de una estela tras 1 segundo; cada cuántos px se calcula el viento; ms entre dibujos
  const quieto = window.matchMedia("(prefers-reduced-motion: reduce)");
  let P = null, avisar = null, capa = null, ultima = "medios", datos = null, pedido = 0, ocupado = false, reloj = 0;
  let lienzo = null, ctx = null, caja = null, campo = null, puntos = [], vista = null, cuadro = null, espera = 0, turno = 0, antes = 0, apaga = 0;

  const encendido = () => !!capa, boton = () => document.getElementById("btnViento");
  // La hora del archivo que le toca a un cuadro: la más cercana. -1 si no la trae
  function horaDe(c) { if (!datos || !c) return -1; const i = Math.round(Date.parse(c.radar_utc) / 3600000) - datos.desde; return i >= 0 && i < datos.altos.length ? i : -1; }
  const visible = c => encendido() && horaDe(c || cuadro) >= 0;

  // ---------------------------------------------------------------- El viento en cada lugar de la pantalla
  // Se calcula una vez por vista, cada CELDA píxeles, y entre medio se promedia. donde(x, y) da [lat, lon] -> f(x, y) da [este, norte] o null
  function preparar(hora, W, H, donde) {
    const [norte, oeste, paso, filas, cols] = datos.malla, v = datos[capa][hora], ok = capa === "medios" ? datos.ok[hora] : null;
    const nx = Math.ceil(W / CELDA) + 1, ny = Math.ceil(H / CELDA) + 1, u = new Float32Array(nx * ny), n = new Float32Array(nx * ny), vale = new Uint8Array(nx * ny);
    const [zs, zo] = RADAR.vista[0], [zn, ze] = RADAR.vista[1];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const [lat, lon] = donde(i * CELDA, j * CELDA), k = j * nx + i, c = Math.max(0, Math.min(cols - 1.001, (lon - oeste) / paso)), f = Math.max(0, Math.min(filas - 1.001, (norte - lat) / paso));
      const a = c | 0, b = f | 0, p = c - a, q = f - b, en = z => { const g = (y, x) => v[(y * cols + x) * 2 + z]; return (g(b, a) * (1 - p) + g(b, a + 1) * p) * (1 - q) + (g(b + 1, a) * (1 - p) + g(b + 1, a + 1) * p) * q; };
      u[k] = en(0); n[k] = en(1);
      vale[k] = lat <= zn + .1 && lat >= zs - .1 && lon >= zo - .1 && lon <= ze + .1 && (!ok || ok[Math.round(f) * cols + Math.round(c)] === "1") ? 1 : 0;
    }
    return (x, y) => {
      if (x < 0 || y < 0 || x >= W || y >= H) return null;
      const a = x / CELDA | 0, b = y / CELDA | 0, p = x / CELDA - a, q = y / CELDA - b, k = b * nx + a;
      if (!vale[(b + (q > .5 ? 1 : 0)) * nx + a + (p > .5 ? 1 : 0)]) return null;
      const en = t => (t[k] * (1 - p) + t[k + 1] * p) * (1 - q) + (t[k + nx] * (1 - p) + t[k + nx + 1] * p) * q;
      return [en(u), en(n)];
    };
  }
  // px por segundo para cada km/h: más rápido de lo real, igual para los dos vientos, así se nota cuál es más fuerte
  const ritmo = (W, H) => Math.max(1.5, Math.min(2.6, Math.min(W, H) / 230));
  const cuantas = (W, H) => Math.round(Math.max(110, Math.min(560, W * H / 460)) * (capa === "altos" ? .7 : 1));
  const nacer = (W, H, vieja) => { const dura = 3 + Math.random() * 3; return { x: Math.random() * W, y: Math.random() * H, edad: vieja ? Math.random() * dura : 0, dura }; };
  function avanzar(p, f, s, dt) {                    // false si salió, se acabó o ahí no hay viento
    const w = f(p.x, p.y);
    p.edad += dt;
    if (!w || p.edad > p.dura) return false;
    p.x += w[0] * s * dt; p.y -= w[1] * s * dt;
    return true;
  }

  // ---------------------------------------------------------------- En la página
  // Cada vez se dibuja solo el tramo nuevo de cada estela y lo anterior se va apagando: cuesta mucho menos que redibujarlas enteras
  function paso(dt, W, H) {
    apaga += dt;
    if (apaga > .13) {                               // de a poco y no en cada dibujo: si no, queda una mancha gris que nunca se borra
      ctx.globalCompositeOperation = "destination-in"; ctx.fillStyle = "rgba(0,0,0," + Math.pow(RASTRO, apaga) + ")"; ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = "source-over"; apaga = 0;
    }
    const s = ritmo(W, H), trazo = new Path2D();
    puntos.forEach((p, i) => {
      const x = p.x, y = p.y;
      if (!avanzar(p, campo, s, dt)) { puntos[i] = nacer(W, H); return; }
      trazo.moveTo(x, y); trazo.lineTo(p.x, p.y);
    });
    ctx.lineCap = "butt"; ctx.strokeStyle = "rgba(8,14,22,.8)"; ctx.lineWidth = 3.2; ctx.stroke(trazo);      // borde oscuro: que se lean sobre nubes blancas
    ctx.lineCap = "round"; ctx.strokeStyle = "rgb(" + CAPAS[capa].color + ")"; ctx.lineWidth = 1.25; ctx.stroke(trazo);
  }
  function acomodar() {                              // el lienzo sobre lo que se ve. Al arrastrar, lo dibujado se corre con el mapa
    const map = P.A.map, z = map.getSize(), d = Math.min(2, window.devicePixelRatio || 1), W = z.x, H = z.y, hora = horaDe(cuadro);
    const clave = [W, H, map.getZoom(), capa, hora, datos.hecho].join(), origen = map.containerPointToLayerPoint([0, 0]);
    const firma = clave + origen;
    if (vista && vista.firma === firma) return;
    const corrido = vista && vista.clave === clave ? vista.origen.subtract(origen) : null;
    if (lienzo.width !== Math.round(W * d) || lienzo.height !== Math.round(H * d)) { lienzo.width = Math.round(W * d); lienzo.height = Math.round(H * d); lienzo.style.width = W + "px"; lienzo.style.height = H + "px"; }
    L.DomUtil.setPosition(lienzo, origen);
    campo = preparar(hora, W, H, (x, y) => { const q = map.containerPointToLatLng([x, y]); return [q.lat, q.lng]; });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (corrido) {
      ctx.globalCompositeOperation = "copy"; ctx.drawImage(lienzo, corrido.x * d, corrido.y * d); ctx.globalCompositeOperation = "source-over";
      puntos.forEach(p => { p.x += corrido.x; p.y += corrido.y; });
      ctx.setTransform(d, 0, 0, d, 0, 0);
    } else {
      // Si solo cambió la hora, las estelas siguen donde estaban y toman el viento nuevo: no parpadean al reproducir
      const misma = vista && vista.lugar === [W, H, map.getZoom(), capa].join() + origen;
      ctx.setTransform(d, 0, 0, d, 0, 0);
      if (!misma) {
        ctx.clearRect(0, 0, W, H); apaga = 0;
        puntos = Array.from({ length: cuantas(W, H) }, () => nacer(W, H, true));
        for (let i = 0; i < 30; i++) paso(.045, W, H);       // empieza con las estelas ya hechas
      } else if (quieto.matches) { ctx.clearRect(0, 0, W, H); for (let i = 0; i < 30; i++) paso(.045, W, H); }
    }
    vista = { firma, clave, origen, lugar: [W, H, map.getZoom(), capa].join() + origen };
  }
  function limpiar() { clearTimeout(espera); cancelAnimationFrame(turno); if (vista) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, lienzo.width, lienzo.height); vista = null; puntos = []; } }
  function seguir(ahora) {                           // como movimiento.js: espera con setTimeout, no pide dibujo en cada refresco de pantalla
    const map = P.A.map, z = map.getSize(), r = lienzo.parentNode && map.getContainer().getBoundingClientRect(), fuera = !r || r.bottom < 0 || r.top > window.innerHeight;
    if (!fuera && !map._animatingZoom) paso(Math.min(.1, (ahora - antes) / 1000), z.x, z.y);
    antes = ahora;
    espera = setTimeout(() => { turno = requestAnimationFrame(seguir); }, fuera ? 400 : PAUSA - 8);
  }
  function pintar(c) {                               // lo llama mejoras.js cada vez que cambia el cuadro, y aquí al mover el mapa
    if (!HAY || !P) return;
    cuadro = c;
    ponerCaja();
    clearTimeout(espera); cancelAnimationFrame(turno);
    if (!visible() || P.A.map.getSize().x < 20) { limpiar(); return; }
    acomodar();
    if (!quieto.matches) { antes = performance.now(); espera = setTimeout(() => { turno = requestAnimationFrame(seguir); }, PAUSA - 8); }
  }

  // ---------------------------------------------------------------- En la imagen, el video y el GIF
  // Ahí no se puede ir apagando lo dibujado, así que cada estela guarda por dónde pasó. Nacen transparentes y terminan claras hacia donde
  // va el viento: así se entiende la dirección aunque la imagen esté quieta
  function trazar(x, lista, k) {
    const PARTES = 7, ALFA = 4, tandas = new Map();      // las que van con la misma transparencia se dibujan juntas
    lista.forEach(({ h, a }) => { for (let j = 0; j < PARTES; j++) {
      const i = Math.floor(j * (h.length - 1) / PARTES), f = Math.floor((j + 1) * (h.length - 1) / PARTES), t = Math.round(a * ALFA);
      if (f <= i || !t) continue;
      const clave = j * 10 + t, d = tandas.get(clave) || tandas.set(clave, new Path2D()).get(clave);
      d.moveTo(h[i][0], h[i][1]); for (let q = i + 1; q <= f; q++) d.lineTo(h[q][0], h[q][1]);
    } });
    x.save(); x.lineCap = "butt"; x.lineJoin = "round";
    [["8,14,22", .7, 3.2], [CAPAS[capa].color, 1, 1.4]].forEach(([color, alfa, ancho]) => tandas.forEach((d, clave) => {
      const e = (Math.floor(clave / 10) + 1) / PARTES;
      x.strokeStyle = "rgba(" + color + "," + (alfa * e * e * (clave % 10) / ALFA).toFixed(3) + ")"; x.lineWidth = ancho * k; x.stroke(d);
    }));
    x.restore();
  }
  // pos(lat, lon) da píxeles; caja: [x0, y0, x1, y1] del mapa. Devuelve quién dibuja: dibujar(contexto, cuadro, segundo)
  function paraVideo(lista, pos, [x0, y0, x1, y1]) {
    if (!lista.some(visible)) return null;
    const W = x1 - x0, H = y1 - y0, [[s, o], [n, e]] = RADAR.vista, xo = pos(n, o)[0], xe = pos(n, e)[0];
    const lats = Array.from({ length: 121 }, (_, i) => n + .5 - i * (n - s + 1) / 120), ys = lats.map(l => pos(l, o)[1] - y0);      // de píxel a latitud
    const donde = (x, y) => { let i = 1; while (i < 120 && ys[i] < y) i++; return [lats[i - 1] + (lats[i] - lats[i - 1]) * (y - ys[i - 1]) / (ys[i] - ys[i - 1]), o + (x + x0 - xo) / (xe - xo) * (e - o)]; };
    const campos = new Map(), campoDe = c => { const h = horaDe(c); if (h < 0) return null; if (!campos.has(h)) campos.set(h, preparar(h, W, H, donde)); return campos.get(h); };
    const LARGO = 1.1, DT = 1 / 30, vel = ritmo(W, H) * 1.15, van = Array.from({ length: Math.round(cuantas(W, H) * .8) }, () => ({ ...nacer(W, H, true), h: [] }));
    const mover = f => van.forEach((p, i) => { if (!avanzar(p, f, vel, DT)) { van[i] = { ...nacer(W, H), h: [] }; return; } p.h.push([p.x + x0, p.y + y0]); if (p.h.length > LARGO / DT) p.h.shift(); });
    let hecho = null;
    return { dibujar(x, c, t) {
      const f = campoDe(c);
      if (!f) return;
      if (hecho === null) { for (let i = 0; i < 60; i++) mover(f); hecho = t; }
      while (hecho + DT / 2 < t) { mover(f); hecho += DT; }
      trazar(x, van.filter(p => p.h.length > 3).map(p => ({ h: p.h, a: Math.min(1, p.edad * 2, (p.dura - p.edad) * 2) })), 1);
    } };
  }
  const nota = c => visible(c) ? "Viento a " + CAPAS[capa].km + " km de altura, calculado (modelo ECMWF, Open-Meteo). No es el rumbo de la lluvia" : "";

  // ---------------------------------------------------------------- Botón, elección de altura y datos
  function ponerCaja() {
    if (!caja) return;
    caja.hidden = !encendido();
    if (caja.hidden) return;
    const falta = !!datos && horaDe(cuadro) < 0;
    caja.querySelector("span").textContent = !datos ? "Cargando viento…" : falta ? "Viento no disponible" : "Viento a";
    caja.querySelectorAll("button").forEach(b => { const si = b.dataset.v === capa; b.hidden = !datos || falta; b.setAttribute("aria-pressed", si); b.style.color = si ? "" : "rgb(" + CAPAS[b.dataset.v].color + ")"; b.style.background = si ? "rgb(" + CAPAS[b.dataset.v].color + ")" : ""; });
  }
  // Qué hace cada viento: al pasar el mouse o llegar con el teclado, mientras se está ahí; al tocar o encender, unos segundos
  let oculta = 0;
  function explicar(k, ms) {
    const q = caja.querySelector(".que"); clearTimeout(oculta);
    q.hidden = !k;
    if (!k) return;
    q.innerHTML = '<b style="color:rgb(' + CAPAS[k].color + ')">' + CAPAS[k].que[0] + "</b>: " + CAPAS[k].que[1];
    if (ms) oculta = setTimeout(explicar, ms);
  }
  function programar() { clearTimeout(reloj); if (encendido() && !document.hidden) reloj = setTimeout(traer, CADA + Math.random() * 60000); }
  async function traer() {
    if (ocupado || !encendido() || document.hidden) return;
    ocupado = true;
    try {
      const r = await Paquetes.bajar(CARPETA + "vientos.json", { cache: "no-cache" });
      if (!r.ok) throw new Error(r.status);
      datos = await r.json(); pedido = Date.now(); avisar(); programar();
    } catch (e) { console.warn("Sin vientos por ahora:", e); clearTimeout(reloj); reloj = setTimeout(traer, 20000); }
    ocupado = false;
  }
  const alDia = () => { if (encendido()) { if (Date.now() - pedido >= CADA) traer(); else programar(); } };
  function poner(c) {
    capa = c; if (c) ultima = c; else clearTimeout(reloj);
    boton().classList.toggle("activo", !!c); Gustos.guardar("viento", c || "");
    Movimiento.callar(!!c);                          // y vuelve como estaba al apagar el viento
    if (c) alDia();
    avisar();
  }
  function apagar() { if (encendido()) poner(null); }
  function iniciar(compartido, alCambiar) {
    if (!HAY) return;
    P = compartido; avisar = alCambiar;
    const map = P.A.map, panel = map.createPane("vientos");
    panel.style.zIndex = 640; panel.style.pointerEvents = "none";
    lienzo = L.DomUtil.create("canvas", "leaflet-zoom-hide", panel); ctx = lienzo.getContext("2d");
    map.on("moveend resize", () => { if (cuadro && encendido()) pintar(cuadro); });
    quieto.addEventListener("change", () => { vista = null; if (cuadro) pintar(cuadro); });
    caja = document.createElement("div");
    caja.id = "viento"; caja.hidden = true; caja.setAttribute("role", "group"); caja.setAttribute("aria-label", "Altura del viento");
    caja.innerHTML = '<div class="que" role="status" hidden></div><span></span>' + Object.entries(CAPAS).map(([k, q]) => '<button data-v="' + k + '">' + q.km + " km</button>").join("");
    caja.onclick = ev => { const v = ev.target.dataset.v; if (!v) return; if (v !== capa) poner(v); explicar(v, 6000); };
    caja.querySelectorAll("button").forEach(q => {
      q.addEventListener("pointerenter", ev => { if (ev.pointerType === "mouse") explicar(q.dataset.v); });
      q.addEventListener("pointerleave", ev => { if (ev.pointerType === "mouse") explicar(); });
      q.addEventListener("focus", () => { if (q.matches(":focus-visible")) explicar(q.dataset.v); });
      q.addEventListener("blur", () => explicar());
    });
    L.DomEvent.disableClickPropagation(caja); L.DomEvent.disableScrollPropagation(caja);
    map.getContainer().appendChild(caja);

    const b = document.createElement("button");
    b.id = "btnViento"; b.title = "Hacia dónde va el viento a 4 o 10 km de altura, según el modelo europeo";
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.500 9h11.500a3 3 0 1 0-3-3M2.500 13.500h16a3 3 0 1 1-3 3M2.500 18h7.500a2.300 2.300 0 1 1-2.300 2.300"/></svg>Viento';
    b.onclick = () => { poner(encendido() ? null : ultima); explicar(capa, 6000); };
    document.getElementById("btnMovimiento").after(b);
    if (CAPAS[Gustos.viento]) { capa = ultima = Gustos.viento; b.classList.add("activo"); Movimiento.callar(true); alDia(); ponerCaja(); }
    document.addEventListener("visibilitychange", alDia);

    const l = document.createElement("div");
    l.innerHTML = "<h3>Viento · modelo europeo</h3>" + Object.values(CAPAS).map(q => '<div class="clase"><canvas width="72" height="40" style="width:36px;height:20px;flex:none"></canvas><b>A ' + q.km + " km</b><span>" + q.que[0].toLowerCase() + "</span></div>").join("") +
      '<p class="nota" style="margin-top:4px">Los vientos medios suelen mover la lluvia; los altos, las nubes altas. Las estelas van hacia donde va el viento; más largas, más fuerte. Es un cálculo, no una medición, y <b>no dice hacia dónde irá la lluvia</b>: una tormenta también avanza porque nace lluvia nueva en su borde. ' +
      "A 4 km puede haber zonas sin estelas: ahí los modelos no coinciden. Al encenderlo se oculta el movimiento de la lluvia. Modelo ECMWF, con datos de " +
      '<a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a> (CC BY 4.0).</p>';
    document.getElementById("dato").before(l);
    l.querySelectorAll("canvas").forEach((q, i) => {
      const x = q.getContext("2d"), color = Object.values(CAPAS)[i].color; x.scale(2, 2); x.lineWidth = 1.6; x.lineCap = "round";
      [[2, 5, 24], [10, 10, 24], [4, 15, 20]].forEach(([a, y, w]) => { const g = x.createLinearGradient(a, 0, a + w, 0); g.addColorStop(0, "rgba(" + color + ",0)"); g.addColorStop(1, "rgb(" + color + ")"); x.strokeStyle = g; x.beginPath(); x.moveTo(a, y); x.lineTo(a + w, y); x.stroke(); });
    });
  }
  return { iniciar, apagar, pintar, encendido, visible, paraVideo, nota };
})();
