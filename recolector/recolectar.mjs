#!/usr/bin/env node
// Mi consumo eléctrico v2.0 — recolector (sección 4 y Adenda C). Corre cada 30 minutos en GitHub Actions.
// NO hace git: lee y escribe archivos en DIR_DATOS; el flujo de trabajo hace checkout, commit y push.
// El registro es PÚBLICO: por aquí solo salen frases fijas; nunca la clave, el medidor, lecturas, balances,
// nombres de canal, cuerpos de incidencias ni nada descifrado.
import { promises as fs } from "node:fs";
import { decir, describirError } from "./lib/registro.mjs";
import { ahoraMs, tsLocal, hoyLocal, minutosEntre } from "./lib/tiempo.mjs";
import { ErrorLectura, leer, medidorValido } from "./lib/cepm.mjs";
import { ErrorAlmacen, escribirLatido } from "./lib/almacen.mjs";
import { descifrar, huella } from "./lib/cripto.mjs";
import { crearGitHub } from "./lib/github.mjs";
import { validarComando } from "./lib/comandos.mjs";
import * as Puntos from "./lib/puntos.mjs";
import {
  Mensajero, avisarFallos, mensajeDeAlerta, mensajeDeRecarga, MENSAJE_PRUEBA, CORREO_CONSUMO,
  HORAS_LECTURA_VIEJA, horasTexto
} from "./lib/avisos.mjs";
import { Engine, VERSION, leerEntorno, abrir, versionDeNodeValida } from "./lib/nucleo.mjs";

// Una lectura que implique más potencia sostenida que esta no es creíble para una vivienda: se descarta como dato malo
// (si se guardara, todas las lecturas correctas posteriores parecerían "bajar" y se perderían).
const KW_MAXIMO_CREIBLE = 100;
// Una "Fecha del Balance" más adelantada que esto respecto a la hora local tampoco se guarda (bloquearía las siguientes).
const HORAS_FUTURO_TOLERADAS = 6;

const fechaDe = (ts) => ts.slice(0, 10);

// ---------- Comandos por incidencia de GitHub (Adenda C1) ----------
async function procesarComandos(c) {
  const r = { aplicados: 0, ignorados: 0, importadas: [], prueba: false, porCerrar: [] };
  if (!c.github) {
    decir("cambios de la app: sin acceso a GitHub en esta corrida (falta GITHUB_TOKEN); se omiten");
    return r;
  }
  let lista;
  try {
    lista = await c.github.abiertas();
  } catch (e) {
    decir("cambios de la app: no se pudieron consultar (" + (e && e.motivo ? e.motivo : "error") + "); se reintenta en la próxima corrida");
    return r;
  }
  const dueno = c.github.dueno.toLowerCase();
  const candidatas = lista.filter((i) =>
    !!i && typeof i === "object" && Number.isInteger(i.number) && i.number > 0 &&
    !i.pull_request &&
    typeof i.title === "string" && i.title.startsWith("[app]") &&
    !!i.user && typeof i.user.login === "string" && i.user.login.toLowerCase() === dueno
  ).sort((a, b) => a.number - b.number);

  const vistos = new Set(c.estado.comandos.vistos);
  for (const inc of candidatas) {
    if (typeof inc.body !== "string" || inc.body.length > 2000000) continue;
    const lineas = inc.body.split(/\r?\n/).map((s) => s.trim()).filter((s) => s !== "").slice(0, 1000);
    let descifro = false;
    for (const linea of lineas) {
      let claro;
      try { claro = descifrar(c.claves, linea); } catch (e) { continue; } // no es un sobre nuestro: se ignora sin fallar
      descifro = true;
      const h = huella(linea);
      if (vistos.has(h)) { r.ignorados++; continue; } // ya se procesó en una corrida anterior
      vistos.add(h);
      c.estado.comandos.vistos.push(h);
      const cmd = validarComando(claro);
      if (!cmd) { r.ignorados++; continue; }
      if (cmd.tipo === "config") {
        if (cmd.rev > c.cfg.rev) { c.cfg = { v: 1, rev: cmd.rev, config: cmd.config }; r.aplicados++; } else r.ignorados++;
      } else if (cmd.tipo === "aparatos") {
        if (cmd.rev > c.apa.rev) { c.apa = { v: 1, rev: cmd.rev, aparatos: cmd.aparatos }; r.aplicados++; } else r.ignorados++;
      } else if (cmd.tipo === "lecturas") {
        r.importadas.push(...cmd.lecturas);
        r.aplicados++;
      } else if (cmd.tipo === "prueba") {
        r.prueba = true;
        r.aplicados++;
      }
    }
    if (descifro) r.porCerrar.push(inc.number);
  }
  c.estado.comandos.vistos = c.estado.comandos.vistos.slice(-300);
  return r;
}

