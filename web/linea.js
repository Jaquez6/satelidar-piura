/* Qué parte del tiempo muestra la línea: desde cuándo, hasta cuándo y cada cuántos minutos. La página abre como siempre (lo que trae
   estado.js, 6 horas, cada 5 minutos); el botón "6 h · cada 5 min" abre las opciones.
   Lo de antes de esas 6 horas, hasta completar 24, sale de lo que historial.py deja por hora en datos/pasado/, y se pide solo si alguien lo abre:
     AAAA-MM-DD/HH.json     cuadros, rayos y movimiento de esa hora (UTC)
     AAAA-MM-DD/azul-HH.bin radar y nubes, el mismo paquete de siempre (paquetes.js lo baja recién cuando toca ese cuadro)
   Elegir 10 o 15 minutos solo salta cuadros: no se pide ni se guarda nada distinto.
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
  const horas = new Map();                                   // hora (desde 1970) -> { que: "bajando" | "lista" | "falta" | "falla", cuando, d }

  const ultimo = () => todos.length ? ms(todos[todos.length - 1]) : Date.now();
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
  // Pide las horas que faltan del último día. Devuelve true si llegó algo nuevo
  async function traer() {
    if (!crudo || !isFinite(primero)) return false;
    const pedir = [];
    for (let h = Math.floor((ultimo() - TOPE) / HORA); h * HORA < primero; h++) {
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
  }
  function unir() {
    const { C, S, E, R, M } = crudo;
    primero = Math.min(...C.map(ms), ...S.map(c => Date.parse(c.utc)));
    const viejas = [...horas.entries()].filter(([h, e]) => e.que === "lista" && (h + 1) * HORA > Math.max(...C.map(ms)) - TOPE).sort((a, b) => a[0] - b[0]).map(([, e]) => e.d);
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
    return [viejas.flatMap(d => d.cuadros).filter(c => ms(c) < primero).concat(C), viejas.flatMap(d => d.sin_radar || []).filter(c => Date.parse(c.utc) < primero).concat(S)];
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
    if (fin === null && dura === 6 * HORA) dura = null;      // las 6 horas de ahora son lo de siempre
    if (avisar) avisar(!!q.alFinal);
    pintar();
    if (dura !== null) traer().then(si => { if (si) avisar(); pintar(); });
  }

  function volver() { cambiar({ fin: null, alFinal: true }); }

  // ---------------------------------------------------------------- Opciones
  const BARRAS = 96;                                         // una cada 15 minutos
  let mano = null, previo = null;                            // la manija que se arrastra y el tramo que se está marcando
  const borde = () => { const b = ultimo(); return [b - TOPE, b]; };
  function abrir(si) {
    abierto = si;
    el("tramo").hidden = !si;
    pintar();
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
    el("lineaPasada").hidden = fin === null;
    if (fin !== null) el("lineaPasada").firstChild.textContent = "Viendo hasta " + (/^1:/.test(corta(fin)) ? "la " : "las ") + corta(fin) + (dia(fin) === dia(ultimo()) ? "" : " del " + new Date(fin).toLocaleDateString("es-PE", { timeZone: "America/Lima", weekday: "long" }));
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
    const ancho = el("tramoPista").clientWidth, ra = el("tramoHa"), rb = el("tramoHb"), hoy = dia(b0) === dia(ultimo());
    ra.textContent = (dia(a0) !== dia(ultimo()) ? dia(a0) + ", " : "") + corta(a0); rb.textContent = (hoy ? "" : dia(b0) + ", ") + corta(b0);
    let pa = Math.max(0, Math.min(ancho - ra.offsetWidth, xa / 100 * ancho - ra.offsetWidth / 2)), pb = Math.max(0, Math.min(ancho - rb.offsetWidth, xb / 100 * ancho - rb.offsetWidth / 2));
    const falta = pa + ra.offsetWidth + 10 - pb;
    if (falta > 0) { pa = Math.max(0, pa - falta / 2); pb = Math.min(ancho - rb.offsetWidth, pa + ra.offsetWidth + 10); pa = Math.min(pa, pb - ra.offsetWidth - 10); }
    ra.style.left = pa + "px"; rb.style.left = pb + "px";
    el("tramoDura").querySelectorAll("button").forEach(q => {
      const h = +q.dataset.h, si = t === h * HORA; q.classList.toggle("activo", si); q.setAttribute("aria-pressed", si); });
    el("tramoPaso").querySelectorAll("button").forEach(q => { const si = +q.dataset.m === paso; q.classList.toggle("activo", si); q.setAttribute("aria-pressed", si); });
    const estados = [...horas.entries()].filter(([h]) => (h + 1) * HORA > t0).map(([, e]) => e.que), va = estados.includes("bajando"), mal = estados.includes("falla");
    el("tramoNota").innerHTML = va ? "Trayendo las horas anteriores…" : mal ? 'No llegaron algunas horas. <button type="button">Reintentar</button>' : "";
    el("tramoNota").hidden = !va && !mal;
  }
  function iniciar(alCambiar) {
    avisar = alCambiar;
    const b = document.createElement("button"), p = document.createElement("div");
    b.id = "btnTramo"; b.type = "button"; b.title = "Elegir qué horas ver y cada cuántos minutos";
    p.id = "tramo"; p.hidden = true; b.setAttribute("aria-controls", "tramo");
    const v = document.createElement("div");
    v.id = "lineaPasada"; v.hidden = true; v.setAttribute("role", "status"); v.innerHTML = '<b></b><button type="button">Volver a ahora</button>'; v.lastChild.onclick = volver;
    el("mapas").prepend(v);
    p.innerHTML = '<div id="tramoHoras"><span id="tramoHa"></span><span id="tramoHb"></span></div>' +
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
    el("tramoNota").onclick = ev => { if (ev.target.tagName === "BUTTON") traer().then(si => { if (si) avisar(); pintar(); }); };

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
  return { recibir, unir, elegir, iniciar, pintar, propio, enTexto, duracion, enVivo: () => fin === null,
    // Con un tramo elegido, la hora que sale de las 6 de siempre se pide ya guardada, para que no quede un hueco
    alDia: () => dura !== null || abierto ? traer() : Promise.resolve(false) };
})();
