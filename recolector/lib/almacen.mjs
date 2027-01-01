// Archivos de la rama `datos` (sección 1 y 3). El recolector no hace git: solo lee y escribe en DIR_DATOS.
// Toda escritura va a un archivo temporal y luego se renombra: una corrida que muere a medias no deja archivos a medio escribir.
// Un archivo cifrado que no se puede abrir NUNCA se sobrescribe: se informa como fallo.
import { promises as fs } from "node:fs";
import path from "node:path";
import { cifrar, descifrar, nuevaSal, salValida } from "./cripto.mjs";
import { esFechaValida, esTsValido } from "./tiempo.mjs";

export class ErrorAlmacen extends Error {
  // `motivo` es una frase fija y segura para el registro público.
  constructor(codigo, motivo) {
    super(motivo);
    this.name = "ErrorAlmacen";
    this.code = codigo; // "CLAVE" · "DANADO" · "SAL" · "DISCO"
    this.motivo = motivo;
  }
}

const RE_DIA = /^(\d{4}-\d{2}-\d{2})\.enc$/;
const SUFIJO_TMP = ".tmp";

async function existe(ruta) {
  try { await fs.access(ruta); return true; } catch (e) { return false; }
}

export async function escribirAtomico(ruta, texto) {
  await fs.mkdir(path.dirname(ruta), { recursive: true });
  const temporal = ruta + "." + process.pid + SUFIJO_TMP;
  try {
    const f = await fs.open(temporal, "w");
    try {
      await f.writeFile(texto, "utf8");
      await f.sync();
    } finally {
      await f.close();
    }
    await fs.rename(temporal, ruta);
  } catch (e) {
    try { await fs.unlink(temporal); } catch (e2) { /* nada */ }
    throw new ErrorAlmacen("DISCO", "no se pudo escribir en la carpeta de datos");
  }
}

export async function limpiarTemporales(dir) {
  for (const carpeta of [dir, path.join(dir, "dias")]) {
    let nombres = [];
    try { nombres = await fs.readdir(carpeta); } catch (e) { continue; }
    for (const n of nombres) {
      if (n.endsWith(SUFIJO_TMP)) { try { await fs.unlink(path.join(carpeta, n)); } catch (e) { /* nada */ } }
    }
  }
}

async function hayCifrados(dir) {
  for (const carpeta of [dir, path.join(dir, "dias")]) {
    let nombres = [];
    try { nombres = await fs.readdir(carpeta); } catch (e) { continue; }
    if (nombres.some((n) => n.endsWith(".enc"))) return true;
  }
  return false;
}

// Lee sal.json. Si no existe y la carpeta no tiene datos cifrados, la crea (primera corrida).
// Si faltara habiendo datos, o estuviera dañada, NO se crea otra: una sal nueva dejaría ilegible todo lo guardado.
export async function prepararSal(dir, { crear = true } = {}) {
  const ruta = path.join(dir, "sal.json");
  let texto = null;
  try { texto = await fs.readFile(ruta, "utf8"); } catch (e) {
    if (!e || e.code !== "ENOENT") throw new ErrorAlmacen("DISCO", "no se pudo leer sal.json");
  }
  if (texto != null) {
    let sal = null;
    try { sal = JSON.parse(texto); } catch (e) { /* abajo */ }
    if (!salValida(sal)) throw new ErrorAlmacen("SAL", "sal.json está dañado; no se toca nada");
    return { sal: { v: 1, sal: sal.sal, iter: sal.iter }, creada: false };
  }
  if (await hayCifrados(dir)) throw new ErrorAlmacen("SAL", "falta sal.json pero hay datos guardados; no se toca nada");
  if (!crear) return { sal: null, creada: false };
  const nueva = nuevaSal();
  await escribirAtomico(ruta, JSON.stringify(nueva) + "\n");
  return { sal: nueva, creada: true };
}

export function lecturaValida(x) {
  return !!x && typeof x === "object" && esTsValido(x.ts) &&
    typeof x.lectura === "number" && Number.isFinite(x.lectura) && x.lectura >= 0 &&
    (x.corte === null || (typeof x.corte === "number" && Number.isFinite(x.corte) && x.corte >= 0));
}

