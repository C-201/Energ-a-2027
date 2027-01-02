/* Mi consumo eléctrico v2.0 — cifrado con WebCrypto.
   Funciona igual en el navegador (window.Cripto) y en Node 20+ (require / module.exports).

   Formato (único para la app y para el recolector):
   - Derivación: PBKDF2-HMAC-SHA256, sal de 16 bytes, `iter` iteraciones, sobre el UTF-8 de la frase
     (solo se le quitan espacios y saltos de línea en los extremos). Salida de 64 bytes:
     bytes 0–31 = clave AES-256-GCM; bytes 32–63 = secreto de los canales.
   - Sobre: texto JSON {"v":1,"iv":"<base64 de 12 bytes>","ct":"<base64 de cifrado||etiqueta de 16 bytes>"}.
     Sin datos adicionales (AAD). El texto claro es JSON en UTF-8.
   - Canal: "cepm-" + hex(SHA-256(secreto || UTF8(nombre))).slice(0, 24), con nombre "avisos" o "comandos".
   - Comandos de la app al recolector (Adenda C): sobres, uno por línea, en el cuerpo de una incidencia de GitHub. */
(function (global, fabrica) {
  "use strict";
  const api = fabrica(global);
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.Cripto = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (global) {
  "use strict";

  const ITER_DEFECTO = 310000;
  const ITER_MIN = 100000;
  const ITER_MAX = 5000000;
  const NOMBRES_CANAL = ["avisos", "comandos"];

  class ErrorCripto extends Error {
    constructor(codigo, mensaje) {
      super(mensaje);
      this.name = "ErrorCripto";
      this.code = codigo; // "CLAVE" (no descifra), "FORMATO" (no es un sobre válido), "ENTORNO" (sin WebCrypto)
    }
  }

  function subtle() {
    const c = global.crypto;
    if (!c || !c.subtle) throw new ErrorCripto("ENTORNO", "Este navegador no permite cifrar (falta WebCrypto o la página no es segura).");
    return c.subtle;
  }

  // ---------- Conversión de bytes ----------
  const codificador = new TextEncoder();
  function utf8(texto) { return codificador.encode(String(texto)); }
  function deUtf8(bytes) { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  function hex(bytes) {
    let s = "";
    for (const b of bytes) s += (b < 16 ? "0" : "") + b.toString(16);
    return s;
  }
  function b64(bytes) { // base64 estándar con relleno
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return global.btoa(s);
  }
  function deB64(texto) {
    if (typeof texto !== "string" || texto.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(texto)) {
      throw new ErrorCripto("FORMATO", "Base64 no válido.");
    }
    const s = global.atob(texto);
    const bytes = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
    return bytes;
  }
  function deB64Url(texto) { // base64url (con o sin relleno) o base64 estándar
    let s = String(texto).trim().replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
    while (s.length % 4 !== 0) s += "=";
    return deB64(s);
  }
  function b64Url(bytes) { return b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }

  // ---------- Derivación de la clave y de los canales ----------
  async function canal(secreto, nombre) {
    const n = utf8(nombre);
    const junto = new Uint8Array(secreto.length + n.length);
    junto.set(secreto, 0);
    junto.set(n, secreto.length);
    const h = new Uint8Array(await subtle().digest("SHA-256", junto));
    return "cepm-" + hex(h).slice(0, 24);
  }

  // Devuelve { clave: CryptoKey AES-GCM NO extraíble, canales: { avisos, comandos } }.
  // La frase y los bytes derivados no se guardan en ningún sitio.
  async function derivar(frase, salB64, iter) {
    const s = subtle();
    const texto = String(frase == null ? "" : frase).trim();
    if (!texto) throw new ErrorCripto("FORMATO", "La clave está vacía.");
    const sal = deB64(salB64);
    if (sal.length !== 16) throw new ErrorCripto("FORMATO", "La sal debe tener 16 bytes.");
    const n = iter == null ? ITER_DEFECTO : iter;
    if (!Number.isInteger(n) || n < ITER_MIN || n > ITER_MAX) throw new ErrorCripto("FORMATO", "Número de iteraciones no válido.");
    const base = await s.importKey("raw", utf8(texto), "PBKDF2", false, ["deriveBits"]);
    const bits = new Uint8Array(await s.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: sal, iterations: n }, base, 512));
    try {
      const clave = await s.importKey("raw", bits.slice(0, 32), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
      const secreto = bits.slice(32, 64);
      const canales = {};
      for (const nombre of NOMBRES_CANAL) canales[nombre] = await canal(secreto, nombre);
      secreto.fill(0);
      return { clave, canales };
    } finally {
      bits.fill(0);
    }
  }

  // ---------- Sobres ----------
  async function cifrar(clave, objeto) {
    const iv = global.crypto.getRandomValues(new Uint8Array(12));
    const claro = utf8(JSON.stringify(objeto));
    const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv }, clave, claro));
    return JSON.stringify({ v: 1, iv: b64(iv), ct: b64(ct) });
  }

  function leerSobre(texto) {
    let sobre = texto;
    if (typeof texto === "string") {
      try { sobre = JSON.parse(texto); } catch (e) { throw new ErrorCripto("FORMATO", "El archivo no es un sobre cifrado."); }
    }
    if (!sobre || typeof sobre !== "object" || sobre.v !== 1 || typeof sobre.iv !== "string" || typeof sobre.ct !== "string") {
      throw new ErrorCripto("FORMATO", "El archivo no es un sobre cifrado.");
    }
    const iv = deB64(sobre.iv);
    const ct = deB64(sobre.ct);
    if (iv.length !== 12 || ct.length < 16) throw new ErrorCripto("FORMATO", "El sobre cifrado está incompleto.");
    return { iv, ct };
  }

  // Clave equivocada (o sobre alterado) => ErrorCripto con code "CLAVE"; nunca devuelve datos basura.
  async function descifrar(clave, texto) {
    const { iv, ct } = leerSobre(texto);
    let claro;
    try {
      claro = new Uint8Array(await subtle().decrypt({ name: "AES-GCM", iv }, clave, ct));
    } catch (e) {
      throw new ErrorCripto("CLAVE", "La clave no abre estos datos.");
    }
    try { return JSON.parse(deUtf8(claro)); }
    catch (e) { throw new ErrorCripto("FORMATO", "Los datos descifrados no son JSON."); }
  }

  // ---------- Comandos (Adenda C): sobres, uno por línea, en el cuerpo de una incidencia de GitHub ----------
  // Reparte los textos de sobre en grupos de modo que cada URL armada con urlDe(cuerpo) mida como máximo
  // `maximo` caracteres. Devuelve [{ url, sobres:[índices] }]. Si un sobre no cabe ni solo, lanza ErrorCripto "TAMANO"
  // con .indice = posición de ese sobre.
  function repartir(sobres, urlDe, maximo) {
    const grupos = [];
    let actual = [];
    const cerrar = () => { if (actual.length) { grupos.push({ url: urlDe(actual.map((i) => sobres[i]).join("\n")), sobres: actual }); actual = []; } };
    for (let i = 0; i < sobres.length; i++) {
      if (urlDe(sobres[i]).length > maximo) {
        const e = new ErrorCripto("TAMANO", "Un cambio es demasiado grande para enviarlo.");
        e.indice = i;
        throw e;
      }
      const prueba = actual.concat([i]);
      if (urlDe(prueba.map((k) => sobres[k]).join("\n")).length > maximo) cerrar();
      actual.push(i);
    }
    cerrar();
    return grupos;
  }

  return {
    ITER_DEFECTO, ErrorCripto,
    utf8, deUtf8, hex, b64, deB64, b64Url, deB64Url,
    derivar, cifrar, descifrar, repartir
  };
});
