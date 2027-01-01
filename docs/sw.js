/* Mi consumo eléctrico v2.0 — service worker.
   - La app (HTML, CSS, JS, iconos) se guarda entera y se sirve desde la copia guardada: abre sin conexión.
   - Los datos cifrados van primero a la red; si la red falla se entrega la última copia guardada,
     marcada con cabeceras para que la app diga de cuándo son.
   - Actualización: la app compara version.json del servidor con el guardado; si cambió, este service worker
     vuelve a descargar todo (o se instala uno nuevo si sw.js cambió) y la página se recarga una vez. */
"use strict";

const CACHE_APP = "mce-app";
const CACHE_TMP = "mce-app-nueva";
const CACHE_DATOS = "mce-datos";
const ARCHIVOS = [
  "index.html", "app.css", "app.js", "engine.js", "cripto.js",
  "manifest.webmanifest", "version.json",
  "iconos/icon-192.png", "iconos/icon-512.png", "iconos/icon-maskable-512.png"
];
const MAX_DIAS_GUARDADOS = 45;
const LIMITE_RED_MS = 12000;

const ALCANCE = new URL("./", self.location.href);
const claveDe = (archivo) => new URL(archivo, ALCANCE).href;

// Descarga completa a una caché temporal y, solo si todo llegó bien, la pasa a la definitiva.
async function precargar() {
  await caches.delete(CACHE_TMP);
  const tmp = await caches.open(CACHE_TMP);
  const sello = Date.now();
  await Promise.all(ARCHIVOS.map(async (archivo) => {
    const url = new URL(archivo, ALCANCE);
    url.searchParams.set("mce", String(sello)); // evita copias viejas de la red de distribución
    const r = await fetch(url.href, { cache: "reload", credentials: "omit" });
    if (!r.ok) throw new Error("No se pudo descargar " + archivo + ": HTTP " + r.status);
    const cuerpo = await r.arrayBuffer();
    if (!cuerpo.byteLength) throw new Error("Llegó vacío " + archivo); // una publicación a medias no reemplaza a la app que funciona
    const cab = new Headers();
    cab.set("content-type", r.headers.get("content-type") || "application/octet-stream");
    await tmp.put(claveDe(archivo), new Response(cuerpo, { status: 200, headers: cab }));
  }));
  const app = await caches.open(CACHE_APP);
  for (const archivo of ARCHIVOS) {
    const r = await tmp.match(claveDe(archivo));
    if (r) await app.put(claveDe(archivo), r);
  }
  await caches.delete(CACHE_TMP);
}

self.addEventListener("install", (ev) => {
  ev.waitUntil(precargar().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (ev) => {
  ev.waitUntil((async () => {
    for (const nombre of await caches.keys()) {
      if (nombre.startsWith("mce-") && nombre !== CACHE_APP && nombre !== CACHE_DATOS) await caches.delete(nombre);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("message", (ev) => {
  const d = ev.data || {};
  const responder = (m) => { if (ev.ports && ev.ports[0]) ev.ports[0].postMessage(m); };
  if (d.tipo === "actualizar") {
    ev.waitUntil(precargar().then(() => responder({ ok: true }), (e) => responder({ ok: false, error: String(e && e.message || e) })));
  } else if (d.tipo === "olvidar") {
    ev.waitUntil(caches.delete(CACHE_DATOS).then(() => responder({ ok: true }), () => responder({ ok: false })));
  }
});

// ---------- Datos cifrados ----------
function esDato(url) {
  if (url.hostname === "raw.githubusercontent.com") return true;
  // sitio.json solo existe en pruebas locales; se trata igual para que esas pruebas también funcionen sin conexión
  return url.origin === self.location.origin && /(\.enc|\/sal\.json|\/latido\.json|\/sitio\.json)$/.test(url.pathname);
}
function conLimite(promesa, ms) {
  return new Promise((ok, mal) => {
    const t = setTimeout(() => mal(new Error("tiempo agotado")), ms);
    promesa.then((v) => { clearTimeout(t); ok(v); }, (e) => { clearTimeout(t); mal(e); });
  });
}
async function podarDias(cache) {
  const claves = (await cache.keys()).map((r) => r.url).filter((u) => /\/dias\/\d{4}-\d{2}-\d{2}\.enc$/.test(u)).sort();
  for (const u of claves.slice(0, Math.max(0, claves.length - MAX_DIAS_GUARDADOS))) await cache.delete(u);
}
async function deCache(cache, clave) {
  const c = await cache.match(clave);
  if (!c) return null;
  const cab = new Headers();
  cab.set("content-type", c.headers.get("content-type") || "text/plain; charset=utf-8");
  cab.set("x-mce-cache", "1");
  cab.set("x-mce-guardado", c.headers.get("x-mce-guardado") || "");
  return new Response(await c.arrayBuffer(), { status: 200, headers: cab });
}
async function dato(url) {
  url.hash = "";
  const clave = url.href;
  const cache = await caches.open(CACHE_DATOS);
  let r;
  try {
    r = await conLimite(fetch(clave, { cache: "no-store", credentials: "omit" }), LIMITE_RED_MS);
  } catch (e) {
    return (await deCache(cache, clave)) || Response.error();
  }
  if (r.ok) {
    try {
      const cuerpo = await r.clone().arrayBuffer();
      const cab = new Headers();
      cab.set("content-type", r.headers.get("content-type") || "text/plain; charset=utf-8");
      cab.set("x-mce-guardado", new Date().toISOString());
      await cache.put(clave, new Response(cuerpo, { status: 200, headers: cab }));
      if (clave.includes("/dias/")) await podarDias(cache);
    } catch (e) { /* sin espacio: se sigue sin guardar */ }
    return r;
  }
  if (r.status === 404) { // el archivo no existe (caso normal): no se conserva una copia vieja
    await cache.delete(clave);
    return r;
  }
  return (await deCache(cache, clave)) || r; // 5xx, 429…: mejor lo último guardado
}

// ---------- Archivos de la app ----------
async function deApp(archivo, peticion) {
  const cache = await caches.open(CACHE_APP);
  const guardado = await cache.match(claveDe(archivo));
  if (guardado) return guardado;
  return fetch(peticion);
}

self.addEventListener("fetch", (ev) => {
  const req = ev.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (esDato(url)) { ev.respondWith(dato(url)); return; }
  if (url.origin !== self.location.origin || !url.pathname.startsWith(ALCANCE.pathname)) return;
  const rel = url.pathname.slice(ALCANCE.pathname.length);
  if (rel === "version.json" && url.searchParams.has("red")) return;  // comprobación de versión: siempre de la red
  if (req.mode === "navigate") {
    // Se responde siempre con la app guardada; la URL (con su fragmento, si lo trae) nunca se guarda.
    if (rel === "" || rel === "index.html") ev.respondWith(deApp("index.html", req));
    return;
  }
  if (ARCHIVOS.includes(rel)) ev.respondWith(deApp(rel, req));
});
