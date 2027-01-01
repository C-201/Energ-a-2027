// Corridas completas del recolector contra un simulador local (CEPM + ntfy + API de GitHub).
// Cada corrida es un proceso aparte, como en GitHub Actions, y `correr` comprueba SIEMPRE que la salida
// (stdout y stderr) no contiene clave, medidor, direcciones, nombres de canal, lecturas, balances,
// marcas de tiempo, cuerpos de incidencias ni respuestas de la API. Todos los datos son inventados.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  crearSimulador, carpetaTemporal, correr, abrirArchivo, clavesDe, sobre, bytesDe, ahoraDeLocal, tituloLegible,
  paginaCepm, CLAVE, MEDIDOR, TOKEN, DUENO
} from "./simulador.mjs";
import { reconstruir } from "../lib/puntos.mjs";
import { CORREO_TITULO, CORREO_CONSUMO, CORREO_FALLO } from "../lib/avisos.mjs";

let sim;
before(async () => { sim = await crearSimulador(); });
after(async () => { await sim.cerrar(); });

// Cada prueba empieza con el simulador limpio y una carpeta de datos vacía (como la primera corrida real: sin rama `datos`).
async function nuevo() {
  sim.cepm = { estado: 500, cuerpo: "sin configurar" };
  sim.colaCepm = []; sim.peticionesCepm = []; sim.publicados = []; sim.ntfyFalla = 0; sim.ntfyEstadoFallo = 500;
  sim.incidencias = []; sim.peticionesGitHub = []; sim.githubFalla = null; sim.githubFallaCerrar = false;
  return carpetaTemporal();
}
const L = (ts, lectura, corte = 90000) => ({ ts, lectura, corte });
const enc = (bytes) => Object.fromEntries(Object.entries(bytes).filter(([k]) => k.endsWith(".enc") || k === "sal.json"));
const latidoDe = async (dir) => JSON.parse(await fs.readFile(path.join(dir, "latido.json"), "utf8"));
const titulos = () => sim.publicados.map((p) => tituloLegible(p.titulo));
const correos = () => sim.incidencias.filter((i) => i.creadaPorApi);

test("primera corrida (carpeta vacía): crea la sal, guarda la lectura cifrada y escribe el latido", async () => {
  const dir = await nuevo();
  sim.sirve(L("2027-03-10T08:30", 5000.5, 5100.7));
  const r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:09") });
  assert.equal(r.codigo, 0);
  assert.match(r.salida, /primera corrida: se creó sal\.json/);
  assert.match(r.salida, /lectura nueva guardada/);
  assert.match(r.salida, /latido escrito: ok/);
  const sal = JSON.parse(await fs.readFile(path.join(dir, "sal.json"), "utf8"));
  assert.deepEqual(Object.keys(sal), ["v", "sal", "iter"]);
  assert.equal(sal.iter, 310000);
  assert.equal(Buffer.from(sal.sal, "base64").length, 16);
  assert.deepEqual(await latidoDe(dir), { v: 1, ultimaCorrida: "2027-03-10T13:09:00.000Z", resultado: "ok", version: "2.0.0" });
  assert.deepEqual(await abrirArchivo(dir, "dias/2027-03-10.enc"), { v: 1, fecha: "2027-03-10", lecturas: [L("2027-03-10T08:30", 5000.5, 5100.7)] });
  assert.deepEqual(await abrirArchivo(dir, "puntos.enc"), { v: 1, puntos: [L("2027-03-10T08:30", 5000.5, 5100.7)] });
  const estado = await abrirArchivo(dir, "estado.enc");
  assert.deepEqual(estado.ultima, L("2027-03-10T08:30", 5000.5, 5100.7));
  assert.deepEqual(estado.enviados, { fecha: "2027-03-10", codigos: [] });
  assert.deepEqual(await abrirArchivo(dir, "config.enc"), { v: 1, rev: 0, config: { tarifa: 22.9, limiteDiarioKwh: null, presupuestoMensual: null, diasAvisoSaldo: 3, avisosConCifras: true, avisosPorCorreo: true } });
  assert.deepEqual(await abrirArchivo(dir, "aparatos.enc"), { v: 1, rev: 0, aparatos: [] });
  // La petición a CEPM: dirección exacta y agente de navegador.
  assert.equal(sim.peticionesCepm.length, 1);
  assert.equal(sim.peticionesCepm[0].query, "?Medidor=" + MEDIDOR + "&btnConsultar=Consultar");
  assert.match(sim.peticionesCepm[0].agente, /Mozilla\/5\.0/);
  assert.equal(sim.publicados.length, 0);
  // Los archivos cifrados son sobres: nada legible en el disco.
  const bytes = await bytesDe(dir);
  for (const [nombre, texto] of Object.entries(bytes)) {
    assert.ok(!nombre.endsWith(".tmp"));
    if (nombre.endsWith(".enc")) {
      assert.deepEqual(Object.keys(JSON.parse(texto)), ["v", "iv", "ct"]);
      assert.ok(!texto.includes("5000") && !texto.includes("2027-03"));
    }
  }
});

test("la misma lectura repetida no duplica nada: solo cambia el latido", async () => {
  const dir = await nuevo();
  sim.sirve(L("2027-03-10T08:30", 5000.5));
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:09") });
  const antes = await bytesDe(dir);
  for (const ahora of ["2027-03-10T09:09", "2027-03-10T09:39"]) {
    const r = await correr(sim, dir, { ahora: ahoraDeLocal(ahora) });
    assert.equal(r.codigo, 0);
    assert.match(r.salida, /sin lectura nueva/);
  }
  const despues = await bytesDe(dir);
  assert.deepEqual(enc(despues), enc(antes), "ningún archivo cifrado debe reescribirse");
  assert.equal((await latidoDe(dir)).resultado, "sin_lectura_nueva");
  assert.equal((await abrirArchivo(dir, "dias/2027-03-10.enc")).lecturas.length, 1);
  assert.equal(sim.publicados.length, 0);
});

