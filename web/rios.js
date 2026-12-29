/* Ríos sobre el mapa: caudal (m³/s) o nivel (m) medido cada hora por las estaciones de Senamhi, con el color de sus umbrales de alerta.
   Los datos los junta worker/rios.js en datos/rios.json y se piden recién al encender el botón. No se ve junto con los mm ni la
   temperatura. Se conecta con mejoras.js. Solo en los radares que llevan "rios: true" (radares/*.js).
   Nunca se deja ver un dato viejo como si fuera de ahora: siempre lleva su hora, pasadas 3 horas sale apagado y pasadas 6 no sale. */
window.Rios = (function () {
  "use strict";
  const TAMBOGRANDE = "47E0522C";      // se inunda y Senamhi deja de publicarla a ratos: sale siempre, aunque sea "sin dato"
  // Mientras falte, va el dato diario del Proyecto Especial Chira Piura, de las 7 a. m. Sullana y la salida de Poechos solo tienen ese
  // ("diarias" en el archivo; llevan su lista en "datos"). Siempre con su hora en el mapa; apagado pasado
  // el mediodía y, si a las 10 a. m. del día siguiente no salió el nuevo, ya no se muestra
  const DIARIO_VIEJO = 5, DIARIO_VENCE = 27;
  const HAY = !!RADAR.rios, VIEJO = 3, VENCE = 6, HORAS = 48, CADA = 300000;
  const NIVELES = [null, ["Umbral amarillo", "#ffd21f", "#1a1400"], ["Umbral naranja", "#ff8a1a", "#1a0d00"], ["Umbral rojo", "#ff1f1f", "#ffffff"]];
  const AGUA = "#5fc3ff", FONDO = "#10283a", FUENTE = "system-ui, sans-serif";
  let P = null, ver = false, avisar = null, datos = null, pedido = 0, ocupado = false, reloj = null;
  let grupo = null, firma = "", fija = null, clavada = null, abierta = null, puestas = new Map();

  // Los ríos guardan 72 horas: en un día más viejo no hay nada que mostrar, y "sin dato" haría pensar que falló la estación
  const visible = () => ver && !!datos && (!ultimo || horaDe(ultimo) >= datos.desde), boton = () => document.getElementById("btnRios");
  const limaDe = h => new Date((h - 5) * 3600000);
  // ---------------------------------------------------------------- Lectura
  // Hora hasta la que se mira: la del cuadro o, en el último, la de ahora
  function horaDe(c) { return Math.floor((P.esUltimo(c) ? Date.now() : Date.parse(c.radar_utc)) / 3600000); }
  const PECHP = "Proyecto Especial Chira Piura";
  const nivelDe = (e, v) => e.um ? e.um.filter(u => v >= u).length : 0;
  // Hacia dónde va: primero lo que cambió en la última hora (5 % o 10 cm); si fue poco, en unas 3 horas (3 % o 10 cm), porque un río
  // grande crece despacio y decir "estable" engañaría. 1 sube, -1 baja, 0 estable, null si no se sabe
  function rumbo(e, i) {
    let s = null;
    for (const [atras, parte] of [[[1], .05], [[3, 4, 2], .03]]) {
      const k = atras.map(n => i - n).find(q => q >= 0 && e.v[q] !== null);
      if (k === undefined) continue;
      const a = e.v[i] - e.v[k], poco = e.u === "N" ? .1 : Math.max(.5, parte * e.v[k]);
      s = a >= poco ? 1 : a <= -poco ? -1 : 0;
      if (s) return s;
    }
    return s;
  }
  // -> { v, h, i, viejo, nivel, va } o { v: null, antes }
  function leer(e, h) {
    let i = Math.min(h - datos.desde, e.v.length - 1);
    while (i >= 0 && e.v[i] === null) i--;
    const suya = datos.desde + i;
    if (i < 0 || h - suya > VENCE) {
      const l = e.datos || e.c === TAMBOGRANDE && datos.diario && datos.diario.datos, d = l && l.filter(x => x.h <= h && h - x.h <= DIARIO_VENCE).pop();
      if (d) return { v: d.v, h: d.h, max: d.max, diario: true, viejo: h - d.h > DIARIO_VIEJO, nivel: nivelDe(e, d.v), va: null };
      return { v: null, antes: i < 0 ? null : suya };
    }
    return { v: e.v[i], h: suya, i, viejo: h - suya > VIEJO, nivel: nivelDe(e, e.v[i]), va: rumbo(e, i) };
  }

  // ---------------------------------------------------------------- Textos
  const miles = n => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, "\u00a0"), coma = (n, d) => n.toFixed(d).replace(".", ",");
  const cifra = (e, v) => e.u === "N" ? coma(v, 2) : v < 10 ? coma(v, 1) : miles(v), unidad = e => e.u === "N" ? "m" : "m³/s";
  const tope = (e, u) => e.u === "N" ? coma(u, 1) : miles(u);
  const FLECHA = { 1: "▲", "-1": "▼" }, VA = { 1: "sube", "-1": "baja", 0: "estable" };
  const reloj12 = h => { const n = limaDe(h).getUTCHours(); return (n % 12 || 12) + (n < 12 ? "\u00a0a.\u00a0m." : "\u00a0p.\u00a0m."); };
  const dia = h => limaDe(h).toLocaleDateString("es-PE", { timeZone: "UTC", day: "numeric", month: "short" }).replace(/\.$/, "");
  const cuando = (h, ref) => reloj12(h) + (limaDe(h).getUTCDate() === limaDe(ref).getUTCDate() ? "" : " del " + dia(h));
  const mismoDia = (a, b) => limaDe(a).getUTCDate() === limaDe(b).getUTCDate(), deHoy = (h, ref) => (mismoDia(h, ref) ? "de hoy" : "de ayer") + " a las " + reloj12(h);
  const color = r => r.nivel ? NIVELES[r.nivel][1] : AGUA;

  // Las últimas 48 horas hasta la lectura que se ve, con la raya de los tres umbrales y, a la derecha, su número
  function grafico(e, r) {
    const W = e.um ? 186 : 220, H = 78, n = HORAS, a = r.i - n, pts = [];
    for (let k = Math.max(0, a); k <= r.i; k++) if (e.v[k] !== null) pts.push([k - a, e.v[k]]);
    const vs = pts.map(p => p[1]), alto = Math.max(...vs), bajo = e.u === "N" ? Math.max(0, Math.min(...vs) - .3) : 0;
    const rayas = (e.um || []).map((u, i) => [u, NIVELES[i + 1][1]]);
    const techo = Math.max(alto, ...rayas.map(q => q[0])) * 1.06, x = k => 3 + k / n * (W - 8), y = v => H - (v - bajo) / Math.max(techo - bajo, .01) * (H - 8), f = q => q.toFixed(1);
    let s = "", trazo = "", area = "", ini = null;
    for (let k = 1; k <= n; k++) if (limaDe(datos.desde + a + k).getUTCHours() === 0) {      // medianoche: dónde cambia el día
      s += '<rect x="' + f(x(k)) + '" y="4" width="1" height="' + (H - 4) + '" rx="0" fill="#2f3b48"/>';
      if (x(k) < W - 24) s += '<text x="' + f(Math.max(22, x(k) + 22)) + '" y="' + (H + 12) + '" text-anchor="middle" class="g">' + dia(datos.desde + a + k) + "</text>";
    }
    rayas.forEach(([u, c]) => { s += '<rect x="0" y="' + Math.round(y(u)) + '" width="' + W + '" height="2" rx="0" fill="' + c + '"/>'; });
    let piso = H + 5;                                                             // los números, de abajo hacia arriba y sin encimarse
    rayas.forEach(([u, c]) => { const ty = Math.min(y(u) + 4.5, piso); piso = ty - 11; s += '<text x="' + (W + 19) + '" y="' + f(ty) + '" text-anchor="middle" class="g n" style="fill:' + c + '">' + tope(e, u) + "</text>"; });
    const cerrar = k => { if (ini !== null) area += "L" + f(x(k)) + " " + H + "L" + f(x(ini)) + " " + H + "Z"; };
    pts.forEach(([k, v], i) => {                                                   // con más de 6 horas sin dato, la línea se corta
      const salta = !i || k - pts[i - 1][0] > 6, p = f(x(k)) + " " + f(y(v));
      if (salta) { if (i) cerrar(pts[i - 1][0]); ini = k; }
      trazo += (salta ? "M" : "L") + p; area += (salta ? "M" : "L") + p;
    });
    cerrar(n);
    s += '<path d="' + area + '" fill="rgba(95,195,255,.22)"/><path d="' + trazo + '" fill="none" stroke="' + AGUA + '" stroke-width="2"/>';
    s += '<circle cx="' + f(x(n)) + '" cy="' + f(y(r.v)) + '" r="3.5" fill="' + color(r) + '"/>';
    return '<svg width="220" height="' + (H + 16) + '" viewBox="0 0 220 ' + (H + 16) + '" aria-hidden="true">' + s + "</svg>";
  }
  function ficha(e, h) {
    const r = leer(e, h);
    if (r.v === null) return "<h3>" + e.n + "</h3><small>" + e.r + '</small><p class="sin">Sin dato ' + (e.datos ? "del " + PECHP : "de Senamhi") + (r.antes ? " desde las " + cuando(r.antes, h) : "").replace(/\.$/, "") + ".<br>El río podría estar crecido.</p>";
    if (r.diario) return "<h3>" + e.n + " <b>" + cifra(e, r.v) + "<i>" + unidad(e) + "</i></b></h3><small>" + e.r + " · caudal " + deHoy(r.h, h) + "</small>" +
      '<p style="color:' + (r.nivel ? color(r) : "#c3ccd6") + '">' + (r.nivel ? NIVELES[r.nivel][0] : e.um ? "Bajo los umbrales" : "Sin umbral publicado") + "</p>" +
      (e.um ? "<small>Umbrales: " + e.um.map((u, i) => '<b style="color:' + NIVELES[i + 1][1] + '">' + tope(e, u) + "</b>").join(" · ") + "</small>" : "") +
      (r.max ? "<small>Máx. en 24 horas: " + cifra(e, r.max) + "</small>" : "") + "<small>Dato del " + PECHP + "</small><small>Un dato al día: puede haber cambiado</small>";
    const v = e.v.slice(Math.max(0, r.i - HORAS), r.i + 1), max = Math.max(...v.filter(q => q !== null)), hm = datos.desde + Math.max(0, r.i - HORAS) + v.lastIndexOf(max);
    const estado = e.um ? r.nivel ? NIVELES[r.nivel][0] : "Bajo los umbrales" : "Sin umbral publicado";
    return "<h3>" + e.n + " <b>" + cifra(e, r.v) + "<i>" + unidad(e) + "</i></b></h3><small>" + e.r + " · " + (e.u === "N" ? "nivel" : "caudal") + " a las " + cuando(r.h, h) + "</small>" +
      '<p style="color:' + (r.nivel ? color(r) : "#c3ccd6") + '">' + estado + (r.va === null ? "" : " · " + (FLECHA[r.va] ? FLECHA[r.va] + " " : "") + VA[r.va]) + "</p>" + grafico(e, r) +
      "<small>Máx. " + cifra(e, max) + ", " + cuando(hm, r.h) + "</small><small>Senamhi · dato automático, puede fallar</small>";
  }

  // ---------------------------------------------------------------- Dónde va cada número
  const medidor = document.createElement("canvas").getContext("2d");
  const anchoDe = (t, letra, peso, k) => { medidor.font = peso + " " + letra * k + "px " + FUENTE; return medidor.measureText(t).width; };
  // Prueba arriba, abajo y a los lados del punto, sin pisar otra estación ni, si se puede, un nombre. Las que pasaron un umbral,
  // Tambogrande, Sullana y Poechos salen siempre; otra que no entra, o sin dato si se ve el mapa completo, queda como un punto, que también se toca
  function elegir(h, xy, nombres, marco, acerc, k) {
    const cajas = [], pisa = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
    const lista = datos.estaciones.map(e => ({ e, r: leer(e, h), p: xy(e.la, e.lo) })).filter(q => q.p[0] > marco[0] && q.p[0] < marco[2] && q.p[1] > marco[1] && q.p[1] < marco[3]);
    const puntos = lista.map(q => [q.p[0] - 5 * k, q.p[1] - 5 * k, q.p[0] + 5 * k, q.p[1] + 5 * k]);
    const peso = q => q.r.nivel || (q.e.c === TAMBOGRANDE ? .5 : q.e.datos && q.r.v !== null ? .3 : 0);
    lista.map((q, i) => [q, i]).sort((a, b) => peso(b[0]) - peso(a[0]) || a[1] - b[1]).forEach(([q, i]) => {
      const { e, r, p: [x, y] } = q, sin = r.v === null;
      q.t = sin ? "sin dato" : cifra(e, r.v); q.uni = sin ? "" : unidad(e); q.f = sin ? "" : r.diario ? (mismoDia(r.h, h) ? reloj12(r.h) : "ayer") : FLECHA[r.va] || ""; q.nombre = acerc >= .7 ? e.n : "";
      const w1 = anchoDe(q.t, sin ? 11 : 13, 700, k) + (q.uni ? anchoDe(q.uni, 9, 600, k) + 3 * k : 0) + (q.f ? anchoDe(q.f, 9, 700, k) + 3 * k : 0);
      q.w = Math.max(w1, q.nombre ? anchoDe(q.nombre, 10, 600, k) : 0) + 12 * k; q.w1 = w1; q.m = (q.nombre ? 31 : 19) * k;
      const d = 7 * k, lados = [[x - q.w / 2, y - d - q.m], [x - q.w / 2, y + d], [x + d, y - q.m / 2], [x - d - q.w, y - q.m / 2], [x + 2 * k, y - d - q.m], [x - q.w - 2 * k, y - d - q.m], [x + 2 * k, y + d], [x - q.w - 2 * k, y + d]];
      let mejor = null, menos = Infinity;
      lados.forEach(([a, b], n) => {
        const c = [a, b, a + q.w, b + q.m], area = q.w * q.m, afuera = area - pisa(c, marco);
        let choque = 0; cajas.forEach(o => { choque += pisa(c, o); }); puntos.forEach((o, j) => { if (j !== i) choque += pisa(c, o); });
        let tapa = 0; nombres.forEach(o => { tapa += pisa(c, o); });
        const costo = n + 20 * choque + 6 * afuera + 3 * tapa;
        if (costo < menos) { menos = costo; mejor = { c, limpio: !choque && !afuera && tapa < area * .12 }; }
      });
      q.caja = peso(q) || e.c === fija || mejor.limpio && (!sin || acerc >= .7) ? mejor.c : null;
      if (q.caja) cajas.push(q.caja);
    });
    return lista;
  }

  // ---------------------------------------------------------------- En la página
  const tinta = r => r.v === null ? ["#1b232c", "#c3ccd6", "#8c99a8"] : r.nivel ? [NIVELES[r.nivel][1], NIVELES[r.nivel][2], "#0b0f14"] : [FONDO, "#ffffff", AGUA];      // fondo, letra, borde
  function nombresDe(map, z) {                       // lo que ocupan los nombres de las ciudades
    const l = [];
    map.eachLayer(q => {
      const t = q instanceof L.CircleMarker && q.getTooltip && q.getTooltip(), d = t && t.options.className === "ciudad" && t.getElement();
      if (!d) return;
      const p = map.project(q.getLatLng(), z), w = anchoDe(d.textContent, 11, 600, 1), x = { right: p.x + 5, left: p.x - 7 - w }[t.options.direction] ?? p.x - w / 2, y = p.y + ({ bottom: 4, top: -18 }[t.options.direction] ?? -7);
      l.push([x, y, x + w, y + 14]);
    });
    return l;
  }
  const cerrar = () => { if (abierta) { abierta.ficha.remove(); abierta = null; } }, desclavar = () => { if (clavada) { clavada.ficha.remove(); clavada = null; } };
  function acomodarFija() {
    const q = fija && visible() && puestas.get(fija), map = P.A.map;
    if (!q || !q.nodo.isConnected || !map.getBounds().contains(q.lugar)) { desclavar(); return; }
    const html = ficha(q.e, q.h), vista = [map.getCenter(), map.getZoom(), map.getSize()].join();
    if (clavada && clavada.nodo === q.nodo && clavada.html === html && clavada.vista === vista) return;
    desclavar();
    clavada = Object.assign(Temperatura.abrirFicha(map, q.nodo, q.lugar, html, "ficha-t ficha-rio"), { html, vista });
  }
  function fijar(c) { if (c === fija) return; fija = c; cerrar(); firma = ""; if (ultimo) pintar(ultimo); }
  let ultimo = null;
  function pintar(c) {                               // lo llama mejoras.js cada vez que cambia el cuadro, y aquí al cambiar el zoom
    if (!HAY || !P) return;
    ultimo = c;
    const map = P.A.map;
    if (!visible() || !c || map.getSize().x < 20) { if (firma) { grupo.clearLayers(); puestas = new Map(); firma = ""; } cerrar(); desclavar(); return; }
    const z = map.getZoom(), h = horaDe(c), f = [z, h, datos.hecho, fija, map.getSize().x].join("|");
    if (f !== firma) {
      firma = f; grupo.clearLayers(); puestas = new Map(); cerrar();
      const xy = (a, b) => { const p = map.project([a, b], z); return [p.x, p.y]; }, [[s, o], [n, es]] = P.VISTA, [x0, y0] = xy(n, o), [x1, y1] = xy(s, es);
      elegir(h, xy, nombresDe(map, z), [x0, y0, x1, y1], z - map.getMinZoom(), 1).forEach(q => {
        const [fondo, letra, borde] = tinta(q.r), [x, y] = q.p, lugar = [q.e.la, q.e.lo];
        const chapa = q.caja ? '<div class="rio-n" style="left:' + (q.caja[0] - x).toFixed(1) + "px;top:" + (q.caja[1] - y).toFixed(1) + "px;width:" + q.w.toFixed(1) + "px;height:" + q.m + "px;background:" + fondo + ";color:" + letra + ";border-color:" + borde + '">' +
          (q.nombre ? "<small>" + q.nombre + "</small>" : "") + "<b" + (q.uni ? "" : ' class="sin"') + ">" + q.t + (q.uni ? "<i>" + q.uni + "</i>" : "") + (q.f ? "<u>" + q.f + "</u>" : "") + "</b></div>" : "";
        const m = L.marker(lugar, { pane: "rios", interactive: false, keyboard: false, icon: L.divIcon({ className: "", iconSize: [0, 0],
          html: '<div class="rio-t' + (q.r.viejo ? " viejo" : "") + '"><span style="background:' + (q.r.nivel ? fondo : borde) + '"></span>' + chapa + "</div>" }) }).addTo(grupo);
        const t = m.getElement().firstChild, nodo = t.querySelector(".rio-n") || t.firstChild;
        puestas.set(q.e.c, { e: q.e, h, nodo, lugar });
        t.addEventListener("pointerover", ev => { if (ev.pointerType === "mouse" && !ev.buttons && fija !== q.e.c && !abierta) abierta = Temperatura.abrirFicha(map, nodo, lugar, ficha(q.e, h), "ficha-t ficha-rio"); });
        t.addEventListener("pointerleave", cerrar);
        t.addEventListener("click", ev => { if (map.dragging.moved()) return; ev.stopPropagation(); fijar(fija === q.e.c ? null : q.e.c); });
      });
    }
    acomodarFija();
  }

  // ---------------------------------------------------------------- Lo mismo en la imagen, el video y el GIF
  function dibujar(ctx, pos, c, arriba, ancho, k) {
    pos.fichaR = null;
    if (!visible()) return;
    const h = horaDe(c), redondo = (...r) => ctx.roundRect ? ctx.roundRect(...r) : ctx.rect(...r.slice(0, 4));
    ctx.save(); ctx.textBaseline = "middle"; ctx.textAlign = "left";
    elegir(h, pos, pos.ciudades.cajas, [0, arriba, ancho, arriba + pos.am], pos.acerc, k).forEach(q => {
      const [fondo, letra, borde] = tinta(q.r), [x, y] = q.p;
      if (q.e.c === fija) pos.fichaR = { html: ficha(q.e, h), p: q.p, caja: q.caja };
      ctx.globalAlpha = q.r.viejo ? .6 : 1;
      ctx.beginPath(); ctx.arc(x, y, 4 * k, 0, 7); ctx.fillStyle = q.r.nivel ? fondo : borde; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = "#0b0f14"; ctx.stroke();
      if (!q.caja) return;
      const [a, b] = q.caja;
      ctx.beginPath(); redondo(a, b, q.w, q.m, 6 * k); ctx.fillStyle = fondo; ctx.fill(); ctx.lineWidth = k; ctx.strokeStyle = borde; ctx.stroke();
      ctx.fillStyle = letra;
      if (q.nombre) { ctx.font = "600 " + 10 * k + "px " + FUENTE; ctx.fillText(q.nombre, a + (q.w - ctx.measureText(q.nombre).width) / 2, b + 9 * k); }
      let px = a + (q.w - q.w1) / 2; const yc = b + q.m - 9 * k;
      [[q.t, q.uni ? 13 : 11, 700], [q.uni, 9, 600], [q.f, 9, 700]].filter(t => t[0]).forEach(([t, l, p]) => { ctx.font = p + " " + l * k + "px " + FUENTE; ctx.fillText(t, px, yc + (l < 11 ? k : 0)); px += ctx.measureText(t).width + 3 * k; });
    });
    ctx.restore();
  }
  function dibujarFicha(ctx, pos, arriba, ancho, k) { const f = pos.fichaR; if (f && visible()) Acumulado.dibujarCuadro(ctx, "ficha-t ficha-rio", f.html, f.p, f.caja, pos, arriba, ancho, k); }
  const conDiario = c => datos.estaciones.filter(e => leer(e, horaDe(c)).diario).map(e => e.n.replace("Salida de ", ""));
  const nota = c => visible() ? "Ríos: caudal o nivel medido · color: umbral de Senamhi" + (conDiario(c).length ? " · " + conDiario(c).join(", ").replace(/, ([^,]*)$/, " y $1") + ": PECHP" : " (amarillo, naranja o rojo)") : "";

  // ---------------------------------------------------------------- Datos e inicio
  function programar() { clearTimeout(reloj); if (ver && !document.hidden) reloj = setTimeout(traer, CADA + Math.random() * 20000); }
  async function traer() {
    if (ocupado || !ver || document.hidden) return;
    ocupado = true;
    try {
      const r = await Paquetes.bajar(CARPETA + "rios.json", { cache: "no-cache" });
      if (!r.ok) throw new Error(r.status);
      datos = await r.json(); datos.estaciones.push(...(datos.diarias || []).map(e => ({ ...e, um: null, v: [] }))); pedido = Date.now(); avisar(); programar();
    } catch (e) { console.warn("Sin datos de ríos por ahora:", e); clearTimeout(reloj); reloj = setTimeout(traer, 15000); }
    ocupado = false;
    if (ver) boton().classList.toggle("cargando", !datos);
  }
  const alDia = () => { if (ver) { if (Date.now() - pedido >= CADA) traer(); else programar(); } };
  function apagar() { if (ver) { ver = false; fija = null; clearTimeout(reloj); boton().classList.remove("activo", "cargando"); if (ultimo) pintar(ultimo); } }
  function iniciar(compartido, alCambiar) {
    if (!HAY) return;
    P = compartido; avisar = alCambiar;
    const map = P.A.map;
    map.createPane("rios").style.zIndex = 680;       // encima de los rayos (675) y debajo de los cuadros (690)
    grupo = L.layerGroup().addTo(map);
    map.on("zoomstart", cerrar); map.on("moveend", acomodarFija); map.on("click", () => fijar(null));
    map.on("zoomend resize", () => { if (ultimo) pintar(ultimo); });
    const b = document.createElement("button");
    b.id = "btnRios"; b.title = "Caudal y nivel de los ríos, medido por las estaciones de Senamhi";
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 7c3.300-3 6.700-3 10 0s6.700 3 10 0M2 13c3.300-3 6.700-3 10 0s6.700 3 10 0M2 19c3.300-3 6.700-3 10 0s6.700 3 10 0"/></svg>Ríos';
    const encender = () => { ver = true; b.classList.add("activo"); b.classList.toggle("cargando", !datos); alDia(); };
    b.onclick = () => {
      if (ver) apagar(); else { Acumulado.apagar(); Temperatura.apagar(); encender(); }
      Gustos.guardar("capa", ver ? "rios" : "");
      avisar();
    };
    document.getElementById("btnMm").after(b);
    if (Gustos.capa === "rios") encender();
    document.addEventListener("visibilitychange", alDia);

    const l = document.createElement("div");
    l.innerHTML = '<h3>Ríos · estaciones de Senamhi</h3><div class="ley-r">' + NIVELES.slice(1).map(q => '<i style="background:' + q[1] + ";color:" + q[2] + '">' + q[0].split(" ")[1] + "</i>").join("") + "<span>umbral que superó</span></div>" +
      '<p class="nota" style="margin-top:4px">Cuánta agua lleva el río (m³/s) o qué tan alto está (m), medido cada hora. En azul, los que no llegan a un umbral o no lo tienen. La flecha dice si sube o baja. ' +
      "Un río puede crecer sin que llueva ahí: el agua baja de la parte alta. Son datos automáticos, pueden fallar y no avisan de un desborde: para eso, guíate por Senamhi e Indeci. Sullana y la salida de Poechos tienen un solo dato al día, el de las 7 a. m., del " + PECHP + " (PECHP). Tambogrande también, cuando Senamhi no lo publica. Toca un número para ver cómo ha cambiado.</p>";
    document.getElementById("dato").before(l);
  }
  return { iniciar, apagar, pintar, visible, dibujar, dibujarFicha, nota };
})();
