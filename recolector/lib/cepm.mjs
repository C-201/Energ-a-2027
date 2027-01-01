// Lectura de la página pública de balance de CEPM (sección 4.2).
// La página es una tabla de dos columnas: rótulo | valor. Cada rótulo se casa con SU celda:
// "Fecha del Balance" no es "Balance", y hay dos fechas en la página.
import { ocultar, codigoDeRed } from "./registro.mjs";
import { esTsValido } from "./tiempo.mjs";

export class ErrorLectura extends Error {
  // `motivo` es una frase fija y segura para el registro público (nunca lleva valores de la página ni direcciones).
  constructor(motivo) {
    super(motivo);
    this.name = "ErrorLectura";
    this.motivo = motivo;
  }
}

const ENTIDADES = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'",
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", ntilde: "ñ", uuml: "ü",
  Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", Ntilde: "Ñ", Uuml: "Ü",
  ordm: "º", ordf: "ª", deg: "°", iexcl: "¡", iquest: "¿"
};

export function decodificarEntidades(texto) {
  return texto.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|[A-Za-z][A-Za-z0-9]{1,10});/g, (todo, cuerpo) => {
    if (cuerpo[0] === "#") {
      const n = cuerpo[1] === "x" || cuerpo[1] === "X" ? parseInt(cuerpo.slice(2), 16) : parseInt(cuerpo.slice(1), 10);
      if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff) return " ";
      try { return String.fromCodePoint(n); } catch (e) { return " "; }
    }
    return Object.prototype.hasOwnProperty.call(ENTIDADES, cuerpo) ? ENTIDADES[cuerpo] : todo;
  });
}

// Texto llano: sin etiquetas, entidades resueltas, sin tildes, espacios (incluido &nbsp;) reducidos a uno.
function llano(trozoHtml) {
  const sinEtiquetas = trozoHtml.replace(/<[^>]*>/g, " ");
  return decodificarEntidades(sinEtiquetas)
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[\s\u00a0\u2000-\u200b\u202f\ufeff]+/g, " ")
    .trim();
}

function limpiarHtml(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, " ");
}

// Estrategia 1: celdas de tabla (<td>/<th>), cada una hasta la siguiente celda, fila o tabla.
function celdas(html) {
  const lista = [];
  const re = /<(?:td|th)\b[^>]*>([\s\S]*?)(?=<\/?(?:td|th|tr|table|tbody|thead|tfoot)\b|$)/gi;
  let m;
  while ((m = re.exec(html)) !== null) lista.push(llano(m[1]));
  return lista;
}

// Estrategia 2 (por si la página deja de ser una tabla): trozos de texto entre etiquetas.
function trozos(html) {
  return html.split(/<[^>]*>/).map(llano).filter((x) => x !== "");
}

const MESES = {
  jan: 1, ene: 1, feb: 2, mar: 3, apr: 4, abr: 4, may: 5, jun: 6, jul: 7, aug: 8, ago: 8,
  sep: 9, set: 9, oct: 10, nov: 11, dec: 12, dic: 12
};
const dos = (n) => (n < 10 ? "0" : "") + n;

function mesDe(texto) {
  if (/^\d{1,2}$/.test(texto)) return Number(texto);
  const clave = texto.toLowerCase().replace(/\./g, "").slice(0, 3);
  return Object.prototype.hasOwnProperty.call(MESES, clave) ? MESES[clave] : null;
}

// "2027-Jan-03 09:45" (también Ene, 01, día primero, segundos, a. m./p. m.) → "2027-01-03T09:45", o null.
export function aTs(texto) {
  const t = String(texto).trim();
  const MES = "([A-Za-z]{3,10}\\.?|\\d{1,2})";
  const HORA = "(\\d{1,2}):(\\d{2})(?::\\d{2})?\\s*(?:([AaPp])\\.?\\s*[Mm]\\.?)?";
  let anio, mes, dia, h, mi, ap;
  let m = new RegExp("^(\\d{4})[-/. ]" + MES + "[-/. ](\\d{1,2})[ T,]+" + HORA + "$").exec(t);
  if (m) {
    [anio, mes, dia, h, mi, ap] = [Number(m[1]), mesDe(m[2]), Number(m[3]), Number(m[4]), Number(m[5]), m[6]];
  } else {
    m = new RegExp("^(\\d{1,2})[-/. ]" + MES + "[-/. ](\\d{4})[ T,]+" + HORA + "$").exec(t);
    if (!m) return null;
    [dia, mes, anio, h, mi, ap] = [Number(m[1]), mesDe(m[2]), Number(m[3]), Number(m[4]), Number(m[5]), m[6]];
  }
  if (mes == null) return null;
  if (ap) {
    if (h < 1 || h > 12) return null;
    const tarde = ap.toLowerCase() === "p";
    h = h === 12 ? (tarde ? 12 : 0) : (tarde ? h + 12 : h);
  }
  const ts = anio + "-" + dos(mes) + "-" + dos(dia) + "T" + dos(h) + ":" + dos(mi);
  return esTsValido(ts) ? ts : null;
}