test("lecturas sucesivas: orden, cruce de medianoche en hora local (UTC−4) y puntos iguales a los reconstruidos", async () => {
  const dir = await nuevo();
  const serie = [
    ["2027-03-10T22:09", L("2027-03-10T21:45", 700.1)],
    ["2027-03-10T22:39", L("2027-03-10T22:15", 700.4)],   // 02:39 UTC del día 11: sigue siendo día 10 local
    ["2027-03-10T23:59", L("2027-03-10T23:30", 701.0)],
    ["2027-03-11T00:39", L("2027-03-11T00:15", 701.3)],
    ["2027-03-11T01:09", L("2027-03-11T00:45", 701.5)]
  ];
  for (const [ahora, lectura] of serie) {
    sim.sirve(lectura);
    const r = await correr(sim, dir, { ahora: ahoraDeLocal(ahora) });
    assert.match(r.salida, /lectura nueva guardada/);
  }
  assert.equal(ahoraDeLocal("2027-03-10T22:39"), "2027-03-11T02:39:00.000Z");
  const d10 = await abrirArchivo(dir, "dias/2027-03-10.enc");
  const d11 = await abrirArchivo(dir, "dias/2027-03-11.enc");
  assert.deepEqual(d10.lecturas.map((x) => x.ts), ["2027-03-10T21:45", "2027-03-10T22:15", "2027-03-10T23:30"]);
  assert.deepEqual(d11.lecturas.map((x) => x.ts), ["2027-03-11T00:15", "2027-03-11T00:45"]);
  const todas = d10.lecturas.concat(d11.lecturas);
  const puntos = (await abrirArchivo(dir, "puntos.enc")).puntos;
  assert.deepEqual(puntos, reconstruir(todas, "2027-03-11"));
  assert.deepEqual(puntos.map((x) => x.ts), ["2027-03-10T21:45", "2027-03-10T23:30", "2027-03-11T00:15"]);
  assert.equal((await abrirArchivo(dir, "estado.enc")).enviados.fecha, "2027-03-11");
  // Una lectura intermedia del mismo día no cambia puntos.enc (no se reescribe).
  const antes = (await bytesDe(dir))["puntos.enc"];
  sim.sirve(L("2027-03-11T01:15", 701.9));
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-11T01:39") });
  assert.equal((await bytesDe(dir))["puntos.enc"], antes);
});

test("mes en español en la página de CEPM", async () => {
  const dir = await nuevo();
  sim.sirve(L("2027-04-02T10:15", 812.4), { espanol: true });
  assert.match(sim.cepm.cuerpo, /2027-Abr-02 10:15/);
  const r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-04-02T10:39") });
  assert.match(r.salida, /lectura nueva guardada/);
  assert.equal((await abrirArchivo(dir, "estado.enc")).ultima.ts, "2027-04-02T10:15");
});

test("CEPM con HTTP 500: tres intentos, aviso de fallo una vez cada 3 horas, la corrida NO se marca como fallida, y aviso al volver", async () => {
  const dir = await nuevo();
  sim.sirve(L("2027-03-10T08:30", 5000.5));
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T08:39") });
  sim.peticionesCepm = [];
  sim.cepm = { estado: 500, cuerpo: "<html>Internal Server Error 12,345.6</html>" };
  let r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:09") });
  assert.equal(r.codigo, 0, "una página caída no marca la corrida como fallida");
  assert.match(r.salida, /fallo al leer la página: CEPM respondió HTTP 500/);
  assert.equal(sim.peticionesCepm.length, 3);
  assert.equal((await latidoDe(dir)).resultado, "fallo");
  assert.deepEqual(titulos(), ["La medición automática tiene un problema"]);
  const aviso = sim.publicados[0];
  assert.equal(aviso.canal, (await clavesDe(dir)).canal("avisos"));
  assert.match(aviso.canal, /^cepm-[0-9a-f]{24}$/);
  assert.match(aviso.titulo, /^=\?UTF-8\?B\?/, "el título con tildes viaja codificado (RFC 2047)");
  assert.equal(aviso.prioridad, "4");
  assert.match(aviso.texto, /No pude leer la página de CEPM \(CEPM respondió HTTP 500\)/);
  assert.equal(aviso.cabeceras.email, undefined, "ya no se usa el correo de ntfy");
  // Correo vía GitHub: incidencia de título y cuerpo fijos, cerrada de inmediato.
  assert.deepEqual(correos().map((i) => [i.title, i.body, i.state]), [[CORREO_TITULO, CORREO_FALLO, "closed"]]);
  // Dentro de las 3 horas no se repite el aviso; a las 3 horas sí. El correo, cada 6 horas.
  for (const ahora of ["2027-03-10T09:39", "2027-03-10T11:39"]) await correr(sim, dir, { ahora: ahoraDeLocal(ahora) });
  assert.equal(sim.publicados.length, 1);
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T12:09") });
  assert.equal(sim.publicados.length, 2);
  assert.match(sim.publicados[1].texto, /La última lectura guardada es de hace 3 horas/);
  assert.equal(correos().length, 1);
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T15:09") });
  assert.equal(sim.publicados.length, 3);
  assert.equal(correos().length, 2);
  // Vuelve a funcionar: un único aviso.
  sim.sirve(L("2027-03-10T15:15", 5003.0));
  r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T15:39") });
  assert.match(r.salida, /lectura nueva guardada/);
  assert.equal(titulos().pop(), "La medición volvió a funcionar");
  sim.sirve(L("2027-03-10T15:45", 5003.2));
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T16:09") });
  assert.equal(sim.publicados.length, 4);
  assert.equal(correos().length, 2);
});

