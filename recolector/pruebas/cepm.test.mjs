// Análisis de la página de CEPM (4.2): cada rótulo con SU celda, y variantes de formato. Datos inventados.
import { test } from "node:test";
import assert from "node:assert/strict";
import { analizar, aTs, aNumero, ErrorLectura, decodificarEntidades } from "../lib/cepm.mjs";
import { paginaCepm } from "./simulador.mjs";

// La tabla de la especificación, con valores inventados.
const TABLA = `
<table>
<tr><td>Medidor</td><td>1234567</td></tr>
<tr><td>Fecha del Balance</td><td>2027-Jan-03 09:45</td></tr>
<tr><td>Balance</td><td>74.6kWh</td></tr>
<tr><td>Lectura</td><td>31,402.8kWh</td></tr>
<tr><td>Suspensión al llegar a</td><td>31,477.4kWh</td></tr>
<tr><td>Fecha aproximada de corte*</td><td>2027-Jan-19 11:05</td></tr>
</table>`;
const ESPERADO = { ts: "2027-01-03T09:45", lectura: 31402.8, corte: 31477.4 };

test("la tabla de la especificación: cada rótulo con su celda", () => {
  assert.deepEqual(analizar(TABLA), ESPERADO);
  assert.deepEqual(analizar(paginaCepm({ ts: "2027-01-03T09:45", lectura: 31402.8, corte: 31477.4 })), ESPERADO);
});

test('"Fecha del Balance" no se confunde con "Balance", ni la fecha de corte con la del balance', () => {
  // Filas en otro orden: la fecha de corte y el balance van ANTES.
  const html = `<table>
    <tr><td>Fecha aproximada de corte*</td><td>2027-Jan-19 11:05</td></tr>
    <tr><td>Balance</td><td>74.6kWh</td></tr>
    <tr><td>Suspensión al llegar a</td><td>31,477.4kWh</td></tr>
    <tr><td>Lectura</td><td>31,402.8kWh</td></tr>
    <tr><td>Fecha del Balance</td><td>2027-Jan-03 09:45</td></tr></table>`;
  assert.deepEqual(analizar(html), ESPERADO);
  // El balance NO es la lectura ni el corte aunque falten esas filas.
  assert.throws(() => analizar(`<table><tr><td>Fecha del Balance</td><td>2027-Jan-03 09:45</td></tr><tr><td>Balance</td><td>74.6kWh</td></tr></table>`), ErrorLectura);
});

test("variantes: espacios, &nbsp;, mayúsculas, entidades, etiquetas dentro de la celda, dos puntos", () => {
  const variantes = [
    TABLA.replace(/<td>/g, "<td>  \n ").replace(/<\/td>/g, " \t</td>"),
    TABLA.replace("Fecha del Balance", "Fecha&nbsp;del&nbsp;Balance").replace("31,402.8kWh", "31,402.8&nbsp;kWh"),
    TABLA.replace("Fecha del Balance", "FECHA DEL BALANCE").replace("Lectura", "LECTURA").replace("Suspensión al llegar a", "SUSPENSIÓN AL LLEGAR A").replace(/kWh/g, "KWH"),
    TABLA.replace("Suspensión", "Suspensi&oacute;n"),
    TABLA.replace("Suspensión", "Suspensi&#243;n"),
    TABLA.replace("Suspensión", "Suspensi&#xF3;n"),
    TABLA.replace("<td>Lectura</td>", '<td class="r"><b>Lectura</b>:</td>').replace("<td>31,402.8kWh</td>", "<td><span>31,402.8</span> kWh</td>"),
    TABLA.replace("<td>Fecha del Balance</td>", "<th scope=row>Fecha del <em>Balance</em></th>"),
    TABLA.replace(/<\/td>/g, "").replace(/<\/tr>/g, ""), // celdas sin cerrar
    TABLA.replace("2027-Jan-03 09:45", "2027-Jan-03  09:45:00"),
    TABLA.replace("<table>", "<!-- <td>Lectura</td><td>1.0kWh</td> --><script>var x='<td>Lectura</td><td>2.0kWh</td>'</script><table>")
  ];
  for (const [i, html] of variantes.entries()) assert.deepEqual(analizar(html), ESPERADO, "variante " + i);
});

test("rótulo y valor en la misma celda, y página sin tabla", () => {
  const junto = `<table><tr><td>Fecha del Balance: 2027-Jan-03 09:45</td></tr><tr><td>Balance: 74.6kWh</td></tr>
    <tr><td>Lectura: 31,402.8kWh</td></tr><tr><td>Suspensión al llegar a: 31,477.4kWh</td></tr></table>`;
  assert.deepEqual(analizar(junto), ESPERADO);
  const sinTabla = `<div><span>Fecha aproximada de corte*</span><b>2027-Jan-19 11:05</b></div><div><span>Fecha del Balance</span><b>2027-Jan-03 09:45</b></div>
    <div><span>Balance</span><b>74.6kWh</b></div><div><span>Lectura</span><b>31,402.8kWh</b></div><div><span>Suspensión al llegar a</span><b>31,477.4kWh</b></div>`;
  assert.deepEqual(analizar(sinTabla), ESPERADO);
});