// Importación: se fusiona en los archivos de día (gana el ts que ya existía).
async function fusionarImportadas(c, importadas) {
  const porFecha = new Map();
  for (const x of importadas) {
    const f = fechaDe(x.ts);
    if (!porFecha.has(f)) porFecha.set(f, []);
    porFecha.get(f).push(x);
  }
  for (const [fecha, nuevas] of porFecha) {
    const existentes = await c.almacen.leerDia(fecha);
    await c.almacen.escribirDia(fecha, existentes.concat(nuevas)); // escribirDia conserva la primera aparición de cada ts
  }
}

async function todasLasCrudas(c, desde) {
  const salida = [];
  for (const f of await c.almacen.listarDias()) {
    if (desde == null || f >= desde) salida.push(...(await c.almacen.leerDia(f)));
  }
  return salida;
}

async function cerrarIncidencias(github, numeros) {
  let cerradas = 0;
  for (const n of numeros) {
    try { await github.cerrar(n); cerradas++; } catch (e) {
      decir("cambios de la app: no se pudo cerrar una incidencia (" + (e && e.motivo ? e.motivo : "error") + "); se reintenta en la próxima corrida");
    }
  }
  if (cerradas) decir("cambios de la app: incidencias cerradas: " + cerradas);
}

// ---------- Corrida ----------
async function corrida(ent, entorno, ahora, latido) {
  const ahoraTs = tsLocal(ahora);
  const hoy = hoyLocal(ahora);
  const ayer = Engine.sumarDias(hoy, -1);

  const c = await abrir(ent);
  if (c.salCreada) decir("primera corrida: se creó sal.json");
  c.github = crearGitHub(entorno);
  const mensajero = new Mensajero({ ntfyBase: ent.ntfyBase, canal: c.canalAvisos, github: c.github });
  const almacen = c.almacen;
  const estado = c.estado;

  // Si falta el estado pero hay días guardados (corrida anterior interrumpida), la última lectura sale de los días.
  if (!estado.ultima) {
    const dias = await almacen.listarDias();
    for (let i = dias.length - 1; i >= 0 && !estado.ultima; i--) {
      const lista = await almacen.leerDia(dias[i]);
      if (lista.length) estado.ultima = lista[lista.length - 1];
    }
  }

  // 1. Cambios hechos en la app (antes de leer CEPM).
  const cmd = await procesarComandos(c);
  if (cmd.aplicados || cmd.ignorados) decir("cambios de la app: " + cmd.aplicados + " aplicados, " + cmd.ignorados + " ignorados");
  let puntos = c.puntos;
  if (cmd.importadas.length) {
    await fusionarImportadas(c, cmd.importadas);
    const todas = await todasLasCrudas(c, null);
    puntos = Puntos.reconstruir(todas, hoy);
    estado.ultima = todas.length ? Puntos.unir(todas).pop() : null;
    decir("importación aplicada: puntos de control reconstruidos");
  }
  await almacen.escribirCifrado("config.enc", c.cfg);
  await almacen.escribirCifrado("aparatos.enc", c.apa);
  const config = c.cfg.config;
  const conCifras = config.avisosConCifras !== false;
  const porCorreo = config.avisosPorCorreo !== false;

  // 2. Lectura de CEPM.
  const problemas = [];
  let lectura = null;
  try {
    lectura = await leer({ urlBase: ent.cepmBase, medidor: ent.medidor, esperasMs: ent.esperasMs, limiteMs: ent.limiteMs });
  } catch (e) {
    if (!(e instanceof ErrorLectura)) throw e;
    decir("fallo al leer la página: " + e.motivo);
    problemas.push("No pude leer la página de CEPM (" + e.motivo + ").");
  }

  // 3. Guardar (4.3).
  let resultado = "fallo";
  if (lectura) {
    const u = estado.ultima;
    const horasDesde = u ? (Engine.horasDe(lectura.ts) - Engine.horasDe(u.ts)) : null;
    if (u && lectura.ts <= u.ts) {
      resultado = "sin_lectura_nueva";
      decir("sin lectura nueva");
    } else if (minutosEntre(ahoraTs, lectura.ts) > HORAS_FUTURO_TOLERADAS * 60) {
      decir("dato descartado: la fecha de la lectura está en el futuro");
      problemas.push("CEPM publicó una lectura con fecha futura; no se guardó.");
    } else if (u && lectura.lectura < u.lectura) {
      decir("dato descartado: la lectura es menor que la anterior");
      problemas.push("CEPM publicó una lectura menor que la anterior; no se guardó.");
    } else if (u && lectura.lectura - u.lectura > KW_MAXIMO_CREIBLE * Math.max(horasDesde, 0.25)) {
      decir("dato descartado: la lectura sube más de lo creíble");
      problemas.push("CEPM publicó una lectura que no cuadra con la anterior; no se guardó.");
    } else {
      // Recarga: salto del corte respecto a la última lectura que el motor conserva (misma regla del motor: > 0.05).
      const contextoAntes = Puntos.conservadas(Puntos.unir(puntos, await todasLasCrudas(c, Puntos.fechaDeContexto(puntos))));
      const previa = contextoAntes.length ? contextoAntes[contextoAntes.length - 1] : null;
      const fecha = fechaDe(lectura.ts);
      const dia = await almacen.leerDia(fecha);
      const yaEstaba = dia.some((x) => x.ts === lectura.ts);
      if (!yaEstaba) await almacen.escribirDia(fecha, dia.concat([lectura]));
      if (!yaEstaba && previa && lectura.lectura >= previa.lectura && lectura.corte != null && previa.corte != null && lectura.corte - previa.corte > 0.05) {
        estado.recargaPendiente = { kwh: lectura.corte - previa.corte };
      }
      estado.ultima = yaEstaba ? dia.find((x) => x.ts === lectura.ts) : lectura;
      resultado = "ok";
      decir("lectura nueva guardada");
    }
  }

  // 4. Puntos de control (4.4). También sin lectura nueva: el "cierre" depende del día de hoy.
  puntos = Puntos.actualizar(puntos, await todasLasCrudas(c, Puntos.fechaDeContexto(puntos)), hoy);
  await almacen.escribirCifrado("puntos.enc", { v: 1, puntos });

  // 5. Avisos de consumo (4.5): cada código una vez por día y por nivel.
  const lecturasMotor = Puntos.unir(puntos, await almacen.leerDia(hoy), await almacen.leerDia(ayer));
  const res = Engine.calcular({ lecturas: lecturasMotor, aparatos: c.apa.aparatos, config, registros: [], recargas: [] }, hoy);
  if (estado.enviados.fecha !== hoy) estado.enviados = { fecha: hoy, codigos: [] };
  let hayNuevos = false;
  // Con menos de 6 horas medidas, las PROYECCIONES (saldo, presupuesto) extrapolan muy pocas lecturas y darían avisos
  // prematuros el primer día de uso. Los avisos sobre consumo ya medido (límite diario, presupuesto gastado) no se frenan.
  const D = res.lecturas;
  const horasMedidas = D && D.primera && D.ultima ? Engine.horasDe(D.ultima.ts) - Engine.horasDe(D.primera.ts) : 0;
  const esProyeccion = (a) => a.codigo === "SALDO_BAJO" || (a.codigo === "PRESUPUESTO" && a.motivo !== "gastado");
  for (const a of res.alertas) {
    if (horasMedidas < 6 && esProyeccion(a)) continue;
    if (a.nivel !== "critico" && a.nivel !== "aviso") continue;
    const marca = a.codigo + ":" + a.nivel;
    if (estado.enviados.codigos.includes(marca)) continue;
    if (a.nivel === "aviso" && estado.enviados.codigos.includes(a.codigo + ":critico")) continue;
    const mensaje = mensajeDeAlerta(a, conCifras);
    if (!mensaje) continue;
    hayNuevos = true; // cuenta para el correo aunque el canal falle: un medio no depende del otro
    if (await mensajero.canalNtfy(mensaje)) estado.enviados.codigos.push(marca);
  }
  // Correo (Adenda C2): como mucho uno al día para avisos de consumo; si no sale, se reintenta en la próxima corrida del día.
  if (estado.correo.pendiente !== null && estado.correo.pendiente !== hoy) estado.correo.pendiente = null;
  if (hayNuevos && porCorreo && estado.correo.consumo !== hoy) estado.correo.pendiente = hoy;
  if (estado.correo.pendiente === hoy && porCorreo && estado.correo.consumo !== hoy) {
    if (await mensajero.correo(CORREO_CONSUMO)) { estado.correo.consumo = hoy; estado.correo.pendiente = null; }
  }

  if (estado.recargaPendiente) {
    if (await mensajero.canalNtfy(mensajeDeRecarga(estado.recargaPendiente.kwh, conCifras))) estado.recargaPendiente = null;
  }

  if (cmd.prueba) {
    await mensajero.canalNtfy(MENSAJE_PRUEBA);
    if (porCorreo) await mensajero.correo(CORREO_CONSUMO);
  }

  // 6. Avisos de fallo: no se pudo leer, dato malo, o la última lectura guardada tiene más de 2 horas.
  if (estado.ultima) {
    const minutos = minutosEntre(estado.ultima.ts, ahoraTs);
    if (minutos > HORAS_LECTURA_VIEJA * 60) {
      problemas.push(conCifras ? "La última lectura guardada es de hace " + horasTexto(minutos) + "." : "Hace más de 2 horas que no se guarda una lectura nueva.");
    }
  }
  await avisarFallos({ estado, problemas, ahoraTs, mensajero, porCorreo });
  mensajero.resumen();

  // 7. Estado. Después, cerrar las incidencias ya aplicadas (o dejarlas anotadas para cerrarlas tras el push).
  await almacen.escribirCifrado("estado.enc", estado);
  if (cmd.porCerrar.length) {
    const archivo = (entorno.CERRAR_DESPUES || "").trim();
    if (archivo) await fs.writeFile(archivo, JSON.stringify(cmd.porCerrar) + "\n", "utf8");
    else await cerrarIncidencias(c.github, cmd.porCerrar);
  }
  latido.resultado = resultado;
}

