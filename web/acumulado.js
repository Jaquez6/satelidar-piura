/* Milímetros de lluvia acumulados, medidos por las estaciones automáticas de Senamhi.
   Los datos por hora vienen en datos/lluvia.json (los trae worker/estaciones.js). Aquí se suman por día
   de lluvia (de 7 a. m. a 7 a. m., como Senamhi) y se dibujan sobre el mapa, siguiendo la línea de tiempo. No usa el radar ni estima nada.
   Se conecta con mejoras.js mediante Acumulado.iniciar, pintar y enGif. */
window.Acumulado = (function () {
  "use strict";
  const SECAS = 6;                 // la lluvia terminó (gris) tras 6 horas seguidas reportadas en 0 mm
  const SIETE = 12, MANANA = 6;    // el día de lluvia empieza a las 7 a. m. (12 UTC); hasta 6 h después, la 1 p. m., se ve también el total de ayer
  const NUEVA = 1;                 // en la mañana, desde cuántos mm sale el "+" con lo de hoy
  const TODAS = 1.5;               // desde este acercamiento salen todas, también las que están en 0
  // El Worker pasa cada 5 minutos, desde el minuto 1 (worker/estaciones.js). LISTO da tiempo a que termine
  const TURNO = 300000, PRIMERO = 60000, LISTO = 90000;

  let datos = null, pedido = 0, ocupado = false, espera = null, ver = false, P = null, renderers = [], avisar = null;
  const grupos = [], firmas = [];

  // ---------------------------------------------------------------- Cálculo
  const sieteDe = h => Math.floor((h - SIETE) / 24) * 24 + SIETE;             // últimas 7 a. m.
  const enManana = h => h - sieteDe(h) < MANANA;
  const vacio = v => v === null || v === undefined;

  // Una estación recién agregada no se muestra mientras su registro empiece después de donde empieza la cuenta: su total saldría
  // incompleto. Aparece sola a la 1 p. m. siguiente
  const reciente = (e, h) => { const i = e.v.findIndex(v => !vacio(v)); return i >= 0 && datos.desde + i > sieteDe(h) - (enManana(h) ? 24 : 0); };

  // Lluvia de una estación en la hora h (horas desde 1970). La hora de cada dato es en la que TERMINA la medición.
  //   ayer y hoy: { mm, ini, fin, faltan } del día que cerró en las últimas 7 a. m. y de lo que va desde entonces
  //   valor: lo que va en el mapa. De 7 a. m. a 1 p. m., el total de ayer (el oficial, si ya salió); después, lo de hoy
  //   mas: lo de hoy, aparte, si en la mañana cayó 1 mm o más. No se suman: la manual y la automática son instrumentos distintos
  function situacion(e, h) {
    const V = e.v, D = datos.desde, siete = sieteDe(h), inicio = siete - 24, manana = enManana(h);
    const s = { siete, manana, ayer: { mm: 0, faltan: 0 }, hoy: { mm: 0, faltan: 0 }, mas: null, llueve: false, valor: 0, faltan: 0 };
    const O = (datos.oficial || {})[siete], de = k => k <= siete ? s.ayer : s.hoy;

    let u = Math.min(h - D, V.length - 1);
    while (u >= 0 && vacio(V[u])) u--;
    s.sinDatos = u < 0 || h - (u + D) > SECAS;
    if (!s.sinDatos) { s.ultimo = u + D; s.hora = V[u]; }
    // Suma cada día. Una hora vacía cuenta como faltante si está dentro de una lluvia o pegada a ella: ahí también pudo llover
    let huecos = [], pegados = false, secas = SECAS;
    const anotar = l => l.forEach(k => de(k).faltan++);
    for (let k = inicio + 1; k <= u + D; k++) {
      const v = V[k - D];
      if (vacio(v)) { if (!huecos.length || huecos[huecos.length - 1] !== k - 1) pegados = secas === 0; huecos.push(k); continue; }
      if (v > 0) {
        const t = de(k);
        t.mm += v; t.fin = k; if (t.ini === undefined) t.ini = k;
        if (secas < SECAS) anotar(huecos); else { let i = huecos.length; while (i && huecos[i - 1] === k - 1 - (huecos.length - i)) i--; anotar(huecos.slice(i)); }
        huecos = []; secas = 0;
      } else {
        if (pegados && huecos[huecos.length - 1] === k - 1) { anotar(huecos); huecos = []; }
        secas++; pegados = false;
      }
    }
    for (const t of [s.ayer, s.hoy]) t.mm = Math.round(t.mm * 10) / 10;
    if (O && O[e.c] !== undefined) {
      const o = s.of = { f: siete, mm: O[e.c], auto: s.ayer.mm, faltan: 0 };
      for (let k = inicio + 1; k <= siete; k++) if (vacio(V[k - D])) o.faltan++;
      o.duda = !o.faltan && o.mm >= 5 && o.auto < o.mm / 4;
      o.manda = manana && o.mm > 0;
    }
    const deAyer = manana && (verde(s) || s.ayer.mm > 0 || s.ayer.faltan > 0), t = deAyer ? s.ayer : s.hoy;
    s.valor = verde(s) ? s.of.mm : t.mm; s.faltan = verde(s) ? 0 : t.faltan;
    if (deAyer && !s.sinDatos && s.hoy.mm >= NUEVA) s.mas = s.hoy;
    s.llueve = !s.sinDatos && secas < SECAS && (s.mas || t).mm > 0;
    return s;
  }

  // Las que solo tienen lectura manual: salen con el total del día, desde que se publica hasta la 1 p. m.
  // No llevan 0 el resto del tiempo: ahí no hay nada que vaya midiendo
  function soloManuales(h) {
    const f = sieteDe(h), M = enManana(h) && (datos.manuales || {})[f];
    return (M || []).map(([c, n, la, lo, mm]) => ({ e: { c, n, la, lo }, s: { valor: mm, llueve: false, of: { f, mm, manda: true, solo: true } } }));
  }

  const verde = s => !!(s.of && s.of.manda);

  const horaDe = c => Math.floor(Date.parse(c.radar_utc) / 3600000);

  // ---------------------------------------------------------------- Textos
  const uno = n => (Math.round(n * 10) / 10).toFixed(1).replace(".", ",");
  const corto = s => verde(s) ? uno(s.valor) + " mm ✓" : s.sinDatos ? "s/d" : s.faltan ? "faltan datos" : (s.valor ? uno(s.valor) : "0") + " mm";
  const masDe = s => !s.mas ? "" : s.mas.faltan ? "+ faltan datos" : "+" + uno(s.mas.mm);
  const reloj = h => new Date(h * 3600000).toLocaleTimeString("es-PE", { timeZone: "America/Lima", hour: "numeric", hour12: true });
  const dia = h => new Date(h * 3600000).toLocaleDateString("es-PE", { timeZone: "America/Lima", weekday: "short", day: "numeric" });
  const horas = n => n + (n === 1 ? " hora" : " horas");
  // Las dos lecturas del mismo día (7 a. m. a 7 a. m.), una debajo de la otra: arriba la manual, que es la que manda en el mapa
  const fila = (nombre, color, valor) => '<span style="color:' + color + '">' + nombre + '</span><b style="font-size:13px;text-align:right">' + valor + "</b>";
  const delDia = f => dia(f - 24) + " a " + dia(f) + ", 7 a. m.";
  const lecturas = o => '<div style="display:grid;grid-template-columns:max-content max-content;column-gap:12px;align-items:baseline">' + fila("Manual ✓", "#34d399", uno(o.mm) + " mm") + (o.solo ? "" : fila("Automática", "#5fc3ff", o.faltan === 24 ? "sin datos" : uno(o.auto) + " mm")) + "</div>" +
    (o.duda ? "Automática en duda" : o.faltan && o.faltan < 24 ? (o.faltan === 1 ? "Falta " : "Faltan ") + horas(o.faltan) + " en la automática" : "");
  const medido = t => (t.faltan ? "al menos " : "") + uno(t.mm) + " mm" + (t.faltan ? (t.faltan === 1 ? ", falta " : ", faltan ") + horas(t.faltan) : "");
  function texto(e, s, h) {
    const lugar = "Estación " + e.n + (e.n === e.d ? "" : ", " + e.d), o = s.of;
    const bloque = o ? '<div style="margin-top:4px">' + delDia(o.f) + lecturas(o) + "</div>" : "";
    // Lo que va desde las últimas 7 a. m.
    const hoy = () => "Desde las 7 a. m." + (dia(s.siete) === dia(h) ? "" : " (" + dia(s.siete) + ")") + ": " + medido(s.hoy);
    if (verde(s)) return "<b>" + e.n + "</b><br>" + delDia(o.f) + lecturas(o) +
      (o.solo || !s.ayer.mm ? "" : (o.duda || o.faltan ? "<br>" : "") + "Llovió de " + reloj(s.ayer.ini - 1) + " a " + reloj(s.ayer.fin)) +
      (!o.solo && s.hoy.mm ? '<div style="margin-top:4px">' + hoy() + "</div>" : "");
    if (s.sinDatos) return "<b>Sin datos</b><br>" + lugar + "<br>No ha reportado en las últimas horas" + bloque;
    const l = ["<b>" + (s.faltan ? "Faltan datos" : corto(s)) + (s.mas ? " " + masDe(s) : "") + "</b>", lugar];
    if (s.faltan) l.push("Pudo llover mucho más que lo reportado");
    // El total automático de ayer, si no está la lectura manual y el registro de la estación lo cubre entero
    if (!o && (s.ayer.mm || s.ayer.faltan) && e.v.findIndex(v => !vacio(v)) + datos.desde <= s.siete - 24) l.push(delDia(s.siete) + ": " + medido(s.ayer));
    if (s.ultimo > s.siete) l.push(hoy());
    l.push("Última hora: " + uno(s.hora) + " mm (" + reloj(s.ultimo - 1) + " a " + reloj(s.ultimo) + ")");
    return l.join("<br>") + (bloque || "<br>Estación automática de Senamhi");
  }

  // ---------------------------------------------------------------- Dibujo
  const ALTO = 22, FUENTE = "700 13px system-ui, sans-serif";
  const medidor = document.createElement("canvas").getContext("2d");
  // Nombre de la estación: dentro de la etiqueta, chico y en blanco suave, para que mande la cifra y no parezca una ciudad
  const FUENTE_NOMBRE = "600 10.5px system-ui, sans-serif", ALTO_CON_NOMBRE = 33, medidos = new Map();
  function medir(t, fuente) {
    const k = fuente + t;
    if (!medidos.has(k)) { medidor.font = fuente; medidos.set(k, medidor.measureText(t).width); }
    return medidos.get(k);
  }
  // Al lado del nombre, un reloj con la hora hasta la que midió la estación: Senamhi publica con 1 a 2 horas de retraso, y en
  // una foto suelta parecía que el número era de la hora del radar. No va en el total oficial ni donde no hay cifra
  const AMBAR = "#ffd27a", RELOJ = 11;               // RELOJ: lo que ocupa el dibujo, con su espacio
  const FUENTE_HORA = "600 9.5px system-ui, sans-serif", pegada = h => reloj(h).replace(/[\s.]/g, "");      // "7pm": en la etiqueta cada punto de ancho cuenta
  const horaMedida = s => s.mas ? s.mas.faltan ? "" : pegada(s.ultimo) : verde(s) || s.sinDatos || s.faltan ? "" : pegada(s.ultimo);
  // Con 0 mm el reloj sale solo si hay lluvia encima: ahí explica el 0. Sin lluvia, llena el mapa y no dice nada
  const CERO = "0 mm";
  const anchoMas = mas => mas ? 5 + medir(mas, FUENTE) : 0;
  const ancho = (t, nombre, hasta, mas) => nombre ? Math.max(medir(t, FUENTE) + anchoMas(mas), medir(nombre, FUENTE_NOMBRE) + (hasta ? 5 + RELOJ + medir(hasta, FUENTE_HORA) : 0)) + 29 : medir(t, FUENTE) + anchoMas(mas) + 27;
  function dibujarReloj(ctx, x, y, r) {
    ctx.save();
    ctx.strokeStyle = AMBAR; ctx.lineWidth = 1.2; ctx.lineCap = ctx.lineJoin = "round";
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, y - r * .58); ctx.lineTo(x, y); ctx.lineTo(x + r * .48, y + r * .28); ctx.stroke();
    ctx.restore();
  }
  function gota(ctx, x, y, r, color) {
    ctx.beginPath(); ctx.moveTo(x, y - r * 1.35);
    ctx.bezierCurveTo(x + r * .5, y - r * .5, x + r, y - r * .1, x + r, y + r * .3);
    ctx.arc(x, y + r * .3, r, 0, Math.PI);
    ctx.bezierCurveTo(x - r, y - r * .1, x - r * .5, y - r * .5, x, y - r * 1.35);
    ctx.fillStyle = color; ctx.fill();
  }
  // Lugar exacto de la estación, cuando su etiqueta va corrida. Se dibujan antes que todas las etiquetas para no taparlas
  function punto(ctx, x, y, t, activo) {
    ctx.save();
    ctx.beginPath(); ctx.arc(x, y, 3, 0, 7); ctx.fillStyle = t.endsWith("✓") ? "#34d399" : activo ? "#5fc3ff" : "#8c99a8"; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = "#10151c"; ctx.stroke();
    ctx.restore();
  }
  function etiqueta(ctx, x, y, dy, t, activo, nombre, hasta, mas) {
    const w = ancho(t, nombre, hasta, mas), alto = nombre ? ALTO_CON_NOMBRE : ALTO, r = nombre ? 9 : ALTO / 2, a = x - w / 2, b = y + dy - alto / 2;
    const falta = t === "faltan datos", oficial = t.endsWith("✓"), tono = oficial ? "#34d399" : falta ? "#ffb454" : activo ? "#5fc3ff" : "#66727f";
    ctx.save();
    ctx.beginPath(); ctx.moveTo(a + r, b);
    ctx.arcTo(a + w, b, a + w, b + alto, r); ctx.arcTo(a + w, b + alto, a, b + alto, r); ctx.arcTo(a, b + alto, a, b, r); ctx.arcTo(a, b, a + w, b, r); ctx.closePath();
    ctx.fillStyle = oficial ? "rgba(6,58,42,.95)" : activo ? "rgba(9,44,74,.95)" : "rgba(28,34,42,.9)"; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = tono; ctx.stroke();
    gota(ctx, a + 12, b + alto / 2 + (nombre ? 1.5 : 1), nombre ? 5.4 : 4.2, tono === "#66727f" ? "#8c99a8" : tono);
    ctx.textAlign = "left"; ctx.textBaseline = "middle";
    if (nombre) { ctx.font = FUENTE_NOMBRE; ctx.fillStyle = "#ccd6e0"; ctx.fillText(nombre, a + 22, b + 9.5); }
    if (nombre && hasta) {
      const c = a + 22 + medir(nombre, FUENTE_NOMBRE) + 5;
      dibujarReloj(ctx, c + 4, b + 9, 3.6); ctx.font = FUENTE_HORA; ctx.fillStyle = AMBAR; ctx.fillText(hasta, c + RELOJ - 1.5, b + 9.5);
    }
    ctx.font = FUENTE; ctx.fillStyle = activo || oficial ? "#fff" : "#b9c3ce";
    const tx = a + (nombre ? 22 : 20), ty = b + (nombre ? 23 : alto / 2 + 1);
    ctx.fillText(t, tx, ty);
    if (mas) { ctx.fillStyle = "#8fd6ff"; ctx.fillText(mas, tx + medir(t, FUENTE) + 5, ty); }      // lo de hoy, en celeste: siempre es de la automática
    ctx.restore();
  }
  // Elige qué etiquetas caben. Primero la lluvia de ahora y la mayor cantidad. Esquiva los números de rayos y,
  // si puede, los nombres de ciudades. El nombre de la estación sale desde el primer acercamiento y solo si hay lluvia que
  // contar; las de 0 mm también lo llevan, pero recién aparecen desde TODAS. Las "s/d" lo muestran solo al tocarlas.
  const CON_NOMBRE = .45;
  function elegir(h, xy, acerc, rayos, ciudades, im, limites, sello) {      // sello: recuadro que no se puede tapar (lo exportado)
    const cajas = rayos.map(p => [p[0] - 30, p[1] - 13, p[0] + 30, p[1] + 13]).concat(sello ? [sello] : []), r = [];
    const todas = datos.estaciones.filter(e => !reciente(e, h)).map(e => ({ e, s: situacion(e, h) }));
    const mojadas = acerc >= TODAS ? Lluvia.encima(im, limites, todas.filter(q => corto(q.s) === CERO).map(q => q.e)) : new Set();
    todas.concat(soloManuales(h)).filter(q => acerc >= TODAS || q.s.valor >= 1)
      .sort((a, b) => (b.s.llueve || verde(b.s)) - (a.s.llueve || verde(a.s)) || b.s.valor + (b.s.mas ? b.s.mas.mm : 0) - a.s.valor - (a.s.mas ? a.s.mas.mm : 0))
      .forEach(q => {
        const p = xy(q.e.la, q.e.lo), t = corto(q.s), nombre = acerc >= CON_NOMBRE && t !== "s/d" ? q.e.n : "";
        const hasta = nombre && (t !== CERO || mojadas.has(q.e.c)) ? horaMedida(q.s) : "", mas = masDe(q.s), w = ancho(t, nombre, hasta, mas) / 2 + 2, m = (nombre ? ALTO_CON_NOMBRE : ALTO) / 2 + 2;
        const caja = dy => [p[0] - w, p[1] + dy - m, p[0] + w, p[1] + dy + m];
        const choca = (c, l) => l.some(o => c[0] < o[2] && c[2] > o[0] && c[1] < o[3] && c[3] > o[1]);
        const libres = (nombre ? [0, -31, 31, -44, 44] : [0, -25, 25, -38, 38]).filter(dy => !choca(caja(dy), cajas));
        if (!libres.length) return;
        const dy = libres.find(k => !choca(caja(k), ciudades)) ?? libres[0];
        cajas.push(caja(dy)); r.push({ e: q.e, s: q.s, p, t, w, m, dy, nombre, hasta, mas });
      });
    return r;
  }
  const Marca = L.CircleMarker.extend({
    _updatePath() {
      const R = this._renderer, o = this.options;
      if (!R._drawing || this._empty()) return;
      if (o.punto) punto(R._ctx, this._point.x, this._point.y, o.q.t, o.q.s.llueve);
      else etiqueta(R._ctx, this._point.x, this._point.y, o.q.dy, o.q.t, o.q.s.llueve, o.q.nombre, o.q.hasta, o.q.mas);
    },
    _containsPoint(p) { const q = this.options.q; return Math.abs(p.x - this._point.x) <= q.w && Math.abs(p.y - this._point.y - q.dy) <= q.m + 1; }
  });

  const limitesDe = c => c.radar_limites || { sur: P.VISTA[0][0], oeste: P.VISTA[0][1], norte: P.VISTA[1][0], este: P.VISTA[1][1] };
  let ultimo = null;
  function pintar(c, lado) {                         // lo llama mejoras.js cada vez que cambia el cuadro o el zoom
    ultimo = [c, lado];
    grupos.forEach((g, i) => {
      const map = [P.A, P.B][i].map, activo = ver && datos && c && map.getSize().x > 20 && !(lado ? i === 0 : i === 1);
      if (!activo) { if (firmas[i]) { g.clearLayers(); firmas[i] = ""; } return; }
      // Si la imagen de este cuadro todavía se está abriendo, espera: al abrirse se llama otra vez y los números cambian junto con la lluvia
      const z = map.getZoom(), h = horaDe(c), base = z + "|" + datos.hecho + "|";
      if ([P.A, P.B][i].radar.lista !== c.radar && firmas[i].startsWith(base)) return;
      const xy = (a, b) => { const p = map.project([a, b], z); return [p.x, p.y]; };
      const rayos = [], ciudades = [];
      medidor.font = "600 11px system-ui, sans-serif";
      map.eachLayer(l => {
        const t = l instanceof L.CircleMarker && l.getTooltip && l.getTooltip();
        if (l.options.grupo) rayos.push(xy(l.getLatLng().lat, l.getLatLng().lng));
        else if (t && t.options.className === "ciudad") {
          const p = xy(l.getLatLng().lat, l.getLatLng().lng), w = medidor.measureText(l.nombre || (l.nombre = t.getElement() ? t.getElement().textContent : "")).width;
          const x = { right: p[0] + 5, left: p[0] - 7 - w }[t.options.direction] ?? p[0] - w / 2, y = p[1] + ({ bottom: 4, top: -18 }[t.options.direction] ?? -7);
          ciudades.push([x, y, x + w, y + 14]);
        }
      });
      const lista = elegir(h, xy, z - map.getMinZoom(), rayos, ciudades, Lluvia.imagen(map), limitesDe(c));
      const firma = base + h + "|" + lista.map(q => q.e.c + q.dy + q.hasta + q.mas).join();
      if (firma === firmas[i]) return;               // nada cambió: no se redibuja
      firmas[i] = firma;
      g.clearLayers();
      lista.filter(q => q.dy).forEach(q => new Marca([q.e.la, q.e.lo], { pane: "rayos", renderer: renderers[i], radius: 5, interactive: false, punto: true, q }).addTo(g));
      lista.forEach(q => new Marca([q.e.la, q.e.lo], { pane: "rayos", renderer: renderers[i], radius: Math.max(q.w, Math.abs(q.dy) + q.m + 2), q })
        .bindTooltip(() => texto(q.e, q.s, h), Object.assign({ className: "rayo", pane: "fichas" },
          map.latLngToContainerPoint([q.e.la, q.e.lo]).y < 170 ? { direction: "bottom", offset: [0, q.m + 1 + Math.max(q.dy, 0)] } : { direction: "top", offset: [0, 1 - q.m + Math.min(q.dy, 0)] }))
        .addTo(g));
    });
  }
  // Devuelve lo que el pie debe explicar: si hay relojes, si hay totales oficiales y entre qué horas se midió. Null si está apagado
  function enGif(ctx, pos, c, rayos, im) {
    if (!ver || !datos) return null;
    const lista = elegir(horaDe(c), pos, pos.acerc, rayos, pos.ciudades.cajas, im, limitesDe(c), pos.sello);
    lista.filter(q => q.dy).forEach(q => punto(ctx, q.p[0], q.p[1], q.t, q.s.llueve));
    lista.forEach(q => etiqueta(ctx, q.p[0], q.p[1], q.dy, q.t, q.s.llueve, q.nombre, q.hasta, q.mas));
    const medidas = lista.filter(q => horaMedida(q.s) && (!q.nombre || q.hasta)).map(q => q.s.ultimo), a = Math.min(...medidas), b = Math.max(...medidas);
    return { relojes: pos.acerc >= CON_NOMBRE, oficial: lista.some(q => verde(q.s)), horas: medidas.length ? reloj(a) + (a === b ? "" : " a " + reloj(b)) : "" };
  }

  // ---------------------------------------------------------------- Datos e inicio
  // Se piden aunque el botón esté apagado: ahí viene también la temperatura de la cabecera. Con la pestaña oculta no se pide nada
  const turno = () => Math.floor((Date.now() - LISTO - PRIMERO) / TURNO) * TURNO + PRIMERO + LISTO;      // cuándo pudo salir algo nuevo por última vez
  const alDia = () => !!datos && pedido >= turno();
  function programar() {
    clearTimeout(espera);
    if (!document.hidden) espera = setTimeout(traer, turno() + TURNO - Date.now() + Math.random() * 20000);      // el azar evita que todos pidan a la vez
  }
  async function traer() {
    if (ocupado || document.hidden) return;
    ocupado = true; pedido = Date.now();
    try {
      const r = await Paquetes.bajar(CARPETA + "lluvia.json", { cache: "no-cache" });
      if (!r.ok) throw new Error(r.status);
      const d = await r.json(), nuevo = !datos || d.hecho !== datos.hecho;
      if (nuevo) { datos = d; avisar(); }
      programar();
    } catch (e) { console.warn("Sin milímetros por ahora:", e); pedido = 0; clearTimeout(espera); espera = setTimeout(traer, 15000); }
    ocupado = false;
  }
  // Al volver a la pestaña o encender el botón: solo pide si pudo salir algo nuevo desde la última vez
  function ponerAlDia() { if (!alDia()) traer(); else if (!ocupado) programar(); }
  function iniciar(compartido, lienzos, alCambiar) {
    P = compartido; renderers = lienzos; avisar = alCambiar;
    [P.A, P.B].forEach(m => { grupos.push(L.layerGroup().addTo(m.map)); firmas.push(""); });
    const b = document.createElement("button");
    b.id = "btnMm"; b.title = "Milímetros de lluvia medidos por las estaciones de Senamhi";
    b.style.cssText = "display:inline-flex;align-items:center;gap:6px";
    b.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M12 2c3.500 5 7 8.800 7 13a7 7 0 0 1-14 0c0-4.200 3.500-8 7-13z"/></svg>mm de lluvia';
    b.onclick = () => { ver = !ver; b.classList.toggle("activo", ver); avisar(); if (ver) ponerAlDia(); };
    document.getElementById("btnRayos").before(b);

    const l = document.createElement("div");
    l.innerHTML = '<h3>Milímetros · estaciones de Senamhi</h3><div style="display:flex;align-items:center;gap:10px">' +
      '<canvas width="236" height="72" style="width:118px;height:36px;flex:none"></canvas><span>lluvia acumulada en ese punto, medida hasta la hora del reloj</span></div>' +
      '<p class="nota" style="margin-top:4px">Se cuenta desde las 7 a. m., como Senamhi; en gris, la lluvia que ya terminó (6 horas secas). De 7 a. m. a 1 p. m. se ve el total de ayer y, con un “+”, lo que ha llovido hoy. ' +
      "“Faltan datos”: Senamhi no publicó alguna hora de esa lluvia, así que no se muestra un total. En verde con ✓, el total oficial del día (7 a. m. a 7 a. m.), leído a mano por Senamhi: sale por la mañana. A la 1 p. m. queda solo lo de hoy; al tocar la estación sigue el total de ayer. En las de 0 mm, el reloj sale solo si el radar ve lluvia encima. Senamhi mide por hora y publica con 1 a 2 horas de retraso, a veces más. Toca el número para ver el detalle.</p>";
    document.getElementById("dato").before(l);
    const x = l.querySelector("canvas").getContext("2d"); x.scale(2, 2); etiqueta(x, 59, 18, 0, "40,2 mm", true, RADAR.nombre, pegada(2));   // 9 p. m., de ejemplo

    Lluvia.alAbrir(() => { if (ver && datos && ultimo) pintar(...ultimo); });
    traer();
    document.addEventListener("visibilitychange", ponerAlDia);
  }
  return { iniciar, pintar, enGif, dibujarReloj, visible: () => ver && !!datos, datos: () => datos };
})();
