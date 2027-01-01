#!/usr/bin/env node
// Mi consumo eléctrico v2.0 — vigilante (sección 5 y Adenda C2). Corre cada 3 horas, aparte del recolector.
// Si el recolector lleva más de 90 minutos sin correr, o la última lectura guardada tiene más de 2 horas, avisa
// (un aviso por canal cada 3 horas como mucho, un correo cada 6). Una vez por semana renueva docs/latido-semanal.json
// para que el repositorio tenga actividad y GitHub no desactive los flujos programados (regla de los 60 días).
// Mismo cuidado que el recolector: el registro es público y solo lleva frases fijas.
import { promises as fs } from "node:fs";
import path from "node:path";
import { decir, describirError } from "./lib/registro.mjs";
import { ahoraMs, tsLocal, hoyLocal, minutosEntre, esFechaValida } from "./lib/tiempo.mjs";
import { ErrorAlmacen, escribirAtomico } from "./lib/almacen.mjs";
import { crearGitHub } from "./lib/github.mjs";
import { Mensajero, avisarFallos, MINUTOS_LATIDO_VIEJO, HORAS_LECTURA_VIEJA, horasTexto } from "./lib/avisos.mjs";
import { Engine, leerEntorno, abrir, versionDeNodeValida } from "./lib/nucleo.mjs";

const DIAS_ENTRE_LATIDOS_SEMANALES = 7;

// Renueva el archivo semanal si tiene 7 días o más (o no existe). Solo lleva una fecha: nada privado.
async function latidoSemanal(archivo, hoy) {
  if (!archivo) return;
  let fecha = null;
  try {
    const o = JSON.parse(await fs.readFile(archivo, "utf8"));
    if (o && esFechaValida(o.fecha)) fecha = o.fecha;
  } catch (e) { /* no existe o no se entiende: se escribe de nuevo */ }
  if (fecha != null && fecha <= hoy && Engine.sumarDias(fecha, DIAS_ENTRE_LATIDOS_SEMANALES) > hoy) return;
  await fs.mkdir(path.dirname(archivo), { recursive: true });
  await escribirAtomico(archivo, JSON.stringify({ v: 1, fecha: hoy }) + "\n");
  decir("latido semanal renovado");
}

async function principal() {
  const entorno = process.env;
  if (!versionDeNodeValida()) { decir("hace falta Node 20 o posterior"); return 1; }
  const ent = leerEntorno(entorno);
  const ahora = ahoraMs(entorno);
  const ahoraTs = tsLocal(ahora);
  const hoy = hoyLocal(ahora);

  await latidoSemanal((entorno.ARCHIVO_SEMANAL || "").trim(), hoy);

  if (!ent.clave) { decir("falta el secreto CLAVE_DATOS"); return 1; }
  const c = await abrir(ent, { crearSal: false });
  if (!c) { decir("todavía no hay datos guardados: el recolector no ha completado ninguna corrida"); return 1; }

  const problemas = [];
  const conCifras = c.cfg.config.avisosConCifras !== false;
  const latido = await c.almacen.leerLatido();
  const ultimaCorrida = latido && typeof latido.ultimaCorrida === "string" ? Date.parse(latido.ultimaCorrida) : NaN;
  if (!Number.isFinite(ultimaCorrida)) {
    problemas.push("No encuentro el registro de la última medición.");
    decir("el recolector no ha dejado latido");
  } else {
    const minutos = (ahora - ultimaCorrida) / 60000;
    if (minutos > MINUTOS_LATIDO_VIEJO) {
      problemas.push(conCifras ? "La medición automática no corre desde hace " + horasTexto(minutos) + "." : "La medición automática lleva más de 90 minutos sin correr.");
      decir("el recolector lleva más de 90 minutos sin correr");
    }
  }
  if (c.estado.ultima) {
    const minutos = minutosEntre(c.estado.ultima.ts, ahoraTs);
    if (minutos > HORAS_LECTURA_VIEJA * 60) {
      problemas.push(conCifras ? "La última lectura guardada es de hace " + horasTexto(minutos) + "." : "Hace más de 2 horas que no se guarda una lectura nueva.");
      decir("la última lectura guardada tiene más de 2 horas");
    }
  } else {
    problemas.push("Todavía no se ha guardado ninguna lectura.");
    decir("todavía no hay ninguna lectura guardada");
  }

  if (!problemas.length) { decir("todo en orden"); return 0; }
  // El vigilante no anuncia "volvió a funcionar": eso lo hace el recolector cuando guarda una lectura.
  const mensajero = new Mensajero({ ntfyBase: ent.ntfyBase, canal: c.canalAvisos, github: crearGitHub(entorno) });
  await avisarFallos({ estado: c.estado, problemas, ahoraTs, mensajero, porCorreo: c.cfg.config.avisosPorCorreo !== false });
  mensajero.resumen();
  await c.almacen.escribirCifrado("estado.enc", c.estado);
  return 0;
}

principal().then(
  (codigo) => { process.exitCode = codigo; },
  (e) => {
    if (e instanceof ErrorAlmacen) decir("fallo grave: " + e.motivo);
    else decir("fallo inesperado del programa: " + describirError(e));
    process.exitCode = 1;
  }
);
