// Comandos de la app (sección 4.1 y Adenda C1). Llegan cifrados; aquí se valida su forma con reglas estrictas:
// números finitos ≥ 0, cadenas ≤ 80 caracteres, ≤ 200 aparatos, marcas de tiempo con formato exacto.
import { createRequire } from "node:module";
import { lecturaValida } from "./almacen.mjs";
const Engine = createRequire(import.meta.url)("../../docs/engine.js");

export const MAX_APARATOS = 200;
export const MAX_LECTURAS = 20000;
const MAX_CADENA = 80;

const esObjeto = (x) => !!x && typeof x === "object" && !Array.isArray(x);
const numero = (x, max = 1e9) => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= max;
const cadena = (x, min = 0) => typeof x === "string" && x.length >= min && x.length <= MAX_CADENA && !/[\u0000-\u001f\u007f]/.test(x);

export function configPorDefecto() {
  return Object.assign({}, Engine.CONFIG_DEFECTO, { avisosConCifras: true, avisosPorCorreo: true });
}

// Devuelve la configuración normalizada (solo claves conocidas; las que falten toman su valor por defecto) o null.
export function validarConfig(x) {
  if (!esObjeto(x)) return null;
  const c = configPorDefecto();
  if (x.tarifa !== undefined) { if (!numero(x.tarifa, 1e6)) return null; c.tarifa = x.tarifa; }
  for (const k of ["limiteDiarioKwh", "presupuestoMensual"]) {
    if (x[k] !== undefined) { if (x[k] !== null && !numero(x[k])) return null; c[k] = x[k]; }
  }
  if (x.diasAvisoSaldo !== undefined) { if (!numero(x.diasAvisoSaldo, 366)) return null; c.diasAvisoSaldo = x.diasAvisoSaldo; }
  for (const k of ["avisosConCifras", "avisosPorCorreo"]) {
    if (x[k] !== undefined) { if (typeof x[k] !== "boolean") return null; c[k] = x[k]; }
  }
  return c;
}

export function validarAparatos(lista) {
  if (!Array.isArray(lista) || lista.length > MAX_APARATOS) return null;
  const salida = [];
  for (const a of lista) {
    if (!esObjeto(a)) return null;
    if (!(cadena(a.id, 1) || numero(a.id))) return null;
    if (!cadena(a.nombre, 1)) return null;
    if (!numero(a.watts, 1e6) || !numero(a.horas, 24) || !numero(a.cantidad, 10000)) return null;
    if (!(a.zona == null || cadena(a.zona))) return null;
    if (!(a.uso == null || Engine.USOS.includes(a.uso))) return null;
    if (!(a.creado == null || numero(a.creado, 1e16) || cadena(a.creado))) return null;
    salida.push({
      id: a.id, nombre: a.nombre, watts: a.watts, horas: a.horas, cantidad: a.cantidad,
      zona: a.zona == null ? null : a.zona, uso: a.uso == null ? null : a.uso, creado: a.creado == null ? null : a.creado
    });
  }
  return salida;
}

export function validarLecturas(lista) {
  if (!Array.isArray(lista) || lista.length > MAX_LECTURAS) return null;
  const salida = [];
  for (const x of lista) {
    if (!esObjeto(x)) return null;
    const y = { ts: x.ts, lectura: x.lectura, corte: x.corte === undefined ? null : x.corte };
    if (!lecturaValida(y)) return null;
    salida.push(y);
  }
  return salida;
}

// Devuelve { tipo, rev, ... } ya validado, o null si no cumple el esquema.
export function validarComando(c) {
  if (!esObjeto(c) || c.v !== 1) return null;
  if (typeof c.rev !== "number" || !Number.isFinite(c.rev) || c.rev <= 0 || c.rev > 1e16) return null;
  const d = c.datos;
  switch (c.tipo) {
    case "config": {
      const config = esObjeto(d) ? validarConfig(d.config) : null;
      return config ? { tipo: "config", rev: c.rev, config } : null;
    }
    case "aparatos": {
      const aparatos = esObjeto(d) ? validarAparatos(d.aparatos) : null;
      return aparatos ? { tipo: "aparatos", rev: c.rev, aparatos } : null;
    }
    case "lecturas": {
      const lecturas = esObjeto(d) ? validarLecturas(d.lecturas) : null;
      return lecturas ? { tipo: "lecturas", rev: c.rev, lecturas } : null;
    }
    case "prueba":
      return { tipo: "prueba", rev: c.rev };
    default:
      return null;
  }
}
