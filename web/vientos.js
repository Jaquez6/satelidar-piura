/* Viento sobre el mapa, a unos 4 o 10 km de altura: trazos cortos de color, con la cola que se afina, que avanzan hacia donde va. Es calculado, no medido: modelo
   europeo (ECMWF), con datos de Open-Meteo. Lo deja vientos.py en datos/vientos.json y se pide recién al encender el botón.
   Nunca se ve junto con el movimiento de la lluvia: sus estelas se confundirían, y el viento no es el rumbo de la lluvia.
   Solo en los radares que llevan "vientos: true" (radares/*.js): en Piura se comprobó el modelo; en los demás, todavía no.
   Archivo: { desde: hora desde 1970, malla: [norte, oeste, paso, filas, columnas], medios y altos: por hora [este, norte, ...] en km/h,
   ok: por hora, "1" donde los tres modelos coinciden (solo se usa a 4 km) } */
window.Vientos = (function () {
  "use strict";
  const HAY = !!RADAR.vientos, CADA = 1800000, FUENTE = "system-ui, sans-serif";
  const CAPAS = {
    medios: { color: "150,222,255", km: 4, que: ["Vientos medios", "suelen mover la lluvia"] },
    altos: { color: "222,196,255", km: 10, que: ["Vientos altos", "suelen mover las nubes altas"] }
  };
  const CELDA = 24, PAUSA = 45, SOMBRA = .4;       // cada cuántos px se calcula el viento; ms entre dibujos; cuánto se oscurecen las nubes
  const quieto = window.matchMedia("(prefers-reduced-motion: reduce)");
  let P = null, capa = null, ultima = "medios", datos = null, pedido = 0, ocupado = false, reloj = 0;
  let lienzo = null, ctx = null, caja = null, campo = null, puntos = [], vista = null, cuadro = null, espera = 0, turno = 0, antes = 0, velo = null;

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
  // Trazos, como los mapas de viento conocidos: cabeza de 2 px, cola que se afina hasta desaparecer. Más largo y más rápido, más fuerte
  const RITMO = 1.15;                                // px por segundo para cada km/h
  const largo = v => Math.min(28, 11 + v * .45);
  const cuantos = (W, H) => Math.round(Math.max(90, Math.min(620, W * H / 640)));
  // Nacen repartidos parejo por todo el mapa: al azar puro se amontonan en unos sitios y dejan huecos en otros
  let turnoDe = Math.floor(Math.random() * 1000);
  function nacer(W, H, vieja) { const n = ++turnoDe, dura = 3.5 + Math.random() * 3; return { x: n * .7548776662 % 1 * W, y: n * .5698402910 % 1 * H, edad: vieja ? Math.random() * dura : 0, dura, w: null }; }
  function avanzar(lista, f, W, H, dt) {
    lista.forEach((p, i) => {
      p.edad += dt; p.w = f(p.x, p.y);
      if (!p.w || p.edad > p.dura) { lista[i] = nacer(W, H); return; }
      p.x += p.w[0] * RITMO * dt; p.y -= p.w[1] * RITMO * dt;
    });
  }
  // El trazo se dibuja una vez, en grande, y se repite girado: con degradado propio cada uno pesaría mucho más
  const SL = 56, SA = 10, sellos = {};
  function sello() {
    if (sellos[capa]) return sellos[capa];
    const s = document.createElement("canvas"), x = s.getContext("2d"), g = x.createLinearGradient(0, 0, SL, 0);
    s.width = SL; s.height = SA;
    [[0, 0], [.45, .22], [.85, .8], [1, 1]].forEach(([d, a]) => g.addColorStop(d, "rgba(" + CAPAS[capa].color + "," + a + ")"));
    x.fillStyle = g; x.beginPath(); x.moveTo(0, SA / 2); x.lineTo(SL - 3, SA / 2 - 2.8); x.arc(SL - 3, SA / 2, 2.8, -Math.PI / 2, Math.PI / 2); x.closePath(); x.fill();
    return sellos[capa] = s;
  }
  function dibujar(x, lista, k, dx, dy) {            // k: cuánto agranda el lienzo; dx, dy: dónde empieza el mapa
    const s = sello(), base = x.getTransform(), alfa = x.globalAlpha;
    for (const p of lista) {
      if (!p.w) continue;
      const v = Math.hypot(p.w[0], p.w[1]) || 1, u = p.w[0] / v, q = -p.w[1] / v, l = largo(v);
      x.globalAlpha = alfa * .9 * Math.max(0, Math.min(1, p.edad * 1.6, (p.dura - p.edad) * 1.6));
      x.setTransform(base.a * u, base.d * q, -base.a * q, base.d * u, base.e + (p.x + dx) * base.a, base.f + (p.y + dy) * base.d);
      x.drawImage(s, -l * k, -2.2 * k, l * k, 4.4 * k);
    }
    x.setTransform(base); x.globalAlpha = alfa;
  }

  // ---------------------------------------------------------------- En la página
  function paso(dt) {
    const [W, H] = vista.tam;
    avanzar(puntos, campo, W, H, dt);
    ctx.clearRect(0, 0, W, H); dibujar(ctx, puntos, 1, 0, 0);
  }
  function acomodar() {                              // el lienzo sobre lo que se ve. Al arrastrar, los trazos se corren con el mapa
    // Solo la parte de la zona del radar que se ve: en PC el mapa tiene franjas vacías a los lados, y ahí va la elección de altura
    const map = P.A.map, z = map.getSize(), d = Math.min(2, window.devicePixelRatio || 1), [[zs, zo], [zn, ze]] = RADAR.vista;
    const a = map.latLngToContainerPoint([zn, zo]), b = map.latLngToContainerPoint([zs, ze]), x0 = Math.max(0, Math.floor(a.x)), y0 = Math.max(0, Math.floor(a.y));
    const W = Math.max(1, Math.min(z.x, Math.ceil(b.x)) - x0), H = Math.max(1, Math.min(z.y, Math.ceil(b.y)) - y0), hora = horaDe(cuadro);
    const clave = [W, H, map.getZoom(), hora, datos.hecho].join(), origen = map.containerPointToLayerPoint([x0, y0]);
    const firma = clave + origen + capa;
    if (vista && vista.firma === firma) return;
    const corrido = vista && vista.clave === clave ? vista.origen.subtract(origen) : null;
    if (lienzo.width !== Math.round(W * d) || lienzo.height !== Math.round(H * d)) { lienzo.width = Math.round(W * d); lienzo.height = Math.round(H * d); lienzo.style.width = W + "px"; lienzo.style.height = H + "px"; }
    L.DomUtil.setPosition(lienzo, origen);
    campo = preparar(hora, W, H, (x, y) => { const q = map.containerPointToLatLng([x + x0, y + y0]); return [q.lat, q.lng]; });
    ctx.setTransform(d, 0, 0, d, 0, 0);
    const lugar = [W, H, map.getZoom()].join() + origen;
    if (corrido) puntos.forEach(p => { p.x += corrido.x; p.y += corrido.y; });
    // Si solo cambió la hora o la altura, los trazos siguen donde estaban y toman el viento nuevo: no parpadean al reproducir
    else if (!vista || vista.lugar !== lugar) puntos = Array.from({ length: cuantos(W, H) }, () => nacer(W, H, true));
    vista = { firma, clave, origen, lugar, tam: [W, H] };
    paso(0);
  }
  function limpiar() { clearTimeout(espera); cancelAnimationFrame(turno); if (vista) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, lienzo.width, lienzo.height); vista = null; puntos = []; } }
  function seguir(ahora) {                           // como movimiento.js: espera con setTimeout, no pide dibujo en cada refresco de pantalla
    const map = P.A.map, r = lienzo.parentNode && map.getContainer().getBoundingClientRect(), fuera = !r || r.bottom < 0 || r.top > window.innerHeight;
    if (!fuera && !map._animatingZoom) paso(Math.min(.1, (ahora - antes) / 1000));
    antes = ahora;
    espera = setTimeout(() => { turno = requestAnimationFrame(seguir); }, fuera ? 400 : PAUSA - 8);
  }
  function pintar(c) {                               // lo llama mejoras.js cada vez que cambia el cuadro, y aquí al mover el mapa
    if (!HAY || !P) return;
    cuadro = c;
    ponerCaja();
    clearTimeout(espera); cancelAnimationFrame(turno);
    velo.style.opacity = visible() ? 1 : 0;
    if (!visible() || P.A.map.getSize().x < 20) { limpiar(); return; }
    acomodar();
    if (!quieto.matches) { antes = performance.now(); espera = setTimeout(() => { turno = requestAnimationFrame(seguir); }, PAUSA - 8); }
  }

  // ---------------------------------------------------------------- En la imagen, el video y el GIF
  // pos(lat, lon) da píxeles; caja: [x0, y0, x1, y1] del mapa. Devuelve quién dibuja: dibujar(contexto, cuadro, segundo)
  function paraVideo(lista, pos, [x0, y0, x1, y1]) {
    if (!lista.some(visible)) return null;
    const W = x1 - x0, H = y1 - y0, [[s, o], [n, e]] = RADAR.vista, xo = pos(n, o)[0], xe = pos(n, e)[0];
    const lats = Array.from({ length: 121 }, (_, i) => n + .5 - i * (n - s + 1) / 120), ys = lats.map(l => pos(l, o)[1] - y0);      // de píxel a latitud
    const donde = (x, y) => { let i = 1; while (i < 120 && ys[i] < y) i++; return [lats[i - 1] + (lats[i] - lats[i - 1]) * (y - ys[i - 1]) / (ys[i] - ys[i - 1]), o + (x + x0 - xo) / (xe - xo) * (e - o)]; };
    const campos = new Map(), campoDe = c => { const h = horaDe(c); if (h < 0) return null; if (!campos.has(h)) campos.set(h, preparar(h, W, H, donde)); return campos.get(h); };
    const van = Array.from({ length: cuantos(W, H) }, () => nacer(W, H, true));
    let hecho = null;
    return { dibujar(x, c, t) {
      const f = campoDe(c);
      if (!f) return;
      if (hecho === null) for (let i = 0; i < 30; i++) avanzar(van, f, W, H, .1);      // empieza con el mapa ya parejo
      avanzar(van, f, W, H, hecho === null ? 0 : Math.max(0, t - hecho)); hecho = t;
      dibujar(x, van, 1.15, x0, y0);
    } };
  }
  // Las nubes, algo más oscuras: sobre un blanco pleno los trazos no se leerían. La lluvia no se toca. Lo mismo en lo exportado
  function sombrear(x, c, a, b, w, h) { if (visible(c)) { x.fillStyle = "rgba(11,15,20," + SOMBRA + ")"; x.fillRect(a, b, w, h); } }
  const nota = c => visible(c) ? "Viento a " + CAPAS[capa].km + " km de altura, calculado (modelo ECMWF, Open-Meteo). No es el rumbo de la lluvia" : "";

  // ---------------------------------------------------------------- Botón, elección de altura y datos
  function ponerCaja() {
    if (!caja) return;
    caja.hidden = !encendido();
    if (caja.hidden) return;
    const falta = !!datos && horaDe(cuadro) < 0;
    caja.querySelector("span").textContent = falta ? "Viento no disponible" : demora && !datos ? "Cargando viento…" : "Viento a";
    caja.querySelectorAll("button").forEach(b => { const si = b.dataset.v === capa; b.hidden = falta; b.setAttribute("aria-pressed", si); b.style.color = si ? "" : "rgb(" + CAPAS[b.dataset.v].color + ")"; b.style.background = si ? "rgb(" + CAPAS[b.dataset.v].color + ")" : ""; });
  }
  // Qué hace cada viento: al pasar el mouse o llegar con el teclado, mientras se está ahí; al tocar o encender, unos segundos
  let oculta = 0, demora = false;                    // demora: el archivo tarda más de lo normal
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
    if (!datos) setTimeout(() => { demora = true; ponerCaja(); }, 1500);
    try {
      const r = await Paquetes.bajar(CARPETA + "vientos.json", { cache: "no-cache" });
      if (!r.ok) throw new Error(r.status);
      datos = await r.json(); pedido = Date.now(); if (cuadro) pintar(cuadro); programar();
    } catch (e) { console.warn("Sin vientos por ahora:", e); clearTimeout(reloj); reloj = setTimeout(traer, 20000); }
    ocupado = false;
  }
  const alDia = () => { if (encendido()) { if (Date.now() - pedido >= CADA) traer(); else programar(); } };
  function poner(c) {
    capa = c; if (c) ultima = c; else clearTimeout(reloj);
    boton().classList.toggle("activo", !!c); Gustos.guardar("viento", c || "");
    Movimiento.callar(!!c);                          // y vuelve como estaba al apagar el viento
    if (c) alDia();
    if (cuadro) pintar(cuadro);                      // solo el viento: redibujar todo el mapa lo haría parpadear
  }
  function apagar() { if (encendido()) poner(null); }
  function iniciar(compartido) {
    if (!HAY) return;
    P = compartido;
    const map = P.A.map, panel = map.createPane("vientos");
    panel.style.zIndex = 640; panel.style.pointerEvents = "none";
    velo = map.createPane("velo"); velo.style.zIndex = 351; velo.style.cssText += ";pointer-events:none;opacity:0;transition:opacity .35s";      // sobre las nubes, bajo la lluvia
    L.rectangle(RADAR.vista, { pane: "velo", renderer: L.svg({ pane: "velo", padding: 1 }), stroke: false, fillColor: "#0b0f14", fillOpacity: SOMBRA, interactive: false }).addTo(map);
    lienzo = L.DomUtil.create("canvas", "leaflet-zoom-hide", panel); ctx = lienzo.getContext("2d");
    map.on("moveend resize", () => { if (cuadro && encendido()) pintar(cuadro); });
    quieto.addEventListener("change", () => { if (cuadro) pintar(cuadro); });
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
    document.getElementById("mapas").appendChild(caja);      // fuera del mapa, para que nada de lo que ahí se dibuja lo toque

    const b = document.createElement("button");
    b.id = "btnViento"; b.title = "Hacia dónde va el viento a 4 o 10 km de altura, según el modelo europeo";
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.500 9h11.500a3 3 0 1 0-3-3M2.500 13.500h16a3 3 0 1 1-3 3M2.500 18h7.500a2.300 2.300 0 1 1-2.300 2.300"/></svg>Viento';
    b.onclick = () => { poner(encendido() ? null : ultima); explicar(capa, 6000); };
    document.getElementById("btnMovimiento").after(b);
    if (CAPAS[Gustos.viento]) { capa = ultima = Gustos.viento; b.classList.add("activo"); Movimiento.callar(true); alDia(); ponerCaja(); }
    document.addEventListener("visibilitychange", alDia);

    const l = document.createElement("div");
    l.innerHTML = "<h3>Viento · modelo europeo</h3>" + Object.values(CAPAS).map(q => '<div class="clase"><canvas width="72" height="40" style="width:36px;height:20px;flex:none"></canvas><b>A ' + q.km + " km</b><span>" + q.que[0].toLowerCase() + "</span></div>").join("") +
      '<p class="nota" style="margin-top:4px">Los vientos medios suelen mover la lluvia; los altos, las nubes altas. Los trazos avanzan hacia donde va el viento; más largos y rápidos, más fuerte. Es un cálculo, no una medición, y <b>no dice hacia dónde irá la lluvia</b>: una tormenta también avanza porque nace lluvia nueva en su borde. ' +
      "A 4 km puede haber zonas sin trazos: ahí los modelos no coinciden. Al encenderlo se oculta el movimiento de la lluvia y las nubes se oscurecen un poco. Modelo ECMWF, con datos de " +
      '<a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a> (CC BY 4.0).</p>';
    document.getElementById("dato").before(l);
    l.querySelectorAll("canvas").forEach((q, i) => {      // la muestra de cada color
      const x = q.getContext("2d"), antesDe = capa; x.scale(2, 2); capa = Object.keys(CAPAS)[i];
      dibujar(x, [[20, 5], [32, 11], [17, 16]].map(([a, y]) => ({ x: a, y, w: [16, 0], edad: 1, dura: 2 })), 1, 0, 0); capa = antesDe;
    });
  }
  return { iniciar, apagar, pintar, encendido, visible, paraVideo, sombrear, nota };
})();
