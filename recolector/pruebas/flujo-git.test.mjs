// El git de los flujos de trabajo (recolector/datos.sh) contra un repositorio remoto LOCAL de mentira:
// rama huérfana la primera vez, commit solo si hay cambios, reintento cuando el remoto se adelantó,
// identidad genérica, y que la rama `datos` no arrastra nada de la rama principal (ni docs/).
// Lo que NO se puede probar aquí es GitHub Actions en sí (actions/checkout, permisos del token, horarios).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { carpetaTemporal, AQUI } from "./simulador.mjs";

const GUION = path.join(AQUI, "..", "datos.sh");

function hayGit() {
  try { execFileSync("git", ["--version"], { stdio: "ignore" }); execFileSync("bash", ["--version"], { stdio: "ignore" }); return true; } catch (e) { return false; }
}

function entornoGit(casa) {
  return { PATH: process.env.PATH, HOME: casa, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GITHUB_REF_NAME: "main" };
}
function git(cwd, casa, ...args) {
  return execFileSync("git", args, { cwd, env: entornoGit(casa), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
function guion(cwd, casa, ...args) {
  try {
    return { codigo: 0, salida: execFileSync("bash", [GUION, ...args], { cwd, env: entornoGit(casa), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) };
  } catch (e) {
    return { codigo: e.status, salida: String(e.stdout || "") + String(e.stderr || "") };
  }
}

// Un "GitHub" local con rama principal (docs/ y recolector/), y la forma de clonarlo como actions/checkout (profundidad 1).
async function montar() {
  const raiz = await carpetaTemporal("consumo-git-");
  const casa = path.join(raiz, "casa");
  await fs.mkdir(casa);
  const remoto = path.join(raiz, "remoto.git");
  git(raiz, casa, "init", "--quiet", "--bare", "--initial-branch=main", remoto);
  const semilla = path.join(raiz, "semilla");
  git(raiz, casa, "init", "--quiet", "--initial-branch=main", semilla);
  await fs.mkdir(path.join(semilla, "docs"));
  await fs.mkdir(path.join(semilla, "recolector"));
  await fs.writeFile(path.join(semilla, "docs", "index.html"), "<p>app</p>\n");
  await fs.writeFile(path.join(semilla, "recolector", "x.mjs"), "// código\n");
  git(semilla, casa, "add", "-A");
  git(semilla, casa, "-c", "user.name=alguien", "-c", "user.email=alguien@example.invalid", "commit", "--quiet", "-m", "inicio");
  git(semilla, casa, "push", "--quiet", remoto, "main");
  let n = 0;
  const clonar = () => {
    const dir = path.join(raiz, "corrida-" + (++n));
    git(raiz, casa, "clone", "--quiet", "--depth=1", "--branch", "main", "file://" + remoto, dir);
    return dir;
  };
  return { raiz, casa, remoto, clonar };
}

test("rama `datos`: huérfana la primera vez, commits solo con cambios, autor y mensaje genéricos", { skip: !hayGit() && "hace falta git y bash" }, async () => {
  const m = await montar();
  // Primera corrida: la rama no existe.
  let c = m.clonar();
  let r = guion(c, m.casa, "preparar", "_datos");
  assert.equal(r.codigo, 0, r.salida);
  assert.match(r.salida, /rama de datos nueva \(primera corrida\)/);
  assert.deepEqual((await fs.readdir(path.join(c, "_datos"))).filter((x) => x !== ".git"), [], "la rama nace vacía");
  await fs.mkdir(path.join(c, "_datos", "dias"));
  await fs.writeFile(path.join(c, "_datos", "sal.json"), '{"v":1}\n');
  await fs.writeFile(path.join(c, "_datos", "latido.json"), '{"n":1}\n');
  await fs.writeFile(path.join(c, "_datos", "dias", "2027-03-10.enc"), "sobre-1\n");
  await fs.writeFile(path.join(c, "_datos", "estado.enc.77.tmp"), "a medias");
  r = guion(c, m.casa, "guardar", "_datos", "Datos actualizados");
  assert.equal(r.codigo, 0, r.salida);
  assert.match(r.salida, /datos guardados/);
  assert.equal(git(m.remoto, m.casa, "ls-tree", "-r", "--name-only", "datos"), "dias/2027-03-10.enc\nlatido.json\nsal.json");
  assert.equal(git(m.remoto, m.casa, "rev-list", "--count", "datos"), "1");
  assert.equal(git(m.remoto, m.casa, "log", "-1", "--format=%an <%ae>|%cn <%ce>|%s|%P", "datos"),
    "recolector <recolector@users.noreply.github.com>|recolector <recolector@users.noreply.github.com>|Datos actualizados|", "huérfana: sin commit padre");
  assert.equal(git(m.remoto, m.casa, "ls-tree", "-r", "--name-only", "main"), "docs/index.html\nrecolector/x.mjs", "la rama principal no se toca");
  assert.equal(git(m.remoto, m.casa, "rev-list", "--count", "main"), "1");
  // El checkout principal de la corrida sigue intacto (docs/ no se toca desde la rama de datos).
  assert.equal(await fs.readFile(path.join(c, "docs", "index.html"), "utf8"), "<p>app</p>\n");

  // Segunda corrida: la rama ya existe.
  c = m.clonar();
  r = guion(c, m.casa, "preparar", "_datos");
  assert.equal(r.codigo, 0, r.salida);
  assert.match(r.salida, /rama de datos lista/);
  assert.equal(await fs.readFile(path.join(c, "_datos", "dias", "2027-03-10.enc"), "utf8"), "sobre-1\n");
  await assert.rejects(fs.access(path.join(c, "_datos", "docs")));
  r = guion(c, m.casa, "guardar", "_datos", "Datos actualizados");
  assert.match(r.salida, /sin cambios que guardar/);
  assert.equal(git(m.remoto, m.casa, "rev-list", "--count", "datos"), "1", "sin cambios no hay commit");
  await fs.writeFile(path.join(c, "_datos", "latido.json"), '{"n":2}\n');
  r = guion(c, m.casa, "guardar", "_datos", "Datos actualizados");
  assert.equal(r.codigo, 0, r.salida);
  assert.equal(git(m.remoto, m.casa, "rev-list", "--count", "datos"), "2");
  assert.equal(git(m.remoto, m.casa, "show", "datos:latido.json"), '{"n":2}');
});

test("si otra corrida empujó antes, se reordena encima y se reintenta (gana lo más reciente en el mismo archivo)", { skip: !hayGit() && "hace falta git y bash" }, async () => {
  const m = await montar();
  let c = m.clonar();
  guion(c, m.casa, "preparar", "_datos");
  await fs.writeFile(path.join(c, "_datos", "latido.json"), '{"n":1}\n');
  guion(c, m.casa, "guardar", "_datos", "Datos actualizados");
  // Dos corridas parten del mismo punto.
  const a = m.clonar();
  const b = m.clonar();
  guion(a, m.casa, "preparar", "_datos");
  guion(b, m.casa, "preparar", "_datos");
  await fs.writeFile(path.join(a, "_datos", "latido.json"), '{"n":"A"}\n');
  await fs.writeFile(path.join(a, "_datos", "solo-de-a.enc"), "A\n");
  assert.equal(guion(a, m.casa, "guardar", "_datos", "Datos actualizados").codigo, 0);
  await fs.writeFile(path.join(b, "_datos", "latido.json"), '{"n":"B"}\n');
  await fs.writeFile(path.join(b, "_datos", "solo-de-b.enc"), "B\n");
  const r = guion(b, m.casa, "guardar", "_datos", "Datos actualizados");
  assert.equal(r.codigo, 0, r.salida);
  assert.match(r.salida, /el push no entró \(intento 1 de 4\)/);
  assert.match(r.salida, /datos guardados/);
  assert.equal(git(m.remoto, m.casa, "show", "datos:latido.json"), '{"n":"B"}');
  assert.equal(git(m.remoto, m.casa, "ls-tree", "-r", "--name-only", "datos"), "latido.json\nsolo-de-a.enc\nsolo-de-b.enc", "no se pierde lo que guardó la otra corrida");
  assert.equal(git(m.remoto, m.casa, "rev-list", "--count", "datos"), "3");
});

test("latido semanal: un commit mínimo en la rama principal, solo de ese archivo", { skip: !hayGit() && "hace falta git y bash" }, async () => {
  const m = await montar();
  const c = m.clonar();
  let r = guion(c, m.casa, "semanal", "docs/latido-semanal.json", "Latido semanal");
  assert.match(r.salida, /sin latido semanal que guardar/);
  await fs.writeFile(path.join(c, "docs", "latido-semanal.json"), '{"v":1,"fecha":"2027-03-10"}\n');
  await fs.writeFile(path.join(c, "docs", "otro-archivo.txt"), "no debe subirse\n");
  guion(c, m.casa, "preparar", "_datos"); // la carpeta de datos convive con el checkout principal
  r = guion(c, m.casa, "semanal", "docs/latido-semanal.json", "Latido semanal");
  assert.equal(r.codigo, 0, r.salida);
  assert.match(r.salida, /latido semanal guardado/);
  assert.equal(git(m.remoto, m.casa, "ls-tree", "-r", "--name-only", "main"), "docs/index.html\ndocs/latido-semanal.json\nrecolector/x.mjs");
  assert.equal(git(m.remoto, m.casa, "log", "-1", "--format=%an|%s", "main"), "recolector|Latido semanal");
  r = guion(c, m.casa, "semanal", "docs/latido-semanal.json", "Latido semanal");
  assert.match(r.salida, /latido semanal sin cambios/);
  assert.equal(git(m.remoto, m.casa, "rev-list", "--count", "main"), "2");
});

// Ensayo de los flujos completos, paso a paso y en el mismo orden que .github/workflows/*.yml, con el código real
// del repositorio, un "GitHub" local (git) y el simulador (CEPM, ntfy y API de incidencias).
import { crearSimulador, correr, abrirArchivo, ahoraDeLocal, sobre, RECOLECTOR, VIGILANTE, CLAVE } from "./simulador.mjs";

test("ensayo del flujo: primera corrida sin rama `datos`, segunda corrida, vigilante y latido semanal", { skip: !hayGit() && "hace falta git y bash" }, async () => {
  const m = await montar();
  // La rama principal lleva el código de verdad: recolector/ (sin las pruebas) y docs/engine.js.
  const raizRepo = path.join(AQUI, "..", "..");
  const semilla = path.join(m.raiz, "semilla");
  await fs.rm(path.join(semilla, "recolector"), { recursive: true });
  await fs.mkdir(path.join(semilla, "recolector", "lib"), { recursive: true });
  for (const n of ["recolectar.mjs", "vigilar.mjs", "datos.sh"]) await fs.copyFile(path.join(raizRepo, "recolector", n), path.join(semilla, "recolector", n));
  for (const n of await fs.readdir(path.join(raizRepo, "recolector", "lib"))) await fs.copyFile(path.join(raizRepo, "recolector", "lib", n), path.join(semilla, "recolector", "lib", n));
  await fs.copyFile(path.join(raizRepo, "docs", "engine.js"), path.join(semilla, "docs", "engine.js"));
  git(semilla, m.casa, "add", "-A");
  git(semilla, m.casa, "-c", "user.name=alguien", "-c", "user.email=alguien@example.invalid", "commit", "--quiet", "-m", "código");
  git(semilla, m.casa, "push", "--quiet", m.remoto, "main");
  const commitsMain = Number(git(m.remoto, m.casa, "rev-list", "--count", "main"));

  const sim = await crearSimulador();
  try {
    // Un paso del flujo: el guion de git del propio checkout.
    const paso = (c, ...args) => {
      try { return { codigo: 0, salida: execFileSync("bash", ["recolector/datos.sh", ...args], { cwd: c, env: entornoGit(m.casa), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) }; }
      catch (e) { return { codigo: e.status, salida: String(e.stdout || "") + String(e.stderr || "") }; }
    };
    const recolector = async (c, ahora) => {
      assert.equal(paso(c, "preparar", "_datos").codigo, 0);
      const porCerrar = path.join(m.raiz, "por-cerrar-" + path.basename(c) + ".json");
      const r = await correr(sim, path.join(c, "_datos"), { guion: path.join(c, "recolector", "recolectar.mjs"), ahora: ahoraDeLocal(ahora), entorno: { CERRAR_DESPUES: porCerrar } });
      const g = paso(c, "guardar", "_datos", "Datos actualizados");
      assert.equal(g.codigo, 0, g.salida);
      const cierre = await correr(sim, path.join(c, "_datos"), { guion: path.join(c, "recolector", "recolectar.mjs"), argumentos: ["--cerrar"], entorno: { CERRAR_DESPUES: porCerrar } });
      assert.equal(cierre.codigo, 0);
      return r;
    };

    // Primera corrida real: secretos creados, rama `datos` inexistente.
    sim.sirve({ ts: "2027-06-01T08:30", lectura: 4100.2, corte: 4300.0 });
    let c = m.clonar();
    let r = await recolector(c, "2027-06-01T08:39");
    assert.equal(r.codigo, 0);
    assert.match(r.salida, /primera corrida: se creó sal\.json/);
    assert.match(r.salida, /lectura nueva guardada/);
    assert.equal(git(m.remoto, m.casa, "ls-tree", "-r", "--name-only", "datos"),
      "aparatos.enc\nconfig.enc\ndias/2027-06-01.enc\nestado.enc\nlatido.json\npuntos.enc\nsal.json");
    assert.equal(git(m.remoto, m.casa, "log", "--format=%an|%s|%P", "datos"), "recolector|Datos actualizados|");
    assert.equal(Number(git(m.remoto, m.casa, "rev-list", "--count", "main")), commitsMain, "la rama principal no cambia");

    // Segunda corrida (checkout nuevo, como en GitHub): lee lo que dejó la primera, aplica un cambio de la app y lo cierra tras el push.
    const inc = sim.nuevaIncidencia({ body: await sobre(path.join(c, "_datos"), { v: 1, tipo: "prueba", rev: 7 }) });
    sim.sirve({ ts: "2027-06-01T09:00", lectura: 4100.5, corte: 4300.0 });
    c = m.clonar();
    r = await recolector(c, "2027-06-01T09:09");
    assert.match(r.salida, /lectura nueva guardada/);
    assert.ok(!/primera corrida/.test(r.salida));
    assert.equal(inc.state, "closed");
    assert.equal(git(m.remoto, m.casa, "rev-list", "--count", "datos"), "2");
    // Lo que quedó en el "GitHub" local se descifra con la clave y tiene las dos lecturas.
    const ver = m.clonar();
    assert.equal(paso(ver, "preparar", "_datos").codigo, 0);
    assert.deepEqual((await abrirArchivo(path.join(ver, "_datos"), "dias/2027-06-01.enc", CLAVE)).lecturas.map((x) => x.lectura), [4100.2, 4100.5]);
    await assert.rejects(fs.access(path.join(ver, "_datos", "docs")), "la rama de datos no lleva la app");
    await assert.rejects(fs.access(path.join(ver, "_datos", "recolector")));

    // Vigilante, cuatro horas después y sin corridas del recolector: avisa, guarda su estado en `datos` y deja el latido semanal en `main`.
    c = m.clonar();
    assert.equal(paso(c, "preparar", "_datos").codigo, 0);
    const v = await correr(sim, path.join(c, "_datos"), { guion: path.join(c, "recolector", "vigilar.mjs"), ahora: ahoraDeLocal("2027-06-01T13:24"), entorno: { ARCHIVO_SEMANAL: path.join(c, "docs", "latido-semanal.json") } });
    assert.equal(v.codigo, 0);
    assert.match(v.salida, /el recolector lleva más de 90 minutos sin correr/);
    assert.equal(paso(c, "guardar", "_datos", "Vigilante").codigo, 0);
    const s = paso(c, "semanal", "docs/latido-semanal.json", "Latido semanal");
    assert.match(s.salida, /latido semanal guardado/);
    assert.equal(git(m.remoto, m.casa, "log", "-1", "--format=%s", "datos"), "Vigilante");
    assert.equal(git(m.remoto, m.casa, "show", "main:docs/latido-semanal.json"), '{"v":1,"fecha":"2027-06-01"}');
    assert.equal(git(m.remoto, m.casa, "diff", "--name-only", "main~1", "main"), "docs/latido-semanal.json", "el commit semanal solo toca ese archivo");
    assert.equal(git(m.remoto, m.casa, "ls-tree", "-r", "--name-only", "datos").includes("latido-semanal"), false);
  } finally {
    await sim.cerrar();
  }
});
