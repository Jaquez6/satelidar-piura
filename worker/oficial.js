// Total oficial del día (7 a. m. a 7 a. m.): lectura manual de las estaciones convencionales de Senamhi.
// Sale por la mañana en el visor "Monitoreo meteorológico" de observatorio.senamhi.gob.pe. Una sola consulta
// trae todas las estaciones. Es el servicio que usa esa web: si cambia o falla, la página sigue con las automáticas.
const SERVICIO = "https://servicios.senamhi.gob.pe/api/meteorology/observations?variable=PREC&date=";
const CERCA_KM = 0.5, DIAS = 4, MAX_MM = 800;

// previo: { hora en que cierra el día: { código de la automática: mm } }. La hora va en horas desde 1970 (UTC).
// Devuelve lo mismo, con el último día cerrado si ya se publicó. Nunca lanza errores.
export async function traerOficial(previo, estaciones, ahora, agente) {
  const oficial = { ...previo };
  const hora = Math.floor(ahora / 3600000), cierre = Math.floor((hora - 12) / 24) * 24 + 12;   // últimas 7 a. m. (12 UTC)
  for (const h of Object.keys(oficial)) if (cierre - h >= DIAS * 24) delete oficial[h];
  // Se llama cada 5 minutos. De 7 a. m. a mediodía, que es cuando sale y se completa, consulta cada 10; después, una vez por hora:
  // hasta las 6 p. m. si ya está, por si corrigen algo, y sin parar si todavía falta
  const pasadas = hora - cierre, turno = Math.floor(ahora / 300000) % 12;
  if (pasadas < 5 ? turno % 2 : turno !== 10 || (oficial[cierre] && pasadas > 11)) return oficial;
  try {
    const fecha = new Date((cierre - 24) * 3600000).toISOString().slice(0, 10);
    const r = await fetch(SERVICIO + fecha, { headers: { "User-Agent": agente }, signal: AbortSignal.timeout(20000) });
    if (r.status === 404) { console.log("Total oficial del " + fecha + ": aún no publicado."); return oficial; }
    if (!r.ok) throw new Error("HTTP " + r.status);
    const datos = (await r.json()).data;
    if (!datos || datos.date !== fecha) throw new Error("respuesta de otra fecha");
    const manuales = datos.stations.filter(s => s.stationType === "CONVENTIONAL" && s.value >= 0 && s.value <= MAX_MM && s.value !== null);
    const dia = {};
    for (const [codigo, , , , la, lo] of estaciones) {
      const cerca = manuales.map(s => [Math.hypot(s.latitude - la, s.longitude - lo) * 111, s.value])
        .filter(x => x[0] <= CERCA_KM).sort((a, b) => a[0] - b[0])[0];
      if (cerca) dia[codigo] = cerca[1];
    }
    if (Object.keys(dia).length) oficial[cierre] = dia;
    console.log("Total oficial del " + fecha + ": " + Object.keys(dia).length + " estaciones.");
  } catch (e) { console.log("Sin total oficial por ahora: " + e.message); }
  return oficial;
}
