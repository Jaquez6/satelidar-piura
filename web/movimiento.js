/* Movimiento de la lluvia: estelas que salen del borde por donde avanzó cada mancha en los últimos 30 minutos.
   Lo mide movimiento.py y llega en estado.js: MOVIMIENTO = { radar_utc: [[vx, vy, [x, y, x, y, ...]], ...] },
   con vx al este y vy al sur en km/h, y los puntos en una malla de 241 x 241 sobre la imagen del radar.
   Más larga y más veloz = la lluvia fue más rápido. No es un pronóstico. */
window.Movimiento = (function () {
  "use strict";
  const MALLA = 241, VIDA = 2700, PAUSA = 33;       // cada estela dura 2,7 s; unos 30 dibujos por segundo
  const MAX_MANCHA = 30, MAX_TOTAL = 90;
  // [desde km/h, largo en px, avance en px por segundo, nombre, rango]
  const TRAMOS = [[0, 7, 5.5, "Lenta", "menos de 15 km/h"], [15, 14, 9.5, "Media", "15 a 30 km/h"], [30, 22, 14.5, "Rápida", "más de 30 km/h"]];
  const quieto = window.matchMedia("(prefers-reduced-motion: reduce)");
  const lienzos = [];
  let P = null, ver = false, animando = false, estelas = [], activo = -1, reloj = 0, antes = 0;

  const tramo = v => TRAMOS.filter(t => v >= t[0]).pop();

  // x, y: punta de la estela. ux, uy: hacia dónde va. e: de 0 (nace) a 1 (se apaga)
  function trazar(ctx, x, y, ux, uy, largo, alfa, grosor) {
    const g = ctx.createLinearGradient(x - ux * largo, y - uy * largo, x, y);
    g.addColorStop(0, "rgba(199,235,255,0)"); g.addColorStop(1, "rgba(225,244,255," + alfa + ")");
    ctx.strokeStyle = g; ctx.lineWidth = grosor || 1.2; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(x - ux * largo, y - uy * largo); ctx.lineTo(x, y); ctx.stroke();
  }

  function crear(map) {
    const pane = map.createPane("movimiento"), lienzo = L.DomUtil.create("canvas", "leaflet-zoom-hide", pane);
    pane.style.zIndex = 640; pane.style.pointerEvents = "none";
    const k = { map, lienzo, ctx: lienzo.getContext("2d") };
    map.on("zoomend resize moveend", () => { if (quieto.matches) pintarCuadro(performance.now()); });
    return k;
  }

  function preparar(c) {                            // las estelas de este cuadro, en latitud y longitud
    const l = c.radar_limites, manchas = (window.MOVIMIENTO || {})[c.radar_utc] || [];
    estelas = [];
    if (!l) return;
    for (const [vx, vy, p] of manchas) {
      const v = Math.hypot(vx, vy), t = tramo(v), n = Math.min(MAX_MANCHA, Math.max(4, Math.round(p.length * .6)));
      if (!v || !p.length) continue;
      for (let i = 0; i < n && estelas.length < MAX_TOTAL; i++)
        estelas.push({ p, l, ux: vx / v, uy: vy / v, largo: t[1], avance: t[2], fase: Math.random(), vuelta: -1, lat: 0, lon: 0 });
    }
  }
  function nacer(s) {                               // justo delante de un punto del borde al azar
    const i = 2 * Math.floor(Math.random() * s.p.length / 2), r = u => .5 + u + (Math.random() - .5);
    s.lon = s.l.oeste + (s.p[i] + r(s.ux)) / MALLA * (s.l.este - s.l.oeste);
    s.lat = s.l.norte - (s.p[i + 1] + r(s.uy)) / MALLA * (s.l.norte - s.l.sur);
  }

  function limpiar(k) { k.ctx.setTransform(1, 0, 0, 1, 0, 0); k.ctx.clearRect(0, 0, k.lienzo.width, k.lienzo.height); }
  function pintarCuadro(ahora) {
    const k = lienzos[activo];
    if (!k || !estelas.length) return;
    const z = k.map.getSize(), d = Math.min(2, window.devicePixelRatio || 1), W = Math.round(z.x * d), H = Math.round(z.y * d);
    if (k.lienzo.width !== W || k.lienzo.height !== H) {
      k.lienzo.width = W; k.lienzo.height = H; k.lienzo.style.width = z.x + "px"; k.lienzo.style.height = z.y + "px";
    }
    L.DomUtil.setPosition(k.lienzo, k.map.containerPointToLayerPoint([0, 0]));
    limpiar(k); k.ctx.scale(d, d);
    const f = 1 + .6 * Math.max(0, k.map.getZoom() - k.map.getMinZoom());        // al acercar el mapa crecen un poco
    for (const s of estelas) {
      const u = ahora / VIDA + s.fase, vuelta = Math.floor(u), e = quieto.matches ? .55 : u - vuelta;
      if (s.vuelta < 0 || (vuelta !== s.vuelta && !quieto.matches)) { s.vuelta = vuelta; nacer(s); }
      const q = k.map.latLngToContainerPoint([s.lat, s.lon]), a = s.avance * f * e * VIDA / 1000;
      if (q.x < -120 || q.y < -120 || q.x > z.x + 120 || q.y > z.y + 120) continue;
      trazar(k.ctx, q.x + s.ux * a, q.y + s.uy * a, s.ux, s.uy, Math.min(s.largo * f, a), Math.sin(Math.PI * e), Math.min(2, 1.05 + .15 * f));
    }
  }
  function seguir(ahora) {
    reloj = requestAnimationFrame(seguir);          // con la pestaña oculta el navegador lo detiene solo
    if (ahora - antes < PAUSA) return;
    antes = ahora; pintarCuadro(ahora);
  }

  // Se llama con cada cuadro que se muestra y al pausar o reproducir
  function pintar(c, lado) {
    cancelAnimationFrame(reloj); reloj = 0;
    lienzos.forEach(limpiar);
    const oculto = !ver || animando || !c || +document.getElementById("opRad").value === 0;
    activo = lado ? 1 : 0;                          // lado a lado: el mapa izquierdo es solo satélite
    if (oculto) { estelas = []; return; }
    preparar(c);
    if (!estelas.length) return;
    if (quieto.matches) pintarCuadro(performance.now()); else reloj = requestAnimationFrame(seguir);
  }
  function repintar() { if (P) { const e = P.estado(); pintar(e.cuadros[e.indice], e.lado); } }
  function reproduciendo(si) { if (si !== animando) { animando = si; repintar(); } }

  function iniciar(compartido) {
    P = compartido;
    lienzos.push(crear(P.A.map), crear(P.B.map));
    const b = document.createElement("button");
    b.id = "btnMovimiento"; b.title = "Hacia dónde se movió la lluvia en los últimos 30 minutos";
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.800h10v1.900H3zM7 11h13v2H7zM3 15.300h8v1.900H3z"/><circle cx="14.500" cy="7.750" r="2"/><circle cx="20" cy="12" r="2"/><circle cx="12.500" cy="16.250" r="2"/></svg>Movimiento';
    b.onclick = () => { ver = !ver; b.classList.toggle("activo", ver); repintar(); };
    document.getElementById("btnRayos").after(b);
    document.getElementById("opRad").addEventListener("change", repintar);

    const l = document.createElement("div");
    l.innerHTML = "<h3>Movimiento · radar</h3>" + TRAMOS.map(t => '<div class="clase"><canvas width="72" height="40" style="width:36px;height:20px;flex:none"></canvas><b>' + t[3] + "</b><span>" + t[4] + "</span></div>").join("") +
      '<p class="nota" style="margin-top:4px">Las estelas salen por el lado hacia donde se movió la lluvia en los últimos 30 minutos. No indican hasta dónde llegará ni si seguirá lloviendo. ' +
      "Donde no hay estelas, la lluvia casi no se movió o no tuvo una dirección clara. Se ocultan al reproducir.</p>";
    document.getElementById("clases").after(l);
    l.querySelectorAll("canvas").forEach((q, i) => { const x = q.getContext("2d"); x.scale(2, 2); trazar(x, 18 + TRAMOS[i][1] / 2, 10, 1, 0, TRAMOS[i][1], 1); });
  }
  return { iniciar, pintar, reproduciendo };
})();
