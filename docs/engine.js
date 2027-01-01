/* Mi consumo eléctrico — motor de cálculo. Fórmulas idénticas a la v1.1 auditada. */
const Engine = {
  VERSION: "2.0",
  CONFIG_DEFECTO: { tarifa: 22.90, limiteDiarioKwh: null, presupuestoMensual: null, diasAvisoSaldo: 3 },
  MS_DIA: 86400000,
  MS_HORA: 3600000,

  // ---------- Fechas: cadenas YYYY-MM-DD, aritmética siempre en UTC ----------
  aMs(fecha) {
    const p = fecha.split("-");
    return Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  },
  aFecha(ms) {
    const d = new Date(ms);
    const dos = (n) => (n < 10 ? "0" : "") + n;
    return d.getUTCFullYear() + "-" + dos(d.getUTCMonth() + 1) + "-" + dos(d.getUTCDate());
  },
  sumarDias(fecha, n) {
    return Engine.aFecha(Engine.aMs(fecha) + n * Engine.MS_DIA);
  },
  diasDelMes(fecha) {
    const p = fecha.split("-");
    return new Date(Date.UTC(Number(p[0]), Number(p[1]), 0)).getUTCDate();
  },
  diaDelMes(fecha) {
    return Number(fecha.slice(8, 10));
  },
  diaSemana(fecha) { // 0 = domingo ... 6 = sábado
    return new Date(Engine.aMs(fecha)).getUTCDay();
  },
  mesDe(fecha) { // "YYYY-MM"
    return fecha.slice(0, 7);
  },
  mesAnteriorDe(fecha) { // "YYYY-MM" del mes calendario anterior
    return Engine.aFecha(Date.UTC(Number(fecha.slice(0, 4)), Number(fecha.slice(5, 7)) - 2, 1)).slice(0, 7);
  },
  // Lecturas: ts = "YYYY-MM-DDTHH:MM", interpretado como si fuera UTC (sin conversiones de zona)
  fechaDe(ts) {
    return ts.slice(0, 10);
  },
  horasDe(ts) { // t(ts), en horas
    const f = ts.slice(0, 10).split("-");
    return Date.UTC(Number(f[0]), Number(f[1]) - 1, Number(f[2]), Number(ts.slice(11, 13)) || 0, Number(ts.slice(14, 16)) || 0) / Engine.MS_HORA;
  },
  horasDeFecha(fecha) { // t(fecha 00:00), en horas
    return Engine.aMs(fecha) / Engine.MS_HORA;
  },

  // ---------- Conversión de unidades ----------
  rdDesdeKwh(kwh, tarifa) {
    return kwh * tarifa;
  },
  kwhDesdeRd(rd, tarifa) {
    return tarifa > 0 ? rd / tarifa : null;
  },
  corteDesdeBalance(lectura, balance) { // "Suspensión al llegar a" = Lectura + Balance
    return lectura + balance;
  },

  // ---------- ADENDA A: lecturas del medidor ----------
  // Pasos 1 y 2: quita fechas futuras, ordena por ts (con ts repetido vale la última de la lista)
  // y descarta toda lectura menor que la última conservada.
  conservar(lecturas, hoy) {
    const porTs = new Map();
    for (const x of lecturas || []) {
      if (x && typeof x.ts === "string" && Engine.fechaDe(x.ts) <= hoy) porTs.set(x.ts, x);
    }
    const orden = Array.from(porTs.values()).sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
    const conservadas = [];
    for (const x of orden) {
      if (conservadas.length && x.lectura < conservadas[conservadas.length - 1].lectura) continue; // dato malo
      conservadas.push({ ts: x.ts, lectura: x.lectura, corte: x.corte == null ? null : x.corte, t: Engine.horasDe(x.ts) });
    }
    return conservadas;
  },

  derivar(lecturas, hoy) {
    const E = Engine;
    const c = E.conservar(lecturas, hoy);
    if (!c.length) {
      return { registros: [], recargasKwh: [], hoyParcial: null, ritmo: null, balanceKwh: null, ultima: null, primera: null };
    }
    const primera = c[0];
    const ultima = c[c.length - 1];

    // Paso 3: R(t) = interpolación lineal entre lecturas conservadas consecutivas, para t en [t_primera, t_ultima]
    const R = (t) => {
      if (t <= primera.t) return primera.lectura;
      if (t >= ultima.t) return ultima.lectura;
      let lo = 0;
      let hi = c.length - 1;
      while (hi - lo > 1) {
        const medio = (lo + hi) >> 1;
        if (c[medio].t <= t) lo = medio;
        else hi = medio;
      }
      const a = c[lo];
      const b = c[hi];
      return a.lectura + (b.lectura - a.lectura) * (t - a.t) / (b.t - a.t);
    };

    // Paso 4: un registro por cada día completo cubierto por lecturas
    const registros = [];
    const fechaUltima = E.fechaDe(ultima.ts);
    for (let d = E.fechaDe(primera.ts); d < fechaUltima; d = E.sumarDias(d, 1)) {
      const t0 = E.horasDeFecha(d);
      if (t0 >= primera.t) {
        registros.push({ fecha: d, kwh: R(E.horasDeFecha(E.sumarDias(d, 1))) - R(t0), saldo: null });
      }
    }

    // Paso 5: consumo parcial de hoy
    let hoyParcial = null;
    if (fechaUltima === hoy) {
      const inicio = Math.max(E.horasDeFecha(hoy), primera.t);
      hoyParcial = { kwh: R(ultima.t) - R(inicio), horas: ultima.t - inicio };
    }

    // Paso 6: ritmo con las dos últimas lecturas
    let ritmo = null;
    if (c.length >= 2) {
      const a = c[c.length - 2];
      ritmo = { kw: (ultima.lectura - a.lectura) / (ultima.t - a.t), horas: ultima.t - a.t };
    }

    // Paso 7: recargas detectadas por salto del corte
    const recargasKwh = [];
    for (let i = 1; i < c.length; i++) {
      if (c[i].corte != null && c[i - 1].corte != null && c[i].corte - c[i - 1].corte > 0.05) {
        recargasKwh.push({ fecha: E.fechaDe(c[i].ts), kwh: c[i].corte - c[i - 1].corte });
      }
    }

    // Paso 8
    return {
      registros,
      recargasKwh,
      hoyParcial,
      ritmo,
      balanceKwh: ultima.corte != null ? ultima.corte - ultima.lectura : null,
      ultima: { ts: ultima.ts, lectura: ultima.lectura, corte: ultima.corte },
      primera: { ts: primera.ts, lectura: primera.lectura, corte: primera.corte } // Adenda B2
    };
  },

  // ---------- ADENDA B1: zona y tipo de uso de un aparato ----------
  USOS: ["fijo", "programado", "intermitente", "sin_uso"],
  zonaDe(aparato) { // null, ausente o cadena vacía = "Sin zona"
    return aparato.zona == null || aparato.zona === "" ? "Sin zona" : aparato.zona;
  },
  usoDe(aparato) { // null o ausente = "programado"
    return aparato.uso == null ? "programado" : aparato.uso;
  },
  horasEfectivas(aparato) { // hEf: 0 si el aparato está "sin_uso"; si no, sus horas
    return aparato.uso === "sin_uso" ? 0 : aparato.horas;
  },

  // ---------- Entrada: valores por defecto, filtro de fechas futuras y registros efectivos ----------
  normalizar(estado, hoy) {
    const e = estado || {};
    const c = e.config || {};
    const config = {};
    for (const k of Object.keys(Engine.CONFIG_DEFECTO)) {
      config[k] = c[k] === undefined ? Engine.CONFIG_DEFECTO[k] : c[k];
    }
    // D = lo derivado de las lecturas (null si no hay lecturas)
    const D = Array.isArray(e.lecturas) && e.lecturas.length ? Engine.derivar(e.lecturas, hoy) : null;
    // Registros efectivos = derivados de lecturas + manuales; si una fecha está en ambos, gana el manual.
    // Una fecha = un registro. Si llegaran dos manuales con la misma fecha, vale el último de la lista.
    const porFecha = new Map();
    if (D) {
      for (const r of D.registros) porFecha.set(r.fecha, { fecha: r.fecha, kwh: r.kwh, saldo: null });
    }
    const manuales = new Set();
    for (const r of e.registros || []) {
      if (r && typeof r.fecha === "string" && r.fecha <= hoy) {
        porFecha.set(r.fecha, { fecha: r.fecha, kwh: r.kwh, saldo: r.saldo == null ? null : r.saldo });
        manuales.add(r.fecha);
      }
    }
    const registros = Array.from(porFecha.values()).sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
    const recargas = (e.recargas || []).filter((x) => x && typeof x.fecha === "string" && x.fecha <= hoy);
    const aparatos = (e.aparatos || []).filter((a) => a);
    return { config, registros, porFecha, manuales, recargas, aparatos, D };
  },

  // ---------- Cálculo principal ----------
  calcular(estado, hoy) {
    const E = Engine;
    const { config, registros, porFecha, recargas, aparatos, D } = E.normalizar(estado, hoy);
    const tarifa = config.tarifa;
    const limite = config.limiteDiarioKwh;
    const presupuesto = config.presupuestoMensual;
    const diasAviso = config.diasAvisoSaldo;
    const diasMes = E.diasDelMes(hoy);

    const enRango = (a, b) => registros.filter((r) => r.fecha >= a && r.fecha <= b);
    const sumaKwh = (lista) => {
      let s = 0;
      for (const r of lista) s += r.kwh;
      return s;
    };
    const mediaKwh = (lista) => (lista.length ? sumaKwh(lista) / lista.length : null);

    // L = fecha más reciente entre los registros efectivos (≤ hoy)
    const ultimo = registros.length ? registros[registros.length - 1] : null;
    const L = ultimo ? ultimo.fecha : null;

    // 2.1 (primera parte): kWh/día teórico de cada aparato y total
    const kwhAparato = aparatos.map((a) => a.watts * E.horasEfectivas(a) * a.cantidad / 1000);
    let teoricoKwhDia = 0;
    for (const k of kwhAparato) teoricoKwhDia += k;

    // 2.2 promedio (ritmo actual), con el orden de prioridad de la Adenda B2
    let promedio;
    const horasMedidas = D && D.primera && D.ultima ? E.horasDe(D.ultima.ts) - E.horasDe(D.primera.ts) : null;
    if (L) {
      // 1. Hay registros efectivos
      const ventana = enRango(E.sumarDias(L, -6), L);
      promedio = { kwhDia: mediaKwh(ventana), fuente: "registros", diasUsados: ventana.length, horasMedidas: null };
    } else if (horasMedidas !== null && horasMedidas >= 1) {
      // 2. Sin registros, pero con al menos 2 lecturas separadas por 1 hora o más: ritmo medido llevado a 24 h
      promedio = {
        kwhDia: (D.ultima.lectura - D.primera.lectura) / horasMedidas * 24,
        fuente: "parcial", diasUsados: 0, horasMedidas
      };
    } else {
      // 3. Lista de aparatos, o nada
      promedio = { kwhDia: teoricoKwhDia, fuente: teoricoKwhDia > 0 ? "teorico" : "ninguno", diasUsados: 0, horasMedidas: null };
    }
    const conConsumoMedido = promedio.fuente === "registros" || promedio.fuente === "parcial";

    // 2.1 (segunda parte): desglose por aparato y, con la Adenda B1, por zona
    const teorico = {
      kwhDia: teoricoKwhDia,
      aparatos: aparatos.map((a, i) => {
        const kwhDia = kwhAparato[i];
        const pct = teoricoKwhDia === 0 ? 0 : kwhDia / teoricoKwhDia * 100;
        const kwhMes = kwhDia * diasMes;
        return {
          nombre: a.nombre,
          kwhDia,
          pct,
          kwhMes,
          rdMes: kwhMes * tarifa,
          kwhDiaAjustado: conConsumoMedido ? pct / 100 * promedio.kwhDia : kwhDia,
          zona: E.zonaDe(a),
          uso: E.usoDe(a)
        };
      }),
      zonas: []
    };
    const zonaPorNombre = new Map(); // una entrada por zona, en orden de primera aparición
    aparatos.forEach((a, i) => {
      const nombre = E.zonaDe(a);
      let z = zonaPorNombre.get(nombre);
      if (!z) {
        z = { zona: nombre, kwhDia: 0, pct: 0, kwhMes: 0, rdMes: 0, aparatos: 0 };
        zonaPorNombre.set(nombre, z);
        teorico.zonas.push(z);
      }
      z.kwhDia += kwhAparato[i];
      z.aparatos += 1;
    });
    for (const z of teorico.zonas) {
      z.pct = teoricoKwhDia === 0 ? 0 : z.kwhDia / teoricoKwhDia * 100;
      z.kwhMes = z.kwhDia * diasMes;
      z.rdMes = z.kwhMes * tarifa;
    }

    // 2.3 mes calendario de hoy
    const mesHoy = E.mesDe(hoy);
    const delMes = registros.filter((r) => E.mesDe(r.fecha) === mesHoy);
    const mesKwh = sumaKwh(delMes);
    let max = null;
    let min = null;
    let diasSobreLimite = 0;
    for (const r of delMes) { // orden ascendente por fecha: en empate queda la fecha más antigua
      if (max === null || r.kwh > max.kwh) max = { fecha: r.fecha, kwh: r.kwh };
      if (min === null || r.kwh < min.kwh) min = { fecha: r.fecha, kwh: r.kwh };
      if (limite != null && r.kwh > limite) diasSobreLimite += 1;
    }
    const proyKwh = mesKwh + promedio.kwhDia * (diasMes - delMes.length);
    const mes = {
      kwh: mesKwh,
      rd: mesKwh * tarifa,
      diasConRegistro: delMes.length,
      diasMes,
      proyKwh,
      proyRd: proyKwh * tarifa,
      diasSobreLimite,
      max,
      min
    };

    // 2.4 saldo y recarga (con la Adenda A: si hay balance de lecturas, ese es el saldo)
    const gastoDiarioRd = promedio.kwhDia * tarifa;
    const diasPorCubrir = (diasMes - E.diaDelMes(hoy)) + (porFecha.has(hoy) ? 0 : 1);
    const costoFinMes = diasPorCubrir * gastoDiarioRd;
    const balanceKwh = D && D.balanceKwh != null ? D.balanceKwh : null;
    let base = null;
    if (balanceKwh !== null) {
      base = { fecha: hoy, monto: balanceKwh * tarifa };
    } else {
      for (let i = registros.length - 1; i >= 0; i--) {
        if (registros[i].saldo != null) {
          base = { fecha: registros[i].fecha, monto: registros[i].saldo };
          break;
        }
      }
    }
    let estimado = null;
    let diasRestantes = null;
    let fechaAgotamiento = null;
    let recargaFinMes = null;
    let recarga30 = null;
    let sugeridaFinMes = null;
    if (base) {
      if (balanceKwh !== null) {
        estimado = base.monto;
      } else {
        let sumaRecargas = 0;
        for (const x of recargas) {
          if (x.fecha > base.fecha && x.fecha <= hoy) sumaRecargas += x.monto;
        }
        let sumaConsumo = 0;
        for (let d = E.sumarDias(base.fecha, 1); d <= hoy; d = E.sumarDias(d, 1)) {
          const reg = porFecha.get(d);
          if (reg) sumaConsumo += reg.kwh;
          else if (d < hoy) sumaConsumo += promedio.kwhDia;
          // sin registro y d == hoy: 0
        }
        estimado = base.monto + sumaRecargas - tarifa * sumaConsumo;
      }
      diasRestantes = gastoDiarioRd > 0 ? Math.max(0, estimado) / gastoDiarioRd : null;
      fechaAgotamiento = diasRestantes === null ? null : E.sumarDias(hoy, Math.floor(diasRestantes));
      recargaFinMes = Math.max(0, costoFinMes - estimado);
      recarga30 = Math.max(0, 30 * gastoDiarioRd - estimado);
      sugeridaFinMes = Math.ceil(recargaFinMes / 100) * 100;
    }
    const saldo = {
      base, estimado, estimadoKwh: balanceKwh, gastoDiarioRd, diasRestantes, fechaAgotamiento,
      diasPorCubrir, costoFinMes, recargaFinMes, recarga30, sugeridaFinMes
    };

    // 2.5 comparativos
    let ult7 = { prom: null, dias: 0 };
    let prev7 = { prom: null, dias: 0 };
    if (L) {
      const a = enRango(E.sumarDias(L, -6), L);
      const b = enRango(E.sumarDias(L, -13), E.sumarDias(L, -7));
      ult7 = { prom: mediaKwh(a), dias: a.length };
      prev7 = { prom: mediaKwh(b), dias: b.length };
    }
    const varSemanaPct = ult7.prom !== null && prev7.prom !== null && prev7.prom > 0
      ? (ult7.prom - prev7.prom) / prev7.prom * 100 : null;

    const mesPrevio = E.mesAnteriorDe(hoy);
    const delMesPrevio = registros.filter((r) => E.mesDe(r.fecha) === mesPrevio);
    const kwhMesPrevio = sumaKwh(delMesPrevio);
    const mesAnterior = {
      kwh: kwhMesPrevio,
      dias: delMesPrevio.length,
      promDia: delMesPrevio.length ? kwhMesPrevio / delMesPrevio.length : null
    };
    const promDiaMes = mes.diasConRegistro ? mes.kwh / mes.diasConRegistro : null;
    const varMesPct = promDiaMes !== null && mesAnterior.promDia !== null && mesAnterior.promDia > 0
      ? (promDiaMes - mesAnterior.promDia) / mesAnterior.promDia * 100 : null;

    const realVsTeoricoKwh = conConsumoMedido && teorico.kwhDia > 0
      ? promedio.kwhDia - teorico.kwhDia : null;
    const realVsTeoricoPct = realVsTeoricoKwh === null ? null : realVsTeoricoKwh / teorico.kwhDia * 100;

    const ult30 = enRango(E.sumarDias(hoy, -29), hoy);
    const esFinde = (r) => {
      const d = E.diaSemana(r.fecha);
      return d === 0 || d === 6;
    };
    const comparativos = {
      ult7, prev7, varSemanaPct, mesAnterior, promDiaMes, varMesPct,
      realVsTeoricoKwh, realVsTeoricoPct,
      entreSemana: mediaKwh(ult30.filter((r) => !esFinde(r))),
      finSemana: mediaKwh(ult30.filter(esFinde))
    };

    // 2.6 alertas, en el orden final de la Adenda A:
    // LIMITE_DIARIO, LIMITE_HOY, PRESUPUESTO, SALDO_BAJO, PICO, SIN_REGISTRO
    const alertas = [];
    if (limite != null && ultimo) {
      const extra = { fecha: L, kwh: ultimo.kwh, limite };
      if (ultimo.kwh > limite) alertas.push(Object.assign({ codigo: "LIMITE_DIARIO", nivel: "critico" }, extra));
      else if (ultimo.kwh >= 0.9 * limite) alertas.push(Object.assign({ codigo: "LIMITE_DIARIO", nivel: "aviso" }, extra));
    }
    if (limite != null && D && D.hoyParcial != null) {
      const extra = { kwh: D.hoyParcial.kwh, horas: D.hoyParcial.horas, limite };
      if (D.hoyParcial.kwh > limite) alertas.push(Object.assign({ codigo: "LIMITE_HOY", nivel: "critico" }, extra));
      else if (D.hoyParcial.kwh >= 0.9 * limite) alertas.push(Object.assign({ codigo: "LIMITE_HOY", nivel: "aviso" }, extra));
    }
    if (presupuesto != null) {
      const extra = { rd: mes.rd, proyRd: mes.proyRd, presupuesto };
      if (mes.rd >= presupuesto) alertas.push(Object.assign({ codigo: "PRESUPUESTO", nivel: "critico", motivo: "gastado" }, extra));
      else if (mes.proyRd > presupuesto) alertas.push(Object.assign({ codigo: "PRESUPUESTO", nivel: "critico", motivo: "proyeccion" }, extra));
      else if (mes.proyRd >= 0.9 * presupuesto) alertas.push(Object.assign({ codigo: "PRESUPUESTO", nivel: "aviso", motivo: "cerca" }, extra));
    }
    if (diasRestantes !== null) {
      const extra = { diasRestantes, fechaAgotamiento, estimado, estimadoKwh: balanceKwh };
      if (diasRestantes < diasAviso) alertas.push(Object.assign({ codigo: "SALDO_BAJO", nivel: "critico" }, extra));
      else if (diasRestantes < 2 * diasAviso) alertas.push(Object.assign({ codigo: "SALDO_BAJO", nivel: "aviso" }, extra));
    }
    if (ultimo) {
      const previos = enRango(E.sumarDias(L, -7), E.sumarDias(L, -1));
      if (previos.length >= 3) {
        const m = mediaKwh(previos);
        if (ultimo.kwh > 1.3 * m) alertas.push({ codigo: "PICO", nivel: "aviso", fecha: L, kwh: ultimo.kwh, media: m });
      }
    }
    // SIN_REGISTRO no se emite si la última lectura es de hoy o de ayer
    const lecturaReciente = !!(D && D.ultima) && E.fechaDe(D.ultima.ts) >= E.sumarDias(hoy, -1);
    if (!lecturaReciente && (!ultimo || L <= E.sumarDias(hoy, -2))) {
      alertas.push({ codigo: "SIN_REGISTRO", nivel: "info", ultimaFecha: L, ultimaLectura: D && D.ultima ? D.ultima.ts : null });
    }

    return { teorico, promedio, mes, saldo, comparativos, alertas, lecturas: D };
  },

  // ---------- Datos de apoyo para la pantalla (no forman parte del resultado de la SPEC) ----------
  // Todo lo que la interfaz necesita y que lleva alguna cuenta se calcula aquí, para que la interfaz solo muestre.
  apoyo(estado, hoy, resultado) {
    const E = Engine;
    const r = resultado || E.calcular(estado, hoy);
    const { config, registros, porFecha, manuales } = E.normalizar(estado, hoy);
    const D = r.lecturas;
    const tarifa = config.tarifa;
    const limite = config.limiteDiarioKwh;
    const presupuesto = config.presupuestoMensual;
    const ult = registros.length ? registros[registros.length - 1] : null;
    const mesHoy = E.mesDe(hoy);
    const crudas = ((estado && estado.lecturas) || []).filter((x) => x && typeof x.ts === "string");
    const usadas = new Set(E.conservar(crudas, hoy).map((x) => x.ts));
    const s = r.saldo;
    return {
      config,
      ultimo: ult ? { fecha: ult.fecha, kwh: ult.kwh, rd: ult.kwh * tarifa, manual: manuales.has(ult.fecha) } : null,
      dias: registros.filter((x) => E.mesDe(x.fecha) === mesHoy).map((x) => ({
        fecha: x.fecha, dia: E.diaDelMes(x.fecha), kwh: x.kwh, rd: x.kwh * tarifa,
        sobreLimite: limite != null && x.kwh > limite, manual: manuales.has(x.fecha), parcial: false
      })),
      // Hoy todavía no es un día completo: se ofrece aparte para dibujarlo como parcial
      parcialHoy: D && D.hoyParcial && !porFecha.has(hoy) ? {
        fecha: hoy, dia: E.diaDelMes(hoy), kwh: D.hoyParcial.kwh, rd: D.hoyParcial.kwh * tarifa,
        sobreLimite: limite != null && D.hoyParcial.kwh > limite, manual: false, parcial: true
      } : null,
      presupuesto: presupuesto == null ? null : {
        monto: presupuesto,
        diferenciaProy: r.mes.proyRd - presupuesto,
        escala: Math.max(presupuesto, r.mes.proyRd, r.mes.rd)
      },
      cobertura: s.diasRestantes === null ? null : {
        porCubrir: s.diasPorCubrir,
        diasEnteros: Math.floor(s.diasRestantes),
        cubiertos: Math.min(s.diasPorCubrir, Math.floor(s.diasRestantes))
      },
      recargaKwh: s.base && tarifa > 0 ? {
        finMes: s.recargaFinMes / tarifa, sugerida: s.sugeridaFinMes / tarifa, dias30: s.recarga30 / tarifa
      } : null,
      medidor: D && D.ultima ? {
        ts: D.ultima.ts, lectura: D.ultima.lectura, corte: D.ultima.corte,
        balanceKwh: D.balanceKwh, balanceRd: D.balanceKwh == null ? null : D.balanceKwh * tarifa,
        ritmo: D.ritmo ? { kw: D.ritmo.kw, horas: D.ritmo.horas, rdHora: D.ritmo.kw * tarifa } : null,
        hoy: D.hoyParcial ? { kwh: D.hoyParcial.kwh, horas: D.hoyParcial.horas, rd: D.hoyParcial.kwh * tarifa } : null
      } : null,
      // Con fuente "parcial": lo medido entre la primera y la última lectura
      medicion: r.promedio.fuente === "parcial" ? {
        desde: D.primera.ts, hasta: D.ultima.ts, horas: r.promedio.horasMedidas, kwh: D.ultima.lectura - D.primera.lectura
      } : null,
      recargasDetectadas: D ? D.recargasKwh.map((x) => ({ fecha: x.fecha, kwh: x.kwh, rd: x.kwh * tarifa })) : [],
      lecturas: crudas.map((x) => ({
        id: x.id == null ? null : x.id, ts: x.ts, lectura: x.lectura, corte: x.corte == null ? null : x.corte,
        balanceKwh: x.corte == null ? null : x.corte - x.lectura, usada: usadas.has(x.ts)
      })).sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0))
    };
  }
};
// ---------- v2.0: consumo por hora de un día (añadido; no cambia ninguna fórmula anterior) ----------
// Con las lecturas conservadas como en derivar() y R(t) por interpolación lineal, devuelve 24 elementos
// { hora: 0..23, kwh: Number|null, parcial: Boolean } para la fecha "YYYY-MM-DD".
// Para la hora h: a = t(fecha h:00), b = a + 1.
//   [a, b] dentro de [t_primera, t_ultima]  -> kwh = R(b) - R(a), parcial: false
//   se solapa solo en parte (con duración)  -> kwh = R(min(b, t_ultima)) - R(max(a, t_primera)), parcial: true
//   no se solapa (o solo toca un extremo)   -> kwh: null, parcial: false
// "hoy" es opcional: si se da, se ignoran las lecturas con fecha posterior (igual que en derivar);
// si no se da, se usan todas.
Engine.porHora = function (lecturas, fecha, hoy) {
  const E = Engine;
  const c = E.conservar(lecturas, hoy == null ? "9999-12-31" : hoy);
  const horas = [];
  const t0 = E.horasDeFecha(fecha);
  if (!c.length) {
    for (let h = 0; h < 24; h++) horas.push({ hora: h, kwh: null, parcial: false });
    return horas;
  }
  const primera = c[0];
  const ultima = c[c.length - 1];
  const R = (t) => {
    if (t <= primera.t) return primera.lectura;
    if (t >= ultima.t) return ultima.lectura;
    let lo = 0;
    let hi = c.length - 1;
    while (hi - lo > 1) {
      const medio = (lo + hi) >> 1;
      if (c[medio].t <= t) lo = medio;
      else hi = medio;
    }
    const a = c[lo];
    const b = c[hi];
    return a.lectura + (b.lectura - a.lectura) * (t - a.t) / (b.t - a.t);
  };
  for (let h = 0; h < 24; h++) {
    const a = t0 + h;
    const b = a + 1;
    const desde = Math.max(a, primera.t);
    const hasta = Math.min(b, ultima.t);
    if (a >= primera.t && b <= ultima.t) horas.push({ hora: h, kwh: R(b) - R(a), parcial: false });
    else if (hasta > desde) horas.push({ hora: h, kwh: R(hasta) - R(desde), parcial: true });
    else horas.push({ hora: h, kwh: null, parcial: false });
  }
  return horas;
};
if (typeof module !== "undefined") module.exports = Engine;
if (typeof window !== "undefined") window.Engine = Engine;
