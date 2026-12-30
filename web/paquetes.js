/* Trae los cuadros en paquetes por hora (los arma paquetes.py) en lugar de imagen por imagen.
   Si un paquete falla, usa la imagen suelta. Los pide a DATOS (ver index.html) y, si no responde, a la propia página. */
window.Paquetes = (function () {
  "use strict";
  const donde = new Map();        // imagen -> paquete que la trae
  const listas = new Map();       // imagen -> dirección local (blob)
  const cargas = new Map();       // paquete -> promesa
  // leidos: paquetes que ya se terminaron de leer, bien o mal. Lo que no trajeron se pide suelto: esperarlo dejaría trabado el Play
  const leidos = new Set(), sueltas = new Set(), tipos = new Set(["azul"]), adelantadas = new Set();
  let visto = null, fallas = 0;

  // Si un pedido falla se repite a los 3, 6 y 12 segundos, con un poco de azar para que no vuelvan todos juntos
  const ESPERAS = [3000, 3000, 6000];
  const esperar = i => new Promise(r => setTimeout(r, ESPERAS[i] * (1 + Math.random() * .2)));

  // Cuánto se espera: un paquete pesa unos 400 KB, y con mala señal demora
  const limiteDe = ruta => /\.bin$/.test(ruta) ? 60000 : /\.png$/.test(ruta) ? 40000 : 20000;

  // Pide un archivo de datos. Con tres fallas seguidas deja de intentar por DATOS hasta que se recargue la página.
  async function bajar(ruta, opciones) {
    const v = Red.vueltas, limite = limiteDe(ruta);
    if (window.DATOS) try {
      const r = await Red.pedir(DATOS + ruta, opciones, limite);
      // 404: no está; en la página tampoco estaría. 429: demasiados pedidos desde esta conexión; insistir por otro lado no ayuda
      if (r.ok || r.status === 404 || r.status === 429) { fallas = 0; return r; }
      throw new Error(r.status);
    } catch (e) {
      if (v !== Red.vueltas) throw e;                 // se cortó al volver a la página: no es culpa de DATOS
      if (++fallas >= 3) window.DATOS = "";
    }
    return Red.pedir(ruta, opciones, limite);
  }

  // Las horas ya guardadas (linea.js). Van aparte: si fallan, no cuentan para dejar de usar DATOS, y nunca se piden al Worker
  const ALMACEN = window.DATOS || "";
  async function viejo(ruta) {
    for (let i = 0; ; i++) {
      const r = await Red.pedir(ALMACEN + ruta, null, limiteDe(ruta)).catch(() => null);
      if (r && (r.ok || r.status === 404) || i === 1) { if (r) return r; throw new Error("sin conexión"); }
      await esperar(0);
    }
  }

  const horaDe = c => c.radar_utc.replace(/\D/g, "").slice(0, 10);
  const conTipo = (sat, t) => t === "azul" ? sat : sat.replace("_sat.png", "_sat_" + t + ".png");
  const tipoDe = u => /_sat_gris\.png$/.test(u) ? "gris" : /_sat_senamhi\.png$/.test(u) ? "senamhi" : "azul";

  function revisar() {            // vuelve a leer la lista cuando llegan datos nuevos
    if (window.CUADROS === visto) return;
    const antes = visto && new Set(visto.map(c => c.radar));
    visto = window.CUADROS || [];
    const q = window.PAQUETES || {}, nuevos = antes ? visto.filter(c => !c.paq && !antes.has(c.radar)) : [];
    const antesDonde = new Map(donde);
    donde.clear();
    visto.forEach(c => {
      const h = horaDe(c), de = t => c.paq ? c.paq[t] : q[t] && q[t][h], poner = (u, t) => { if (de(t) && !u.startsWith("data:")) donde.set(u, de(t)); };
      poner(c.radar, "azul");
      if (c.sat) ["azul", "gris", "senamhi"].forEach(t => poner(conTipo(c.sat, t), t));
    });
    // Con la página abierta llega un cuadro cada 5 minutos: pedirlo suelto pesa menos que todo el paquete
    if (nuevos.length <= 3) nuevos.forEach(c => { sueltas.add(c.radar); if (c.sat) ["azul", "gris", "senamhi"].forEach(t => sueltas.add(conTipo(c.sat, t))); });
    const vigentes = new Set(visto.flatMap(c => c.sat ? [c.radar, c.sat, conTipo(c.sat, "gris"), conTipo(c.sat, "senamhi")] : [c.radar]));
    // Lo que salió de la línea se suelta. Si ya nada usa su paquete también se olvida: al volver a ese día se pide otra vez entero
    const usados = new Set(donde.values());
    listas.forEach((dir, u) => {
      if (donde.has(u) || vigentes.has(u)) return;
      URL.revokeObjectURL(dir); listas.delete(u); sueltas.delete(u);
      const p = antesDonde.get(u);
      if (p && !usados.has(p)) { cargas.delete(p); leidos.delete(p); }
    });
  }

  function cargar(paq) {
    if (!cargas.has(paq)) cargas.set(paq, (async () => {
      try {
        let r = null;
        for (let i = 0; ; i++) {
          r = await (paq.includes("/pasado/") ? viejo : bajar)(paq).catch(() => null);
          if (r && (r.ok || r.status === 404) || i === ESPERAS.length) break;
          await esperar(i);
        }
        if (!r || !r.ok) throw new Error(r ? r.status : "sin conexión");
        const b = await r.arrayBuffer(), n = new DataView(b).getUint32(0, true);
        JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n))).forEach(([u, ini, largo]) => {
          if (!listas.has(u)) listas.set(u, URL.createObjectURL(new Blob([new Uint8Array(b, 4 + n + ini, largo)], { type: "image/webp" })));
        });
      } catch (e) { /* sus imágenes se piden sueltas */ }
      leidos.add(paq);
    })());
    return cargas.get(paq);
  }

  const falta = u => !listas.has(u) && !sueltas.has(u) && donde.has(u) && !leidos.has(donde.get(u)) ? donde.get(u) : null;

  // Una imagen sin paquete. De DATOS se baja como archivo local: si no, el navegador no dejaría exportar el video ni la imagen
  function suelta(url, usar) {
    if (!window.DATOS) return usar(url);
    if (!cargas.has(url)) cargas.set(url, (async () => {
      try {
        const r = await bajar(url);
        if (r.ok) listas.set(url, URL.createObjectURL(await r.blob()));
      } catch (e) { /* se usa la dirección normal */ }
      cargas.delete(url);
    })());
    cargas.get(url).then(() => usar(listas.get(url) || url));
  }

  // Dirección final de una imagen. Si ya está, responde al momento; si no, cuando llegue su paquete.
  function pedir(url, usar) {
    if (url.startsWith("data:")) return usar(url);      // un momento sin radar (juntar, en index.html): no hay nada que bajar
    revisar();
    tipos.add(tipoDe(url));
    const p = falta(url);
    if (p) cargar(p).then(() => listas.has(url) ? usar(listas.get(url)) : suelta(url, usar)); else if (listas.has(url)) usar(listas.get(url)); else suelta(url, usar);
  }
  function poner(capa, url) {     // para las capas del mapa: ignora lo que llega tarde
    capa.pedida = url;
    pedir(url, u => { if (capa.pedida === url && capa._url !== u) capa.setUrl(u); });
  }
  // ¿Se puede mostrar este cuadro ya? De paso adelanta los demás de la línea, para la animación.
  function listo(c) {
    revisar();
    if (!c) return true;
    const de = x => [x.radar].concat(x.sat ? [...tipos].map(t => conTipo(x.sat, t)) : []);
    const linea = window.EN_LINEA || visto, i = Math.max(0, linea.indexOf(c));
    linea.slice(i).concat(linea.slice(0, i)).forEach(x => de(x).forEach(u => { const p = falta(u); if (p) cargar(p); }));
    linea.forEach(x => { if (x.udep && !adelantadas.has(x.radar)) { adelantadas.add(x.radar); pedir(x.radar, () => {}); } });      // van sueltas y pesan poco
    const si = !de(c).some(falta);
    document.getElementById("btnPlay").classList.toggle("cargando", !si);
    return si;
  }
  return { pedir, poner, listo, bajar, viejo, ESPERAS };
})();
