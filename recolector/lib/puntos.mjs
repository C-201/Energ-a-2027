// Puntos de control (sección 4.4): el conjunto pequeño de lecturas con el que Engine.derivar da
// exactamente lo mismo que con todas las lecturas crudas.
//
// REGLA (ajustada respecto a la especificación; ver README, "Puntos de control"):
// Todos los puntos son lecturas REALES conservadas por el motor (nunca interpoladas). Sea C la lista que
// deja Engine.conservar con todas las crudas. Una lectura c[i] es punto de control si cumple alguna:
//   1. es la primera de la historia;
//   2. su fecha es distinta de la de la lectura anterior o de la siguiente (las dos lecturas que rodean cada medianoche);
//   3. el corte cambia respecto a la anterior o a la siguiente (recargas; cualquier cambio, también de/a "sin corte");
//   4. es la anterior a un hueco de 2 días o más (c[i+1] y c[i+2] con fechas separadas 2 días o más): hace falta para el ritmo;
//   5. "cierre": es una de las dos últimas de C y ya pasaron 2 días desde la última (hoy ≥ fecha + 2),
//      o hay lecturas crudas de fechas posteriores que el motor no conserva.
// Con esto, para cualquier `hoy`: derivar(puntos ∪ crudas de hoy y de ayer, hoy) == derivar(todas, hoy), bit a bit.
// El archivo de puntos solo cambia con la primera lectura de cada día, con una recarga o con un cierre.
import { createRequire } from "node:module";
const Engine = createRequire(import.meta.url)("../../docs/engine.js");

const SIEMPRE = "9999-12-31";
const fechaDe = (x) => x.ts.slice(0, 10);
const soloLectura = (x) => ({ ts: x.ts, lectura: x.lectura, corte: x.corte == null ? null : x.corte });
const mismoCorte = (a, b) => (a.corte == null ? null : a.corte) === (b.corte == null ? null : b.corte);
const diasEntre = (f1, f2) => Math.round((Engine.aMs(f2) - Engine.aMs(f1)) / Engine.MS_DIA);

export function conservadas(lecturas) {
  return Engine.conservar(lecturas, SIEMPRE).map(soloLectura);
}

// Une listas de lecturas sin repetir ts (gana la primera aparición), en orden ascendente.
export function unir(...listas) {
  const porTs = new Map();
  for (const lista of listas) for (const x of lista || []) if (!porTs.has(x.ts)) porTs.set(x.ts, soloLectura(x));
  return Array.from(porTs.values()).sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
}

function ultimaFecha(lecturas, minimo) {
  let f = minimo;
  for (const x of lecturas) if (f == null || fechaDe(x) > f) f = fechaDe(x);
  return f;
}

// Para cada lectura conservada, si es punto de control.
function marcar(c, hoy, ultimaFechaCruda) {
  const n = c.length;
  if (!n) return [];
  const fechaFinal = fechaDe(c[n - 1]);
  const cierre = hoy >= Engine.sumarDias(fechaFinal, 2) || (ultimaFechaCruda != null && ultimaFechaCruda > fechaFinal);
  const marcas = new Array(n);
  for (let i = 0; i < n; i++) {
    marcas[i] =
      i === 0 ||
      fechaDe(c[i - 1]) !== fechaDe(c[i]) ||
      (i + 1 < n && fechaDe(c[i]) !== fechaDe(c[i + 1])) ||
      !mismoCorte(c[i - 1], c[i]) ||
      (i + 1 < n && !mismoCorte(c[i], c[i + 1])) ||
      (i + 2 < n && diasEntre(fechaDe(c[i + 1]), fechaDe(c[i + 2])) >= 2) ||
      (cierre && i >= n - 2);
  }
  return marcas;
}

// Desde cero, con TODAS las lecturas crudas.
export function reconstruir(todas, hoy) {
  const c = conservadas(todas);
  const marcas = marcar(c, hoy, ultimaFecha(todas || [], null));
  return c.filter((x, i) => marcas[i]);
}

// Fecha desde la que `actualizar` necesita las lecturas crudas (null = no hay puntos: hacen falta todas).
export function fechaDeContexto(puntos) {
  return puntos && puntos.length ? fechaDe(puntos[puntos.length - 1]) : null;
}

// Actualización incremental: `recientes` son TODAS las crudas de fecha ≥ fechaDeContexto(puntos)
// (incluida la lectura recién guardada). Da exactamente lo mismo que reconstruir(todas, hoy).
export function actualizar(puntos, recientes, hoy) {
  if (!puntos || !puntos.length) return reconstruir(recientes, hoy);
  const desde = fechaDeContexto(puntos);
  const c = conservadas(unir(puntos, recientes));
  const marcas = marcar(c, hoy, ultimaFecha(recientes || [], desde));
  const fijos = puntos.filter((p) => fechaDe(p) < desde).map(soloLectura);
  return fijos.concat(c.filter((x, i) => fechaDe(x) >= desde && marcas[i]));
}

export function iguales(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}
