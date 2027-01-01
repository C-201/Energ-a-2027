/* Mi consumo eléctrico v2.0 — interfaz.
   Solo muestra lo que devuelve Engine (engine.js); aquí no hay fórmulas de consumo.
   Los datos llegan cifrados desde la rama "datos" del repositorio y se descifran en este dispositivo (cripto.js).
   Reglas de esta capa:
   - Todo dato entra al DOM con textContent (nunca como HTML).
   - Nada descifrado se guarda en el dispositivo: vive solo en memoria. En IndexedDB solo hay: la llave AES no extraíble,
     los nombres de canal y los cambios pendientes ya cifrados.
   - La app no publica en ningún servicio: los cambios viajan cifrados en una incidencia de GitHub que abre la persona. */
(function () {
  "use strict";

  const MAX_URL = 7000;                    // largo máximo de la URL de una incidencia prellenada
  const TITULO_INCIDENCIA = "[app] cambio";
  const MIN_CORRIDA_VIEJA = 90;            // minutos sin corrida para avisar
  const HORAS_LECTURA_VIEJA = 2;           // horas sin lectura nueva para avisar
  const MIN_PENDIENTE_LENTO = 90;          // minutos tras los que un cambio enviado "tarda más de lo normal"
  const MAX_APARATOS = 200;
  const MAX_LECTURAS_IMPORTAR = 2000;

  // ------------------------------------------------------------------
  // Utilidades de DOM (todo dato guardado entra con textContent)
  // ------------------------------------------------------------------
  const $ = (id) => document.getElementById(id);
  const NS_SVG = "http://www.w3.org/2000/svg";

  function el(etiqueta, props, hijos) {
    const n = document.createElement(etiqueta);
    if (props) {
      for (const k of Object.keys(props)) {
        const v = props[k];
        if (v == null || v === false) continue;
        if (k === "class") n.className = v;
        else if (k === "text") n.textContent = v;
        else if (k === "on") { for (const ev of Object.keys(v)) n.addEventListener(ev, v[ev]); }
        else if (k === "ancho") n.style.width = v; // los estilos van por CSSOM: la política de seguridad no admite el atributo style
        else n.setAttribute(k, v === true ? "" : String(v));
      }
    }
    if (hijos != null) {
      for (const h of [].concat(hijos)) {
        if (h == null || h === false) continue;
        n.append(h); // las cadenas entran como nodos de texto
      }
    }
    return n;
  }
  function svg(etiqueta, attrs) {
    const n = document.createElementNS(NS_SVG, etiqueta);
    if (attrs) for (const k of Object.keys(attrs)) if (attrs[k] != null) n.setAttribute(k, String(attrs[k]));
    return n;
  }
  function icono(nombre) {
    const s = svg("svg", { class: "ico", viewBox: "0 0 24 24", "aria-hidden": "true" });
    s.append(svg("use", { href: "#i-" + nombre }));
    return s;
  }
  function texto(id, t) { const n = $(id); if (n && n.textContent !== t) n.textContent = t; }
  function ver(id, si) { const n = $(id); if (n) n.hidden = !si; }

  // ------------------------------------------------------------------
  // Formato (SPEC sección 4)
  // ------------------------------------------------------------------
  const DIAS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
  const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  const MESES_LARGOS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
  const MENOS = "\u2212";
  const F = {
    rd(n) {
      const r = Math.round(n);
      return (r < 0 ? MENOS : "") + "RD$" + Math.abs(r).toLocaleString("en-US");
    },
    tarifa(n) { return "RD$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    num1(n) { return Number(n).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }); },
    kwh(n) { return F.num1(n) + " kWh"; },
    kwhChico(n) { return n > 0 && n < 0.05 ? "<0.1 kWh" : F.kwh(n); }, // un bombillo no gasta "0.0 kWh"
    pctChico(n) { return n > 0 && n < 0.5 ? "<1%" : F.pct(n); },
    kw(n) { return Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " kW"; },
    hora(ts) { // "2027-03-15T21:45" -> "9:45 p. m."
      const h = Number(ts.slice(11, 13));
      return ((h % 12) || 12) + ":" + ts.slice(14, 16) + (h < 12 ? " a. m." : " p. m.");
    },
    horas(n) { return Number(n).toLocaleString("en-US", { maximumFractionDigits: 1 }) + " h"; },
    fechaHora(ts) { return F.fecha(ts.slice(0, 10)) + ", " + F.hora(ts); },
    pct(n) { return Math.round(n) + "%"; },
    variacion(n) {
      const r = Math.round(n);
      return (r > 0 ? "+" : r < 0 ? MENOS : "") + Math.abs(r) + "%";
    },
    fecha(f) {
      const base = DIAS[Engine.diaSemana(f)] + " " + Engine.diaDelMes(f) + " " + MESES[Number(f.slice(5, 7)) - 1];
      return f.slice(0, 4) === hoy.slice(0, 4) ? base : base + " " + f.slice(0, 4);
    },
    mesLargo(f) { return MESES_LARGOS[Number(f.slice(5, 7)) - 1]; },
    dias(n) { return n === 1 ? "1 día" : n + " días"; },
    campo(n) { return String(Math.round(n * 1000) / 1000); }
  };

  // Lee un número escrito por la persona. Acepta "18.5", "18,5", "1,850", "RD$ 1,850.00".
  function leerNumero(txt) {
    let s = String(txt == null ? "" : txt).replace(/rd\$|\$|\s/gi, "");
    if (!s) return null;
    if (s.includes(",") && s.includes(".")) s = s.replace(/,/g, "");
    else if (/^\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, "");
    else s = s.replace(",", ".");
    if (!/^\d*\.?\d+$|^\d+\.$/.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  function enumerar(partes) { // "a", "a y b", "a, b y c"
    if (partes.length <= 1) return partes.join("");
    return partes.slice(0, -1).join(", ") + " y " + partes[partes.length - 1];
  }

  // ------------------------------------------------------------------
  // Hora: las lecturas vienen en hora local de República Dominicana (UTC−4 fijo, sin cambio de horario),
  // igual que en el recolector. "Hoy" es el día de allá, esté donde esté el dispositivo.
  // ------------------------------------------------------------------
  const DESFASE_RD_MS = 4 * 3600000;
  function tsRD(ms) { return new Date(ms - DESFASE_RD_MS).toISOString().slice(0, 16); } // "YYYY-MM-DDTHH:MM"
  function msDeTs(ts) { return Engine.horasDe(ts) * Engine.MS_HORA + DESFASE_RD_MS; }
  function fechaHoy() { return tsRD(Date.now()).slice(0, 10); }
  function cuando(ms) { // "hoy a las 9:39 a. m.", "ayer a las…", "el mié 30 dic a las…"
    const ts = tsRD(ms);
    const f = ts.slice(0, 10);
    const dia = f === hoy ? "hoy" : f === Engine.sumarDias(hoy, -1) ? "ayer" : "el " + F.fecha(f);
    return dia + " a las " + F.hora(ts);
  }
  function hace(ms) { // duración en palabras cortas
    const min = Math.max(0, Math.round(ms / 60000));
    if (min < 60) return min + " min";
    const h = min / 60;
    if (h < 48) return (h < 10 ? (Math.round(h * 10) / 10).toLocaleString("en-US") : String(Math.round(h))) + " h";
    return Math.round(h / 24) + " días";
  }
  const dos = (n) => (n < 10 ? "0" : "") + n;
  // El consumo de una hora sale de interpolar lecturas de 0.1 kWh: puede caer en medios (0.55). Se muestra con hasta 2 decimales
  // para no redondear esos medios hacia un lado u otro.
  function kwhHora(n) { return Number(n).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 2 }); }
  function horaCorta(h) { return ((h % 12) || 12) + (h < 12 ? " a. m." : " p. m."); } // 15 -> "3 p. m."

  const ES_FECHA = /^\d{4}-\d{2}-\d{2}$/;
  const ES_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
  const ES_ID = /^[A-Za-z0-9_-]{1,40}$/;

  // Aparatos de muestra (inventados) para quien empieza con la lista vacía
  const APARATOS_EJEMPLO = [
    { nombre: "Aire acondicionado", watts: 1200, horas: 12, cantidad: 1, zona: "Habitación principal", uso: "programado" },
    { nombre: "Nevera", watts: 150, horas: 24, cantidad: 1, zona: "Cocina", uso: "fijo" },
    { nombre: "Bombillo LED", watts: 10, horas: 24, cantidad: 4, zona: "Sala", uso: "fijo" }
  ];
  const USOS = {
    fijo: "Fijo todo el día", programado: "Horario fijo", intermitente: "Intermitente", sin_uso: "Sin uso"
  };

  // ------------------------------------------------------------------
  // Estado de la página (solo en memoria)
  // ------------------------------------------------------------------
  let hoy = fechaHoy();
  // cargando | clave | sin-sal | sal-mala | sin-sitio | sin-conexion | no-compatible | lista
  let fase = "cargando";
  let motivoClave = null;      // null | "cambio" | "no-abre": por qué se vuelve a pedir la clave
  let sitio = null;            // { base: URL de la rama de datos, repo: "dueño/nombre" o null }
  let llave = null;            // { clave: CryptoKey no extraíble, canales: {avisos, comandos}, sal, iter, verificada }
  let bdOk = true;             // IndexedDB disponible
  const datos = {
    sal: null,                 // { sal, iter } de sal.json
    latido: null,              // { ultimaCorrida, resultado } o null
    config: null, configRev: 0,
    aparatos: [], aparatosRev: 0,
    puntos: [],                // puntos de control (lecturas resumidas de toda la historia)
    dias: new Map(),           // fecha -> lecturas crudas de ese día (array), o null si ese día no tiene archivo
    diaEstado: new Map(),      // fecha -> "cargando" | "error" (días pedidos desde Historial)
    deCache: false,            // lo que se ve salió de la copia guardada, no de la red
    guardado: null,            // cuándo se guardó esa copia (ms)
    cargadoEn: 0,              // última descarga completa (ms)
    sinRed: false              // la última descarga falló entera
  };
  let pendientes = [];         // cambios hechos aquí que la nube aún no aplica: { id, tipo, rev, creado, sobre, abierto, datos }
  let ultimoRev = 0;
  let avisoAplicado = 0;       // cuándo se avisó por última vez de un cambio aplicado
  let importe = null;          // datos por importar, esperando confirmación
  let confirmando = null;      // ruta del elemento cuyo borrado se está confirmando
  let lecVisible = 12;
  let histDia = null;          // día elegido en Historial (null = hoy)
  let histMes = null;          // mes elegido en Historial, "YYYY-MM" (null = el de hoy)
  let ultimoApoyo = null;
  let vistaActual = "resumen";
  let borrador = { campos: {}, edAp: null }; // lo que la persona está escribiendo: no se pisa al repintar

  // ------------------------------------------------------------------
  // IndexedDB: llave no extraíble, nombres de canal y cambios pendientes (cifrados)
  // ------------------------------------------------------------------
  const bd = (function () {
    let abierta = null;
    function abrir() {
      if (abierta) return abierta;
      abierta = new Promise((ok, mal) => {
        let req;
        try { req = window.indexedDB.open("mce-v2", 1); } catch (e) { mal(e); return; }
        req.onupgradeneeded = () => { req.result.createObjectStore("kv"); };
        req.onsuccess = () => ok(req.result);
        req.onerror = () => mal(req.error);
        req.onblocked = () => mal(new Error("base de datos bloqueada"));
      });
      return abierta;
    }
    function tx(modo, fn) {
      return abrir().then((db) => new Promise((ok, mal) => {
        const t = db.transaction("kv", modo);
        const req = fn(t.objectStore("kv"));
        t.oncomplete = () => ok(req ? req.result : undefined);
        t.onerror = () => mal(t.error);
        t.onabort = () => mal(t.error);
      }));
    }
    const seguro = (p) => p.catch(() => { bdOk = false; return undefined; });
    return {
      leer: (k) => seguro(tx("readonly", (s) => s.get(k))),
      escribir: (k, v) => seguro(tx("readwrite", (s) => s.put(v, k))),
      borrar: (k) => seguro(tx("readwrite", (s) => s.delete(k)))
    };
  })();

  async function leerLlave() {
    const g = await bd.leer("llave");
    if (!g || !g.clave || !g.canales || typeof g.canales.avisos !== "string" || typeof g.sal !== "string") return null;
    return { clave: g.clave, canales: g.canales, sal: g.sal, iter: g.iter, verificada: g.verificada === true };
  }
  function guardarLlave() {
    return bd.escribir("llave", { clave: llave.clave, canales: llave.canales, sal: llave.sal, iter: llave.iter, verificada: llave.verificada });
  }
  async function olvidarLlave() {
    llave = null;
    pendientes = [];
    await bd.borrar("llave");
    await bd.borrar("pendientes");
    datos.latido = null; datos.config = null; datos.configRev = 0; datos.aparatos = []; datos.aparatosRev = 0;
    datos.puntos = []; datos.dias = new Map(); datos.diaEstado = new Map(); datos.cargadoEn = 0;
    for (const k of Object.keys(firmas)) delete firmas[k];
    try { // las copias cifradas guardadas para ver sin conexión también se quitan
      const sw = navigator.serviceWorker && navigator.serviceWorker.controller;
      if (sw) sw.postMessage({ tipo: "olvidar" });
      else if (window.caches) await window.caches.delete("mce-datos");
    } catch (e) { /* sin caché */ }
  }

  // ------------------------------------------------------------------
  // Limpieza de lo que llega descifrado o importado (no se confía en su forma)
  // ------------------------------------------------------------------
  const numero = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const limpiar = {
    config(d) {
      if (!d || typeof d !== "object") return null;
      const c = {};
      const tarifa = numero(d.tarifa);
      if (tarifa !== null && tarifa > 0) c.tarifa = tarifa;
      const lim = numero(d.limiteDiarioKwh);
      c.limiteDiarioKwh = lim !== null && lim > 0 ? lim : null;
      const pre = numero(d.presupuestoMensual);
      c.presupuestoMensual = pre !== null && pre > 0 ? pre : null;
      const dias = numero(d.diasAvisoSaldo);
      if (dias !== null && dias >= 1) c.diasAvisoSaldo = dias;
      c.avisosConCifras = d.avisosConCifras !== false;
      c.avisosPorCorreo = d.avisosPorCorreo !== false;
      return c;
    },
    lectura(d) {
      if (!d || typeof d.ts !== "string" || !ES_TS.test(d.ts.slice(0, 16))) return null;
      const lectura = numero(d.lectura);
      if (lectura === null || lectura < 0) return null;
      const corte = numero(d.corte);
      return { ts: d.ts.slice(0, 16), lectura, corte: corte !== null && corte >= 0 ? corte : null };
    },
    lecturas(lista) { // orden ascendente, ts únicos (vale la última)
      const porTs = new Map();
      for (const x of Array.isArray(lista) ? lista : []) { const v = limpiar.lectura(x); if (v) porTs.set(v.ts, v); }
      return Array.from(porTs.values()).sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
    },
    aparato(d) {
      if (!d || typeof d !== "object") return null;
      const watts = numero(d.watts), horas = numero(d.horas), cantidad = numero(d.cantidad);
      if (watts === null || horas === null || cantidad === null || watts < 0 || horas < 0 || cantidad < 0) return null;
      const zona = typeof d.zona === "string" && d.zona.trim() ? d.zona.trim().slice(0, 40) : null;
      const uso = typeof d.uso === "string" && Object.prototype.hasOwnProperty.call(USOS, d.uso) ? d.uso : null;
      return { id: typeof d.id === "string" && ES_ID.test(d.id) ? d.id : null, nombre: String(d.nombre == null ? "" : d.nombre).trim().slice(0, 60), watts, horas, cantidad, zona, uso, creado: numero(d.creado) || 0 };
    },
    aparatos(lista) { // ids únicos; al que no trae id válido se le pone uno
      const out = [];
      const usados = new Set();
      for (const x of Array.isArray(lista) ? lista : []) {
        const v = limpiar.aparato(x);
        if (!v) continue;
        if (v.id === null || usados.has(v.id)) { let n = out.length; do { v.id = "ap" + n; n += 1; } while (usados.has(v.id)); }
        usados.add(v.id);
        out.push(v);
        if (out.length >= MAX_APARATOS) break;
      }
      return out;
    }
  };

  // ------------------------------------------------------------------
  // De dónde se leen los datos
  // ------------------------------------------------------------------
  async function resolverSitio() {
    const host = window.location.hostname.toLowerCase();
    if (/\.github\.io$/.test(host)) {
      // https://{dueño}.github.io/{repo}/  ->  rama "datos" de ese repositorio
      const dueno = host.split(".")[0];
      const repo = window.location.pathname.split("/").filter(Boolean)[0];
      if (dueno && repo && !/\.html?$/i.test(repo)) {
        return { base: "https://raw.githubusercontent.com/" + dueno + "/" + repo + "/datos/", repo: dueno + "/" + repo };
      }
    }
    // Pruebas locales: docs/sitio.json = { "baseDatos": "…", "repositorio": "dueño/repo" (opcional) }. Ese archivo no se publica.
    try {
      const r = await fetch("sitio.json", { cache: "no-store" });
      if (r.ok) {
        const j = await r.json();
        if (j && typeof j.baseDatos === "string" && j.baseDatos) {
          let base = new URL(j.baseDatos, window.location.href).href;
          if (!base.endsWith("/")) base += "/";
          const repo = typeof j.repositorio === "string" && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(j.repositorio) ? j.repositorio : null;
          return { base, repo };
        }
      }
    } catch (e) { return "sin-red"; }
    return null;
  }

  // Descarga un archivo de la rama de datos. Un 404 es un caso normal: el archivo aún no existe.
  async function bajar(nombre) {
    let r;
    try { r = await fetch(sitio.base + nombre, { cache: "no-store", credentials: "omit" }); }
    catch (e) { return { estado: "error" }; }
    if (r.status === 404) return { estado: "falta" };
    if (!r.ok) return { estado: "error" };
    let texto;
    try { texto = await r.text(); } catch (e) { return { estado: "error" }; }
    const g = r.headers.get("x-mce-guardado");
    return { estado: "ok", texto, deCache: r.headers.get("x-mce-cache") === "1", guardado: g ? Date.parse(g) || null : null };
  }

  // ------------------------------------------------------------------
  // Carga: sal -> llave -> archivos cifrados -> pantalla
  // ------------------------------------------------------------------
  let cargaEnCurso = null;
  function cargar() {
    if (!cargaEnCurso) {
      cargaEnCurso = cargarTodo()
        .catch((e) => { console.error(e); if (fase !== "lista") ponerFase("sin-conexion"); })
        .then(() => { cargaEnCurso = null; pintar(); });
    }
    return cargaEnCurso;
  }
  function ponerFase(f) {
    if (fase !== f) { fase = f; ultimaComprobacion = Date.now(); window.scrollTo(0, 0); }
    else ultimaComprobacion = Date.now();
    pintar();
  }
  let ultimaComprobacion = 0;

  async function cargarTodo() {
    hoy = fechaHoy();
    if (!window.crypto || !window.crypto.subtle || !window.indexedDB) { ponerFase("no-compatible"); return; }
    if (!sitio) {
      const s0 = await resolverSitio();
      if (s0 === "sin-red") { ponerFase("sin-conexion"); return; }
      if (!s0) { ponerFase("sin-sitio"); return; }
      sitio = s0;
    }
    const sal = await bajar("sal.json");
    if (sal.estado === "falta") { ponerFase("sin-sal"); return; }
    if (sal.estado === "error") {
      if (fase === "lista") { datos.sinRed = true; return; }
      ponerFase("sin-conexion");
      return;
    }
    let s = null;
    try { s = JSON.parse(sal.texto); } catch (e) { s = null; }
    if (!s || s.v !== 1 || typeof s.sal !== "string" || !Number.isInteger(s.iter)) { ponerFase("sal-mala"); return; }
    datos.sal = { sal: s.sal, iter: s.iter };
    if (!llave) llave = await leerLlave();
    if (llave && (llave.sal !== s.sal || llave.iter !== s.iter)) { // la medición cambió de sal: la llave guardada ya no sirve
      await olvidarLlave();
      motivoClave = "cambio";
    }
    if (!llave) { ponerFase("clave"); return; }
    await descargarDatos(sal);
  }

  async function abrirSobre(res) { // devuelve el objeto descifrado, o null si el archivo no está o está dañado
    if (res.estado !== "ok") return null;
    try { return await Cripto.descifrar(llave.clave, res.texto); }
    catch (e) {
      if (e && e.code === "CLAVE") throw e;
      return undefined; // dañado: se conserva lo anterior
    }
  }

  async function descargarDatos(sal) {
    const ayer = Engine.sumarDias(hoy, -1);
    const nombres = ["latido.json", "config.enc", "aparatos.enc", "puntos.enc", "dias/" + hoy + ".enc", "dias/" + ayer + ".enc"];
    const res = await Promise.all(nombres.map(bajar));
    if (res.every((x) => x.estado === "error")) { // sin red y sin copia guardada de nada
      if (fase === "lista") { datos.sinRed = true; return; }
      ponerFase("sin-conexion");
      return;
    }
    let abiertos;
    try { abiertos = await Promise.all(res.slice(1).map(abrirSobre)); }
    catch (e) { // la llave guardada no abre los datos
      await olvidarLlave();
      motivoClave = "no-abre";
      ponerFase("clave");
      return;
    }
    const [cfg, aps, pts, dHoy, dAyer] = abiertos;
    const falta = (i) => res[i].estado === "falta";

    if (res[0].estado === "ok") {
      let l = null;
      try { l = JSON.parse(res[0].texto); } catch (e) { l = null; }
      datos.latido = l && typeof l.ultimaCorrida === "string" && Number.isFinite(Date.parse(l.ultimaCorrida))
        ? { ultimaCorrida: Date.parse(l.ultimaCorrida), resultado: typeof l.resultado === "string" ? l.resultado : "" } : null;
    } else if (falta(0)) datos.latido = null;

    if (cfg) { datos.config = limpiar.config(cfg.config); datos.configRev = numero(cfg.rev) || 0; }
    else if (falta(1)) { datos.config = null; datos.configRev = 0; }
    if (aps) { datos.aparatos = limpiar.aparatos(aps.aparatos); datos.aparatosRev = numero(aps.rev) || 0; }
    else if (falta(2)) { datos.aparatos = []; datos.aparatosRev = 0; }
    if (pts) datos.puntos = limpiar.lecturas(pts.puntos);
    else if (falta(3)) datos.puntos = [];
    if (dHoy) datos.dias.set(hoy, limpiar.lecturas(dHoy.lecturas));
    else if (falta(4)) datos.dias.set(hoy, null);
    if (dAyer) datos.dias.set(ayer, limpiar.lecturas(dAyer.lecturas));
    else if (falta(5)) datos.dias.set(ayer, null);

    // Si la medición estuvo detenida 2 días o más, las últimas lecturas guardadas no son de hoy ni de ayer: están en el
    // archivo del día del último punto de control. Sin ese archivo se mostraría como "última lectura" una más vieja que la real.
    const ultimoPunto = datos.puntos.length ? datos.puntos[datos.puntos.length - 1] : null;
    const fechaUltimoPunto = ultimoPunto ? Engine.fechaDe(ultimoPunto.ts) : null;
    if (fechaUltimoPunto && fechaUltimoPunto < ayer) await pedirDia(fechaUltimoPunto, true);

    if (!llave.verificada && abiertos.some((x) => x)) { llave.verificada = true; await guardarLlave(); }
    const todos = [sal].concat(res).filter((x) => x.estado === "ok");
    datos.deCache = todos.some((x) => x.deCache);
    const guardados = todos.filter((x) => x.deCache && x.guardado).map((x) => x.guardado);
    datos.guardado = guardados.length ? Math.min.apply(null, guardados) : null;
    datos.sinRed = res.some((x) => x.estado === "error");
    datos.cargadoEn = Date.now();
    motivoClave = null;
    if (fase !== "lista") { await cargarPendientes(); fase = "lista"; }
    await reconciliarPendientes();
    pintar();
    revisarImporte();
  }

  // La persona escribió su clave: se deriva la llave, se comprueba contra un archivo cifrado y se guarda (no extraíble).
  async function entrar(frase) {
    const k = await Cripto.derivar(frase, datos.sal.sal, datos.sal.iter);
    const ayer = Engine.sumarDias(hoy, -1);
    let comprobada = false;
    let errores = 0;
    const candidatos = ["puntos.enc", "estado.enc", "config.enc", "aparatos.enc", "dias/" + hoy + ".enc", "dias/" + ayer + ".enc"];
    for (const nombre of candidatos) {
      const r = await bajar(nombre);
      if (r.estado === "error") { errores += 1; continue; }
      if (r.estado !== "ok") continue;
      try { await Cripto.descifrar(k.clave, r.texto); comprobada = true; break; }
      catch (e) { if (e && e.code === "CLAVE") throw e; }
    }
    if (!comprobada && errores === candidatos.length) { const e = new Error("sin red"); e.code = "RED"; throw e; }
    llave = { clave: k.clave, canales: k.canales, sal: datos.sal.sal, iter: datos.sal.iter, verificada: comprobada };
    await guardarLlave();
    await descargarDatos({ estado: "ok", deCache: false, guardado: null });
  }

  // Un día que no es hoy ni ayer se descarga solo cuando se pide en Historial
  async function pedirDia(fecha, forzar) {
    if (!llave || !ES_FECHA.test(fecha)) return;
    if (!forzar && (datos.dias.has(fecha) || datos.diaEstado.get(fecha) === "cargando")) return;
    datos.diaEstado.set(fecha, "cargando");
    const r = await bajar("dias/" + fecha + ".enc");
    if (r.estado === "falta") { datos.dias.set(fecha, null); datos.diaEstado.delete(fecha); }
    else if (r.estado === "ok") {
      let d;
      try { d = await Cripto.descifrar(llave.clave, r.texto); } catch (e) { d = null; }
      if (d) { datos.dias.set(fecha, limpiar.lecturas(d.lecturas)); datos.diaEstado.delete(fecha); }
      else datos.diaEstado.set(fecha, "error");
    } else datos.diaEstado.set(fecha, "error");
    programarPintado();
  }

  // ------------------------------------------------------------------
  // Cambios pendientes: se ven al instante y se dan por aplicados cuando la nube los alcanza
  // ------------------------------------------------------------------
  async function cargarPendientes() {
    pendientes = [];
    const g = await bd.leer("pendientes");
    for (const p of Array.isArray(g) ? g : []) {
      if (!p || typeof p.sobre !== "string") continue;
      try {
        const cmd = await Cripto.descifrar(llave.clave, p.sobre);
        if (!cmd || cmd.v !== 1 || !["config", "aparatos", "lecturas", "prueba"].includes(cmd.tipo) || numero(cmd.rev) === null) continue;
        pendientes.push({ id: String(p.id), tipo: cmd.tipo, rev: cmd.rev, creado: numero(p.creado) || 0, sobre: p.sobre, abierto: numero(p.abierto), datos: cmd.datos || null });
      } catch (e) { /* de otra clave o dañado: se descarta */ }
    }
    pendientes.sort((p, q) => p.rev - q.rev);
  }
  function guardarPendientes() { // solo el sobre cifrado y dos horas; nada en claro
    return bd.escribir("pendientes", pendientes.map((p) => ({ id: p.id, creado: p.creado, sobre: p.sobre, abierto: p.abierto })));
  }
  function pendienteDe(tipo) {
    for (let i = pendientes.length - 1; i >= 0; i--) if (pendientes[i].tipo === tipo) return pendientes[i];
    return null;
  }
  function urlIncidencia(cuerpo) {
    return "https://github.com/" + sitio.repo + "/issues/new?title=" + encodeURIComponent(TITULO_INCIDENCIA) + "&body=" + encodeURIComponent(cuerpo);
  }
  function siguienteRev() {
    let r = Math.max(Date.now(), ultimoRev + 1, datos.configRev + 1, datos.aparatosRev + 1);
    for (const p of pendientes) r = Math.max(r, p.rev + 1);
    ultimoRev = r;
    return r;
  }
  async function crearComando(tipo, datosCmd) {
    const cmd = { v: 1, tipo, rev: siguienteRev() };
    if (datosCmd) cmd.datos = datosCmd;
    const sobre = await Cripto.cifrar(llave.clave, cmd);
    if (urlIncidencia(sobre).length > MAX_URL) { const e = new Error("demasiado grande"); e.code = "TAMANO"; e.tipo = tipo; throw e; }
    return { id: cmd.rev.toString(36) + Math.floor(Math.random() * 1679616).toString(36), tipo, rev: cmd.rev, creado: Date.now(), sobre, abierto: null, datos: datosCmd || null };
  }
  // Prepara uno o varios cambios, los deja pendientes y abre la hoja para enviarlos. Devuelve true si quedaron listos.
  async function encolar(lista, boton, mensajeOk) {
    const rotulo = boton ? boton.textContent : "";
    if (boton) { boton.disabled = true; boton.textContent = "Guardando…"; }
    try {
      if (!llave || fase !== "lista") throw new Error("sin llave");
      if (!sitio.repo) { const e = new Error("sin repositorio"); e.code = "REPO"; throw e; }
      const nuevos = [];
      for (const c of lista) nuevos.push(await crearComando(c.tipo, c.datos));
      // Un cambio nuevo de ajustes o de aparatos lleva la lista completa: reemplaza al pendiente anterior del mismo tipo
      const reemplaza = new Set(nuevos.filter((n) => n.tipo !== "lecturas").map((n) => n.tipo));
      pendientes = pendientes.filter((p) => !reemplaza.has(p.tipo)).concat(nuevos).sort((p, q) => p.rev - q.rev);
      await guardarPendientes();
      if (mensajeOk) avisar(mensajeOk);
      pintar();
      abrirEnvio();
      return true;
    } catch (e) {
      const c = e && e.code;
      avisar(c === "TAMANO" ? (e.tipo === "aparatos"
          ? "Tu lista de aparatos es demasiado larga para enviarla. Acorta algunos nombres o quita aparatos que no uses."
          : "Son demasiados datos para enviarlos de una vez.")
        : c === "REPO" ? "Esta copia de la app no puede enviar cambios: no sabe cuál es tu repositorio de GitHub."
        : "No se pudo preparar el cambio. Intenta de nuevo.", true);
      return false;
    } finally {
      if (boton) { boton.disabled = false; boton.textContent = rotulo; }
    }
  }

  // ¿Ya están en la nube las lecturas de una importación? Se mira la primera y la última en sus archivos de día.
  async function lecturasAplicadas(p) {
    const l = limpiar.lecturas(p.datos && p.datos.lecturas);
    if (!l.length) return true;
    for (const x of [l[0], l[l.length - 1]]) {
      const fecha = Engine.fechaDe(x.ts);
      if (fecha !== hoy && fecha !== Engine.sumarDias(hoy, -1)) await pedirDia(fecha, true);
      const dia = datos.dias.get(fecha);
      if (!Array.isArray(dia) || !dia.some((y) => y.ts === x.ts)) return false;
    }
    return true;
  }
  async function reconciliarPendientes() {
    if (!pendientes.length) return;
    const quedan = [];
    let aplicados = 0;
    for (const p of pendientes) {
      let listo = false;
      if (p.tipo === "config") listo = datos.configRev >= p.rev;
      else if (p.tipo === "aparatos") listo = datos.aparatosRev >= p.rev;
      else if (p.tipo === "lecturas") listo = !!p.abierto && await lecturasAplicadas(p);
      else if (p.tipo === "prueba") { if (p.abierto && Date.now() - p.abierto > 35 * 60000) continue; } // no se puede comprobar: se retira sola
      if (listo) aplicados += 1; else quedan.push(p);
    }
    if (quedan.length !== pendientes.length) {
      pendientes = quedan;
      await guardarPendientes();
      if (aplicados) { avisoAplicado = Date.now(); avisar(aplicados === 1 ? "Tu cambio ya se aplicó en la nube." : "Tus cambios ya se aplicaron en la nube."); }
    }
  }

  function nombrePendiente(p) {
    if (p.tipo === "config") return "tus ajustes";
    if (p.tipo === "aparatos") { const n = p.datos && Array.isArray(p.datos.aparatos) ? p.datos.aparatos.length : 0; return "tu lista de aparatos (" + n + ")"; }
    if (p.tipo === "lecturas") { const n = p.datos && Array.isArray(p.datos.lecturas) ? p.datos.lecturas.length : 0; return n === 1 ? "1 lectura" : n.toLocaleString("en-US") + " lecturas"; }
    return "un aviso de prueba";
  }
  function estadoPendiente(p) {
    if (!p.abierto) return "Sin enviar: por ahora solo está en este dispositivo.";
    const lento = Date.now() - p.abierto > MIN_PENDIENTE_LENTO * 60000;
    if (p.tipo === "prueba") return "Lo enviaste a GitHub " + cuando(p.abierto) + " El aviso llega con la siguiente corrida de la medición (hasta 30 min).";
    return "Pendiente de aplicar en la nube (hasta 30 min). Lo enviaste a GitHub " + cuando(p.abierto) +
      (lento ? " Está tardando más de lo normal: si no tocaste «Submit new issue» en GitHub, vuelve a enviarlo." : "");
  }

  // ---- Hoja "Enviar cambios": una incidencia de GitHub prellenada por cada grupo de cambios que quepa en una URL ----
  let envioHechos = 0;
  function pasosPorEnviar() {
    const sin = pendientes.filter((p) => !p.abierto);
    if (!sin.length || !sitio || !sitio.repo) return [];
    const grupos = Cripto.repartir(sin.map((p) => p.sobre), urlIncidencia, MAX_URL);
    return grupos.map((g) => ({ url: g.url, items: g.sobres.map((i) => sin[i]) }));
  }
  function pintarEnvio() {
    const dlg = $("dlg-enviar");
    if (!dlg.open) return;
    const pasos = pasosPorEnviar();
    if (!pasos.length) { dlg.close(); return; }
    const total = envioHechos + pasos.length;
    ver("env-paso", total > 1);
    texto("env-paso", "Paso " + (envioHechos + 1) + " de " + total);
    texto("env-que", "Vas a enviar " + enumerar(pasos[0].items.map(nombrePendiente)) + ".");
    $("env-abrir").setAttribute("href", pasos[0].url);
    texto("env-abrir", total > 1 ? "Abrir GitHub (paso " + (envioHechos + 1) + " de " + total + ")" : "Abrir GitHub");
  }
  function abrirEnvio() {
    if (!sitio || !sitio.repo) { avisar("Esta copia de la app no puede enviar cambios: no sabe cuál es tu repositorio de GitHub.", true); return; }
    if (!pasosPorEnviar().length) return;
    const dlg = $("dlg-enviar");
    envioHechos = 0;
    if (!dlg.open) dlg.showModal();
    pintarEnvio();
  }
  function alAbrirGitHub() { // la persona tocó el enlace: esos cambios quedan "enviados a GitHub", pendientes de aplicar
    const pasos = pasosPorEnviar();
    if (!pasos.length) return;
    const ahora = Date.now();
    for (const p of pasos[0].items) p.abierto = ahora;
    envioHechos += 1;
    guardarPendientes();
    window.setTimeout(() => {
      if (pasosPorEnviar().length) { pintarEnvio(); pintar(); return; }
      $("dlg-enviar").close();
      avisar("Al tocar «Submit new issue» en GitHub, tu cambio queda en camino.");
      pintar();
    }, 600);
  }

  let toastTemp = null;
  function avisar(msg, mal) {
    const t = $("toast");
    t.textContent = msg;
    t.className = "toast" + (mal ? " mal" : "");
    t.hidden = false;
    clearTimeout(toastTemp);
    toastTemp = setTimeout(() => { t.hidden = true; }, mal ? 6000 : 3000);
  }

  // ------------------------------------------------------------------
  // Estado que se le pasa al motor: lo descargado, con los cambios pendientes encima
  // ------------------------------------------------------------------
  function configActual() {
    const p = pendienteDe("config");
    const base = p && p.rev > datos.configRev && p.datos ? limpiar.config(p.datos.config) : datos.config;
    return Object.assign({}, Engine.CONFIG_DEFECTO, { avisosConCifras: true, avisosPorCorreo: true }, base || {});
  }
  function aparatosActuales() {
    const p = pendienteDe("aparatos");
    const lista = p && p.rev > datos.aparatosRev && p.datos ? limpiar.aparatos(p.datos.aparatos) : datos.aparatos;
    return lista.slice().sort((a, b) => (a.creado - b.creado) || (a.id < b.id ? -1 : 1));
  }
  function lecturasCrudas() { // lecturas reales descargadas (sin los puntos de control)
    const lista = [];
    for (const l of datos.dias.values()) if (Array.isArray(l)) for (const x of l) lista.push(x);
    return lista;
  }
  function estadoVisible() {
    // Orden: pendientes de importar, puntos de control y lecturas crudas. Con el mismo ts vale la última (gana lo que ya está en la nube).
    const porTs = new Map();
    for (const p of pendientes) if (p.tipo === "lecturas" && p.datos) for (const x of limpiar.lecturas(p.datos.lecturas)) porTs.set(x.ts, x);
    for (const x of datos.puntos) porTs.set(x.ts, x);
    for (const x of lecturasCrudas()) porTs.set(x.ts, x);
    return { config: configActual(), lecturas: Array.from(porTs.values()), registros: [], recargas: [], aparatos: aparatosActuales() };
  }
  function ultimaLecturaNube() { // ts de la lectura más reciente que hay en la nube (sin contar pendientes)
    let ts = null;
    for (const x of datos.puntos) if (ts === null || x.ts > ts) ts = x.ts;
    for (const x of lecturasCrudas()) if (ts === null || x.ts > ts) ts = x.ts;
    return ts;
  }

  // ------------------------------------------------------------------
  // Pintado
  // ------------------------------------------------------------------
  let pintadoPendiente = false;
  function programarPintado() {
    if (pintadoPendiente) return;
    pintadoPendiente = true;
    (window.requestAnimationFrame || setTimeout)(() => { pintadoPendiente = false; pintar(); });
  }
  const firmas = {};
  function cambio(clave, valor) { // true si la sección necesita redibujarse
    const f = JSON.stringify(valor);
    if (firmas[clave] === f) return false;
    firmas[clave] = f;
    return true;
  }

  function pintar() {
    pintarPuerta();
    texto("cab-hoy", "Hoy, " + F.fecha(hoy));
    if (fase !== "lista") return;
    const estado = estadoVisible();
    const r = Engine.calcular(estado, hoy);
    const a = Engine.apoyo(estado, hoy, r);
    ultimoApoyo = a;
    const pasos = [
      () => pintarEstadoDatos(),
      () => pintarPendientes(),
      () => pintarMedicion(a),
      () => pintarAvisos(r),
      () => pintarMedidor(a),
      () => pintarUltimo(r, a),
      () => pintarHoras(IDS_HORAS_HOY, hoy, estado, a),
      () => pintarGrafico(r, a),
      () => pintarProyeccion(r, a),
      () => pintarSaldo(r, a),
      () => pintarHistorial(estado, r, a),
      () => pintarAparatos(estado, r, false),
      () => pintarComparar(r),
      () => pintarAjustes(a),
      () => pintarEnvio()
    ];
    for (const paso of pasos) {
      try { paso(); } catch (e) { console.error(e); }
    }
  }

  // ---- Puerta: lo que se ve mientras no hay datos que mostrar ----
  const TEXTOS_PUERTA = {
    "sin-sal": ["La medición aún no ha arrancado",
      "La medición automática todavía no ha hecho su primera corrida, así que aún no hay datos que mostrar.",
      "Arranca sola poco después de instalarse y luego corre cada 30 minutos. Esta pantalla lo vuelve a comprobar cada minuto: no tienes que hacer nada."],
    "sal-mala": ["No se pudieron leer los datos",
      "El archivo con el que arranca el cifrado llegó dañado.",
      "Suele arreglarse solo en unos minutos. Esta pantalla lo vuelve a comprobar cada minuto."],
    "sin-conexion": ["Sin conexión",
      "No se pudo conectar para descargar tus datos, y en este dispositivo todavía no hay una copia guardada.",
      "Revisa tu conexión a internet. Esta pantalla lo vuelve a intentar cada minuto."],
    "sin-sitio": ["Falta saber de dónde leer",
      "Esta copia de la app no sabe dónde están guardados tus datos.",
      "Ábrela desde su dirección de siempre (la de GitHub Pages)."],
    "no-compatible": ["Este navegador no puede abrir tus datos",
      "Para descifrar tus lecturas hace falta un navegador actual y una dirección segura (https).",
      "Abre la app con Chrome actualizado, desde su dirección de siempre."]
  };
  function pintarPuerta() {
    document.body.classList.toggle("fase-puerta", fase !== "lista");
    if (fase === "lista") return;
    ver("pu-cargando", fase === "cargando");
    ver("pu-clave", fase === "clave");
    const msg = TEXTOS_PUERTA[fase] || null;
    ver("pu-mensaje", !!msg);
    if (fase === "cargando") texto("t-puerta", "Un momento…");
    if (fase === "clave") {
      texto("t-puerta", "Escribe tu clave");
      texto("pu-clave-intro",
        (motivoClave === "cambio" ? "La clave de la medición cambió desde la última vez. Escribe la clave nueva: la misma que está en GitHub (el secreto CLAVE_DATOS)."
          : motivoClave === "no-abre" ? "La llave guardada en este dispositivo ya no abre tus datos. Escribe tu clave otra vez: la misma que está en GitHub (el secreto CLAVE_DATOS)."
          : "Tus lecturas se guardan cifradas. Para verlas en este dispositivo hace falta tu clave: la misma que pusiste en GitHub al preparar la medición (el secreto CLAVE_DATOS).") +
        (importe ? " Después de entrar verás los datos del enlace, para que confirmes si los importas." : ""));
    }
    if (msg) {
      texto("t-puerta", msg[0]);
      texto("pu-msg-1", msg[1]);
      texto("pu-msg-2", msg[2]);
      const reintenta = fase === "sin-sal" || fase === "sal-mala" || fase === "sin-conexion";
      texto("pu-msg-3", reintenta && ultimaComprobacion ? "Última comprobación: " + cuando(ultimaComprobacion) : "");
      ver("pu-reintentar", reintenta);
    }
  }

  // ---- Aviso discreto de qué tan frescos son los datos ----
  function pintarEstadoDatos() {
    const sinConexion = datos.deCache || datos.sinRed;
    let t;
    if (sinConexion) {
      t = "Sin conexión. Ves lo último que se descargó en este dispositivo" +
        (datos.guardado ? " (" + cuando(datos.guardado) + ")" : datos.cargadoEn ? " (" + cuando(datos.cargadoEn) + ")" : "") + ".";
    } else t = "Datos descargados " + cuando(datos.cargadoEn);
    if (!bdOk) t += " Este navegador no deja guardar la llave: tendrás que escribir tu clave cada vez.";
    else if (llave && !llave.verificada) t += " Aún no hay datos cifrados con qué comprobar tu clave; se comprobará con la primera lectura.";
    texto("estado-texto", t);
    $("estado-punto").className = "punto " + (sinConexion ? "mal" : "bien");
    ver("estado-datos", true);
    texto("aj-guardado", t);
  }

  // ---- Cambios pendientes ----
  function pintarPendientes() {
    const sin = pendientes.filter((p) => !p.abierto);
    const enCamino = pendientes.filter((p) => p.abierto);
    let t = "";
    if (sin.length) t = sin.length === 1 ? "Tienes 1 cambio sin enviar. Hasta que lo envíes, solo está en este dispositivo."
      : "Tienes " + sin.length + " cambios sin enviar. Hasta que los envíes, solo están en este dispositivo.";
    else if (enCamino.length) t = (enCamino.length === 1 ? "1 cambio pendiente de aplicar en la nube (hasta 30 min). Ya lo ves aquí." : enCamino.length + " cambios pendientes de aplicar en la nube (hasta 30 min). Ya los ves aquí.");
    texto("pend-banda-txt", t);
    ver("pend-banda", !!t);
    ver("pend-banda-btn", sin.length > 0);
    const tarjeta = (id, p) => {
      ver(id, !!p);
      if (!p) return;
      texto(id + "-txt", p.abierto ? estadoPendiente(p) + " Mientras tanto ya lo ves aquí." : "Cambio sin enviar: por ahora solo está en este dispositivo.");
      const b = $(id).querySelector("[data-abrir-envio]");
      if (b) b.hidden = !!p.abierto;
    };
    tarjeta("ap-pend", pendienteDe("aparatos"));
    tarjeta("aj-pend", pendienteDe("config"));
    ver("tj-pend", pendientes.length > 0);
    ver("pend-enviar", sin.length > 0);
    if (!cambio("pend", [pendientes.map((p) => [p.id, p.abierto, estadoPendiente(p)]), confirmando])) return;
    const ul = $("pend-lista");
    ul.replaceChildren();
    for (const p of pendientes) {
      const nombre = nombrePendiente(p);
      const ruta = "pendientes/" + p.id;
      const acc = [];
      if (p.abierto) acc.push(el("button", { type: "button", class: "btn sec", text: "Volver a enviar", on: { click: () => { p.abierto = null; guardarPendientes(); pintar(); abrirEnvio(); } } }));
      acc.push(el("button", { type: "button", class: "btn sec", text: "Descartar", on: { click: () => { confirmando = ruta; pintar(); } } }));
      const li = el("li", null, [
        el("div", null, [
          el("p", { class: "t" }, [nombre.charAt(0).toUpperCase() + nombre.slice(1), chip(p.abierto ? "Pendiente" : "Sin enviar", "pendiente")]),
          el("p", { class: "s", text: estadoPendiente(p) })
        ])
      ]);
      if (confirmando === ruta) {
        const si = el("button", { type: "button", class: "btn peligro", text: "Sí, descartar", on: { click: async () => {
          pendientes = pendientes.filter((x) => x !== p);
          await guardarPendientes();
          confirmando = null;
          avisar("Cambio descartado.");
          pintar();
        } } });
        li.append(el("div", { class: "confirmar", role: "group", "aria-label": "Confirmar descarte" }, [
          el("p", { text: "¿Descartar " + nombre + "? " + (p.abierto ? "Si ya tocaste «Submit new issue» en GitHub, la nube lo aplicará de todas formas." : "No se enviará a la nube.") }),
          el("div", { class: "acciones" }, [si, el("button", { type: "button", class: "btn sec", text: "Cancelar", on: { click: () => { confirmando = null; pintar(); } } })])
        ]));
      } else li.append(el("div", { class: "acciones" }, acc));
      ul.append(li);
    }
  }

  // ---- Estado de la medición automática: nunca en silencio ----
  const RESULTADOS = { ok: "guardó una lectura nueva", sin_lectura_nueva: "no había lectura nueva", fallo: "no pudo leer la página de balance" };
  function pintarMedicion(a) {
    const ahora = Date.now();
    const l = datos.latido;
    const tsUlt = ultimaLecturaNube();
    const minCorrida = l ? (ahora - l.ultimaCorrida) / 60000 : null;
    const horasLectura = tsUlt ? (ahora - msDeTs(tsUlt)) / 3600000 : null;
    const sinConexion = datos.deCache || datos.sinRed;
    const puedeSerConexion = sinConexion ? " Puede ser solo que este dispositivo está sin conexión y muestra datos guardados." : "";
    let av = null; // [nivel, título, detalle]
    if (l && minCorrida > MIN_CORRIDA_VIEJA) {
      av = ["critico", "La medición automática está detenida",
        "No corre desde " + cuando(l.ultimaCorrida) + " (hace " + hace(ahora - l.ultimaCorrida) + "); debería correr cada 30 minutos. Lo que ves puede estar desactualizado." + puedeSerConexion];
    } else if (horasLectura !== null && horasLectura > HORAS_LECTURA_VIEJA) {
      av = ["critico", "No llegan lecturas nuevas",
        "La última lectura guardada es del " + F.fechaHora(tsUlt) + " (hace " + hace(ahora - msDeTs(tsUlt)) + ")." +
        (l ? " La medición sí corrió " + cuando(l.ultimaCorrida) + (l.resultado === "fallo" ? ", pero no pudo leer la página de balance de tu medidor." : ", pero la página de balance de tu medidor no trae una lectura más nueva.")
          : " No se sabe cuándo corrió la medición por última vez.") + puedeSerConexion];
    } else if (l && l.resultado === "fallo") {
      av = ["aviso", "La última corrida no pudo leer tu medidor",
        "La medición corrió " + cuando(l.ultimaCorrida) + " y no pudo leer la página de balance. Lo vuelve a intentar sola en la siguiente corrida."];
    } else if (!tsUlt) {
      av = ["info", "Aún no hay lecturas",
        l ? "La medición automática ya corrió (" + cuando(l.ultimaCorrida) + "), pero todavía no ha guardado una lectura. Vuelve en un rato."
          : "La medición automática ya arrancó, pero todavía no ha guardado su primera lectura. Vuelve en un rato."];
    } else if (!l) {
      av = ["aviso", "No se sabe cuándo corrió la medición", "Falta el registro de la última corrida. Si sigue así en una hora, revisa la medición en GitHub."];
    }
    texto("mt-medicion", l
      ? "Medición automática: última corrida " + cuando(l.ultimaCorrida) + (RESULTADOS[l.resultado] ? "; " + RESULTADOS[l.resultado] + "." : "")
      : "Medición automática: aún no se sabe cuándo corrió por última vez.");
    ver("alerta-medicion", !!av);
    if (!cambio("medicion", av)) return;
    const ul = $("alerta-medicion");
    ul.replaceChildren();
    if (!av) return;
    ul.append(el("li", { class: "av " + av[0] }, [
      icono(av[0]),
      el("p", { class: "nivel", text: NIVELES[av[0]] }),
      el("p", { class: "titulo", text: av[1] }),
      el("p", { class: "texto", text: av[2] })
    ]));
  }

  // ---- Avisos ----
  const NIVELES = { critico: "Urgente", aviso: "Atención", info: "Nota" };
  function textoAviso(al, fuente) {
    const dias = (n) => (n < 1 ? "menos de un día" : "unos " + F.dias(Math.floor(n)));
    switch (al.codigo) {
      case "LIMITE_DIARIO":
        return al.nivel === "critico"
          ? ["Pasaste tu límite diario", "El " + F.fecha(al.fecha) + " consumiste " + F.kwh(al.kwh) + ". Tu límite es " + F.kwh(al.limite) + "."]
          : ["Cerca de tu límite diario", "El " + F.fecha(al.fecha) + " consumiste " + F.kwh(al.kwh) + ", casi tu límite de " + F.kwh(al.limite) + "."];
      case "LIMITE_HOY":
        return al.nivel === "critico"
          ? ["Hoy ya pasaste tu límite diario", "Llevas " + F.kwh(al.kwh) + " hoy. Tu límite es " + F.kwh(al.limite) + "."]
          : ["Hoy estás cerca de tu límite diario", "Llevas " + F.kwh(al.kwh) + " hoy, casi tu límite de " + F.kwh(al.limite) + "."];
      case "PRESUPUESTO":
        if (al.motivo === "gastado") return ["Ya pasaste tu presupuesto del mes", "Llevas cerca de " + F.rd(al.rd) + " (estimado). Tu presupuesto es " + F.rd(al.presupuesto) + "."];
        if (al.motivo === "proyeccion") return ["Vas a pasar tu presupuesto", "A este ritmo el mes cerraría en cerca de " + F.rd(al.proyRd) + " (estimado). Tu presupuesto es " + F.rd(al.presupuesto) + "."];
        return ["Cerca de tu presupuesto", "La proyección del mes es " + F.rd(al.proyRd) + " (estimado), casi tu presupuesto de " + F.rd(al.presupuesto) + "."];
      case "SALDO_BAJO":
        return [al.nivel === "critico" ? "Saldo bajo: recarga pronto" : "Tu saldo se está acabando",
          (al.estimadoKwh != null ? "Tu balance (" + F.kwh(al.estimadoKwh) + ", aprox. " + F.rd(al.estimado) + ")" : "Tu saldo estimado (" + F.rd(al.estimado) + ")") +
          " alcanza para " + dias(al.diasRestantes) + " (estimado). Se agotaría cerca del " + F.fecha(al.fechaAgotamiento) + "." +
          (fuente === "teorico" ? " La cuenta usa tu lista de aparatos, porque aún no hay días completos medidos." : "") +
          (fuente === "parcial" ? " La cuenta usa el ritmo medido entre tu primera y tu última lectura; se afina cuando haya un día completo." : "")];
      case "PICO":
        return ["Consumo más alto de lo normal", "El " + F.fecha(al.fecha) + " consumiste " + F.kwh(al.kwh) + ". El promedio de los días anteriores fue " + F.kwh(al.media) + "."];
      case "SIN_REGISTRO":
        if (al.ultimaLectura) return ["Faltan lecturas recientes", "Hace más de un día que no llega una lectura: la última es del " + F.fechaHora(al.ultimaLectura) + " Mira arriba el estado de la medición automática."];
        return al.ultimaFecha
          ? ["Faltan datos recientes", "Tu último día con datos es el " + F.fecha(al.ultimaFecha) + ". Mira arriba el estado de la medición automática."]
          : ["Aún no hay datos", "La medición automática guarda una lectura cada 30 minutos. Cuando llegue la primera, verás aquí tu consumo."];
      default:
        return [al.codigo, ""];
    }
  }
  function pintarAvisos(r) {
    const poco = pocasHoras(r);
    if (!cambio("avisos", [r.alertas, hoy, r.promedio.fuente, poco])) return;
    const ul = $("avisos");
    ul.replaceChildren();
    if (!r.alertas.length) {
      ul.append(el("li", { class: "sin-avisos", text: "Sin avisos por ahora." +
        (poco ? " Ojo: por ahora los cálculos salen de solo " + F.horas(poco.horas) + " de medición; mira la nota en Saldo y recarga." : "") }));
      return;
    }
    for (const al of r.alertas) {
      const nivel = NIVELES[al.nivel] ? al.nivel : "info";
      const [titulo, detalle] = textoAviso(al, r.promedio.fuente);
      ul.append(el("li", { class: "av " + nivel }, [
        icono(nivel),
        el("p", { class: "nivel", text: NIVELES[nivel] }),
        el("p", { class: "titulo", text: titulo }),
        el("p", { class: "texto", text: detalle })
      ]));
    }
  }

  // ---- Tu medidor: última lectura, ritmo y parcial de hoy ----
  function pintarMedidor(a) {
    const m = a.medidor;
    ver("mt-datos", !!m);
    ver("mt-vacio", !m);
    if (!m) return;
    texto("mt-cuando", "Última lectura: " + F.fechaHora(m.ts));
    // Lo de hoy se mide desde la medianoche, o desde la primera lectura si esta llegó después (primer día con datos)
    const minUlt = Number(m.ts.slice(11, 13)) * 60 + Number(m.ts.slice(14, 16));
    const minCubiertos = m.hoy ? Math.round(m.hoy.horas * 60) : 0;
    const dos = (n) => (n < 10 ? "0" : "") + n;
    const horaDeMin = (min) => F.hora("0000-00-00T" + dos(Math.floor(min / 60)) + ":" + dos(min % 60));
    if (!m.hoy) {
      texto("mt-hoy", "Sin lectura hoy");
      texto("mt-hoy-rd", "Aún no ha llegado ninguna lectura de hoy.");
    } else if (minCubiertos === 0 && minUlt > 0) {
      texto("mt-hoy", "Sin dato aún");
      texto("mt-hoy-rd", "Solo hay una lectura. Con la siguiente se verá cuánto llevas hoy.");
    } else {
      texto("mt-hoy", F.kwh(m.hoy.kwh));
      texto("mt-hoy-rd", "aprox. " + F.rd(m.hoy.rd) + (minCubiertos < minUlt
        ? ", de " + horaDeMin(minUlt - minCubiertos) + " a " + F.hora(m.ts) + " (desde tu primera lectura)"
        : ", hasta las " + F.hora(m.ts)));
    }
    texto("mt-ritmo", m.ritmo ? F.kw(m.ritmo.kw) : "Sin dato");
    texto("mt-ritmo-rd", m.ritmo ? "aprox. " + F.rd(m.ritmo.rdHora) + " por hora, entre tus dos últimas lecturas" : "Hace falta una segunda lectura.");
    texto("mt-balance", m.balanceKwh != null ? F.kwh(m.balanceKwh) : "Sin dato");
    texto("mt-balance-rd", m.balanceKwh != null ? "aprox. " + F.rd(m.balanceRd) : "La página de tu medidor no trajo el balance.");
    texto("mt-lectura", F.kwh(m.lectura));
    texto("mt-corte", m.corte != null ? "Suspensión al llegar a " + F.kwh(m.corte) : "");
  }

  // ---- Último día completo ----
  function pintarUltimo(r, a) {
    ver("ult-datos", !!a.ultimo);
    ver("ult-vacio", !a.ultimo);
    if (!a.ultimo) return;
    texto("ult-fecha", F.fecha(a.ultimo.fecha) + " · calculado con tus lecturas");
    texto("ult-kwh", F.num1(a.ultimo.kwh));
    texto("ult-rd", "aprox. " + F.rd(a.ultimo.rd) + " con tu tarifa de " + F.tarifa(a.config.tarifa));
    texto("ult-prom", r.promedio.fuente === "registros"
      ? "Promedio de tus últimos 7 días: " + F.kwh(r.promedio.kwhDia) + " al día (" + F.dias(r.promedio.diasUsados) + " con datos)."
      : "");
  }

  // ------------------------------------------------------------------
  // Gráficos de barras (mismo estilo para días y para horas)
  // ------------------------------------------------------------------
  const grafSel = {};
  function pasoBonito(x) {
    const pot = Math.pow(10, Math.floor(Math.log10(x)));
    const f = x / pot;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pot;
  }
  // o: { clave, puntos: [{ pos, kwh, clase, fuerte, detalle }], ranuras, marcas: [{ pos, texto }], limite, etiqueta }
  function dibujarBarras(caja, o) {
    const ancho = Math.floor(caja.clientWidth);
    if (ancho < 120) return; // la pantalla no está visible: se dibuja al entrar
    if (!cambio(o.clave, [o.puntos, o.limite, o.ranuras, o.marcas, o.etiqueta, ancho])) return;
    const limite = o.limite;
    const alto = 210, mI = 30, mD = 6, mS = 20, mB = 24;
    const pW = ancho - mI - mD, pH = alto - mS - mB, base = mS + pH;
    let maxV = limite != null ? limite : 0;
    for (const d of o.puntos) maxV = Math.max(maxV, d.kwh);
    if (!(maxV > 0)) maxV = 1;
    const paso = pasoBonito(maxV / 3);
    const tope = Math.ceil(maxV / paso - 1e-9) * paso;
    const y = (v) => base - (v / tope) * pH;
    const banda = pW / o.ranuras;
    const anchoBarra = Math.max(2, Math.min(24, banda - 2));
    const decimales = paso < 0.1 ? 2 : paso < 1 ? 1 : 0;

    const s = svg("svg", { viewBox: "0 0 " + ancho + " " + alto, width: ancho, height: alto, role: "img", tabindex: "0", "aria-label": o.etiqueta });
    for (let v = 0; v <= tope + paso / 2; v += paso) {
      s.append(svg("line", { class: v === 0 ? "g-eje" : "g-rejilla", x1: mI, x2: ancho - mD, y1: y(v), y2: y(v) }));
      const t = svg("text", { class: "g-txt", x: mI - 6, y: y(v) + 4, "text-anchor": "end" });
      t.textContent = v.toFixed(decimales);
      s.append(t);
    }
    for (const m of o.marcas) {
      const t = svg("text", { class: "g-txt", x: mI + (m.pos + 0.5) * banda, y: alto - 6, "text-anchor": "middle" });
      t.textContent = m.texto;
      s.append(t);
    }
    const barras = [];
    o.puntos.forEach((d) => {
      const cx = mI + (d.pos + 0.5) * banda;
      const x0 = cx - anchoBarra / 2, yT = y(d.kwh), h = base - yT;
      const rr = Math.max(0, Math.min(4, anchoBarra / 2, h));
      const p = svg("path", { class: "g-barra" + (d.clase ? " " + d.clase : ""), d: "M" + x0 + "," + base + "V" + (yT + rr) + "Q" + x0 + "," + yT + " " + (x0 + rr) + "," + yT +
        "H" + (x0 + anchoBarra - rr) + "Q" + (x0 + anchoBarra) + "," + yT + " " + (x0 + anchoBarra) + "," + (yT + rr) + "V" + base + "Z" });
      s.append(p);
      barras.push({ p, cx, yT, d });
    });
    if (limite != null) {
      const yl = y(limite);
      s.append(svg("line", { class: "g-limite", x1: mI, x2: ancho - mD, y1: yl, y2: yl })); // su rótulo va en la leyenda, para no tapar barras
    }
    // Zonas de toque: toda la columna, más ancha que la barra
    const tip = el("div", { class: "g-tip", hidden: true });
    function mostrarTip(i) {
      barras.forEach((b, j) => b.p.classList.toggle("sel", j === i));
      grafSel[o.clave] = i;
      if (i < 0) { tip.hidden = true; return; }
      const b = barras[i];
      tip.replaceChildren(el("strong", { text: b.d.fuerte }), b.d.detalle);
      tip.hidden = false;
      const esc = caja.clientWidth / ancho;
      const tw = tip.offsetWidth, th = tip.offsetHeight;
      tip.style.left = Math.max(0, Math.min(caja.clientWidth - tw, b.cx * esc - tw / 2)) + "px";
      tip.style.top = Math.max(0, b.yT * esc - th - 8) + "px";
    }
    barras.forEach((b, i) => {
      const z = svg("rect", { class: "g-zona", x: b.cx - Math.max(banda, 12) / 2, y: mS, width: Math.max(banda, 12), height: pH });
      z.addEventListener("pointerenter", () => mostrarTip(i));
      z.addEventListener("pointerdown", () => mostrarTip(i));
      s.append(z);
    });
    s.addEventListener("pointerleave", (ev) => { if (ev.pointerType === "mouse") mostrarTip(-1); });
    s.addEventListener("keydown", (ev) => {
      if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
      ev.preventDefault();
      const n = barras.length;
      const sel = grafSel[o.clave];
      const sig = sel == null || sel < 0 ? (ev.key === "ArrowLeft" ? n - 1 : 0) : Math.max(0, Math.min(n - 1, sel + (ev.key === "ArrowLeft" ? -1 : 1)));
      mostrarTip(sig);
    });
    s.addEventListener("focus", () => { if (!(grafSel[o.clave] >= 0) && s.matches(":focus-visible")) mostrarTip(barras.length - 1); });
    s.addEventListener("blur", () => mostrarTip(-1));
    grafSel[o.clave] = -1;
    caja.replaceChildren(s, tip);
  }

  // ---- Consumo por día de un mes (Resumen: el mes de hoy; Historial: el mes elegido) ----
  const IDS_DIAS_HOY = { clave: "graf", titulo: "t-graf", graf: "graf", vacio: "graf-vacio", leyenda: "graf-leyenda", leyDia: "ley-dia", leyParcial: "ley-parcial", leyLimite: "ley-limite", tablaDet: "graf-tabla-det", tabla: "graf-tabla", sub: "graf-sub" };
  const IDS_DIAS_HIST = { clave: "hm", titulo: null, graf: "hm-graf", vacio: "hm-vacio", leyenda: "hm-leyenda", leyDia: "hm-ley-dia", leyParcial: "hm-ley-parcial", leyLimite: "hm-ley-limite", tablaDet: "hm-tabla-det", tabla: "hm-tabla", sub: "hm-sub" };
  function pintarDias(ids, mes, puntos, limite, sub) { // mes = "YYYY-MM"; puntos = [{ fecha, dia, kwh, rd, sobreLimite, parcial }]
    const caja = $(ids.graf);
    const nombreMes = F.mesLargo(mes + "-01");
    const diasMes = Engine.diasDelMes(mes + "-01");
    const parcial = puntos.some((d) => d.parcial);
    const hay = puntos.length > 0;
    ver(ids.vacio, !hay);
    ver(ids.leyenda, hay && (parcial || limite != null));
    ver(ids.leyDia, parcial);
    ver(ids.leyParcial, parcial);
    ver(ids.leyLimite, limite != null);
    texto(ids.leyLimite, limite != null ? "Tu límite: " + F.kwh(limite) : "");
    ver(ids.tablaDet, hay);
    caja.hidden = !hay;
    texto(ids.sub, hay ? sub : "");
    if (!hay) { firmas[ids.clave] = null; firmas[ids.clave + "-tabla"] = null; return; }
    if (cambio(ids.clave + "-tabla", [puntos, hoy])) { // tabla equivalente
      const cuerpo = $(ids.tabla);
      cuerpo.replaceChildren();
      for (const d of puntos) {
        cuerpo.append(el("tr", null, [
          el("th", { scope: "row", text: F.fecha(d.fecha) + (d.parcial ? " (hoy, parcial)" : "") + (d.sobreLimite ? " (sobre el límite)" : "") }),
          el("td", { text: F.num1(d.kwh) }), el("td", { text: F.rd(d.rd) })
        ]));
      }
    }
    dibujarBarras(caja, {
      clave: ids.clave, ranuras: diasMes, limite,
      marcas: [1, 5, 10, 15, 20, 25, diasMes].map((dia) => ({ pos: dia - 1, texto: String(dia) })),
      etiqueta: "Gráfico de barras del consumo por día de " + nombreMes + ", en kWh. Usa las flechas izquierda y derecha para recorrer los días. La tabla de abajo tiene los mismos datos.",
      puntos: puntos.map((d) => ({
        pos: d.dia - 1, kwh: d.kwh, clase: d.parcial ? "parcial" : "", fuerte: F.kwh(d.kwh),
        detalle: F.fecha(d.fecha) + " · aprox. " + F.rd(d.rd) + (d.parcial ? " · hoy, parcial" : "") + (d.sobreLimite ? " · sobre el límite" : "")
      }))
    });
  }
  function puntosDelMes(mes, r, a) {
    const limite = a.config.limiteDiarioKwh;
    if (mes === Engine.mesDe(hoy)) {
      // Con una sola lectura hoy todavía no hay consumo medido (0 horas): no se dibuja una barra en cero
      const parcial = a.parcialHoy && a.medidor && a.medidor.hoy && a.medidor.hoy.horas > 0 ? a.parcialHoy : null;
      return parcial ? a.dias.concat([parcial]) : a.dias;
    }
    const registros = r.lecturas ? r.lecturas.registros : [];
    return registros.filter((x) => Engine.mesDe(x.fecha) === mes).map((x) => ({
      fecha: x.fecha, dia: Engine.diaDelMes(x.fecha), kwh: x.kwh, rd: Engine.rdDesdeKwh(x.kwh, a.config.tarifa),
      sobreLimite: limite != null && x.kwh > limite, parcial: false
    }));
  }
  function pintarGrafico(r, a) {
    const limite = a.config.limiteDiarioKwh;
    texto("t-graf", "Consumo por día de " + F.mesLargo(hoy));
    let sub = (r.mes.diasConRegistro > 0 ? "Llevas " + F.kwh(r.mes.kwh) + " en " + F.dias(r.mes.diasConRegistro) + (r.mes.diasConRegistro === 1 ? " completo. " : " completos. ") : "") +
      "Cada barra es un día, en kWh.";
    if (limite != null) sub += " " + (r.mes.diasSobreLimite === 0 ? "Ningún día pasó tu límite." : F.dias(r.mes.diasSobreLimite) + " sobre tu límite.");
    pintarDias(IDS_DIAS_HOY, Engine.mesDe(hoy), puntosDelMes(Engine.mesDe(hoy), r, a), limite, sub);
  }

  // ---- Consumo por hora de un día (Resumen: hoy; Historial: el día elegido) ----
  const IDS_HORAS_HOY = { clave: "hh", graf: "hh-graf", vacio: "hh-vacio", vacioTxt: "hh-vacio-txt", leyenda: "hh-leyenda", leyCompleta: "hh-ley-completa", leyParcial: "hh-ley-parcial", leyEstimada: "hh-ley-estimada", tablaDet: "hh-tabla-det", tabla: "hh-tabla", sub: "hh-sub" };
  const IDS_HORAS_HIST = { clave: "hd", graf: "hd-graf", vacio: "hd-vacio", vacioTxt: "hd-vacio-txt", leyenda: "hd-leyenda", leyCompleta: "hd-ley-completa", leyParcial: "hd-ley-parcial", leyEstimada: "hd-ley-estimada", tablaDet: "hd-tabla-det", tabla: "hd-tabla", sub: "hd-sub" };
  function pintarHoras(ids, fecha, estado, a) {
    const caja = $(ids.graf);
    const tarifa = a.config.tarifa;
    const cargado = datos.dias.has(fecha);        // hoy y ayer siempre; otros días, cuando se piden
    const estadoDia = datos.diaEstado.get(fecha);
    const esHoy = fecha === hoy;
    // Horas con consumo repartido: las que no tienen ninguna lectura real dentro ni en sus bordes (un hueco de la medición)
    const tReales = [];
    for (const x of estado.lecturas) if (!x.ts.endsWith("T00:00") || lecturaEsReal(x.ts)) tReales.push(Engine.horasDe(x.ts));
    const t0 = Engine.horasDeFecha(fecha);
    const horas = cargado ? Engine.porHora(estado.lecturas, fecha, hoy).map((h) => {
      const medida = h.kwh !== null && tReales.some((t) => t >= t0 + h.hora && t <= t0 + h.hora + 1);
      // R(t) nunca baja; un negativo aquí solo puede ser ruido de coma flotante
      return { hora: h.hora, kwh: h.kwh === null ? null : Math.max(0, h.kwh), parcial: h.parcial, estimada: h.kwh !== null && !medida };
    }) : [];
    const con = horas.filter((h) => h.kwh !== null);
    const hay = con.length > 0;
    let vacio = "";
    if (!cargado) vacio = estadoDia === "error" ? "No se pudieron descargar las lecturas de ese día. Revisa tu conexión y toca Actualizar." : "Descargando las lecturas de ese día…";
    else if (!hay) vacio = esHoy ? "Hoy todavía no hay consumo medido. Aparece cuando lleguen dos lecturas de hoy." : "No hay lecturas que cubran ese día.";
    ver(ids.vacio, !hay);
    texto(ids.vacioTxt, vacio);
    const hayParcial = con.some((h) => h.parcial), hayEstimada = con.some((h) => h.estimada);
    ver(ids.leyenda, hay && (hayParcial || hayEstimada));
    ver(ids.leyCompleta, hayParcial || hayEstimada);
    ver(ids.leyParcial, hayParcial);
    ver(ids.leyEstimada, hayEstimada);
    ver(ids.tablaDet, hay);
    caja.hidden = !hay;
    if (!hay) { texto(ids.sub, ""); firmas[ids.clave] = null; firmas[ids.clave + "-tabla"] = null; return; }

    let total = 0, mayor = con[0];
    for (const h of con) { total += h.kwh; if (h.kwh > mayor.kwh) mayor = h; }
    const sinArchivo = datos.dias.get(fecha) === null;
    texto(ids.sub, (esHoy ? "Hoy llevas " : "El " + F.fecha(fecha) + ": ") + F.kwh(total) + " (aprox. " + F.rd(Engine.rdDesdeKwh(total, tarifa)) + ") en " +
      (con.length === 1 ? "1 hora" : con.length + " horas") + " con datos." +
      (mayor.kwh > 0 ? " La hora de más consumo empezó a las " + horaCorta(mayor.hora) + " (" + kwhHora(mayor.kwh) + " kWh)." : "") +
      (sinArchivo && !esHoy ? " Ese día no llegó ninguna lectura: su consumo se repartió parejo entre las horas." : ""));
    const rotulo = (h) => (h.parcial ? " (hora parcial)" : "") + (h.estimada ? " (sin lecturas: repartido parejo)" : "");
    if (cambio(ids.clave + "-tabla", [horas, tarifa])) {
      const cuerpo = $(ids.tabla);
      cuerpo.replaceChildren();
      for (const h of con) {
        cuerpo.append(el("tr", null, [
          el("th", { scope: "row", text: horaCorta(h.hora) + rotulo(h) }),
          el("td", { text: kwhHora(h.kwh) }), el("td", { text: F.rd(Engine.rdDesdeKwh(h.kwh, tarifa)) })
        ]));
      }
    }
    dibujarBarras(caja, {
      clave: ids.clave, ranuras: 24, limite: null,
      marcas: [0, 6, 12, 18].map((h) => ({ pos: h, texto: horaCorta(h) })),
      etiqueta: "Gráfico de barras del consumo por hora " + (esHoy ? "de hoy" : "del " + F.fecha(fecha)) + ", en kWh. Usa las flechas izquierda y derecha para recorrer las horas. La tabla de abajo tiene los mismos datos.",
      puntos: con.map((h) => ({
        pos: h.hora, kwh: h.kwh, clase: h.estimada ? "estimada" : h.parcial ? "parcial" : "", fuerte: kwhHora(h.kwh) + " kWh",
        detalle: "de " + horaCorta(h.hora) + " a " + horaCorta((h.hora + 1) % 24) + " · aprox. " + F.rd(Engine.rdDesdeKwh(h.kwh, tarifa)) +
          (h.parcial ? " · hora parcial" : "") + (h.estimada ? " · sin lecturas: repartido parejo" : "")
      }))
    });
  }
  // Un punto de control de las 00:00 suele ser calculado (no una lectura real); lo es solo si está en el archivo de su día
  function lecturaEsReal(ts) {
    const dia = datos.dias.get(Engine.fechaDe(ts));
    if (Array.isArray(dia) && dia.some((x) => x.ts === ts)) return true;
    return pendientes.some((p) => p.tipo === "lecturas" && p.datos && Array.isArray(p.datos.lecturas) && p.datos.lecturas.some((x) => x && x.ts === ts));
  }

  // ---- Historial ----
  function limitesHistorial(r) {
    const primera = r.lecturas && r.lecturas.primera ? Engine.fechaDe(r.lecturas.primera.ts) : hoy;
    return { primera: primera < hoy ? primera : hoy, ultima: hoy };
  }
  function pintarHistorial(estado, r, a) {
    const lim = limitesHistorial(r);
    let dia = histDia && ES_FECHA.test(histDia) ? histDia : hoy;
    if (dia > lim.ultima) dia = lim.ultima;
    if (dia < lim.primera) dia = lim.primera;
    const campo = $("hd-fecha");
    campo.min = lim.primera;
    campo.max = lim.ultima;
    if (document.activeElement !== campo && campo.value !== dia) campo.value = dia;
    $("hd-ant").disabled = dia <= lim.primera;
    $("hd-sig").disabled = dia >= lim.ultima;
    texto("t-h-horas", dia === hoy ? "Consumo por hora de hoy" : "Consumo por hora del " + F.fecha(dia));
    if (vistaActual === "historial" && !datos.dias.has(dia) && !datos.diaEstado.has(dia)) pedirDia(dia);
    pintarHoras(IDS_HORAS_HIST, dia, estado, a);

    // Consumo por día del mes elegido
    const mesHoy = Engine.mesDe(hoy);
    const mesPrimero = Engine.mesDe(lim.primera);
    let mes = histMes && /^\d{4}-\d{2}$/.test(histMes) ? histMes : mesHoy;
    if (mes > mesHoy) mes = mesHoy;
    if (mes < mesPrimero) mes = mesPrimero;
    $("hm-ant").disabled = mes <= mesPrimero;
    $("hm-sig").disabled = mes >= mesHoy;
    texto("hm-mes", F.mesLargo(mes + "-01") + " de " + mes.slice(0, 4));
    const puntos = puntosDelMes(mes, r, a);
    const completos = puntos.filter((d) => !d.parcial);
    let suma = 0;
    for (const d of completos) suma += d.kwh;
    const limite = a.config.limiteDiarioKwh;
    pintarDias(IDS_DIAS_HIST, mes, puntos, limite,
      (completos.length ? F.kwh(suma) + " en " + F.dias(completos.length) + (completos.length === 1 ? " completo. " : " completos. ") : "") + "Cada barra es un día, en kWh.");
    texto("hm-vacio-txt", mes === mesHoy
      ? "Aún no hay consumo por día que mostrar este mes. El consumo se calcula entre dos lecturas: con la próxima aparece la barra de hoy, y cada día completo tendrá la suya."
      : "No hay días con consumo medido en " + F.mesLargo(mes + "-01") + ".");

    // Lecturas reales del día elegido, de la más reciente a la más antigua
    const crudas = datos.dias.get(dia);
    const tsDia = new Set(Array.isArray(crudas) ? crudas.map((x) => x.ts) : []);
    const items = a.lecturas.filter((x) => tsDia.has(x.ts));
    texto("t-h-lec", dia === hoy ? "Lecturas de hoy" : "Lecturas del " + F.fecha(dia));
    texto("hl-nota", items.length ? (items.length === 1 ? "1 lectura guardada." : items.length + " lecturas guardadas.") + " Las copia la medición automática de la página de balance de tu medidor." : "");
    ver("hl-vacio", !items.length);
    texto("hl-vacio-txt", !datos.dias.has(dia) ? (datos.diaEstado.get(dia) === "error" ? "No se pudieron descargar las lecturas de ese día." : "Descargando…")
      : dia === hoy ? "Hoy todavía no ha llegado ninguna lectura." : "Ese día no llegó ninguna lectura.");
    ver("hl-mas", items.length > lecVisible);
    if (cambio("histLec", [items, lecVisible, dia, hoy])) {
      const ul = $("hl-lista");
      ul.replaceChildren();
      for (const x of items.slice(0, lecVisible)) {
        ul.append(filaHist({
          titulo: F.hora(x.ts),
          chips: [x.usada ? null : chip("No se usa")],
          detalle: "Lectura " + F.kwh(x.lectura) + (x.balanceKwh != null ? " · balance " + F.kwh(x.balanceKwh) : " · sin balance") +
            (x.usada ? "" : " · es menor que una lectura anterior")
        }));
      }
    }

    // Recargas detectadas
    const recargas = a.recargasDetectadas.slice().sort((p, q) => (p.fecha < q.fecha ? 1 : p.fecha > q.fecha ? -1 : 0));
    ver("hist-rec-vacio", !recargas.length);
    if (cambio("histRec", [recargas, hoy])) {
      const ul = $("hist-rec");
      ul.replaceChildren();
      for (const it of recargas.slice(0, 40)) {
        ul.append(filaHist({
          titulo: F.fecha(it.fecha),
          chips: [chip("Detectada")],
          detalle: F.kwh(it.kwh) + " · aprox. " + F.rd(it.rd) + " · detectada automáticamente: el balance subió entre dos lecturas"
        }));
      }
    }
  }
  function chip(t, clase) { return el("span", { class: "chip" + (clase ? " " + clase : ""), text: t }); }
  function filaHist(o) { // una fila de lista: título, etiquetas y detalle
    return el("li", null, [
      el("div", null, [
        el("p", { class: "t" }, [o.titulo].concat(o.chips || [])),
        el("p", { class: "s", text: o.detalle })
      ])
    ]);
  }
  function moverDia(n) {
    const actual = $("hd-fecha").value && ES_FECHA.test($("hd-fecha").value) ? $("hd-fecha").value : hoy;
    histDia = Engine.sumarDias(actual, n);
    lecVisible = 12;
    pintar();
  }
  function moverMes(n) {
    const base = histMes && /^\d{4}-\d{2}$/.test(histMes) ? histMes : Engine.mesDe(hoy);
    const d = new Date(Date.UTC(Number(base.slice(0, 4)), Number(base.slice(5, 7)) - 1 + n, 1));
    histMes = d.getUTCFullYear() + "-" + dos(d.getUTCMonth() + 1);
    pintar();
  }

  // Estimado hecho con menos de un día de medición y por debajo de lo que suma la lista de aparatos:
  // devuelve las horas medidas y el teórico para poder advertirlo. null si no aplica.
  function pocasHoras(r) {
    const p = r.promedio;
    if (p.fuente !== "parcial" || !(p.horasMedidas < 24) || !(r.teorico.kwhDia > p.kwhDia)) return null;
    let rdMes = 0;
    for (const z of r.teorico.zonas) rdMes += z.rdMes;
    return { horas: p.horasMedidas, teoricoKwhDia: r.teorico.kwhDia, teoricoRdMes: rdMes };
  }

  // ---- Proyección del mes ----
  function pintarProyeccion(r, a) {
    const ninguno = r.promedio.fuente === "ninguno" && r.mes.diasConRegistro === 0;
    ver("proy-datos", !ninguno);
    ver("proy-vacio", ninguno);
    ver("proy-presu", !ninguno && !!a.presupuesto);
    ver("proy-sin-presu", !ninguno && !a.presupuesto);
    if (ninguno) { texto("proy-nota", ""); return; }
    texto("proy-rd", F.rd(r.mes.proyRd));
    texto("proy-kwh", F.kwh(r.mes.proyKwh));
    let nota = r.mes.diasConRegistro > 0
      ? "Llevas cerca de " + F.rd(r.mes.rd) + " en " + F.dias(r.mes.diasConRegistro) + " con datos de " + r.mes.diasMes + ". "
      : "Este mes aún no tiene días completos con datos. ";
    if (r.promedio.fuente === "parcial" && a.medicion) {
      nota += "Por ahora la cifra sale del ritmo medido entre tu primera y tu última lectura: " + F.kwh(a.medicion.kwh) + " en " + F.horas(a.medicion.horas) +
        ", que equivale a " + F.kwh(r.promedio.kwhDia) + " al día. Se afina cuando haya un día completo.";
      const poco = pocasHoras(r);
      if (poco) nota += " Son pocas horas: si en ese rato no estuvo encendido algún aparato grande (por ejemplo, un aire), el mes saldrá más caro. Con lo que suma tu lista de aparatos (" +
        F.kwh(poco.teoricoKwhDia) + " al día) serían cerca de " + F.rd(poco.teoricoRdMes) + " al mes.";
    } else nota += r.promedio.fuente === "registros"
      ? "Los días sin datos se rellenan con tu promedio reciente (" + F.kwh(r.promedio.kwhDia) + " al día)."
      : "Por ahora la cifra no sale de tu consumo medido: supone que todos los días del mes gastas lo que suma tu lista de aparatos (" + F.kwh(r.promedio.kwhDia) + " al día).";
    texto("proy-nota", nota);
    if (!a.presupuesto) return;
    const p = a.presupuesto;
    const ancho = (v) => (p.escala > 0 ? Math.max(0, Math.min(100, v / p.escala * 100)) : 0) + "%";
    $("med-proy").style.width = ancho(r.mes.proyRd);
    $("med-gast").style.width = ancho(r.mes.rd);
    $("med-tope").style.left = ancho(p.monto);
    $("med-tope-et").style.left = ancho(p.monto);
    texto("med-tope-et", "Presupuesto " + F.rd(p.monto));
    const frase = p.diferenciaProy > 0
      ? "A este ritmo te pasarías de tu presupuesto por cerca de " + F.rd(p.diferenciaProy) + " (estimado)."
      : "A este ritmo te quedarías cerca de " + F.rd(-p.diferenciaProy) + " por debajo de tu presupuesto (estimado).";
    texto("proy-presu-txt", frase);
    $("proy-medidor").setAttribute("aria-label", "Gastado " + F.rd(r.mes.rd) + ", proyección " + F.rd(r.mes.proyRd) + ", presupuesto " + F.rd(p.monto) + ".");
  }

  // ---- Saldo y recarga ----
  function pintarSaldo(r, a) {
    const s = r.saldo;
    const hayBase = !!s.base;
    const enKwh = s.estimadoKwh != null; // el saldo viene del balance de la última lectura
    ver("saldo-datos", hayBase);
    ver("saldo-vacio", !hayBase);
    texto("saldo-costo", !hayBase && s.gastoDiarioRd > 0
      ? "Con tu ritmo actual gastas cerca de " + F.rd(s.gastoDiarioRd) + " al día. Terminar el mes costaría cerca de " + F.rd(s.costoFinMes) + " más (estimado)."
      : "");
    if (!hayBase) return;
    texto("saldo-et", enKwh ? "Balance de tu última lectura" : "Saldo estimado hoy");
    texto("saldo-est", enKwh ? F.kwh(s.estimadoKwh) : F.rd(s.estimado));
    texto("saldo-est2", enKwh ? "aprox. " + F.rd(s.estimado) + " con tu tarifa de " + F.tarifa(a.config.tarifa) + " por kWh" : "");
    if (s.diasRestantes === null) {
      texto("saldo-dias", "Hacen falta días con consumo, o tu lista de aparatos, para saber cuántos días alcanza.");
      texto("saldo-agota", "");
    } else {
      const ent = a.cobertura.diasEnteros;
      texto("saldo-dias", ent < 1 ? "Alcanza para menos de un día (estimado)." : "Alcanza para unos " + F.dias(ent) + " (estimado).");
      texto("saldo-agota", "Se agotaría cerca del " + F.fecha(s.fechaAgotamiento) + ", gastando cerca de " + F.rd(s.gastoDiarioRd) + " al día" +
        (r.promedio.fuente === "teorico" ? ", según tu lista de aparatos (aún no hay días completos medidos)."
          : r.promedio.fuente === "parcial" ? ", según el ritmo medido entre tu primera y tu última lectura (" + F.horas(r.promedio.horasMedidas) + "). Se afina cuando haya un día completo."
          : "."));
    }
    // Con pocas horas medidas el estimado puede quedarse muy corto: se dice, y se da la cuenta con la lista de aparatos
    const poco = pocasHoras(r);
    ver("saldo-ojo", !!poco && s.diasRestantes !== null);
    if (poco && s.diasRestantes !== null) {
      const diasLista = a.config.tarifa > 0 ? Math.floor(Math.max(0, s.estimado) / (poco.teoricoKwhDia * a.config.tarifa)) : null;
      texto("saldo-ojo-txt", "Ojo: esta cuenta sale de solo " + F.horas(poco.horas) + " de medición. Si en ese rato no estuvo encendido algún aparato grande (por ejemplo, un aire), tu gasto real será mayor. Con lo que suma tu lista de aparatos (" +
        F.kwh(poco.teoricoKwhDia) + " al día)" + (diasLista === null ? " el saldo alcanzaría para menos días" : diasLista < 1 ? " el saldo alcanzaría para menos de un día" : " el saldo alcanzaría para unos " + F.dias(diasLista)) +
        ", y las recargas de abajo serían mayores.");
    }
    const cob = a.cobertura;
    const verCob = !!cob && cob.porCubrir > 0;
    ver("cobertura-caja", verCob);
    if (verCob && cambio("cobertura", cob)) {
      const caja = $("cobertura");
      caja.replaceChildren();
      for (let i = 0; i < cob.porCubrir; i++) caja.append(el("i", { class: i < cob.cubiertos ? "si" : "" }));
      texto("cobertura-txt", cob.cubiertos >= cob.porCubrir
        ? (cob.porCubrir === 1 ? "Tu saldo cubre el día que falta del mes." : "Tu saldo cubre los " + F.dias(cob.porCubrir) + " que faltan del mes. Cada cuadro es un día.")
        : "Tu saldo cubre " + cob.cubiertos + " de los " + F.dias(cob.porCubrir) + " que faltan del mes. Cada cuadro es un día.");
    }
    const k = a.recargaKwh; // las mismas recargas, en kWh
    texto("rec-sugerida", F.rd(s.sugeridaFinMes));
    texto("rec-exacta", s.recargaFinMes > 0
      ? "sugerido" + (k ? ", unos " + F.kwh(k.sugerida) : "") + " · exacto " + F.rd(s.recargaFinMes) + (k ? ", " + F.kwh(k.finMes) : "") + " (estimado)"
      : "No hace falta recargar para llegar a fin de mes (estimado).");
    texto("rec-30", F.rd(s.recarga30));
    texto("rec-30-kwh", (k ? "unos " + F.kwh(k.dias30) + " · " : "") + "estimado");
    texto("saldo-base", enKwh && a.medidor
      ? "El equivalente en RD$ y los días que alcanza son estimados. Balance tomado de tu última lectura: " + F.fechaHora(a.medidor.ts)
      : "Calculado con tu saldo del " + F.fecha(s.base.fecha) + " (" + F.rd(s.base.monto) + "), más las recargas y menos el consumo desde ese día.");
  }

  function anotar(id, valor) { // escribe en un campo como si lo hubiera hecho la persona
    $(id).value = valor;
    borrador.campos[id] = valor;
  }
  function soltar(ids) { for (const id of ids) delete borrador.campos[id]; }

  // ---- Aparatos: lista agrupada por zona, con subtotal por zona ----
  function pintarAparatos(estado, r, ejemplo) {
    const lista = estado.aparatos.map((ap, i) => ({ ap, c: r.teorico.aparatos[i] }));
    const hay = lista.length > 0;
    ver("ap-vacio", !hay);
    ver("ap-total-caja", hay);
    ver("ap-nota", hay);
    texto("t-f-ap", borrador.edAp ? "Corregir aparato" : "Agregar aparato");
    texto("ap-guardar", borrador.edAp ? "Guardar cambios" : "Guardar aparato");
    ver("ap-cancelar", !!borrador.edAp);
    texto("ap-total", F.kwh(r.teorico.kwhDia));
    texto("ap-total-nota", "al día, teórico, sumando tus aparatos");
    sincronizarFormAparato();
    if (!cambio("aps", [lista, r.teorico.zonas, r.promedio.fuente, confirmando, ejemplo])) return;
    // Zonas existentes como sugerencias del formulario
    const sugerencias = $("ap-zonas");
    sugerencias.replaceChildren();
    for (const z of r.teorico.zonas) if (z.zona !== "Sin zona") sugerencias.append(el("option", { value: z.zona }));
    const ul = $("aps");
    ul.replaceChildren();
    const ajustado = r.promedio.fuente === "registros" || r.promedio.fuente === "parcial";
    const provisional = r.promedio.fuente === "parcial"; // aún no hay un día completo: el reparto no dice qué estuvo encendido
    const unidades = (n) => (n === 1 ? "1 unidad" : n.toLocaleString("en-US") + " unidades");
    for (const z of r.teorico.zonas) {
      const deZona = lista.filter((x) => x.c.zona === z.zona).sort((p, q) => q.c.kwhDia - p.c.kwhDia);
      const ulZona = el("ul", { class: "aps-z" });
      for (const { ap, c } of deZona) {
        const ruta = "aparatos/" + ap.id;
        const sinUso = c.uso === "sin_uso";
        const horasTxt = sinUso ? "sin uso: no cuenta en el total"
          : c.uso === "intermitente" ? "unas " + ap.horas.toLocaleString("en-US") + " h al día, promedio estimado"
          : ap.horas.toLocaleString("en-US") + " h al día";
        const li = el("li", null, [
          el("div", { class: "ap-cab" }, [
            el("div", null, [
              el("p", { class: "ap-nombre" }, [
                ap.nombre || "Sin nombre",
                el("span", { class: "chip uso" + (sinUso ? " sin" : ""), text: USOS[c.uso] || USOS.programado }),
                ejemplo ? el("span", { class: "chip ej", text: "Ejemplo" }) : null
              ]),
              el("p", { class: "ap-det", text: ap.watts.toLocaleString("en-US") + " W · " + horasTxt + " · " + unidades(ap.cantidad) })
            ]),
            el("div", { class: "acc fila" }, [
              el("button", { type: "button", class: "btn-ico", "aria-label": "Corregir " + (ap.nombre || "aparato"), on: { click: () => editarAparato(ap) } }, icono("editar")),
              ejemplo ? null : el("button", { type: "button", class: "btn-ico", "aria-label": "Borrar " + (ap.nombre || "aparato"), on: { click: () => { confirmando = ruta; pintar(); } } }, icono("borrar"))
            ])
          ])
        ]);
        if (!sinUso) {
          li.append(
            el("div", { class: "ap-part" }, [
              el("div", { class: "pista-barra" }, el("div", { class: "barra", ancho: Math.max(0, Math.min(100, c.pct)) + "%" })),
              el("span", { class: "pct", text: F.pctChico(c.pct) })
            ]),
            el("dl", { class: "ap-cifras" }, [
              el("div", null, [el("dt", { text: "Al día" }), el("dd", { text: F.kwhChico(c.kwhDia) })]),
              el("div", null, [el("dt", { text: "Al mes, estimado" }), el("dd", { text: F.rd(c.rdMes) })]),
              el("div", null, [el("dt", { text: provisional ? "Reparto provisional" : "Ajustado a tu consumo" }), el("dd", { text: ajustado ? F.kwhChico(c.kwhDiaAjustado) : "Aún sin datos" })])
            ])
          );
        }
        if (!ejemplo && confirmando === ruta) li.append(cajaConfirmar("¿Borrar " + (ap.nombre || "este aparato") + " de tu lista?", ruta));
        ulZona.append(li);
      }
      ul.append(el("li", null, [
        el("div", { class: "zona-cab" }, [
          el("h4", null, [z.zona, el("span", { text: F.kwhChico(z.kwhDia) + " al día" })]),
          el("p", { text: (z.aparatos === 1 ? "1 aparato" : z.aparatos + " aparatos") + " · " + F.pctChico(z.pct) + " del total · " + F.rd(z.rdMes) + " al mes, estimado" })
        ]),
        ulZona
      ]));
    }
    if (hay) {
      ul.append(el("li", { class: "nota", text: r.promedio.fuente === "registros"
        ? "“Ajustado a tu consumo” reparte tu promedio real de los últimos días según la parte de cada aparato."
        : r.promedio.fuente === "parcial"
          ? "“Reparto provisional” reparte el ritmo medido entre tu primera y tu última lectura (" + F.kwh(r.promedio.kwhDia) + " al día, con " + F.horas(r.promedio.horasMedidas) + " medidas) en proporción a tu lista. No indica qué aparatos estuvieron encendidos: uno que estuvo apagado en ese rato igual recibe su parte. Será útil cuando haya un día completo."
          : "Cuando haya lecturas que midan tu consumo, verás aquí cada aparato ajustado a tu consumo real." }));
    }
  }
  // Rótulo y pista de las horas según el tipo de uso elegido
  function sincronizarFormAparato() {
    const uso = $("ap-uso").value;
    texto("ap-horas-rot", uso === "intermitente" ? "Horas promedio al día (estimado)" : "Horas de uso al día");
    texto("ap-uso-pista", uso === "sin_uso" ? "Sin uso: las horas se guardan, pero este aparato no cuenta en el total."
      : uso === "fijo" ? "Fijo todo el día: conectado las 24 horas."
      : uso === "intermitente" ? "Intermitente: pon un promedio de las horas que se usa al día."
      : "Horario fijo: las mismas horas cada día.");
  }
  function editarAparato(ap) {
    borrador.edAp = ap.id;
    anotar("ap-nombre", ap.nombre);
    anotar("ap-watts", F.campo(ap.watts));
    anotar("ap-horas", F.campo(ap.horas));
    anotar("ap-cantidad", F.campo(ap.cantidad));
    anotar("ap-zona", ap.zona || "");
    anotar("ap-uso", ap.uso || "programado");
    pintar();
    $("f-aparato").scrollIntoView({ block: "center" });
    $("ap-nombre").focus();
  }
  function cancelarAparato() {
    borrador.edAp = null;
    soltar(["ap-nombre", "ap-watts", "ap-horas", "ap-cantidad", "ap-zona", "ap-uso"]);
    $("ap-nombre").value = ""; $("ap-watts").value = ""; $("ap-horas").value = ""; $("ap-cantidad").value = "1";
    $("ap-zona").value = ""; $("ap-uso").value = "programado";
    texto("ap-error", "");
    pintar();
  }
  function cajaConfirmar(pregunta, ruta) {
    const si = el("button", { type: "button", class: "btn peligro", text: "Sí, borrar" });
    si.addEventListener("click", async () => {
      const id = ruta.split("/")[1];
      const ok = await enviarAparatos(aparatosActuales().filter((x) => x.id !== id), si, "Borrado.");
      if (ok) {
        if (borrador.edAp === id) cancelarAparato();
        confirmando = null;
        pintar();
      }
    });
    return el("div", { class: "confirmar", role: "group", "aria-label": "Confirmar borrado" }, [
      el("p", { text: pregunta }),
      el("div", { class: "acciones" }, [si, el("button", { type: "button", class: "btn sec", text: "Cancelar", on: { click: () => { confirmando = null; pintar(); } } })])
    ]);
  }
  // La lista de aparatos viaja siempre completa
  function enviarAparatos(lista, boton, mensajeOk) {
    if (lista.length > MAX_APARATOS) { avisar("La lista admite hasta " + MAX_APARATOS + " aparatos.", true); return Promise.resolve(false); }
    const aparatos = lista.map((x) => ({
      id: x.id, nombre: x.nombre, watts: x.watts, horas: x.horas, cantidad: x.cantidad,
      zona: x.zona || "", uso: x.uso || "programado", creado: x.creado
    }));
    return encolar([{ tipo: "aparatos", datos: { aparatos } }], boton, mensajeOk);
  }
  function nuevoIdAparato(usados) {
    let id;
    do { id = "a" + Math.floor(Math.random() * 2176782336).toString(36); } while (usados.has(id));
    usados.add(id);
    return id;
  }

  // ---- Comparar ----
  function filasBarras(filas) {
    let max = 0;
    for (const f of filas) max = Math.max(max, f.valor);
    return el("div", { class: "cmp-filas" }, filas.map((f) => el("div", { class: "cmp-fila" }, [
      el("p", { class: "n" }, [f.nombre, f.sub ? el("small", { text: f.sub }) : null]),
      el("p", { class: "v", text: f.texto }),
      el("div", { class: "pista-barra" }, el("div", { class: "barra" + (f.gris ? " gris" : "") + (f.valor > 0 ? "" : " cero"), ancho: (max > 0 ? Math.max(0, f.valor / max * 100) : 0) + "%" }))
    ])));
  }
  function pildora(pct, frase) {
    const r = Math.round(pct);
    const clase = r > 0 ? "sube" : r < 0 ? "baja" : "";
    const palabra = r > 0 ? "Subió" : r < 0 ? "Bajó" : "Igual";
    return el("p", { class: "var " + clase }, [
      el("span", { class: "flecha", "aria-hidden": "true", text: r > 0 ? "▲" : r < 0 ? "▼" : "●" }),
      F.variacion(pct) + " · " + palabra + " " + frase
    ]);
  }
  function tarjetaCmp(titulo, hijos) {
    return el("section", { class: "tarjeta" }, [el("h3", { text: titulo })].concat(hijos));
  }
  function pintarComparar(r) {
    const c = r.comparativos;
    if (!cambio("cmp", [c, r.promedio, r.teorico.kwhDia, r.teorico.zonas, r.mes, hoy])) return;
    const caja = $("cmp");
    const vacio = (t) => el("div", { class: "vacio" }, el("p", { text: t }));
    const porDia = (v) => F.kwh(v) + " al día";
    const tarjetas = [];

    // 1. Últimos 7 días contra los 7 anteriores
    {
      const h = [];
      if (c.ult7.prom !== null && c.prev7.prom !== null) {
        h.push(filasBarras([
          { nombre: "Últimos 7 días", sub: F.dias(c.ult7.dias) + " con datos", valor: c.ult7.prom, texto: porDia(c.ult7.prom) },
          { nombre: "7 días anteriores", sub: F.dias(c.prev7.dias) + " con datos", valor: c.prev7.prom, texto: porDia(c.prev7.prom), gris: true }
        ]));
        if (c.varSemanaPct !== null) h.push(pildora(c.varSemanaPct, "frente a la semana anterior"));
      } else if (c.ult7.prom !== null) {
        h.push(filasBarras([{ nombre: "Últimos 7 días", sub: F.dias(c.ult7.dias) + " con datos", valor: c.ult7.prom, texto: porDia(c.ult7.prom) }]));
        h.push(el("p", { class: "nota", text: "Cuando haya días completos de la semana anterior, verás aquí la comparación." }));
      } else h.push(vacio("Aún no hay días completos. Con dos semanas de lecturas podrás comparar una con otra."));
      tarjetas.push(tarjetaCmp("Últimos 7 días contra los 7 anteriores", h));
    }
    // 2. Mes actual contra mes anterior
    {
      const h = [];
      const filas = [];
      if (c.promDiaMes !== null) filas.push({ nombre: "Este mes", sub: F.dias(r.mes.diasConRegistro) + " con datos · " + F.kwh(r.mes.kwh) + " en total", valor: c.promDiaMes, texto: porDia(c.promDiaMes) });
      if (c.mesAnterior.promDia !== null) filas.push({ nombre: "Mes anterior", sub: F.dias(c.mesAnterior.dias) + " con datos · " + F.kwh(c.mesAnterior.kwh) + " en total", valor: c.mesAnterior.promDia, texto: porDia(c.mesAnterior.promDia), gris: true });
      if (filas.length) h.push(filasBarras(filas));
      if (c.varMesPct !== null) h.push(pildora(c.varMesPct, "frente al mes anterior"));
      else if (filas.length) h.push(el("p", { class: "nota", text: c.promDiaMes === null ? "Aún no hay días completos de este mes." : "Aún no hay días completos del mes anterior para comparar." }));
      else h.push(vacio("Aún no hay días completos para comparar este mes con el anterior."));
      tarjetas.push(tarjetaCmp("Este mes contra el mes anterior", h));
    }
    // 3. Consumo real contra el teórico de los aparatos
    {
      const h = [];
      if (c.realVsTeoricoKwh !== null) {
        const filas = [
          { nombre: r.promedio.fuente === "parcial" ? "Ritmo medido" : "Consumo real", sub: r.promedio.fuente === "parcial"
            ? "entre tu primera y tu última lectura (" + F.horas(r.promedio.horasMedidas) + "), llevado a 24 horas; se afina con un día completo"
            : "promedio de tus últimos días", valor: r.promedio.kwhDia, texto: porDia(r.promedio.kwhDia) },
          { nombre: "Tus aparatos", sub: "teórico, según tu lista", valor: r.teorico.kwhDia, texto: porDia(r.teorico.kwhDia), gris: true }
        ];
        if (c.realVsTeoricoKwh > 0) filas.push({ nombre: "Consumo sin identificar", sub: "lo que tu lista no explica", valor: c.realVsTeoricoKwh, texto: porDia(c.realVsTeoricoKwh), gris: true });
        h.push(filasBarras(filas));
        if (r.promedio.fuente === "parcial" && c.realVsTeoricoKwh !== 0) {
          h.push(el("p", { text: "Lo medido hasta ahora equivale a " + F.kwh(Math.abs(c.realVsTeoricoKwh)) + " al día " + (c.realVsTeoricoKwh < 0 ? "menos" : "más") + " que lo que suma tu lista (" + F.variacion(c.realVsTeoricoPct) + ")." }));
          h.push(el("p", { class: "nota", text: "Todavía no dice si tu lista está bien o mal: son " + F.horas(r.promedio.horasMedidas) + " de medición y en ese rato pueden no haber estado encendidos los aparatos grandes, o haber estado encendidos más de lo normal. Compáralo cuando haya un día completo." }));
        } else if (c.realVsTeoricoKwh > 0) {
          h.push(el("p", { text: "Consumo sin identificar: " + porDia(c.realVsTeoricoKwh) + " (" + F.variacion(c.realVsTeoricoPct) + " sobre tu lista)." }));
          h.push(el("p", { class: "nota", text: "Puede venir de aparatos que faltan en tu lista o de más horas de uso." }));
        } else if (c.realVsTeoricoKwh < 0) {
          h.push(el("p", { text: "Tu lista suma " + F.kwh(-c.realVsTeoricoKwh) + " al día más que tu consumo real (" + F.variacion(c.realVsTeoricoPct) + ")." }));
          h.push(el("p", { class: "nota", text: "Revisa las horas de uso o los watts en Aparatos." }));
        } else h.push(el("p", { text: "Tu lista de aparatos explica todo tu consumo." }));
      } else if (r.promedio.fuente !== "registros" && r.promedio.fuente !== "parcial") h.push(vacio("Cuando haya lecturas que midan tu consumo, aquí se compara con lo que suman tus aparatos."));
      else h.push(vacio("Agrega tus aparatos para ver cuánto de tu consumo explican."));
      tarjetas.push(tarjetaCmp("Consumo real contra tus aparatos", h));
    }
    // Consumo teórico por zona (v1.1): participación de cada zona, de mayor a menor
    {
      const h = [];
      const zonas = r.teorico.zonas.slice().sort((p, q) => q.kwhDia - p.kwhDia);
      if (zonas.length && r.teorico.kwhDia > 0) {
        h.push(filasBarras(zonas.map((z) => ({
          nombre: z.zona, sub: (z.aparatos === 1 ? "1 aparato" : z.aparatos + " aparatos") + " · " + F.rd(z.rdMes) + " al mes, estimado",
          valor: z.kwhDia, texto: F.kwhChico(z.kwhDia) + " · " + F.pctChico(z.pct)
        }))));
        h.push(el("p", { class: "nota", text: "Teórico: sale de los watts y las horas de tu lista de aparatos, no del medidor. El porcentaje es la parte del total de " + porDia(r.teorico.kwhDia) + "." }));
      } else h.push(vacio("Agrega tus aparatos con su zona en Aparatos para ver qué parte de la casa gasta más."));
      tarjetas.push(tarjetaCmp("Consumo teórico por zona", h));
    }
    // 4. Entre semana contra fin de semana
    {
      const h = [];
      const filas = [];
      if (c.entreSemana !== null) filas.push({ nombre: "Lunes a viernes", valor: c.entreSemana, texto: porDia(c.entreSemana) });
      if (c.finSemana !== null) filas.push({ nombre: "Sábado y domingo", valor: c.finSemana, texto: porDia(c.finSemana) });
      if (filas.length) {
        h.push(filasBarras(filas));
        h.push(el("p", { class: "nota", text: filas.length === 2 ? "Con tus datos de los últimos 30 días." : "Con tus datos de los últimos 30 días. Falta al menos un día del otro grupo para comparar." }));
      } else h.push(vacio("Aún no hay días completos para ver si gastas más entre semana o el fin de semana."));
      tarjetas.push(tarjetaCmp("Entre semana contra fin de semana", h));
    }
    // 5. Día mayor y día menor del mes
    {
      const h = [];
      if (r.mes.max && r.mes.min) {
        h.push(el("div", { class: "par" }, [
          el("div", { class: "dato" }, [el("p", { class: "et", text: "Día de mayor consumo" }), el("p", { class: "val", text: F.kwh(r.mes.max.kwh) }), el("p", { class: "nota", text: F.fecha(r.mes.max.fecha) })]),
          el("div", { class: "dato" }, [el("p", { class: "et", text: "Día de menor consumo" }), el("p", { class: "val", text: F.kwh(r.mes.min.kwh) }), el("p", { class: "nota", text: F.fecha(r.mes.min.fecha) })])
        ]));
      } else h.push(vacio("Aún no hay días completos este mes."));
      tarjetas.push(tarjetaCmp("Día mayor y día menor de " + F.mesLargo(hoy), h));
    }
    caja.replaceChildren.apply(caja, tarjetas);
  }

  // ---- Ajustes ----
  function pintarAjustes(a) {
    const c = configActual();
    const poner = (id, v) => {
      const n = $(id);
      if (id in borrador.campos || document.activeElement === n) return; // no pisar lo que la persona escribe
      if (n.value !== v) n.value = v;
    };
    poner("aj-tarifa", Number(c.tarifa).toFixed(2));
    poner("aj-limite", c.limiteDiarioKwh == null ? "" : F.campo(c.limiteDiarioKwh));
    poner("aj-presupuesto", c.presupuestoMensual == null ? "" : F.campo(c.presupuestoMensual));
    poner("aj-dias", F.campo(c.diasAvisoSaldo));
    if (!("av-cifras" in borrador.campos)) $("av-cifras").checked = c.avisosConCifras !== false;
    if (!("av-correo" in borrador.campos)) $("av-correo").checked = c.avisosPorCorreo !== false;
    const canal = llave ? llave.canales.avisos : "";
    texto("av-canal", canal);
    $("av-abrir").setAttribute("href", "ntfy://ntfy.sh/" + canal + "?display=Mi%20consumo");
    ver("cl-confirmar", confirmando === "clave");
    ver("cl-olvidar", confirmando !== "clave");
    texto("cl-confirmar-txt", "¿Olvidar la clave en este dispositivo? Tendrás que escribirla de nuevo para ver tus datos." +
      (pendientes.length ? " También se pierden los cambios pendientes que no hayas enviado." : ""));
  }

  // ------------------------------------------------------------------
  // Importar: desde un enlace (#importar=…) o pegando los datos en Ajustes
  // ------------------------------------------------------------------
  // Formato: { "lecturas": [{ "ts": "AAAA-MM-DDTHH:MM", "lectura": n, "corte": n|null }],
  //            "aparatos": [{ "id", "nombre", "watts", "horas", "cantidad", "zona", "uso", "creado" }],
  //            "config": { "tarifa", "limiteDiarioKwh", "presupuestoMensual", "diasAvisoSaldo", "avisosConCifras", "avisosPorCorreo" } }
  // Las tres partes son opcionales. En el enlace va como base64url del JSON en UTF-8.
  function interpretarImporte(obj, origen) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
    const crudasL = Array.isArray(obj.lecturas) ? obj.lecturas : [];
    const crudosA = Array.isArray(obj.aparatos) ? obj.aparatos : null;
    const lecturas = limpiar.lecturas(crudasL).filter((x) => Engine.fechaDe(x.ts) <= hoy);
    const aparatos = crudosA ? limpiar.aparatos(crudosA) : null;
    let config = null;
    if (obj.config && typeof obj.config === "object" && !Array.isArray(obj.config)) {
      const c = limpiar.config(obj.config);
      config = {};
      for (const k of ["tarifa", "limiteDiarioKwh", "presupuestoMensual", "diasAvisoSaldo"]) if (k in obj.config && c[k] !== undefined) config[k] = c[k];
      for (const k of ["avisosConCifras", "avisosPorCorreo"]) if (typeof obj.config[k] === "boolean") config[k] = obj.config[k];
      if (!Object.keys(config).length) config = null;
    }
    if (!lecturas.length && !(aparatos && aparatos.length) && !config) return null;
    return { origen, lecturas, aparatos: aparatos && aparatos.length ? aparatos : null, config,
      omitidas: { lecturas: crudasL.length - lecturas.length, aparatos: crudosA ? crudosA.length - (aparatos ? aparatos.length : 0) : 0 } };
  }
  function leerEnlaceImportar() { // devuelve true si la dirección trae datos para importar
    const h = String(window.location.hash || "");
    if (!h.startsWith("#importar=")) return false;
    let obj = null;
    try {
      const bytes = Cripto.deB64Url(decodeURIComponent(h.slice(10)));
      if (bytes.length <= 400000) obj = JSON.parse(Cripto.deUtf8(bytes));
    } catch (e) { obj = null; }
    importe = interpretarImporte(obj, "enlace") || { origen: "enlace", error: true };
    return true;
  }
  function limpiarEnlace() { // quita el fragmento de la dirección sin recargar ni dejarlo en el historial
    try {
      if (String(window.location.hash || "").startsWith("#importar=")) window.history.replaceState(null, "", window.location.pathname + window.location.search);
    } catch (e) { /* sin acceso al historial */ }
  }
  function revisarImporte() { // con la clave ya puesta, muestra el resumen y pide confirmación
    const dlg = $("dlg-importar");
    if (!importe || fase !== "lista" || dlg.open) return;
    const ul = $("imp-resumen");
    ul.replaceChildren();
    texto("imp-dlg-error", "");
    if (importe.error) {
      texto("imp-intro", "El enlace de importación está incompleto o dañado, así que no se puede leer. Pide que te lo envíen de nuevo y ábrelo completo.");
      texto("imp-nota", "");
      ver("imp-aceptar", false);
      texto("imp-cancelar", "Cerrar");
      dlg.showModal();
      return;
    }
    const i = importe;
    texto("imp-intro", (i.origen === "enlace" ? "El enlace que abriste trae" : "Lo que pegaste trae") + " estos datos para pasarlos a tu medición automática:");
    if (i.lecturas.length) {
      ul.append(el("li", { text: (i.lecturas.length === 1 ? "1 lectura, del " + F.fechaHora(i.lecturas[0].ts)
        : i.lecturas.length.toLocaleString("en-US") + " lecturas, del " + F.fechaHora(i.lecturas[0].ts) + " al " + F.fechaHora(i.lecturas[i.lecturas.length - 1].ts)) +
        " Se suman a las que ya hay; si una hora se repite, vale la que ya está en la nube." +
        (i.omitidas.lecturas > 0 ? " Se omiten " + i.omitidas.lecturas + " que no son válidas o tienen fecha futura." : "") }));
    }
    if (i.aparatos) {
      const ya = aparatosActuales().length;
      ul.append(el("li", { text: (i.aparatos.length === 1 ? "1 aparato." : i.aparatos.length + " aparatos.") +
        (ya > 0 ? " Reemplazan tu lista actual (" + (ya === 1 ? "1 aparato" : ya + " aparatos") + ")." : "") +
        (i.omitidas.aparatos > 0 ? " Se omiten " + i.omitidas.aparatos + " que no son válidos." : "") }));
    }
    if (i.config) {
      const c = i.config;
      const partes = [];
      if ("tarifa" in c) partes.push("tarifa de " + F.tarifa(c.tarifa) + " por kWh");
      if ("limiteDiarioKwh" in c) partes.push(c.limiteDiarioKwh == null ? "sin límite diario" : "límite diario de " + F.kwh(c.limiteDiarioKwh));
      if ("presupuestoMensual" in c) partes.push(c.presupuestoMensual == null ? "sin presupuesto mensual" : "presupuesto mensual de " + F.rd(c.presupuestoMensual));
      if ("diasAvisoSaldo" in c) partes.push("aviso de saldo bajo a " + F.dias(c.diasAvisoSaldo));
      if ("avisosConCifras" in c) partes.push(c.avisosConCifras ? "avisos con cifras" : "avisos sin cifras");
      if ("avisosPorCorreo" in c) partes.push(c.avisosPorCorreo ? "aviso también por correo" : "sin aviso por correo");
      ul.append(el("li", { text: "Ajustes: " + enumerar(partes) + ". Reemplazan los que tienes ahora." }));
    }
    texto("imp-nota", "Al importar se abre GitHub para enviar los datos cifrados. Los verás aquí al instante como pendientes de aplicar en la nube (hasta 30 min).");
    ver("imp-aceptar", true);
    texto("imp-cancelar", "Cancelar");
    dlg.showModal();
  }
  // Las lecturas se reparten en bloques que quepan cada uno en una incidencia
  async function comandosDeLecturas(lecturas) {
    const lista = [];
    let tam = 80;
    for (let i = 0; i < lecturas.length;) {
      const bloque = lecturas.slice(i, i + tam);
      // se prueba el tamaño cifrando una vez (el cifrado no cambia el largo de un bloque del mismo tamaño)
      const prueba = await Cripto.cifrar(llave.clave, { v: 1, tipo: "lecturas", rev: 9999999999999, datos: { lecturas: bloque } });
      if (urlIncidencia(prueba).length > MAX_URL - 40 && tam > 5) { tam = Math.max(5, tam - 10); continue; }
      lista.push({ tipo: "lecturas", datos: { lecturas: bloque } });
      i += tam;
    }
    return lista;
  }
  async function aceptarImporte(boton) {
    const i = importe;
    if (!i || i.error) return;
    if (i.lecturas.length > MAX_LECTURAS_IMPORTAR) { texto("imp-dlg-error", "Son demasiadas lecturas para importarlas de una vez (máximo " + MAX_LECTURAS_IMPORTAR.toLocaleString("en-US") + ")."); return; }
    const lista = [];
    if (i.config) lista.push({ tipo: "config", datos: { config: configParaEnviar(Object.assign({}, configActual(), i.config)) } });
    if (i.aparatos) {
      lista.push({ tipo: "aparatos", datos: { aparatos: i.aparatos.map((x) => ({
        id: x.id, nombre: x.nombre, watts: x.watts, horas: x.horas, cantidad: x.cantidad, zona: x.zona || "", uso: x.uso || "programado", creado: x.creado })) } });
    }
    if (i.lecturas.length) for (const c of await comandosDeLecturas(i.lecturas)) lista.push(c);
    importe = null;
    limpiarEnlace();
    $("dlg-importar").close();
    const ok = await encolar(lista, boton, "Datos listos para enviar.");
    if (ok) { $("imp-texto").value = ""; delete borrador.campos["imp-texto"]; }
  }
  function cancelarImporte() {
    importe = null;
    limpiarEnlace();
    if ($("dlg-importar").open) $("dlg-importar").close();
    pintar();
  }
  function configParaEnviar(c) {
    return {
      tarifa: c.tarifa, limiteDiarioKwh: c.limiteDiarioKwh == null ? null : c.limiteDiarioKwh,
      presupuestoMensual: c.presupuestoMensual == null ? null : c.presupuestoMensual, diasAvisoSaldo: c.diasAvisoSaldo,
      avisosConCifras: c.avisosConCifras !== false, avisosPorCorreo: c.avisosPorCorreo !== false
    };
  }

  // ------------------------------------------------------------------
  // Formularios y botones
  // ------------------------------------------------------------------
  function enlazarFormularios() {
    // Clave
    $("f-clave").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const boton = $("clave-entrar");
      const frase = $("clave").value;
      if (!frase.trim()) { texto("clave-error", "Escribe tu clave."); return; }
      if (!datos.sal) { texto("clave-error", "Todavía no se puede comprobar la clave. Intenta en un momento."); return; }
      texto("clave-error", "");
      boton.disabled = true;
      boton.textContent = "Comprobando…";
      try {
        await entrar(frase);
        $("clave").value = "";
        $("clave").type = "password";
        $("clave-ver").checked = false;
      } catch (e) {
        const c = e && e.code;
        texto("clave-error", c === "CLAVE" ? "Esa clave no abre tus datos. Revisa mayúsculas, espacios y tildes: tiene que ser exactamente la misma que pusiste en GitHub."
          : c === "RED" ? "No se pudo comprobar la clave: no hay conexión. Intenta de nuevo."
          : c === "ENTORNO" ? "Este navegador no permite cifrar. Abre la app con Chrome actualizado."
          : "No se pudo comprobar la clave. Intenta de nuevo.");
        $("clave").focus();
      } finally {
        boton.disabled = false;
        boton.textContent = "Entrar";
        pintar();
      }
    });
    $("clave-ver").addEventListener("change", () => { $("clave").type = $("clave-ver").checked ? "text" : "password"; });
    $("pu-reintentar").addEventListener("click", async (ev) => {
      const b = ev.currentTarget;
      b.disabled = true;
      b.textContent = "Comprobando…";
      await cargar();
      ultimaComprobacion = Date.now();
      b.disabled = false;
      b.textContent = "Reintentar ahora";
      pintar();
    });
    $("btn-actualizar").addEventListener("click", async (ev) => {
      const b = ev.currentTarget;
      b.disabled = true;
      b.textContent = "Actualizando…";
      const dia = $("hd-fecha").value;
      if (vistaActual === "historial" && datos.diaEstado.get(dia) === "error") datos.diaEstado.delete(dia);
      await cargar();
      b.disabled = false;
      b.textContent = "Actualizar";
      if (datos.deCache || datos.sinRed) avisar("Sin conexión: sigues viendo lo último guardado.", true);
      else if (Date.now() - avisoAplicado > 3000) avisar("Datos actualizados.");
    });

    // Historial
    $("hd-ant").addEventListener("click", () => moverDia(-1));
    $("hd-sig").addEventListener("click", () => moverDia(1));
    $("hd-fecha").addEventListener("change", () => { if (ES_FECHA.test($("hd-fecha").value)) { histDia = $("hd-fecha").value; lecVisible = 12; pintar(); } });
    $("hm-ant").addEventListener("click", () => moverMes(-1));
    $("hm-sig").addEventListener("click", () => moverMes(1));
    $("hl-mas").addEventListener("click", () => { lecVisible = 200; pintar(); });

    // Aparatos
    $("f-aparato").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const err = (t) => { texto("ap-error", t); return false; };
      const nombre = $("ap-nombre").value.trim().slice(0, 60);
      if (!nombre) return err("Ponle un nombre al aparato.");
      const watts = leerNumero($("ap-watts").value);
      if (watts === null || watts <= 0) return err("Escribe la potencia en watts. Ejemplo: 1200");
      const horas = leerNumero($("ap-horas").value);
      if (horas === null || horas < 0 || horas > 24) return err("Las horas de uso al día van de 0 a 24.");
      const cantidad = leerNumero($("ap-cantidad").value);
      if (cantidad === null || cantidad < 1 || !Number.isInteger(cantidad)) return err("La cantidad debe ser un número entero, 1 o más.");
      err("");
      const zona = $("ap-zona").value.trim().slice(0, 40) || null;
      const uso = Object.prototype.hasOwnProperty.call(USOS, $("ap-uso").value) ? $("ap-uso").value : "programado";
      const lista = aparatosActuales();
      const ed = borrador.edAp;
      const previo = ed ? lista.find((x) => x.id === ed) : null;
      let nueva;
      if (previo) nueva = lista.map((x) => (x.id === ed ? { id: x.id, nombre, watts, horas, cantidad, zona, uso, creado: x.creado } : x));
      else {
        let creado = 0;
        for (const x of lista) creado = Math.max(creado, x.creado);
        nueva = lista.concat([{ id: nuevoIdAparato(new Set(lista.map((x) => x.id))), nombre, watts, horas, cantidad, zona, uso, creado: creado + 1 }]);
      }
      const ok = await enviarAparatos(nueva, $("ap-guardar"), nombre + " guardado.");
      if (ok) cancelarAparato();
    });
    $("ap-cancelar").addEventListener("click", cancelarAparato);
    $("ap-uso").addEventListener("change", () => {
      if ($("ap-uso").value === "fijo") anotar("ap-horas", "24"); // fijo todo el día = 24 horas
      sincronizarFormAparato();
    });
    $("ap-tipicos").addEventListener("click", (ev) => {
      const lista = aparatosActuales();
      const usados = new Set(lista.map((x) => x.id));
      let creado = 0;
      for (const x of lista) creado = Math.max(creado, x.creado);
      const muestra = APARATOS_EJEMPLO.map((x, i) => Object.assign({ id: nuevoIdAparato(usados), creado: creado + 1 + i }, x));
      enviarAparatos(lista.concat(muestra), ev.currentTarget, "Agregados. Corrígelos con tus datos.");
    });

    // Ajustes: tarifa y topes
    const soltarAjustes = () => soltar(["aj-tarifa", "aj-limite", "aj-presupuesto", "aj-dias"]);
    $("f-ajustes").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const err = (t) => { texto("aj-error", t); return false; };
      const opcional = (id) => ($(id).value.trim() === "" ? null : leerNumero($(id).value));
      const tarifa = leerNumero($("aj-tarifa").value);
      if (tarifa === null || tarifa <= 0) return err("Escribe la tarifa en RD$ por kWh. Ejemplo: 22.90");
      const limite = opcional("aj-limite");
      if ($("aj-limite").value.trim() !== "" && (limite === null || limite <= 0)) return err("El límite diario debe ser un número mayor que cero. Déjalo vacío para no usarlo.");
      const presupuesto = opcional("aj-presupuesto");
      if ($("aj-presupuesto").value.trim() !== "" && (presupuesto === null || presupuesto <= 0)) return err("El presupuesto debe ser un número mayor que cero. Déjalo vacío para no usarlo.");
      const dias = leerNumero($("aj-dias").value);
      if (dias === null || dias < 1 || !Number.isInteger(dias)) return err("Los días de aviso deben ser un número entero, 1 o más.");
      err("");
      const actual = configParaEnviar(configActual());
      const nueva = Object.assign({}, actual, { tarifa, limiteDiarioKwh: limite, presupuestoMensual: presupuesto, diasAvisoSaldo: dias });
      if (JSON.stringify(nueva) === JSON.stringify(actual)) { soltarAjustes(); avisar("No hay cambios que guardar."); pintar(); return; }
      const ok = await encolar([{ tipo: "config", datos: { config: nueva } }], $("aj-guardar"), "Ajustes guardados.");
      if (ok) { soltarAjustes(); pintar(); }
    });

    // Ajustes: avisos
    $("f-avisos").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const actual = configParaEnviar(configActual());
      const nueva = Object.assign({}, actual, { avisosConCifras: $("av-cifras").checked, avisosPorCorreo: $("av-correo").checked });
      if (JSON.stringify(nueva) === JSON.stringify(actual)) { soltar(["av-cifras", "av-correo"]); avisar("No hay cambios que guardar."); pintar(); return; }
      const ok = await encolar([{ tipo: "config", datos: { config: nueva } }], $("av-guardar"), "Avisos guardados.");
      if (ok) { soltar(["av-cifras", "av-correo"]); pintar(); }
    });
    $("av-prueba").addEventListener("click", (ev) => { encolar([{ tipo: "prueba", datos: null }], ev.currentTarget, null); });
    $("av-copiar").addEventListener("click", async () => {
      const canal = llave ? llave.canales.avisos : "";
      try { await navigator.clipboard.writeText(canal); avisar("Nombre del canal copiado."); }
      catch (e) { avisar("No se pudo copiar. Mantén presionado el nombre para copiarlo a mano.", true); }
    });

    // Importar pegando
    $("f-importar").addEventListener("submit", (ev) => {
      ev.preventDefault();
      let txt = $("imp-texto").value.trim();
      if (!txt) { texto("imp-error", "Pega primero los datos."); return; }
      let obj = null;
      try {
        const pos = txt.indexOf("#importar=");
        if (pos >= 0) obj = JSON.parse(Cripto.deUtf8(Cripto.deB64Url(decodeURIComponent(txt.slice(pos + 10)))));
        else obj = JSON.parse(txt);
      } catch (e) { obj = null; }
      const i = interpretarImporte(obj, "pegado");
      if (!i) { texto("imp-error", "No se reconocen esos datos. Tienen que ser una copia con lecturas, aparatos o ajustes."); return; }
      texto("imp-error", "");
      importe = i;
      revisarImporte();
    });
    $("imp-aceptar").addEventListener("click", (ev) => aceptarImporte(ev.currentTarget));
    $("imp-cancelar").addEventListener("click", cancelarImporte);
    $("dlg-importar").addEventListener("cancel", (ev) => { ev.preventDefault(); cancelarImporte(); });

    // Enviar cambios
    document.addEventListener("click", (ev) => {
      const b = ev.target.closest ? ev.target.closest("[data-abrir-envio]") : null;
      if (b) abrirEnvio();
    });
    $("env-abrir").addEventListener("click", alAbrirGitHub);
    $("env-cerrar").addEventListener("click", () => { $("dlg-enviar").close(); pintar(); });

    // Olvidar la clave
    $("cl-olvidar").addEventListener("click", () => { confirmando = "clave"; pintar(); });
    $("cl-no").addEventListener("click", () => { confirmando = null; pintar(); });
    $("cl-si").addEventListener("click", async () => {
      confirmando = null;
      await olvidarLlave();
      motivoClave = null;
      borrador = { campos: {}, edAp: null };
      fase = "clave";
      irA("resumen");
      window.scrollTo(0, 0);
      avisar("Clave olvidada en este dispositivo.");
    });

    // Borrador: se anota lo que la persona escribe para no pisarlo al repintar
    document.addEventListener("input", (ev) => {
      const t = ev.target;
      if (!t || !t.id || !t.form || t.id === "clave" || t.id === "clave-ver") return;
      borrador.campos[t.id] = t.type === "checkbox" ? t.checked : t.value;
    }, true);
  }

  // ------------------------------------------------------------------
  // Navegación por hash: #resumen, #historial, #aparatos, #comparar, #ajustes
  // ------------------------------------------------------------------
  const VISTAS = ["resumen", "historial", "aparatos", "comparar", "ajustes"];
  function vistaDeHash() {
    const h = String(window.location.hash || "").replace(/^#/, "");
    if (h === "registro") return "historial"; // nombre de la pantalla en la v1.1
    return VISTAS.includes(h) ? h : "resumen";
  }
  function mostrar(v) {
    const cambia = v !== vistaActual;
    vistaActual = v;
    for (const nombre of VISTAS) $("v-" + nombre).classList.toggle("activa", nombre === v);
    document.querySelectorAll(".nav a").forEach((a) => {
      if (a.dataset.ir === v) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    if (cambia) { confirmando = null; window.scrollTo(0, 0); }
    pintar();
  }
  function irA(v) {
    try { if (vistaDeHash() !== v || !window.location.hash) window.location.hash = v; } catch (e) { /* sin acceso al hash */ }
    mostrar(v);
  }
  function enlazarNavegacion() {
    document.addEventListener("click", (ev) => {
      const a = ev.target.closest ? ev.target.closest("a[data-ir]") : null;
      if (!a) return;
      ev.preventDefault();
      irA(a.dataset.ir);
    });
    window.addEventListener("hashchange", () => {
      if (leerEnlaceImportar()) { revisarImporte(); pintar(); return; }
      mostrar(vistaDeHash());
    });
  }

  // ------------------------------------------------------------------
  // Service worker: instalación, copia sin conexión y actualización fiable
  // ------------------------------------------------------------------
  function pedirAlSW(mensaje) {
    return new Promise((ok) => {
      const sw = navigator.serviceWorker.controller;
      if (!sw) { ok(null); return; }
      const canal = new MessageChannel();
      const t = window.setTimeout(() => ok(null), 60000);
      canal.port1.onmessage = (ev) => { window.clearTimeout(t); ok(ev.data); };
      sw.postMessage(mensaje, [canal.port2]);
    });
  }
  // Si version.json del servidor no coincide con el de la copia guardada, se descarga la app nueva y se recarga una vez.
  async function revisarVersion() {
    try {
      if (!navigator.serviceWorker.controller || !window.caches) return;
      const r = await fetch("version.json?red=" + Date.now(), { cache: "no-store" });
      if (!r.ok) return;
      const servidor = (await r.json()).version;
      const cache = await window.caches.open("mce-app");
      const g = await cache.match(new URL("version.json", window.location.href).href);
      const local = g ? (await g.json()).version : null;
      if (typeof servidor !== "string" || !local || servidor === local) return;
      let intentada = null;
      try { intentada = window.sessionStorage.getItem("mce.actualizando"); } catch (e) { /* sin sessionStorage */ }
      if (intentada === servidor) return; // ya se intentó en esta visita: no se recarga en bucle
      try { window.sessionStorage.setItem("mce.actualizando", servidor); } catch (e) { /* sin sessionStorage */ }
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) { try { await reg.update(); } catch (e) { /* sin red */ } }
      if (reg && (reg.installing || reg.waiting)) return; // hay un service worker nuevo: al tomar el control se recarga
      const res = await pedirAlSW({ tipo: "actualizar" });
      if (res && res.ok) window.location.reload();
    } catch (e) { /* sin conexión: se revisa en la próxima visita */ }
  }
  function registrarSW() {
    if (!("serviceWorker" in navigator)) return;
    let controlado = !!navigator.serviceWorker.controller;
    let recargando = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (controlado) { if (!recargando) { recargando = true; window.location.reload(); } return; }
      controlado = true;
      cargar(); // primera instalación: se descarga otra vez para que quede una copia sin conexión
    });
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then(revisarVersion, () => { /* sin service worker: la app funciona igual, con conexión */ });
  }

  // ------------------------------------------------------------------
  // Arranque
  // ------------------------------------------------------------------
  function arrancar() {
    leerEnlaceImportar();
    enlazarNavegacion();
    enlazarFormularios();
    mostrar(vistaDeHash());
    registrarSW();
    cargar();

    // Al volver a la app, o cada minuto con ella abierta: cambio de día, reintentos y datos frescos
    const revisar = () => {
      if (document.hidden) return;
      const f = fechaHoy();
      const cambioDia = f !== hoy;
      const espera = fase === "sin-sal" || fase === "sal-mala" || fase === "sin-conexion";
      const viejo = fase === "lista" && Date.now() - datos.cargadoEn > 5 * 60000;
      if (cambioDia || espera || viejo) cargar();
      else if (fase === "lista") programarPintado(); // los "hace X" avanzan
    };
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { revisar(); if (fase === "lista") revisarVersion(); } });
    window.addEventListener("online", () => cargar());
    window.setInterval(revisar, 60000);
    const cajas = ["graf", "hh-graf", "hd-graf", "hm-graf"].map($);
    if (window.ResizeObserver) { const ro = new ResizeObserver(() => programarPintado()); for (const c of cajas) ro.observe(c); }
    else window.addEventListener("resize", programarPintado);
  }
  arrancar();
})();
