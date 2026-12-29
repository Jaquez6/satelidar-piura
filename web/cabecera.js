/* Cabecera: temperatura del lugar que se está viendo, fecha y hora, y modo claro u oscuro.
   La temperatura es la última que publicó la estación automática de Senamhi más cercana a ese lugar; viene en
   datos/lluvia.json junto con los mm (la trae worker/estaciones.js). Es la de ahora, no la del cuadro del mapa.
   El tema guardado se aplica en el <head> de index.html, para que la página no parpadee al abrir. */
window.Cabecera = (function () {
  "use strict";
  const DE_CERCA = 1, CERCA = 1.3, MAS_CERCA = 2.6;  // desde qué acercamiento cambia de lugar y qué ciudades considera
  const MAX_KM = RADAR.kmTemperatura, MAX_HORAS = 4;                 // estación más lejos o lectura más vieja: no representa al lugar
  const PERU = "America/Lima", el = id => document.getElementById(id);
  const hora = f => new Date(f).toLocaleTimeString("es-PE", { timeZone: PERU, hour: "numeric", minute: "2-digit", hour12: true });
  const km = (a, b, c, d) => Math.hypot(a - c, (b - d) * Math.cos(a * Math.PI / 180)) * 111.2;
  let P = null, visto = null, texto = "";

  // El lugar más cercano al centro del mapa; con el mapa completo, la ciudad del radar
  function lugar() {
    const e = P.estado(), map = P.A.map, acerc = map.getZoom() - map.getMinZoom(), z = window.RADAR;
    if (acerc < DE_CERCA) return P.CIUDADES.find(c => c[0] === RADAR.nombre);
    const c = map.getCenter();
    return P.CIUDADES.concat(acerc >= CERCA ? z.cerca : [], acerc >= MAS_CERCA ? z.masCerca : [])
      .reduce((a, b) => km(c.lat, c.lng, b[1], b[2]) < km(c.lat, c.lng, a[1], a[2]) ? b : a);
  }

  // La estación que representa a ese lugar [nombre, lat, lon], o null si no hay una cerca con lectura reciente.
  // Su lectura es s.t: [°C, minuto UTC, mínima, máxima]
  // En un día pasado da esa misma estación con lo que midió entonces, salvo que se pida la de ahora
  function estacion(c, ahora) {
    const datos = window.Acumulado.vivos(), lejos = e => km(c[1], c[2], e.la, e.lo);
    const s = (datos ? datos.estaciones : []).filter(e => e.t && Date.now() / 60000 - e.t[1] < MAX_HORAS * 60)
      .reduce((a, b) => !a || lejos(b) < lejos(a) ? b : a, null);
    if (!s || lejos(s) > MAX_KM) return null;
    return ahora || !window.Acumulado.pasado() ? s : window.Acumulado.datos().estaciones.find(e => e.c === s.c) || null;
  }

  // Lo que marcaba esa estación en un momento pasado (ms): su última lectura hasta ahí, de no más de MAX_HORAS antes. null si no hay
  function temperaturaEn(s, momento) {
    const i = Math.floor(momento / 3600000) - window.Acumulado.datos().desdeT;
    for (let k = i; k > i - MAX_HORAS; k--) { const t = (s.h || [])[k]; if (t !== null && t !== undefined) return t; }
    return null;
  }

  function pintar() {
    if (!P || !window.Acumulado.vivos()) return;
    const c = lugar(), s = estacion(c, true);
    // Sin estación cerca o sin dato reciente sale solo el nombre, y se completa cuando llega el dato
    let html = "<span>" + c[0] + "</span>", dato = "";
    if (s) {
      const [t, min, baja, alta] = s.t, g = n => n.toFixed(1);
      html = "<b>" + g(t) + " °C</b>" + html + (baja === null ? "" : '<small><i class="min">↓ ' + g(baja) + '°</i> <i class="max">↑ ' + g(alta) + "°</i></small>");
      dato = "Medida a las " + hora(min * 60000) + " en la estación " + s.n + " (" + s.d + ") de Senamhi." +
        (baja === null ? "" : " Hoy: mínima " + g(baja) + " °C y máxima " + g(alta) + " °C.");
    }
    el("clima").title = el("detalle").textContent = dato;
    el("clima").disabled = !dato;
    if (!dato) detalle(false);
    if (html === texto) return;
    texto = html;
    el("clima").hidden = false; el("clima").innerHTML = html;
  }

  // Al tocar la temperatura: de qué estación es y a qué hora se midió
  function detalle(abrir) { el("detalle").hidden = !abrir; el("clima").setAttribute("aria-expanded", abrir); }

  function reloj() {
    const f = new Date();
    el("reloj").innerHTML = "<b>" + hora(f) + "</b><small>" + f.toLocaleDateString("es-PE", { timeZone: PERU, weekday: "short", day: "numeric", month: "short" }) + "</small>";
    setTimeout(reloj, 60050 - Date.now() % 60000);          // solo al cambiar el minuto
  }

  const SOL = "M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM11 1h2v3h-2zM11 20h2v3h-2zM1 11h3v2H1zM20 11h3v2h-3zM3.500 4.900l1.400-1.400L7 5.600 5.600 7zM17 18.400l1.400-1.400 2.100 2.100-1.400 1.400zM17 5.600l2.100-2.100 1.400 1.400L18.400 7zM3.500 19.100 5.600 17 7 18.400l-2.100 2.100z";
  const LUNA = "M20.500 14.700A9 9 0 0 1 9.300 3.500a9 9 0 1 0 11.200 11.200z";
  function tema(claro, guardar) {
    document.documentElement.dataset.tema = claro ? "claro" : "oscuro";
    document.querySelector("meta[name=theme-color]").content = claro ? "#ffffff" : "#0b0f14";
    const b = el("btnTema");                                // muestra a qué modo cambia
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + (claro ? LUNA : SOL) + '"/></svg>';
    b.title = claro ? "Cambiar a modo oscuro" : "Cambiar a modo claro"; b.setAttribute("aria-label", b.title);
    if (guardar) try { localStorage.setItem("tema", claro ? "claro" : "oscuro"); } catch (e) { /* sin permiso: dura esta visita */ }
  }

  // ---------------------------------------------------------------- Elegir el radar
  // Cada radar es una dirección aparte: así se baja solo el elegido. "publicado: false" = solo se ve entrando a su dirección.
  // Al publicar uno, agregarlo también a la lista del primer <script> de index.html
  const RADARES = [
    { id: "piura", nombre: "Piura", zona: "Costa y sierra del norte", ruta: "/", publicado: true },
    { id: "ica", nombre: "Ica", zona: "Costa, de Cañete a Marcona", ruta: "/ica", publicado: true },
    { id: "lima", nombre: "Lima", zona: "Lima y Chosica, 60 km", ruta: "/lima", publicado: true, prueba: true }
  ];
  function prepararRadares() {
    const b = el("btnRadar"), lista = el("listaRadar"), a = RADARES.filter(r => r.publicado || r.id === RADAR.id);
    if (a.length < 2) return;
    b.querySelector("span").textContent = RADAR.nombre;
    b.setAttribute("aria-label", "Radar de " + RADAR.nombre + ". Cambiar de radar");
    lista.innerHTML = a.map(r => '<a href="' + r.ruta + '" data-id="' + r.id + '"' + (r.id === RADAR.id ? ' aria-current="page"' : "") + "><b>" + r.nombre + "</b>" + (r.prueba ? "<em>en prueba</em>" : "") + "<small>" + r.zona + "</small></a>").join("");
    const abrir = si => { lista.hidden = !si; b.setAttribute("aria-expanded", si); };
    b.onclick = () => abrir(lista.hidden);
    lista.onclick = ev => {                                   // la próxima vez, lluvia.pe abre el último que se eligió
      const q = ev.target.closest("a");
      if (q) { try { localStorage.setItem("radar", q.dataset.id); } catch (e) { /* sin permiso: no se recuerda */ } abrir(false); }
    };
    document.addEventListener("pointerdown", e => { if (!e.target.closest("#marcaRadar")) abrir(false); });
    document.addEventListener("keydown", e => { if (e.key === "Escape" && !lista.hidden) { abrir(false); b.focus(); } });
    b.hidden = false;
    document.querySelector("header").classList.add("conRadar");
  }

  function iniciar(compartido) {
    P = compartido;
    prepararRadares();
    const esClaro = () => document.documentElement.dataset.tema === "claro";
    tema(esClaro());
    el("btnTema").onclick = () => tema(!esClaro(), true);
    el("clima").onclick = () => detalle(el("detalle").hidden);
    document.addEventListener("pointerdown", e => { if (!e.target.closest("#clima, #detalle")) detalle(false); });
    document.addEventListener("keydown", e => { if (e.key === "Escape") detalle(false); });
    reloj();
    P.A.map.on("moveend", pintar);
  }
  // Se llama con cada cuadro: solo hace algo si llegaron datos nuevos
  function revisar() { const d = window.Acumulado.vivos(); if (d !== visto) { visto = d; pintar(); } }
  return { iniciar, revisar, hora, lugar, estacion, temperaturaEn };
})();
