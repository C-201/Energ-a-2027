// Propiedad de la sección 4.4, con datos aleatorios (muchas semillas):
//   a) la actualización incremental da exactamente lo mismo que reconstruir desde cero, en cada paso;
//   b) para cada `hoy` del rango: derivar(puntos ∪ crudas de hoy y de ayer, hoy) == derivar(todas las crudas, hoy),
//      y por tanto Engine.calcular también.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Engine, azar, tsDeMs, msDeTs, redondear, diferenciaDerivar } from "./util.mjs";
import { reconstruir, actualizar, unir, fechaDeContexto, conservadas } from "../lib/puntos.mjs";

const MIN = 60000;
const HORA = 60 * MIN;
const DIA = 24 * HORA;

// Historia inventada: una "corrida" cada cierto tiempo; casi siempre trae lectura nueva. Hay huecos de horas y de días,
// recargas, lecturas exactamente a las 00:00, cruces de mes y de año, cortes ausentes y (si `sucia`) lecturas que bajan.
function historia(semilla, { sucia = false } = {}) {
  const r = azar(semilla);
  const inicio = r.elegir([
    Date.UTC(2026, 11, 27, 9, 15), Date.UTC(2027, 0, 29, 0, 0), Date.UTC(2027, 1, 26, 23, 45),
    Date.UTC(2028, 1, 27, 12, 0), Date.UTC(2027, 5, 30, 23, 30), Date.UTC(2026, 11, 31, 22, 0)
  ]);
  const pasos = r.entero(5, 260);
  const paso = r.elegir([15, 30, 30, 30, 45, 60]) * MIN;
  let t = inicio;
  let lectura = redondear(1000 + r() * 30000);
  let corte = r() < 0.1 ? null : redondear(lectura + 20 + r() * 200);
  const eventos = []; // { ahora (ms locales), lectura|null }
  for (let i = 0; i < pasos; i++) {
    const azarPaso = r();
    if (azarPaso < 0.04) t += r.entero(2, 9) * HORA;                 // hueco de horas
    else if (azarPaso < 0.07) t += r.entero(1, 4) * DIA + r.entero(0, 20) * HORA; // hueco de días
    else if (azarPaso < 0.12) t = Math.floor(t / DIA) * DIA + DIA;    // lectura exactamente a las 00:00
    else t += paso;
    const sinLectura = r() < 0.12; // corrida sin lectura nueva (CEPM no actualizó o falló)
    if (sinLectura) { eventos.push({ ahora: t + r.entero(0, 50) * MIN, lectura: null }); continue; }
    lectura = redondear(lectura + (r() < 0.15 ? 0 : r() * 1.2));
    if (corte != null && r() < 0.05) corte = redondear(corte + r.elegir([0.1, 20, 43.7, 87.3]));   // recarga (o salto mínimo de 0.1)
    else if (r() < 0.02) corte = corte == null ? redondear(lectura + 50) : null;                   // el corte aparece o desaparece
    else if (corte != null && r() < 0.02) corte = redondear(corte + r.elegir([0.01, 0.03, -0.1])); // cambios pequeños que NO son recarga
    let valor = lectura;
    if (sucia && r() < 0.08) valor = redondear(lectura + r.elegir([-3, -0.5, 4, 25]));            // dato malo (baja o sube de más)
    eventos.push({ ahora: t + r.entero(0, 50) * MIN, lectura: { ts: tsDeMs(t), lectura: valor, corte } });
  }
  return eventos;
}

const crudasDe = (porDia, fecha) => porDia.get(fecha) || [];
function crudasDesde(porDia, fecha) {
  const salida = [];
  for (const [f, lista] of porDia) if (fecha == null || f >= fecha) salida.push(...lista);
  return salida;
}