test("tiempo agotado, sin conexión, HTML cambiado, y reintento que sí funciona", async () => {
  const dir = await nuevo();
  sim.colaCepm = [{ colgar: true }, { colgar: true }, { colgar: true }];
  let r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:09"), entorno: { CEPM_LIMITE_MS: "250" } });
  assert.equal(r.codigo, 0);
  assert.match(r.salida, /fallo al leer la página: CEPM no respondió a tiempo/);
  assert.equal(sim.peticionesCepm.length, 3);

  r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:39"), entorno: { CEPM_URL_BASE: "http://127.0.0.1:9/balance" } });
  assert.equal(r.codigo, 0);
  assert.match(r.salida, /fallo al leer la página: no hubo conexión con CEPM( \[[A-Z0-9_]+\])?\n/);

  sim.cepm = { estado: 200, cuerpo: "<html><body><h1>Nuevo portal</h1><p>Lectura disponible en la app. Saldo 1,234.5</p></body></html>" };
  r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T10:09") });
  assert.match(r.salida, /fallo al leer la página: la página de CEPM cambió: falta la fecha del balance/);
  sim.cepm = { estado: 200, cuerpo: paginaCepm({ ts: "2027-03-10T10:15", lectura: 1, corte: 2, lecturaTexto: "1.234,5kWh" }) };
  r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T10:39") });
  assert.match(r.salida, /fallo al leer la página: la página de CEPM trae una lectura que no entiendo/);
  assert.equal(await abrirArchivo(dir, "dias/2027-03-10.enc"), null, "no se inventa ninguna lectura");
  assert.equal((await latidoDe(dir)).resultado, "fallo");

  // Dos fallos y a la tercera va la vencida.
  sim.peticionesCepm = [];
  sim.colaCepm = [{ estado: 503, cuerpo: "no" }, { colgar: true }];
  sim.sirve(L("2027-03-10T10:45", 321.5));
  r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T11:09"), entorno: { CEPM_LIMITE_MS: "250" } });
  assert.match(r.salida, /lectura nueva guardada/);
  assert.equal(sim.peticionesCepm.length, 3);
});

test("lectura que baja, lectura increíble y fecha futura: se descartan, no se guardan y se avisa", async () => {
  const dir = await nuevo();
  sim.sirve(L("2027-03-10T08:30", 5000.5));
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T08:39") });
  const antes = enc(await bytesDe(dir));
  sim.sirve(L("2027-03-10T09:00", 4999.9));
  let r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:09") });
  assert.equal(r.codigo, 0);
  assert.match(r.salida, /dato descartado: la lectura es menor que la anterior/);
  assert.equal((await latidoDe(dir)).resultado, "fallo");
  assert.match(sim.publicados[0].texto, /CEPM publicó una lectura menor que la anterior; no se guardó/);
  sim.sirve(L("2027-03-10T09:30", 50005.0)); // una coma corrida en la página: +45 000 kWh en una hora
  r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:39") });
  assert.match(r.salida, /dato descartado: la lectura sube más de lo creíble/);
  sim.sirve(L("2027-03-11T09:30", 5001.0)); // un día entero por delante del reloj
  r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T10:09") });
  assert.match(r.salida, /dato descartado: la fecha de la lectura está en el futuro/);
  const despues = await bytesDe(dir);
  assert.equal(despues["dias/2027-03-10.enc"], antes["dias/2027-03-10.enc"]);
  assert.equal(despues["puntos.enc"], antes["puntos.enc"]);
  assert.equal(despues["dias/2027-03-11.enc"], undefined);
  assert.deepEqual((await abrirArchivo(dir, "estado.enc")).ultima, L("2027-03-10T08:30", 5000.5));
  assert.equal(sim.publicados.length, 1, "un solo aviso en 3 horas");
  // La lectura buena siguiente entra con normalidad.
  sim.sirve(L("2027-03-10T10:15", 5001.1));
  r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T10:39") });
  assert.match(r.salida, /lectura nueva guardada/);
});

test("CEPM deja de actualizar: con la última lectura a más de 2 horas se avisa aunque la página responda", async () => {
  const dir = await nuevo();
  sim.sirve(L("2027-03-10T08:30", 5000.5));
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T08:39") });
  let r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T10:29") });
  assert.equal(sim.publicados.length, 0, "1 h 59 min: todavía no");
  r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T10:39") });
  assert.match(r.salida, /sin lectura nueva/);
  assert.equal(sim.publicados.length, 1);
  assert.match(sim.publicados[0].texto, /La última lectura guardada es de hace 2 horas/);
  assert.equal((await latidoDe(dir)).resultado, "sin_lectura_nueva");
});

// Deja la carpeta con una lectura y unos ajustes enviados "desde la app" (por incidencia).
async function conAjustes(config, { aparatos = null } = {}) {
  const dir = await nuevo();
  sim.sirve(L("2027-03-10T08:00", 1000.0));
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T08:09") });
  const lineas = [await sobre(dir, { v: 1, tipo: "config", rev: 1000, datos: { config } })];
  if (aparatos) lineas.push(await sobre(dir, { v: 1, tipo: "aparatos", rev: 1000, datos: { aparatos } }));
  sim.nuevaIncidencia({ body: lineas.join("\n") });
  return dir;
}
const CONFIG_LIMITE = { tarifa: 20, limiteDiarioKwh: 5, presupuestoMensual: null, diasAvisoSaldo: 3, avisosConCifras: true, avisosPorCorreo: true };

test("aviso de consumo: una vez por día y nivel, con cifras, y un solo correo al día (dos corridas seguidas no duplican)", async () => {
  const dir = await conAjustes(CONFIG_LIMITE);
  sim.sirve(L("2027-03-10T12:00", 1004.6)); // 4.6 kWh hoy: 92 % del límite ⇒ nivel "aviso"
  let r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T12:09") });
  assert.match(r.salida, /cambios de la app: 1 aplicados, 0 ignorados/);
  assert.match(r.salida, /avisos enviados por el canal: 1/);
  assert.deepEqual(titulos(), ["Hoy vas cerca de tu límite diario"]);
  assert.equal(sim.publicados[0].texto, "Hoy llevas 4.6 kWh; tu límite diario es 5.0 kWh.");
  assert.equal(sim.publicados[0].prioridad, "3");
  assert.deepEqual(correos().map((i) => [i.title, i.body, i.state]), [[CORREO_TITULO, CORREO_CONSUMO, "closed"]]);
  assert.ok(!/\d/.test(CORREO_CONSUMO + CORREO_FALLO + CORREO_TITULO), "el correo es público: sin cifras");
  // Repetir la corrida (misma hora y media hora después): ni aviso ni correo nuevos.
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T12:09") });
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T12:39") });
  assert.equal(sim.publicados.length, 1);
  assert.equal(correos().length, 1);
  // Sube de nivel el mismo día: se avisa por el canal (crítico), pero el correo del día ya salió.
  sim.sirve(L("2027-03-10T14:00", 1006.5));
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T14:09") });
  assert.deepEqual(titulos(), ["Hoy vas cerca de tu límite diario", "Hoy ya pasaste tu límite diario"]);
  assert.equal(sim.publicados[1].prioridad, "4");
  assert.equal(correos().length, 1);
  assert.deepEqual((await abrirArchivo(dir, "estado.enc")).enviados, { fecha: "2027-03-10", codigos: ["LIMITE_HOY:aviso", "LIMITE_HOY:critico"] });
  sim.sirve(L("2027-03-10T14:30", 1006.9));
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T14:39") });
  assert.equal(sim.publicados.length, 2);
});

