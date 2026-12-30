/* Escena de los videos narrados. generar.py abre la página (web/) en un Chrome sin ventana, carga este archivo y le pide:
     VIDEO.secos(lugares) cuáles no tuvieron lluvia del radar encima en todas esas horas (escoge detectar.py; aquí se confirma)
     VIDEO.preparar(plan) con las frases ya grabadas: calcula la cámara y abre imágenes y mapa
     VIDEO.cuadro(n)      dibuja el cuadro n y lo manda al servidor de generar.py, que lo pasa a ffmpeg
   Usa las mismas piezas que la página: Mapa, Lluvia, Paquetes, Acumulado y Cabecera. */
window.VIDEO = (() => {
  "use strict";
  const W = 1080, H = 1920, S = 2.2, w = W / S, h = H / S;            // se dibuja en unidades de S píxeles, como en un celular
  const TOP = 480 / S, ALTO = 1170 / S;                               // franja del mapa; arriba el logo, abajo la leyenda
  const LETRA = "Roboto, system-ui, sans-serif", U = Mapa.U, V = Mapa.V;
  const ECUADOR = new Set(["Machala", "Loja", "Macará", "Cariamanga", "Huaquillas", "Santa Rosa", "Pasaje", "Piñas", "Celica", "Catacocha", "Catamayo", "Zamora"]);
  const entre = (v, a, b) => Math.max(0, Math.min(1, (v - a) / (b - a))), suave = x => x * x * (3 - 2 * x);
  const km = (a, b, c, d) => Math.hypot(a - c, (b - d) * Math.cos(a * Math.PI / 180)) * 111.2;
  let P = null;                                                       // el plan: guion.tiempos
  const cuadros = () => (window.CUADROS || []).filter(c => !c.sinRadar && c.radar_limites).sort((a, b) => a.radar_utc.localeCompare(b.radar_utc));

  const abiertas = new Map();
  const abrir = url => {
    if (!abiertas.has(url)) abiertas.set(url, new Promise((si, no) => Paquetes.pedir(url, u => { const im = new Image(); im.src = u; im.decode().then(() => si(im), () => no(new Error("no abre " + url))); })));
    return abiertas.get(url);
  };
  const nubes = c => c.sat && (P && P.nubes === "infrarrojo" ? c.sat.replace("_sat.png", "_sat_senamhi.png") : c.sat);                                           // en azul, como abre la página: en infrarrojo el verde y el amarillo de las nubes parecen lluvia

  // ---------------------------------------------------------------- Lo medido
  // Clase de lluvia (0 seco … 5 muy fuerte) de cada punto de un cuadro
  const tonos = Lluvia.CLASES.map(c => { const m = Math.max(...c.color); return c.color.map(x => x / m); });
  async function clases(c) {
    const im = await abrir(c.radar), n = im.naturalWidth, q = document.createElement("canvas"); q.width = n; q.height = im.naturalHeight;
    const x = q.getContext("2d", { willReadFrequently: true }); x.drawImage(im, 0, 0);
    const d = x.getImageData(0, 0, n, q.height).data, r = new Uint8Array(n * q.height), vistos = new Map();
    for (let i = 0; i < r.length; i++) {
      if (d[i * 4 + 3] < 128) continue;
      const k = d[i * 4] << 16 | d[i * 4 + 1] << 8 | d[i * 4 + 2];
      if (!vistos.has(k)) {
        const p = [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]], m = Math.max(...p) || 1; let mejor = 0, menos = 9;
        tonos.forEach((t, j) => { const e = t.reduce((a, v, l) => a + (v - p[l] / m) ** 2, 0); if (e < menos) { menos = e; mejor = j + 1; } });
        vistos.set(k, mejor);
      }
      r[i] = vistos.get(k);
    }
    return { r, n, alto: q.height, l: c.radar_limites };
  }
  // Parte del entorno de un lugar (radio en km) con lluvia de esa clase o más
  function parte(m, lat, lon, radio, clase) {
    const px = m.alto / (m.l.norte - m.l.sur), cx = (lon - m.l.oeste) / (m.l.este - m.l.oeste) * m.n, cy = (m.l.norte - lat) * px, R = Math.max(1, radio / 111.2 * px);
    let hay = 0, van = 0;
    for (let y = Math.floor(cy - R); y <= cy + R; y++) for (let x = Math.floor(cx - R); x <= cx + R; x++) {
      if (x < 0 || y < 0 || x >= m.n || y >= m.alto || (x - cx) ** 2 + (y - cy) ** 2 > R * R) continue;
      van++; if (m.r[y * m.n + x] >= clase) hay++;
    }
    return van ? hay / van : 0;
  }
  // Donde el radar no ve bien (cerros) no se puede decir que no llueve
  function tapado(lat, lon) {
    const dx = (lon - RADAR.lon) * RADAR.gradoLon, dy = (lat - RADAR.lat) * RADAR.gradoLat, d = Math.hypot(dx, dy), az = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
    return d > RADAR.km || RADAR.tapado.some(([a, l]) => { const i = Math.floor(((az - a + 360) % 360) / .5); return i < l.length && d >= l[i]; });
  }

  async function secos(lugares) {
    const lista = cuadros(), paso = Math.max(1, Math.floor(lista.length / 40)), quedan = new Set(lugares.map(q => q.lugar).filter((n, i) => !tapado(...lugares[i].sitio)));
    for (let i = lista.length - 1; i >= 0 && quedan.size; i -= paso) {
      const m = await clases(lista[i]); abiertas.delete(lista[i].radar);
      lugares.forEach(q => { if (quedan.has(q.lugar) && parte(m, ...q.sitio, 5, 2) > .02) quedan.delete(q.lugar); });
    }
    return [...quedan];
  }

  // Hora a hora, qué parte de los alrededores de un lugar tenía lluvia (y lluvia moderada o más) en el radar
  async function alrededor(lat, lon, km) { const o = []; for (const c of cuadros()) { const m = await clases(c); abiertas.delete(c.radar); o.push([c, parte(m, lat, lon, km, 1), parte(m, lat, lon, km, 3)]); } return o; }

  // Si en el último cuadro el radar ve lluvia encima de un lugar
  async function llueve(lat, lon) { const l = cuadros(); return parte(await clases(l[l.length - 1]), lat, lon, 5, 1) > .02; }

  // ---------------------------------------------------------------- Cámara
  let L_ = [], N_ = [], paso = null, vistas = new Map(), antes = null, k1 = 0, dom = null, camino = null, etiquetas = [], quieto = 0;
  const lienzo = document.createElement("canvas"); lienzo.width = W; lienzo.height = H;
  const X = lienzo.getContext("2d", { alpha: false });

  // Curva por puntos que nunca se pasa ni retrocede (Fritsch-Carlson), y después un suavizado: un solo movimiento, sin frenazos
  function curva(xs, ys) {
    const n = xs.length, d = [], m = new Array(n).fill(0);
    for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
    for (let i = 1; i < n - 1; i++) if (d[i - 1] * d[i] > 0) { const a = xs[i] - xs[i - 1], b = xs[i + 1] - xs[i], p = 2 * b + a, q = b + 2 * a; m[i] = (p + q) / (p / d[i - 1] + q / d[i]); }
    return x => {
      let i = 0; while (i < n - 2 && x > xs[i + 1]) i++;
      const g = xs[i + 1] - xs[i], t = entre(x, xs[i], xs[i + 1]);
      return (1 + 2 * t) * (1 - t) ** 2 * ys[i] + t * (1 - t) ** 2 * g * m[i] + t * t * (3 - 2 * t) * ys[i + 1] + t * t * (t - 1) * g * m[i + 1];
    };
  }
  function armarCamino(puntos) {                                      // [segundo, lat, lon, acercamiento]
    const f = [1, 2, 3].map(j => curva(puntos.map(p => p[0]), puntos.map(p => p[j])));
    const liso = (g, t) => { let a = 0, b = 0; for (let j = -12; j <= 12; j++) { const e = Math.exp(-j * j / 72); a += e * g(t + j * .045); b += e; } return a / b; };
    return t => f.map(g => liso(g, t));
  }
  // Qué parte del mapa se ve en el segundo t. Nunca sale de lo que cubre el radar
  function vista(t) {
    const [la, lo, z] = camino(t), k = k1 * 2 ** z, ax = w / 2 / k, ay = ALTO / 2 / k;
    const u = Math.max(dom[0] + ax, Math.min(dom[2] - ax, U(lo))), v = Math.max(dom[1] + ay, Math.min(dom[3] - ay, V(la)));
    return { s: t, z: Math.max(0, z), t: { k, x: w / 2 - u * k, y: TOP + ALTO / 2 - v * k }, v: [u - ax, v - ay, u + ax, v + ay] };
  }

  // Un video puede mostrar el mapa más de una vez, cada vez con sus nubes, su lluvia y sus horas (d.mapa)
  function usar(m) { const q = vistas.get(m); if (!q) return; P.nubes = m.nubes; P.radarDesde = m.radarDesde; N_ = q.nubes; paso = q.paso; }
  async function preparar(plan) {
    P = plan; vistas = new Map();
    const mapas = (P.dibujos || []).map(d => d.mapa).filter(Boolean);
    if (mapas.length) P.hora = mapas.flatMap(m => m.hora);
    const f = new FontFace("Roboto", "url(/__video/Roboto-Bold.ttf)"); await f.load(); document.fonts.add(f);
    // Desde un rato antes de que empezara hasta ahora, con todos los cuadros: si se saltan algunos, la lluvia avanza a tirones
    const de = Math.min(...P.hora.map(q => q[1])) * 3600000;
    L_ = cuadros().filter(c => Date.parse(c.radar_utc) >= de - 1200000);
    L_.forEach(c => { c.ms = Date.parse(c.radar_utc); });
    const l = L_[L_.length - 1].radar_limites;
    dom = [U(l.oeste), V(l.norte), U(l.este), V(l.sur)]; k1 = ALTO / (dom[3] - dom[1]);
    for (const c of L_) c.im = await abrir(c.radar);
    const cargarNubes = async () => {
    N_ = [];
    for (const c of L_) {
      const u = nubes(c), ms = Date.parse(c.sat_utc || c.radar_utc);
      if (u && !N_.some(q => q.u === u)) { const im = await abrir(u).catch(() => null); if (im) N_.push({ u, im, ms, l: c.sat_limites }); }
    }
    N_.sort((a, b) => a.ms - b.ms);
    return N_; };
    if (!mapas.length) await cargarNubes();
    for (const m of mapas) { P.nubes = m.nubes; const igual = mapas.find(o => vistas.has(o) && o.nubes === m.nubes); vistas.set(m, { nubes: igual ? vistas.get(igual).nubes : await cargarNubes(), paso: curva(m.hora.map(q => q[0]), m.hora.map(q => q[1])) }); }
    const mm = window.Acumulado.datos();
    E_ = mm ? mm.estaciones.map(e => ({ u: U(e.lo), v: V(e.la), mm: e.v.slice(-24).some(x => x > 0) })) : [];
    if (mapas.length) usar(mapas[0]); else paso = curva(P.hora.map(q => q[0]), P.hora.map(q => q[1]));
    camino = armarCamino(P.camara);
    for (quieto = 0; quieto < P.dura && vista(quieto).z >= .002;) quieto += .05;
    // Nombres: desde qué acercamiento cabe cada uno sin pisar a otro más importante. Así aparecen y no saltan
    X.setTransform(S, 0, 0, S, 0, 0);
    const paradas = new Set(P.frases.map(q => q.lugar).filter(Boolean)), propias = P.lugares.filter(q => ![...RADAR.ciudades, ...RADAR.cerca, ...RADAR.masCerca].some(c => c[0] === q[0]));
    const todas = [...propias, ...RADAR.ciudades, ...RADAR.cerca.filter(c => !ECUADOR.has(c[0])), ...RADAR.masCerca.filter(c => paradas.has(c[0]))].sort((a, b) => paradas.has(b[0]) - paradas.has(a[0]));
    etiquetas = [];
    todas.forEach(([n, la, lo], i) => {
      const grande = paradas.has(n), cuerpo = grande ? 15 : 12; X.font = "700 " + cuerpo + "px " + LETRA;
      const e = { n, u: U(lo), v: V(la), cuerpo, grande, an: X.measureText(n).width, z: grande || RADAR.ciudades.some(c => c[0] === n) ? -9 : 2 };
      for (const o of etiquetas) {
        const kx = (e.u > o.u ? o.an : e.an) + 14, ky = (e.cuerpo + o.cuerpo) / 2 + 4;
        e.z = Math.max(e.z, Math.log2(Math.min(kx / Math.abs(e.u - o.u), ky / Math.abs(e.v - o.v)) / k1));
      }
      if (e.z < 5) etiquetas.push(e);
    });
    for (let t = 0; t <= P.dura; t += .15) { const q = vista(t); await Promise.all([Mapa.cargar(q.v, q.z), Mapa.cargar(q.v, q.z + .4)]); }
    await Mapa.cargar(vista(P.dura).v, 0);
    return { cuadros: L_.length, camino: Array.from({ length: Math.ceil(P.dura * 4) }, (_, i) => camino(i / 4).map(x => +x.toFixed(3))) };
  }

  // ---------------------------------------------------------------- Mapa
  const nuevo = () => { const c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d"); x.setTransform(S, 0, 0, S, 0, 0); return x; };
  const capa = { lluvia: nuevo(), suelta: nuevo() }, fijas = {};
  const limpiar = x => { x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, W, H); x.restore(); };
  const caja = (l, t) => [U(l.oeste) * t.k + t.x, V(l.norte) * t.k + t.y, (U(l.este) - U(l.oeste)) * t.k, (V(l.sur) - V(l.norte)) * t.k];
  const FUERA = [0, 0, 0, 0];                                         // sin sitio para rótulos: los nombres los pone la escena
  const CAMBIOS = [1.3, 3.2];                                         // donde Mapa cambia de detalle: ahí se funden los dos

  function lineas(x, cual, q) {
    const pintar = (c, z) => cual === "bajo" ? Mapa.bajoLluvia(c, q.t, q.v, z, { radar: false }) : Mapa.sobreLluvia(c, q.t, q.v, z, [], FUERA, { radar: false });
    if (q.z < .002) {                                                 // el mapa ya no se mueve: se dibuja una vez
      if (!fijas[cual]) { fijas[cual] = nuevo(); pintar(fijas[cual], 0); }
      x.drawImage(fijas[cual].canvas, 0, 0, w, h);
      if (cual === "bajo") {                                          // y aparece la zona que el radar no ve bien
        if (!fijas.rayas) { fijas.rayas = nuevo(); Mapa.bajoLluvia(fijas.rayas, q.t, q.v, 0); }
        x.globalAlpha = suave(entre(q.s, quieto, quieto + .8)); x.drawImage(fijas.rayas.canvas, 0, 0, w, h); x.globalAlpha = 1;
      }
      return;
    }
    const c = CAMBIOS.find(a => Math.abs(q.z - a) < .3);
    if (!c) return pintar(x, q.z);
    pintar(x, Math.min(q.z, c - .001));
    limpiar(capa.suelta); pintar(capa.suelta, Math.max(q.z, c + .001));
    x.globalAlpha = suave(entre(q.z, c - .3, c + .3)); x.drawImage(capa.suelta.canvas, 0, 0, w, h); x.globalAlpha = 1;
  }
  function fronteras(x, q) {                                          // de lejos el mapa propio no trae límites: van los de la página
    const a = 1 - suave(entre(q.z, 1.1, 1.6)); if (!a) return;
    const trazo = (tipo, color, ancho, alfa) => {
      x.beginPath(); LIMITES[tipo].forEach(l => l.forEach((p, i) => x[i ? "lineTo" : "moveTo"](U(p[1]) * q.t.k + q.t.x, V(p[0]) * q.t.k + q.t.y)));
      x.strokeStyle = color; x.lineWidth = ancho; x.globalAlpha = alfa * a; x.stroke(); };
    x.lineJoin = "round";
    trazo("dep", "#0b0f14", 2.6, .55); trazo("dep", "#c3ccd8", 1, .8); trazo("pais", "#0b0f14", 4, .7); trazo("pais", "#ffffff", 1.6, 1);
    x.globalAlpha = 1;
  }
  function mapa(q, ms, ritmo, sinLluvia) {
    X.save(); X.beginPath(); X.rect(0, TOP, w, ALTO); X.clip();
    X.fillStyle = "#0b0f14"; X.fillRect(0, TOP, w, ALTO);
    X.imageSmoothingEnabled = true; X.imageSmoothingQuality = "high";
    if (N_.length) {
      let i = 0; while (i < N_.length - 2 && N_[i + 1].ms <= ms) i++;
      const a = N_[i], b = N_[Math.min(i + 1, N_.length - 1)], f = b === a ? 0 : entre(ms, a.ms, b.ms);
      X.drawImage(a.im, ...caja(a.l, q.t));
      if (f > .004) { X.globalAlpha = f; X.drawImage(b.im, ...caja(b.l, q.t)); X.globalAlpha = 1; }
    }
    lineas(X, "bajo", q);
    // La lluvia de cada instante mezcla los cuadros vecinos, cada uno con su peso. Cuanto más rápido corre el tiempo, más cuadros
    // entran: como la estela de una cámara, así fluye en vez de parpadear
    const y = capa.lluvia; limpiar(y);
    const ancho = Math.max(150000, Math.min(420000, ritmo * 1.6)), pesos = [];
    L_.forEach(c => { const p = Math.exp(-(((c.ms - ms) / ancho) ** 2) / 2); if (p > .06) pesos.push([c, p]); });
    if (!pesos.length) pesos.push([L_.reduce((a, b) => Math.abs(b.ms - ms) < Math.abs(a.ms - ms) ? b : a), 1]);
    const total = pesos.reduce((a, p) => a + p[1], 0);
    if (!sinLluvia) pesos.forEach(([c, p]) => {
      limpiar(capa.suelta); Lluvia.dibujar(capa.suelta, c.im, ...caja(c.radar_limites, q.t), P.nubes === "infrarrojo" ? "senamhi" : "azul");
      y.globalCompositeOperation = "lighter"; y.globalAlpha = p / total; y.drawImage(capa.suelta.canvas, 0, 0, w, h);
      y.globalAlpha = 1; y.globalCompositeOperation = "source-over"; });
    X.globalAlpha = sinLluvia ? 0 : Mapa.opacidadLluvia(q.z) * (P.radarDesde === undefined ? 1 : suave(entre(q.s, P.radarDesde, P.radarDesde + .8)));
    X.drawImage(y.canvas, 0, 0, w, h); X.globalAlpha = 1;
    fronteras(X, q); lineas(X, "alto", q);
    if (!P.sinEstaciones) estaciones(q);
    const hablan = new Set(P.carteles.filter(c => q.s >= c.ini && q.s < c.fin).map(c => c.lugar));      // su nombre ya va en el cartel
    X.textAlign = "left"; X.textBaseline = "middle"; X.lineJoin = "round";
    etiquetas.forEach(e => {
      if (hablan.has(e.n)) return;
      const x = e.u * q.t.k + q.t.x, y = e.v * q.t.k + q.t.y, alfa = entre(q.z, e.z, e.z + .25);
      if (!alfa || x < -90 || x > w + 5 || y < TOP - 10 || y > TOP + ALTO + 10) return;
      X.globalAlpha = alfa;
      X.beginPath(); X.arc(x, y, e.grande ? 4 : 2.7, 0, 7); X.fillStyle = "#fff"; X.fill(); X.lineWidth = 1.4; X.strokeStyle = "#0b0f14"; X.stroke();
      X.font = "700 " + e.cuerpo + "px " + LETRA; X.lineWidth = 3.4; X.strokeStyle = "rgba(8,12,18,.92)"; X.fillStyle = "#fff";
      X.strokeText(e.n, x + 8, y); X.fillText(e.n, x + 8, y); });
    X.globalAlpha = 1; X.restore();
  }

  // ---------------------------------------------------------------- Marco y carteles
  const logo = [...document.querySelectorAll("#marcaRadar svg path")].map(p => [new Path2D(p.getAttribute("d")), p.id === "gota" ? "#27a4f2" : "#ffffff"]);
  const centrado = (s, y, cuerpo, color, alfa) => { X.font = "700 " + cuerpo + "px " + LETRA; X.textAlign = "center"; X.textBaseline = "middle"; X.fillStyle = color; X.globalAlpha = alfa === undefined ? 1 : alfa; X.fillText(s, w / 2, y); X.globalAlpha = 1; };
  const lima = (f, o) => new Date(f).toLocaleString("es-PE", { timeZone: "America/Lima", ...o });
  // La escala del infrarrojo, la misma de la página (LEYENDAS.senamhi)
  const NUBES = [["#7122bb", 0.0], ["#d944f2", 0.06], ["#e43432", 0.1], ["#fe7c7a", 0.14], ["#0135dc", 0.18], ["#00bdff", 0.25], ["#04d306", 0.29], ["#aafe2d", 0.33], ["#a4a401", 0.39], ["#fdb01b", 0.43], ["#b25c14", 0.5], ["#422303", 0.57], ["#787878", 0.6], ["#000", 1.0]];
  function leyendaNubes(y0) {
    const a = 300, x = (w - a) / 2, d = X.createLinearGradient(x, 0, x + a, 0);
    NUBES.forEach(([c, k]) => d.addColorStop(k, c)); X.fillStyle = d; X.fillRect(x, y0 + 14, a, 9);
    X.font = "700 10.5px " + LETRA; X.fillStyle = "#cdd1d6"; X.textAlign = "left"; X.fillText("Nubes altas", x, y0 + 33); X.textAlign = "right"; X.fillText("Nubes bajas o cielo despejado", x + a, y0 + 33);
  }
  function marco(ms, t) {
    X.fillStyle = "#0b0f14"; X.fillRect(0, 0, w, TOP); X.fillRect(0, TOP + ALTO, w, h - TOP - ALTO);
    if (P.dibujos) { X.save(); X.scale(1 / S, 1 / S); DIBUJO.marca(X, P.marca); X.restore(); }
    else { const e = 176 / 2615; X.save(); X.translate((w - 176) / 2, 34); X.scale(e, e); logo.forEach(([p, c]) => { X.fillStyle = c; X.fill(p, "evenodd"); }); X.restore(); }
    const f = Math.round(ms / 300000) * 300000;
    const cuando = lima(f, { hour: "numeric", minute: "2-digit", hour12: true }) + "  ·  " + lima(f, { day: "numeric", month: "long" });
    if (P.dibujos) { X.font = "700 16px " + LETRA; X.textAlign = "right"; X.textBaseline = "middle"; X.fillStyle = "#dfe5ea"; X.fillText(cuando, w - 120 / S, 243 / S); } else centrado(cuando, 95, 17, "#ebeff3");
    const y0 = TOP + ALTO, n = Lluvia.CLASES, an = 66, x0 = (w - an * n.length) / 2;
    const soloNubes = P.nubes === "infrarrojo" && t < P.radarDesde;      // sin la lluvia encima, la leyenda es la de las nubes: un rojo de nubes no es lluvia fuerte
    if (soloNubes) leyendaNubes(y0);
    else n.forEach((c, i) => { X.fillStyle = Lluvia.css(c); X.fillRect(x0 + i * an + 2, y0 + 14, an - 4, 9); X.font = "700 10.5px " + LETRA; X.textAlign = "center"; X.fillStyle = "#cdd1d6"; X.fillText(c.nombre, x0 + (i + .5) * an, y0 + 33); });
    centrado("En la zona rayada el radar no ve bien: ahí puede llover sin que salga", y0 + 82, 10, "#cdd1d6", soloNubes ? 0 : suave(entre(t, quieto, quieto + .8)));
    centrado("Fuente: Senamhi · satélite GOES-19 de NOAA", y0 + 53, 10.5, "#9ba5af");
    centrado("Mapa: © OpenMapTiles © OpenStreetMap", y0 + 67, 9.5, "#7d8791");
  }
  // Las estaciones de Senamhi: una gota en cada una, sin número, celeste si le cayó algo en esas horas y gris si no. Solo lleva su número
  // aquella de la que se está hablando (cartel)
  let E_ = [];
  function gota(x, y, r, color) {
    X.beginPath(); X.moveTo(x, y - r * 1.35); X.bezierCurveTo(x + r * .5, y - r * .5, x + r, y - r * .1, x + r, y + r * .3); X.arc(x, y + r * .3, r, 0, Math.PI);
    X.bezierCurveTo(x - r, y - r * .1, x - r * .5, y - r * .5, x, y - r * 1.35); X.fillStyle = color; X.fill();
  }
  function estaciones(q) {
    X.save(); X.beginPath(); X.rect(0, TOP, w, ALTO); X.clip();
    const r = 4 + 1.6 * entre(q.z, 0, 1.6);
    E_.forEach(e => {
      const x = e.u * q.t.k + q.t.x, y = e.v * q.t.k + q.t.y; if (x < -9 || x > w + 9 || y < TOP - 9 || y > TOP + ALTO + 9) return;
      X.beginPath(); X.arc(x, y, r + 4, 0, 7); X.fillStyle = "rgba(9,20,32,.88)"; X.fill(); X.lineWidth = 1.2; X.strokeStyle = e.mm ? "#5fc3ff" : "#8c99a8"; X.stroke();
      gota(x, y, r * .72, e.mm ? "#5fc3ff" : "#8c99a8");
    });
    X.restore();
  }
  // Lo que se dice, escrito: mucha gente mira sin sonido. Va arriba del mapa, donde ninguna red social pone sus botones
  function subtitulo(f, t) {
    const a = Math.min(suave(entre(t, f.ini - .1, f.ini + .1)), 1 - suave(entre(t, f.fin + .05, f.fin + .25))); if (a <= 0) return;
    const n = 19, lineas = [""]; X.save(); X.font = "700 " + n + "px " + LETRA; X.textAlign = "center"; X.textBaseline = "middle";
    (f.texto || f.voz).split(" ").forEach(p => { const u = lineas.length - 1, s = (lineas[u] + " " + p).trim(); if (X.measureText(s).width > w - 76) lineas.push(p); else lineas[u] = s; });
    const an = Math.max(...lineas.map(s => X.measureText(s).width)) + 32, al = lineas.length * 26 + 18, y = TOP + 16;
    X.globalAlpha = a; X.beginPath(); X.roundRect((w - an) / 2, y, an, al, 12); X.fillStyle = "rgba(11,15,20,.86)"; X.fill(); X.fillStyle = "#fff";
    lineas.forEach((s, i) => X.fillText(s, w / 2, y + 22.5 + i * 26)); X.restore();
  }
  // cartel: { titulo, dato, nota, color, punto }. Sale sobre su estación y se mueve con ella; entra y sale con la frase. Con serie
  // [[hora, mm acumulados]] el dato sube con la hora del mapa
  function cartel(c, t, ms, q) {
    const a = Math.min(suave(entre(t, c.ini, c.ini + .35)), 1 - suave(entre(t, c.fin - .3, c.fin))); if (a <= 0) return;
    X.save(); X.globalAlpha = a; X.translate(0, (1 - a) * 8);
    let dato = c.dato;
    if (c.serie) { const q = c.serie.filter(p => p[0] * 3600000 <= ms + 1000).pop(); dato = (q ? q[1] : 0).toFixed(1).replace(".", ",") + " mm"; }
    const medir = (s, n) => { X.font = "700 " + n + "px " + LETRA; return X.measureText(s).width; };
    const nota = c.notas ? c.notas.filter(q => t >= q[0]).pop() : [0, c.nota, "#cdd1d6"];
    const an = Math.max(medir(c.titulo, 17), medir(c.serie ? c.serie[c.serie.length - 1][1].toFixed(1) + " mm" : dato, 32), medir(c.notas ? c.notas[c.notas.length - 1][1] : c.nota || "", 13)) + 34, al = c.nota ? 92 : 74;
    const px = U(c.punto[1]) * q.t.k + q.t.x, py = V(c.punto[0]) * q.t.k + q.t.y, seca = dato === "0 mm", tono = seca ? "#8c99a8" : "#5fc3ff";
    const x = Math.max(10, Math.min(w - an - 10, px - an / 2)), y = py - 22 - al;
    X.beginPath(); X.moveTo(px - 8, y + al - 1); X.lineTo(px, py - 10); X.lineTo(px + 8, y + al - 1); X.fillStyle = tono; X.fill();
    X.beginPath(); X.roundRect(x, y, an, al, 13); X.fillStyle = seca ? "rgba(28,34,42,.96)" : "rgba(9,44,74,.96)"; X.fill(); X.lineWidth = 2; X.strokeStyle = tono; X.stroke();
    X.beginPath(); X.arc(px, py, 9, 0, 7); X.fillStyle = "#0b1a28"; X.fill(); X.lineWidth = 2; X.strokeStyle = tono; X.stroke(); gota(px, py, 4.6, tono);
    const linea = (s, yy, n, color) => { X.font = "700 " + n + "px " + LETRA; X.textAlign = "center"; X.textBaseline = "middle"; X.fillStyle = color; X.fillText(s, x + an / 2, yy); };
    linea(c.titulo, y + 19, 17, "#dfe7ee"); linea(dato, y + 47, 32, "#ffffff"); if (nota[1]) linea(nota[1], y + 76, 13, nota[2] || "#cdd1d6");
    X.restore();
  }

  // Qué hora muestra el mapa en el segundo t (guion.tiempos). Antes del salto, la más fuerte; después solo avanza
  const reloj = t => Math.min(P.salto && t < P.salto.ini ? (P.salto.antes[0] + (P.salto.antes[1] - P.salto.antes[0]) * Math.max(0, t) / P.salto.ini) * 3600000 : paso(t) * 3600000, L_[L_.length - 1].ms);
  // Sin radar un buen rato (Senamhi se cae): no se inventa lo del medio, se avisa
  function corte(ms) {
    let a = 0; while (a < L_.length - 2 && L_[a + 1].ms <= ms) a++;
    const A = L_[a].ms, B = L_[Math.min(a + 1, L_.length - 1)].ms;
    return ms < A - 900000 || B - A > 45 * 60000 && ms > A + 600000 && ms < B - 600000;
  }
  function escena(t, ms) {
    const sin = corte(ms);
    mapa(vista(t), ms, Math.abs(reloj(t + 1 / P.fps) - reloj(t)) * (P.salto && Math.abs(t - P.salto.ini) < .05 ? 0 : 1), sin);
    if (sin) {
      X.beginPath(); X.roundRect(w / 2 - 98, TOP + ALTO - 48, 196, 30, 9); X.fillStyle = "rgba(11,15,20,.9)"; X.fill();
      centrado("Sin radar en estas horas", TOP + ALTO - 33, 14, "#ffd21f");
    }
  }
  // Con plan.dibujos = [{ escena, ini, fin, datos }] el mapa es solo una de las escenas ("mapa"); las demás las pone historia_dibujada.js
  let previa = null;
  function dibujar(t) {
    const D = P.dibujos; if (!D) return dibujarMapa(t);
    const i = Math.max(0, D.findLastIndex(d => t >= d.ini)), k = i ? suave(entre(t, D[i].ini, D[i].ini + .45)) : 1;
    const una = d => { if (d.escena !== "mapa") return DIBUJO.pintar(X, d.escena, Math.max(0, t - d.ini), d.fin - d.ini, { ...d.datos, marca: P.marca }); usar(d.mapa); dibujarMapa(t); (d.datos.textos || [{ ini: d.ini + .3, fin: d.fin, texto: d.datos.texto }]).forEach(q => rotulo(q.texto, entre(t, q.ini, q.ini + .3) * (1 - entre(t, q.fin - .3, q.fin)))); };
    if (k < 1) { una(D[i - 1]); previa = previa || nuevo(); limpiar(previa); previa.drawImage(lienzo, 0, 0, w, h); }
    una(D[i]);
    if (k < 1) { X.setTransform(S, 0, 0, S, 0, 0); X.globalAlpha = 1 - k; X.drawImage(previa.canvas, 0, 0, w, h); X.globalAlpha = 1; }
  }
  // texto: una línea o varias
  function rotulo(s, a) { X.save(); X.shadowColor = "rgba(0,0,0,.95)"; X.shadowBlur = 30; X.shadowOffsetY = 4; [].concat(s).forEach((l, i, t) => { for (let j = 0; j < 2; j++) centrado(l, (t.length > 1 ? 335 : 385) / S + i * 33, t.length > 1 ? 27 : 32, "#fff", suave(a)); }); X.restore(); }
  function dibujarMapa(t) {
    const ms = reloj(t), s = P.salto;
    X.setTransform(S, 0, 0, S, 0, 0); X.globalAlpha = 1; X.filter = "none";
    if (s && t >= s.ini && t < s.fin) {
      // De lo más fuerte a anoche: la escena se desenfoca y se apaga, sale la hora a la que vamos, y la tormenta aparece desde ahí
if (!antes) { escena(s.ini - .001, reloj(s.ini - .001)); antes = nuevo(); antes.drawImage(lienzo, 0, 0, w, h); }
      const f = entre(t, s.ini, s.fin), medio = .5, sale = f < medio;
      if (sale) { X.fillStyle = "#0b0f14"; X.fillRect(0, 0, w, h); } else escena(t, ms);
      const borroso = Math.sin(Math.PI * f), im = capa.salto || (capa.salto = nuevo());
      limpiar(im); im.drawImage(sale ? antes.canvas : lienzo, 0, 0, w, h);
      X.save(); X.beginPath(); X.rect(0, TOP, w, ALTO); X.clip();
      const e = 1 + .10 * (sale ? f : f - 1), cx = w / 2, cy = TOP + ALTO / 2;
      X.filter = "blur(" + (borroso * 16 * S).toFixed(1) + "px)";
      const m = 8 * borroso;                              // un poco más grande mientras está borroso: así no asoman los bordes
      X.drawImage(im.canvas, cx - cx * e - m, cy - cy * e - m, w * e + 2 * m, h * e + 2 * m); X.filter = "none";
      X.fillStyle = "rgba(8,12,18," + (.72 * borroso).toFixed(3) + ")"; X.fillRect(0, TOP, w, ALTO); X.restore();
      const a = suave(entre(f, .18, .38)) * (1 - suave(entre(f, .72, .95)));
      centrado(s.titulo, TOP + ALTO * .46, 40, "#ffffff", a); centrado(s.texto, TOP + ALTO * .46 + 36, 21, "#6cc6ff", a);
      marco(sale ? reloj(s.ini - .001) : Math.max(ms, L_[0].ms), t);
    } else { escena(t, ms); marco(Math.max(ms, L_[0].ms), t); }
    if (!(s && t >= s.ini && t < s.fin)) { const q = vista(t); P.carteles.forEach(c => cartel(c, t, ms, q)); }
    if (!P.dibujos) P.frases.forEach(f => subtitulo(f, t));
  }
  async function cuadro(i) {
    dibujar(i / P.fps);
    const b = await new Promise(r => lienzo.toBlob(r, "image/jpeg", .94));
    const r = await fetch("/__video/cuadro", { method: "POST", body: b }); if (!r.ok) throw new Error("cuadro " + i);
  }
  // Mientras un cuadro se comprime y viaja, no se dibuja otro: el orden importa
  const tramo = async (a, b) => { for (let i = a; i < b; i++) await cuadro(i); };
  // Minutos del hueco más largo entre dos cuadros del radar, de la hora a a la hora b
  function hueco(a, b) {
    const t = [a * 3600000, ...cuadros().map(c => Date.parse(c.radar_utc)).filter(x => x > a * 3600000 && x < b * 3600000), b * 3600000];
    return Math.round(Math.max(...t.slice(1).map((x, i) => x - t[i])) / 60000);
  }
  return { alrededor, radar: r => { P.radarDesde = r; }, secos, llueve, tapado, hueco, preparar, dibujar, tramo, lienzo, listo: () => cuadros().length > 0 && !!window.Acumulado.datos() };
})();
