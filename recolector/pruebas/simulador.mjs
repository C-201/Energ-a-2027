// Servidor HTTP local que hace de CEPM, de ntfy y de la API de GitHub. Nada sale a internet en las pruebas.
// Todos los datos son INVENTADOS (medidor 1234567, repositorio pruebas/consumo).
import http from "node:http";
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { derivarClaves, cifrar, descifrar } from "../lib/cripto.mjs";

export const AQUI = path.dirname(fileURLToPath(import.meta.url));
export const RECOLECTOR = path.join(AQUI, "..", "recolectar.mjs");
export const VIGILANTE = path.join(AQUI, "..", "vigilar.mjs");

export const CLAVE = "clave inventada para pruebas 7421";
export const MEDIDOR = "1234567";
export const TOKEN = "ghs_tokenInventadoParaPruebas0000";
export const DUENO = "Pruebas";
export const REPO = "Pruebas/consumo";

const MESES_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MESES_ES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
export const conMiles = (n, d = 1) => n.toFixed(d).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

// "2027-01-03T09:45" → "2027-Jan-03 09:45" (como lo escribe CEPM) o con el mes en español.
export function fechaCepm(ts, { espanol = false } = {}) {
  const mes = (espanol ? MESES_ES : MESES_EN)[Number(ts.slice(5, 7)) - 1];
  return ts.slice(0, 4) + "-" + mes + "-" + ts.slice(8, 10) + " " + ts.slice(11, 16);
}

