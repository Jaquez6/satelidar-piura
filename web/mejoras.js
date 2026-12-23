/* Mejoras de la página: mapa limitado a la zona del radar, línea de tiempo con horas,
   rayos de GOES-19 (GLM), exportar GIF y aviso. Se conecta con index.html mediante
   Mejoras.limitarMapa, icono, alDibujar, iniciar y vigilar. */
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
    bajar: svg("M10.700 3h2.600v9.200l3.300-3.300 1.900 1.900L12 17.300 5.500 10.800l1.900-1.900 3.300 3.300zM4 19h16v2.500H4z")
  };

  let P = null;              // lo que index.html comparte con este archivo
  let verRayos = true;
  const capas = [];          // una capa de rayos por mapa

  // ================================================================ Mapa limitado
  function limitarMapa(map, vista) {
    const zona = L.latLngBounds(vista);
    map.options.zoomSnap = 0;
    map.options.zoomDelta = 0.5;
    map.options.maxBoundsViscosity = 1;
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

  // ================================================================ Rayos
  const MIN5 = 300;
  function rayosDe(c) {
    // Rayos de los 10 minutos previos al cuadro: los últimos 5 brillantes, los anteriores apagados.
    const lista = (window.RAYOS && window.RAYOS.lista) || [];
    const t = Date.parse(c.radar_utc) / 1000;
    let a = 0, b = lista.length;
    while (a < b) { const m = (a + b) >> 1; if (lista[m][0] <= t - 2 * MIN5) a = m + 1; else b = m; }
    const r = [];
    for (; a < lista.length && lista[a][0] <= t; a++) r.push({ d: lista[a], nuevo: lista[a][0] > t - MIN5 });
    return r;
  }
  const tamano = e => e < 100 ? 6 : e < 800 ? 8.5 : 12;      // según el brillo (fJ)
  const nombreBrillo = e => e < 100 ? "tenue" : e < 800 ? "medio" : "intenso";

  // Dibuja un rayito centrado en (x, y). Lo usan el mapa y el GIF.
  const FORMA = [[.25, -1.2], [-.75, .2], [-.08, .2], [-.3, 1.2], [.8, -.28], [.1, -.28]];
  function trazarRayo(ctx, x, y, r, nuevo) {
    ctx.beginPath();
    FORMA.forEach((p, i) => ctx[i ? "lineTo" : "moveTo"](x + p[0] * r, y + p[1] * r));
    ctx.closePath();
    ctx.lineJoin = "round";
    ctx.globalAlpha = nuevo ? 1 : .55;
    ctx.lineWidth = 2.5; ctx.strokeStyle = "#1a1030"; ctx.stroke();
    ctx.fillStyle = nuevo ? "#fffbe0" : "#c9b8ff"; ctx.fill();
    ctx.globalAlpha = 1;
  }
  const Rayo = L.CircleMarker.extend({
    _updatePath() {
      const R = this._renderer;
      if (!R._drawing || this._empty()) return;
      trazarRayo(R._ctx, this._point.x, this._point.y, this._radius, this.options.nuevo);
    }
  });
  function textoRayo(d) {
    return "<b>" + horaSeg(d[0] * 1000) + "</b><br>Brillo: " + num(d[3]) + " fJ (" + nombreBrillo(d[3]) + ")" +
      "<br>Duración: " + (d[4] / 1000).toFixed(2).replace(".", ",") + " s<br>Extensión: ~" + num(d[5]) + " km²";
  }
  function crearCapaRayos(map) {
    map.createPane("rayos").style.zIndex = 660;
    const renderer = L.canvas({ pane: "rayos", padding: 0.1, tolerance: 5 });
    return { map, renderer, grupo: L.layerGroup().addTo(map) };
  }
  function pintarRayos(c, lado) {
    capas.forEach((k, i) => {
      k.grupo.clearLayers();
      // Lado a lado: el mapa izquierdo es solo satélite, los rayos van en el derecho.
      if (!verRayos || (lado ? i === 0 : i === 1)) return;
      rayosDe(c).forEach(r => new Rayo([r.d[1], r.d[2]],
        { pane: "rayos", renderer: k.renderer, radius: tamano(r.d[3]), nuevo: r.nuevo })
        .bindTooltip(() => textoRayo(r.d), Object.assign({ className: "rayo" },
          k.map.latLngToContainerPoint([r.d[1], r.d[2]]).y < 130 ? { direction: "bottom", offset: [0, 12] } : { direction: "top", offset: [0, -10] }))
        .addTo(k.grupo));
    });
  }

  // ================================================================ Línea de tiempo
  function icono(animando) {
    const b = el("btnPlay");
    b.innerHTML = animando ? ICONO.pausa : ICONO.play;
    b.title = animando ? "Pausar" : "Reproducir";
    b.setAttribute("aria-label", b.title);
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
        const r = rayosDe(c).filter(q => q.nuevo).length;                  // barrita: cuántos rayos hubo
        if (r) html += '<i style="left:' + x * 100 + "%;height:" + Math.min(14, 3 + Math.sqrt(r)) +
          "px;top:" + (-18 - Math.min(14, 3 + Math.sqrt(r))) + 'px"></i>';
      }
    });
    el("marcas").innerHTML = html;
  }
  function ponerBurbuja(c, i, n) {
    const b = el("burbuja"), pista = el("pista").clientWidth;
    let nota = dia(c.radar_utc);
    if (i === n - 1) {
      const min = Math.max(0, Math.round((Date.now() - Date.parse(c.radar_utc)) / 60000));
      nota += " · hace " + (min < 90 ? min + " min" : Math.round(min / 60) + " h");
    }
    b.innerHTML = "<b>" + hora(c.radar_utc) + "</b><small>" + nota + "</small>";
    el("cuadro").setAttribute("aria-valuetext", hora(c.radar_utc) + ", " + nota);
    const x = 8 + (n > 1 ? i / (n - 1) : 1) * (pista - 16), m = b.offsetWidth / 2;
    b.style.left = Math.max(0, Math.min(pista - 2 * m, x - m)) + "px";
  }

  let firmaMarcas = "";
  function alDibujar() {
    if (!P) return;
    const e = P.estado(), c = e.cuadros[e.indice];
    if (!c) return;
    const utc = f => new Date(f).toLocaleTimeString("es-PE", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hour12: false });
    el("hora").innerHTML = "<small>Radar " + utc(c.radar_utc) + " UTC" + (c.sat_utc ? " · satélite " + utc(c.sat_utc) + " UTC" : "") + "</small>";
    ponerBurbuja(c, e.indice, e.cuadros.length);
    pintarRayos(c, e.lado);
    const firma = [e.cuadros.length, c && e.cuadros[0].radar_utc, el("marcas").clientWidth, verRayos, window.RAYOS && window.RAYOS.hasta].join();
    if (firma !== firmaMarcas) { firmaMarcas = firma; ponerMarcas(e.cuadros); }
  }

  // ================================================================ Exportar GIF
  const LADO = 600, ARRIBA = 66, ABAJO = 74;
  const CLASES = [["Llovizna", "rgb(140,230,60)"], ["Ligera", "rgb(255,224,0)"], ["Moderada", "rgb(255,140,0)"],
    ["Fuerte", "rgb(232,30,40)"], ["Muy fuerte", "rgb(255,50,210)"]];
  const imagen = url => new Promise(ok => {
    const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = url;
  });
  const respirar = () => new Promise(r => setTimeout(r, 0));

  // Cuadrado que se está viendo en el mapa (o la zona completa), en coordenadas Mercator
  function encuadre() {
    const e = P.estado(), map = (e.lado ? P.B : P.A).map, crs = L.CRS.EPSG3857;
    const z = L.latLngBounds(P.VISTA), v = map.getBounds();
    const a = crs.project(L.latLng(z.getNorth(), z.getWest())), b = crs.project(L.latLng(z.getSouth(), z.getEast()));
    const a2 = crs.project(v.getNorthWest()), b2 = crs.project(v.getSouthEast());
    const total = Math.min(b.x - a.x, a.y - b.y);
    const lado = Math.min(total, Math.max(b2.x - a2.x, a2.y - b2.y));
    const cx = Math.min(b.x - lado / 2, Math.max(a.x + lado / 2, (a2.x + b2.x) / 2));
    const cy = Math.min(a.y - lado / 2, Math.max(b.y + lado / 2, (a2.y + b2.y) / 2));
    const x0 = cx - lado / 2, y0 = cy + lado / 2, k = LADO / lado;
    return (lat, lon) => { const p = crs.project(L.latLng(lat, lon)); return [(p.x - x0) * k, ARRIBA + (y0 - p.y) * k]; };
  }

  function componer(ctx, c, sat, lluvia, pos, e, avance) {
    const W = LADO, H = ARRIBA + LADO + ABAJO;
    ctx.fillStyle = "#0b0f14"; ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.beginPath(); ctx.rect(0, ARRIBA, LADO, LADO); ctx.clip();
    const pegar = (im, l) => {
      if (!im) return;
      const p = l ? pos(l.norte, l.oeste) : pos(P.VISTA[1][0], P.VISTA[0][1]);
      const q = l ? pos(l.sur, l.este) : pos(P.VISTA[0][0], P.VISTA[1][1]);
      ctx.drawImage(im, p[0], p[1], q[0] - p[0], q[1] - p[1]);
    };
    pegar(sat, c.sat_limites); pegar(lluvia, c.radar_limites);
    const lineas = (l, color, ancho) => {
      ctx.strokeStyle = color; ctx.lineWidth = ancho; ctx.lineJoin = "round"; ctx.beginPath();
      (l || []).forEach(t => t.forEach((q, i) => { const p = pos(q[0], q[1]); ctx[i ? "lineTo" : "moveTo"](p[0], p[1]); }));
      ctx.stroke();
    };
    if (window.LIMITES) { lineas(window.LIMITES.dep, "rgba(141,153,168,.5)", .8); lineas(window.LIMITES.pais, "rgba(230,237,245,.8)", 1.4); }
    if (verRayos) rayosDe(c).forEach(r => { const p = pos(r.d[1], r.d[2]); trazarRayo(ctx, p[0], p[1], tamano(r.d[3]), r.nuevo); });
    ctx.font = "600 13px system-ui, sans-serif"; ctx.textBaseline = "middle"; ctx.textAlign = "left";
    P.CIUDADES.forEach(q => {
      const p = pos(q[1], q[2]);
      ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(p[0], p[1], 2.5, 0, 7); ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = "#0b0f14"; ctx.strokeText(q[0], p[0] + 6, p[1]); ctx.fillText(q[0], p[0] + 6, p[1]);
    });
    ctx.restore();

    // Cabecera: marca y hora
    ctx.fillStyle = "#1a212b"; ctx.fillRect(0, 0, W, ARRIBA); ctx.fillRect(0, ARRIBA + LADO, W, ABAJO);
    ctx.fillStyle = "#e8edf3"; ctx.textAlign = "left"; ctx.font = "700 19px system-ui, sans-serif";
    ctx.fillText(document.title, 16, 25);
    ctx.fillStyle = "#9aa7b6"; ctx.font = "13px system-ui, sans-serif"; ctx.fillText(location.host, 16, 47);
    ctx.textAlign = "right"; ctx.fillStyle = "#fff"; ctx.font = "700 27px system-ui, sans-serif";
    ctx.fillText(hora(c.radar_utc), W - 16, 25);
    ctx.fillStyle = "#9aa7b6"; ctx.font = "13px system-ui, sans-serif"; ctx.fillText(dia(c.radar_utc), W - 16, 49);
    ctx.fillStyle = "#4fa3ff"; ctx.fillRect(0, ARRIBA - 3, W * avance, 3);

    // Pie: leyenda y fuentes
    const y = ARRIBA + LADO;
    ctx.textAlign = "left"; ctx.font = "13px system-ui, sans-serif";
    let x = 16;
    CLASES.forEach(k => {
      ctx.fillStyle = k[1]; ctx.fillRect(x, y + 17, 16, 12);
      ctx.fillStyle = "#e8edf3"; ctx.fillText(k[0], x + 21, y + 24); x += 21 + ctx.measureText(k[0]).width + 14;
    });
    if (verRayos) { trazarRayo(ctx, x + 6, y + 23, 8, true); ctx.fillStyle = "#e8edf3"; ctx.fillText("Rayo", x + 17, y + 24); }
    ctx.fillStyle = "#9aa7b6"; ctx.font = "12px system-ui, sans-serif";
    ctx.fillText("Datos: NOAA GOES-19 y radar de Senamhi · no es un aviso oficial", 16, y + 54);
  }

  let generacion = 0;
  async function crearGif(horas, progreso) {
    const mia = ++generacion, G = window.gifenc, e = P.estado();
    const fin = Date.parse(e.cuadros[e.indice].radar_utc);
    const lista = e.cuadros.slice(0, e.indice + 1).filter(c => Date.parse(c.radar_utc) > fin - horas * 3600000);
    const lienzo = document.createElement("canvas");
    lienzo.width = LADO; lienzo.height = ARRIBA + LADO + ABAJO;
    const ctx = lienzo.getContext("2d", { willReadFrequently: true }), pos = encuadre();
    const pintar = async i => {
      const c = lista[i];
      const [s, r] = await Promise.all([c.sat ? imagen(P.urlSat(c, e.modo)) : null, imagen(c.radar)]);
      componer(ctx, c, s, r, pos, e, (i + 1) / lista.length);
      return ctx.getImageData(0, 0, lienzo.width, lienzo.height).data;
    };
    // Una sola paleta para todo el GIF, tomada de tres cuadros: evita parpadeos de color
    const muestras = [...new Set([0, lista.length >> 1, lista.length - 1])], junto = [];
    for (const i of muestras) junto.push(await pintar(i));
    const todo = new Uint8Array(junto.reduce((a, d) => a + d.length, 0));
    junto.reduce((a, d) => (todo.set(d, a), a + d.length), 0);
    const paleta = G.quantize(todo, 240);
    CLASES.forEach(k => paleta.push(k[1].match(/\d+/g).map(Number)));
    paleta.push([255, 251, 224], [201, 184, 255], [255, 255, 255]);
    const vacio = paleta.length; paleta.push([0, 0, 0]);      // color "igual que antes"

    const gif = G.GIFEncoder();
    let previo = null;
    for (let i = 0; i < lista.length; i++) {
      if (mia !== generacion) return null;                   // se cerró la ventana o se pidió otro
      const idx = G.applyPalette(await pintar(i), paleta.slice(0, vacio)), entero = idx.slice();
      if (previo) for (let p = 0; p < idx.length; p++) if (idx[p] === previo[p]) idx[p] = vacio;
      gif.writeFrame(idx, lienzo.width, lienzo.height, {
        palette: i ? undefined : paleta, delay: i === lista.length - 1 ? 1800 : 220,
        transparent: i > 0, transparentIndex: vacio, dispose: 1, repeat: 0 });
      previo = entero;
      progreso((i + 1) / lista.length);
      await respirar();
    }
    gif.finish();
    const f = new Date(fin - 5 * 3600000).toISOString();      // hora de Perú para el nombre
    return new File([gif.bytes()], "lluvia-piura-" + f.slice(0, 10) + "-" + f.slice(11, 16).replace(":", "") + ".gif", { type: "image/gif" });
  }

  function ventana(html) {
    const d = document.createElement("dialog");
    d.className = "ventana"; d.innerHTML = html;
    document.body.appendChild(d);
    d.addEventListener("click", ev => { if (ev.target === d || ev.target.closest("[data-cerrar]")) d.close(); });
    return d;
  }
  function prepararGif() {
    const d = ventana('<h2>Exportar GIF</h2><div id="gifCuerpo"></div>' +
      '<div class="fila" id="gifHoras"><span>Duración:</span><button data-h="1">1 hora</button><button data-h="2">2 horas</button><button data-h="3">3 horas</button></div>' +
      '<div class="fila"><button id="gifCompartir" class="principal" hidden>Compartir</button>' +
      '<button id="gifBajar" class="principal" hidden>Descargar</button><button data-cerrar>Cerrar</button></div>');
    let url = null;
    const q = s => d.querySelector(s);
    async function hacer(h) {
      d.querySelectorAll("[data-h]").forEach(b => b.classList.toggle("activo", +b.dataset.h === h));
      q("#gifCompartir").hidden = q("#gifBajar").hidden = true;
      q("#gifCuerpo").innerHTML = '<p>Armando el GIF…</p><progress max="1" value="0"></progress>';
      let f;
      try { f = await crearGif(h, v => { const p = q("progress"); if (p) p.value = v; }); }
      catch (err) { console.error(err); q("#gifCuerpo").innerHTML = "<p>No se pudo armar el GIF. Prueba con menos horas.</p>"; return; }
      if (!f) return;
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(f);
      q("#gifCuerpo").innerHTML = '<img alt="Vista previa del GIF" src="' + url + '"><p><small>' +
        (f.size / 1048576).toFixed(1).replace(".", ",") + " MB</small></p>";
      q("#gifBajar").hidden = false;
      q("#gifBajar").onclick = () => { const a = document.createElement("a"); a.href = url; a.download = f.name; a.click(); };
      if (navigator.canShare && navigator.canShare({ files: [f] })) {
        q("#gifCompartir").hidden = false;
        q("#gifCompartir").onclick = () => navigator.share({ files: [f] }).catch(() => { /* la persona canceló */ });
      }
    }
    q("#gifHoras").addEventListener("click", ev => { if (ev.target.dataset.h) hacer(+ev.target.dataset.h); });
    d.addEventListener("close", () => { generacion++; });
    el("btnGif").onclick = () => { P.parar(); d.showModal(); hacer(2); };
  }

  // ================================================================ Aviso y leyenda
  function prepararTextos() {
    const leyenda = document.createElement("div");
    leyenda.innerHTML = '<h3>Rayos · satélite</h3><canvas id="leyRayos" width="560" height="44" style="width:280px;height:22px"></canvas>' +
      '<p class="nota" style="margin-top:4px">Más grande = más brillo visto desde el satélite. Morado = de hace 5 a 10 minutos. ' +
      "Pasa el puntero (o toca) un rayo para ver su hora. La posición es aproximada y no indica si cayó a tierra.</p>";
    el("clases").after(leyenda);
    const x = el("leyRayos").getContext("2d");
    x.scale(2, 2); x.font = "12px system-ui, sans-serif"; x.textBaseline = "middle";
    [[8, 6, 1, "tenue"], [70, 8.5, 1, "medio"], [138, 12, 1, "intenso"], [214, 8.5, 0, "anterior"]].forEach(r => {
      trazarRayo(x, r[0], 11, r[1] * .8, !!r[2]); x.fillStyle = "#e8edf3"; x.fillText(r[3], r[0] + 12, 12);
    });

    const pie = document.createElement("div");
    pie.id = "aviso";
    pie.innerHTML = "No es un aviso oficial · Datos: NOAA GOES-19 y radar de Senamhi · <button>Sobre los datos</button>";
    document.querySelector(".controles").after(pie);
    const d = ventana("<h2>Sobre los datos</h2>" +
      "<p>Esta página es un proyecto personal e informativo. No pertenece a Senamhi ni a NOAA, y ninguna de las dos la respalda.</p>" +
      "<p><b>Fuentes.</b> Nubes y rayos: satélite GOES-19 de NOAA. Lluvia: imagen del radar de Senamhi en Piura, reconstruida por colores; no es el dato original.</p>" +
      "<p><b>Límites.</b> Puede haber retrasos, errores o zonas que el radar no ve, sobre todo en la sierra y lejos de Piura. " +
      "Que aquí no aparezca lluvia o un rayo no significa que no haya peligro. El satélite no detecta todos los rayos.</p>" +
      '<p><b>En una emergencia</b>, guíate por los avisos de <a href="https://www.senamhi.gob.pe" target="_blank" rel="noopener">Senamhi</a>, ' +
      '<a href="https://www.gob.pe/indeci" target="_blank" rel="noopener">Indeci</a> y tus autoridades locales.</p>' +
      "<p>Se ofrece tal como está, sin garantía de exactitud ni de disponibilidad.</p>" +
      '<p><a href="https://github.com/Jaquez6/satelidar-piura/issues" target="_blank" rel="noopener">Reportar un error</a></p>' +
      '<div class="fila"><button data-cerrar>Cerrar</button></div>');
    pie.querySelector("button").onclick = () => d.showModal();
  }

  // ================================================================ Actualización sola
  // Senamhi publica un cuadro cada 5 min, siempre 3 min 38 s después de su hora (medido el 22-dic-2026).
  // La página calcula cuándo debería estar listo el siguiente y pregunta recién ahí: casi no gasta pedidos.
  const CICLO = 300000, DEMORA_SENAMHI = 218000, PROCESO = 75000;
  function vigilar(recargar, verCuadros) {
    let reloj = null, intentos = 0, ocupado = false;
    function programar() {
      clearTimeout(reloj);
      if (document.hidden) return;                          // pestaña oculta: no se pide nada
      const l = verCuadros(), ultimo = l.length ? Date.parse(l[l.length - 1].radar_utc) : 0;
      const falta = ultimo + CICLO + DEMORA_SENAMHI + PROCESO - Date.now();
      reloj = setTimeout(revisar, falta > 0 ? Math.max(falta, 15000) : intentos < 12 ? 20000 : 120000);
    }
    async function revisar() {
      if (ocupado) return;
      ocupado = true;
      try { intentos = await recargar() ? 0 : intentos + 1; } catch (e) { intentos++; }
      ocupado = false;
      programar();
    }
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { intentos = 0; revisar(); } });
    setInterval(() => {                                      // mantiene al día el "hace N min"
      const e = P && P.estado(), n = e ? e.cuadros.length : 0;
      if (!n || document.hidden || e.indice !== n - 1) return;
      ponerBurbuja(e.cuadros[n - 1], n - 1, n);
      const min = Math.max(0, Math.round((Date.now() - Date.parse(e.cuadros[n - 1].radar_utc)) / 60000));
      el("estado").textContent = el("estado").textContent.replace(/hace \d+ min/, "hace " + min + " min");
    }, 20000);
    programar();
  }

  // ================================================================ Inicio
  function iniciar(compartido) {
    P = compartido;
    el("btnAnterior").innerHTML = ICONO.antes; el("btnSiguiente").innerHTML = ICONO.despues; icono(false);
    el("btnRayos").innerHTML = ICONO.rayo + "Rayos"; el("btnGif").innerHTML = ICONO.bajar + "Exportar GIF";
    capas.push(crearCapaRayos(P.A.map), crearCapaRayos(P.B.map));
    el("btnRayos").onclick = () => { verRayos = !verRayos; el("btnRayos").classList.toggle("activo", verRayos); alDibujar(); };
    prepararTextos();
    prepararGif();
    window.addEventListener("resize", alDibujar);
  }

  return { limitarMapa, icono, alDibujar, iniciar, vigilar };
})();