async function principal() {
  const entorno = process.env;
  if (!versionDeNodeValida()) { decir("hace falta Node 20 o posterior"); return 1; }
  const ent = leerEntorno(entorno);
  const ahora = ahoraMs(entorno);
  const latido = { resultado: "fallo" };
  let salida = 0;
  try {
    let falta = false;
    if (!ent.clave) { decir("falta el secreto CLAVE_DATOS"); falta = true; }
    if (!ent.medidor) { decir("falta el secreto MEDIDOR"); falta = true; }
    else if (!medidorValido(ent.medidor)) { decir("el secreto MEDIDOR no tiene un formato válido (solo letras, números y guiones)"); falta = true; }
    if (falta) salida = 1;
    else await corrida(ent, entorno, ahora, latido);
  } catch (e) {
    salida = 1;
    latido.resultado = "fallo";
    if (e instanceof ErrorAlmacen) decir("fallo grave: " + e.motivo);
    else if (e && e.name === "ErrorCripto") decir("fallo grave: la clave o la sal no sirven para cifrar (" + (e.code || "error") + ")");
    else decir("fallo inesperado del programa: " + describirError(e));
  } finally {
    try {
      await fs.mkdir(ent.dir, { recursive: true });
      await escribirLatido(ent.dir, { v: 1, ultimaCorrida: new Date(ahora).toISOString(), resultado: latido.resultado, version: VERSION });
      decir("latido escrito: " + latido.resultado);
    } catch (e) {
      salida = 1;
      decir("no se pudo escribir el latido");
    }
  }
  return salida;
}

// Modo aparte, tras el push de los datos: cierra las incidencias que la corrida dejó anotadas.
async function cerrarAnotadas() {
  const archivo = (process.env.CERRAR_DESPUES || "").trim();
  if (!archivo) return 0;
  let numeros;
  try { numeros = JSON.parse(await fs.readFile(archivo, "utf8")); } catch (e) { return 0; } // no había nada que cerrar
  if (!Array.isArray(numeros) || !numeros.every((n) => Number.isInteger(n) && n > 0)) return 0;
  const github = crearGitHub(process.env);
  if (!github) { decir("cambios de la app: sin acceso a GitHub; las incidencias se cerrarán en la próxima corrida"); return 0; }
  await cerrarIncidencias(github, numeros);
  return 0;
}

const modo = process.argv[2];
(modo === "--cerrar" ? cerrarAnotadas() : principal()).then(
  (codigo) => { process.exitCode = codigo; },
  (e) => { decir("fallo inesperado del programa: " + describirError(e)); process.exitCode = 1; }
);