test("con avisosConCifras en falso el texto es genérico (sin números) y con avisosPorCorreo en falso no hay correo", async () => {
  const dir = await conAjustes(Object.assign({}, CONFIG_LIMITE, { avisosConCifras: false, avisosPorCorreo: false, presupuestoMensual: 10 }));
  sim.sirve(L("2027-03-10T12:00", 1006.5, 1020.0)); // pasa el límite de hoy, recarga no; saldo bajo (13.5 kWh)
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T12:09") });
  // Con solo 4 horas medidas, el consumo ya medido avisa, pero las proyecciones (saldo bajo) esperan a tener 6 horas.
  assert.ok(titulos().includes("Hoy ya pasaste tu límite diario"));
  assert.ok(!titulos().includes("Saldo bajo: recarga pronto"), "aviso de saldo prematuro con menos de 6 horas medidas");
  sim.sirve(L("2027-03-10T14:30", 1008.0, 1020.0));
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T14:39") });
  assert.ok(sim.publicados.length >= 2);
  for (const p of sim.publicados) assert.ok(!/\d/.test(p.texto), "texto con números: " + p.texto);
  assert.ok(titulos().includes("Saldo bajo: recarga pronto"));
  assert.equal(correos().length, 0);
});

test("recarga detectada: se avisa una vez, con cifras o sin ellas", async () => {
  for (const conCifras of [true, false]) {
    const dir = await conAjustes(Object.assign({}, CONFIG_LIMITE, { limiteDiarioKwh: null, avisosConCifras: conCifras }));
    sim.sirve(L("2027-03-10T09:00", 1000.4, 90043.7)); // el corte sube 43.7
    await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:09") });
    assert.deepEqual(titulos(), ["Recarga detectada"]);
    assert.equal(sim.publicados[0].texto, conCifras ? "Se registró una recarga de 43.7 kWh en tu medidor." : "Se registró una recarga en tu medidor.");
    sim.sirve(L("2027-03-10T09:30", 1000.6, 90043.7));
    await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:39") });
    assert.equal(sim.publicados.length, 1);
    assert.equal(correos().length, 0, "una recarga no gasta el correo del día");
  }
});

test("si ntfy falla, la lectura se guarda igual, la corrida termina bien y el aviso sale en la corrida siguiente", async () => {
  const dir = await conAjustes(CONFIG_LIMITE);
  sim.ntfyFalla = 99; sim.ntfyEstadoFallo = 429;
  sim.sirve(L("2027-03-10T12:00", 1006.5));
  let r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T12:09") });
  assert.equal(r.codigo, 0);
  assert.match(r.salida, /lectura nueva guardada/);
  assert.match(r.salida, /avisos que no se pudieron publicar: 1 \(ntfy respondió HTTP 429\)/);
  assert.equal((await latidoDe(dir)).resultado, "ok");
  assert.equal((await abrirArchivo(dir, "estado.enc")).ultima.lectura, 1006.5);
  assert.deepEqual((await abrirArchivo(dir, "estado.enc")).enviados.codigos, []);
  assert.equal(correos().length, 1, "el correo no depende de ntfy");
  // ntfy inalcanzable del todo: tampoco rompe nada.
  sim.sirve(L("2027-03-10T12:30", 1006.8));
  r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T12:39"), entorno: { NTFY_BASE: "http://127.0.0.1:9" } });
  assert.equal(r.codigo, 0);
  assert.match(r.salida, /no hubo conexión con ntfy/);
  // Ya funciona: sale el aviso pendiente (y no otro correo).
  sim.ntfyFalla = 0;
  r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T13:09") });
  assert.deepEqual(titulos(), ["Hoy ya pasaste tu límite diario"]);
  assert.equal(correos().length, 1);
});

test("si GitHub falla al crear el correo, el aviso por el canal no se pierde y el correo se reintenta", async () => {
  const dir = await conAjustes(CONFIG_LIMITE);
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T08:39") }); // aplica los ajustes
  sim.githubFalla = { estado: 503 };
  sim.sirve(L("2027-03-10T12:00", 1006.5));
  let r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T12:09"), prohibidos: ["mensaje de error de la API"] });
  assert.equal(r.codigo, 0);
  assert.deepEqual(titulos(), ["Hoy ya pasaste tu límite diario"]);
  assert.match(r.salida, /correo: no se pudo crear el aviso \(GitHub respondió HTTP 503\)/);
  assert.equal(correos().length, 0);
  sim.githubFalla = null;
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T12:39") });
  assert.equal(correos().length, 1);
  assert.equal(sim.publicados.length, 1);
});

