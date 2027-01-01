// Utilidades compartidas por las pruebas. Todos los datos son INVENTADOS.
import { createRequire } from "node:module";
export const Engine = createRequire(import.meta.url)("../../docs/engine.js");

// Generador seudoaleatorio con semilla (mulberry32): las pruebas aleatorias son repetibles.
export function azar(semilla) {
  let a = semilla >>> 0;
  const f = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  f.entero = (min, max) => min + Math.floor(f() * (max - min + 1));
  f.elegir = (lista) => lista[Math.floor(f() * lista.length)];
  return f;
}

const dos = (n) => (n < 10 ? "0" : "") + n;
export function tsDeMs(ms) {
  const d = new Date(ms);
  return d.getUTCFullYear() + "-" + dos(d.getUTCMonth() + 1) + "-" + dos(d.getUTCDate()) + "T" + dos(d.getUTCHours()) + ":" + dos(d.getUTCMinutes());
}
export function msDeTs(ts) {
  return Date.UTC(+ts.slice(0, 4), +ts.slice(5, 7) - 1, +ts.slice(8, 10), +ts.slice(11, 13), +ts.slice(14, 16));
}
export const redondear = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

// Compara dos resultados de Engine.derivar en los campos que exige la especificación (tolerancia 1e-9).
export function diferenciaDerivar(a, b) {
  const cerca = (x, y) => (x == null || y == null ? x === y : Math.abs(x - y) <= 1e-9);
  const lec = (x, y) => (x == null || y == null ? x === y : x.ts === y.ts && cerca(x.lectura, y.lectura) && cerca(x.corte, y.corte));
  if (a.registros.length !== b.registros.length) return "registros: distinto número";
  for (let i = 0; i < a.registros.length; i++) {
    if (a.registros[i].fecha !== b.registros[i].fecha || !cerca(a.registros[i].kwh, b.registros[i].kwh)) return "registros[" + i + "]";
  }
  if (a.recargasKwh.length !== b.recargasKwh.length) return "recargasKwh: distinto número";
  for (let i = 0; i < a.recargasKwh.length; i++) {
    if (a.recargasKwh[i].fecha !== b.recargasKwh[i].fecha || !cerca(a.recargasKwh[i].kwh, b.recargasKwh[i].kwh)) return "recargasKwh[" + i + "]";
  }
  if ((a.hoyParcial == null) !== (b.hoyParcial == null)) return "hoyParcial";
  if (a.hoyParcial && (!cerca(a.hoyParcial.kwh, b.hoyParcial.kwh) || !cerca(a.hoyParcial.horas, b.hoyParcial.horas))) return "hoyParcial";
  if ((a.ritmo == null) !== (b.ritmo == null)) return "ritmo";
  if (a.ritmo && (!cerca(a.ritmo.kw, b.ritmo.kw) || !cerca(a.ritmo.horas, b.ritmo.horas))) return "ritmo";
  if (!cerca(a.balanceKwh, b.balanceKwh)) return "balanceKwh";
  if (!lec(a.ultima, b.ultima)) return "ultima";
  if (!lec(a.primera, b.primera)) return "primera";
  return null;
}