// "31,402.8kWh" → 31402.8 (coma de miles, punto decimal). Cualquier otra forma ⇒ null: no se adivina.
export function aNumero(texto) {
  const t = String(texto).replace(/[\s\u00a0]+/g, " ").trim().replace(/\s?kwh$/i, "");
  if (!/^-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(t)) return null;
  const n = Number(t.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

// Busca el valor de un rótulo en una lista de textos. Devuelve { visto, valor }.
function buscar(lista, rotulo, convertir) {
  const re = new RegExp("^" + rotulo.replace(/ /g, "\\s+") + "\\s*\\*?\\s*:?\\s*(.*)$", "i");
  let visto = false;
  for (let i = 0; i < lista.length; i++) {
    const m = re.exec(lista[i]);
    if (!m) continue;
    const resto = m[1].trim();
    // Rótulo solo en su celda ⇒ el valor es la celda siguiente. Rótulo y valor juntos ⇒ el resto del texto.
    const candidato = resto === "" ? (i + 1 < lista.length ? lista[i + 1] : "") : resto;
    if (resto === "") visto = true;
    const valor = convertir(candidato);
    if (valor != null) return { visto: true, valor };
    if (resto !== "" && /^[\d-]/.test(resto)) visto = true;
  }
  return { visto, valor: null };
}

function extraer(lista) {
  return {
    fecha: buscar(lista, "fecha del balance", aTs),
    lectura: buscar(lista, "lectura", (x) => { const n = aNumero(x); return n != null && n >= 0 ? n : null; }),
    corte: buscar(lista, "suspension al llegar a", (x) => { const n = aNumero(x); return n != null && n >= 0 ? n : null; }),
    balance: buscar(lista, "balance", aNumero)
  };
}

// Devuelve { ts, lectura, corte } o lanza ErrorLectura. No inventa nada: sin fecha o sin lectura válidas, falla.
export function analizar(html) {
  if (typeof html !== "string" || html.trim() === "") throw new ErrorLectura("la página de CEPM llegó vacía");
  const limpio = limpiarHtml(html);
  let r = extraer(celdas(limpio));
  if (r.fecha.valor == null || r.lectura.valor == null) {
    const otra = extraer(trozos(limpio));
    if (otra.fecha.valor != null && otra.lectura.valor != null) r = otra;
    else r = { fecha: r.fecha.visto ? r.fecha : otra.fecha, lectura: r.lectura.visto ? r.lectura : otra.lectura, corte: r.corte, balance: r.balance };
  }
  if (r.fecha.valor == null) {
    throw new ErrorLectura(r.fecha.visto ? "la página de CEPM trae una fecha que no entiendo" : "la página de CEPM cambió: falta la fecha del balance");
  }
  if (r.lectura.valor == null) {
    throw new ErrorLectura(r.lectura.visto ? "la página de CEPM trae una lectura que no entiendo" : "la página de CEPM cambió: falta la lectura");
  }
  let corte = r.corte.valor;
  // Respaldo: "Suspensión al llegar a" = Lectura + Balance (misma cuenta que Engine.corteDesdeBalance).
  if (corte == null && r.balance.valor != null && r.balance.valor >= 0) {
    corte = Math.round((r.lectura.valor + r.balance.valor) * 1000) / 1000;
  }
  return { ts: r.fecha.valor, lectura: r.lectura.valor, corte: corte == null ? null : corte };
}

const AGENTE = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

function motivoDe(e) {
  if (e instanceof ErrorLectura) return e.motivo;
  const nombre = e && typeof e === "object" ? e.name : "";
  if (nombre === "TimeoutError" || nombre === "AbortError") return "CEPM no respondió a tiempo";
  return "no hubo conexión con CEPM" + codigoDeRed(e);
}

export function medidorValido(medidor) {
  return typeof medidor === "string" && /^[A-Za-z0-9-]{3,30}$/.test(medidor);
}

// Hasta 3 intentos (esperas de 10 s y 30 s), 30 s de límite por intento. Devuelve { ts, lectura, corte } o lanza ErrorLectura.
export async function leer({ urlBase, medidor, esperasMs = [10000, 30000], limiteMs = 30000 }) {
  let url;
  try {
    url = new URL(urlBase);
    url.searchParams.set("Medidor", medidor);
    url.searchParams.set("btnConsultar", "Consultar");
  } catch (e) {
    throw new ErrorLectura("la dirección de CEPM no es válida");
  }
  ocultar(url.toString(), url.search, url.pathname + url.search);
  const intentos = esperasMs.length + 1;
  let ultimo = "no hubo conexión con CEPM";
  for (let i = 0; i < intentos; i++) {
    if (i > 0 && esperasMs[i - 1] > 0) await dormir(esperasMs[i - 1]);
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": AGENTE, Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8", "Accept-Language": "es-DO,es;q=0.9,en;q=0.5" },
        redirect: "follow",
        signal: AbortSignal.timeout(limiteMs)
      });
      if (!res.ok) {
        try { await res.body?.cancel(); } catch (e) { /* nada */ }
        throw new ErrorLectura("CEPM respondió HTTP " + (Number.isInteger(res.status) ? res.status : 0));
      }
      const html = await res.text();
      if (html.length > 3000000) throw new ErrorLectura("la página de CEPM es demasiado grande");
      return analizar(html);
    } catch (e) {
      ultimo = motivoDe(e);
    }
  }
  throw new ErrorLectura(ultimo);
}