test("faltan los secretos: mensaje claro, código de salida 1 y latido de fallo", async () => {
  const dir = await nuevo();
  sim.sirve(L("2027-03-10T08:30", 5000.5));
  let r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:09"), entorno: { CLAVE_DATOS: "", MEDIDOR: undefined } });
  assert.equal(r.codigo, 1);
  assert.match(r.salida, /falta el secreto CLAVE_DATOS/);
  assert.match(r.salida, /falta el secreto MEDIDOR/);
  assert.equal((await latidoDe(dir)).resultado, "fallo");
  assert.equal(sim.peticionesCepm.length, 0);
  r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:09"), entorno: { CLAVE_DATOS: "   \n" } });
  assert.equal(r.codigo, 1);
  assert.match(r.salida, /falta el secreto CLAVE_DATOS/);
  r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:09"), entorno: { MEDIDOR: "12 34&x=1" } });
  assert.equal(r.codigo, 1);
  assert.match(r.salida, /el secreto MEDIDOR no tiene un formato válido/);
  assert.deepEqual(Object.keys(await bytesDe(dir)), ["latido.json"]);
  // La clave se usa sin espacios ni saltos de línea en los extremos (como en la app).
  r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:09"), entorno: { CLAVE_DATOS: "  " + CLAVE + "\n", MEDIDOR: " " + MEDIDOR + "\n" } });
  assert.equal(r.codigo, 0);
  assert.equal((await abrirArchivo(dir, "estado.enc", CLAVE)).ultima.lectura, 5000.5);
});

test("archivo ilegible o clave distinta: fallo claro con código 1 y NADA se sobrescribe ni se borra", async () => {
  const dir = await nuevo();
  sim.sirve(L("2027-03-10T08:30", 5000.5));
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T08:39") });
  sim.sirve(L("2027-03-10T09:00", 5000.9));
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:09") });
  const buenos = enc(await bytesDe(dir));

  // a) Otra clave en el secreto.
  sim.sirve(L("2027-03-10T09:30", 5001.2));
  let r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:39"), entorno: { CLAVE_DATOS: "otra clave distinta 9999" } });
  assert.equal(r.codigo, 1);
  assert.match(r.salida, /fallo grave: la clave \(secreto CLAVE_DATOS\) no abre los datos guardados/);
  assert.deepEqual(enc(await bytesDe(dir)), buenos);
  assert.equal((await latidoDe(dir)).resultado, "fallo");
  assert.equal(sim.publicados.length, 0, "con otra clave el canal sería otro: no se publica nada");

  // b) Cada archivo cifrado, dañado de tres maneras: truncado, con basura y con un sobre alterado.
  for (const nombre of ["estado.enc", "puntos.enc", "config.enc", "aparatos.enc", "dias/2027-03-10.enc"]) {
    const original = buenos[nombre];
    const alterado = JSON.parse(original);
    alterado.ct = alterado.ct.slice(0, 8) + (alterado.ct[8] === "A" ? "B" : "A") + alterado.ct.slice(9);
    for (const malo of [original.slice(0, 40), "esto no es un sobre", JSON.stringify(alterado), ""]) {
      await fs.writeFile(path.join(dir, nombre), malo);
      r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:39") });
      assert.equal(r.codigo, 1, nombre);
      assert.match(r.salida, /fallo grave: .*no se toca nada/);
      assert.equal(await fs.readFile(path.join(dir, nombre), "utf8"), malo, "el archivo dañado no se pisa: " + nombre);
      const ahora = enc(await bytesDe(dir));
      for (const otro of Object.keys(buenos)) if (otro !== nombre) assert.equal(ahora[otro], buenos[otro], "no debe cambiar " + otro);
      assert.equal((await latidoDe(dir)).resultado, "fallo");
    }
    await fs.writeFile(path.join(dir, nombre), original);
  }

  // c) sal.json dañada o desaparecida habiendo datos: no se crea otra (dejaría todo ilegible).
  const sal = buenos["sal.json"];
  await fs.writeFile(path.join(dir, "sal.json"), "{");
  r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:39") });
  assert.equal(r.codigo, 1);
  assert.match(r.salida, /fallo grave: sal\.json está dañado/);
  await fs.unlink(path.join(dir, "sal.json"));
  r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:39") });
  assert.equal(r.codigo, 1);
  assert.match(r.salida, /fallo grave: falta sal\.json pero hay datos guardados/);
  await assert.rejects(fs.access(path.join(dir, "sal.json")));
  await fs.writeFile(path.join(dir, "sal.json"), sal);

  // d) Todo reparado: la corrida siguiente funciona y conserva el historial.
  r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:39") });
  assert.equal(r.codigo, 0);
  assert.deepEqual((await abrirArchivo(dir, "dias/2027-03-10.enc")).lecturas.map((x) => x.lectura), [5000.5, 5000.9, 5001.2]);
});

test("corrida interrumpida a medias: sin archivos a medio escribir, y la siguiente se recupera sin duplicar", async () => {
  const dir = await nuevo();
  for (const [ahora, lectura] of [["2027-03-10T23:39", L("2027-03-10T23:15", 10.0)], ["2027-03-11T00:39", L("2027-03-11T00:15", 10.4)], ["2027-03-11T01:09", L("2027-03-11T00:45", 10.6)]]) {
    sim.sirve(lectura);
    await correr(sim, dir, { ahora: ahoraDeLocal(ahora) });
  }
  const puntosBuenos = (await abrirArchivo(dir, "puntos.enc")).puntos;
  // Simula una muerte justo después de escribir el día: quedan restos temporales y faltan estado y puntos.
  await fs.writeFile(path.join(dir, "estado.enc.4242.tmp"), '{"v":1,"iv":"a medias');
  await fs.writeFile(path.join(dir, "dias", "2027-03-11.enc.4242.tmp"), "a medias");
  await fs.unlink(path.join(dir, "estado.enc"));
  await fs.unlink(path.join(dir, "puntos.enc"));
  let r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-11T01:09") });
  assert.equal(r.codigo, 0);
  assert.match(r.salida, /sin lectura nueva/);
  const nombres = Object.keys(await bytesDe(dir));
  assert.ok(nombres.every((n) => !n.endsWith(".tmp")), "los temporales se limpian");
  assert.deepEqual((await abrirArchivo(dir, "dias/2027-03-11.enc")).lecturas.map((x) => x.ts), ["2027-03-11T00:15", "2027-03-11T00:45"]);
  assert.deepEqual((await abrirArchivo(dir, "puntos.enc")).puntos, puntosBuenos);
  assert.deepEqual((await abrirArchivo(dir, "estado.enc")).ultima, L("2027-03-11T00:45", 10.6));
  // El día se escribió pero el estado quedó una lectura atrás: no se duplica la lectura.
  const estadoViejo = await fs.readFile(path.join(dir, "estado.enc"), "utf8");
  sim.sirve(L("2027-03-11T01:15", 10.9));
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-11T01:39") });
  await fs.writeFile(path.join(dir, "estado.enc"), estadoViejo);
  r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-11T01:39") });
  assert.match(r.salida, /lectura nueva guardada/);
  assert.deepEqual((await abrirArchivo(dir, "dias/2027-03-11.enc")).lecturas.map((x) => x.ts), ["2027-03-11T00:15", "2027-03-11T00:45", "2027-03-11T01:15"]);
  assert.equal((await abrirArchivo(dir, "estado.enc")).ultima.ts, "2027-03-11T01:15");
});