export function ordenarLecturas(lista) {
  return lista.slice().sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
}

const soloLectura = (x) => ({ ts: x.ts, lectura: x.lectura, corte: x.corte == null ? null : x.corte });

export class Almacen {
  #claves;
  #leidos = new Map(); // nombre → JSON en claro de lo último leído o escrito (para no reescribir lo que no cambió)
  constructor(dir, claves) {
    this.dir = dir;
    this.#claves = claves;
    this.escritos = [];
  }

  ruta(nombre) {
    return path.join(this.dir, ...nombre.split("/"));
  }

  // null si el archivo no existe. ErrorAlmacen si existe y no se puede abrir.
  async leerCifrado(nombre) {
    let texto;
    try { texto = await fs.readFile(this.ruta(nombre), "utf8"); } catch (e) {
      if (e && e.code === "ENOENT") return null;
      throw new ErrorAlmacen("DISCO", "no se pudo leer un archivo de datos");
    }
    let objeto;
    try {
      objeto = descifrar(this.#claves, texto);
    } catch (e) {
      if (e && e.code === "CLAVE") throw new ErrorAlmacen("CLAVE", "la clave (secreto CLAVE_DATOS) no abre los datos guardados, o un archivo está dañado; no se toca nada");
      throw new ErrorAlmacen("DANADO", "un archivo de datos está dañado; no se toca nada");
    }
    if (!objeto || typeof objeto !== "object" || Array.isArray(objeto) || objeto.v !== 1) {
      throw new ErrorAlmacen("DANADO", "un archivo de datos tiene un formato desconocido; no se toca nada");
    }
    this.#leidos.set(nombre, JSON.stringify(objeto));
    return objeto;
  }

  // Escribe solo si el contenido cambió (cada reescritura es un archivo nuevo en el historial de git). Devuelve true si escribió.
  async escribirCifrado(nombre, objeto) {
    const claro = JSON.stringify(objeto);
    if (this.#leidos.get(nombre) === claro) return false;
    await escribirAtomico(this.ruta(nombre), cifrar(this.#claves, objeto) + "\n");
    this.#leidos.set(nombre, claro);
    this.escritos.push(nombre);
    return true;
  }

  async listarDias() {
    let nombres = [];
    try { nombres = await fs.readdir(path.join(this.dir, "dias")); } catch (e) {
      if (e && e.code === "ENOENT") return [];
      throw new ErrorAlmacen("DISCO", "no se pudo leer la carpeta de días");
    }
    const fechas = [];
    for (const n of nombres) {
      const m = RE_DIA.exec(n);
      if (m && esFechaValida(m[1])) fechas.push(m[1]);
    }
    return fechas.sort();
  }

  async leerDia(fecha) {
    const o = await this.leerCifrado("dias/" + fecha + ".enc");
    if (o == null) return [];
    if (o.fecha !== fecha || !Array.isArray(o.lecturas) || !o.lecturas.every((x) => lecturaValida(x) && x.ts.slice(0, 10) === fecha)) {
      throw new ErrorAlmacen("DANADO", "un archivo de día tiene un formato desconocido; no se toca nada");
    }
    return o.lecturas.map(soloLectura);
  }

  // Orden ascendente, ts únicos.
  async escribirDia(fecha, lecturas) {
    const porTs = new Map();
    for (const x of lecturas) if (!porTs.has(x.ts)) porTs.set(x.ts, soloLectura(x));
    return this.escribirCifrado("dias/" + fecha + ".enc", { v: 1, fecha, lecturas: ordenarLecturas(Array.from(porTs.values())) });
  }

  async leerLatido() {
    try {
      const o = JSON.parse(await fs.readFile(this.ruta("latido.json"), "utf8"));
      return o && typeof o === "object" ? o : null;
    } catch (e) {
      return null;
    }
  }
}

export async function escribirLatido(dir, latido) {
  await escribirAtomico(path.join(dir, "latido.json"), JSON.stringify(latido) + "\n");
}

export { existe };
