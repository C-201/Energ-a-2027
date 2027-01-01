// El registro es público: el filtro de secretos y la descripción de errores no deben dejar pasar nada.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { ocultar, limpiar, describirError, codigoDeRed } from "../lib/registro.mjs";
import { crearSimulador, carpetaTemporal, correr, ahoraDeLocal, VIGILANTE } from "./simulador.mjs";

test("limpiar tacha los secretos registrados, también codificados para dirección", () => {
  ocultar("frase muy secreta ñ", "ZX-998877", null, undefined, "ab");
  const texto = limpiar("clave=frase muy secreta ñ medidor ZX-998877 url ?c=" + encodeURIComponent("frase muy secreta ñ") + " ab");
  assert.equal(texto, "clave=[oculto] medidor [oculto] url ?c=[oculto] ab");
});

test("describirError nunca incluye el mensaje del error (puede traer direcciones o trozos de datos)", () => {
  const e = new TypeError("fetch failed: https://ejemplo.invalid/balance?Medidor=ZX-998877 lectura 12,345.6");
  e.cause = new Error("connect ECONNREFUSED 10.1.2.3:443 ZX-998877");
  const d = describirError(e);
  assert.match(d, /^TypeError/);
  assert.ok(!/ZX|ejemplo|12,345|ECONNREFUSED|fetch failed/.test(d), d);
  let sintaxis;
  try { JSON.parse('{"lectura": 31402.8, "secreto"'); } catch (x) { sintaxis = x; }
  assert.ok(!/31402|secreto/.test(describirError(sintaxis)), describirError(sintaxis));
  const conCodigo = Object.assign(new Error("ENOENT: no such file, open '/ruta/privada/x'"), { code: "ENOENT" });
  assert.equal(describirError(conCodigo).startsWith("Error [ENOENT]"), true);
  assert.ok(!/privada/.test(describirError(conCodigo)));
  assert.equal(describirError(null), "error desconocido");
  assert.equal(describirError("texto con ZX-998877"), "error desconocido");
  assert.equal(describirError({ name: "nombre raro <script>", code: "con espacios y ZX-998877", stack: "x" }), "Error");
});

test("codigoDeRed solo deja pasar códigos técnicos, nunca texto libre", () => {
  const e = new TypeError("fetch failed");
  e.cause = Object.assign(new Error("getaddrinfo ENOTFOUND servidor.privado.invalid"), { code: "ENOTFOUND" });
  assert.equal(codigoDeRed(e), " [ENOTFOUND]");
  assert.equal(codigoDeRed(Object.assign(new Error("x"), { code: "CERT_HAS_EXPIRED" })), " [CERT_HAS_EXPIRED]");
  assert.equal(codigoDeRed(Object.assign(new Error("x"), { code: "texto libre con ZX-998877" })), "");
  assert.equal(codigoDeRed(new Error("sin código")), "");
  assert.equal(codigoDeRed(null), "");
});

let sim;
before(async () => { sim = await crearSimulador(); });
after(async () => { await sim.cerrar(); });

test("un error inesperado del programa termina con código 1 y un mensaje sin datos", async () => {
  // La carpeta de datos es en realidad un archivo: el programa no puede ni crear la carpeta.
  const base = await carpetaTemporal();
  const falsa = path.join(base, "no-es-carpeta");
  await fs.writeFile(falsa, "x");
  sim.sirve({ ts: "2027-03-10T08:30", lectura: 5000.5, corte: 5100.7 });
  for (const guion of [undefined, VIGILANTE]) {
    const r = await correr(sim, falsa, Object.assign({ ahora: ahoraDeLocal("2027-03-10T09:09") }, guion ? { guion } : {}));
    assert.equal(r.codigo, 1);
    assert.match(r.salida, /fallo inesperado del programa: Error \[E[A-Z]+\]|no se pudo escribir/);
    assert.ok(!r.salida.includes(base), "ni siquiera la ruta de la carpeta");
  }
  // AHORA con un valor imposible (solo puede pasar en pruebas): tampoco arrastra el valor.
  const dir = await carpetaTemporal();
  const r = await correr(sim, dir, { entorno: { AHORA: "mañana por la tarde 12.5" } });
  assert.equal(r.codigo, 1);
  assert.match(r.salida, /fallo inesperado del programa: Error/);
});