function comprobarHistoria(semilla, opciones) {
  const eventos = historia(semilla, opciones);
  const porDia = new Map();
  let todas = [];
  let puntos = [];
  let ultima = null;
  let hoyCorrida = null;
  for (const ev of eventos) {
    hoyCorrida = tsDeMs(ev.ahora).slice(0, 10);
    const x = ev.lectura;
    if (x) {
      // Misma regla de guardado del recolector (4.3); con `sucia` se guarda todo, como haría una importación.
      const aceptar = opciones && opciones.sucia ? (!ultima || x.ts > ultima.ts) : (!ultima || (x.ts > ultima.ts && x.lectura >= ultima.lectura));
      if (aceptar) {
        const f = x.ts.slice(0, 10);
        porDia.set(f, crudasDe(porDia, f).concat([x]));
        todas.push(x);
        ultima = x;
      }
    }
    puntos = actualizar(puntos, crudasDesde(porDia, fechaDeContexto(puntos)), hoyCorrida);
    assert.deepEqual(puntos, reconstruir(todas, hoyCorrida), "incremental ≠ reconstruido (semilla " + semilla + ", " + hoyCorrida + ")");
  }
  if (!todas.length) return { dias: 0, puntos: 0, crudas: 0 };
  // Todos los puntos son lecturas reales conservadas, en orden y sin ts repetidos.
  const conservadasTs = new Set(conservadas(todas).map((x) => x.ts));
  for (let i = 0; i < puntos.length; i++) {
    assert.ok(conservadasTs.has(puntos[i].ts));
    if (i) assert.ok(puntos[i - 1].ts < puntos[i].ts);
  }
  // b) para cada hoy, desde dos días antes de la primera lectura hasta el día de la última corrida.
  const primerDia = Engine.sumarDias(todas[0].ts.slice(0, 10), -2);
  let dias = 0;
  for (let hoy = primerDia; hoy <= hoyCorrida; hoy = Engine.sumarDias(hoy, 1)) {
    const reducidas = unir(puntos, crudasDe(porDia, hoy), crudasDe(porDia, Engine.sumarDias(hoy, -1)));
    const a = Engine.derivar(reducidas, hoy);
    const b = Engine.derivar(todas, hoy);
    const dif = diferenciaDerivar(a, b);
    assert.equal(dif, null, "derivar difiere en " + dif + " (semilla " + semilla + ", hoy " + hoy + ")");
    if (dias % 7 === 0) {
      const config = { tarifa: 22.9, limiteDiarioKwh: 12, presupuestoMensual: 7000, diasAvisoSaldo: 3 };
      const aparatos = [{ nombre: "Nevera de prueba", watts: 150, horas: 8, cantidad: 1, zona: "Cocina", uso: "fijo" }];
      const ra = Engine.calcular({ lecturas: reducidas, aparatos, config, registros: [], recargas: [] }, hoy);
      const rb = Engine.calcular({ lecturas: todas, aparatos, config, registros: [], recargas: [] }, hoy);
      assert.deepEqual(JSON.parse(JSON.stringify(ra)), JSON.parse(JSON.stringify(rb)), "calcular difiere (semilla " + semilla + ", hoy " + hoy + ")");
    }
    // Historial de la app: el consumo por hora de un día sale igual con puntos ∪ crudas de ese día ∪ hoy ∪ ayer que con todo.
    if (typeof Engine.porHora === "function" && dias % 3 === 0) {
      for (const f of [hoy, Engine.sumarDias(hoy, -1), Engine.sumarDias(hoy, -4)]) {
        const parte = unir(reducidas, crudasDe(porDia, f));
        const pa = Engine.porHora(parte, f, hoy);
        const pb = Engine.porHora(todas, f, hoy);
        for (let h = 0; h < 24; h++) {
          const igual = pa[h].parcial === pb[h].parcial && (pa[h].kwh == null || pb[h].kwh == null ? pa[h].kwh === pb[h].kwh : Math.abs(pa[h].kwh - pb[h].kwh) <= 1e-9);
          assert.ok(igual, "porHora difiere (semilla " + semilla + ", hoy " + hoy + ", fecha " + f + ", hora " + h + ")");
        }
      }
    }
    dias++;
  }
  return { dias, puntos: puntos.length, crudas: todas.length };
}

test("4.4 con 400 historias aleatorias limpias: incremental == reconstruido y derivar(puntos ∪ hoy ∪ ayer) == derivar(todo)", () => {
  let dias = 0;
  for (let s = 1; s <= 400; s++) dias += comprobarHistoria(s).dias;
  assert.ok(dias > 3000, "se comprobaron pocos días: " + dias);
});

test("4.4 con 300 historias aleatorias con datos malos (lecturas que bajan o saltan, como en una importación)", () => {
  for (let s = 1001; s <= 1300; s++) comprobarHistoria(s, { sucia: true });
});

test("los puntos solo cambian con la primera lectura del día, una recarga o un cierre (no en cada lectura)", () => {
  let puntos = [];
  const crudas = [];
  let cambios = 0;
  for (let i = 0; i < 48 * 6; i++) {
    const ms = Date.UTC(2027, 2, 28, 0, 9) + i * 30 * MIN;
    crudas.push({ ts: tsDeMs(ms), lectura: redondear(5000 + i * 0.2), corte: 5400 });
    const desde = fechaDeContexto(puntos);
    const nuevo = actualizar(puntos, crudas.filter((x) => desde == null || x.ts.slice(0, 10) >= desde), tsDeMs(ms + 30 * MIN).slice(0, 10));
    if (JSON.stringify(nuevo) !== JSON.stringify(puntos)) cambios++;
    puntos = nuevo;
  }
  assert.equal(cambios, 6, "un cambio por día");
  assert.equal(puntos.length, 1 + 5 * 2, "la primera, y dos lecturas por cada medianoche cruzada");
});

test("casos fijos: lectura a las 00:00, recarga, hueco largo y cierre tras dos días sin lecturas", () => {
  const L = (ts, lectura, corte = 900) => ({ ts, lectura, corte });
  const todas = [
    L("2026-12-30T22:00", 100), L("2026-12-30T23:30", 101), L("2026-12-31T00:00", 101.5), L("2026-12-31T10:00", 104),
    L("2026-12-31T10:30", 104.2, 950), L("2026-12-31T23:45", 108, 950), L("2027-01-01T00:15", 108.1, 950),
    L("2027-01-01T08:00", 110, 950), L("2027-01-01T08:30", 110.3, 950), L("2027-01-05T09:00", 130, 950), L("2027-01-05T09:30", 130.2, 950)
  ];
  const p = reconstruir(todas, "2027-01-05").map((x) => x.ts);
  assert.deepEqual(p, [
    "2026-12-30T22:00", "2026-12-30T23:30", "2026-12-31T00:00", "2026-12-31T10:00", "2026-12-31T10:30",
    "2026-12-31T23:45", "2027-01-01T00:15", "2027-01-01T08:00", "2027-01-01T08:30", "2027-01-05T09:00"
  ]);
  // Sin lecturas durante dos días: las dos últimas entran como cierre, para que la última lectura y el ritmo sigan saliendo bien.
  const cerrado = reconstruir(todas, "2027-01-07").map((x) => x.ts);
  assert.deepEqual(cerrado.slice(-2), ["2027-01-05T09:00", "2027-01-05T09:30"]);
  const dif = diferenciaDerivar(Engine.derivar(reconstruir(todas, "2027-01-07"), "2027-01-09"), Engine.derivar(todas, "2027-01-09"));
  assert.equal(dif, null);
  assert.deepEqual(reconstruir([], "2027-01-01"), []);
  assert.equal(msDeTs("2027-01-01T00:00"), Date.UTC(2027, 0, 1));
});
