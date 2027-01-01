// Registro de la corrida. El repositorio y sus registros son PÚBLICOS: por aquí solo salen frases fijas.
// Como segunda barrera, todo texto pasa por un filtro que tacha los valores secretos conocidos
// (clave, medidor, nombres de canal, direcciones con el medidor).
const secretos = new Set();

export function ocultar(...valores) {
  for (const v of valores) {
    if (v == null) continue;
    const s = String(v);
    if (s.length >= 3) {
      secretos.add(s);
      const codificado = encodeURIComponent(s);
      if (codificado !== s) secretos.add(codificado);
    }
  }
}

export function limpiar(texto) {
  let s = String(texto);
  // Los más largos primero, para que un secreto contenido en otro no deje restos.
  for (const x of Array.from(secretos).sort((a, b) => b.length - a.length)) s = s.split(x).join("[oculto]");
  return s;
}

export function decir(texto) {
  process.stdout.write(limpiar(texto) + "\n");
}

// Describe un error SIN su mensaje (los mensajes pueden traer direcciones, trozos de página o de datos):
// solo la clase del error, su código si lo tiene y el archivo y la línea de nuestro código donde ocurrió.
export function describirError(e) {
  if (e == null || typeof e !== "object") return "error desconocido";
  const clase = typeof e.name === "string" && /^[A-Za-z]{1,40}$/.test(e.name) ? e.name : "Error";
  const codigo = typeof e.code === "string" && /^[A-Z0-9_]{1,40}$/.test(e.code) ? " [" + e.code + "]" : "";
  let lugar = "";
  const pila = typeof e.stack === "string" ? e.stack.split("\n") : [];
  for (const linea of pila) {
    const m = /(?:recolector\/|recolector\\)((?:lib\/|lib\\)?[A-Za-z0-9_.-]+\.mjs):(\d+)/.exec(linea);
    if (m && /^\s+at /.test(linea)) { lugar = " en " + m[1].replace("\\", "/") + ":" + m[2]; break; }
  }
  return clase + codigo + lugar;
}

// Código técnico de un fallo de red (ENOTFOUND, ECONNREFUSED, CERT_HAS_EXPIRED…), para poder diagnosticar desde el
// registro público. Solo se acepta si tiene forma de código: nunca texto libre.
export function codigoDeRed(e) {
  for (const x of [e && e.cause, e]) {
    const c = x && typeof x === "object" ? x.code : null;
    if (typeof c === "string" && /^[A-Z][A-Z0-9_]{2,40}$/.test(c)) return " [" + c + "]";
  }
  return "";
}