// Página con la misma tabla de dos columnas que describe la especificación (4.2), rodeada de lo habitual en una web.
export function paginaCepm({ ts, lectura, corte, medidor = MEDIDOR, espanol = false, fechaTexto = null, lecturaTexto = null, corteTexto = null }) {
  const balance = corte == null ? 0 : corte - lectura;
  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><title>Consulta de Balance</title>
<style>td { padding: 4px } .balance { color: #060 }</style>
<script>var Lectura = "0"; function consultar(){ return "Fecha del Balance"; }</script></head>
<body>
<h1>Consulta de Balance Prepago</h1>
<form method="get" action="/balance"><label>Medidor</label> <input type="text" name="Medidor" value="${medidor}">
<input type="submit" name="btnConsultar" value="Consultar"></form>
<table class="table">
  <tr><td>Medidor</td><td>${medidor}</td></tr>
  <tr><td>Fecha del Balance</td><td>${fechaTexto != null ? fechaTexto : fechaCepm(ts, { espanol })}</td></tr>
  <tr><td>Balance</td><td>${conMiles(balance)}kWh</td></tr>
  <tr><td>Lectura</td><td>${lecturaTexto != null ? lecturaTexto : conMiles(lectura) + "kWh"}</td></tr>
  <tr><td>Suspensi&oacute;n al llegar a</td><td>${corteTexto != null ? corteTexto : (corte == null ? "" : conMiles(corte) + "kWh")}</td></tr>
  <tr><td>Fecha aproximada de corte*</td><td>2031-Mar-09 17:42</td></tr>
</table>
<p>* Fecha estimada seg&uacute;n su consumo promedio. Actualizado 2030-Feb-02 02:02.</p>
</body></html>`;
}

function leerCuerpo(req) {
  return new Promise((resolver) => {
    const trozos = [];
    req.on("data", (t) => trozos.push(t));
    req.on("end", () => resolver(Buffer.concat(trozos).toString("utf8")));
    req.on("error", () => resolver(""));
  });
}

export async function crearSimulador() {
  const sim = {
    // CEPM: `cepm` es la respuesta fija; `colaCepm` respuestas de un solo uso que van antes.
    cepm: { estado: 500, cuerpo: "sin configurar" },
    colaCepm: [],
    peticionesCepm: [],
    // ntfy
    publicados: [],          // { canal, titulo, prioridad, etiquetas, texto, cabeceras }
    ntfyFalla: 0,            // cuántas publicaciones siguientes fallan
    ntfyEstadoFallo: 500,
    // GitHub
    incidencias: [],         // { number, title, user:{login}, body, state, pull_request? }
    peticionesGitHub: [],    // { metodo, ruta, autorizacion }
    githubFalla: null,       // null | { estado } | "colgar" | "basura"   (para TODAS las peticiones)
    githubFallaCerrar: false,
    colgadas: new Set()
  };

  const servidor = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const ruta = url.pathname;
    try {
      if (ruta === "/balance") {
        sim.peticionesCepm.push({ query: url.search, agente: req.headers["user-agent"] || "" });
        const r = sim.colaCepm.length ? sim.colaCepm.shift() : sim.cepm;
        if (r.colgar) { sim.colgadas.add(res); return; } // nunca responde: el cliente agota su tiempo
        res.writeHead(r.estado || 200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(r.cuerpo == null ? "" : r.cuerpo);
        return;
      }
      if (ruta.startsWith("/repos/")) {
        const cuerpo = await leerCuerpo(req);
        sim.peticionesGitHub.push({ metodo: req.method, ruta: ruta + url.search, autorizacion: req.headers.authorization || "" });
        if (sim.githubFalla === "colgar") { sim.colgadas.add(res); return; }
        if (sim.githubFalla === "basura") { res.writeHead(200, { "Content-Type": "application/json" }); res.end("<html>no es JSON</html>"); return; }
        if (sim.githubFalla) { res.writeHead(sim.githubFalla.estado, { "Content-Type": "application/json" }); res.end(JSON.stringify({ message: "mensaje de error de la API que no debe imprimirse" })); return; }
        const m = /^\/repos\/([^/]+\/[^/]+)\/issues(?:\/(\d+))?$/.exec(ruta);
        if (!m || m[1] !== REPO) { res.writeHead(404); res.end("{}"); return; }
        if (req.method === "GET" && !m[2]) {
          // Como la API real: las incidencias abiertas incluyen los pull requests. (No se filtra por autor a propósito:
          // así se comprueba que el recolector lo filtra por su cuenta.)
          const abiertas = sim.incidencias.filter((i) => i.state === "open").sort((a, b) => b.number - a.number);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(abiertas));
          return;
        }
        if (req.method === "PATCH" && m[2]) {
          if (sim.githubFallaCerrar) { res.writeHead(502); res.end("{}"); return; }
          const inc = sim.incidencias.find((i) => i.number === Number(m[2]));
          if (!inc) { res.writeHead(404); res.end("{}"); return; }
          Object.assign(inc, JSON.parse(cuerpo));
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(inc));
          return;
        }
        if (req.method === "POST" && !m[2]) {
          const datos = JSON.parse(cuerpo);
          const inc = { number: sim.siguienteNumero(), title: datos.title, body: datos.body, user: { login: "github-actions[bot]" }, state: "open", creadaPorApi: true };
          sim.incidencias.push(inc);
          res.writeHead(201, { "Content-Type": "application/json" });
          res.end(JSON.stringify(inc));
          return;
        }
        res.writeHead(405); res.end("{}");
        return;
      }
      if (req.method === "POST" && /^\/[A-Za-z0-9_-]+$/.test(ruta)) {
        const texto = await leerCuerpo(req);
        if (sim.ntfyFalla > 0) { sim.ntfyFalla--; res.writeHead(sim.ntfyEstadoFallo); res.end('{"error":"limite"}'); return; }
        sim.publicados.push({ canal: ruta.slice(1), titulo: req.headers.title || "", prioridad: req.headers.priority || "", etiquetas: req.headers.tags || "", texto, cabeceras: req.headers });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: "abc", event: "message", topic: ruta.slice(1) }));
        return;
      }
      res.writeHead(404); res.end("no");
    } catch (e) {
      res.writeHead(500); res.end("error del simulador");
    }
  });
  await new Promise((r) => servidor.listen(0, "127.0.0.1", r));
  const puerto = servidor.address().port;
  sim.base = "http://127.0.0.1:" + puerto;
  sim.siguienteNumero = () => sim.incidencias.reduce((m, i) => Math.max(m, i.number), 0) + 1;
  sim.nuevaIncidencia = ({ title = "[app] cambio", login = DUENO, body = "", pull = false, number = null }) => {
    const inc = { number: number == null ? sim.siguienteNumero() : number, title, body, user: { login }, state: "open" };
    if (pull) inc.pull_request = { url: "https://example.invalid/pull" };
    sim.incidencias.push(inc);
    return inc;
  };
  sim.sirve = (lectura, opciones = {}) => { sim.cepm = { estado: 200, cuerpo: paginaCepm(Object.assign({}, lectura, opciones)) }; };
  sim.cerrar = async () => {
    for (const r of sim.colgadas) { try { r.destroy(); } catch (e) { /* nada */ } }
    servidor.closeAllConnections?.();
    await new Promise((r) => servidor.close(r));
  };
  return sim;
}

export async function carpetaTemporal(prefijo = "consumo-prueba-") {
  return fs.mkdtemp(path.join(os.tmpdir(), prefijo));
}

// Título tal como lo vería ntfy: decodifica RFC 2047 (=?UTF-8?B?…?=).
export function tituloLegible(cabecera) {
  const m = /^=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=$/.exec(cabecera);
  return m ? Buffer.from(m[1], "base64").toString("utf8") : cabecera;
}

// Ejecuta una corrida completa (proceso aparte, como en GitHub Actions) y devuelve { codigo, salida }.
// Comprueba SIEMPRE que la salida no contiene ningún valor prohibido (cero fugas en el registro público).
export async function correr(sim, dir, { ahora, guion = RECOLECTOR, argumentos = [], entorno = {}, prohibidos = [], sinGitHub = false } = {}) {
  const env = {
    PATH: process.env.PATH,
    CLAVE_DATOS: CLAVE,
    MEDIDOR,
    DIR_DATOS: dir,
    CEPM_URL_BASE: sim.base + "/balance",
    NTFY_BASE: sim.base,
    CEPM_ESPERAS_MS: "0,0",
    CEPM_LIMITE_MS: "1500",
    NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost"
  };
  if (!sinGitHub) Object.assign(env, { GITHUB_TOKEN: TOKEN, GITHUB_REPOSITORY: REPO, GITHUB_REPOSITORY_OWNER: DUENO, GITHUB_API_BASE: sim.base });
  if (ahora) env.AHORA = ahora;
  Object.assign(env, entorno);
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  const r = await new Promise((resolver, rechazar) => {
    const hijo = spawn(process.execPath, [guion, ...argumentos], { env, stdio: ["ignore", "pipe", "pipe"] });
    let salida = "";
    let errores = "";
    hijo.stdout.on("data", (t) => { salida += t; });
    hijo.stderr.on("data", (t) => { errores += t; });
    hijo.on("error", rechazar);
    hijo.on("close", (codigo) => resolver({ codigo, salida, errores }));
  });
  const todo = r.salida + "\n" + r.errores;
  const vetados = new Set([CLAVE, MEDIDOR, TOKEN, "Medidor=", sim.base + "/balance?", ...prohibidos]);
  if (env.CLAVE_DATOS) vetados.add(String(env.CLAVE_DATOS).trim());
  if (env.MEDIDOR) vetados.add(String(env.MEDIDOR).trim());
  // Nombres de canal, derivados de la clave y de la sal que haya en la carpeta.
  try {
    const sal = JSON.parse(await fs.readFile(path.join(dir, "sal.json"), "utf8"));
    for (const clave of new Set([CLAVE, env.CLAVE_DATOS].filter(Boolean))) {
      const claves = await derivarClaves(clave, sal.sal, sal.iter);
      vetados.add(claves.canal("avisos"));
      vetados.add(claves.canal("comandos"));
    }
  } catch (e) { /* sin sal: no hay canales */ }
  for (const p of sim.publicados) { vetados.add(p.canal); if (p.texto.length > 12) vetados.add(p.texto); }
  for (const i of sim.incidencias) { if (i.body && !i.creadaPorApi) for (const l of i.body.split("\n")) if (l.trim().length > 12) vetados.add(l.trim()); }
  for (const v of vetados) {
    if (v && String(v).length >= 3) assert.ok(!todo.includes(String(v)), "FUGA en el registro: aparece un valor prohibido (" + String(v).slice(0, 4) + "…)\n" + todo);
  }
  // Ninguna marca de tiempo de lectura ni cifra con decimales (lecturas, balances, kWh) debe aparecer en el registro.
  assert.ok(!/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?!:)/.test(todo), "FUGA: hay una marca de tiempo de lectura en el registro\n" + todo);
  assert.ok(!/\d[\d,]*\.\d/.test(todo), "FUGA: hay una cifra con decimales en el registro\n" + todo);
  assert.ok(!/https?:\/\//.test(todo), "FUGA: hay una dirección en el registro\n" + todo);
  assert.equal(r.errores, "", "no se esperaba nada en stderr:\n" + r.errores);
  return { codigo: r.codigo, salida: r.salida, todo };
}

// Lee y descifra un archivo de la carpeta de datos con la clave de prueba (null si no existe).
export async function abrirArchivo(dir, nombre, clave = CLAVE) {
  let texto;
  try { texto = await fs.readFile(path.join(dir, nombre), "utf8"); } catch (e) { return null; }
  const sal = JSON.parse(await fs.readFile(path.join(dir, "sal.json"), "utf8"));
  return descifrar(await derivarClaves(clave, sal.sal, sal.iter), texto);
}

export async function clavesDe(dir, clave = CLAVE) {
  const sal = JSON.parse(await fs.readFile(path.join(dir, "sal.json"), "utf8"));
  return derivarClaves(clave, sal.sal, sal.iter);
}

// Sobre cifrado de un comando, como lo haría la app.
export async function sobre(dir, comando, clave = CLAVE) {
  return cifrar(await clavesDe(dir, clave), comando);
}

export async function bytesDe(dir) {
  const salida = {};
  const recorrer = async (carpeta, prefijo) => {
    for (const e of await fs.readdir(carpeta, { withFileTypes: true })) {
      if (e.isDirectory()) await recorrer(path.join(carpeta, e.name), prefijo + e.name + "/");
      else salida[prefijo + e.name] = await fs.readFile(path.join(carpeta, e.name), "utf8");
    }
  };
  await recorrer(dir, "");
  return salida;
}

// Hora local (UTC−4) "AAAA-MM-DDTHH:MM" → ISO UTC para AHORA.
export function ahoraDeLocal(tsLocal) {
  return new Date(Date.UTC(+tsLocal.slice(0, 4), +tsLocal.slice(5, 7) - 1, +tsLocal.slice(8, 10), +tsLocal.slice(11, 13) + 4, +tsLocal.slice(14, 16))).toISOString();
}
