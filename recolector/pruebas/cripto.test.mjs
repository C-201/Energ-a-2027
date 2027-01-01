// Cifrado (sección 2). El recolector usa node:crypto; aquí se contrasta con una segunda implementación hecha con
// WebCrypto (la misma interfaz que usa un navegador) y, si existe, con docs/cripto.js (la de la app).
import { test } from "node:test";
import assert from "node:assert/strict";
import { webcrypto, createHash } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import path from "node:path";
import { derivarClaves, cifrar, descifrar, ErrorCripto, nuevaSal, salValida, huella, ITER } from "../lib/cripto.mjs";
import { AQUI } from "./simulador.mjs";

const SAL = "ABEiM0RVZneImaq7zN3u/w=="; // 00 11 22 … ff
const FRASE = "correcto caballo bateria grapa";

// Segunda implementación, con WebCrypto, escrita aparte a partir de la especificación.
async function webDerivar(frase, salB64, iter) {
  const s = webcrypto.subtle;
  const base = await s.importKey("raw", new TextEncoder().encode(frase.trim()), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(await s.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: Buffer.from(salB64, "base64"), iterations: iter }, base, 512));
  const clave = await s.importKey("raw", bits.slice(0, 32), "AES-GCM", false, ["encrypt", "decrypt"]);
  const canal = (nombre) => "cepm-" + createHash("sha256").update(Buffer.concat([Buffer.from(bits.slice(32, 64)), Buffer.from(nombre, "utf8")])).digest("hex").slice(0, 24);
  return { clave, canal };
}
async function webCifrar(clave, objeto) {
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await webcrypto.subtle.encrypt({ name: "AES-GCM", iv }, clave, new TextEncoder().encode(JSON.stringify(objeto))));
  return JSON.stringify({ v: 1, iv: Buffer.from(iv).toString("base64"), ct: Buffer.from(ct).toString("base64") });
}
async function webDescifrar(clave, texto) {
  const o = JSON.parse(texto);
  const claro = await webcrypto.subtle.decrypt({ name: "AES-GCM", iv: Buffer.from(o.iv, "base64") }, clave, Buffer.from(o.ct, "base64"));
  return JSON.parse(new TextDecoder().decode(claro));
}

const OBJETO = { v: 1, fecha: "2027-01-03", lecturas: [{ ts: "2027-01-03T09:45", lectura: 31402.8, corte: null }], texto: "Suspensión ñ € 😀" };

test("ida y vuelta, formato del sobre y aleatoriedad del iv", async () => {
  const claves = await derivarClaves(FRASE, SAL, ITER);
  const a = cifrar(claves, OBJETO);
  const b = cifrar(claves, OBJETO);
  assert.notEqual(a, b);
  const sobre = JSON.parse(a);
  assert.deepEqual(Object.keys(sobre), ["v", "iv", "ct"]);
  assert.equal(sobre.v, 1);
  assert.equal(Buffer.from(sobre.iv, "base64").length, 12);
  assert.equal(Buffer.from(sobre.ct, "base64").length, Buffer.byteLength(JSON.stringify(OBJETO)) + 16, "cifrado + etiqueta de 16 bytes");
  assert.match(sobre.ct, /^[A-Za-z0-9+/]+={0,2}$/, "base64 estándar con relleno");
  assert.deepEqual(descifrar(claves, a), OBJETO);
  assert.deepEqual(descifrar(claves, JSON.parse(b)), OBJETO);
});

test("dos implementaciones independientes (node:crypto y WebCrypto) se leen entre sí y derivan los mismos canales", async () => {
  const claves = await derivarClaves(FRASE, SAL, ITER);
  const web = await webDerivar(FRASE, SAL, ITER);
  assert.deepEqual(await webDescifrar(web.clave, cifrar(claves, OBJETO)), OBJETO);
  assert.deepEqual(descifrar(claves, await webCifrar(web.clave, OBJETO)), OBJETO);
  for (const nombre of ["avisos", "comandos"]) {
    assert.equal(claves.canal(nombre), web.canal(nombre));
    assert.match(claves.canal(nombre), /^cepm-[0-9a-f]{24}$/);
  }
  assert.notEqual(claves.canal("avisos"), claves.canal("comandos"));
});

test("la frase se usa tal cual salvo espacios y saltos de línea en los extremos", async () => {
  const a = await derivarClaves(FRASE, SAL, ITER);
  const b = await derivarClaves("  " + FRASE + " \n", SAL, ITER);
  const c = await derivarClaves(FRASE.toUpperCase(), SAL, ITER);
  const d = await derivarClaves(FRASE.replace(" ", "  "), SAL, ITER);
  assert.equal(a.canal("avisos"), b.canal("avisos"));
  assert.notEqual(a.canal("avisos"), c.canal("avisos"));
  assert.notEqual(a.canal("avisos"), d.canal("avisos"));
  assert.deepEqual(descifrar(b, cifrar(a, OBJETO)), OBJETO);
});