test("el mes puede venir en inglés o en español", () => {
  const pares = { Jan: 1, Ene: 1, Feb: 2, Mar: 3, Apr: 4, Abr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Ago: 8, Sep: 9, Sept: 9, Set: 9, Oct: 10, Nov: 11, Dec: 12, Dic: 12, ENE: 1, dic: 12, "Ago.": 8, Enero: 1, December: 12 };
  for (const [nombre, n] of Object.entries(pares)) {
    assert.equal(aTs("2027-" + nombre + "-09 07:05"), "2027-" + String(n).padStart(2, "0") + "-09T07:05", nombre);
  }
  assert.equal(aTs("2027-02-09 07:05"), "2027-02-09T07:05");
  assert.equal(aTs("09-Ene-2027 7:05"), "2027-01-09T07:05");
  assert.equal(aTs("2027-Jan-01 12:30 AM"), "2027-01-01T00:30");
  assert.equal(aTs("2027-Jan-01 01:30 p. m."), "2027-01-01T13:30");
  assert.equal(aTs("2028-Feb-29 23:59"), "2028-02-29T23:59");
  for (const malo of ["", "2027-Xyz-01 08:30", "2027-Feb-30 08:30", "2027-Jan-01 24:00", "2027-Jan-01 08:61", "2027-Jan-03", "ayer", "2027-13-01 08:30", "2027-Jan-03 09:45 y algo"]) {
    assert.equal(aTs(malo), null, malo);
  }
  assert.deepEqual(analizar(TABLA.replace("2027-Jan-03", "2027-Ene-03")), ESPERADO);
  assert.deepEqual(analizar(paginaCepm({ ts: "2027-08-15T23:45", lectura: 500, corte: 600.5, espanol: true })), { ts: "2027-08-15T23:45", lectura: 500, corte: 600.5 });
});

test("números: coma de miles y punto decimal; lo demás no se adivina", () => {
  assert.equal(aNumero("31,402.8kWh"), 31402.8);
  assert.equal(aNumero("1,234,567.25 kWh"), 1234567.25);
  assert.equal(aNumero("74.6kWh"), 74.6);
  assert.equal(aNumero("0kWh"), 0);
  assert.equal(aNumero("31402.8"), 31402.8);
  for (const malo of ["", "kWh", "31.402,8kWh", "12,67.3", "1,2345", "abc", "12 675.3 7", "1e5", "NaN", "--5", "31,402.8kW"]) assert.equal(aNumero(malo), null, malo);
});

test("si falta la fecha o la lectura, o no son válidas, es un fallo (no se inventa nada)", () => {
  const casos = [
    ["", /vacía/],
    ["<html><body><h1>Sitio en mantenimiento</h1></body></html>", /falta la fecha/],
    [TABLA.replace("<tr><td>Fecha del Balance</td><td>2027-Jan-03 09:45</td></tr>", ""), /falta la fecha/],
    [TABLA.replace("2027-Jan-03 09:45", "pronto"), /fecha que no entiendo/],
    [TABLA.replace("2027-Jan-03 09:45", ""), /fecha/],
    [TABLA.replace("<tr><td>Lectura</td><td>31,402.8kWh</td></tr>", ""), /falta la lectura/],
    [TABLA.replace("31,402.8kWh", "N/D"), /lectura que no entiendo/],
    [TABLA.replace("31,402.8kWh", "-5.0kWh"), /lectura/],
    [TABLA.replace("31,402.8kWh", "31.402,8kWh"), /lectura/]
  ];
  for (const [html, patron] of casos) {
    assert.throws(() => analizar(html), (e) => e instanceof ErrorLectura && patron.test(e.motivo), String(patron));
  }
  // Los motivos son frases fijas: nunca arrastran valores de la página.
  try { analizar(TABLA.replace("31,402.8kWh", "99,999.9 raro")); assert.fail("debía fallar"); } catch (e) { assert.ok(!/9/.test(e.motivo)); }
});

test("sin fila de suspensión: el corte sale de Lectura + Balance; sin ninguna de las dos, queda sin corte", () => {
  const sinCorte = TABLA.replace("<tr><td>Suspensión al llegar a</td><td>31,477.4kWh</td></tr>", "");
  assert.deepEqual(analizar(sinCorte), ESPERADO);
  const sinNada = sinCorte.replace("<tr><td>Balance</td><td>74.6kWh</td></tr>", "");
  assert.deepEqual(analizar(sinNada), { ts: "2027-01-03T09:45", lectura: 31402.8, corte: null });
});

test("entidades HTML", () => {
  assert.equal(decodificarEntidades("Suspensi&oacute;n&nbsp;&amp; &#65;&#x42; &desconocida;"), "Suspensión & AB &desconocida;");
});