test("sin lecturas durante dos días, los puntos se cierran con las dos últimas (la app sigue viendo la última lectura real)", async () => {
  const dir = await nuevo();
  for (const [ahora, lectura] of [["2027-03-10T08:39", L("2027-03-10T08:15", 10.0)], ["2027-03-10T09:09", L("2027-03-10T08:45", 10.4)], ["2027-03-10T09:39", L("2027-03-10T09:15", 10.6)]]) {
    sim.sirve(lectura);
    await correr(sim, dir, { ahora: ahoraDeLocal(ahora) });
  }
  assert.equal((await abrirArchivo(dir, "puntos.enc")).puntos.length, 1);
  sim.cepm = { estado: 502, cuerpo: "" };
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-11T23:39") });
  assert.equal((await abrirArchivo(dir, "puntos.enc")).puntos.length, 1);
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-12T00:09") });
  assert.deepEqual((await abrirArchivo(dir, "puntos.enc")).puntos.map((x) => x.ts), ["2027-03-10T08:15", "2027-03-10T08:45", "2027-03-10T09:15"]);
});

// ---------- Cambios hechos en la app: incidencias de GitHub (Adenda C1) ----------
const APARATOS = [
  { id: "a1", nombre: "Nevera de prueba", watts: 150, horas: 8, cantidad: 1, zona: "Cocina", uso: "fijo", creado: 1 },
  { id: "a2", nombre: "Abanico inventado", watts: 60, horas: 10, cantidad: 2, zona: null, uso: "programado", creado: 2 }
];

test("comandos por incidencia: se aplican los del dueño, se cierran, y todo lo demás se ignora y se deja como está", async () => {
  const dir = await nuevo();
  sim.sirve(L("2027-03-10T08:00", 1000.0));
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T08:09") });
  const config = { tarifa: 25.5, limiteDiarioKwh: 40, presupuestoMensual: 9000, diasAvisoSaldo: 4, avisosConCifras: false, avisosPorCorreo: true };
  const sobreConfig = await sobre(dir, { v: 1, tipo: "config", rev: 500, datos: { config } });
  const sobreAparatos = await sobre(dir, { v: 1, tipo: "aparatos", rev: 500, datos: { aparatos: APARATOS } });
  const trampa = await sobre(dir, { v: 1, tipo: "config", rev: 99999, datos: { config: Object.assign({}, config, { tarifa: 1 }) } });
  const deOtraClave = await sobre(dir, { v: 1, tipo: "config", rev: 99999, datos: { config } }, "la clave de otra persona");
  // Líneas mezcladas: válidas, basura, vacías, un sobre que no descifra y finales de línea de Windows.
  const mezclada = sim.nuevaIncidencia({ body: ["", sobreConfig, "esto es basura, no un sobre", '{"v":1,"iv":"AAAA","ct":"BBBB"}', "", sobreAparatos + "\r", deOtraClave, "   "].join("\n") });
  const deOtroAutor = sim.nuevaIncidencia({ login: "una-persona-cualquiera", body: trampa });
  const pull = sim.nuevaIncidencia({ pull: true, body: trampa });
  const soloBasura = sim.nuevaIncidencia({ body: "hola\n{no json}\n" + deOtraClave });
  const otroTitulo = sim.nuevaIncidencia({ title: "Una pregunta [app]", body: trampa });
  const sinCuerpo = sim.nuevaIncidencia({ body: null });
  const prueba = sim.nuevaIncidencia({ login: DUENO.toUpperCase(), title: "[app] aviso de prueba", body: await sobre(dir, { v: 1, tipo: "prueba", rev: 600 }) });

  sim.sirve(L("2027-03-10T08:30", 1000.2));
  const r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T08:39"), prohibidos: ["Nevera de prueba", "Abanico", "Cocina", "una-persona-cualquiera"] });
  assert.equal(r.codigo, 0);
  assert.match(r.salida, /cambios de la app: 3 aplicados, 0 ignorados/);
  assert.match(r.salida, /lectura nueva guardada/);
  assert.deepEqual(await abrirArchivo(dir, "config.enc"), { v: 1, rev: 500, config });
  assert.deepEqual(await abrirArchivo(dir, "aparatos.enc"), { v: 1, rev: 500, aparatos: APARATOS });
  assert.equal(mezclada.state, "closed");
  assert.equal(prueba.state, "closed", "el autor se compara sin distinguir mayúsculas");
  for (const intacta of [deOtroAutor, pull, soloBasura, otroTitulo, sinCuerpo]) assert.equal(intacta.state, "open");
  // El aviso de prueba sale por los dos medios.
  assert.deepEqual(titulos(), ["Aviso de prueba"]);
  assert.deepEqual(correos().map((i) => [i.title, i.body, i.state]), [[CORREO_TITULO, CORREO_CONSUMO, "closed"]]);
  // La API se consulta como pide la Adenda y con el token.
  const lista = sim.peticionesGitHub.find((p) => p.metodo === "GET");
  assert.match(lista.ruta, /^\/repos\/Pruebas\/consumo\/issues\?state=open&per_page=50/);
  assert.ok(sim.peticionesGitHub.every((p) => p.autorizacion === "Bearer " + TOKEN));

  // Repetición de un sobre viejo (copia exacta) y un sobre nuevo con rev más antiguo: no se aplican; la incidencia se cierra.
  const masViejo = await sobre(dir, { v: 1, tipo: "config", rev: 100, datos: { config: Object.assign({}, config, { tarifa: 2 }) } });
  const repetida = sim.nuevaIncidencia({ body: sobreConfig + "\n" + masViejo + "\n" + (await sobre(dir, { v: 1, tipo: "prueba", rev: 600 })) });
  sim.publicados = [];
  let r2 = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:09") });
  assert.match(r2.salida, /cambios de la app: 1 aplicados, 2 ignorados/); // solo el aviso de prueba (sobre nuevo)
  assert.deepEqual(await abrirArchivo(dir, "config.enc"), { v: 1, rev: 500, config });
  assert.equal(repetida.state, "closed");
  // Un sobre ya procesado que reaparece (copia exacta) no repite ni el aviso de prueba.
  sim.nuevaIncidencia({ body: prueba.body });
  sim.publicados = [];
  r2 = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:39") });
  assert.match(r2.salida, /cambios de la app: 0 aplicados, 1 ignorados/);
  assert.equal(sim.publicados.length, 0);
  // Un rev mayor sí se aplica.
  const config2 = Object.assign({}, config, { tarifa: 26 });
  sim.nuevaIncidencia({ body: await sobre(dir, { v: 1, tipo: "config", rev: 501, datos: { config: config2 } }) });
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T10:09") });
  assert.deepEqual(await abrirArchivo(dir, "config.enc"), { v: 1, rev: 501, config: config2 });
  assert.deepEqual(await abrirArchivo(dir, "aparatos.enc"), { v: 1, rev: 500, aparatos: APARATOS });
});

