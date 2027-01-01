// Vigilante (sección 5 y Adenda C2) contra el simulador local. Datos inventados.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { crearSimulador, carpetaTemporal, correr, abrirArchivo, bytesDe, ahoraDeLocal, tituloLegible, sobre, VIGILANTE } from "./simulador.mjs";
import { CORREO_TITULO, CORREO_FALLO } from "../lib/avisos.mjs";

let sim;
before(async () => { sim = await crearSimulador(); });
after(async () => { await sim.cerrar(); });

const L = (ts, lectura, corte = 90000) => ({ ts, lectura, corte });
const vigilar = (dir, ahora, extra = {}) => correr(sim, dir, Object.assign({ guion: VIGILANTE, ahora: ahoraDeLocal(ahora) }, extra));
const correos = () => sim.incidencias.filter((i) => i.creadaPorApi);

async function conUnaLectura() {
  sim.publicados = []; sim.incidencias = []; sim.githubFalla = null; sim.ntfyFalla = 0;
  const dir = await carpetaTemporal();
  sim.sirve(L("2027-05-03T08:00", 300.0));
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-05-03T08:09") });
  return dir;
}

test("todo en orden: no avisa ni escribe nada", async () => {
  const dir = await conUnaLectura();
  const antes = await bytesDe(dir);
  const r = await vigilar(dir, "2027-05-03T09:24");
  assert.equal(r.codigo, 0);
  assert.match(r.salida, /todo en orden/);
  assert.deepEqual(await bytesDe(dir), antes);
  assert.equal(sim.publicados.length, 0);
  assert.equal(correos().length, 0);
});

test("recolector parado (latido de más de 90 minutos) y lectura vieja: avisa por los dos medios, con la regla de 3 y 6 horas", async () => {
  const dir = await conUnaLectura();
  let r = await vigilar(dir, "2027-05-03T09:38"); // 89 minutos después del latido
  assert.match(r.salida, /todo en orden/);
  r = await vigilar(dir, "2027-05-03T09:40"); // 91 minutos: recolector parado (la lectura aún no llega a 2 horas)
  assert.equal(r.codigo, 0);
  assert.match(r.salida, /el recolector lleva más de 90 minutos sin correr/);
  assert.ok(!/la última lectura guardada tiene más de 2 horas/.test(r.salida));
  assert.equal(sim.publicados.length, 1);
  assert.equal(tituloLegible(sim.publicados[0].titulo), "La medición automática tiene un problema");
  assert.match(sim.publicados[0].texto, /La medición automática no corre desde hace 1 horas/);
  assert.deepEqual(correos().map((i) => [i.title, i.body, i.state]), [[CORREO_TITULO, CORREO_FALLO, "closed"]]);
  const estado = await abrirArchivo(dir, "estado.enc");
  assert.equal(estado.fallos.ultimoAviso, "2027-05-03T09:40");
  assert.equal(estado.fallos.ultimoCorreo, "2027-05-03T09:40");
  // Menos de 3 horas después: nada nuevo. A las 3 horas: aviso por canal (correo no). A las 6: también correo.
  await vigilar(dir, "2027-05-03T12:24");
  assert.equal(sim.publicados.length, 1);
  r = await vigilar(dir, "2027-05-03T12:41");
  assert.match(r.salida, /la última lectura guardada tiene más de 2 horas/);
  assert.equal(sim.publicados.length, 2);
  assert.equal(correos().length, 1);
  await vigilar(dir, "2027-05-03T15:45");
  assert.equal(sim.publicados.length, 3);
  assert.equal(correos().length, 2);
  // El recolector vuelve: anuncia la recuperación una sola vez.
  sim.sirve(L("2027-05-03T15:45", 302.5));
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-05-03T16:09") });
  assert.equal(tituloLegible(sim.publicados[3].titulo), "La medición volvió a funcionar");
  r = await vigilar(dir, "2027-05-03T16:24");
  assert.match(r.salida, /todo en orden/);
  assert.equal(sim.publicados.length, 4);
});

test("el vigilante no repite un aviso que el recolector dio hace menos de 3 horas, y respeta los ajustes", async () => {
  const dir = await conUnaLectura();
  sim.nuevaIncidencia({ body: await sobre(dir, { v: 1, tipo: "config", rev: 5, datos: { config: { tarifa: 20, limiteDiarioKwh: null, presupuestoMensual: null, diasAvisoSaldo: 3, avisosConCifras: false, avisosPorCorreo: false } } }) });
  sim.cepm = { estado: 503, cuerpo: "" };
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-05-03T10:39") }); // el recolector avisa (lectura vieja y CEPM caída)
  assert.equal(sim.publicados.length, 1);
  assert.equal(correos().length, 0, "avisosPorCorreo en falso");
  let r = await vigilar(dir, "2027-05-03T11:24");
  assert.match(r.salida, /la última lectura guardada tiene más de 2 horas/);
  assert.equal(sim.publicados.length, 1);
  r = await vigilar(dir, "2027-05-03T14:24");
  assert.equal(sim.publicados.length, 2);
  assert.ok(!/\d{2,}|[013-9]/.test(sim.publicados[1].texto.replace("2 horas", "").replace("90 minutos", "")), "sin cifras propias: " + sim.publicados[1].texto);
  assert.equal(correos().length, 0);
});

