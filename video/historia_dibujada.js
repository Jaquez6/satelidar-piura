/* Escenas dibujadas de los videos: la lluvia en bidones de 20 litros por metro cuadrado, y el río en alerta. Van con escena.js, que pone el
   mapa. DIBUJO.pintar(x, escena, t, dura, datos): dibuja en 1080 × 1920 el segundo t de una escena que dura "dura".
   Escenas: calle (caen los bidones), suma (cuánto y desde cuándo), normal (comparación) y rio. Los bidones miden siempre lo mismo. */
window.DIBUJO = (() => {
  "use strict";
  const W = 1080, H = 1920, LETRA = "Roboto, system-ui, sans-serif";
  const lim = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), tr = (t, a, b) => lim((t - a) / (b - a)), suave = x => x * x * (3 - 2 * x);
  const rebote = x => x >= 1 ? 1 : 1 - Math.pow(1 - x, 3) * Math.cos(x * 4.4);
  const azar = s => () => { s = Math.sin(s * 91.7 + 3.1) * 43758.5; return s -= Math.floor(s); };
  let x = null;
  const G = (() => { const r = azar(.37); return Array.from({ length: 260 }, () => [r() * 1300 - 60, r(), 40 + r() * 110, 1.5 + r() * 2.5, .35 + r() * .65, 1.1 + r() * .7]); })();
  const O = (() => { const r = azar(.71); return Array.from({ length: 34 }, () => [r() * 1080, r(), r() * 3, .8 + r() * .8]); })();

  function cielo(a, b) { const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, a); g.addColorStop(1, b); x.fillStyle = g; x.fillRect(0, 0, W, H); }
  function caja(a, b, w, h, c, r) { x.beginPath(); if (r) x.roundRect(a, b, w, h, r); else x.rect(a, b, w, h); x.fillStyle = c; x.fill(); }
  function lluvia(t, n, fuerza, hasta) {
    x.save(); x.lineCap = "round"; x.strokeStyle = "#bfe0ff";
    for (let i = 0; i < n; i++) {
      const [gx, gy, l, an, op, v] = G[i], y = ((gy + t * v) % 1) * (hasta + 260) - 200, px = gx - (y + 200) * .2 + 120;
      x.globalAlpha = op * fuerza; x.lineWidth = an; x.beginPath(); x.moveTo(px, y); x.lineTo(px - l * .2, Math.min(hasta, y + l)); x.stroke();
    }
    x.restore();
  }
  // Ondas donde cae cada gota: el agua se siente viva
  function charco(t, y, color) {
    x.save(); x.strokeStyle = color; x.lineWidth = 3;
    O.forEach(([ox, oy, fase, vel]) => { const f = (t * vel + fase) % 1, py = y + 24 + oy * (H - y - 60), e = .5 + (py - y) / (H - y); x.globalAlpha = (1 - f) * .5; x.beginPath(); x.ellipse(ox, py, f * 62 * e, f * 15 * e, 0, 0, 7); x.stroke(); });
    x.restore();
  }
  function casa(a, y, w, h, c, luz, t) {
    caja(a, y - h, w, h, c); caja(a - 10, y - h - 14, w + 20, 20, "#0c1622");
    if (luz) { const g = x.createRadialGradient(a + w * .29, y - h * .55, 6, a + w * .29, y - h * .55, w * .62), b = .26 + .03 * Math.sin(t * 5 + a); g.addColorStop(0, "rgba(255,200,97," + b + ")"); g.addColorStop(1, "rgba(255,200,97,0)"); x.fillStyle = g; x.fillRect(a - w, y - h * 1.4, w * 3, h * 1.8); }
    caja(a + w * .16, y - h * .68, w * .26, h * .26, luz || "#13202f", 4); caja(a + w * .58, y - h * .62, w * .26, h * .62, "#101b28", 4);
  }
  function calle(t) {
    const y = 1330;
    casa(-40, y, 300, 330, "#1c2c40", "#ffc861", t); casa(250, y, 250, 400, "#223650", 0, t); casa(500, y, 300, 300, "#1a2a3e", "#ffc861", t); casa(790, y, 330, 370, "#20334b", 0, t);
    x.strokeStyle = "#0b1420"; x.lineWidth = 14; x.beginPath(); x.moveTo(640, y + 6); x.lineTo(640, y - 560); x.moveTo(560, y - 520); x.lineTo(720, y - 520); x.stroke();
    const m = Math.sin(t * 1.7) * 9; x.lineWidth = 5; x.beginPath(); x.moveTo(-20, y - 470); x.quadraticCurveTo(320, y - 385 + m, 640, y - 515); x.quadraticCurveTo(880, y - 400 - m, 1100, y - 440); x.stroke();
    caja(0, y, W, H - y, "#16283b"); charco(t, y, "#8fc4ee");
  }
  // Bidón de 20 litros. (cx, y): centro de la base. lleno: 0 a 1. El agua se mece
  const FORMA = new Path2D("M-92 0Q-100 0-100-14V-208Q-100-238-70-250L-44-262Q-30-268-30-284V-312H30V-284Q30-268 44-262L70-250Q100-238 100-208V-14Q100 0 92 0Z");
  const E = 1.02;
  function bidon(cx, y, lleno, t, alfa = 1) {
    x.save(); x.globalAlpha *= alfa; x.translate(cx, y); x.scale(E, E);
    x.fillStyle = "rgba(0,0,0,.4)"; x.beginPath(); x.ellipse(0, 6, 112, 15, 0, 0, 7); x.fill();
    x.fillStyle = "rgba(143,200,242,.16)"; x.fill(FORMA);
    x.save(); x.clip(FORMA);
    if (lleno > 0) {
      const h = -250 * lleno, a = 3 + 5 * (lleno < .97 ? 1 : .3), onda = p => h + Math.sin(p / 34 + t * 5 + cx) * a;
      x.beginPath(); x.moveTo(-110, 20); for (let p = -110; p <= 110; p += 10) x.lineTo(p, onda(p)); x.lineTo(110, 20); x.closePath(); x.fillStyle = "#2b9bf0"; x.fill();
      x.beginPath(); for (let p = -110; p <= 110; p += 10) x.lineTo(p, onda(p)); x.lineWidth = 9; x.strokeStyle = "#a5dbff"; x.stroke();
    }
    x.fillStyle = "rgba(255,255,255,.12)"; x.fillRect(34, -320, 40, 330); x.restore();
    x.lineWidth = 6; x.strokeStyle = "#bfe3ff"; x.stroke(FORMA);
    x.lineWidth = 4; x.globalAlpha *= .55; x.beginPath(); [-70, -135, -200].forEach(q => { x.moveTo(-98, q); x.lineTo(98, q); }); x.stroke(); x.globalAlpha /= .55;
    caja(-36, -336, 72, 28, "#e8f4ff", 7); x.restore();
  }
  // Título: [[texto, color], …], una línea cada uno. Entra subiendo
  let sale = 1;                                             // los textos se van antes de cambiar de escena: así no se cruzan con los siguientes
  function titulo(lineas, y, cuerpo, a) {
    a *= sale; if (a <= 0) return;
    x.save(); x.globalAlpha *= a; x.textAlign = "center"; x.textBaseline = "middle"; x.shadowColor = "rgba(0,0,0,.65)"; x.shadowBlur = 24; x.shadowOffsetY = 4;
    let n = cuerpo; x.font = "700 " + n + "px " + LETRA; const ancho = Math.max(...lineas.map(l => x.measureText(l[0]).width)); if (ancho > 960) { n *= 960 / ancho; x.font = "700 " + n + "px " + LETRA; }
    lineas.forEach(([s, c], i) => { x.fillStyle = c || "#fff"; x.fillText(s, W / 2, y + i * n * 1.18 + (1 - a) * 24); }); x.restore();
  }
  const letra = (s, cx, y, n, c, a = 1) => { x.save(); x.globalAlpha *= a; x.font = "700 " + n + "px " + LETRA; x.textAlign = "center"; x.textBaseline = "middle"; x.fillStyle = c; x.fillText(s, cx, y); x.restore(); };
  const AMARILLO = "#ffd21f", PUESTOS = [210, 430, 650, 870];

  const escenas = {
    // Los bidones caen uno por uno y se llenan con la lluvia
    calle(t, dura, d) {
      cielo("#0a1524", "#23384f"); const rayo = Math.max(0, 1 - Math.abs(t - .22) * 7) * .5 + Math.max(0, 1 - Math.abs(t - .42) * 9) * .3; if (rayo) { x.fillStyle = "rgba(190,215,255," + rayo + ")"; x.fillRect(0, 0, W, 1330); }
      lluvia(t, 130, .4, 1330); calle(t);
      PUESTOS.forEach((cx, i) => { const e = tr(t, .15 + i * .32, .75 + i * .32); if (e > 0) bidon(cx, 1560 - (1 - rebote(e)) * 420, lim(d.bidones - i) * .985 * suave(tr(t, .6 + i * .32, dura * .72 + i * .12)), t, lim(e * 4)); });
      lluvia(t + 3, 110, .7, 1920);
      titulo([[d.texto[0]], [d.texto[1], AMARILLO]], 385, 74, suave(tr(t, 0, .3)));
    },
    suma(t, dura, d) {
      cielo("#0a1524", "#23384f"); lluvia(t, 130, .4, 1330); calle(t); PUESTOS.forEach((cx, i) => bidon(cx, 1560, lim(d.bidones - i) * .985, t)); lluvia(t + 3, 110, .7, 1920);
      titulo([[d.texto[0]], [d.texto[1], AMARILLO]], 385, 74, suave(tr(t, .05, .35)));
      if (d.mm) titulo([[d.mm, "#6cc6ff"]], 690, 190, suave(tr(t, .15, .5)));
    },
    normal(t, dura, d) {
      cielo("#0c1826", "#1a2c40"); caja(0, 1420, W, 500, "#0f1c2a");
      const pasa = suave(tr(t, 0, .9));                      // los cuatro se juntan a un lado y dejan sitio al de un mes normal
      PUESTOS.forEach((cx, i) => bidon(cx + (640 + (i % 2) * 225 - cx) * pasa, 1560 + (1400 - (i > 1 ? 350 : 0) - 1560) * pasa, lim(d.bidones - i) * .985, t));
      bidon(270, 1400, d.normal * suave(tr(t, 1.1, Math.max(1.9, dura * .7))), t, suave(tr(t, .7, 1.1)));
      const a = suave(tr(t, 1, 1.4)); d.izquierda.forEach((s, i) => letra(s, 270, 1492 + i * 54, 44, "#fff", a)); d.derecha.forEach((s, i) => letra(s, 752, 1492 + i * 54, 44, AMARILLO, a));
      if (d.cifras) { letra(d.cifras[0], 270, 1000, 76, "#6cc6ff", a); letra(d.cifras[1], 752, 650, 100, "#6cc6ff", a); }
      titulo([[d.texto[0]], [d.texto[1], AMARILLO]], 385, 74, suave(tr(t, .1, .4)));
    },
    // El puente visto desde el río. El agua sube por la regla del pilar según el caudal medido hora a hora (d.serie: [[cuándo, m³/s], …]) y la
    // regla lleva los umbrales oficiales (d.umbrales). Nunca tapa el puente: no se dibuja un desastre, se avisa
    rio(t, dura, d) {
      const S = d.serie, U = d.umbrales, C = ["#ffd21f", "#ff8a1a", "#ff2b2b"], f = suave(tr(t, .25, d.sube)) * (S.length - 1), k = Math.min(S.length - 2, Math.floor(f)), q = S[k][1] + (S[k + 1][1] - S[k][1]) * (f - k);
      const Y = v => 1500 - (v - U[0]) * .21, n = Y(q) + Math.sin(t * 2.6) * 3, cota = 1500;
      cielo("#0a1522", "#2a3d50"); lluvia(t, 90, .35, 1200);
      // La otra orilla: casas con luz y árboles
      caja(0, 1150, W, 200, "#0f1b27");
      [[0, 120, 90], [130, 150, 130], [300, 110, 80], [640, 140, 110], [800, 100, 75], [920, 170, 125]].forEach(([a, w, h], i) => { caja(a, 1160 - h, w, h, i % 2 ? "#16242f" : "#1b2b39"); [0, 1].forEach(m => { if ((i + m) % 3) caja(a + 20 + m * w * .42, 1160 - h + 26, 22, 26, "#ffc861", 2); }); });
      [[270, 62], [455, 80], [590, 70], [770, 58]].forEach(([a, r]) => { caja(a - 5, 1100, 10, 70, "#0c1711"); x.fillStyle = "#16301f"; [[0, 0, 1], [-.7, .35, .75], [.7, .3, .8]].forEach(([dx, dy, e]) => { x.beginPath(); x.arc(a + dx * r, 1085 + dy * r, r * .72 * e, 0, 7); x.fill(); }); });
      // Agua de fondo, más clara y quieta por la distancia
      const lejos = x.createLinearGradient(0, n - 95, 0, n); lejos.addColorStop(0, "#8a6446"); lejos.addColorStop(1, "#7a5539"); x.fillStyle = lejos; x.fillRect(0, n - 95, W, 100);
      x.strokeStyle = "rgba(255,226,190,.22)"; x.lineWidth = 3; for (let i = 0; i < 26; i++) { const px = (G[i][0] * 1.1 + t * 26 * (1 + G[i][1])) % 1180 - 50, py = n - 88 + G[i][1] * 80; x.beginPath(); x.moveTo(px, py); x.lineTo(px + 40 + G[i][2] * .4, py); x.stroke(); }
      // El puente: tablero, viga, baranda, postes de luz y pilares
      const pilar = (cx, w) => { const g = x.createLinearGradient(cx - w / 2, 0, cx + w / 2, 0); g.addColorStop(0, "#aeb8c1"); g.addColorStop(.55, "#8b96a1"); g.addColorStop(1, "#5d6873"); x.fillStyle = g; x.fillRect(cx - w / 2, 1090, w, cota + 60 - 1090); x.beginPath(); x.moveTo(cx - w, 1090); x.lineTo(cx + w, 1090); x.lineTo(cx + w / 2, 1140); x.lineTo(cx - w / 2, 1140); x.closePath(); x.fillStyle = "#8b96a1"; x.fill(); };
      pilar(110, 96); pilar(540, 150); pilar(970, 96);
      caja(0, 1040, W, 56, "#6f7b87"); caja(0, 1086, W, 12, "#48535e"); caja(0, 1016, W, 26, "#c3ccd4");
      caja(0, 952, W, 12, "#d5dce2"); caja(0, 984, W, 8, "#a9b4be"); for (let a = 12; a < W; a += 44) caja(a, 952, 8, 66, "#c3ccd4");
      [250, 830].forEach(a => { caja(a - 5, 800, 10, 218, "#8b96a1"); caja(a - 62, 796, 124, 9, "#8b96a1"); [-58, 58].forEach(m => { const g = x.createRadialGradient(a + m, 812, 4, a + m, 812, 120); g.addColorStop(0, "rgba(255,221,150,.75)"); g.addColorStop(1, "rgba(255,221,150,0)"); x.fillStyle = g; x.fillRect(a + m - 120, 692, 240, 240); caja(a + m - 20, 804, 40, 11, "#fff0c4", 4); }); });
      // La regla: amarillo, naranja y rojo
      const rx = 494, rw = 92, techo = 1165; caja(rx - 6, techo - 6, rw + 12, cota + 60 - techo, "#fff", 4);
      [[cota + 54, Y(U[0]), "#5fc3ff"], [Y(U[0]), Y(U[1]), C[0]], [Y(U[1]), Y(U[2]), C[1]], [Y(U[2]), techo, C[2]]].forEach(([a, b, c]) => caja(rx, b, rw, a - b, c));
      for (let v = 600; Y(v) > techo + 8; v += 100) caja(rx, Y(v) - 2, v % 500 ? 26 : 46, 4, "rgba(0,0,0,.6)");
      // Agua de adelante: viene hacia quien mira, cada vez más grande y rápida
      const cerca = x.createLinearGradient(0, n, 0, H); cerca.addColorStop(0, "#83593a"); cerca.addColorStop(.35, "#6a452c"); cerca.addColorStop(1, "#2e1d14");
      const onda = p => n + Math.sin(p / 60 + t * 3.1) * 5 + Math.sin(p / 23 - t * 4.3) * 2.5; x.beginPath(); x.moveTo(0, H); for (let p = 0; p <= W; p += 12) x.lineTo(p, onda(p)); x.lineTo(W, H); x.closePath(); x.fillStyle = cerca; x.fill();
      x.save(); x.lineCap = "round"; for (let i = 0; i < 110; i++) { const e = (G[i][1] + t * (.16 + .08 * G[i][4])) % 1, z = e * e, py = n + 14 + z * (H - n), px = 540 + (G[i][0] - 540) * (.75 + z * 1.5), l = (26 + G[i][2] * .5) * (.5 + z * 2.4); x.globalAlpha = Math.min(1, e * 5) * (1 - e * .5) * .5; x.strokeStyle = i % 3 ? "#c79a70" : "#3b2417"; x.lineWidth = 2.5 + z * 9; x.beginPath(); x.moveTo(px - l, py); x.quadraticCurveTo(px, py + 8 + z * 26, px + l, py); x.stroke(); } x.restore();
      // Espuma donde el agua golpea los pilares
      x.save(); x.strokeStyle = "#f3e3d0"; x.lineCap = "round"; [[110, 58], [540, 88], [970, 58]].forEach(([cx, r]) => { for (let i = 0; i < 4; i++) { const e = (t * .9 + i / 4) % 1; x.globalAlpha = (1 - e) * .8; x.lineWidth = 9 - e * 6; x.beginPath(); x.ellipse(cx, n + 6 + e * 46, r * (1 + e * .75), 13 + e * 22, 0, .15, Math.PI - .15); x.stroke(); } }); x.restore();
      // Los umbrales, a los lados de la regla
      const cartel = (v, i) => { const y = Y(v), s = String(v).replace(/(\d)(\d{3})$/, "$1 $2"); if (y > n - 16 && i < 2) return; x.save(); x.strokeStyle = C[i]; x.lineWidth = 5; x.setLineDash([14, 10]); x.beginPath(); x.moveTo(rx + rw + 8, y); x.lineTo(700, y); x.stroke(); x.restore(); caja(700, y - 29, 236, 58, C[i], 10); letra(["Amarilla", "Naranja", "Roja"][i] + " · " + s, 818, y + 2, 31, i === 2 ? "#fff" : "#1a1000"); };
      U.forEach(cartel); lluvia(t + 3, 70, .5, H);
      // El caudal
      const dato = U.filter(u => S[Math.round(f)][1] >= u).length, cc = C[dato - 1] || "#fff", num = String(S[Math.round(f)][1]).replace(/(\d)(\d{3})$/, "$1 $2"), a = suave(tr(t, .15, .5)), paso = S[Math.round(f)][0];
      x.save(); x.globalAlpha *= a; x.textBaseline = "alphabetic"; x.textAlign = "left"; x.shadowColor = "rgba(0,0,0,.6)"; x.shadowBlur = 20; x.font = "700 150px " + LETRA; const w1 = x.measureText("1 900").width; x.font = "700 62px " + LETRA; const w2 = x.measureText("m³/s").width, x0 = (W - w1 - 24 - w2) / 2; x.fillStyle = "#fff"; x.fillText("m³/s", x0 + w1 + 24, 690); x.font = "700 150px " + LETRA; x.fillStyle = dato === 3 ? "#ff5a4d" : cc; x.fillText(num, x0, 690); x.restore();
      letra(d.lugar + "  ·  " + paso, W / 2, 742, 36, "#dfe7ee", a);
      const ve = suave(tr(t, d.cuando, d.cuando + .35));
      titulo([[d.texto[0]], [d.texto[1], "#ff6a55"]], 385, 74, suave(tr(t, .05, .35)) * (1 - ve));
      titulo([[d.consejo[0]], [d.consejo[1], AMARILLO]], 385, 62, suave(tr(t, d.cuando + .25, d.cuando + .6)));
    }
  };
  const logo = [...document.querySelectorAll("#marcaRadar svg path")].map(p => [new Path2D(p.getAttribute("d")), p.id === "gota" ? "#27a4f2" : "#fff"]);
  // El logo: chico, a la izquierda, en blanco y algo transparente. Se ve siempre y no compite con el mensaje. m: { ancho, x, y, alfa, color }
  function marca(c, m) {
    m = { ancho: 235, x: 120, y: 216, alfa: .62, color: false, ...m }; const e = m.ancho / 2615;
    c.save(); c.globalAlpha = m.alfa; c.translate(m.x, m.y); c.scale(e, e);
    logo.forEach(([p, col], i) => { c.fillStyle = m.color ? col : i === 0 ? "#cfd6dd" : i === 1 ? "#5b6670" : "#fff"; c.fill(p, "evenodd"); }); c.restore();
  }
  function pintar(ctx, escena, t, dura, d) {
    x = ctx; x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.filter = "none"; sale = d.queda ? 1 : 1 - suave(tr(t, dura - .3, dura)); escenas[escena](t, dura, d);
    marca(x, d.marca);
    if (d.nota) letra(d.nota, W / 2, 1650, 32, "#b9c8d8"); if (d.fuente) letra(d.fuente, W / 2, 1700, 30, "#93a3b4"); x.restore();
  }
  return { pintar, marca };
})();
