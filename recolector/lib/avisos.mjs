// Avisos (sección 4.5 y Adenda C2): (1) canal de ntfy, con o sin cifras; (2) correo vía GitHub, con una incidencia
// de título y cuerpo FIJOS y sin cifras (las incidencias son públicas) que se cierra de inmediato.
// Un fallo al avisar nunca impide guardar la lectura: aquí nada lanza errores hacia fuera.
import { decir, ocultar, codigoDeRed } from "./registro.mjs";
import { minutosEntre } from "./tiempo.mjs";

export const CORREO_TITULO = "Aviso de Mi consumo eléctrico";
export const CORREO_CONSUMO = "Tienes un aviso nuevo. Abre la app para verlo.";
export const CORREO_FALLO = "La medición automática tiene un problema. Abre la app para verlo.";

export const HORAS_ENTRE_AVISOS_DE_FALLO = 3;
export const HORAS_ENTRE_CORREOS_DE_FALLO = 6;
export const MINUTOS_LATIDO_VIEJO = 90;
export const HORAS_LECTURA_VIEJA = 2;

// Las cabeceras HTTP no admiten tildes tal cual: ntfy acepta RFC 2047 (=?UTF-8?B?…?=).
export function cabecera(texto) {
  const t = String(texto).replace(/[\r\n]+/g, " ");
  return /^[\x20-\x7e]*$/.test(t) ? t : "=?UTF-8?B?" + Buffer.from(t, "utf8").toString("base64") + "?=";
}

// Publica en ntfy. Devuelve { ok, motivo } (motivo = frase fija y segura).
export async function publicarNtfy({ base, canal, titulo, texto, prioridad = 3, etiquetas = [], limiteMs = 15000, intentos = 2 }) {
  let url;
  try {
    url = new URL(String(base).replace(/\/+$/, "") + "/" + canal);
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("protocolo");
  } catch (e) {
    return { ok: false, motivo: "la dirección de ntfy no es válida" };
  }
  ocultar(canal, url.toString());
  let motivo = "no hubo conexión con ntfy";
  for (let i = 0; i < intentos; i++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          Title: cabecera(titulo),
          Priority: String(prioridad),
          Tags: etiquetas.join(",")
        },
        body: texto,
        redirect: "error",
        signal: AbortSignal.timeout(limiteMs)
      });
      try { await res.body?.cancel(); } catch (e) { /* nada */ }
      if (res.ok) return { ok: true, motivo: null };
      motivo = "ntfy respondió HTTP " + (Number.isInteger(res.status) ? res.status : 0);
      if (res.status >= 400 && res.status < 500 && res.status !== 429 && res.status !== 408) break; // no tiene sentido repetir
    } catch (e) {
      const nombre = e && typeof e === "object" ? e.name : "";
      motivo = nombre === "TimeoutError" || nombre === "AbortError" ? "ntfy no respondió a tiempo" : "no hubo conexión con ntfy" + codigoDeRed(e);
    }
  }
  return { ok: false, motivo };
}

// ---------- Textos (español claro, para una persona no técnica) ----------
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const fechaBonita = (f) => Number(f.slice(8, 10)) + " de " + MESES[Number(f.slice(5, 7)) - 1];
const kwh = (n) => (Math.round(n * 10) / 10).toFixed(1) + " kWh";
const rd = (n) => "RD$ " + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const diasTexto = (n) => { const d = Math.floor(n); return d === 1 ? "1 día" : d + " días"; };
const VER = " Abre la app para ver el detalle.";