test("comandos que no cumplen el esquema: se ignoran sin fallar y no cambian nada", async () => {
  const dir = await nuevo();
  sim.sirve(L("2027-03-10T08:00", 1000.0));
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T08:09") });
  const base = { tarifa: 20, limiteDiarioKwh: null, presupuestoMensual: null, diasAvisoSaldo: 3, avisosConCifras: true, avisosPorCorreo: true };
  const ap = (cambio) => [Object.assign({ id: "x", nombre: "Cosa", watts: 10, horas: 1, cantidad: 1, zona: "Sala", uso: "fijo", creado: 1 }, cambio)];
  const malos = [
    { v: 1, tipo: "config", rev: 900, datos: { config: Object.assign({}, base, { tarifa: -1 }) } },
    { v: 1, tipo: "config", rev: 900, datos: { config: Object.assign({}, base, { tarifa: "20" }) } },
    { v: 1, tipo: "config", rev: 900, datos: { config: Object.assign({}, base, { limiteDiarioKwh: -2 }) } },
    { v: 1, tipo: "config", rev: 900, datos: { config: Object.assign({}, base, { avisosConCifras: "no" }) } },
    { v: 1, tipo: "config", rev: 900, datos: {} },
    { v: 1, tipo: "config", datos: { config: base } },
    { v: 1, tipo: "config", rev: -5, datos: { config: base } },
    { v: 2, tipo: "config", rev: 900, datos: { config: base } },
    { v: 1, tipo: "borrar-todo", rev: 900, datos: {} },
    { v: 1, tipo: "aparatos", rev: 900, datos: { aparatos: ap({ nombre: "x".repeat(81) }) } },
    { v: 1, tipo: "aparatos", rev: 900, datos: { aparatos: ap({ watts: -3 }) } },
    { v: 1, tipo: "aparatos", rev: 900, datos: { aparatos: ap({ uso: "a veces" }) } },
    { v: 1, tipo: "aparatos", rev: 900, datos: { aparatos: ap({ horas: null }) } },
    { v: 1, tipo: "aparatos", rev: 900, datos: { aparatos: Array.from({ length: 201 }, (x, i) => ap({ id: "n" + i })[0]) } },
    { v: 1, tipo: "aparatos", rev: 900, datos: { aparatos: "ninguno" } },
    { v: 1, tipo: "lecturas", rev: 900, datos: { lecturas: [{ ts: "2027-3-1T08:00", lectura: 1, corte: null }] } },
    { v: 1, tipo: "lecturas", rev: 900, datos: { lecturas: [{ ts: "2027-02-30T08:00", lectura: 1, corte: null }] } },
    { v: 1, tipo: "lecturas", rev: 900, datos: { lecturas: [{ ts: "2027-03-01T08:00", lectura: -1, corte: null }] } },
    { v: 1, tipo: "lecturas", rev: 900, datos: { lecturas: [{ ts: "2027-03-01T08:00", lectura: 1, corte: "no" }] } },
    [1, 2, 3], "texto", null, 42
  ];
  const lineas = [];
  for (const m of malos) lineas.push(await sobre(dir, m));
  const inc = sim.nuevaIncidencia({ body: lineas.join("\n") });
  const antes = enc(await bytesDe(dir));
  const r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T08:39") });
  assert.equal(r.codigo, 0);
  assert.match(r.salida, new RegExp("cambios de la app: 0 aplicados, " + malos.length + " ignorados"));
  assert.equal(inc.state, "closed", "descifraron, así que la incidencia se cierra");
  const despues = enc(await bytesDe(dir));
  for (const n of ["config.enc", "aparatos.enc", "puntos.enc", "dias/2027-03-10.enc"]) assert.equal(despues[n], antes[n], n);
  assert.deepEqual(Object.keys(despues).sort(), Object.keys(antes).sort());
});

