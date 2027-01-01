// Incidencias de GitHub (Adenda C): por ellas llegan los cambios hechos en la app y salen los avisos por correo.
// Nada de lo que devuelve la API se imprime: ni cuerpos de incidencias ni respuestas.
import { ocultar, codigoDeRed } from "./registro.mjs";

export class ErrorGitHub extends Error {
  // `motivo` es una frase fija y segura para el registro público.
  constructor(motivo) {
    super(motivo);
    this.name = "ErrorGitHub";
    this.motivo = motivo;
  }
}

const RE_REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const RE_DUENO = /^[A-Za-z0-9_.-]{1,100}$/;

// Devuelve null si faltan datos para hablar con GitHub (la corrida sigue sin comandos ni correo).
export function crearGitHub(entorno = process.env) {
  // GITHUB_LIMITE_MS solo existe para las pruebas (límite de espera por petición).
  const limitePedido = Number(entorno.GITHUB_LIMITE_MS);
  const limiteMs = Number.isFinite(limitePedido) && limitePedido > 0 ? limitePedido : 20000;
  const token = (entorno.GITHUB_TOKEN || "").trim();
  const repo = (entorno.GITHUB_REPOSITORY || "").trim();
  const dueno = (entorno.GITHUB_REPOSITORY_OWNER || "").trim();
  const base = (entorno.GITHUB_API_BASE || "https://api.github.com").trim().replace(/\/+$/, "");
  if (!token || !RE_REPO.test(repo) || !RE_DUENO.test(dueno) || !/^https?:\/\//.test(base)) return null;
  ocultar(token);

  async function pedir(metodo, ruta, cuerpo) {
    let res;
    try {
      res = await fetch(base + "/repos/" + repo + ruta, {
        method: metodo,
        headers: Object.assign({
          Authorization: "Bearer " + token,
          Accept: "application/vnd.github+json",
          "User-Agent": "mi-consumo-recolector"
        }, cuerpo === undefined ? {} : { "Content-Type": "application/json" }),
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
        redirect: "error",
        signal: AbortSignal.timeout(limiteMs)
      });
    } catch (e) {
      const nombre = e && typeof e === "object" ? e.name : "";
      throw new ErrorGitHub(nombre === "TimeoutError" || nombre === "AbortError" ? "GitHub no respondió a tiempo" : "no hubo conexión con GitHub" + codigoDeRed(e));
    }
    if (!res.ok) {
      try { await res.body?.cancel(); } catch (e) { /* nada */ }
      throw new ErrorGitHub("GitHub respondió HTTP " + (Number.isInteger(res.status) ? res.status : 0));
    }
    try {
      return await res.json();
    } catch (e) {
      throw new ErrorGitHub("GitHub devolvió una respuesta que no entiendo");
    }
  }

  return {
    dueno,
    // Incidencias abiertas (la API mezcla aquí los pull requests; se filtran después).
    async abiertas() {
      const lista = await pedir("GET", "/issues?state=open&per_page=50&creator=" + encodeURIComponent(dueno));
      if (!Array.isArray(lista)) throw new ErrorGitHub("GitHub devolvió una respuesta que no entiendo");
      return lista;
    },
    async cerrar(numero) {
      await pedir("PATCH", "/issues/" + numero, { state: "closed" });
    },
    // Crea una incidencia y devuelve su número.
    async crear(titulo, cuerpo) {
      const r = await pedir("POST", "/issues", { title: titulo, body: cuerpo });
      if (!r || !Number.isInteger(r.number)) throw new ErrorGitHub("GitHub devolvió una respuesta que no entiendo");
      return r.number;
    }
  };
}