// Mensaje de una alerta del motor. Con `conCifras` falso el texto es genérico, sin números.
export function mensajeDeAlerta(a, conCifras) {
  const critico = a.nivel === "critico";
  const m = { prioridad: critico ? 4 : 3, etiquetas: [critico ? "rotating_light" : "warning"] };
  switch (a.codigo) {
    case "LIMITE_DIARIO":
      m.titulo = critico ? "Pasaste tu límite diario" : "Cerca de tu límite diario";
      m.texto = conCifras
        ? "El " + fechaBonita(a.fecha) + " consumiste " + kwh(a.kwh) + "; tu límite diario es " + kwh(a.limite) + "."
        : (critico ? "El último día medido consumiste más que tu límite diario." : "El último día medido quedaste cerca de tu límite diario.") + VER;
      break;
    case "LIMITE_HOY":
      m.titulo = critico ? "Hoy ya pasaste tu límite diario" : "Hoy vas cerca de tu límite diario";
      m.texto = conCifras
        ? "Hoy llevas " + kwh(a.kwh) + "; tu límite diario es " + kwh(a.limite) + "."
        : (critico ? "Lo que llevas consumido hoy ya supera tu límite diario." : "Lo que llevas consumido hoy se acerca a tu límite diario.") + VER;
      break;
    case "PRESUPUESTO":
      if (a.motivo === "gastado") {
        m.titulo = "Presupuesto del mes agotado";
        m.texto = conCifras ? "Este mes llevas " + rd(a.rd) + " de consumo; tu presupuesto es " + rd(a.presupuesto) + "." : "El consumo de este mes ya alcanzó tu presupuesto." + VER;
      } else if (a.motivo === "proyeccion") {
        m.titulo = "Vas a pasarte del presupuesto del mes";
        m.texto = conCifras ? "A este ritmo el mes cerraría en " + rd(a.proyRd) + "; tu presupuesto es " + rd(a.presupuesto) + "." : "A este ritmo, el mes cerraría por encima de tu presupuesto." + VER;
      } else {
        m.titulo = "Cerca del presupuesto del mes";
        m.texto = conCifras ? "A este ritmo el mes cerraría en " + rd(a.proyRd) + ", cerca de tu presupuesto de " + rd(a.presupuesto) + "." : "A este ritmo, el mes cerraría cerca de tu presupuesto." + VER;
      }
      break;
    case "SALDO_BAJO":
      m.titulo = critico ? "Saldo bajo: recarga pronto" : "Tu saldo empieza a bajar";
      m.etiquetas = [critico ? "rotating_light" : "warning", "battery"];
      m.texto = conCifras
        ? "Te queda luz para unos " + diasTexto(a.diasRestantes) + (a.estimadoKwh != null ? " (" + kwh(a.estimadoKwh) + ")" : "") +
          ". Se agotaría hacia el " + fechaBonita(a.fechaAgotamiento) + "."
        : (critico ? "Te queda saldo para pocos días." : "Tu saldo alcanza para menos días de los que pediste como margen.") + VER;
      break;
    case "PICO":
      m.titulo = "Consumo más alto de lo normal";
      m.texto = conCifras
        ? "El " + fechaBonita(a.fecha) + " consumiste " + kwh(a.kwh) + "; el promedio de los días anteriores era " + kwh(a.media) + "."
        : "El último día medido consumiste bastante más que los días anteriores." + VER;
      break;
    default:
      return null;
  }
  return m;
}

export function mensajeDeRecarga(kwhRecarga, conCifras) {
  return {
    titulo: "Recarga detectada", prioridad: 3, etiquetas: ["zap"],
    texto: conCifras ? "Se registró una recarga de " + kwh(kwhRecarga) + " en tu medidor." : "Se registró una recarga en tu medidor."
  };
}

export const MENSAJE_PRUEBA = {
  titulo: "Aviso de prueba", prioridad: 3, etiquetas: ["white_check_mark"],
  texto: "Si lees esto, los avisos de Mi consumo eléctrico funcionan."
};

export const MENSAJE_RESTABLECIDA = {
  titulo: "La medición volvió a funcionar", prioridad: 3, etiquetas: ["white_check_mark"],
  texto: "Ya se están guardando lecturas nuevas de tu medidor."
};

