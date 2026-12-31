/* Mejoras de la página: mapa limitado a la zona del radar, línea de tiempo con horas,
   rayos de GOES-19 (GLM), exportar imagen, video y GIF, y aviso. Se conecta con index.html mediante
   Mejoras.limitarMapa, icono, alDibujar, iniciar y vigilar. Usa mapa.js y paquetes.js. */
window.Mejoras = (function () {
  "use strict";

  const el = id => document.getElementById(id);
  const PERU = "America/Lima";
  const hora = f => new Date(f).toLocaleTimeString("es-PE", { timeZone: PERU, hour: "numeric", minute: "2-digit", hour12: true });
  const horaSeg = f => new Date(f).toLocaleTimeString("es-PE", { timeZone: PERU, hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true });
  const dia = f => new Date(f).toLocaleDateString("es-PE", { timeZone: PERU, weekday: "short", day: "numeric", month: "short" });
  const num = n => n.toLocaleString("es-PE");

  const svg = d => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '"/></svg>';
  const ICONO = {
    play: svg("M7 4.5v15a1 1 0 0 0 1.5.86l12.3-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z"),
    pausa: svg("M6 4h4.500v16H6zM13.500 4H18v16h-4.5z"),
    antes: svg("M5 5h2.500v14H5zM19 5.800v12.400a.8.8 0 0 1-1.240.670L9 12.670a.8.8 0 0 1 0-1.340l8.760-6.200A.8.8 0 0 1 19 5.800z"),
    despues: svg("M16.500 5H19v14h-2.500zM5 5.800v12.400a.8.8 0 0 0 1.240.670L15 12.670a.8.8 0 0 0 0-1.340L6.240 5.130A.8.8 0 0 0 5 5.800z"),
    rayo: svg("M13.500 1.500 4 14h6.500L9 22.500 20 9.500h-7z"),
    bajar: svg("M10.700 3h2.600v9.200l3.300-3.300 1.900 1.900L12 17.300 5.500 10.800l1.900-1.900 3.300 3.300zM4 19h16v2.500H4z"),
    foto: svg("M9 4 7.500 6H4a2 2 0 0 0-2 2v10.500a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-3.500L15 4zM12 8.500a4.500 4.500 0 1 1 0 9 4.500 4.500 0 0 1 0-9zm0 2a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z"),
    video: svg("M4 5h10.500a2 2 0 0 1 2 2v2.800l4-2.600a1 1 0 0 1 1.500.8v8a1 1 0 0 1-1.500.8l-4-2.600V17a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"),
  };

  let P = null;              // lo que index.html comparte con este archivo
  let verRayos = false;
  const capas = [];          // una capa de rayos por mapa

  // ================================================================ Mapa limitado
  function limitarMapa(map, vista) {
    const zona = L.latLngBounds(vista);
    map.options.zoomSnap = 0;
    map.options.zoomDelta = 0.5;
    map.options.maxBoundsViscosity = 1;
    map.options.maxZoom = 13;
    map.options.wheelPxPerZoomLevel = 140;                   // rueda del mouse más suave
    map.setMaxBounds(zona);

    // Marco: tapa todo lo que queda fuera de la zona del radar
    map.createPane("marco").style.zIndex = 655;
    map.getPane("tooltipPane").style.zIndex = 670;
    const v = zona, lejos = [[-60, -140], [60, -140], [60, -20], [-60, -20]];
    L.polygon([lejos, [v.getSouthWest(), v.getNorthWest(), v.getNorthEast(), v.getSouthEast()]],
      { pane: "marco", stroke: true, color: "#2b3542", weight: 1, fillColor: "#0b0f14", fillOpacity: 1, interactive: false }).addTo(map);

    let primera = true;
    function alMinimo() { return map.getZoom() <= map.getMinZoom() + 0.02; }
    function arrastre() { if (alMinimo()) map.dragging.disable(); else map.dragging.enable(); }
    function ajustar() {
      const t = map.getSize();
      if (t.x < 20 || t.y < 20) return;                      // mapa oculto
      const completo = primera || alMinimo();
      const z = map.getBoundsZoom(zona);
      map.options.minZoom = z;                               // no se puede alejar más que la zona completa
      if (completo || map.getZoom() < z) map.setView(zona.getCenter(), z, { animate: false });
      primera = false;
      map.fire("zoomlevelschange");
      arrastre();
    }
    map.fitBounds(zona, { animate: false });
    ajustar();
    map.on("resize", ajustar);
    map.on("zoomend", arrastre);
  }

  // ================================================================ Ciudades según el acercamiento
  const medidor = document.createElement("canvas").getContext("2d");
  // Elige qué nombres caben sin chocar. xy(lat, lon) da píxeles; acerc = niveles de zoom desde el mapa completo.
  // Devuelve [nombre, lat, lon, lado del texto]. Las primeras de la lista tienen prioridad.
  // Con la temperatura encendida, debajo del nombre van el número y la pastilla (temperatura.js). k: tamaño respecto de la página
  function elegirCiudades(xy, acerc, fuente, k = 1) {
    const z = window.RADAR, conT = Temperatura.visible(), LADOS = ["right", "left", "bottom", "top"];
    const lista = P.CIUDADES.concat(acerc >= 0.7 ? z.cerca : [], acerc >= 1.5 ? z.masCerca : []);
    const ocupado = Temperatura.cajasMar(xy, k).map(caja => ({ caja, punto: caja })), salida = [];
    const choca = (m, n, e) => m[0] < n[2] + e && m[2] > n[0] - e && m[1] < n[3] && m[3] > n[1];
    medidor.font = fuente;
    const puntoDe = c => { const [x, y] = xy(c[1], c[2]); return [x - 3, y - 3, x + 3, y + 3]; };
    const cajaEn = (c, T, lado) => {
      const [x, y] = xy(c[1], c[2]), letra = medidor.measureText(c[0]).width, w = T ? Math.max(letra, Temperatura.ANCHO * k) : letra, h = T ? Temperatura.alto(T) * k : 14;
      const [a, b] = { right: [x + 5, y - h / 2], left: [x - 7 - w, y - h / 2], bottom: [x - w / 2, y + 4], top: [x - w / 2, y - 4 - h] }[lado];
      return [a, b, a + w, b + h];
    };
    const poner = (c, T, lado, principal) => { ocupado.push({ caja: cajaEn(c, T, lado), punto: puntoDe(c) }); salida.push([c[0], c[1], c[2], lado, T, principal]); };
    // Las principales salen siempre: a la derecha de su punto o, con la temperatura, del lado en que menos se pisen
    const temps = P.CIUDADES.map(c => conT ? Temperatura.de(c, true) : null), [[s, o], [n, e]] = P.VISTA, [x0, y0] = conT ? xy(n, o) : [], [x1, y1] = conT ? xy(s, e) : [];
    const lados = conT && Temperatura.acomodar(P.CIUDADES.map((c, i) => Object.fromEntries(LADOS.map(l => [l, cajaEn(c, temps[i], l)]))), P.CIUDADES.map(puntoDe), ocupado.map(q => q.caja), [x0, y0, x1, y1]);
    P.CIUDADES.forEach((c, i) => poner(c, temps[i], lados ? lados[i] : "right", true));
    lista.slice(P.CIUDADES.length).forEach(c => {
      const punto = puntoDe(c), libre = caja => !ocupado.some(o => choca(caja, o.caja, 3) || choca(caja, o.punto, 0) || choca(punto, o.punto, 1));
      const T = conT ? Temperatura.de(c, false) : null;
      for (const t of T ? [T, null] : [null]) {              // si con el número no entra, queda el nombre solo
        const lado = LADOS.find(l => libre(cajaEn(c, t, l)));
        if (lado) { poner(c, t, lado, false); break; }
      }
    });
    salida.cajas = ocupado.flatMap(o => [o.caja, o.punto]);  // para que los nombres del mapa no las pisen
    return salida;
  }
  const ciudades = [];       // para volver a escribir los nombres cuando cambia la temperatura
  function crearCapaCiudades(map) {
    map.eachLayer(l => {                                     // las que puso index.html: ahora se manejan aquí
      if (l instanceof L.CircleMarker && l.getTooltip && l.getTooltip() && l.getTooltip().options.className === "ciudad") l.remove();
    });
    const grupo = L.layerGroup().addTo(map);
    let cajas = [];
    const puestas = new Map();                               // ciudad y lado -> marca ya dibujada
    const corrido = { right: [4, 0], left: [-4, 0], bottom: [0, 1], top: [0, -1] };
    const clave = c => c.slice(0, 4).join() + (c[4] ? "|" + Math.round(c[4].t) + "|" + c[4].a : "");
    let ultimo = null;
    function pintar() {
      const z = map.getZoom(), firma = z + "|" + Temperatura.firma();
      if (map.getSize().x < 20 || firma === ultimo) return;
      const mismoZoom = ultimo && ultimo.startsWith(z + "|"), antes = cajas.join();
      ultimo = firma;
      const lista = elegirCiudades((a, b) => { const p = map.project([a, b], z); return [p.x, p.y]; }, z - map.getMinZoom(), "600 11px system-ui, sans-serif");
      cajas = lista.cajas;
      const claves = new Set(lista.map(clave));
      puestas.forEach((m, k) => { if (!claves.has(k)) { grupo.removeLayer(m); puestas.delete(k); } });
      lista.filter(c => !puestas.has(clave(c))).forEach(c => {
        const m = L.circleMarker([c[1], c[2]], { pane: "lineas", radius: 2.5, color: "#0b0f14", weight: 1, fillColor: "#fff", fillOpacity: 1, interactive: false })
          .bindTooltip(c[4] ? Temperatura.rotulo(c[0], c[4]) : c[0], { permanent: true, direction: c[3], offset: corrido[c[3]], className: "ciudad", opacity: c[4] ? 1 : .9 }).addTo(grupo);
        if (c[4]) Temperatura.conectarCiudad(map, m.getTooltip().getElement(), c, c[4]);
        puestas.set(clave(c), m);
      });
      if (mismoZoom && cajas.join() !== antes) Mapa.repintar();      // los nombres del mapa se acomodan a lo que cambió
    }
    map.on("zoomend resize", pintar);
    ciudades.push(pintar);
    pintar();
    return () => cajas;
  }

  // ================================================================ Rayos
  // Se juntan por zona y se muestra cuántos hubo en los 5 minutos previos al cuadro.
  // Muy de cerca se ven uno por uno.
  const MIN5 = 300, RADIO_GRUPO = 46, SEPARAR = 3;
  function rayosEntre(desde, hasta) {                        // (desde, hasta] en segundos; la lista viene ordenada
    const lista = (window.RAYOS && window.RAYOS.lista) || [];
    let a = 0, b = lista.length;
    while (a < b) { const m = (a + b) >> 1; if (lista[m][0] <= desde) a = m + 1; else b = m; }
    const r = [];
    for (; a < lista.length && lista[a][0] <= hasta; a++) r.push(lista[a]);
    return r;
  }
  const segundos = c => Date.parse(c.radar_utc) / 1000;
  const rayosDe = c => rayosEntre(segundos(c) - MIN5, segundos(c));

  // Agrupa empezando por donde hay más rayos. xy(lat, lon) da píxeles.
  function agrupar(c, xy) {
    const puntos = rayosDe(c).map(d => ({ d, p: xy(d[1], d[2]) }));
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    let grupos = [], libres = puntos;
    while (libres.length) {
      let mejor = null;
      libres.forEach(q => { const n = libres.filter(o => dist(o.p, q.p) <= RADIO_GRUPO); if (!mejor || n.length > mejor.length) mejor = n; });
      grupos.push(mejor);
      libres = libres.filter(q => !mejor.includes(q));
    }
    const centro = g => [0, 1].map(k => g.reduce((s, q) => s + q.p[k], 0) / g.length);
    for (let i = 0; i < grupos.length; i++) for (let j = i + 1; j < grupos.length; j++) {   // que las etiquetas no se pisen
      if (dist(centro(grupos[i]), centro(grupos[j])) < RADIO_GRUPO + 6) { grupos[i] = grupos[i].concat(grupos[j]); grupos.splice(j, 1); i = -1; break; }
    }
    grupos = grupos.map(g => ({ p: centro(g), n: g.length, antes: 0, ultimo: Math.max(...g.map(q => q.d[0])),
      lat: g.reduce((s, q) => s + q.d[1], 0) / g.length, lon: g.reduce((s, q) => s + q.d[2], 0) / g.length }));
    // Cuántos hubo ahí mismo en los 5 minutos anteriores, para saber si sube o baja
    rayosEntre(segundos(c) - 2 * MIN5, segundos(c) - MIN5).forEach(d => {
      const p = xy(d[1], d[2]);
      let cerca = null, m = RADIO_GRUPO * 1.6;
      grupos.forEach(g => { const k = dist(g.p, p); if (k < m) { m = k; cerca = g; } });
      if (cerca) cerca.antes++;
    });
    return grupos;
  }

  const tamano = e => e < 100 ? 6 : e < 800 ? 8.5 : 12;      // según el brillo (fJ)
  const nombreBrillo = e => e < 100 ? "tenue" : e < 800 ? "medio" : "intenso";

  // Dibujos: los usan el mapa y el GIF
  const FORMA = [[.25, -1.2], [-.75, .2], [-.08, .2], [-.3, 1.2], [.8, -.28], [.1, -.28]];
  function trazarRayo(ctx, x, y, r, color) {
    ctx.beginPath();
    FORMA.forEach((p, i) => ctx[i ? "lineTo" : "moveTo"](x + p[0] * r, y + p[1] * r));
    ctx.closePath();
    ctx.lineJoin = "round";
    ctx.lineWidth = 2.5; ctx.strokeStyle = "#10151c"; ctx.stroke();
    ctx.fillStyle = color || "#ffe45c"; ctx.fill();
  }
  function trazarGrupo(ctx, x, y, n) {
    if (n === 1) return trazarRayo(ctx, x, y, 9);
    ctx.save();
    ctx.font = "700 14px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.textBaseline = "middle";
    const w = ctx.measureText(n).width + 33, h = 24, a = x - w / 2, b = y - h / 2, r = h / 2;
    ctx.beginPath();
    ctx.arc(a + r, y, r, Math.PI / 2, Math.PI * 1.5); ctx.arc(a + w - r, y, r, -Math.PI / 2, Math.PI / 2); ctx.closePath();
    ctx.fillStyle = "rgba(16,21,28,.92)"; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = "#ffe45c"; ctx.stroke();
    trazarRayo(ctx, a + 13, y, 8);
    ctx.fillStyle = "#fff"; ctx.fillText(n, a + 23, y + 1);
    ctx.restore();
  }
  const Simbolo = L.CircleMarker.extend({
    _updatePath() {
      const R = this._renderer, o = this.options;
      if (!R._drawing || this._empty()) return;
      if (o.grupo) trazarGrupo(R._ctx, this._point.x, this._point.y, o.grupo.n);
      else trazarRayo(R._ctx, this._point.x, this._point.y, tamano(o.rayo[3]));
    }
  });
  function textoRayo(d) {
    return "<b>" + horaSeg(d[0] * 1000) + "</b><br>Brillo: " + num(d[3]) + " fJ (" + nombreBrillo(d[3]) + ")" +
      "<br>Duración: " + (d[4] / 1000).toFixed(2).replace(".", ",") + " s<br>Extensión: ~" + num(d[5]) + " km²";
  }
  function textoGrupo(g) {
    const sube = g.n - g.antes, claro = Math.abs(sube) >= Math.max(3, g.antes * .25);
    return "<b>" + g.n + (g.n === 1 ? " rayo" : " rayos") + "</b> en 5 minutos<br>Último: " + horaSeg(g.ultimo * 1000) +
      "<br>5 minutos antes: " + g.antes + (claro ? (sube > 0 ? " · ▲ va subiendo" : " · ▼ va bajando") : " · se mantiene");
  }
  function crearCapaRayos(map) {
    map.createPane("rayos").style.zIndex = 675;
    map.createPane("fichas").style.zIndex = 690;
    const k = { map, renderer: L.canvas({ pane: "rayos", padding: 0.1, tolerance: 6 }), grupo: L.layerGroup().addTo(map) };
    map.on("zoomend", alDibujar);                            // al acercar o alejar, los grupos cambian
    return k;
  }
  function pintarRayos(c) {
    capas.forEach(k => {
      k.grupo.clearLayers();
      if (!verRayos) return;
      const z = k.map.getZoom(), poner = (lat, lon, radio, extra, texto) =>
        new Simbolo([lat, lon], Object.assign({ pane: "rayos", renderer: k.renderer, radius: radio }, extra))
          .bindTooltip(texto, Object.assign({ className: "rayo", pane: "fichas" },
            k.map.latLngToContainerPoint([lat, lon]).y < 130 ? { direction: "bottom", offset: [0, 14] } : { direction: "top", offset: [0, -12] }))
          .addTo(k.grupo);
      if (z - k.map.getMinZoom() >= SEPARAR) rayosDe(c).forEach(d => poner(d[1], d[2], tamano(d[3]), { rayo: d }, () => textoRayo(d)));
      else agrupar(c, (a, b) => { const p = k.map.project([a, b], z); return [p.x, p.y]; })
        .forEach(g => poner(g.lat, g.lon, 18, { grupo: g }, () => textoGrupo(g)));
    });
  }

  // ================================================================ Línea de tiempo
  function icono(animando) {
    const b = el("btnPlay");
    b.innerHTML = animando ? ICONO.pausa : ICONO.play;
    b.title = animando ? "Pausar" : "Reproducir";
    b.setAttribute("aria-label", b.title);
    Movimiento.reproduciendo(animando);
  }
  function ponerMarcas(cuadros) {
    const n = cuadros.length, ancho = el("marcas").clientWidth;
    if (n < 2 || !ancho) { el("marcas").innerHTML = ""; return; }
    let html = "", previa = null, ultimaX = -1e9;
    cuadros.forEach((c, i) => {
      const x = i / (n - 1), h = Math.floor(Date.parse(c.radar_utc) / 3600000);
      if (previa !== null && h !== previa && x * ancho - ultimaX > 62) {   // empieza una hora nueva
        html += '<span style="left:' + x * 100 + '%">' +
          new Date(h * 3600000).toLocaleTimeString("es-PE", { timeZone: PERU, hour: "numeric", hour12: true }) + "</span>";
        ultimaX = x * ancho;
      }
      previa = h;
      if (verRayos) {
        const r = rayosDe(c).length;                  // barrita: cuántos rayos hubo
        if (r) html += '<i style="left:' + x * 100 + "%;height:" + Math.min(14, 3 + Math.sqrt(r)) +
          "px;top:" + (-18 - Math.min(14, 3 + Math.sqrt(r))) + 'px"></i>';
      }
    });
    el("marcas").innerHTML = html;
  }
  function ponerBurbuja(c, i, n) {
    const b = el("burbuja"), pista = el("pista").clientWidth;
    let nota = dia(c.radar_utc);
    if (P.esUltimo(c)) {
      const min = Math.max(0, Math.round((Date.now() - Date.parse(c.radar_utc)) / 60000));
      nota += actualizando ? " · actualizando…" : " · hace " + (min < 90 ? min + " min" : Math.round(min / 60) + " h");
    }
    b.innerHTML = "<b>" + hora(c.radar_utc) + "</b><small>" + nota + "</small>";
    el("cuadro").setAttribute("aria-valuetext", hora(c.radar_utc) + ", " + nota);
    const x = 8 + (n > 1 ? i / (n - 1) : 1) * (pista - 16), m = b.offsetWidth / 2;
    b.style.left = Math.max(0, Math.min(pista - 2 * m, x - m)) + "px";
  }

  // Qué decir en un cuadro que solo tiene nubes -> [quién falla, desde cuándo]. Así no parece una falla de esta página. La causa la pone
  // sin_radar.py; sin ella no se nombra a nadie, porque puede no ser Senamhi. Si el corte pasa de lo que dura la línea de tiempo, no se sabe la hora
  const CAUSAS = { caido: "Senamhi está caído", atrasado: "Senamhi no publica radar" };
  const desdeLas = t => "desde la" + (/^1:/.test(Cabecera.hora(t)) ? " " : "s ") + Cabecera.hora(t);
  const sinRadar = c => [!c.causa ? "Radar no disponible" : c.sigue ? CAUSAS[c.causa] : "Senamhi no publicó el radar",
    !c.desde ? "Sin radar por ahora" : c.sigue && c.causa === "atrasado" ? "D" + desdeLas(c.desde).slice(1) : "Sin radar " + desdeLas(c.desde)];

  let firmaMarcas = "";
  function alDibujar() {
    if (!P) return;
    const e = P.estado(), c = e.cuadros[e.indice];
    if (!c) return;
    el("hora").innerHTML = "<small>" + (c.sinRadar && !c.udep ? "Sin radar" : (c.udep ? RADAR.respaldo.nombre : "Radar") + " " + Cabecera.hora(c.radar_utc)) + (c.sat_utc ? " · satélite " + Cabecera.hora(c.sat_utc) : "") + "</small>";
    ponerBurbuja(c, e.indice, e.cuadros.length);
    pintarRayos(c);
    ciudades.forEach(f => f()); Temperatura.pintar();
    Acumulado.pintar(c); Rios.pintar(c);
    Movimiento.pintar(c); Vientos.pintar(c);
    Cabecera.revisar();
    const firma = [e.cuadros.length, c && e.cuadros[0].radar_utc, e.cuadros[e.cuadros.length - 1].radar_utc, el("marcas").clientWidth, verRayos, window.RAYOS && window.RAYOS.hasta].join();
    if (firma !== firmaMarcas) { firmaMarcas = firma; ponerMarcas(e.cuadros); }
  }

  // ================================================================ Exportar imagen, video y GIF
  // Medidas del marco. Imagen, video y GIF miden siempre 4:5 (imagen 1200 x 1500, video 1080 x 1350): es lo más alto que Facebook
  // muestra sin recortar. El mapa es lo principal: la cabecera y el pie ocupan lo mínimo.
  const LADO = 600, ALTO = 750, ARRIBA = 42, PIE = 50, ESCALA_IMAGEN = 2, ESCALA_VIDEO = 1.8, TIEMPO = 40;      // TIEMPO: la línea de tiempo del video
  const altoMapa = (conTiempo, lista) => ALTO - (lista.some(c => c.udep) ? 17 : 0) - ARRIBA - PIE - (Acumulado.visible() || Temperatura.visible() || Rios.visible() ? 17 : 0) - (Vientos.visible() ? 17 : 0) - (conTiempo ? TIEMPO : 0);
  const LETRA = 13 / 11;                                     // los nombres de ciudades, respecto de los de la página
  const RAZON_MARCA = 2615 / 590, ALTO_MARCA = 30, ANCHO_MARCA = ALTO_MARCA * RAZON_MARCA;   // el logo: el mismo dibujo de la cabecera
  const BASE_MARCA = (ARRIBA - ALTO_MARCA) / 2 + ALTO_MARCA * 480 / 590;            // línea sobre la que se apoyan sus letras
  let marca = null;
  const CLASES = Lluvia.CLASES.map(k => [k.nombre, Lluvia.css(k)]);
  const imagen = url => new Promise(ok => {
    const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); Paquetes.pedir(url, u => { i.src = u; });
  });
  const respirar = () => new Promise(r => setTimeout(r, 0));

  // Lo que se está viendo en el mapa (o la zona completa), en coordenadas Mercator. am: alto del mapa en lo exportado
  function encuadre(am) {
    const e = P.estado(), map = P.A.map, crs = L.CRS.EPSG3857;
    const zona = L.latLngBounds(P.VISTA), v = map.getBounds();
    const a = crs.project(L.latLng(zona.getNorth(), zona.getWest())), b = crs.project(L.latLng(zona.getSouth(), zona.getEast()));
    const a2 = crs.project(v.getNorthWest()), b2 = crs.project(v.getSouthEast());
    const f = am / LADO, total = Math.min(b.x - a.x, (a.y - b.y) / f);
    const lado = Math.min(total, b2.x - a2.x, (a2.y - b2.y) / f * 1.1), medio = lado * f / 2;    // el ancho del recuadro que entra en lo que se ve
    // La zona es cuadrada y el recuadro no: con la zona completa sobran los lados, y se recorta del lado del mar (alMar)
    const corre = total - lado < 1 ? (b.x - a.x - lado) * (RADAR.alMar || 0) : 0;
    const cx = Math.min(b.x - lado / 2, Math.max(a.x + lado / 2, (a2.x + b2.x) / 2 + corre));
    const cy = Math.min(a.y - medio, Math.max(b.y + medio, (a2.y + b2.y) / 2));
    const x0 = cx - lado / 2, y0 = cy + medio, k = LADO / lado;
    const pos = (lat, lon) => { const p = crs.project(L.latLng(lat, lon)); return [(p.x - x0) * k, ARRIBA + (y0 - p.y) * k]; };
    pos.acerc = Math.log2(total / lado); pos.am = am;
    pos.ciudades = elegirCiudades(pos, pos.acerc, "600 13px system-ui, sans-serif", LETRA);
    // Para el encabezado, el mismo lugar que muestra la cabecera de la página: así nunca dicen cosas distintas
    const c = pos.lugar = Cabecera.lugar(), p = pos(c[1], c[2]);
    pos.zona = (pos.acerc < 1 ? "" : Math.hypot(p[0] - LADO / 2, p[1] - ARRIBA - am / 2) < LADO / 2 ? "Zona de " : "Cerca de ") + c[0];
    // Lo mismo en las unidades del mapa propio (0 a 1)
    const m = 2 * Math.PI * 6378137, t = { k: k * m, x: (-m / 2 - x0) * k, y: ARRIBA + (y0 - m / 2) * k };
    pos.t = t; pos.vista = [-t.x / t.k, (ARRIBA - t.y) / t.k, (LADO - t.x) / t.k, (ARRIBA + am - t.y) / t.k];
    return pos;
  }

  // El mapa propio no cambia de un cuadro a otro: se dibuja una sola vez, a la resolución final.
  // lista: los cuadros que se exportan. conRadar: false si nada de lo que se exporta tiene radar. Entonces va solo el satélite, sin la leyenda de lluvia ni la zona tapada
  // deRespaldo: alguno es del radar que reemplaza al de Senamhi. Ese lleva su propio mapa (otro alcance) y su crédito
  async function prepararMapa(am, escala, lista) {
    const pos = encuadre(am), c = lista[lista.length - 1], propio = lista.some(q => !q.sinRadar), otro = lista.some(q => q.udep), conRadar = propio || otro;
    pos.conRadar = conRadar; pos.propio = propio; pos.deRespaldo = otro;
    await Mapa.cargar(pos.vista, pos.acerc);
    const capas = (cola, solo) => [["bajo" + cola, x => Mapa.bajoLluvia(x, pos.t, pos.vista, pos.acerc, solo)], ["alto" + cola, x => Mapa.sobreLluvia(x, pos.t, pos.vista, pos.acerc, pos.ciudades.cajas, null, solo)]];
    capas("", { radar: propio }).concat(otro ? capas("Otro", { respaldo: true }) : []).forEach(([n, dibujar]) => {
      const l = pos[n] = document.createElement("canvas"), x = l.getContext("2d");
      l.width = LADO * escala; l.height = ALTO * escala; x.scale(escala, escala);
      dibujar(x);
    });
    pos.detallado = Mapa.detallado(pos.vista, pos.acerc);
    pos.tapado = propio && Mapa.hayTapado(pos.vista);
    pos.conSat = !!c.sat;
    return pos;
  }

  function dibujarMarca(ctx, x, y, alto) {
    marca = marca || [["gota", "#27a4f2"], ["pixel", "#ffffff"], ["marca", "#ffffff"]].map(([id, color]) => [new Path2D(document.getElementById(id).getAttribute("d")), color]);
    ctx.save(); ctx.translate(x, y); ctx.scale(alto / 590, alto / 590); marca.forEach(([trazo, color]) => { ctx.fillStyle = color; ctx.fill(trazo, "evenodd"); }); ctx.restore();
  }
  function nombrar(ctx, pos, c) {                            // ciudades, y la temperatura de ese cuadro si está encendida
    Temperatura.dibujarMar(ctx, pos, LETRA, c);
    ctx.font = "600 13px system-ui, sans-serif"; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
    pos.ciudades.forEach(q => {
      const p = pos(q[1], q[2]), d = { right: [6, 0, "left"], left: [-6, 0, "right"], bottom: [0, 12, "center"], top: [0, -12, "center"] }[q[3]];
      ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(p[0], p[1], 2.5, 0, 7); ctx.fill();
      if (q[4]) { Temperatura.dibujarCiudad(ctx, pos, p, q, Temperatura.de(q, q[5], c), LETRA); ctx.font = "600 13px system-ui, sans-serif"; return; }
      ctx.textAlign = d[2]; ctx.lineWidth = 3; ctx.strokeStyle = "#0b0f14";
      ctx.strokeText(q[0], p[0] + d[0], p[1] + d[1]); ctx.fillText(q[0], p[0] + d[0], p[1] + d[1]);
    });
  }

  // Al lado del logo: el lugar con la temperatura que hacía en ese cuadro, o "Zona de..." si no hay una estación cerca. En el
  // video y el GIF cambia junto con la hora. El último cuadro lleva la misma que se ve arriba en la página
  function rotulo(pos, c) {
    const s = pos.estacion = pos.estacion === undefined ? Cabecera.estacion(pos.lugar) : pos.estacion;
    if (!s) return pos.zona;
    const t = P.esUltimo(c) ? s.t[0] : Cabecera.temperaturaEn(s, Date.parse(c.radar_utc));
    return pos.lugar[0] + (t === null ? "" : " · " + t.toFixed(1) + " °C");
  }

  // Lo que se lee sobre el mapa: mm, rayos y ríos. Devuelve lo que el pie dice de los mm
  function numerar(ctx, c, lluvia, pos) {
    ctx.textBaseline = "middle";
    const mm = Acumulado.enGif(ctx, pos, c, verRayos && pos.acerc < SEPARAR ? agrupar(c, pos).map(g => g.p) : [], lluvia);
    if (verRayos) {
      if (pos.acerc >= SEPARAR) rayosDe(c).forEach(d => { const p = pos(d[1], d[2]); trazarRayo(ctx, p[0], p[1], tamano(d[3])); });
      else agrupar(c, pos).forEach(g => trazarGrupo(ctx, g.p[0], g.p[1], g.n));
    }
    Rios.dibujar(ctx, pos, c, ARRIBA, LADO, LETRA);
    return mm;
  }

  // tramo = [inicio, fin] del video o GIF, o null si es una imagen de un solo momento
  function componer(ctx, c, sat, lluvia, pos, e, tramo) {
    const W = LADO, H = ALTO, bajo = ARRIBA + pos.am;
    ctx.fillStyle = "#0b0f14"; ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.beginPath(); ctx.rect(0, ARRIBA, LADO, pos.am); ctx.clip();
    const pegar = (im, l) => {
      if (!im) return;
      const p = l ? pos(l.norte, l.oeste) : pos(P.VISTA[1][0], P.VISTA[0][1]);
      const q = l ? pos(l.sur, l.este) : pos(P.VISTA[0][0], P.VISTA[1][1]);
      ctx.drawImage(im, p[0], p[1], q[0] - p[0], q[1] - p[1]);
    };
    ctx.globalAlpha = el("opSat").value / 100; pegar(sat, c.sat_limites);
    ctx.globalAlpha = 1; Vientos.sombrear(ctx, c, 0, ARRIBA, LADO, pos.am); ctx.drawImage(c.udep ? pos.bajoOtro : pos.bajo, 0, 0, W, H);
    ctx.globalAlpha = el("opRad").value / 100 * Mapa.opacidadLluvia(pos.acerc); if (lluvia) {
      const l = c.radar_limites, p = l ? pos(l.norte, l.oeste) : pos(P.VISTA[1][0], P.VISTA[0][1]), q = l ? pos(l.sur, l.este) : pos(P.VISTA[0][0], P.VISTA[1][1]);
      Lluvia.dibujar(ctx, lluvia, p[0], p[1], q[0] - p[0], q[1] - p[1], e.modo);
    }
    ctx.globalAlpha = 1; ctx.drawImage(c.udep ? pos.altoOtro : pos.alto, 0, 0, W, H);
    const lineas = (l, color, ancho) => {
      ctx.strokeStyle = color; ctx.lineWidth = ancho; ctx.lineJoin = "round"; ctx.beginPath();
      (l || []).forEach(t => t.forEach((q, i) => { const p = pos(q[0], q[1]); ctx[i ? "lineTo" : "moveTo"](p[0], p[1]); }));
      ctx.stroke();
    };
    if (window.LIMITES && !pos.detallado) { 
      lineas(window.LIMITES.dep, "rgba(11,15,20,.55)", 2.6); lineas(window.LIMITES.dep, "rgba(195,204,216,.8)", 1);
      lineas(window.LIMITES.pais, "rgba(11,15,20,.7)", 4); lineas(window.LIMITES.pais, "#fff", 1.6);
    }
    if (pos.estelas) Movimiento.dibujarEnImagen(ctx, pos.estelas, pos.acerc);
    if (pos.viento) pos.viento.dibujar(ctx, c, 0);
    if (!tramo) nombrar(ctx, pos, c);                           // en el video van al final, encima de las estelas
    ctx.textBaseline = "middle";
    const mm = numerar(ctx, c, lluvia, pos);
    if (!tramo) [Acumulado, Temperatura, Rios].forEach(q => q.dibujarFicha(ctx, pos, ARRIBA, LADO, LETRA));      // en el video va al final, encima de los nombres
    ctx.restore();

    // Cabecera, en una línea: logo, lugar, fecha y hora. Si el lugar es largo, la fecha baja debajo de la hora
    ctx.fillStyle = "#0b0f14"; ctx.fillRect(0, 0, W, ARRIBA); ctx.fillRect(0, bajo, W, H - bajo);
    dibujarMarca(ctx, 16, (ARRIBA - ALTO_MARCA) / 2, ALTO_MARCA);
    ctx.textBaseline = "middle";
    const x = 16 + ANCHO_MARCA + 8, lugar = "· " + rotulo(pos, c), reloj = hora(c.radar_utc), fecha = dia(c.radar_utc);
    ctx.font = "13px system-ui, sans-serif"; const af = ctx.measureText(fecha).width;
    ctx.font = "15px system-ui, sans-serif"; const al = ctx.measureText("· " + (pos.estacion ? pos.lugar[0] + " · 00.0 °C" : pos.zona)).width;
    ctx.font = "700 27px system-ui, sans-serif"; const ah = ctx.measureText("12:00 p. m.").width;      // ancho fijo: que nada se corra en el video
    const junto = pos.junto = pos.junto === undefined ? x + al + 12 + af + 10 + ah <= W - 16 : pos.junto;
    ctx.textAlign = "right"; ctx.fillStyle = "#fff"; ctx.fillText(reloj, W - 16, junto ? 22 : 15);
    ctx.fillStyle = "#9ba5af"; ctx.font = "13px system-ui, sans-serif";
    ctx.fillText(fecha, junto ? W - 16 - (tramo ? ah : anchoHora(ctx, reloj)) - 10 : W - 16, junto ? 24 : 34);
    ctx.textAlign = "left"; ctx.fillStyle = "#c3ccd5"; ctx.font = "15px system-ui, sans-serif"; ctx.textBaseline = "alphabetic";
    ctx.fillText(lugar, x, BASE_MARCA, W - 16 - ah - (junto ? af + 22 : 12) - x);
    ctx.textBaseline = "middle";

    if (tramo) lineaDeTiempo(ctx, Date.parse(c.radar_utc), tramo, bajo);
    pie(ctx, bajo + (tramo ? TIEMPO : 0), mm, !tramo, pos, Temperatura.nota(c) || Rios.nota(c), e.modo, Vientos.nota(c));
  }
  function anchoHora(ctx, t) { const f = ctx.font; ctx.font = "700 27px system-ui, sans-serif"; const w = ctx.measureText(t).width; ctx.font = f; return w; }

  // De dónde a dónde va el video o GIF y en qué momento está
  function lineaDeTiempo(ctx, ahora, tramo, y) {
    const W = LADO, lx = 16, lw = W - 32, ly = y + 14, [ini, fin] = tramo, en = f => lx + lw * (fin > ini ? (f - ini) / (fin - ini) : 1);
    const barra = (hasta, color) => { ctx.strokeStyle = color; ctx.lineWidth = 6; ctx.lineCap = "round"; ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(Math.max(lx + .1, hasta), ly); ctx.stroke(); };
    ctx.textBaseline = "middle";
    barra(lx + lw, "#2c353f"); barra(en(ahora), "#dde0e4");
    ctx.font = "12px system-ui, sans-serif"; ctx.fillStyle = "#9ba5af";
    ctx.textAlign = "left"; ctx.fillText(hora(ini), lx - 3, ly + 19);
    ctx.textAlign = "right"; ctx.fillText(hora(fin), lx + lw + 3, ly + 19);
    ctx.textAlign = "center";
    const cada = [.5, 1, 2, 3, 4, 6].map(h => h * 3600000).find(p => lw * p / (fin - ini) > 80) || 6 * 3600000;    // cada cuánto cabe una hora escrita
    const lima = 5 * 3600000;                                // para que caigan en horas de Perú
    for (let f = Math.ceil((ini - lima) / cada) * cada + lima; f < fin; f += cada) {
      const x = en(f);
      ctx.fillStyle = "#cbd0d6"; ctx.fillRect(x - 1, ly - 3, 2, 6);
      if (x > lx + 95 && x < lx + lw - 95) { ctx.fillStyle = "#9ba5af"; ctx.fillText(hora(f), x, ly + 19); }
    }
    ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(en(ahora), ly, 7, 0, 7); ctx.fill();
  }

  // De quién es lo que se ve, según lo que esté encendido
  function deSenamhi(radar, estaciones) {
    if (/IGP/.test(RADAR.fuentes)) return radar || estaciones ? (radar ? "radar del IGP" + (estaciones ? " y estaciones" : "") : "estaciones") + ", vía Senamhi" : "";
    return radar || estaciones ? "Senamhi (" + (radar ? "radar" + (estaciones ? " y estaciones" : "") : "estaciones") + ")" : "";
  }

  // La escala de colores de las nubes, la misma del panel. Sin radar reemplaza a la de lluvia: con los colores de Senamhi, un rojo o un
  // verde de las nubes se leería como lluvia
  function escalaNubes(ctx, x, y, modo) {
    const { fondo, etiquetas } = P.LEYENDAS[modo], W = 170, g = l => { ctx.fillStyle = "#ebeff3"; ctx.fillText(l, x, y + 16); x += ctx.measureText(l).width + 8; };
    const puntos = [...fondo.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})(?: (\d+)%)?/g)];
    g("Nubes"); x += 4; g(etiquetas[0]);
    const d = ctx.createLinearGradient(x, 0, x + W, 0);
    puntos.forEach((p, i) => d.addColorStop(p[2] ? p[2] / 100 : i ? 1 : 0, "#" + p[1]));
    ctx.fillStyle = d; ctx.fillRect(x, y + 9, W, 12); x += W + 8;
    g(etiquetas[etiquetas.length - 1]);
    return x + 6;
  }

  // Leyenda y fuentes, con el menor texto posible: las estelas y los puntos se entienden mirando el mapa. De los mm sí se dice
  // hasta qué hora están medidos: en una foto suelta nadie puede tocar el número. El ✓ se explica solo en la imagen, si hay alguno
  function pie(ctx, y, mm, conOficial, pos, temp, modo, viento) {
    ctx.textAlign = "left"; ctx.font = "13px system-ui, sans-serif";
    let x = 16;
    if (!pos.conRadar) x = escalaNubes(ctx, x, y, modo);
    else CLASES.forEach(k => {
      ctx.fillStyle = k[1]; ctx.fillRect(x, y + 9, 16, 12);
      ctx.fillStyle = "#ebeff3"; ctx.fillText(k[0], x + 21, y + 16); x += 21 + ctx.measureText(k[0]).width + 14;
    });
    if (verRayos) { trazarRayo(ctx, x + 6, y + 15, 8); ctx.fillStyle = "#ebeff3"; ctx.fillText("Rayos", x + 17, y + 16); x += 17 + ctx.measureText("Rayos").width + 14; }
    if (pos.tapado) {                                            // si no entra el nombre completo, va el corto
      const t = x + 21 + ctx.measureText("Radar tapado").width <= LADO - 8 ? "Radar tapado" : "Tapado";
      ctx.save(); ctx.translate(x, y + 9); ctx.beginPath(); ctx.rect(0, 0, 16, 12); ctx.clip(); Mapa.muestraSombra(ctx, 16, 12); ctx.restore();
      ctx.fillStyle = "#ebeff3"; ctx.fillText(t, x + 21, y + 16);
    }
    ctx.fillStyle = "#9ba5af"; ctx.font = "12px system-ui, sans-serif";
    if (mm) {
      const l = [mm.horas && (mm.relojes ? "mm caídos en esas horas" : "mm medidos hasta: " + mm.horas), conOficial && mm.oficial && "✓ total oficial del día (7 a. m. a 7 a. m.)"].filter(Boolean);
      if (mm.horas) Acumulado.dibujarReloj(ctx, 21, y + 35.5, 5);
      ctx.fillText(l.join(" · ") || "mm: lluvia medida por estaciones", mm.horas ? 31 : 16, y + 36); y += 17;
    }
    if (temp) { ctx.fillText(temp, 16, y + 36); y += 17; }
    if (viento) { ctx.fillText(viento, 16, y + 36); y += 17; }
    const fuentes = [deSenamhi(pos.propio && +el("opRad").value > 0, !!mm || !!temp || !!pos.estacion), pos.conSat && +el("opSat").value > 0 && "NOAA (satélite)"].filter(Boolean);
    ctx.fillStyle = "#c3ccd5";
    if (pos.deRespaldo) { ctx.fillText(RADAR.respaldo.credito, 16, y + 36); y += 17; }
    if (fuentes.length) ctx.fillText("Fuente: " + fuentes.join(" · "), 16, y + 36);
    ctx.font = "10px system-ui, sans-serif"; ctx.fillStyle = "#7f8a95";      // el crédito del mapa lo pide su licencia
    ctx.textAlign = "right"; ctx.fillText("© OpenMapTiles © openstreetmap.org", LADO - 16, y + 36.5); ctx.textAlign = "left";
  }

  // Los cuadros de las últimas horas, listos para dibujarse uno por uno (los usan el video y el GIF)
  let generacion = 0;
  async function prepararCuadros(horas, escala, opciones) {
    const e = P.estado();
    const todo = horas === "tramo", fin = Date.parse(e.cuadros[todo ? e.cuadros.length - 1 : e.indice].radar_utc);
    const lista = todo ? e.cuadros.slice() : e.cuadros.slice(0, e.indice + 1).filter(c => Date.parse(c.radar_utc) >= fin - horas * 3600000);
    const tramo = [Date.parse(lista[0].radar_utc), fin];
    const am = altoMapa(true, lista), caja = [0, ARRIBA, LADO, ARRIBA + am], deQuien = Vientos.visible() ? Vientos : Movimiento, conEstelas = deQuien.paraVideo(lista, encuadre(am), caja);
    const alto = ALTO, hoja = () => {
      const l = document.createElement("canvas"), x = l.getContext("2d", opciones);
      l.width = Math.round(LADO * escala); l.height = Math.round(alto * escala);
      x.scale(escala, escala); x.imageSmoothingQuality = "high";
      return x;
    };
    const ctx = hoja(), lienzo = ctx.canvas, pos = await prepararMapa(am, escala, lista);
    const nombres = hoja(); let escrito = null;               // solo cambian si se ve la temperatura, y una vez por hora
    const escribir = c => {
      const f = Temperatura.firma(c);
      if (f === escrito) return;
      escrito = f; nombres.clearRect(0, 0, LADO, alto); nombrar(nombres, pos, c);
    };
    let estelas = conEstelas;
    const reiniciar = () => { estelas = deQuien.paraVideo(lista, pos, caja); };
    let antes = hoja(), ahora = hoja(), iAntes = 0, iAhora = 0;
    // El viento cubre todo el mapa: los números se vuelven a poner encima, para que no los raye
    let numAntes = null, numAhora = null;
    if (deQuien === Vientos) { numAntes = hoja(); numAhora = hoja(); }
    const pintar = async i => {                              // compone el cuadro i; el anterior queda guardado para el fundido
      const c = lista[i];
      const [s, r] = await Promise.all([c.sat ? imagen(P.urlSat(c, e.modo)) : null, imagen(c.radar)]);
      [antes, ahora] = [ahora, antes]; iAntes = iAhora; iAhora = i;
      componer(ahora, c, s, r, pos, e, tramo);
      if (numAhora) { [numAntes, numAhora] = [numAhora, numAntes]; numAhora.clearRect(0, 0, LADO, alto); numerar(numAhora, c, r, pos); }
    };
    // Fundido entre los dos últimos cuadros (a: 0 = anterior, 1 = nuevo). No inventa lluvia ni movimiento: solo mezcla dos
    // cuadros reales ya compuestos, así que cuesta una copia. La hora no se mezcla (se leería doble): cambia a la mitad.
    const fundir = (a, t) => {
      mezclar(a);
      ctx.save(); ctx.beginPath(); ctx.rect(0, ARRIBA, LADO, am); ctx.clip();
      if (estelas) estelas.dibujar(ctx, lista[iAhora], t);    // después de mezclar: son las mismas de un cuadro a otro
      escribir(lista[iAhora]); ctx.drawImage(nombres.canvas, 0, 0, LADO, alto);
      if (numAhora) ctx.drawImage((a < .5 ? numAntes : numAhora).canvas, 0, 0, LADO, alto);
      [Acumulado, Temperatura, Rios].forEach(q => q.dibujarFicha(ctx, pos, ARRIBA, LADO, LETRA));
      ctx.restore();
    };
    const mezclar = a => {
      const W = LADO, y = ARRIBA + am, f = j => Date.parse(lista[j].radar_utc);
      ctx.drawImage((a < .5 ? antes : ahora).canvas, 0, 0, W, alto);
      if (a >= 1) return;
      ctx.save();
      ctx.beginPath(); ctx.rect(0, ARRIBA, W, am); ctx.clip();
      ctx.drawImage(antes.canvas, 0, 0, W, alto);
      ctx.globalAlpha = a; ctx.drawImage(ahora.canvas, 0, 0, W, alto);
      ctx.restore();
      ctx.fillStyle = "#0b0f14"; ctx.fillRect(0, y, W, 44);  // la barra avanza de forma continua
      lineaDeTiempo(ctx, f(iAntes) + (f(iAhora) - f(iAntes)) * a, tramo, y);
    };
    return { lista, lienzo, ctx, pintar, fundir, reiniciar, fin, modo: e.modo };
  }

  // Video MP4 (H.264) con el codificador del propio equipo. Más nítido que el GIF y con todos los colores.
  const FPS = 30, PASOS = 6, FINAL = 15;                    // cada cuadro toma 0,2 s, todo en fundido, y el último queda 0,5 s
  const suave = a => a * a * (3 - 2 * a);                    // el fundido arranca y termina despacio
  async function codecDeVideo(alto) {                        // null = este equipo no puede crear el video
    if (!window.VideoEncoder || !window.VideoFrame) return null;
    for (const codec of ["avc1.640028", "avc1.4d0028", "avc1.42e028"]) {
      const c = { codec, width: LADO * ESCALA_VIDEO, height: alto || ALTO * ESCALA_VIDEO, bitrate: 4e6, framerate: FPS, avc: { format: "avc" } };
      try { if ((await VideoEncoder.isConfigSupported(c)).supported) return c; } catch (e) { /* se prueba el siguiente */ }
    }
    return null;
  }
  const cargarMuxer = () => window.Mp4Muxer ? Promise.resolve() : new Promise((ok, mal) => {   // solo se baja si alguien exporta
    const t = document.createElement("script");
    t.src = "lib/mp4-muxer.js"; t.onload = ok; t.onerror = () => { t.remove(); mal(new Error("No cargó mp4-muxer")); };
    document.head.appendChild(t);
  });
  async function crearVideo(horas, progreso) {
    const mia = ++generacion, [q] = await Promise.all([prepararCuadros(horas, ESCALA_VIDEO), cargarMuxer()]);
    const config = await codecDeVideo(q.lienzo.height);
    if (!config) throw new Error("Este equipo no puede crear video");
    const { Muxer, ArrayBufferTarget } = window.Mp4Muxer;
    const muxer = new Muxer({ target: new ArrayBufferTarget(), fastStart: "in-memory",
      video: { codec: "avc", width: config.width, height: config.height, frameRate: FPS } });
    let falla = null, n = 0;
    const cod = new VideoEncoder({ output: (t, m) => { try { muxer.addVideoChunk(t, m); } catch (e) { falla = e; } }, error: e => { falla = e; } });
    try {
      cod.configure(config);
      for (let i = 0; i < q.lista.length; i++) {
        await q.pintar(i);
        const total = (i ? PASOS : 1) + (i === q.lista.length - 1 ? FINAL : 0);
        for (let k = 1; k <= total; k++, n++) {
          if (mia !== generacion) return null;               // se cerró la ventana o se pidió otro
          if (falla) throw falla;
          q.fundir(i && k < PASOS ? suave(k / PASOS) : 1, n / FPS);      // en la pausa final las estelas siguen
          const f = new VideoFrame(q.lienzo, { timestamp: Math.round(n * 1e6 / FPS), duration: Math.round(1e6 / FPS) });
          cod.encode(f, { keyFrame: n % (2 * FPS) === 0 }); f.close();
          while (cod.encodeQueueSize > 6 && !falla) await new Promise(r => setTimeout(r, 5));
        }
        progreso((i + 1) / q.lista.length * .95);
        await respirar();
      }
      await cod.flush();
      if (falla) throw falla;
    } finally { if (cod.state !== "closed") cod.close(); }
    if (mia !== generacion) return null;
    muxer.finalize();
    return new File([muxer.target.buffer], nombreDe(q.fin) + ".mp4", { type: "video/mp4" });
  }

  const PASOS_GIF = 3, TIEMPO_GIF = 70, CASI_IGUAL = 24;                      // un cuadro del radar = 3 del GIF de 0,07 s
  async function crearGif(horas, progreso) {
    const mia = ++generacion, G = window.gifenc;
    const { lista, lienzo, ctx, pintar: componerCuadro, fundir, reiniciar, fin, modo } = await prepararCuadros(horas, 1, { willReadFrequently: true });
    const leer = (a, t) => { fundir(a, t); return ctx.getImageData(0, 0, lienzo.width, lienzo.height).data; };
    // Una sola paleta para todo el GIF, tomada de tres cuadros: evita parpadeos de color. El del medio va a mitad de fundido.
    const muestras = [...new Set([0, lista.length >> 1, lista.length - 1])], junto = [];
    for (const i of muestras) { await componerCuadro(i); reiniciar(); junto.push(leer(junto.length === 1 ? .5 : 1, 0)); }
    reiniciar();
    const todo = new Uint8Array(junto.reduce((a, d) => a + d.length, 0));
    junto.reduce((a, d) => (todo.set(d, a), a + d.length), 0);
    // Los tonos de las nubes van fijos en la paleta para que el degradado no cambie de color
    const RAMPAS = { azul: [[14, 18, 26], [88, 107, 131], [226, 234, 243]], gris: [[16, 17, 19], [104, 106, 111], [232, 233, 236]] };
    const rampa = RAMPAS[modo], paleta = G.quantize(todo, rampa ? 170 : 240);
    if (rampa) for (let i = 0; i < 70; i++) {
      const u = i / 69 * 2, k = u < 1 ? 0 : 1, f = u - k;
      paleta.push(rampa[k].map((v, j) => Math.round(v + (rampa[k + 1][j] - v) * f)));
    }
    CLASES.forEach(k => paleta.push(k[1].match(/\d+/g).map(Number)));
    paleta.push([255, 228, 92], [16, 21, 28], [255, 255, 255]);
    const vacio = paleta.length; paleta.push([0, 0, 0]);      // color "igual que antes"

    // Tabla color -> puesto en la paleta (6 bits por canal). Se llena sola y evita buscar cada píxel.
    const tabla = new Int16Array(1 << 18).fill(-1), pr = new Int32Array(vacio), pv = new Int32Array(vacio), pa = new Int32Array(vacio);
    for (let q = 0; q < vacio; q++) { pr[q] = paleta[q][0]; pv[q] = paleta[q][1]; pa[q] = paleta[q][2]; }
    function buscar(R, V, A) {
      let m = Infinity, ind = 0;
      for (let q = 0; q < vacio; q++) {
        const x = pr[q] - R, y = pv[q] - V, z = pa[q] - A, d = x * x + y * y + z * z;
        if (d < m) { m = d; ind = q; }
      }
      return ind;
    }
    function indexar(px) {
      const c32 = new Uint32Array(px.buffer), out = new Uint8Array(c32.length);
      for (let p = 0, antes = -1, ind = 0; p < c32.length; p++) {
        const c = c32[p];
        if (c !== antes) {
          antes = c;
          const k = (c >> 2 & 63) | (c >> 4 & 4032) | (c >> 6 & 258048);
          ind = tabla[k];
          if (ind < 0) ind = tabla[k] = buscar(c & 255, c >> 8 & 255, c >> 16 & 255);
        }
        out[p] = ind;
      }
      return out;
    }
    // En los cuadros intermedios no se vuelve a guardar lo que casi no cambia (las nubes, sobre todo): el GIF pesa mucho
    // menos y no se nota, porque cada cuadro completo sí sale exacto.
    const parecidos = new Uint8Array(vacio * vacio);
    for (let a = 0; a < vacio; a++) for (let b = 0; b < vacio; b++)
      parecidos[a * vacio + b] = (pr[a] - pr[b]) ** 2 + (pv[a] - pv[b]) ** 2 + (pa[a] - pa[b]) ** 2 <= CASI_IGUAL ** 2 ? 1 : 0;
    const gif = G.GIFEncoder();
    let previo = null, n = 0;
    for (let i = 0; i < lista.length; i++) {
      await componerCuadro(i);
      for (let k = i ? 1 : PASOS_GIF; k <= PASOS_GIF; k++) {
        if (mia !== generacion) return null;                 // se cerró la ventana o se pidió otro
        const idx = indexar(leer(k / PASOS_GIF, n++ * TIEMPO_GIF / 1000));
        if (previo && k < PASOS_GIF) for (let p = 0; p < idx.length; p++) if (parecidos[idx[p] * vacio + previo[p]]) idx[p] = previo[p];
        const entero = idx.slice();
        if (previo) for (let p = 0; p < idx.length; p++) if (idx[p] === previo[p]) idx[p] = vacio;
        gif.writeFrame(idx, lienzo.width, lienzo.height, {
          palette: previo ? undefined : paleta, delay: i === lista.length - 1 && k === PASOS_GIF ? 600 : TIEMPO_GIF,
          transparent: !!previo, transparentIndex: vacio, dispose: 1, repeat: 0 });
        previo = entero;
      }
      progreso((i + 1) / lista.length);
      await respirar();
    }
    gif.finish();
    return new File([gif.bytes()], nombreDe(fin) + ".gif", { type: "image/gif" });
  }
  function nombreDe(ms) {                                    // con la hora de Perú
    const f = new Date(ms - 5 * 3600000).toISOString();
    return "lluvia-" + RADAR.id + "-" + f.slice(0, 10) + "-" + f.slice(11, 16).replace(":", "");
  }

  // Foto del cuadro que se está viendo. JPG: pesa poco y es el formato en que WhatsApp envía las fotos
  async function crearImagen() {
    const e = P.estado(), c = e.cuadros[e.indice], am = altoMapa(false, [c]), estelas = Movimiento.paraImagen(c, encuadre(am), [0, ARRIBA, LADO, ARRIBA + am]);
    const pos = await prepararMapa(am, ESCALA_IMAGEN, [c]), lienzo = document.createElement("canvas");
    lienzo.width = LADO * ESCALA_IMAGEN; lienzo.height = ALTO * ESCALA_IMAGEN;
    pos.estelas = estelas; pos.viento = Vientos.visible() ? Vientos.paraVideo([c], pos, [0, ARRIBA, LADO, ARRIBA + am]) : null;
    const ctx = lienzo.getContext("2d");
    ctx.scale(ESCALA_IMAGEN, ESCALA_IMAGEN); ctx.imageSmoothingQuality = "high";
    const [s, r] = await Promise.all([c.sat ? imagen(P.urlSat(c, e.modo)) : null, imagen(c.radar)]);
    if (!r) throw new Error("No cargó la lluvia de este cuadro");      // sin ella parecería que no llueve
    componer(ctx, c, s, r, pos, e, null);
    const datos = await new Promise(ok => lienzo.toBlob(ok, "image/jpeg", .93));
    return new File([datos], nombreDe(Date.parse(c.radar_utc)) + ".jpg", { type: "image/jpeg" });
  }

  function ventana(html) {
    const d = document.createElement("dialog");
    d.className = "ventana"; d.innerHTML = html;
    document.body.appendChild(d);
    d.addEventListener("click", ev => { if (ev.target === d || ev.target.closest("[data-cerrar]")) d.close(); });
    return d;
  }
  // Botones Compartir (si el equipo puede) y Descargar de un archivo recién creado
  function ofrecer(compartir, bajar, f, url) {
    bajar.hidden = false;
    bajar.onclick = () => { const a = document.createElement("a"); a.href = url; a.download = f.name; a.click(); };
    if (navigator.canShare && navigator.canShare({ files: [f] })) {
      compartir.hidden = false;
      compartir.onclick = () => navigator.share({ files: [f] }).catch(() => { /* la persona canceló */ });
    }
  }
  function prepararImagen() {
    const d = ventana('<h2>Exportar imagen</h2><div id="imgCuerpo"></div>' +
      '<div class="fila"><button id="imgCompartir" class="principal" hidden>Compartir</button>' +
      '<button id="imgBajar" class="principal" hidden>Descargar</button><button data-cerrar>Cerrar</button></div>');
    const q = s => d.querySelector(s);
    let url = null, vez = 0;
    const abrir = async directo => {
      const mia = ++vez;
      P.parar(); d.showModal();
      q("#imgCompartir").hidden = q("#imgBajar").hidden = true;
      q("#imgCuerpo").innerHTML = "<p>Armando la imagen…</p>";
      let f;
      try { f = await crearImagen(); }
      catch (err) { console.error(err); if (mia === vez) q("#imgCuerpo").innerHTML = "<p>No se pudo armar la imagen. Cierra y vuelve a intentarlo.</p>"; return; }
      if (mia !== vez) return;
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(f);
      q("#imgCuerpo").innerHTML = '<img alt="Vista previa de la imagen" src="' + url + '"><p><small>JPG de ' +
        (f.size / 1024 < 1000 ? Math.round(f.size / 1024) + " KB" : (f.size / 1048576).toFixed(1).replace(".", ",") + " MB") +
        " · Sale la zona y la hora que tienes en pantalla.</small></p>";
      ofrecer(q("#imgCompartir"), q("#imgBajar"), f, url);
      // En el celular abre de frente la lista de WhatsApp y demás; si el navegador no lo permite, queda el botón
      if (directo && d.open && matchMedia("(pointer: coarse)").matches && !q("#imgCompartir").hidden) q("#imgCompartir").click();
    };
    el("btnImagen").onclick = () => abrir(true);             // ícono sobre el mapa: directo a compartir
    el("btnExportar").onclick = () => abrir(false);          // botón: ventana con Compartir y Descargar
  }
  function prepararVideo() {
    const d = ventana('<h2>Exportar video</h2><div id="vidCuerpo"></div>' +
      '<div class="fila" id="vidHoras"><span>Duración:</span><button data-h="tramo" hidden></button><button data-h="1">1 hora</button><button data-h="2">2 horas</button><button data-h="3">3 horas</button></div>' +
      '<div class="fila" id="vidTipos"><span>Formato:</span><button data-t="mp4">Video</button><button data-t="gif">GIF</button></div>' +
      '<div class="fila"><button id="vidCompartir" class="principal" hidden>Compartir</button>' +
      '<button id="vidBajar" class="principal" hidden>Descargar</button><button data-cerrar>Cerrar</button></div>');
    const q = s => d.querySelector(s);
    let url = null, horas = 2, tipo = null, vez = 0;
    // Un tramo largo se puede exportar: quien lo elige sabe cuánto va a durar, y que tarda más
    const largo = gif => {
      const n = horas === "tramo" ? P.estado().cuadros.length : 0, s = Math.round(n * (gif ? PASOS_GIF * TIEMPO_GIF / 1000 : PASOS / FPS));
      return s < 20 ? "" : " Durará " + (s < 90 ? s + " segundos" : (s / 60).toFixed(1).replace(".", ",") + " minutos") + (n > 100 ? " y puede tardar un buen rato en armarse." : ".");
    };
    // Con un tramo elegido en la línea se exporta ese tramo; si no, las últimas 1, 2 o 3 horas, como siempre
    function ofrecerTramo() {
      const si = Linea.propio();
      d.querySelectorAll("[data-h]").forEach(b => { b.hidden = si !== (b.dataset.h === "tramo"); });
      q('[data-h="tramo"]').textContent = "Lo elegido en la línea: " + Linea.enTexto(Linea.duracion());
      if (si) horas = "tramo"; else if (horas === "tramo") horas = 2;
    }
    async function hacer() {
      const mia = ++vez, gif = tipo === "gif", nombre = gif ? "GIF" : "video";
      d.querySelectorAll("[data-h]").forEach(b => b.classList.toggle("activo", b.dataset.h === String(horas)));
      d.querySelectorAll("[data-t]").forEach(b => b.classList.toggle("activo", b.dataset.t === tipo));
      q("#vidCompartir").hidden = q("#vidBajar").hidden = true;
      q("#vidCuerpo").innerHTML = "<p>Armando el " + nombre + "…" + largo(gif) + '</p><progress max="1" value="0"></progress>';
      let f;
      try { f = await (gif ? crearGif : crearVideo)(horas, v => { const p = q("progress"); if (p && mia === vez) p.value = v; }); }
      catch (err) {
        console.error(err);
        if (mia === vez) q("#vidCuerpo").innerHTML = "<p>No se pudo armar el " + nombre + ". Prueba con menos horas" + (gif ? "" : " o con el formato GIF") + ".</p>";
        return;
      }
      if (!f || mia !== vez) return;
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(f);
      q("#vidCuerpo").innerHTML = (gif ? '<img alt="Vista previa del GIF" src="' + url + '">' :
        '<video src="' + url + '" autoplay loop muted playsinline controls aria-label="Vista previa del video"></video>') + "<p><small>" +
        (f.size / 1048576).toFixed(1).replace(".", ",") + " MB · Sale la zona que tienes en pantalla. Para otra, cierra, acércate en el mapa y vuelve a exportar.</small></p>";
      ofrecer(q("#vidCompartir"), q("#vidBajar"), f, url);
    }
    q("#vidHoras").addEventListener("click", ev => { if (ev.target.dataset.h) { horas = ev.target.dataset.h === "tramo" ? "tramo" : +ev.target.dataset.h; hacer(); } });
    q("#vidTipos").addEventListener("click", ev => { if (ev.target.dataset.t) { tipo = ev.target.dataset.t; hacer(); } });
    d.addEventListener("close", () => { generacion++; vez++; const v = q("video"); if (v) v.pause(); });
    el("btnVideo").onclick = async () => {
      P.parar(); ofrecerTramo(); d.showModal();
      if (!tipo) {                                           // la primera vez: ¿este equipo puede crear video?
        const puede = await codecDeVideo();
        tipo = puede ? "mp4" : "gif";
        if (!puede) { q("#vidTipos").hidden = true; q("h2").textContent = "Exportar GIF"; }
        if (!d.open) return;
      }
      hacer();
    };
  }

  // ================================================================ Aviso y leyenda
  function prepararTextos() {
    const leyenda = document.createElement("div");
    leyenda.innerHTML = '<h3>Donde el radar no ve bien</h3><div style="display:flex;align-items:center;gap:10px"><canvas id="leySombra" width="72" height="40" style="width:36px;height:20px;border-radius:5px;flex:none"></canvas>' +
      "<span>tapado por cerros o fuera de alcance</span></div>" +
      '<p class="nota" style="margin-top:4px">' + RADAR.noVe + "</p>" +
      '<h3>Rayos · satélite</h3><div style="display:flex;align-items:center;gap:10px"><canvas id="leyRayos" width="116" height="60" style="width:58px;height:30px;flex:none"></canvas>' +
      "<span>rayos en esa zona, en 5 minutos</span></div>" +
      '<p class="nota" style="margin-top:4px">Toca el número para ver la hora del último y si va subiendo. Si te acercas mucho, los ves uno por uno. ' +
      "La posición es aproximada y no indica si cayeron a tierra.</p>";
    el("clases").after(leyenda);
    const s = el("leySombra").getContext("2d"); s.scale(2, 2); Mapa.muestraSombra(s, 36, 20);
    const x = el("leyRayos").getContext("2d");
    x.scale(2, 2); trazarGrupo(x, 29, 15, 14);

    const pie = document.createElement("div");
    pie.id = "aviso";
    pie.innerHTML = 'Avisos oficiales: <a href="https://www.senamhi.gob.pe" target="_blank" rel="noopener">Senamhi</a> · Datos: NOAA GOES-19, ' + RADAR.fuentes + " · <button>Sobre los datos</button> · <button>Contacto</button>";
    document.querySelector(".controles").after(pie);
    const d = ventana("<h2>Sobre los datos</h2>" +
      "<p>Esta página es un proyecto personal e informativo. No pertenece a Senamhi ni a NOAA, y ninguna de las dos la respalda.</p>" +
      "<p><b>Fuentes.</b> Nubes y rayos: satélite GOES-19 de NOAA. Las tres vistas de nubes usan su canal infrarrojo; “Infrarrojo” lleva la paleta de colores de Senamhi. Lluvia: " + RADAR.fuenteRadar + ", reconstruida por colores; no es el dato original. " + RADAR.limpieza + (RADAR.limpieza ? " " : "") +
      "Milímetros: estaciones automáticas de Senamhi, tal como las publica; la suma por lluvia la hace esta página. Temperatura: la última de la estación de Senamhi más cercana al lugar que ves; puede tener una o dos horas. " +
      "Lo normal de cada mes: promedios climáticos 1991–2020 de Senamhi; la diferencia la calcula esta página." + (RADAR.rios ? " Ríos: caudal, nivel y umbrales de las estaciones de Senamhi; son datos automáticos y pueden fallar. Sullana, Poechos y, cuando falta el de Senamhi, Tambogrande: informe diario del Proyecto Especial Chira Piura (PECHP)." : "") + ((RADAR.temperatura || {}).mar ? " Temperatura del mar: Dirección de Hidrografía y Navegación, Marina de Guerra del Perú." : "") + "</p>" +
      "<p><b>Límites.</b> Puede haber retrasos, errores o zonas que el radar no ve, " + RADAR.limites + ". " +
      "Que aquí no aparezca lluvia o un rayo no significa que no haya peligro. El satélite no detecta todos los rayos. " +
      "Los drenes y quebradas del mapa muestran por dónde pasan, no si se desbordaron. Los límites de distritos son referenciales.</p>" +
      '<p><b>En una emergencia</b>, guíate por los avisos de <a href="https://www.senamhi.gob.pe" target="_blank" rel="noopener">Senamhi</a>, ' +
      '<a href="https://www.gob.pe/indeci" target="_blank" rel="noopener">Indeci</a> y tus autoridades locales.</p>' +
      "<p>Se ofrece tal como está, sin garantía de exactitud ni de disponibilidad.</p>" +
      "<p><small>Mapa: © OpenMapTiles, © colaboradores de OpenStreetMap (licencia ODbL), vía OpenFreeMap; puede tener errores. " +
      "Fronteras del mapa completo: Natural Earth. Ciudades: GeoNames (CC BY 4.0) y Wikidata.</small></p>" +
      '<div class="fila"><button data-cerrar>Cerrar</button></div>');
    const [bDatos, bContacto] = pie.querySelectorAll("button");
    bDatos.onclick = () => d.showModal();

    const correo = ["contacto", "lluvia.pe"].join("@");             // armado aquí para que no lo recojan tan fácil los programas de spam
    const k = ventana("<h2>Contacto</h2>" +
      '<p>¿Viste un error o tienes una sugerencia? Escribe a <a href="mailto:' + correo + '"><b>' + correo + "</b></a>.</p>" +
      "<p>Es un proyecto personal, así que la respuesta puede tardar.</p>" +
      '<p><b>No es un canal de emergencias.</b> Para avisos oficiales, consulta a <a href="https://www.senamhi.gob.pe" target="_blank" rel="noopener">Senamhi</a> ' +
      'e <a href="https://www.gob.pe/indeci" target="_blank" rel="noopener">Indeci</a>.</p>' +
      '<div class="fila"><button class="principal" id="copiarCorreo">Copiar correo</button><button data-cerrar>Cerrar</button></div>');
    const copiar = k.querySelector("#copiarCorreo");
    copiar.onclick = async () => {
      try { await navigator.clipboard.writeText(correo); copiar.textContent = "Copiado"; } catch (e) { copiar.textContent = "Cópialo de arriba"; }
      setTimeout(() => { copiar.textContent = "Copiar correo"; }, 2000);
    };
    bContacto.onclick = () => k.showModal();
  }

  // ================================================================ Actualización sola
  // Senamhi publica un cuadro cada 5 min, siempre 3 min 38 s después de su hora (medido el 22-dic-2026).
  // La página calcula cuándo debería estar listo el siguiente y pregunta recién ahí: casi no gasta pedidos. Si Senamhi viene atrasado,
  // sigue preguntando cada 20 y luego cada 30 segundos por unos 13 minutos; después, cada 2 minutos.
  const CICLO = 300000, DEMORA_SENAMHI = 218000, PROCESO = 55000;
  // Quien vuelve tras un rato ve "actualizando…" hasta saber si hay algo nuevo: la hora del último cuadro sola parecía la de ahora
  let actualizando = false;
  function marcar(si) {
    if (si === actualizando) return;
    actualizando = si;
    const e = P && P.estado(), n = e ? e.cuadros.length : 0;
    if (!n || !P.esUltimo(e.cuadros[e.indice])) return;
    ponerBurbuja(e.cuadros[n - 1], n - 1, n);
    P.avisar();
  }
  function vigilar(recargar, verCuadros, alFallar) {
    let reloj = null, intentos = 0, fallas = 0, ocupado = false;
    function programar() {
      clearTimeout(reloj);
      if (document.hidden) return;                          // pestaña oculta: no se pide nada
      if (fallas && fallas <= Paquetes.ESPERAS.length) {      // no se pudo leer: insiste pronto, a los 3, 6 y 12 segundos
        reloj = setTimeout(revisar, Paquetes.ESPERAS[fallas - 1] * (1 + Math.random() * .2));
        return;
      }
      const l = verCuadros(), ultimo = l.length ? Date.parse(l[l.length - 1].radar_utc) : 0;
      const falta = ultimo + CICLO + DEMORA_SENAMHI + PROCESO - Date.now();
      reloj = setTimeout(revisar, falta > 0 ? Math.max(falta, 15000) : intentos < 10 ? 20000 : intentos < 30 ? 30000 : 120000);
    }
    async function revisar() {
      if (ocupado) return;
      ocupado = true;
      let r = null;
      try { r = await recargar(); } catch (e) { console.warn(e); }
      intentos = r ? 0 : intentos + 1;
      fallas = r === null ? fallas + 1 : 0;
      alFallar(fallas);
      ocupado = false;
      if (r !== null || fallas > Paquetes.ESPERAS.length) marcar(false);
      programar();
    }
    Red.alVolver(() => {
      const l = verCuadros();
      intentos = fallas = 0;
      if (l.length && Date.now() - Date.parse(l[l.length - 1].radar_utc) > CICLO + DEMORA_SENAMHI + PROCESO) marcar(true);
      revisar();
    });
    setInterval(() => {                                      // mantiene al día el "hace N min"
      const e = P && P.estado(), n = e ? e.cuadros.length : 0;
      if (!n || document.hidden || !P.esUltimo(e.cuadros[e.indice])) return;
      ponerBurbuja(e.cuadros[n - 1], n - 1, n);
      P.avisar();
    }, 20000);
    if (verCuadros().length) programar(); else setTimeout(revisar, 0);
  }

  // ================================================================ Inicio
  function iniciar(compartido) {
    P = compartido;
    el("btnAnterior").innerHTML = ICONO.antes; el("btnSiguiente").innerHTML = ICONO.despues; icono(false);
    el("btnRayos").innerHTML = ICONO.rayo + "Rayos"; el("btnVideo").innerHTML = ICONO.video + '<span class="largo">Exportar video</span><span class="corto">Video</span>';
    el("btnExportar").innerHTML = ICONO.foto + '<span class="largo">Exportar imagen</span><span class="corto">Imagen</span>';
    // El ícono de compartir que cada equipo usa: flecha que sale del cuadro (Apple) o tres puntos unidos
    el("btnImagen").innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + (/iPhone|iPad|Mac/.test(navigator.userAgent)
      ? "M8 9H5v12h14V9h-3M12 15V2.500M8 6.500l4-4 4 4" : "M8.300 10.700l7.400-4.400M8.300 13.300l7.400 4.400M9 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 19a3 3 0 1 1-6 0 3 3 0 0 1 6 0z") + '"/></svg>';
    L.DomEvent.disableClickPropagation(el("btnImagen"));     // que no cuente como toque en el mapa
    el("tira").innerHTML = CLASES.map(k => '<span><i style="background:' + k[1] + '"></i>' + k[0] + "</span>").join("");
    Mapa.crear(P.A.map, crearCapaCiudades(P.A.map)); Lluvia.reemplazar(P.A.map, P.A.radar);
    capas.push(crearCapaRayos(P.A.map));
    Acumulado.iniciar(P, capas.map(k => k.renderer), alDibujar);
    Movimiento.iniciar(P); Vientos.iniciar(P);
    Cabecera.iniciar(P);
    Temperatura.iniciar(P, alDibujar);
    Rios.iniciar(P, alDibujar);
    el("btnRayos").onclick = () => { verRayos = !verRayos; el("btnRayos").classList.toggle("activo", verRayos); Gustos.guardar("rayos", verRayos); alDibujar(); };
    if (Gustos.rayos) { verRayos = true; el("btnRayos").classList.add("activo"); }
    prepararTextos();
    prepararImagen();
    prepararVideo();
    window.addEventListener("resize", alDibujar);
  }

  return { limitarMapa, icono, alDibujar, iniciar, vigilar, sinRadar, desdeLas, actualizando: () => actualizando };
})();
