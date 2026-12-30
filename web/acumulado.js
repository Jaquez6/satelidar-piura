/* Milímetros de lluvia acumulados, medidos por las estaciones automáticas de Senamhi.
   Los datos por hora vienen en datos/lluvia.json (los trae worker/estaciones.js). Aquí se suman por día
   de lluvia (de 7 a. m. a 7 a. m., como Senamhi) y se dibujan sobre el mapa, siguiendo la línea de tiempo. No usa el radar ni estima nada.
   Se conecta con mejoras.js mediante Acumulado.iniciar, pintar y enGif. */
window.Acumulado = (function () {
  "use strict";
  const SECAS = 6;                 // la lluvia terminó (gris) tras 6 horas seguidas reportadas en 0 mm
  const SIETE = 12, MANANA = 6;    // el día de lluvia empieza a las 7 a. m. (12 UTC); hasta 6 h después, la 1 p. m., se ve también el total de ayer
  const NUEVA = 1;                 // en la mañana, desde cuántos mm sale el "+" con lo de hoy
  const MUCHA = 5;                 // si lo de hoy pasa de estos mm y llega a la mitad de lo de ayer, va solo lo de hoy; lo de ayer sale al tocar
  const TODAS = 1.5;               // desde este acercamiento salen todas, también las que están en 0
  // El Worker pasa cada 5 minutos, desde el minuto 1 (worker/estaciones.js). LISTO da tiempo a que termine
  const TURNO = 300000, PRIMERO = 60000, LISTO = 90000;

  let datos = null, pedido = 0, ocupado = false, espera = null, ver = false, P = null, renderers = [], avisar = null;
  let fija = null;                 // código de la estación con el cuadro abierto a clic: sigue abierto al moverse por el mapa y las horas
  const grupos = [], firmas = [];

  // ---------------------------------------------------------------- Cálculo
  const sieteDe = h => Math.floor((h - SIETE) / 24) * 24 + SIETE;             // últimas 7 a. m.
  const enManana = h => h - sieteDe(h) < MANANA;
  const vacio = v => v === null || v === undefined;

  // Una estación recién agregada no se muestra mientras su registro empiece después de donde empieza la cuenta: su total saldría
  // incompleto. Aparece sola a la 1 p. m. siguiente
  const reciente = (e, h) => { const i = e.v.findIndex(v => !vacio(v)); return i >= 0 && datos.desde + i > sieteDe(h) - (enManana(h) ? 24 : 0); };

  // Dos estaciones casi juntas (RADAR.parejas): sale una sola, con el nombre y el lugar de la primera. La otra entra si la primera lleva
  // CALLADA horas sin dato o si es la que mide mal. Un pluviómetro tapado marca de menos y sigue goteando cuando ya no llueve, así que
  // se desconfía de la que sumó menos de PARECIDO de la otra en el último día de lluvia con COMPARA mm o más, contando solo las horas
  // que tienen las dos. Vuelve a ser confiable al coincidir en otro día así. Si solo queda la dudosa, sale "dato en duda"
  const CALLADA = 3, COMPARA = 10, PARECIDO = .6;
  const reporta = (e, h) => { for (let k = h; k > h - CALLADA; k--) if (!vacio(e.v[k - datos.desde])) return true; return false; };
  function marcaDeMenos(e, otra, h) {
    const D = datos.desde;
    for (let c = sieteDe(h - 1); c + 24 > D; c -= 24) {
      let suya = 0, ajena = 0;
      for (let k = Math.max(D, c + 1); k <= Math.min(c + 24, h); k++) if (!vacio(e.v[k - D]) && !vacio(otra.v[k - D])) { suya += e.v[k - D]; ajena += otra.v[k - D]; }
      if (Math.max(suya, ajena) >= COMPARA) return suya < ajena * PARECIDO;
    }
    return false;
  }
  function estaciones(h) {
    let l = datos.estaciones;
    for (const [c1, c2] of RADAR.parejas || []) {
      const a = l.find(e => e.c === c1), b = l.find(e => e.c === c2);
      if (!a || !b) continue;
      const va = reporta(a, h), vb = reporta(b, h), da = marcaDeMenos(a, b, h), db = marcaDeMenos(b, a, h);
      const usa = va && !da ? a : vb && !db ? b : va || !vb ? a : b, duda = usa === a ? da : db;
      const una = { ...a, v: usa.v, duda, respaldo: usa === b ? { n: b.n, motivo: va ? "la de " + a.n + " está marcando de menos" : "la de " + a.n + " no envía datos" } : null };
      l = l.filter(e => e !== b).map(e => e === a ? una : e);
    }
    return l;
  }

  // Lluvia de una estación en la hora h (horas desde 1970). La hora de cada dato es en la que TERMINA la medición.
  //   ayer y hoy: { mm, ini, fin, faltan } del día que cerró en las últimas 7 a. m. y de lo que va desde entonces
  //   valor: lo que va en el mapa. De 7 a. m. a 1 p. m., el total de ayer (el oficial, si ya salió) o, si hoy ya llovió bastante (MUCHA), lo de hoy; después, lo de hoy
  //   ahora: { mm, ini, fin, faltan } de la lluvia en curso, si hoy ya había llovido y pasaron SECAS horas sin lluvia. Mientras dura, es lo que va
  //   en el mapa: si no, lo que cayó en la mañana parecería de este momento. Al terminar vuelve el total del día, en gris
  //   mas: lo de hoy, aparte, si en la mañana cayó 1 mm o más. No se suman: la manual y la automática son instrumentos distintos
  function situacion(e, h) {
    const V = e.v, D = datos.desde, siete = sieteDe(h), inicio = siete - 24, manana = enManana(h);
    const s = { siete, manana, ayer: { mm: 0, faltan: 0 }, hoy: { mm: 0, faltan: 0 }, ahora: null, mas: null, llueve: false, valor: 0, faltan: 0, perdidas: new Set() };
    const O = (datos.oficial || {})[siete], de = k => k <= siete ? s.ayer : s.hoy;

    let u = Math.min(h - D, V.length - 1);
    while (u >= 0 && vacio(V[u])) u--;
    s.sinDatos = u < 0 || h - (u + D) > SECAS;
    if (!s.sinDatos) { s.ultimo = u + D; s.hora = V[u]; }
    // Suma cada día. Una hora vacía cuenta como faltante si está dentro de una lluvia o pegada a ella: ahí también pudo llover
    let huecos = [], pegados = false, secas = SECAS;
    const anotar = l => l.forEach(k => { de(k).faltan++; if (s.ahora) s.ahora.faltan++; s.perdidas.add(k); });
    for (let k = inicio + 1; k <= u + D; k++) {
      const v = V[k - D];
      if (vacio(v)) { if (!huecos.length || huecos[huecos.length - 1] !== k - 1) pegados = secas === 0; huecos.push(k); continue; }
      if (v > 0) {
        const t = de(k);
        if (t === s.hoy && t.mm && secas >= SECAS) s.ahora = { mm: 0, ini: k, faltan: 0 };
        t.mm += v; t.fin = k; if (t.ini === undefined) t.ini = k;
        if (s.ahora) { s.ahora.mm += v; s.ahora.fin = k; }
        if (secas < SECAS) anotar(huecos); else { let i = huecos.length; while (i && huecos[i - 1] === k - 1 - (huecos.length - i)) i--; anotar(huecos.slice(i)); }
        huecos = []; secas = 0;
      } else {
        if (pegados && huecos[huecos.length - 1] === k - 1) { anotar(huecos); huecos = []; }
        secas++; pegados = false;
      }
    }
    if (s.sinDatos || secas >= SECAS) s.ahora = null;                  // ya terminó
    for (const t of [s.ayer, s.hoy, s.ahora || {}]) t.mm = Math.round(t.mm * 10) / 10;
    if (O && O[e.c] !== undefined) {
      const o = s.of = { f: siete, mm: O[e.c], auto: s.ayer.mm, faltan: 0 };
      for (let k = inicio + 1; k <= siete; k++) if (vacio(V[k - D])) o.faltan++;
      o.duda = !o.faltan && o.mm >= 5 && o.auto < o.mm / 4;
      // Va la más alta de las dos (César, 30-dic-2026). La manual casi siempre lo es; si sale más baja, suele ser que Senamhi publicó solo
      // una parte del día y falta que la corrija
      o.baja = o.auto > o.mm; o.parcial = o.auto - o.mm >= 3 && o.mm < o.auto * .7;
      o.manda = manana && o.mm > 0 && !o.baja;
    }
    // Con la mitad de lo de ayer como mínimo, 6 mm de hoy no esconden 120 de ayer
    const mucha = !e.duda && manana && !s.sinDatos && !s.hoy.faltan && s.hoy.mm > MUCHA && s.hoy.mm >= (verde(s) ? s.of.mm : s.ayer.mm) / 2;
    if (mucha && s.of) s.of.manda = false;
    const deAyer = manana && !mucha && (verde(s) || s.ayer.mm > 0 || s.ayer.faltan > 0), t = deAyer ? s.ayer : s.ahora || s.hoy;
    s.valor = verde(s) ? s.of.mm : t.mm; s.faltan = verde(s) ? 0 : t.faltan;
    if (deAyer && !e.duda && !s.sinDatos && s.hoy.mm >= NUEVA) s.mas = s.hoy;
    s.lluvia = s.mas || t;
    s.duda = !!e.duda && !verde(s) && !s.sinDatos;
    s.llueve = !s.duda && !s.sinDatos && secas < SECAS && (s.mas || t).mm > 0;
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
  const DUDA = "dato en duda";
  const corto = s => verde(s) ? uno(s.valor) + " mm ✓" : s.sinDatos ? "s/d" : s.duda ? DUDA : s.faltan ? "faltan datos" : (s.valor ? uno(s.valor) : "0") + " mm";
  const masDe = s => !s.mas ? "" : s.mas.faltan ? "+ faltan datos" : "+" + uno(s.mas.mm);
  const reloj = h => new Date(h * 3600000).toLocaleTimeString("es-PE", { timeZone: "America/Lima", hour: "numeric", hour12: true });
  const horas = n => n + (n === 1 ? " hora" : " horas");

  // El cuadro al tocar una estación: cuándo llovió, cuánto hoy (izquierda) y ayer (derecha), y barras con la lluvia de cada hora.
  // Los días van de 7 a. m. a 7 a. m. Colores: celeste, lo de hoy; gris, lo de ayer; verde, lectura manual; ámbar, hora medida o datos que faltan
  const BARRAS = 12, LLENA = 5;    // horas que se ven; y desde cuántos mm una barra llega arriba (más, si alguna hora la supera): así una garúa no parece aguacero
  const diaLima = h => Math.floor((h - 5) / 24), hace = h => diaLima(Date.now() / 3600000) - diaLima(h);      // hace cuántos días fue, en hora de Lima
  const las = h => (/^1\s/.test(reloj(h)) ? "la " : "las ") + reloj(h);
  const entre = b => { const a = las(b - 1), c = las(b); return "entre " + (a.slice(-5) === c.slice(-5) ? a.slice(0, -6) : a) + " y " + c; };
  const cuando = h => reloj(h) + (hace(h) <= 0 ? "" : hace(h) === 1 ? " de ayer" : " del " + new Date(h * 3600000).toLocaleDateString("es-PE", { timeZone: "America/Lima", weekday: "long" }));
  const columna = (titulo, clase, valor, nota) => "<div><h4" + clase + ">" + titulo + "</h4>" + valor + "<small>" + nota + "</small></div>";
  const cifra = (n, resto, clase) => '<b class="' + (clase || "") + '">' + n + "<i> " + resto + "</i></b>", palabra = t => '<b class="nada">' + t + "</b>";
  const total = (t, clase) => t.faltan ? t.mm ? cifra(uno(t.mm), "o más", clase) : palabra("Faltan datos") : t.mm ? cifra(uno(t.mm), "mm", clase) : palabra("Sin lluvia");

  function barras(e, s, u) {
    const v = []; for (let k = u - BARRAS + 1; k <= u; k++) v.push([k, e.v[k - datos.desde]]);
    const tope = Math.max(LLENA, ...v.map(q => q[1] || 0));
    // Encima de cada barra, los mm de esa hora. Desde 10 van sin decimales: con ellos se pisarían con los de al lado
    const numero = mm => mm > 0 ? "<u>" + (mm >= 9.95 ? Math.round(mm) : uno(mm)) + "</u>" : "";
    return '<div class="barras">' + v.map(([k, mm]) => "<i" + (vacio(mm) ? s.perdidas.has(k) ? ' class="falta"' : ' class="vacia"'
      : (k > s.siete ? ' class="hoy"' : "") + (mm > 0 ? ' style="height:' + Math.max(4, Math.round(mm / tope * 31)) + 'px"' : ' style="height:2px;background:#3a4756"')) + ">" + numero(mm) + "</i>").join("") +
      '</div><div class="eje"><span>' + reloj(u - BARRAS) + "</span><span>medido hasta " + reloj(u) + "</span></div>";
  }

  function texto(e, s, h) {
    const o = s.of, siete = o && o.solo ? o.f : s.siete, esHoy = hace(siete) <= 0;
    // De medianoche a 7 a. m. el día en curso empezó ayer
    const titulo = esHoy ? "Hoy" : "Desde ayer", nota = esHoy ? "desde las 7 a. m." : "7 a. m.", antes = esHoy ? "Ayer" : "Día anterior", hasta = esHoy ? "hasta hoy, 7 a. m." : "hasta ayer, 7 a. m.";
    const armar = (frase, alerta, hoy, notaHoy, ayer, grafico, pie, suma) => "<h3>" + e.n + '</h3><p' + (alerta ? ' class="alerta"' : "") + ">" + frase + '</p><div class="dias">' +
      columna(titulo, ' class="hoy"', hoy, notaHoy) + columna(antes, "", ayer, hasta) + "</div>" + (suma ? '<p style="margin-bottom:6px">' + "Desde ayer a las 7 a. m.: " + uno(suma) + " mm</p>" : "") + grafico + (pie ? "<small>" + pie + "</small>" : "");
    const manual = o && (o.mm ? cifra(uno(o.mm), "mm ✓", "manual") : '<b class="nada manual">Sin lluvia ✓</b>'), leido = "✓ Leído a mano por Senamhi.";
    if (o && o.solo) return armar("Se lee una vez al día, a las 7 a. m.", false, palabra("Mañana"), "se publica por la mañana", manual, "", leido);

    const V = e.v, D = datos.desde, alguno = (a, b) => { for (let k = a; k <= b; k++) if (!vacio(V[k - D])) return true; return false; };
    let u = Math.min(h - D, V.length - 1);
    while (u >= 0 && vacio(V[u])) u--;
    u += D;
    // Ayer: la manual si ya salió; si no, la automática, siempre que el registro de la estación cubra ese día
    const cubre = V.findIndex(v => !vacio(v)) + D <= s.siete - 24 && alguno(s.siete - 23, s.siete);
    const ayer = !(o && o.baja) && manual || (cubre ? s.sinDatos && u < s.siete && s.ayer.mm ? cifra(uno(s.ayer.mm), "o más") : s.sinDatos && u < s.siete ? palabra("Sin datos") : total(s.ayer) : palabra("Sin datos"));
    const hoy = u <= s.siete ? palabra(s.sinDatos ? "Sin datos" : "Aún sin datos") : s.sinDatos && !s.hoy.mm ? palabra("Sin datos") : s.sinDatos ? cifra(uno(s.hoy.mm), "o más") : total(s.hoy);
    const donde = e.respaldo ? "Medido en " + e.respaldo.n + ", al lado: " + e.respaldo.motivo + ". " : "";
    const pie = donde + (!o ? "" : o.baja ? "Leído a mano por Senamhi: " + (o.mm ? uno(o.mm) : "0") + " mm" + (o.parcial ? ". Puede estar incompleto." : ".") : leido + (o.faltan === 24 ? "" : " La automática marcó " + (o.auto ? uno(o.auto) : "0") + (o.duda ? ", en duda" : o.faltan ? " y le " + (o.faltan === 1 ? "falta " : "faltan ") + horas(o.faltan) : "") + "."));
    if (s.sinDatos) return armar(u < D ? "Sin señal" : "Sin señal desde " + las(u) + cuando(u).slice(reloj(u).length), true, hoy, nota, ayer, "", pie);

    const faltan = s.hoy.faltan || (s.manana && (!o || o.baja) ? s.ayer.faltan : 0), ultima = s.hoy.fin || s.ayer.fin;
    const frase = e.duda ? "Dato en duda: puede estar marcando de menos" : s.ahora && !s.ahora.faltan ? "Esta lluvia: " + uno(s.ahora.mm) + " mm, desde " + las(s.ahora.ini - 1) : faltan ? (faltan === 1 ? "Falta " : "Faltan ") + horas(faltan) + ": pudo llover más" : s.hora > 0 ? "Llovió " + entre(u) : ultima ? "Última lluvia: " + cuando(ultima)
      : o && o.mm ? "La automática no registró lluvia" : "Sin lluvia hasta " + las(u);
    // Los dos días juntos, con las mismas cifras que se ven arriba. Solo si las dos están completas
    const previo = o ? o.mm : cubre && !s.ayer.faltan ? s.ayer.mm : 0, suma = esHoy && !e.duda && previo && s.hoy.mm && !s.hoy.faltan ? previo + s.hoy.mm : 0;
    return armar(frase, e.duda || !!faltan && !(s.ahora && !s.ahora.faltan), hoy, nota, ayer, barras(e, s, u), pie, suma);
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
  // Al lado del nombre, un reloj con las horas en que cayó esa lluvia ("9–10pm"): en una foto suelta parecía que el número era de la hora
  // del radar. En las de 0 mm, la hora hasta la que midió. No va en el total oficial ni donde no hay cifra
  const AMBAR = "#ffd27a", RELOJ = 11;               // RELOJ: lo que ocupa el dibujo, con su espacio
  const FUENTE_HORA = "600 9.5px system-ui, sans-serif", pegada = h => reloj(h).replace(/[\s.]/g, "");      // "7pm": en la etiqueta cada punto de ancho cuenta
  const tramo = t => { const a = pegada(t.ini - 1), b = pegada(t.fin); return (a.slice(-2) === b.slice(-2) && t.fin - t.ini < 12 ? a.slice(0, -2) : a) + "–" + b; };
  const horaMedida = s => s.mas ? s.mas.faltan ? "" : tramo(s.mas) : verde(s) || s.sinDatos || s.duda || s.faltan ? "" : s.lluvia.mm ? tramo(s.lluvia) : pegada(s.ultimo);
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
    const falta = t === "faltan datos" || t === DUDA, oficial = t.endsWith("✓"), tono = oficial ? "#34d399" : falta ? "#ffb454" : activo ? "#5fc3ff" : "#66727f";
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
  function elegir(h, xy, acerc, rayos, ciudades, im, limites) {
    const todas = estaciones(h).filter(e => !reciente(e, h)).map(e => ({ e, s: situacion(e, h) }));
    const mojadas = acerc >= TODAS ? Lluvia.encima(im, limites, todas.filter(q => corto(q.s) === CERO).map(q => q.e)) : new Set();
    // La que se tocó no cambia de lugar ni mueve a las vecinas: así un segundo toque cae en la misma. Solo si no entra pasa a ser la primera
    const lista = todas.concat(soloManuales(h)).filter(q => acerc >= TODAS || q.s.valor >= 1 || q.s.ahora || q.e.c === fija);
    const repartir = suyaPrimero => {
      const cajas = rayos.map(p => [p[0] - 30, p[1] - 13, p[0] + 30, p[1] + 13]), r = [];
      lista.sort((a, b) => suyaPrimero && (b.e.c === fija) - (a.e.c === fija) || (b.s.llueve || verde(b.s)) - (a.s.llueve || verde(a.s)) || b.s.valor + (b.s.mas ? b.s.mas.mm : 0) - a.s.valor - (a.s.mas ? a.s.mas.mm : 0))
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
    };
    const r = repartir(false);
    return fija && !r.some(q => q.e.c === fija) && lista.some(q => q.e.c === fija) ? repartir(true) : r;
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

  // Dónde queda el cuadro: arriba de la etiqueta o, si no entra, abajo. En pantallas chicas se corre lo justo para no salirse del mapa
  function ubicar(marca, map, q) {
    const f = marca.getTooltip(), d = f.getElement(), p = map.latLngToContainerPoint(marca.getLatLng()), t = map.getSize(), alto = d.offsetHeight, medio = d.offsetWidth / 2 + 6;
    const arriba = p.y - q.m + Math.min(q.dy, 0) - 5 - alto, abajo = p.y + q.m + Math.max(q.dy, 0) + 7, sube = arriba >= 4 || p.y > t.y - p.y;      // 5 y 7: lo que Leaflet separa el cuadro
    const y = sube ? arriba : abajo, corre = Math.max(4, Math.min(t.y - alto - 4, y)) - y;
    Object.assign(f.options, { direction: sube ? "top" : "bottom", offset: [Math.max(medio, Math.min(t.x - medio, p.x)) - p.x, (sube ? 1 - q.m + Math.min(q.dy, 0) : q.m + 1 + Math.max(q.dy, 0)) + corre] });
    f.update();
  }

  const limitesDe = c => c.radar_limites || { sur: P.VISTA[0][0], oeste: P.VISTA[0][1], norte: P.VISTA[1][0], este: P.VISTA[1][1] };
  let ultimo = null;
  function pintar(c) {                         // lo llama mejoras.js cada vez que cambia el cuadro o el zoom
    ultimo = c;
    grupos.forEach((g, i) => {
      const map = P.A.map, activo = ver && datos && c && map.getSize().x > 20;
      if (!activo) { if (firmas[i]) { g.clearLayers(); firmas[i] = ""; } return; }
      // Si la imagen de este cuadro todavía se está abriendo, espera: al abrirse se llama otra vez y los números cambian junto con la lluvia
      const z = map.getZoom(), h = horaDe(c), base = z + "|" + datos.hecho + "|";
      if (P.A.radar.lista !== c.radar && firmas[i].startsWith(base)) return;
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
      const firma = base + h + "|" + fija + "|" + lista.map(q => q.e.c + q.dy + q.hasta + q.mas).join();
      if (firma === firmas[i]) return;               // nada cambió: no se redibuja
      firmas[i] = firma;
      g.clearLayers();
      lista.filter(q => q.dy).forEach(q => new Marca([q.e.la, q.e.lo], { pane: "rayos", renderer: renderers[i], radius: 5, interactive: false, punto: true, q }).addTo(g));
      abiertas[i] = null;
      lista.forEach(q => {
        const esta = q.e.c === fija, m = new Marca([q.e.la, q.e.lo], { pane: "rayos", renderer: renderers[i], radius: Math.max(q.w, Math.abs(q.dy) + q.m + 2), bubblingMouseEvents: false, q })
          .on("tooltipopen", ev => ubicar(ev.target, map, q))
          .on("click", () => fijar(esta ? null : q.e.c))
          .bindTooltip(() => texto(q.e, q.s, h), { className: "ficha-mm", pane: "fichas", opacity: 1, permanent: esta })
          .addTo(g);
        if (esta) { abiertas[i] = [m, q]; m.openTooltip(); }
      });
    });
  }
  const abiertas = [];                               // por mapa, [marca, q] de la estación fija
  function fijar(codigo) {
    if (codigo === fija) return;
    fija = codigo;
    if (ultimo) pintar(ultimo);
  }
  // Al terminar de mover el mapa, el cuadro fijo se acomoda para seguir entero, si su estación todavía se ve
  function reubicar(i) {
    const a = abiertas[i], map = P.A.map;
    if (a && a[0]._map && map.getBounds().contains(a[0].getLatLng())) ubicar(a[0], map, a[1]);
  }

  // El cuadro fijo en lo que se exporta, el de mm y el de temperatura. Se arma con el mismo HTML y los mismos estilos de la página, y de
  // ahí se copia al lienzo letra por letra y barra por barra: así los dos se ven siempre iguales
  const copias = new Map();                          // clase y HTML -> lista de trazos
  function copiar(clase, html) {
    const clave = clase + html;
    if (copias.has(clave)) return copias.get(clave);
    const d = document.createElement("div");
    d.className = "leaflet-tooltip " + clase; d.style.cssText = "position:fixed;left:-9999px;top:0;margin:0";
    d.innerHTML = html;
    document.body.append(d);
    const o = d.getBoundingClientRect(), cajas = [], letras = [], trazos = [];
    d.querySelectorAll(".barras i").forEach(x => {
      const r = x.getBoundingClientRect(), e = getComputedStyle(x);
      if (!x.classList.contains("vacia")) cajas.push([r.left - o.left, r.top - o.top, r.width, r.height, x.classList.contains("falta") ? null : e.backgroundColor]);
    });
    // La barra de temperatura es un SVG: se copia de sus propias medidas, que cada navegador da igual
    d.querySelectorAll("svg").forEach(s => {
      const r = s.getBoundingClientRect(), X = r.left - o.left, Y = r.top - o.top, n = (x, a) => +x.getAttribute(a);
      s.querySelectorAll("rect, circle").forEach(x => cajas.push(x.tagName === "rect" ? [X + n(x, "x"), Y + n(x, "y"), n(x, "width"), n(x, "height"), x.getAttribute("fill"), n(x, "rx")]
        : [X + n(x, "cx") - n(x, "r"), Y + n(x, "cy") - n(x, "r"), 2 * n(x, "r"), 2 * n(x, "r"), x.getAttribute("fill"), n(x, "r")]));
      s.querySelectorAll("path").forEach(x => trazos.push([new Path2D(x.getAttribute("d")), X, Y, x.getAttribute("fill"), x.getAttribute("stroke")]));      // la línea de los ríos
      s.querySelectorAll("text").forEach(x => { const e = getComputedStyle(x); letras.push([x.textContent, X + n(x, "x"), Y + n(x, "y"), 0, e.fontWeight + " " + e.fontSize + " " + e.fontFamily, e.fill]); });
    });
    const nodos = document.createTreeWalker(d, NodeFilter.SHOW_TEXT), rango = document.createRange();
    for (let n; (n = nodos.nextNode());) {
      if (n.parentNode.closest("svg")) continue;      // ya copiado
      const e = getComputedStyle(n.parentNode), fuente = e.fontWeight + " " + e.fontSize + " " + e.fontFamily;
      let linea = null;
      for (const p of n.data.matchAll(/\S+\s*/g)) {      // por palabras, porque un texto largo puede ocupar varias líneas
        rango.setStart(n, p.index); rango.setEnd(n, p.index + p[0].length);
        const r = rango.getClientRects()[0];
        if (!r) continue;
        if (linea && Math.abs(linea[2] - (r.top - o.top)) < 3) linea[0] += p[0];
        else letras.push(linea = [p[0], r.left - o.left, r.top - o.top, r.height, fuente, e.color]);
      }
    }
    d.remove();
    if (copias.size > 40) copias.clear();
    const c = { w: o.width, h: o.height, cajas, letras, trazos };
    copias.set(clave, c);
    return c;
  }
  function dibujarFicha(ctx, pos, arriba, ancho, k) {
    if (!pos.ficha) return;
    const { q, h } = pos.ficha, [px, py] = q.p;
    dibujarCuadro(ctx, "ficha-mm", texto(q.e, q.s, h), q.p, [px, py - q.m + Math.min(q.dy, 0), px, py + q.m + Math.max(q.dy, 0)], pos, arriba, ancho, k);
  }
  // p: el lugar en el lienzo. caja: su etiqueta, para no taparla. k: tamaño respecto de la página
  function dibujarCuadro(ctx, clase, html, [px, py], caja, pos, arriba, ancho, k) {
    if (px < 0 || px > ancho || py < arriba || py > arriba + pos.am) return;      // quedó fuera de lo que se exporta
    const c = copiar(clase, html), w = c.w * k, alto = c.h * k, encima = caja[1] - 5 - alto, y0 = encima >= arriba + 5 || py - arriba > pos.am / 2 ? encima : caja[3] + 5;
    const x = Math.max(6, Math.min(ancho - w - 6, (caja[0] + caja[2]) / 2 - w / 2)), y = Math.max(arriba + 5, Math.min(arriba + pos.am - alto - 5, y0));
    const redondo = (...r) => ctx.roundRect ? ctx.roundRect(...r) : ctx.rect(...r.slice(0, 4));      // los iPhone antiguos no lo tienen
    ctx.save(); ctx.translate(x, y); ctx.scale(k, k);
    ctx.beginPath(); redondo(.5, .5, c.w - 1, c.h - 1, 10); ctx.fillStyle = "#10161d"; ctx.fill(); ctx.strokeStyle = "#3a4756"; ctx.lineWidth = 1; ctx.stroke();
    c.cajas.forEach(([a, b, u, v, color, r = [2, 2, 0, 0]]) => {
      ctx.beginPath();
      if (color) { redondo(a, b, u, v, r); ctx.fillStyle = color; ctx.fill(); }
      else { ctx.setLineDash([3, 2]); ctx.strokeStyle = "#ffb454"; ctx.strokeRect(a + .5, b + .5, u - 1, v - 1); ctx.setLineDash([]); }
    });
    c.trazos.forEach(([d, a, b, relleno, linea]) => {
      ctx.save(); ctx.translate(a, b); ctx.lineJoin = "round";
      if (linea) { ctx.strokeStyle = linea; ctx.lineWidth = 2; ctx.stroke(d); } else { ctx.fillStyle = relleno; ctx.fill(d); }
      ctx.restore();
    });
    ctx.textBaseline = "alphabetic";
    c.letras.forEach(([t, a, b, v, fuente, color]) => {
      ctx.font = fuente; ctx.fillStyle = color; ctx.textAlign = v ? "left" : "center";
      if (!v) { ctx.fillText(t, a, b); return; }      // las del SVG: centradas y ya en su línea
      const m = ctx.measureText("Hg"), sube = m.fontBoundingBoxAscent || v * .8, baja = m.fontBoundingBoxDescent || v * .2;
      ctx.fillText(t, a, b + (v - sube - baja) / 2 + sube);
    });
    ctx.restore();
  }

  // Devuelve lo que el pie debe explicar: si hay relojes, si hay totales oficiales y entre qué horas se midió. Null si está apagado
  function enGif(ctx, pos, c, rayos, im) {
    pos.ficha = null;
    if (!ver || !datos) return null;
    const lista = elegir(horaDe(c), pos, pos.acerc, rayos, pos.ciudades.cajas, im, limitesDe(c));
    lista.filter(q => q.dy).forEach(q => punto(ctx, q.p[0], q.p[1], q.t, q.s.llueve));
    lista.forEach(q => etiqueta(ctx, q.p[0], q.p[1], q.dy, q.t, q.s.llueve, q.nombre, q.hasta, q.mas));
    const suya = lista.find(q => q.e.c === fija);
    if (suya) pos.ficha = { q: suya, h: horaDe(c) };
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
    [P.A].forEach((m, i) => {
      grupos.push(L.layerGroup().addTo(m.map)); firmas.push("");
      m.map.on("click", () => fijar(null)); m.map.on("moveend", () => reubicar(i));      // tocar el mapa, fuera de una estación, lo cierra
    });
    const b = document.createElement("button");
    b.id = "btnMm"; b.title = "Milímetros de lluvia medidos por las estaciones de Senamhi";
    b.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M12 2c3.500 5 7 8.800 7 13a7 7 0 0 1-14 0c0-4.200 3.500-8 7-13z"/></svg><span class="largo">mm de lluvia</span><span class="corto">mm</span>';
    b.onclick = () => { ver = !ver; fija = null; b.classList.toggle("activo", ver); if (ver) { Temperatura.apagar(); Rios.apagar(); } Gustos.guardar("capa", ver ? "mm" : ""); avisar(); if (ver) ponerAlDia(); };
    if (Gustos.capa === "mm") { ver = true; b.className = "activo"; }
    document.getElementById("datosMapa").prepend(b);      // mm, Ríos y Temp. van juntos: solo se ve uno a la vez

    const l = document.createElement("div");
    l.innerHTML = '<h3>Milímetros · estaciones de Senamhi</h3><div style="display:flex;align-items:center;gap:10px">' +
      '<canvas width="236" height="72" style="width:118px;height:36px;flex:none"></canvas><span>lluvia caída en ese punto, en las horas del reloj</span></div>' +
      '<p class="nota" style="margin-top:4px">En celeste, la lluvia de ahora: si pasan 6 horas secas y vuelve a llover, se cuenta de nuevo. En gris, ya paró: es el total desde las 7 a. m., como Senamhi. De 7 a. m. a 1 p. m. se ve el total de ayer y, con un “+”, lo que ha llovido hoy. ' +
      "“Faltan datos”: Senamhi no publicó alguna hora de esa lluvia, así que no se muestra un total. En verde con ✓, el total oficial del día (7 a. m. a 7 a. m.), leído a mano por Senamhi: sale por la mañana. Si la automática marcó más, va la automática. A la 1 p. m. queda solo lo de hoy; al tocar la estación sigue el total de ayer. En las de 0 mm, el reloj sale solo si el radar ve lluvia encima. Senamhi mide por hora y publica con 1 a 2 horas de retraso, a veces más. Toca el número para ver hoy, ayer y la lluvia de cada hora: el cuadro queda abierto y también sale en la imagen, el video o el GIF que exportes. Se cierra tocándolo otra vez o tocando el mapa.</p>";
    document.getElementById("dato").before(l);
    const x = l.querySelector("canvas").getContext("2d"); x.scale(2, 2); etiqueta(x, 59, 18, 0, "40,2 mm", true, RADAR.nombre, tramo({ ini: 1, fin: 2 }));   // de 7 a 9 p. m., de ejemplo

    Lluvia.alAbrir(() => { if (ver && datos && ultimo) pintar(ultimo); });
    traer();
    Red.alVolver(ponerAlDia);
  }
  // Lo llama temperatura.js al encenderse: los dos juntos se taparían
  function apagar() { if (ver) { ver = false; fija = null; document.getElementById("btnMm").classList.remove("activo"); } }
  return { iniciar, apagar, pintar, enGif, dibujarFicha, dibujarCuadro, dibujarReloj, visible: () => ver && !!datos, datos: () => datos };
})();