test("clave equivocada, otra sal o sobre alterado ⇒ error de clave; nunca datos basura", async () => {
  const claves = await derivarClaves(FRASE, SAL, ITER);
  const texto = cifrar(claves, OBJETO);
  const otra = await derivarClaves(FRASE + "x", SAL, ITER);
  const otraSal = await derivarClaves(FRASE, "AAAAAAAAAAAAAAAAAAAAAA==", ITER);
  const esClave = (e) => e instanceof ErrorCripto && e.code === "CLAVE";
  assert.throws(() => descifrar(otra, texto), esClave);
  assert.throws(() => descifrar(otraSal, texto), esClave);
  const sobre = JSON.parse(texto);
  const bytes = Buffer.from(sobre.ct, "base64");
  for (const i of [0, 5, bytes.length - 1]) {
    const copia = Buffer.from(bytes); copia[i] ^= 1;
    assert.throws(() => descifrar(claves, JSON.stringify({ v: 1, iv: sobre.iv, ct: copia.toString("base64") })), esClave);
  }
  const iv = Buffer.from(sobre.iv, "base64"); iv[0] ^= 1;
  assert.throws(() => descifrar(claves, JSON.stringify({ v: 1, iv: iv.toString("base64"), ct: sobre.ct })), esClave);
  assert.throws(() => descifrar(claves, JSON.stringify({ v: 1, iv: sobre.iv, ct: bytes.subarray(0, bytes.length - 4).toString("base64") })), esClave);
});

test("lo que no es un sobre válido ⇒ error de formato", async () => {
  const claves = await derivarClaves(FRASE, SAL, ITER);
  const bueno = JSON.parse(cifrar(claves, OBJETO));
  const esFormato = (e) => e instanceof ErrorCripto && e.code === "FORMATO";
  const malos = ["", "hola", "{", "null", "[]", "42", JSON.stringify({ v: 2, iv: bueno.iv, ct: bueno.ct }), JSON.stringify({ v: 1, iv: bueno.iv }),
    JSON.stringify({ v: 1, iv: "AAAA", ct: bueno.ct }), JSON.stringify({ v: 1, iv: bueno.iv, ct: "AAAA" }),
    JSON.stringify({ v: 1, iv: bueno.iv, ct: bueno.ct.replace(/=*$/, "") + "*" }), JSON.stringify({ v: 1, iv: bueno.iv.slice(0, -1), ct: bueno.ct }),
    JSON.stringify({ v: 1, iv: 5, ct: bueno.ct })];
  for (const m of malos) assert.throws(() => descifrar(claves, m), esFormato, m.slice(0, 30));
  await assert.rejects(derivarClaves("", SAL, ITER), esFormato);
  await assert.rejects(derivarClaves("   \n", SAL, ITER), esFormato);
  await assert.rejects(derivarClaves(FRASE, "AAAA", ITER), esFormato);
  await assert.rejects(derivarClaves(FRASE, SAL, 10), esFormato);
});

test("la sal nueva es válida y las claves no se pueden imprimir por descuido", async () => {
  const s = nuevaSal();
  assert.ok(salValida(s));
  assert.equal(s.iter, 310000);
  assert.notEqual(nuevaSal().sal, s.sal);
  assert.ok(!salValida({ v: 1, sal: "AAAA", iter: 310000 }));
  assert.ok(!salValida({ v: 1, sal: s.sal, iter: 5 }));
  assert.ok(!salValida(null));
  const claves = await derivarClaves(FRASE, SAL, ITER);
  const { inspect } = await import("node:util");
  for (const texto of [JSON.stringify(claves), JSON.stringify({ claves }), String(claves), inspect(claves), inspect({ a: claves }, { depth: 5, showHidden: true })]) {
    assert.ok(!/[0-9a-f]{16}/i.test(texto) && !texto.includes("Buffer"), texto);
  }
  assert.deepEqual(Object.keys(claves), []);
  assert.match(huella("abc"), /^[0-9a-f]{16}$/);
});

// Validación cruzada con la implementación de la app (docs/cripto.js), si está en el repositorio.
const rutaApp = path.join(AQUI, "..", "..", "docs", "cripto.js");
test("validación cruzada con docs/cripto.js (la app): cada una descifra lo de la otra y los canales coinciden", { skip: !existsSync(rutaApp) && "docs/cripto.js no existe todavía" }, async () => {
  const Cripto = createRequire(import.meta.url)(rutaApp);
  const mias = await derivarClaves(FRASE, SAL, ITER);
  const app = await Cripto.derivar("  " + FRASE + "\n", SAL, ITER);
  assert.equal(app.canales.avisos, mias.canal("avisos"));
  assert.equal(app.canales.comandos, mias.canal("comandos"));
  assert.deepEqual(await Cripto.descifrar(app.clave, cifrar(mias, OBJETO)), OBJETO);
  assert.deepEqual(descifrar(mias, await Cripto.cifrar(app.clave, OBJETO)), OBJETO);
  const otra = await Cripto.derivar("otra frase", SAL, ITER);
  await assert.rejects(Cripto.descifrar(otra.clave, cifrar(mias, OBJETO)), (e) => e.code === "CLAVE");
  assert.throws(() => descifrar(mias, "no es un sobre"), (e) => e.code === "FORMATO");
});
