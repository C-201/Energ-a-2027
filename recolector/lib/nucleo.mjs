// Piezas comunes del recolector y del vigilante: entorno, apertura de la carpeta de datos y forma del estado.
import { promises as fs } from "node:fs";
import { createRequire } from "node:module";
import { derivarClaves } from "./cripto.mjs";
import { Almacen, ErrorAlmacen, prepararSal, limpiarTemporales, lecturaValida } from "./almacen.mjs";
import { configPorDefecto, validarConfig, validarAparatos } from "./comandos.mjs";
import { ocultar } from "./registro.mjs";
import { esFechaValida, esTsValido } from "./tiempo.mjs";

export const Engine = createRequire(import.meta.url)("../../docs/engine.js");
export const VERSION = "2.0.0";

export function versionDeNodeValida() {
  return Number(process.versions.node.split(".")[0]) >= 20;
}

export function leerEntorno(entorno = process.env) {
  const clave = String(entorno.CLAVE_DATOS == null ? "" : entorno.CLAVE_DATOS).trim();
  const medidor = String(entorno.MEDIDOR == null ? "" : entorno.MEDIDOR).trim();
  ocultar(clave, entorno.CLAVE_DATOS, medidor, entorno.MEDIDOR);
  const lista = (texto, defecto) => {
    if (texto == null || String(texto).trim() === "") return defecto;
    const v = String(texto).split(",").map((x) => Number(x.trim()));
    return v.every((n) => Number.isFinite(n) && n >= 0) ? v : defecto;
  };
  return {
    clave,
    medidor,
    dir: (entorno.DIR_DATOS || "").trim() || "_datos",
    ntfyBase: (entorno.NTFY_BASE || "").trim() || "https://ntfy.sh",
    cepmBase: (entorno.CEPM_URL_BASE || "").trim() || "https://oficina.cepm.com.do/balance",
    // Solo para pruebas: esperas entre intentos y límite por intento, en milisegundos.
    esperasMs: lista(entorno.CEPM_ESPERAS_MS, [10000, 30000]).slice(0, 2),
    limiteMs: lista(entorno.CEPM_LIMITE_MS, [30000])[0] || 30000
  };
}

export function estadoPorDefecto() {
  return {
    v: 1,
    ultima: null,
    enviados: { fecha: null, codigos: [] },
    fallos: { ultimoAviso: null, ultimoCorreo: null, avisado: false },
    correo: { consumo: null, pendiente: null },
    recargaPendiente: null,
    comandos: { vistos: [] }
  };
}

const tsONulo = (x) => x === null || esTsValido(x);
const fechaONula = (x) => x === null || esFechaValida(x);

// Comprueba la forma del estado guardado y rellena lo que falte. Forma desconocida ⇒ ErrorAlmacen (no se pisa).
export function normalizarEstado(o) {
  const e = estadoPorDefecto();
  if (o == null) return e;
  const mal = () => new ErrorAlmacen("DANADO", "el archivo de estado tiene un formato desconocido; no se toca nada");
  const obj = (x) => !!x && typeof x === "object" && !Array.isArray(x);
  if (o.ultima != null) { if (!lecturaValida(o.ultima)) throw mal(); e.ultima = { ts: o.ultima.ts, lectura: o.ultima.lectura, corte: o.ultima.corte }; }
  if (o.enviados != null) {
    if (!obj(o.enviados) || !fechaONula(o.enviados.fecha ?? null) || !Array.isArray(o.enviados.codigos) || !o.enviados.codigos.every((c) => typeof c === "string" && c.length <= 60)) throw mal();
    e.enviados = { fecha: o.enviados.fecha ?? null, codigos: o.enviados.codigos.slice(0, 50) };
  }
  if (o.fallos != null) {
    if (!obj(o.fallos) || !tsONulo(o.fallos.ultimoAviso ?? null) || !tsONulo(o.fallos.ultimoCorreo ?? null)) throw mal();
    e.fallos = { ultimoAviso: o.fallos.ultimoAviso ?? null, ultimoCorreo: o.fallos.ultimoCorreo ?? null, avisado: o.fallos.avisado === true };
  }
  if (o.correo != null) {
    if (!obj(o.correo) || !fechaONula(o.correo.consumo ?? null) || !fechaONula(o.correo.pendiente ?? null)) throw mal();
    e.correo = { consumo: o.correo.consumo ?? null, pendiente: o.correo.pendiente ?? null };
  }
  if (o.recargaPendiente != null) {
    if (!obj(o.recargaPendiente) || typeof o.recargaPendiente.kwh !== "number" || !Number.isFinite(o.recargaPendiente.kwh)) throw mal();
    e.recargaPendiente = { kwh: o.recargaPendiente.kwh };
  }
  if (o.comandos != null) {
    if (!obj(o.comandos)) throw mal();
    const v = o.comandos.vistos;
    if (v != null) {
      if (!Array.isArray(v) || !v.every((h) => typeof h === "string" && /^[0-9a-f]{16}$/.test(h))) throw mal();
      e.comandos.vistos = v.slice(-300);
    }
  }
  return e;
}

// Abre la carpeta de datos: sal, claves, estado, configuración, aparatos y puntos. Lanza ErrorAlmacen si algo no se puede abrir.
export async function abrir(ent, { crearSal = true } = {}) {
  await fs.mkdir(ent.dir, { recursive: true });
  await limpiarTemporales(ent.dir);
  const { sal, creada } = await prepararSal(ent.dir, { crear: crearSal });
  if (!sal) return null;
  const claves = await derivarClaves(ent.clave, sal.sal, sal.iter);
  const canalAvisos = claves.canal("avisos");
  ocultar(canalAvisos, claves.canal("comandos"));
  const almacen = new Almacen(ent.dir, claves);
  const mal = (que) => new ErrorAlmacen("DANADO", "el archivo de " + que + " tiene un formato desconocido; no se toca nada");

  const estado = normalizarEstado(await almacen.leerCifrado("estado.enc"));

  const oc = await almacen.leerCifrado("config.enc");
  let cfg = { v: 1, rev: 0, config: configPorDefecto() };
  if (oc != null) {
    const config = validarConfig(oc.config);
    if (!config || typeof oc.rev !== "number" || !Number.isFinite(oc.rev)) throw mal("ajustes");
    cfg = { v: 1, rev: oc.rev, config };
  }

  const oa = await almacen.leerCifrado("aparatos.enc");
  let apa = { v: 1, rev: 0, aparatos: [] };
  if (oa != null) {
    const aparatos = validarAparatos(oa.aparatos);
    if (!aparatos || typeof oa.rev !== "number" || !Number.isFinite(oa.rev)) throw mal("aparatos");
    apa = { v: 1, rev: oa.rev, aparatos };
  }

  const op = await almacen.leerCifrado("puntos.enc");
  let puntos = [];
  if (op != null) {
    if (!Array.isArray(op.puntos) || !op.puntos.every(lecturaValida)) throw mal("puntos de control");
    puntos = op.puntos.map((x) => ({ ts: x.ts, lectura: x.lectura, corte: x.corte }));
  }
  return { claves, almacen, canalAvisos, salCreada: creada, estado, cfg, apa, puntos };
}