// problemas: lista de frases ya redactadas para el usuario (sin datos privados salvo horas transcurridas).
export function mensajeDeFallo(problemas) {
  return {
    titulo: "La medición automática tiene un problema", prioridad: 4, etiquetas: ["warning"],
    texto: problemas.join(" ") + " Se sigue intentando sola; si dura más de un día, revisa el README del repositorio."
  };
}

// ---------- Envío ----------
export class Mensajero {
  constructor({ ntfyBase, canal, github }) {
    this.ntfyBase = ntfyBase;
    this.canal = canal;
    this.github = github; // puede ser null
    this.enviados = 0;
    this.fallidos = 0;
    this.correos = 0;
    this.ultimoMotivo = null;
  }

  async canalNtfy(mensaje) {
    const r = await publicarNtfy({ base: this.ntfyBase, canal: this.canal, titulo: mensaje.titulo, texto: mensaje.texto, prioridad: mensaje.prioridad, etiquetas: mensaje.etiquetas });
    if (r.ok) this.enviados++;
    else { this.fallidos++; this.ultimoMotivo = r.motivo; }
    return r.ok;
  }

  // Correo: GitHub avisa al dueño del repositorio al crearse la incidencia. Se cierra enseguida.
  async correo(cuerpo) {
    if (!this.github) { decir("correo: sin acceso a GitHub en esta corrida; no se envía"); return false; }
    let numero;
    try {
      numero = await this.github.crear(CORREO_TITULO, cuerpo);
    } catch (e) {
      decir("correo: no se pudo crear el aviso (" + (e && e.motivo ? e.motivo : "error") + ")");
      return false;
    }
    this.correos++;
    try {
      await this.github.cerrar(numero);
    } catch (e) {
      decir("correo: el aviso se creó pero no se pudo cerrar (" + (e && e.motivo ? e.motivo : "error") + ")");
    }
    return true;
  }

  resumen() {
    if (this.enviados) decir("avisos enviados por el canal: " + this.enviados);
    if (this.fallidos) decir("avisos que no se pudieron publicar: " + this.fallidos + " (" + this.ultimoMotivo + "); se reintenta en la próxima corrida");
    if (this.correos) decir("avisos por correo: " + this.correos);
  }
}

const pasaronHoras = (desde, ahoraTs, horas) => desde == null || minutosEntre(desde, ahoraTs) >= horas * 60 || minutosEntre(desde, ahoraTs) < 0;

// Regla común del recolector y del vigilante: con problemas, un aviso por canal cada 3 horas como mucho y un correo cada 6.
// Sin problemas y habiendo avisado antes, un único aviso de "volvió a funcionar". Modifica estado.fallos.
export async function avisarFallos({ estado, problemas, ahoraTs, mensajero, porCorreo }) {
  const f = estado.fallos;
  if (problemas.length) {
    if (pasaronHoras(f.ultimoAviso, ahoraTs, HORAS_ENTRE_AVISOS_DE_FALLO)) {
      if (await mensajero.canalNtfy(mensajeDeFallo(problemas))) { f.ultimoAviso = ahoraTs; f.avisado = true; }
    }
    if (porCorreo && pasaronHoras(f.ultimoCorreo, ahoraTs, HORAS_ENTRE_CORREOS_DE_FALLO)) {
      if (await mensajero.correo(CORREO_FALLO)) f.ultimoCorreo = ahoraTs;
    }
  } else if (f.avisado) {
    // Se avisó de un problema y ya no lo hay: se dice una sola vez. El reloj de las 3 horas no se reinicia,
    // para que una avería intermitente no llene el teléfono de avisos.
    if (await mensajero.canalNtfy(MENSAJE_RESTABLECIDA)) f.avisado = false;
  }
}

export function horasTexto(minutos) {
  const h = Math.floor(minutos / 60);
  return h < 48 ? h + " horas" : Math.floor(h / 24) + " días";
}
