// Hora: el runner de GitHub está en UTC; la República Dominicana usa UTC−4 todo el año (sin cambio de horario).
// Todo "hoy" y toda comparación de antigüedad se hace en hora local. Las lecturas de CEPM ya vienen en hora local.
export const DESFASE_LOCAL_MS = -4 * 3600000;

const dos = (n) => (n < 10 ? "0" : "") + n;

// Instante actual en milisegundos. AHORA (ISO UTC) solo existe para las pruebas.
export function ahoraMs(entorno = process.env) {
  const fijo = entorno.AHORA;
  if (fijo != null && String(fijo).trim() !== "") {
    const texto = String(fijo).trim();
    // Date.parse acepta casi cualquier cosa: aquí solo vale una fecha ISO completa con zona.
    const ms = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(texto) ? Date.parse(texto) : NaN;
    if (!Number.isFinite(ms)) throw new Error("AHORA no es una fecha ISO válida");
    return ms;
  }
  return Date.now();
}

// "AAAA-MM-DDTHH:MM" en hora local (UTC−4) para un instante dado.
export function tsLocal(ms) {
  const d = new Date(ms + DESFASE_LOCAL_MS);
  return d.getUTCFullYear() + "-" + dos(d.getUTCMonth() + 1) + "-" + dos(d.getUTCDate()) +
    "T" + dos(d.getUTCHours()) + ":" + dos(d.getUTCMinutes());
}

export function hoyLocal(ms) {
  return tsLocal(ms).slice(0, 10);
}

// Minutos transcurridos entre dos marcas locales "AAAA-MM-DDTHH:MM" (b − a).
export function minutosEntre(a, b) {
  return (msDeTs(b) - msDeTs(a)) / 60000;
}

// Una marca local tratada como si fuera UTC (igual que el motor): sirve para restar, no para convertir zonas.
export function msDeTs(ts) {
  return Date.UTC(Number(ts.slice(0, 4)), Number(ts.slice(5, 7)) - 1, Number(ts.slice(8, 10)),
    Number(ts.slice(11, 13)), Number(ts.slice(14, 16)));
}

const RE_TS = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const RE_FECHA = /^(\d{4})-(\d{2})-(\d{2})$/;

export function esFechaValida(fecha) {
  if (typeof fecha !== "string") return false;
  const m = RE_FECHA.exec(fecha);
  if (!m) return false;
  const a = Number(m[1]), me = Number(m[2]), d = Number(m[3]);
  if (a < 2000 || a > 2199 || me < 1 || me > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(a, me, 0)).getUTCDate();
}

export function esTsValido(ts) {
  if (typeof ts !== "string") return false;
  const m = RE_TS.exec(ts);
  if (!m) return false;
  return esFechaValida(ts.slice(0, 10)) && Number(m[4]) <= 23 && Number(m[5]) <= 59;
}
