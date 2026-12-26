/* Movimiento de la lluvia: estelas que salen del borde por donde avanzó cada mancha en los últimos 45 minutos.
   Lo mide movimiento.py y llega en estado.js: MOVIMIENTO = { radar_utc: [[vx, vy, [x, y, x, y, ...]], ...] },
   con vx al este y vy al sur en km/h, y los puntos en una malla de 241 x 241 sobre la imagen del radar.
   Más larga y más veloz = la lluvia fue más rápido. No es un pronóstico.
   MOVIMIENTO.quietas = { radar_utc: [[x, y, ...], ...] }: contorno de las manchas que casi no se mueven; ahí van puntos que laten.
   MOVIMIENTO.crecen = { radar_utc: [[x, y, rumbo, ...], ...] }: borde de las manchas que crecieron en los últimos 30 minutos sin
   rumbo claro; ahí van estelas cortas hacia afuera. rumbo: de 0 a 31, 0 = este, 8 = sur. */
window.Movimiento = (function () {
  "use strict";
  const MALLA = 241, VIDA = 2700, PAUSA = 45;       // cada estela dura 2,7 s; unos 20 dibujos por segundo
  const MAX_MANCHA = 30, MAX_TOTAL = 90, LATIDO = 4000;
  // [desde km/h, largo en px, avance en px por segundo, nombre, rango]
  const TRAMOS = [[0, 7, 5.5, "Lenta", "10 a 15 km/h"], [15, 14, 9.5, "Media", "15 a 30 km/h"], [30, 22, 14.5, "Rápida", "más de 30 km/h"]];
  const CRECE = [0, 5, 2.6], MAX_CRECE = 40;        // estelas cortas de la lluvia que creció: largo y avance, como en TRAMOS
  const quieto = window.matchMedia("(prefers-reduced-motion: reduce)");
  const lienzos = [];
  let P = null, ver = true, animando = false, estelas = [], puntos = [], activo = -1, reloj = 0, espera = 0;

  const tramo = v => TRAMOS.filter(t => v >= t[0]).pop();

  // x, y: punta de la estela. ux, uy: hacia dónde va. e: de 0 (nace) a 1 (se apaga)
  // borde: de 0 a 1, sombra oscura para que se distinga sobre caminos y nombres al acercar el mapa
  function trazar(ctx, x, y, ux, uy, largo, alfa, grosor, borde) {
    const linea = (color, a, ancho) => {
      const g = ctx.createLinearGradient(x - ux * largo, y - uy * largo, x, y);
      g.addColorStop(0, "rgba(" + color + ",0)"); g.addColorStop(1, "rgba(" + color + "," + a + ")");
      ctx.strokeStyle = g; ctx.lineWidth = ancho; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(x - ux * largo, y - uy * largo); ctx.lineTo(x, y); ctx.stroke();
    };
    grosor = grosor || 1.2;
    if (borde) linea("8,12,18", alfa * borde * .75, grosor + 2.4);
    linea("225,244,255", alfa, grosor);
  }

  // La lluvia que creció: rayita de un solo tono. Se distingue de las estelas de rumbo y cuesta menos dibujarla (sin degradado)
  function rayita(ctx, x, y, ux, uy, largo, alfa, grosor) {
    ctx.beginPath(); ctx.moveTo(x - ux * largo, y - uy * largo); ctx.lineTo(x, y); ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(8,12,18," + alfa * .7 + ")"; ctx.lineWidth = grosor + 2; ctx.stroke();
    ctx.strokeStyle = "rgba(225,244,255," + alfa + ")"; ctx.lineWidth = grosor; ctx.stroke();
  }

  function punto(ctx, x, y, r, alfa) {
    ctx.globalAlpha = alfa; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.fill();
  }

  function crear(map) {
    const pane = map.createPane("movimiento"), lienzo = L.DomUtil.create("canvas", "leaflet-zoom-hide", pane);
    pane.style.zIndex = 640; pane.style.pointerEvents = "none";
    const k = { map, lienzo, ctx: lienzo.getContext("2d") };
    map.on("zoomend resize moveend", () => { if (quieto.matches) pintarCuadro(performance.now()); });
    return k;
  }

  const quietasDe = c => ((window.MOVIMIENTO || {}).quietas || {})[c.radar_utc] || [];
  // Borde de cada mancha que creció: [x, y, hacia dónde (ux, uy)] por punto
  const crecenDe = c => (((window.MOVIMIENTO || {}).crecen || {})[c.radar_utc] || []).map(p => {
    const r = [];
    for (let i = 0; i < p.length; i += 3) { const a = p[i + 2] * Math.PI / 16; r.push([p[i], p[i + 1], Math.cos(a), Math.sin(a)]); }
    return r;
  });
  const lugar = (l, x, y) => [l.norte - (y + .5) / MALLA * (l.norte - l.sur), l.oeste + (x + .5) / MALLA * (l.este - l.oeste)];

  function preparar(c) {                            // las estelas y puntos de este cuadro, en latitud y longitud
    const l = c.radar_limites, manchas = (window.MOVIMIENTO || {})[c.radar_utc] || [];
    estelas = []; puntos = [];
    if (!l) return;
    for (const p of quietasDe(c)) for (let i = 0; i < p.length; i += 2) puntos.push({ q: L.latLng(lugar(l, p[i], p[i + 1])), fase: i / 2 * .618 % 1 });
    const crecen = crecenDe(c).flat(), salto = Math.max(1, crecen.length / MAX_CRECE);      // si son muchas, una de cada tantas
    for (let i = 0; i < crecen.length; i += salto) {
      const [x, y, ux, uy] = crecen[Math.floor(i)];
      estelas.push({ p: [x, y], l, ux, uy, largo: CRECE[1], avance: CRECE[2], fase: Math.random(), vuelta: -1, orden: 0, hay: false, lat: 0, lon: 0, crece: true });
    }
    for (const [vx, vy, p] of manchas) {
      const v = Math.hypot(vx, vy), t = tramo(v), n = Math.min(MAX_MANCHA, Math.max(4, Math.round(p.length * .6)));
      if (!v || !p.length) continue;
      for (let i = 0; i < n && estelas.length < MAX_TOTAL; i++)
        estelas.push({ p, l, ux: vx / v, uy: vy / v, largo: t[1], avance: t[2], fase: Math.random(), vuelta: -1, orden: i, hay: false, lat: 0, lon: 0 });
    }
  }
  // Nace justo delante de un punto del borde, al azar entre los que se están viendo
  function nacer(s, map, z, corrido) {
    const d = s.crece ? -.5 : 1;                    // las cortas salen pegadas al borde y siempre del mismo punto
    if (s.crece) corrido = 0;
    const donde = i => [s.l.norte - (s.p[i + 1] + .5 + s.uy * d) / MALLA * (s.l.norte - s.l.sur), s.l.oeste + (s.p[i] + .5 + s.ux * d) / MALLA * (s.l.este - s.l.oeste)];
    const vistos = [];
    for (let i = 0; i < s.p.length; i += 2) {
      const q = donde(i), c = map.latLngToContainerPoint(q);
      if (c.x > -20 && c.y > -20 && c.x < z.x + 20 && c.y < z.y + 20) vistos.push(q);
    }
    s.hay = s.orden < vistos.length * 3;            // si se ve poco borde, no se amontonan
    if (!s.hay) return;
    const q = vistos[Math.floor(Math.random() * vistos.length)], r = () => (Math.random() - .5) * corrido / MALLA;
    s.lat = q[0] + r() * (s.l.norte - s.l.sur); s.lon = q[1] + r() * (s.l.este - s.l.oeste);
  }

  // Para la imagen exportada: estelas quietas, una por punto de borde que entra en el recuadro [x0, y0, x1, y1].
  // Vacío si el botón está apagado. pos(lat, lon) da píxeles.
  function paraImagen(c, pos, caja) {
    const l = c.radar_limites, salida = [];
    if (!ver || !l || +document.getElementById("opRad").value === 0) return salida;
    const f = Math.min(6, 2 ** pos.acerc);
    for (const [vx, vy, p] of (window.MOVIMIENTO || {})[c.radar_utc] || []) {
      const v = Math.hypot(vx, vy), t = tramo(v), ux = vx / v, uy = vy / v;
      for (let i = 0; i < p.length; i += 2) {
        const q = pos(l.norte - (p[i + 1] + .5 + uy) / MALLA * (l.norte - l.sur), l.oeste + (p[i] + .5 + ux) / MALLA * (l.este - l.oeste));
        if (q[0] < caja[0] || q[1] < caja[1] || q[0] > caja[2] || q[1] > caja[3]) continue;
        const a = t[1] * f * (1 + (i / 2 * .618) % 1 * .9);      // escalonadas, para que no formen una fila
        salida.push([q[0] + ux * a, q[1] + uy * a, ux, uy, t[1] * f]);
      }
    }
    for (const [x, y, ux, uy] of crecenDe(c).flat()) {
      const q = pos(...lugar(l, x - ux * .5, y - uy * .5)), a = CRECE[1] * f;
      if (q[0] >= caja[0] && q[1] >= caja[1] && q[0] <= caja[2] && q[1] <= caja[3]) salida.push([q[0] + ux * a * 1.3, q[1] + uy * a * 1.3, ux, uy, a, 1]);      // el sexto dato: creció
    }
    for (const p of quietasDe(c)) for (let i = 0; i < p.length; i += 2) {
      const q = pos(...lugar(l, p[i], p[i + 1]));
      if (q[0] >= caja[0] && q[1] >= caja[1] && q[0] <= caja[2] && q[1] <= caja[3]) salida.push(q);      // solo x, y: es un punto
    }
    return salida;
  }
  function dibujarEnImagen(ctx, lista, acerc) {
    ctx.fillStyle = "#e1f4ff";
    lista.forEach(s => s.length === 6 ? rayita(ctx, s[0], s[1], s[2], s[3], s[4], 1, Math.min(2.6, 1.6 + .4 * acerc)) : s.length > 2 ? trazar(ctx, s[0], s[1], s[2], s[3], s[4], 1, Math.min(2.8, 1.5 + .6 * acerc), 1)
      : punto(ctx, s[0], s[1], Math.min(2.6, 1.6 + .4 * acerc), .9));
    ctx.globalAlpha = 1;
  }
  const textoPie = (hayEstelas, hayPuntos, hayCrecen) => [
    hayEstelas && (hayCrecen ? "Estelas: rumbo (45 min)" : "Estelas: rumbo de la lluvia en los últimos 45 min (larga = rápida)"),
    hayCrecen && (hayEstelas ? "Cortas alrededor: creció (30 min)" : "Estelas cortas alrededor: creció en los últimos 30 min"),
    hayPuntos && "Puntos: lluvia casi quieta"].filter(Boolean).join(" · ");
  const textoImagen = lista => textoPie(lista.some(s => s.length === 5), lista.some(s => s.length === 2), lista.some(s => s.length === 6));

  // Para el video y el GIF. Cada estela nace en el borde de la lluvia de ese momento y sigue viva durante varios cuadros,
  // así que no parpadean al cambiar de cuadro y se ve a la lluvia avanzar detrás. Solo usa lo medido hasta ese cuadro.
  // Vacío (null) si el botón está apagado o si en esas horas no hubo nada que mostrar.
  function paraVideo(lista, pos, caja) {
    if (!ver || +document.getElementById("opRad").value === 0) return null;
    const DURA = 1.3, f = Math.min(6, 2 ** pos.acerc), dentro = q => q[0] >= caja[0] && q[1] >= caja[1] && q[0] <= caja[2] && q[1] <= caja[3];
    const cuna = new Map();                         // de dónde puede nacer algo en cada cuadro, y cuántas a la vez
    lista.forEach(c => {
      const l = c.radar_limites, g = [], fijos = [];
      if (l) for (const [vx, vy, p] of (window.MOVIMIENTO || {})[c.radar_utc] || []) {
        const v = Math.hypot(vx, vy), t = tramo(v), ux = vx / v, uy = vy / v, bordes = [];
        if (!v) continue;
        for (let i = 0; i < p.length; i += 2) {
          const q = pos(l.norte - (p[i + 1] + .5 + uy) / MALLA * (l.norte - l.sur), l.oeste + (p[i] + .5 + ux) / MALLA * (l.este - l.oeste));
          if (dentro(q)) bordes.push(q);
        }
        if (bordes.length) g.push({ bordes, ux, uy, t, n: Math.min(MAX_MANCHA, Math.max(4, Math.round(p.length * .6)), bordes.length * 3) });
      }
      if (l) for (const p of crecenDe(c)) {
        const bordes = p.map(([x, y, ux, uy]) => [...pos(...lugar(l, x - ux * .5, y - uy * .5)), ux, uy]).filter(dentro);
        if (bordes.length) g.push({ bordes, t: CRECE, n: bordes.length * 1.3 });
      }
      if (l) for (const p of quietasDe(c)) for (let i = 0; i < p.length; i += 2) { const q = pos(...lugar(l, p[i], p[i + 1])); if (dentro(q)) fijos.push(q); }
      const suma = g.reduce((a, m) => a + m.n, 0), k = Math.min(1, MAX_TOTAL / (suma || 1));
      cuna.set(c, { g: g.map(m => ({ ...m, n: m.n * k })), fijos });
    });
    const todas = [...cuna.values()], texto = textoPie(todas.some(m => m.g.some(g => g.t !== CRECE)), todas.some(m => m.fijos.length), todas.some(m => m.g.some(g => g.t === CRECE)));
    if (!texto) return null;
    const vivas = [], al = a => a[Math.floor(Math.random() * a.length)], corrido = 600 / MALLA * f * .5;
    let antes = null;
    const nacen = (c, s, edad) => {                 // en s segundos nacen las justas para que siempre haya las mismas
      const cuantas = n => { const x = n * s / DURA; return Math.floor(x) + (Math.random() < x % 1 ? 1 : 0); }, m = cuna.get(c);
      m.g.forEach(g => { for (let i = cuantas(g.n); i > 0; i--) {
        const q = al(g.bordes), r = () => (Math.random() - .5) * corrido;
        vivas.push({ x: q[0] + r(), y: q[1] + r(), ux: q[2] ?? g.ux, uy: q[3] ?? g.uy, largo: g.t[1] * f, avance: g.t[2] * f, edad: edad(), crece: g.t === CRECE });
      } });
      for (let i = cuantas(m.fijos.length * .8); i > 0; i--) { const q = al(m.fijos); vivas.push({ x: q[0], y: q[1], largo: 0, edad: edad() }); }
    };
    return { texto,
      dibujar(ctx, c, t) {                          // t: segundo del video
        if (antes === null) nacen(c, DURA, () => Math.random() * DURA);      // arranca con las estelas ya repartidas
        else { const s = Math.max(0, t - antes); vivas.forEach(q => { q.edad += s; }); nacen(c, s, () => Math.random() * s); }
        antes = t;
        for (let i = vivas.length - 1; i >= 0; i--) if (vivas[i].edad >= DURA) vivas.splice(i, 1);
        const grosor = Math.min(2.8, 1.5 + .6 * pos.acerc);
        ctx.fillStyle = "#e1f4ff";
        vivas.forEach(q => {
          const e = q.edad / DURA, alfa = Math.min(1, Math.sin(Math.PI * e) * 1.4);
          if (!q.largo) return punto(ctx, q.x, q.y, Math.min(2.6, 1.6 + .4 * pos.acerc), alfa * .9);
          ctx.globalAlpha = 1;
          if (q.crece) { const r = q.avance * q.edad + q.largo; return rayita(ctx, q.x + q.ux * r, q.y + q.uy * r, q.ux, q.uy, q.largo, alfa, grosor); }
          const a = q.avance * q.edad;              // crece al nacer y avanza un poco más rápido que la lluvia
          trazar(ctx, q.x + q.ux * (a + q.largo * .5), q.y + q.uy * (a + q.largo * .5), q.ux, q.uy, q.largo * Math.min(1, .4 + e * 2.5), alfa, grosor, .8);
        });
        ctx.globalAlpha = 1;
      } };
  }

  function limpiar(k) { k.ctx.setTransform(1, 0, 0, 1, 0, 0); k.ctx.clearRect(0, 0, k.lienzo.width, k.lienzo.height); }
  function pintarCuadro(ahora) {
    const k = lienzos[activo];
    if (!k || !(estelas.length || puntos.length)) return;
    const z = k.map.getSize(), d = Math.min(2, window.devicePixelRatio || 1), W = Math.round(z.x * d), H = Math.round(z.y * d);
    if (k.lienzo.width !== W || k.lienzo.height !== H) {
      k.lienzo.width = W; k.lienzo.height = H; k.lienzo.style.width = z.x + "px"; k.lienzo.style.height = z.y + "px";
    }
    L.DomUtil.setPosition(k.lienzo, k.map.containerPointToLayerPoint([0, 0]));
    limpiar(k); k.ctx.scale(d, d);
    const acerc = Math.max(0, k.map.getZoom() - k.map.getMinZoom());
    const f = Math.min(6, 2 ** acerc), grosor = Math.min(2.8, 1.2 + .7 * acerc), borde = Math.min(1, acerc);   // crecen con el mapa
    const vista = k.map.getCenter() + "/" + acerc, otra = vista !== k.vista && !k.map._animatingZoom;
    if (otra) k.vista = vista;
    for (const s of estelas) {
      const u = ahora / VIDA + s.fase, vuelta = Math.floor(u), e = quieto.matches ? .55 : u - vuelta;
      if (s.vuelta < 0 || (vuelta !== s.vuelta && !quieto.matches) || (otra && !s.hay)) { s.vuelta = vuelta; nacer(s, k.map, z, 1 + Math.min(1, acerc / 2)); }
      if (!s.hay) continue;
      const q = k.map.latLngToContainerPoint([s.lat, s.lon]), a = s.avance * f * e * VIDA / 1000;
      if (q.x < -120 || q.y < -120 || q.x > z.x + 120 || q.y > z.y + 120) { s.vuelta = -1; continue; }   // quedó fuera: nace en lo que se ve
      if (s.crece) { const r = a + s.largo * f; rayita(k.ctx, q.x + s.ux * r, q.y + s.uy * r, s.ux, s.uy, s.largo * f, Math.min(1, Math.sin(Math.PI * e) * 2), Math.max(1.6, grosor * .9)); continue; }
      trazar(k.ctx, q.x + s.ux * a, q.y + s.uy * a, s.ux, s.uy, Math.min(s.largo * f, a), Math.min(1, Math.sin(Math.PI * e) * (1 + borde)), grosor, borde);
    }
    k.ctx.fillStyle = "#e1f4ff";
    const radio = Math.min(2.6, 1.4 + .4 * acerc);
    for (const s of puntos) {                       // laten despacio y sin moverse
      const q = k.map.latLngToContainerPoint(s.q), late = quieto.matches ? 1 : .5 - .5 * Math.cos((ahora / LATIDO + s.fase) * 6.2832);
      if (late > .03 && q.x > -5 && q.y > -5 && q.x < z.x + 5 && q.y < z.y + 5) punto(k.ctx, q.x, q.y, radio, late);
    }
    k.ctx.globalAlpha = 1;
  }
  // Espera con setTimeout y recién ahí pide el dibujo: pedirlo en cada refresco de pantalla (60 por segundo)
  // triplicaba el trabajo del celular. Con la pestaña oculta el navegador no dibuja y todo se detiene solo.
  function seguir(ahora) {
    const r = lienzos[activo].map.getContainer().getBoundingClientRect(), fuera = r.bottom < 0 || r.top > window.innerHeight;
    if (!fuera) pintarCuadro(ahora);
    espera = setTimeout(() => { reloj = requestAnimationFrame(seguir); }, fuera ? 400 : PAUSA - 8);
  }

  // Se llama con cada cuadro que se muestra y al pausar o reproducir
  function pintar(c, lado) {
    clearTimeout(espera); cancelAnimationFrame(reloj);
    lienzos.forEach(limpiar);
    const oculto = !ver || animando || !c || +document.getElementById("opRad").value === 0;
    activo = lado ? 1 : 0;                          // lado a lado: el mapa izquierdo es solo satélite
    if (oculto) { estelas = []; puntos = []; return; }
    preparar(c);
    if (!(estelas.length || puntos.length)) return;
    if (quieto.matches) pintarCuadro(performance.now()); else reloj = requestAnimationFrame(seguir);
  }
  function repintar() { if (P) { const e = P.estado(); pintar(e.cuadros[e.indice], e.lado); } }
  function reproduciendo(si) { if (si !== animando) { animando = si; repintar(); } }

  function iniciar(compartido) {
    P = compartido;
    lienzos.push(crear(P.A.map), crear(P.B.map));
    const b = document.createElement("button");
    b.id = "btnMovimiento"; b.className = "activo"; b.title = "Hacia dónde se movió la lluvia y cuál creció";
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.800h10v1.900H3zM7 11h13v2H7zM3 15.300h8v1.900H3z"/><circle cx="14.500" cy="7.750" r="2"/><circle cx="20" cy="12" r="2"/><circle cx="12.500" cy="16.250" r="2"/></svg>Movimiento';
    b.onclick = () => { ver = !ver; b.classList.toggle("activo", ver); repintar(); };
    document.getElementById("btnMm").before(b);           // la primera de las opciones
    document.getElementById("opRad").addEventListener("change", repintar);

    const l = document.createElement("div");
    l.innerHTML = "<h3>Movimiento · radar</h3>" + TRAMOS.map(t => '<div class="clase"><canvas width="72" height="40" style="width:36px;height:20px;flex:none"></canvas><b>' + t[3] + "</b><span>" + t[4] + "</span></div>").join("") +
      '<div class="clase"><canvas width="72" height="40" style="width:36px;height:20px;flex:none"></canvas><b>Creció</b><span>en los últimos 30 min</span></div>' +
      '<div class="clase"><canvas width="72" height="40" style="width:36px;height:20px;flex:none"></canvas><b>Casi quieta</b><span>puntos que laten</span></div>' +
      '<p class="nota" style="margin-top:4px">Las estelas salen por el lado hacia donde se movió la lluvia en los últimos 45 minutos. No indican hasta dónde llegará ni si seguirá lloviendo. Las estelas cortas alrededor marcan la lluvia que ocupa más área que hace 30 minutos, sin un rumbo claro: puede seguir creciendo o achicarse. Los puntos rodean la lluvia que casi no se mueve: puede seguir cayendo en la misma zona. ' +
      "Si no hay estelas ni puntos, todavía no es claro. Se ocultan al reproducir; en la imagen, el video y el GIF sí salen.</p>";
    document.getElementById("clases").after(l);
    l.querySelectorAll("canvas").forEach((q, i) => { const x = q.getContext("2d"); x.scale(2, 2);
      if (i === TRAMOS.length) { x.fillStyle = "#ffe000"; punto(x, 18, 10, 3, 1); x.globalAlpha = 1; for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4, u = Math.cos(a), v = Math.sin(a); rayita(x, 18 + u * 9, 10 + v * 9, u, v, 3, 1, 1.4); } return; }
      if (!TRAMOS[i]) { x.fillStyle = "#e1f4ff"; [[9, 7, 1], [18, 13, .5], [27, 7, .8]].forEach(p => punto(x, p[0], p[1], 1.6, p[2])); return; }
      trazar(x, 18 + TRAMOS[i][1] / 2, 10, 1, 0, TRAMOS[i][1], 1); });
  }
  return { iniciar, pintar, reproduciendo, paraImagen, dibujarEnImagen, textoImagen, paraVideo };
})();
