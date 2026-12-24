/* Movimiento de la lluvia: estelas que salen del borde por donde avanzó cada mancha en los últimos 45 minutos.
   Lo mide movimiento.py y llega en estado.js: MOVIMIENTO = { radar_utc: [[vx, vy, [x, y, x, y, ...]], ...] },
   con vx al este y vy al sur en km/h, y los puntos en una malla de 241 x 241 sobre la imagen del radar.
   Más larga y más veloz = la lluvia fue más rápido. No es un pronóstico.
   MOVIMIENTO.quietas = { radar_utc: [[x, y, ...], ...] }: contorno de las manchas que casi no se mueven; ahí van puntos que laten. */
window.Movimiento = (function () {
  "use strict";
  const MALLA = 241, VIDA = 2700, PAUSA = 45;       // cada estela dura 2,7 s; unos 20 dibujos por segundo
  const MAX_MANCHA = 30, MAX_TOTAL = 90, LATIDO = 4000;
  // [desde km/h, largo en px, avance en px por segundo, nombre, rango]
  const TRAMOS = [[0, 7, 5.5, "Lenta", "10 a 15 km/h"], [15, 14, 9.5, "Media", "15 a 30 km/h"], [30, 22, 14.5, "Rápida", "más de 30 km/h"]];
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
  const lugar = (l, x, y) => [l.norte - (y + .5) / MALLA * (l.norte - l.sur), l.oeste + (x + .5) / MALLA * (l.este - l.oeste)];

  function preparar(c) {                            // las estelas y puntos de este cuadro, en latitud y longitud
    const l = c.radar_limites, manchas = (window.MOVIMIENTO || {})[c.radar_utc] || [];
    estelas = []; puntos = [];
    if (!l) return;
    for (const p of quietasDe(c)) for (let i = 0; i < p.length; i += 2) puntos.push({ q: L.latLng(lugar(l, p[i], p[i + 1])), fase: i / 2 * .618 % 1 });
    for (const [vx, vy, p] of manchas) {
      const v = Math.hypot(vx, vy), t = tramo(v), n = Math.min(MAX_MANCHA, Math.max(4, Math.round(p.length * .6)));
      if (!v || !p.length) continue;
      for (let i = 0; i < n && estelas.length < MAX_TOTAL; i++)
        estelas.push({ p, l, ux: vx / v, uy: vy / v, largo: t[1], avance: t[2], fase: Math.random(), vuelta: -1, orden: i, hay: false, lat: 0, lon: 0 });
    }
  }
  // Nace justo delante de un punto del borde, al azar entre los que se están viendo
  function nacer(s, map, z, corrido) {
    const donde = i => [s.l.norte - (s.p[i + 1] + .5 + s.uy) / MALLA * (s.l.norte - s.l.sur), s.l.oeste + (s.p[i] + .5 + s.ux) / MALLA * (s.l.este - s.l.oeste)];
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
    for (const p of quietasDe(c)) for (let i = 0; i < p.length; i += 2) {
      const q = pos(...lugar(l, p[i], p[i + 1]));
      if (q[0] >= caja[0] && q[1] >= caja[1] && q[0] <= caja[2] && q[1] <= caja[3]) salida.push(q);      // solo x, y: es un punto
    }
    return salida;
  }
  function dibujarEnImagen(ctx, lista, acerc) {
    ctx.fillStyle = "#e1f4ff";
    lista.forEach(s => s.length > 2 ? trazar(ctx, s[0], s[1], s[2], s[3], s[4], 1, Math.min(2.8, 1.5 + .6 * acerc), 1)
      : punto(ctx, s[0], s[1], Math.min(2.6, 1.6 + .4 * acerc), .9));
    ctx.globalAlpha = 1;
  }
  function textoImagen(lista) {
    return [lista.some(s => s.length > 2) && "Estelas: rumbo de la lluvia en los últimos 45 min (larga = rápida)",
      lista.some(s => s.length === 2) && "Puntos: lluvia casi quieta"].filter(Boolean).join(" · ");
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
    b.id = "btnMovimiento"; b.className = "activo"; b.title = "Hacia dónde se movió la lluvia en los últimos 45 minutos";
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.800h10v1.900H3zM7 11h13v2H7zM3 15.300h8v1.900H3z"/><circle cx="14.500" cy="7.750" r="2"/><circle cx="20" cy="12" r="2"/><circle cx="12.500" cy="16.250" r="2"/></svg>Movimiento';
    b.onclick = () => { ver = !ver; b.classList.toggle("activo", ver); repintar(); };
    document.getElementById("btnMm").before(b);           // la primera de las opciones
    document.getElementById("opRad").addEventListener("change", repintar);

    const l = document.createElement("div");
    l.innerHTML = "<h3>Movimiento · radar</h3>" + TRAMOS.map(t => '<div class="clase"><canvas width="72" height="40" style="width:36px;height:20px;flex:none"></canvas><b>' + t[3] + "</b><span>" + t[4] + "</span></div>").join("") +
      '<div class="clase"><canvas width="72" height="40" style="width:36px;height:20px;flex:none"></canvas><b>Casi quieta</b><span>puntos que laten</span></div>' +
      '<p class="nota" style="margin-top:4px">Las estelas salen por el lado hacia donde se movió la lluvia en los últimos 45 minutos. No indican hasta dónde llegará ni si seguirá lloviendo. Los puntos rodean la lluvia que casi no se mueve: puede seguir cayendo en la misma zona. ' +
      "Si no hay estelas ni puntos, todavía no es claro. Se ocultan al reproducir.</p>";
    document.getElementById("clases").after(l);
    l.querySelectorAll("canvas").forEach((q, i) => { const x = q.getContext("2d"); x.scale(2, 2);
      if (!TRAMOS[i]) { x.fillStyle = "#e1f4ff"; [[9, 7, 1], [18, 13, .5], [27, 7, .8]].forEach(p => punto(x, p[0], p[1], 1.6, p[2])); return; }
      trazar(x, 18 + TRAMOS[i][1] / 2, 10, 1, 0, TRAMOS[i][1], 1); });
  }
  return { iniciar, pintar, reproduciendo, paraImagen, dibujarEnImagen, textoImagen };
})();