test("importación de lecturas: se fusiona en los días (gana lo que ya había) y los puntos se reconstruyen", async () => {
  const dir = await nuevo();
  sim.sirve(L("2027-03-10T08:00", 1000.0, 1200));
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T08:09") });
  const importadas = [
    L("2027-03-08T20:10", 980.0, 1100), L("2027-03-08T22:40", 981.2, 1100), L("2027-03-09T06:20", 985.0, 1100),
    L("2027-03-09T06:50", 985.1, 1200), L("2027-03-10T07:20", 999.0, 1200),
    L("2027-03-10T08:00", 555.5, 1200) // mismo ts que una lectura ya guardada: gana la existente
  ];
  const inc = sim.nuevaIncidencia({ body: await sobre(dir, { v: 1, tipo: "lecturas", rev: 700, datos: { lecturas: importadas } }) });
  sim.sirve(L("2027-03-10T08:30", 1000.3, 1200));
  const r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T08:39") });
  assert.match(r.salida, /importación aplicada: puntos de control reconstruidos/);
  assert.equal(inc.state, "closed");
  const d8 = (await abrirArchivo(dir, "dias/2027-03-08.enc")).lecturas;
  const d9 = (await abrirArchivo(dir, "dias/2027-03-09.enc")).lecturas;
  const d10 = (await abrirArchivo(dir, "dias/2027-03-10.enc")).lecturas;
  assert.deepEqual(d8, importadas.slice(0, 2));
  assert.deepEqual(d9, importadas.slice(2, 4));
  assert.deepEqual(d10, [L("2027-03-10T07:20", 999.0, 1200), L("2027-03-10T08:00", 1000.0, 1200), L("2027-03-10T08:30", 1000.3, 1200)]);
  assert.deepEqual((await abrirArchivo(dir, "puntos.enc")).puntos, reconstruir(d8.concat(d9, d10), "2027-03-10"));
  assert.deepEqual((await abrirArchivo(dir, "estado.enc")).ultima, L("2027-03-10T08:30", 1000.3, 1200));
  assert.equal(sim.publicados.length, 0, "una importación no genera avisos de recarga antiguos");
  // Repetir la misma importación (sobre nuevo) no cambia ningún archivo de día.
  const antes = enc(await bytesDe(dir));
  sim.nuevaIncidencia({ body: await sobre(dir, { v: 1, tipo: "lecturas", rev: 701, datos: { lecturas: importadas } }) });
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T08:39") });
  const despues = enc(await bytesDe(dir));
  for (const n of Object.keys(antes)) if (n.startsWith("dias/") || n === "puntos.enc") assert.equal(despues[n], antes[n], n);
});

test("API de GitHub caída, 403, sin respuesta, respuesta rara o sin token: mensaje genérico y la corrida sigue", async () => {
  const dir = await nuevo();
  sim.sirve(L("2027-03-10T08:00", 1000.0));
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T08:09") });
  const config = { tarifa: 31, limiteDiarioKwh: null, presupuestoMensual: null, diasAvisoSaldo: 3, avisosConCifras: true, avisosPorCorreo: true };
  const inc = sim.nuevaIncidencia({ body: await sobre(dir, { v: 1, tipo: "config", rev: 800, datos: { config } }) });
  const casos = [
    [{ estado: 500 }, /no se pudieron consultar \(GitHub respondió HTTP 500\)/, {}],
    [{ estado: 403 }, /no se pudieron consultar \(GitHub respondió HTTP 403\)/, {}],
    ["colgar", /no se pudieron consultar \(GitHub no respondió a tiempo\)/, { GITHUB_LIMITE_MS: "250" }],
    ["basura", /no se pudieron consultar \(GitHub devolvió una respuesta que no entiendo\)/, {}],
    [null, /no se pudieron consultar \(no hubo conexión con GitHub( \[[A-Z0-9_]+\])?\)/, { GITHUB_API_BASE: "http://127.0.0.1:9" }]
  ];
  let minuto = 15;
  for (const [falla, patron, entorno] of casos) {
    sim.githubFalla = falla;
    sim.sirve(L("2027-03-10T09:" + minuto, 1000.0 + minuto / 100));
    const r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:" + (minuto + 5)), entorno, prohibidos: ["mensaje de error de la API", "no es JSON"] });
    assert.equal(r.codigo, 0);
    assert.match(r.salida, patron);
    assert.match(r.salida, /lectura nueva guardada/);
    assert.equal((await latidoDe(dir)).resultado, "ok");
    minuto += 6;
  }
  sim.githubFalla = null;
  let r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:50"), sinGitHub: true });
  assert.equal(r.codigo, 0);
  assert.match(r.salida, /cambios de la app: sin acceso a GitHub en esta corrida \(falta GITHUB_TOKEN\); se omiten/);
  assert.equal(inc.state, "open");
  assert.equal((await abrirArchivo(dir, "config.enc")).rev, 0);
  // No se pudo cerrar la incidencia: el cambio queda aplicado, no se repite, y se cierra en la corrida siguiente.
  sim.githubFallaCerrar = true;
  r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:55") });
  assert.match(r.salida, /cambios de la app: 1 aplicados, 0 ignorados/);
  assert.match(r.salida, /no se pudo cerrar una incidencia \(GitHub respondió HTTP 502\)/);
  assert.equal(inc.state, "open");
  assert.equal((await abrirArchivo(dir, "config.enc")).rev, 800);
  sim.githubFallaCerrar = false;
  r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T09:58") });
  assert.match(r.salida, /cambios de la app: 0 aplicados, 1 ignorados/);
  assert.equal(inc.state, "closed");
});

test("con CERRAR_DESPUES las incidencias se cierran en un paso aparte (tras el push de los datos)", async () => {
  const dir = await nuevo();
  sim.sirve(L("2027-03-10T08:00", 1000.0));
  await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T08:09") });
  const inc = sim.nuevaIncidencia({ number: 37, body: await sobre(dir, { v: 1, tipo: "prueba", rev: 1 }) });
  const archivo = path.join(await carpetaTemporal(), "cerrar.json");
  let r = await correr(sim, dir, { ahora: ahoraDeLocal("2027-03-10T08:39"), entorno: { CERRAR_DESPUES: archivo } });
  assert.equal(r.codigo, 0);
  assert.equal(inc.state, "open");
  assert.deepEqual(JSON.parse(await fs.readFile(archivo, "utf8")), [37]);
  r = await correr(sim, dir, { argumentos: ["--cerrar"], entorno: { CERRAR_DESPUES: archivo } });
  assert.equal(r.codigo, 0);
  assert.match(r.salida, /incidencias cerradas: 1/);
  assert.equal(inc.state, "closed");
  // Sin archivo (no había nada que cerrar): no hace nada y no falla.
  r = await correr(sim, dir, { argumentos: ["--cerrar"], entorno: { CERRAR_DESPUES: archivo + ".no-existe" } });
  assert.equal(r.codigo, 0);
});
