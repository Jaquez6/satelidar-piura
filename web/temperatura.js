/* Temperatura sobre el mapa: la del aire en las ciudades y la del mar frente a la costa, y cuánto se apartan de lo normal del mes.
   Aire: estaciones automáticas de Senamhi, en datos/lluvia.json (la misma lectura que la cabecera). Mar: Marina de Guerra (DHN), un
   valor por día, en el mismo archivo (worker/estaciones.js). Lo normal de cada sitio está en radares/*.js.
   Se conecta con mejoras.js, que pone los nombres de las ciudades. No se ve junto con los mm: taparían los mismos lugares. */
window.Temperatura = (function () {
  "use strict";
  const CONF = Object.assign({ sin: [], normales: {}, mar: [] }, RADAR.temperatura);
  const CERCA_KM = 5;              // las ciudades que salen al acercarse llevan número solo si la estación está ahí mismo: en la sierra cambia en pocos km
  const HORAS = 24, MINIMO = 20;   // la comparación usa las últimas 24 horas, con al menos 20 medidas
  const NORMAL = 1;                // hasta 1° de diferencia es lo normal (criterio de Senamhi): sin pastilla
  const DIAS_MAR = 6;              // la Marina publica con 1 o 2 días de retraso; más viejo que esto no se muestra
  const FUENTE = "system-ui, sans-serif", TEAL = "#7be3dc";
  let P = null, ver = false, avisar = null, abierta = null, fija = null, clavada = null, calculado = null, anomalias = {};
  // abierta: el cuadro que sigue al mouse. fija: el lugar que se eligió con un clic o un toque; clavada: su cuadro, si ahora se ve
  const grupos = [], firmas = [], lugares = new Map();      // lugares: nombre -> [mapa, elemento, lugar, texto del cuadro]

  const datos = () => window.Acumulado.datos(), visible = () => ver && !!datos();
  const hora = c => Math.floor(Date.parse(c.radar_utc) / 3600000);
  const actual = () => { const e = P.estado(); return e.cuadros[e.indice]; };
  const mesDe = h => new Date((h - 5) * 3600000).getUTCMonth();
  const km = (a, b, c, d) => Math.hypot(a - c, (b - d) * Math.cos(a * Math.PI / 180)) * 111.2;

  // ---------------------------------------------------------------- Cálculo
  // Cuánto se apartan de lo normal del mes las últimas 24 horas: el promedio entre lo que se apartó la máxima (el día) y la mínima (la
  // noche). Compara cada estación con la normal de su mismo sitio. null si falta la normal o hay muchas horas sin medir
  function comparar(nombre) {
    const n = CONF.normales[nombre], d = datos(), e = n && d.estaciones.find(x => x.c === n.c), h = (e && e.h) || [];
    let u = h.length - 1;
    while (u >= 0 && h[u] === null) u--;
    if (u < 0 || Acumulado.limite() - d.desdeT - u > 5) return null;
    const v = h.slice(Math.max(0, u - HORAS + 1), u + 1).filter(x => x !== null), m = mesDe(d.desdeT + u), max = n.max[m], min = n.min ? n.min[m] : null;
    if (v.length < MINIMO || max == null || (n.min && min == null)) return null;
    const alta = Math.max(...v), baja = Math.min(...v);
    return { a: min === null ? alta - max : (alta - max + baja - min) / 2, alta, baja, max, min, sitio: e.n };
  }
  function anomalia(nombre) {
    if (calculado !== datos()) { calculado = datos(); anomalias = {}; }
    if (!(nombre in anomalias)) anomalias[nombre] = comparar(nombre);
    return anomalias[nombre];
  }
  // La de una ciudad en un cuadro (el que se ve, si no se indica) -> { t, a, q } o null. El último cuadro lleva la misma de la cabecera
  function de(c, principal, cuadro) {
    if (!visible() || CONF.sin.includes(c[0])) return null;
    const s = Cabecera.estacion(c), k = cuadro || actual();
    if (!s || !k || !principal && km(c[1], c[2], s.la, s.lo) > CERCA_KM) return null;
    const t = P.esUltimo(k) ? s.t[0] : Cabecera.temperaturaEn(s, Date.parse(k.radar_utc)), q = anomalia(c[0]);
    return t === null ? null : { t, a: q ? q.a : null, q, s };
  }
  const mares = () => !visible() ? [] : CONF.mar.map(([clave, nombre, la, lo]) => {
    const v = ((datos().mar || {}).l || {})[clave];
    return v && Date.now() - Date.parse(v[2] + "T05:00Z") < DIAS_MAR * 86400000 ? { nombre, la, lo, t: v[0], a: v[1], dia: v[2] } : null;
  }).filter(Boolean);
  // Cambia solo cuando hay otra hora u otros datos: con eso se decide si hay que volver a escribir los números
  const firma = cuadro => { if (!visible()) return ""; const c = cuadro || actual(); return c ? datos().hecho + "|" + hora(c) + (P.esUltimo(c) ? "u" : "") : ""; };

  // ---------------------------------------------------------------- Textos y colores
  const coma = n => n.toFixed(1).replace(".", ","), grados = n => Math.round(n) + "°";
  const rara = a => a !== null && Math.abs(a) > NORMAL;
  // [fondo, letra]: amarillo desde 1°, naranja desde 3° y rojo puro desde 6°; celeste y azul si está más frío
  function color(a) {
    const n = Math.round(Math.abs(a));
    return a > 0 ? n >= 6 ? ["#ff1f1f", "#fff"] : n >= 3 ? ["#ff7a1a", "#1a0d00"] : ["#ffc53d", "#1a0d00"] : n >= 3 ? ["#3d8bff", "#fff"] : ["#5fc3ff", "#04121d"];
  }
  const pastilla = a => rara(a) ? (a > 0 ? "+" : "−") + Math.round(Math.abs(a)) + "°" : "";
  const frase = a => rara(a) ? Math.round(Math.abs(a)) + "° " + (a > 0 ? "más" : "menos") + " que lo normal" : "Dentro de lo normal";
  const conPastilla = a => { const t = pastilla(a), k = t && color(a); return t && '<i style="background:' + k[0] + ";color:" + k[1] + '">' + t + "</i>"; };
  const diaMar = d => new Date(d + "T17:00Z").toLocaleDateString("es-PE", { timeZone: "America/Lima", day: "numeric", month: "short" }).replace(/\.$/, "") + ".";

  // Barra del cuadro: en gris lo normal del mes, en color lo medido. Si solo hay un valor de cada uno, una raya y un punto
  function barra(n0, n1, v0, v1, tono, texto) {
    const lo = Math.min(n0, v0), hi = Math.max(n1, v1), W = 200, M = 14, x = v => M + (v - lo) / Math.max(hi - lo, 6) * (W - 2 * M), f = v => v.toFixed(1);
    const letra = (px, y, t, clase) => '<text x="' + f(Math.max(19, Math.min(W - 19, px))) + '" y="' + y + '" text-anchor="middle" class="' + clase + '">' + t + "</text>";
    const caja = (a, b, y, alto, relleno) => '<rect x="' + f(a) + '" y="' + y + '" width="' + f(b - a) + '" height="' + alto + '" rx="' + Math.min(4, alto / 2) + '" fill="' + relleno + '"/>';
    const normal = Math.max(26, Math.min(W - 26, x((n0 + n1) / 2)));
    let s = letra(normal, 10, "lo normal", "g") + caja(0, W, 19, 10, "#222b35");
    if (v0 === v1) {
      s += caja(Math.min(x(n0), x(v0)), Math.max(x(n0), x(v0)), 20, 8, tono) + caja(x(n0) - 3, x(n0) + 3, 15, 18, "#a9b5c2") + '<circle cx="' + f(x(v0)) + '" cy="24" r="7" fill="' + tono + '"/>';
      s += (Math.abs(x(v0) - x(n0)) > 34 ? letra(x(n0), 48, texto(n0), "g n") : "") + letra(x(v0), 48, texto(v0), "n");
    } else {
      const a = x(v0), b = x(v1), junto = Math.max(0, 28 - (b - a)) / 2;
      s += caja(x(n0), x(n1), 15, 18, "rgba(140,153,168,.55)") + caja(a - 2, b + 2, 20, 8, tono) + letra(a - junto, 48, texto(v0), "n") + letra(b + junto, 48, texto(v1), "n");
    }
    return '<svg width="200" height="52" viewBox="0 0 200 52" aria-hidden="true">' + s + "</svg>";
  }
  function ficha(nombre, T) {
    const q = T.q, titulo = "<h3>" + nombre + " <b>" + grados(T.t) + "</b></h3>";
    if (!q) return titulo + "<small>Senamhi, " + T.s.n + "</small>";
    const tono = rara(q.a) ? color(q.a)[0] : "#dfe5ea";
    return titulo + '<p style="color:' + tono + '">' + frase(q.a) + "</p>" + (q.min === null ? barra(q.max, q.max, q.alta, q.alta, tono, grados) : barra(q.min, q.max, q.baja, q.alta, tono, grados)) +
      "<small>" + (q.min === null ? Acumulado.pasado() ? "Máxima del día" : "Máxima en 24 horas" : Acumulado.pasado() ? "De 7 a. m. a 7 a. m." : "Últimas 24 horas") + " · Senamhi, " + q.sitio + "</small>";
  }
  function fichaMar(m) {
    const tono = rara(m.a) ? color(m.a)[0] : TEAL, g = v => coma(v) + "°";
    return "<h3>" + m.nombre + " <b>" + g(m.t) + '</b></h3><p style="color:' + tono + '">' + frase(m.a) + "</p>" + barra(m.t - m.a, m.t - m.a, m.t, m.t, tono, g) + "<small>Marina de Guerra, " + diaMar(m.dia) + "</small>";
  }

  // ---------------------------------------------------------------- Dibujo
  const ONDA = '<svg viewBox="0 0 16 12" aria-hidden="true"><path d="M1 4c2-3 4-3 7 0s5 3 7 0M1 9c2-3 4-3 7 0s5 3 7 0"/></svg>';
  const ANCHO = 34, alto = T => rara(T.a) ? 47 : 32;        // lo que ocupa la columna nombre, número y pastilla, con letra de 11 px
  const rotulo = (nombre, T) => '<div class="con-t">' + nombre + "<b>" + grados(T.t) + "</b>" + conPastilla(T.a) + "</div>";
  const MAR_W = 70, altoMar = m => rara(m.a) ? 34 : 18;
  const cajasMar = (xy, k) => mares().map(m => { const [x, y] = xy(m.la, m.lo), w = MAR_W * k / 2, h = altoMar(m) * k / 2; return [x - w, y - h, x + w, y + h]; });

  // Con el número, las ciudades principales ya no caben todas a la derecha de su punto. Prueba los cuatro lados de cada una, varias veces,
  // hasta que se pisen lo menos posible entre ellas, con los puntos y con el mar, y no se salgan del mapa
  function acomodar(cajas, puntos, fijas, marco) {          // cajas[i] = { lado: [x0, y0, x1, y1] } -> el lado de cada una
    const pisa = (a, b) => Math.max(0, Math.min(a[2], b[2]) + 2 - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
    const area = a => (a[2] - a[0]) * (a[3] - a[1]), PREFIERE = { right: 0, left: 8, bottom: 9, top: 10 };
    const costo = (lados, i, l) => {
      const c = cajas[i][l];
      let s = PREFIERE[l] + 3 * (area(c) - pisa([c[0], c[1], c[2] - 2, c[3]], marco));
      fijas.forEach(f => { s += pisa(c, f); });
      cajas.forEach((q, j) => { if (j !== i) s += pisa(c, q[lados[j]]) + 4 * pisa(c, puntos[j]) + 4 * pisa(q[lados[j]], puntos[i]); });
      return s;
    };
    let mejor = null, menos = Infinity;
    for (const inicio of ["right", "left", "top", "bottom"]) {
      const lados = cajas.map(() => inicio);
      for (let vuelta = 0, cambio = true; cambio && vuelta < 8; vuelta++) {
        cambio = false;
        lados.forEach((antes, i) => {
          const l = Object.keys(PREFIERE).reduce((a, b) => costo(lados, i, b) < costo(lados, i, a) ? b : a, antes);
          if (l !== antes) { lados[i] = l; cambio = true; }
        });
      }
      const total = lados.reduce((s, l, i) => s + costo(lados, i, l), 0);
      if (total < menos) { menos = total; mejor = lados; }
    }
    return mejor;
  }

  function cerrar() { if (abierta) { abierta.ficha.remove(); abierta = null; } }
  function desclavar() { if (clavada) { clavada.ficha.remove(); clavada = null; } }
  // El cuadro va arriba de lo que se tocó o, si no entra, abajo; y se corre lo justo para no salirse del mapa
  function abrir(map, nodo, lugar, html, clase = "ficha-t") {      // también lo usa rios.js
    const f = L.tooltip({ className: clase, pane: "fichas", opacity: 1, direction: "top", permanent: true }).setLatLng(lugar).setContent(html).addTo(map);
    const d = f.getElement(), m = map.getContainer().getBoundingClientRect(), r = nodo.getBoundingClientRect(), p = map.latLngToContainerPoint(lugar), t = map.getSize();
    const h = d.offsetHeight, w = d.offsetWidth / 2, cx = (r.left + r.right) / 2 - m.left, arriba = r.top - m.top - 5 - h, abajo = r.bottom - m.top + 5;
    const y = arriba >= 4 ? arriba : Math.min(abajo, t.y - h - 4), libre = clase !== "ficha-t" && y < 54 ? [52, 56] : [6, 6];      // el de los ríos no se mete debajo de los botones de arriba
    const x = Math.max(w + libre[0], Math.min(t.x - w - libre[1], cx));
    f.options.offset = L.point(x - p.x, y + h - p.y); f.update();
    return { ficha: f, nodo };
  }
  // El cuadro fijo sigue abierto al mover el mapa y al cambiar de hora. Se rehace solo si cambió lo que dice o dónde va
  function acomodarFija() {
    const l = fija && visible() && lugares.get(fija);
    if (!l || !l[1].isConnected || !l[0].getBounds().contains(l[2])) { desclavar(); return; }
    const [map, nodo, lugar, texto] = l, html = texto(), vista = [map.getCenter(), map.getZoom(), map.getSize()].join();
    if (clavada && clavada.nodo === nodo && clavada.html === html && clavada.vista === vista) return;
    desclavar();
    clavada = Object.assign(abrir(map, nodo, lugar, html), { html, vista });
  }
  function fijar(nombre) { fija = nombre; cerrar(); acomodarFija(); }
  // Con el mouse basta pasar por encima. Un clic o un toque lo deja abierto; se cierra tocándolo otra vez o tocando el mapa
  function conectar(map, nodo, nombre, lugar, html) {
    lugares.set(nombre, [map, nodo, lugar, html]);
    nodo.addEventListener("pointerenter", e => { if (e.pointerType === "mouse" && !e.buttons && fija !== nombre) { cerrar(); abierta = abrir(map, nodo, lugar, html()); } });
    nodo.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") cerrar(); });
    nodo.addEventListener("click", e => {
      if (map.dragging.moved()) return;                      // arrastrar el mapa desde un número no es tocarlo
      e.stopPropagation();                                   // que no cuente como toque en el mapa, que lo cerraría
      fijar(fija === nombre ? null : nombre);
    });
  }
  // El lienzo de los rayos y los mm queda encima de los números, aun apagado, y se quedaba con sus toques. Aquí pasan al número de abajo,
  // salvo que ahí haya un rayo: ese va primero
  function pasarToques(map) {
    const caja = map.getContainer(); let encima = null;
    const debajo = e => {
      if (!visible() || e.target.tagName !== "CANVAS") return null;
      // el del mar lleva olas y número: cuenta entero, porque quien abre el cuadro es .mar-t
      const n = document.elementsFromPoint(e.clientX, e.clientY).map(x => x.closest(".mar-t") || x.closest(".con-t")).find(Boolean);
      if (!n) return null;
      const p = map.mouseEventToLayerPoint(e); let rayo = false;
      map.eachLayer(l => { rayo = rayo || l.options.pane === "rayos" && !!l._containsPoint && l._containsPoint(p); });
      return rayo ? null : n;
    };
    const avisarA = (n, tipo, e) => n.dispatchEvent(new PointerEvent(tipo, { pointerType: "mouse", buttons: e.buttons }));
    const seguir = e => {
      if (e.pointerType !== "mouse") return;
      const n = e.type === "pointerleave" ? null : debajo(e);
      if (n === encima) return;
      if (encima) avisarA(encima, "pointerleave", e);
      encima = n;
      if (e.target.tagName === "CANVAS") e.target.style.cursor = n ? "pointer" : "";
      if (n) avisarA(n, "pointerenter", e);
    };
    caja.addEventListener("pointermove", seguir); caja.addEventListener("pointerleave", seguir);
    caja.addEventListener("click", e => { const n = debajo(e); if (n) { e.stopPropagation(); n.click(); } }, true);
  }
  function conectarCiudad(map, nodo, c, T) { const n = nodo && nodo.querySelector(".con-t"); if (n) conectar(map, n, c[0], [c[1], c[2]], () => ficha(c[0], T)); }

  function pintar() {                                        // el mar; los nombres con su número los pone mejoras.js
    const l = mares(), f = l.map(m => [m.nombre, m.t, m.a, m.dia]).join();
    [P.A.map].forEach((map, i) => {
      if (map.getSize().x < 20 || f === firmas[i]) return;
      firmas[i] = f; grupos[i].clearLayers();
      l.forEach(m => {
        const h = altoMar(m), k = L.marker([m.la, m.lo], { pane: "tooltipPane", interactive: false, keyboard: false, icon: L.divIcon({ className: "", iconSize: [MAR_W, h],
          html: '<div class="mar-t">' + ONDA + '<div class="con-t"><b>' + coma(m.t) + "°</b>" + conPastilla(m.a) + "</div></div>" }) }).addTo(grupos[i]);
        conectar(map, k.getElement().firstChild, m.nombre, [m.la, m.lo], () => fichaMar(m));
      });
    });
    if (abierta && !abierta.nodo.isConnected) cerrar();
    acomodarFija();
  }

  // Lo mismo en la imagen, el video y el GIF. k: tamaño respecto de la página. lado: de qué lado del punto va el texto
  function columna(ctx, x, y, h, lado, k, nombre, t, a) {
    const filas = [nombre && [nombre, 11, 600, 14], t && [t, 17, 700, 17], a !== null && pastilla(a) && [pastilla(a), 12, 700, 16]].filter(Boolean);
    const al = lado === "right" ? 0 : lado === "left" ? 1 : .5;
    let b = y + { bottom: 4 * k, top: -4 * k - h * k }[lado]; if (isNaN(b)) b = y - h * k / 2;
    const px = x + (al === 0 ? 6 * k : al === 1 ? -6 * k : 0);
    const caja = [px, b, px, b + h * k];                     // lo que ocupa, para poner el cuadro sin taparlo
    ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.lineJoin = "round";
    filas.forEach(([s, letra, peso, alt], i) => {
      ctx.font = peso + " " + letra * k + "px " + FUENTE;
      const w = ctx.measureText(s).width, p = i && s === pastilla(a), pad = p ? 5 * k : 0, x0 = px - al * (w + 2 * pad), yc = b + alt * k / 2;
      caja[0] = Math.min(caja[0], x0); caja[2] = Math.max(caja[2], x0 + w + 2 * pad);
      if (p) {
        const [fondo, tinta] = color(a), r = 7.5 * k;
        ctx.fillStyle = fondo; ctx.beginPath(); ctx.arc(x0 + r, yc, r, Math.PI / 2, Math.PI * 1.5); ctx.arc(x0 + w + 2 * pad - r, yc, r, -Math.PI / 2, Math.PI / 2); ctx.fill(); ctx.fillStyle = tinta;
      } else { ctx.lineWidth = 3; ctx.strokeStyle = "#0b0f14"; ctx.strokeText(s, x0, yc); ctx.fillStyle = "#fff"; }
      ctx.fillText(s, x0 + pad, yc + (p ? .5 * k : 0)); b += alt * k;
    });
    return caja;
  }
  function dibujarCiudad(ctx, pos, p, c, T, k) {
    const caja = columna(ctx, p[0], p[1], alto(c[4]), c[3], k, c[0], T && grados(T.t), T ? T.a : null);
    if (T && c[0] === fija) pos.fichaT = { html: ficha(fija, T), p, caja };
  }
  // Se llama antes que las ciudades. cuadro: el momento que se dibuja
  function dibujarMar(ctx, pos, k, cuadro) {
    // Si la ciudad fija no entró con su número en este encuadre, su cuadro sale igual, junto a su punto
    const l = visible() && lugares.get(fija), T = l && !mares().some(m => m.nombre === fija) && de([fija, ...l[2]], true, cuadro), q = T && pos(...l[2]);
    pos.fichaT = T ? { html: ficha(fija, T), p: q, caja: [q[0], q[1] - 8 * k, q[0], q[1] + 8 * k] } : null;
    mares().forEach(m => {
      const [x, y] = pos(m.la, m.lo), h = altoMar(m), a = x - MAR_W * k / 2, b = y - h * k / 2;
      ctx.save(); ctx.translate(a, b + 3 * k); ctx.scale(19 * k / 16, 14 * k / 12); ctx.lineCap = "round";
      const o = new Path2D("M1 4c2-3 4-3 7 0s5 3 7 0M1 9c2-3 4-3 7 0s5 3 7 0");
      ctx.strokeStyle = "#0b0f14"; ctx.lineWidth = 4; ctx.stroke(o); ctx.strokeStyle = TEAL; ctx.lineWidth = 2; ctx.stroke(o); ctx.restore();
      columna(ctx, a + 17 * k, y, h, "right", k, "", coma(m.t) + "°", m.a);
      if (m.nombre === fija) pos.fichaT = { html: fichaMar(m), p: [x, y], caja: [a, b, a + MAR_W * k, b + h * k] };
    });
  }
  function dibujarFicha(ctx, pos, arriba, ancho, k) { const f = pos.fichaT; if (f && visible()) Acumulado.dibujarCuadro(ctx, "ficha-t", f.html, f.p, f.caja, pos, arriba, ancho, k); }
  // Qué significan los números, para el pie de lo exportado. Con lo que no se entiende solo: con qué se compara y de cuándo es el mar
  function nota(c) {
    if (!visible()) return "";
    const m = mares();
    return ["+5°: grados sobre lo normal de " + new Date(Date.parse(c.radar_utc)).toLocaleDateString("es-PE", { timeZone: "America/Lima", month: "long" }).toLowerCase(), m.length && "Mar: Marina de Guerra, " + diaMar(m[0].dia)].filter(Boolean).join(" · ");
  }

  // ---------------------------------------------------------------- Inicio
  const boton = () => document.getElementById("btnTemp");
  function apagar() { if (ver) { ver = false; fija = null; desclavar(); boton().classList.remove("activo"); cerrar(); } }
  function iniciar(compartido, alCambiar) {
    P = compartido; avisar = alCambiar;
    [P.A].forEach(m => { grupos.push(L.layerGroup().addTo(m.map)); firmas.push(""); m.map.on("zoomstart", cerrar); m.map.on("moveend", acomodarFija); m.map.on("click", () => fijar(null)); pasarToques(m.map); });
    const b = document.createElement("button");
    b.id = "btnTemp"; b.title = "Temperatura en las ciudades" + (CONF.mar.length ? " y en el mar" : "") + ", y cuánto se aparta de lo normal";
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14.500V5a2.500 2.500 0 0 1 5 0v9.500a4.500 4.500 0 1 1-5 0zM12.500 9v8"/></svg><span class="largo">Temperatura</span><span class="corto">Temp.</span>';
    b.onclick = () => {
      if (ver) apagar(); else { ver = true; b.classList.add("activo"); Acumulado.apagar(); Rios.apagar(); }
      Gustos.guardar("capa", ver ? "temp" : "");
      avisar();
    };
    if (Gustos.capa === "temp") { ver = true; b.className = "activo"; }
    document.getElementById("datosMapa").append(b);

    const l = document.createElement("div");
    l.innerHTML = "<h3>Temperatura" + (CONF.mar.length ? " · aire y mar" : "") + '</h3><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap" class="ley-t">' +
      [2, 4, 7].map(conPastilla).join("") + "<span>grados sobre lo normal</span></div>" +
      '<p class="nota" style="margin-top:4px">El número blanco es la última lectura de la estación de Senamhi más cercana. La pastilla compara las últimas 24 horas, de día y de noche, con lo normal del mes en ese sitio ' +
      "(promedio 1991–2020 de Senamhi); en azul, si está más frío. Hasta 1° es lo normal y no lleva pastilla. Sin pastilla también quedan las ciudades sin un promedio publicado, y sin número las que no tienen una estación cerca." +
      (CONF.mar.length ? " Con olas, la temperatura del mar: la publica la Marina de Guerra (DHN) una vez al día, con 1 o 2 días de retraso." : "") + " Toca un número para ver la comparación: el cuadro queda abierto y también sale en la imagen, el video o el GIF que exportes. Se cierra tocándolo otra vez o tocando el mapa.</p>";
    document.getElementById("dato").before(l);
  }
  return { abrirFicha: abrir, iniciar, pintar, visible, apagar, firma, de, alto, ANCHO, acomodar, rotulo, conectarCiudad, cajasMar, dibujarCiudad, dibujarMar, dibujarFicha, nota };
})();
