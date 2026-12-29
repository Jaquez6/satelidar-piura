/* Qué parte del tiempo muestra la línea: desde cuándo, hasta cuándo y cada cuántos minutos. La página abre como siempre (lo que trae
   estado.js, 6 horas, cada 5 minutos); el botón "6 h · cada 5 min" abre las opciones.
   Lo de antes de esas 6 horas sale de lo que historial.py deja por hora en datos/pasado/ (los últimos 3 días), y se pide solo si alguien lo abre:
     AAAA-MM-DD/HH.json     cuadros, rayos y movimiento de esa hora (UTC)
     AAAA-MM-DD/azul-HH.bin radar y nubes, el mismo paquete de siempre (paquetes.js lo baja recién cuando toca ese cuadro)
   Elegir 10 o 15 minutos solo salta cuadros: no se pide ni se guarda nada distinto.
   También abre un día pasado, de 7 a. m. a 7 a. m. como los mm de Senamhi: la línea, las manijas y lo exportado funcionan igual, pero sobre
   ese día. Cuáles hay y dónde llovió más sale de datos/pasado/dias.json.
   Siempre que la línea termina antes de ahora, un aviso sobre el mapa lo dice y deja volver, aunque el panel esté cerrado. */
window.Linea = (function () {
  "use strict";
  const MIN = 60000, HORA = 60 * MIN, TOPE = 24 * HORA, MENOR = 30 * MIN, PASO = 5;
  const CARPETA_VIEJA = CARPETA + "pasado/";
  const AUSENTE = 30 * MIN;                                  // quien vuelve a la pestaña después de esto encuentra lo de ahora, no lo que dejó
  const OTRA_VEZ = 10 * MIN;                                 // una hora que no estaba guardada se vuelve a preguntar después de esto
  const el = id => document.getElementById(id), ms = c => Date.parse(c.radar_utc);
  const corta = t => new Date(t).toLocaleTimeString("es-PE", { timeZone: "America/Lima", hour: "numeric", minute: "2-digit", hour12: true });
  const dia = t => new Date(t).toLocaleDateString("es-PE", { timeZone: "America/Lima", day: "numeric", month: "short" });

  let dura = null, fin = null, paso = PASO;                  // dura null: lo de siempre. fin null: termina en el último cuadro y avanza con él
  let abierto = false, avisar = null, todos = [], crudo = null, primero = Infinity;
  let jornada = null, pedida = null, sinMm = false;          // el día que se ve y el que se está trayendo: la hora en que empieza (desde 1970, 12 UTC)
  let dias = null, diasPedidos = 0;                          // [{ h, l: [[lugar, mm, 1 si es la lectura manual], …] }], del más nuevo al más viejo
  const horas = new Map();                                   // hora (desde 1970) -> { que: "bajando" | "lista" | "falta" | "falla", cuando, d }

  const vivo = () => crudo && crudo.C.length + crudo.S.length ? Math.max(...crudo.C.map(ms), ...crudo.S.map(c => Date.parse(c.utc))) : Date.now();
  const ultimo = () => jornada === null ? vivo() : (jornada + 24) * HORA;
  const propio = () => dura !== null || paso !== PASO;
  const tramo = () => { const b = fin === null ? ultimo() : Math.min(fin, ultimo()); return [dura === null ? Math.max(primero, b - TOPE) : b - dura, b]; };

  // ---------------------------------------------------------------- Lo guardado
  async function traerHora(h) {
    const f = new Date(h * HORA).toISOString(), base = CARPETA_VIEJA + f.slice(0, 10) + "/", hh = f.slice(11, 13), e = { que: "bajando", cuando: Date.now() };
    horas.set(h, e);
    try {
      const r = await Paquetes.viejo(base + hh + ".json");
      if (!r.ok) { e.que = r.status === 404 ? "falta" : "falla"; return; }
      e.d = await r.json();
      const paq = { azul: base + "azul-" + hh + ".bin", gris: base + "gris-" + hh + ".bin", senamhi: base + "senamhi-" + hh + ".bin" };
      [...e.d.cuadros, ...(e.d.sin_radar || [])].forEach(c => { c.paq = paq; });
      e.que = "lista";
    } catch (err) { e.que = "falla"; }
  }
  // Pide las horas que faltan de las últimas 24 o, si se indica, de un día pasado. Devuelve true si llegó algo nuevo
  async function traer(j = jornada) {
    if (!crudo || !isFinite(primero)) return false;
    const pedir = [], [ini, fin_] = j === null ? [Math.floor((vivo() - TOPE) / HORA), Math.ceil(primero / HORA)] : [j, j + 25];      // j + 24: trae el cuadro de las 7
    for (let h = ini; h < fin_; h++) {
      const e = horas.get(h);
      if (!e || e.que === "falla" || e.que === "falta" && Date.now() - e.cuando > OTRA_VEZ) pedir.push(traerHora(h));
    }
    if (!pedir.length) return false;
    pintar();
    await Promise.all(pedir);
    return true;
  }
  // Une lo que acaba de llegar en estado.js con las horas viejas que ya se bajaron, como si siempre hubiera venido junto
  function recibir() {
    crudo = { C: window.CUADROS || [], S: window.SIN_RADAR || [], E: window.EXTRA || {}, R: window.RAYOS, M: window.MOVIMIENTO || {} };
    primero = Math.min(...crudo.C.map(ms), ...crudo.S.map(c => Date.parse(c.utc)));
    return [crudo.C, crudo.S];
  }
  function unir() {
    const pasado = jornada !== null, { C, S, E, R, M } = pasado ? { C: [], S: [], E: {}, R: { hasta: ultimo() / 1000 }, M: {} } : crudo;
    const [t0, t1] = borde(), dentro = t => !pasado || t >= t0 && t <= t1, antes = pasado ? Infinity : primero;
    const viejas = [...horas.entries()].filter(([h, e]) => e.que === "lista" && (h + 1) * HORA > t0 && h * HORA <= t1).sort((a, b) => a[0] - b[0]).map(([, e]) => e.d);
    window.EXTRA = E; window.MOVIMIENTO = M; window.RAYOS = R;
    if (viejas.length) {
      const extra = {}, mov = {}, rayos = [];
      viejas.forEach(d => {
        Object.assign(extra, d.extra);
        rayos.push(...(d.rayos || []));
        Object.entries(d.movimiento || {}).forEach(([k, v]) => { mov[k] = v && typeof v === "object" && !Array.isArray(v) ? Object.assign(mov[k] || {}, v) : v; });
      });
      Object.entries(M).forEach(([k, v]) => { mov[k] = v && typeof v === "object" && !Array.isArray(v) ? Object.assign({}, mov[k], v) : v; });
      const vivos = (R && R.lista) || [], desde = vivos.length ? vivos[0][0] : Infinity;
      window.EXTRA = Object.assign(extra, E);
      window.MOVIMIENTO = mov;
      window.RAYOS = Object.assign({}, R, { lista: rayos.filter(r => r[0] < desde).sort((a, b) => a[0] - b[0]).concat(vivos) });
    }
    return [viejas.flatMap(d => d.cuadros).filter(c => ms(c) < antes && dentro(ms(c))).concat(C), viejas.flatMap(d => d.sin_radar || []).filter(c => Date.parse(c.utc) < antes && dentro(Date.parse(c.utc))).concat(S)];
  }

  // ---------------------------------------------------------------- Lo elegido
  // Los cuadros que van en la línea. El más nuevo entra siempre: que por elegir cada 15 minutos nadie vea la lluvia de hace 10
  function elegir(lista) {
    todos = lista;
    const [a, b] = tramo(), dentro = lista.filter(c => ms(c) >= a && ms(c) <= b);
    let turno = null;
    const r = paso === PASO ? dentro : dentro.filter((c, i) => {
      const t = Math.floor(ms(c) / (paso * MIN)), nuevo = t !== turno; turno = t;
      return nuevo || (i === dentro.length - 1 && fin === null);
    });
    return r.length ? r : lista.slice(-1);
  }
  const enTexto = t => { const m = Math.round(t / MIN), h = Math.floor(m / 60); return (h ? h + " h" : "") + (m % 60 ? (h ? " " : "") + m % 60 + " min" : ""); };
  const duracion = () => { const [a, b] = tramo(); return dura === null ? Math.max(1, Math.round((b - a) / HORA)) * HORA : dura; };
  function cambiar(q) {
    if ("dura" in q) dura = q.dura;
    if ("fin" in q) fin = q.fin;
    if ("paso" in q) paso = q.paso;
    if (jornada === null && fin === null && dura === 6 * HORA) dura = null;      // las 6 horas de ahora son lo de siempre
    if (avisar) avisar(!!q.alFinal);
    pintar();
    if (dura !== null) traer().then(si => { if (si) avisar(); pintar(); });
  }

  // ---------------------------------------------------------------- Un día pasado
  const fechaDe = (h, que) => new Date(h * HORA).toLocaleDateString("es-PE", Object.assign({ timeZone: "America/Lima" }, que));
  const nombreDia = h => fechaDe(h, { weekday: "long", day: "numeric", month: "long" }).replace(",", "");
  async function traerDias() {
    if (Date.now() - diasPedidos < OTRA_VEZ) return;
    diasPedidos = Date.now();
    try { const r = await Paquetes.viejo(CARPETA_VIEJA + "dias.json"); if (r.ok) { dias = (await r.json()).dias; pintarDias(); } else if (r.status !== 404) diasPedidos = 0; }
    catch (e) { diasPedidos = 0; }                           // sin la lista, lo demás funciona igual
  }
  // Primero llega todo y recién ahí cambia el mapa: nunca se ve un día a medias con el nombre de otro. Abre en el momento con más lluvia
  async function verDia(h) {
    pedida = h; pintar();
    const [, mm] = await Promise.all([traer(h), Acumulado.traerDia(h).catch(() => null)]);
    if (pedida !== h) return;                                // mientras tanto se eligió otro
    const hay = [...Array(25).keys()].some(i => { const e = horas.get(h + i); return e && e.que === "lista" && e.d.cuadros.length; });
    if (!hay) { pintar(); return; }                          // queda pedida: la nota ofrece reintentar
    pedida = null; jornada = h; dura = TOPE; fin = null; sinMm = !mm;
    Acumulado.ponerDia(h, mm);
    const E = {}; let mas = null, km = -1;
    for (let i = 0; i < 25; i++) { const e = horas.get(h + i); if (e && e.que === "lista") Object.assign(E, e.d.extra); }
    for (let i = 0; i < 25; i++) { const e = horas.get(h + i); if (e && e.que === "lista") e.d.cuadros.forEach(c => { const q = (E[c.radar.split("/").pop()] || {}).area_fria_con_lluvia_km2 || 0; if (q > km && ms(c) <= ultimo()) { km = q; mas = c.radar_utc; } }); }
    avisar(mas); pintar();
  }
  function volver() {
    const era = jornada !== null;
    pedida = null; jornada = null; fin = null; sinMm = false; if (era) { dura = null; Acumulado.ponerDia(null); }
    avisar(true); pintar();
    if (dura !== null || abierto) traer().then(si => { if (si) avisar(); pintar(); });
  }
  function reintentar() {
    if (pedida !== null) { verDia(pedida); return; }
    if (sinMm) { const h = jornada; Acumulado.traerDia(h).then(mm => { if (jornada === h) { sinMm = false; Acumulado.ponerDia(h, mm); pintar(); } }).catch(() => {}); }
    traer().then(si => { if (si) avisar(); pintar(); });
  }
  function pintarDias() {
    const c = el("tramoDias");
    if (!c) return;
    c.hidden = el("tramoDiasNota").hidden = !dias || !dias.length;
    if (c.hidden) return;
    const elegido = pedida !== null ? pedida : jornada, uno = n => n.toFixed(1).replace(".", ",");
    const boton = (h, a, b, titulo) => { const si = h === elegido; return '<button type="button" data-h="' + h + '" title="' + titulo + '" aria-pressed="' + si + '"' + (si ? ' class="activo"' : "") + "><b>" + a + "</b><span>" + b + "</span></button>"; };
    const html = boton(null, "Ahora", "en vivo", "Volver a ahora") + dias.map(d => {
      const f = fechaDe(d.h, { weekday: "short", day: "numeric", month: "short" }).replace(/[.,]/g, ""), m = (d.l || [])[0];
      return boton(d.h, f[0].toUpperCase() + f.slice(1), !d.l ? "sin mm" : m ? m[0] + " " + uno(m[1]) + " mm" : "sin lluvia", "Ver el " + nombreDia(d.h));
    }).join("");
    if (c.dataset.html === html) return;
    c.dataset.html = c.innerHTML = html;                     // la comparación evita rehacer la fila, y perder dónde iba, con cada cuadro
  }

  // ---------------------------------------------------------------- Opciones
  const BARRAS = 96;                                         // una cada 15 minutos
  let mano = null, previo = null;                            // la manija que se arrastra y el tramo que se está marcando
  const borde = () => { const b = ultimo(); return [b - TOPE, b]; };
  function abrir(si) {
    abierto = si;
    el("tramo").hidden = !si;
    pintar();
    if (si) traerDias();
    if (si) traer().then(hay => { if (hay) avisar(); pintar(); });
  }
  function dibujarBarras(a, b) {
    const c = el("tramoBarras"), w = c.clientWidth, h = c.clientHeight, d = Math.min(2, window.devicePixelRatio || 1);
    if (!w) return;
    c.width = w * d; c.height = h * d;
    const x = c.getContext("2d"), [t0, t1] = borde(), alto = new Array(BARRAS).fill(null), E = window.EXTRA || {};
    x.scale(d, d);
    // Cuánta lluvia había: km² con lluvia bajo nubes frías, que ya viene con cada cuadro. Sirve para ubicarse, por eso no lleva número
    todos.forEach(q => {
      const i = Math.min(BARRAS - 1, Math.floor((ms(q) - t0) / TOPE * BARRAS)), e = E[q.radar.split("/").pop()];
      if (i >= 0 && e) alto[i] = Math.max(alto[i] || 0, e.area_fria_con_lluvia_km2 || 0);
    });
    const tope = Math.max(3000, ...alto), an = w / BARRAS, est = getComputedStyle(document.documentElement);
    for (let i = 0; i < BARRAS; i++) {
      const t = t0 + (i + .5) / BARRAS * TOPE, dentro = t >= a && t <= b, y = alto[i] === null ? 1.5 : 3 + alto[i] / tope * (h - 5);
      x.fillStyle = dentro ? "#4aa3e8" : est.getPropertyValue("--borde"); x.fillRect(i * an + .5, h - y, Math.max(1, an - 1), y);
    }
  }
  function pintar() {
    const b = el("btnTramo");
    if (!b || !todos.length) return;
    const aviso = el("diaVisto");
    aviso.hidden = jornada === null && fin === null;
    if (!aviso.hidden) {
      const n = jornada !== null ? nombreDia(jornada) : "Viendo hasta " + (/^1:/.test(corta(fin)) ? "la " : "las ") + corta(fin) + (dia(fin) === dia(vivo()) ? "" : " del " + new Date(fin).toLocaleDateString("es-PE", { timeZone: "America/Lima", weekday: "long" }));
      aviso.firstChild.textContent = n[0].toUpperCase() + n.slice(1); aviso.childNodes[1].textContent = jornada !== null ? "Día pasado · " : "";
    }
    const [a0, b0] = previo || tramo(), t = previo && mano !== "bloque" ? b0 - a0 : duracion();
    b.innerHTML = "<span>" + enTexto(t) + " · cada " + paso + " min</span>" + (abierto ? "" : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>');
    b.classList.toggle("activo", abierto || propio()); b.classList.toggle("largo", enTexto(t).length > 6);
    b.setAttribute("aria-expanded", abierto);
    if (!abierto) return;
    const [t0] = borde(), x = q => Math.max(0, Math.min(100, (q - t0) / TOPE * 100)), xa = x(a0), xb = x(b0);
    dibujarBarras(a0, b0);
    el("tramoSel").style.left = xa + "%"; el("tramoSel").style.width = xb - xa + "%";
    [["tramoA", xa, a0], ["tramoB", xb, b0], ["tramoSel", xa, b0]].forEach(([id, p, q]) => {
      const m = el(id);
      m.style.left = p + "%";
      m.setAttribute("aria-valuemin", 0); m.setAttribute("aria-valuemax", 1440); m.setAttribute("aria-valuenow", Math.round((q - t0) / MIN)); m.setAttribute("aria-valuetext", dia(q) + ", " + corta(q));
    });
    // Las dos horas van arriba, cada una sobre su manija, sin salirse ni pisarse
    const ancho = el("tramoPista").clientWidth, ra = el("tramoHa"), rb = el("tramoHb"), pasado = jornada !== null, hoy = !pasado && dia(b0) === dia(ultimo());
    ra.textContent = (pasado || dia(a0) !== dia(ultimo()) ? dia(a0) + ", " : "") + corta(a0); rb.textContent = (hoy ? "" : dia(b0) + ", ") + corta(b0);
    let pa = Math.max(0, Math.min(ancho - ra.offsetWidth, xa / 100 * ancho - ra.offsetWidth / 2)), pb = Math.max(0, Math.min(ancho - rb.offsetWidth, xb / 100 * ancho - rb.offsetWidth / 2));
    const falta = pa + ra.offsetWidth + 10 - pb;
    if (falta > 0) { pa = Math.max(0, pa - falta / 2); pb = Math.min(ancho - rb.offsetWidth, pa + ra.offsetWidth + 10); pa = Math.min(pa, pb - ra.offsetWidth - 10); }
    ra.style.left = pa + "px"; rb.style.left = pb + "px";
    el("tramoDura").querySelectorAll("button").forEach(q => {
      const h = +q.dataset.h, si = t === h * HORA; q.classList.toggle("activo", si); q.setAttribute("aria-pressed", si); });
    el("tramoPaso").querySelectorAll("button").forEach(q => { const si = +q.dataset.m === paso; q.classList.toggle("activo", si); q.setAttribute("aria-pressed", si); });
    pintarDias();
    const j = pedida === null ? null : pedida, [de, a] = j === null ? borde() : [j * HORA, (j + 24) * HORA];
    const estados = [...horas.entries()].filter(([h]) => (h + 1) * HORA > de && h * HORA <= a).map(([, e]) => e.que), va = estados.includes("bajando"), mal = estados.includes("falla") || sinMm;
    const otra = ' <button type="button">Reintentar</button>', nota = j !== null ? va ? "Trayendo el " + nombreDia(j) + "…" : "No llegó el " + nombreDia(j) + "." + otra
      : va ? "Trayendo las horas anteriores…" : mal ? "No llegaron algunos datos." + otra : corte();
    el("tramoNota").innerHTML = nota; el("tramoNota").hidden = !nota;
  }
  // En un día pasado, si faltó el radar un buen rato se dice: la barra vacía podría parecer que no llovió
  function corte() {
    if (jornada === null) return "";
    const l = todos.filter(c => !c.sinRadar).map(ms), [a, b] = borde(), r = [a, ...l, b].reduce((m, t, i, v) => i && t - v[i - 1] > 45 * MIN && t - v[i - 1] > m[1] - m[0] ? [v[i - 1], t] : m, [0, 0]);
    return r[1] ? "Sin radar de " + corta(r[0]) + " a " + corta(r[1]) : "";
  }
  function iniciar(alCambiar) {
    avisar = alCambiar;
    const b = document.createElement("button"), p = document.createElement("div");
    b.id = "btnTramo"; b.type = "button"; b.title = "Elegir qué horas ver y cada cuántos minutos";
    p.id = "tramo"; p.hidden = true; b.setAttribute("aria-controls", "tramo");
    const v = document.createElement("div");
    v.id = "diaVisto"; v.hidden = true; v.setAttribute("role", "status"); v.innerHTML = '<b></b>Día pasado · <button type="button">Volver a ahora</button>'; v.lastChild.onclick = volver;
    el("mapas").prepend(v);
    p.innerHTML = '<div id="tramoFila"><div id="tramoDias" role="group" aria-label="Qué día ver" hidden></div><p id="tramoDiasNota" hidden>De 7 a. m. a 7 a. m. del día siguiente, con el lugar donde Senamhi midió más lluvia.</p></div>' +
      '<div id="tramoHoras"><span id="tramoHa"></span><span id="tramoHb"></span></div>' +
      '<div id="tramoPista"><canvas id="tramoBarras"></canvas><div id="tramoSel" tabindex="0" role="slider" aria-label="Mover todo el tramo"></div>' +
      '<div class="asa" id="tramoA" tabindex="0" role="slider" aria-label="Desde"></div><div class="asa" id="tramoB" tabindex="0" role="slider" aria-label="Hasta"></div></div>' +
      '<div class="opciones"><div id="tramoDura" role="group" aria-label="Cuántas horas mostrar">' + [1, 3, 6, 12, 24].map(h => '<button type="button" data-h="' + h + '">' + h + " h</button>").join("") + "</div>" +
      '<div id="tramoPaso" role="group" aria-label="Cada cuántos minutos va un cuadro">' + [5, 10, 15].map(m => '<button type="button" data-m="' + m + '">cada ' + m + " min</button>").join("") + "</div></div>" +
      '<p id="tramoNota" role="status" hidden></p>';
    el("linea").appendChild(b); el("linea").after(p);
    b.onclick = () => abrir(!abierto);
    el("tramoDura").onclick = ev => { const h = +ev.target.dataset.h; if (h) {
      // En el pasado conserva dónde termina; si así no entra, se corre hacia adelante
      const f = fin === null ? null : Math.max(fin, Math.ceil(borde()[0] / (PASO * MIN)) * PASO * MIN + h * HORA), n = f === null || f >= ultimo() ? null : f;
      cambiar({ dura: h * HORA, fin: n, alFinal: n === null });
    } };
    el("tramoPaso").onclick = ev => { const m = +ev.target.dataset.m; if (m) cambiar({ paso: m }); };
    el("tramoNota").onclick = ev => { if (ev.target.tagName === "BUTTON") reintentar(); };
    el("tramoDias").onclick = ev => { const q = ev.target.closest("button"); if (!q) return; const h = q.dataset.h === "null" ? null : +q.dataset.h; if (h === null) volver(); else if (h !== jornada || pedida !== null) verDia(h); };

    // Las manijas cambian el largo; de entre las dos se agarra todo el tramo y se mueve como un bloque, sin cambiar cuánto dura. Tocar
    // fuera lleva el bloque ahí. Mientras se arrastra solo se mueve el marco; el mapa cambia al soltar
    const pista = el("tramoPista"), CINCO = PASO * MIN;
    let agarre = 0, desde = null;                            // dónde se agarró el bloque, y el tramo que había al empezar
    const mover = (q, t) => {
      const [t0, t1] = borde(), [a, c] = previo || tramo(), r = Math.round(t / CINCO) * CINCO;
      if (q === "bloque") {
        const largo = Math.min(duracion(), TOPE), fin2 = Math.max(Math.ceil(t0 / CINCO) * CINCO + largo, Math.min(t1, r));
        previo = [Math.max(t0, Math.min(t1, fin2) - largo), Math.min(t1, fin2)];
      } else previo = q === "a" ? [Math.max(Math.ceil(t0 / CINCO) * CINCO, Math.min(r, c - MENOR)), c] : [a, Math.min(t1, Math.max(r, a + MENOR))];
      pintar();
    };
    const soltar = () => {
      const q = mano, era = desde;
      mano = desde = null; pista.classList.remove("moviendo");
      if (!previo) return;
      const [a, c] = previo, alFinal = c >= ultimo();
      previo = null;
      if (era && era[0] === a && era[1] === c) { pintar(); return; }
      cambiar({ dura: q === "bloque" ? duracion() : Math.min(TOPE, c - a), fin: alFinal ? null : c });
    };
    pista.addEventListener("pointerdown", ev => {
      if (ev.button) return;
      const r = pista.getBoundingClientRect(), t0 = borde()[0], [a, c] = tramo(), x = ev.clientX - r.left, en = t => (t - t0) / TOPE * r.width;
      const xa = en(a), xc = en(c), dentro = Math.min(10, (xc - xa) * .25);      // cuánto de la manija se toca hacia adentro: en un tramo corto, casi nada
      mano = x > xa - 26 && x < xa + dentro ? "a" : x > xc - dentro && x < xc + 26 ? "b" : "bloque";
      desde = [a, c];
      const t = t0 + x / r.width * TOPE, fuera = mano === "bloque" && (x < xa || x > xc);
      agarre = mano === "a" ? a - t : mano === "b" ? c - t : fuera ? duracion() / 2 : c - t;
      pista.setPointerCapture(ev.pointerId); ev.preventDefault();
      pista.classList.toggle("moviendo", mano === "bloque");
      el({ a: "tramoA", b: "tramoB", bloque: "tramoSel" }[mano]).focus({ preventScroll: true });
      if (fuera) mover(mano, t + agarre);
    });
    pista.addEventListener("pointermove", ev => { if (!mano) return; const r = pista.getBoundingClientRect(); mover(mano, borde()[0] + (ev.clientX - r.left) / r.width * TOPE + agarre); });
    pista.addEventListener("pointerup", soltar);
    pista.addEventListener("pointercancel", () => { previo = mano = desde = null; pista.classList.remove("moviendo"); pintar(); });
    [["tramoA", "a", 0], ["tramoB", "b", 1], ["tramoSel", "bloque", 1]].forEach(([id, q, i]) => el(id).addEventListener("keydown", ev => {
      const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -12, PageUp: 12 }[ev.key];
      if (!d) return;
      ev.preventDefault(); mano = q; mover(q, tramo()[i] + d * CINCO); soltar();
    }));
    window.addEventListener("resize", pintar);
    let salio = 0;
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) salio = Date.now(); else if (salio && Date.now() - salio > AUSENTE && todos.length) volver();
    });
    pintar();
  }
  return { recibir, unir, elegir, iniciar, pintar, propio, enTexto, duracion, enVivo: () => fin === null && jornada === null, dia: () => jornada,
    // Con un tramo elegido, la hora que sale de las 6 de siempre se pide ya guardada, para que no quede un hueco
    alDia: () => jornada === null && (dura !== null || abierto) ? traer() : Promise.resolve(false) };
})();