test("si ntfy y GitHub fallan, el vigilante no se rompe y vuelve a intentarlo en la corrida siguiente", async () => {
  const dir = await conUnaLectura();
  sim.ntfyFalla = 99;
  sim.githubFalla = { estado: 500 };
  let r = await vigilar(dir, "2027-05-03T12:24", { prohibidos: ["mensaje de error de la API"] });
  assert.equal(r.codigo, 0);
  assert.match(r.salida, /avisos que no se pudieron publicar: 1/);
  assert.match(r.salida, /correo: no se pudo crear el aviso \(GitHub respondió HTTP 500\)/);
  assert.equal((await abrirArchivo(dir, "estado.enc")).fallos.ultimoAviso, null);
  sim.ntfyFalla = 0; sim.githubFalla = null;
  r = await vigilar(dir, "2027-05-03T12:30");
  assert.equal(sim.publicados.length, 1);
  assert.equal(correos().length, 1);
});

test("sin datos, sin clave o con otra clave: mensaje claro y código 1 (GitHub avisa al dueño); nada se pisa", async () => {
  const vacia = await carpetaTemporal();
  let r = await vigilar(vacia, "2027-05-03T12:24");
  assert.equal(r.codigo, 1);
  assert.match(r.salida, /todavía no hay datos guardados: el recolector no ha completado ninguna corrida/);
  await assert.rejects(fs.access(path.join(vacia, "sal.json")), "el vigilante nunca crea la sal");
  const dir = await conUnaLectura();
  const antes = await bytesDe(dir);
  r = await vigilar(dir, "2027-05-03T12:24", { entorno: { CLAVE_DATOS: "" } });
  assert.equal(r.codigo, 1);
  assert.match(r.salida, /falta el secreto CLAVE_DATOS/);
  r = await vigilar(dir, "2027-05-03T12:24", { entorno: { CLAVE_DATOS: "otra clave 123456" } });
  assert.equal(r.codigo, 1);
  assert.match(r.salida, /fallo grave: la clave \(secreto CLAVE_DATOS\) no abre los datos guardados/);
  assert.deepEqual(await bytesDe(dir), antes);
  assert.equal(sim.publicados.length, 0);
  // Sin latido.json (nunca debería pasar): se trata como recolector parado.
  await fs.unlink(path.join(dir, "latido.json"));
  r = await vigilar(dir, "2027-05-03T08:30");
  assert.equal(r.codigo, 0);
  assert.match(r.salida, /el recolector no ha dejado latido/);
  assert.equal(sim.publicados.length, 1);
});

test("latido semanal: se escribe si falta o tiene 7 días o más; solo contiene una fecha", async () => {
  const dir = await conUnaLectura();
  const archivo = path.join(await carpetaTemporal(), "docs", "latido-semanal.json");
  const entorno = { ARCHIVO_SEMANAL: archivo };
  let r = await vigilar(dir, "2027-05-03T09:24", { entorno });
  assert.match(r.salida, /latido semanal renovado/);
  assert.equal(await fs.readFile(archivo, "utf8"), '{"v":1,"fecha":"2027-05-03"}\n');
  r = await vigilar(dir, "2027-05-09T23:30", { entorno }); // 6 días: no
  assert.ok(!/latido semanal renovado/.test(r.salida));
  assert.equal(await fs.readFile(archivo, "utf8"), '{"v":1,"fecha":"2027-05-03"}\n');
  r = await vigilar(dir, "2027-05-10T00:24", { entorno }); // 7 días (04:24 UTC): sí
  assert.match(r.salida, /latido semanal renovado/);
  assert.equal(await fs.readFile(archivo, "utf8"), '{"v":1,"fecha":"2027-05-10"}\n');
  // También se renueva aunque falten los datos o la clave (mantener vivo el repositorio no depende de ellos).
  await fs.writeFile(archivo, "basura");
  r = await vigilar(await carpetaTemporal(), "2027-05-10T03:24", { entorno });
  assert.equal(r.codigo, 1);
  assert.equal(await fs.readFile(archivo, "utf8"), '{"v":1,"fecha":"2027-05-10"}\n');
});
