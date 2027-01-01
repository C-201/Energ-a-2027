// Cifrado del recolector (sección 2 de la especificación), hecho con node:crypto.
// Es una implementación independiente de la de la app (docs/cripto.js, WebCrypto): ambas deben leerse entre sí.
//   Derivación: PBKDF2-HMAC-SHA256(frase.trim() en UTF-8, sal de 16 bytes, iter) → 64 bytes.
//               bytes 0–31 = clave AES-256-GCM; bytes 32–63 = secreto de los canales.
//   Sobre:      {"v":1,"iv":"<base64 de 12 bytes>","ct":"<base64 de cifrado||etiqueta de 16 bytes>"}; sin AAD.
//   Canal:      "cepm-" + hex(SHA-256(secreto || UTF8(nombre))).slice(0, 24)
import { pbkdf2, randomBytes, createCipheriv, createDecipheriv, createHash } from "node:crypto";
import { inspect } from "node:util";

export const ITER = 310000;
const ITER_MIN = 100000;
const ITER_MAX = 5000000;

export class ErrorCripto extends Error {
  constructor(codigo, mensaje) {
    super(mensaje);
    this.name = "ErrorCripto";
    this.code = codigo; // "CLAVE": no descifra · "FORMATO": no es un sobre válido
  }
}

const RE_B64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function deB64(texto) {
  if (typeof texto !== "string" || !RE_B64.test(texto)) throw new ErrorCripto("FORMATO", "base64 no válido");
  return Buffer.from(texto, "base64");
}

export function b64(bytes) {
  return Buffer.from(bytes).toString("base64");
}

export function nuevaSal() {
  return { v: 1, sal: b64(randomBytes(16)), iter: ITER };
}

export function salValida(x) {
  try {
    return !!x && typeof x === "object" && x.v === 1 && Number.isInteger(x.iter) && x.iter >= ITER_MIN && x.iter <= ITER_MAX &&
      deB64(x.sal).length === 16;
  } catch (e) {
    return false;
  }
}

// Las claves derivadas viven en un objeto que no se deja imprimir ni convertir a JSON por descuido.
class Claves {
  #aes;
  #secreto;
  constructor(aes, secreto) {
    this.#aes = aes;
    this.#secreto = secreto;
  }
  canal(nombre) {
    return "cepm-" + createHash("sha256").update(this.#secreto).update(Buffer.from(String(nombre), "utf8")).digest("hex").slice(0, 24);
  }
  cifrarBytes(claro) {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.#aes, iv);
    const ct = Buffer.concat([c.update(claro), c.final(), c.getAuthTag()]);
    return { iv, ct };
  }
  descifrarBytes(iv, ct) {
    const d = createDecipheriv("aes-256-gcm", this.#aes, iv, { authTagLength: 16 });
    d.setAuthTag(ct.subarray(ct.length - 16));
    return Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  }
  toJSON() { return "[claves]"; }
  toString() { return "[claves]"; }
  [inspect.custom]() { return "[claves]"; }
}

export function derivarClaves(frase, salB64, iter = ITER) {
  return new Promise((resolver, rechazar) => {
    const texto = String(frase == null ? "" : frase).trim();
    if (!texto) return rechazar(new ErrorCripto("FORMATO", "la clave está vacía"));
    let sal;
    try { sal = deB64(salB64); } catch (e) { return rechazar(e); }
    if (sal.length !== 16) return rechazar(new ErrorCripto("FORMATO", "la sal debe tener 16 bytes"));
    if (!Number.isInteger(iter) || iter < ITER_MIN || iter > ITER_MAX) return rechazar(new ErrorCripto("FORMATO", "iteraciones no válidas"));
    pbkdf2(Buffer.from(texto, "utf8"), sal, iter, 64, "sha256", (error, bits) => {
      if (error) return rechazar(new ErrorCripto("FORMATO", "no se pudo derivar la clave"));
      const claves = new Claves(Buffer.from(bits.subarray(0, 32)), Buffer.from(bits.subarray(32, 64)));
      bits.fill(0);
      resolver(claves);
    });
  });
}

export function cifrar(claves, objeto) {
  const { iv, ct } = claves.cifrarBytes(Buffer.from(JSON.stringify(objeto), "utf8"));
  return JSON.stringify({ v: 1, iv: b64(iv), ct: b64(ct) });
}

// Clave equivocada o sobre alterado ⇒ ErrorCripto "CLAVE"; nunca devuelve datos basura.
export function descifrar(claves, texto) {
  let sobre = texto;
  if (typeof texto === "string") {
    try { sobre = JSON.parse(texto); } catch (e) { throw new ErrorCripto("FORMATO", "no es un sobre cifrado"); }
  }
  if (!sobre || typeof sobre !== "object" || Array.isArray(sobre) || sobre.v !== 1 || typeof sobre.iv !== "string" || typeof sobre.ct !== "string") {
    throw new ErrorCripto("FORMATO", "no es un sobre cifrado");
  }
  const iv = deB64(sobre.iv);
  const ct = deB64(sobre.ct);
  if (iv.length !== 12 || ct.length < 16) throw new ErrorCripto("FORMATO", "sobre incompleto");
  let claro;
  try {
    claro = claves.descifrarBytes(iv, ct);
  } catch (e) {
    throw new ErrorCripto("CLAVE", "la clave no abre estos datos");
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(claro));
  } catch (e) {
    throw new ErrorCripto("FORMATO", "el contenido descifrado no es JSON");
  }
}

export function huella(texto) {
  return createHash("sha256").update(String(texto), "utf8").digest("hex").slice(0, 16);
}
