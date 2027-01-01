// Validación cruzada con la app (sección 7 y Adenda C): el recolector descifra y aplica las incidencias simuladas
// que generó el código de la app (pruebas-cruzadas/comandos-de-prueba.json) y debe llegar al resultado que la app
// declara en comandos-de-prueba.claro.json. Si esos archivos no están (no se suben al repositorio), la prueba se salta.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { crearSimulador, carpetaTemporal, correr, abrirArchivo, ahoraDeLocal, tituloLegible, AQUI } from "./simulador.mjs";
import { derivarClaves } from "../lib/cripto.mjs";
import { reconstruir } from "../lib/puntos.mjs";

const CRUZADAS = path.join(AQUI, "..", "..", "pruebas-cruzadas");
const archivos = ["clave-de-prueba.txt", "comandos-de-prueba.json", "comandos-de-prueba.claro.json"].map((n) => path.join(CRUZADAS, n));
const falta = !archivos.every((a) => existsSync(a));

test("el recolector aplica los comandos generados por la app y llega al resultado que ella espera", { skip: falta && "no están los archivos de pruebas-cruzadas/" }, async () => {
  const prueba = JSON.parse(await fs.readFile(archivos[0], "utf8"));
  const incidencias = JSON.parse(await fs.readFile(archivos[1], "utf8"));
  const claro = JSON.parse(await fs.readFile(archivos[2], "utf8"));
  const esperado = claro.resultadoEsperado;

  // Mismos nombres de canal que deriva la app.
  const claves = await derivarClaves(prueba.clave, prueba.sal, prueba.iter);
  assert.deepEqual({ avisos: claves.canal("avisos"), comandos: claves.canal("comandos") }, claro.canales);

  const sim = await crearSimulador();
  try {
    const dir = await carpetaTemporal();
    await fs.writeFile(path.join(dir, "sal.json"), JSON.stringify({ v: 1, sal: prueba.sal, iter: prueba.iter }) + "\n");
    sim.incidencias = incidencias.map((i) => Object.assign({ state: "open" }, i));
    sim.cepm = { estado: 503, cuerpo: "" }; // CEPM caída: las únicas lecturas serán las importadas
    const nombres = esperado.aparatos.aparatos.map((a) => a.nombre);
    const entorno = { CLAVE_DATOS: prueba.clave, GITHUB_REPOSITORY_OWNER: claro.GITHUB_REPOSITORY_OWNER };
    const r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T02:09"), entorno, prohibidos: nombres });
    assert.equal(r.codigo, 0);

    const abrir = (nombre) => abrirArchivo(dir, nombre, prueba.clave);
    assert.deepEqual(await abrir("config.enc"), { v: 1, rev: esperado.config.rev, config: esperado.config.config });
    assert.deepEqual(await abrir("aparatos.enc"), { v: 1, rev: esperado.aparatos.rev, aparatos: esperado.aparatos.aparatos });
    const todas = [];
    for (const n of (await fs.readdir(path.join(dir, "dias"))).sort()) todas.push(...(await abrir("dias/" + n)).lecturas);
    assert.deepEqual(todas, esperado.lecturasFusionadas);
    assert.deepEqual((await abrir("puntos.enc")).puntos, reconstruir(todas, "2027-03-10"));
    assert.deepEqual((await abrir("estado.enc")).ultima, todas[todas.length - 1]);

    const cerradas = sim.incidencias.filter((i) => i.state === "closed" && !i.creadaPorApi).map((i) => i.number).sort((a, b) => a - b);
    const abiertas = sim.incidencias.filter((i) => i.state === "open").map((i) => i.number).sort((a, b) => a - b);
    assert.deepEqual(cerradas, esperado.incidenciasCerradas);
    assert.deepEqual(abiertas, esperado.incidenciasQueQuedanAbiertas);
    assert.equal(sim.publicados.filter((p) => tituloLegible(p.titulo) === "Aviso de prueba").length, esperado.avisosDePrueba);
    assert.ok(sim.publicados.every((p) => p.canal === claro.canales.avisos));
    // Lo declarado comando a comando: cuántos se aplican.
    const aplican = claro.incidencias.flatMap((i) => (i.seProcesa ? i.comandos || [] : [])).filter((c) => c.aplica).length;
    assert.match(r.salida, new RegExp("cambios de la app: " + aplican + " aplicados, "));

    // Segunda corrida con las mismas incidencias todavía a la vista (como si no se hubieran podido cerrar): nada cambia.
    sim.incidencias.forEach((i) => { if (!i.creadaPorApi) i.state = "open"; });
    const antesConfig = await fs.readFile(path.join(dir, "config.enc"), "utf8");
    const publicados = sim.publicados.length;
    const r2 = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T02:39"), entorno, prohibidos: nombres });
    assert.match(r2.salida, /cambios de la app: 0 aplicados/);
    assert.equal(await fs.readFile(path.join(dir, "config.enc"), "utf8"), antesConfig);
    assert.equal(sim.publicados.length, publicados, "ni aviso de prueba repetido ni aviso de fallo antes de 3 horas");
  } finally {
    await sim.cerrar();
  }
});
