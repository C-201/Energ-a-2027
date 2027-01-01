# Mi consumo eléctrico — v2.0

Mide sola tu consumo de luz prepago de CEPM cada 30 minutos, te avisa cuando algo va mal y guarda todo **cifrado**: aunque este repositorio es público, nadie puede leer tus lecturas, tu saldo ni tus aparatos sin tu clave.

No depende de tu teléfono ni de ningún asistente: corre en los servidores de GitHub, gratis.

---

## 1. Cómo funciona, en cuatro pasos

1. **El recolector** (un programa pequeño que GitHub ejecuta cada 30 minutos) abre la página pública de balance de CEPM con tu número de medidor y lee la fecha, la lectura y el punto de suspensión.
2. **Cifra** esos datos con tu clave y los guarda en este repositorio, en una rama aparte llamada `datos`. Lo que se guarda son archivos ilegibles (`.enc`).
3. **La app** (la página de este repositorio, que puedes instalar en el teléfono) descarga esos archivos y los descifra *en tu teléfono* con la clave que tú escribes una sola vez.
4. **Los avisos** te llegan por dos caminos: una notificación en la app **ntfy** y, si quieres, un correo de GitHub.

Un segundo programa, **el vigilante**, revisa cada 3 horas que el recolector siga vivo. Si se para, te avisa.

---

## 2. Puesta en marcha (una sola vez)

### Paso 1 — Los dos secretos

En GitHub, entra en el repositorio → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**, y crea estos dos:

| Nombre | Qué poner |
|---|---|
| `CLAVE_DATOS` | Tu clave. Una frase larga que solo tú sepas (mejor cuatro o cinco palabras al azar que una palabra con símbolos). |
| `MEDIDOR` | El número de tu medidor, tal como lo escribes en la página de CEPM. |

Importante sobre la clave:

- **Apúntala en un lugar seguro.** GitHub no te la vuelve a enseñar y nadie puede recuperarla (ver el punto 6).
- **Hazla larga.** Los archivos cifrados son públicos: cualquiera puede descargarlos e intentar adivinar la clave probando millones de combinaciones. Con una frase larga eso no es viable; con una clave corta, sí.
- Se usa tal cual la escribas (mayúsculas, tildes y espacios interiores cuentan). Solo se ignoran los espacios del principio y del final.

### Paso 2 — Activar la app (GitHub Pages)

**Settings** → **Pages** → en *Build and deployment*: **Source** = *Deploy from a branch*, **Branch** = `main`, carpeta **`/docs`** → **Save**.

A los pocos minutos la app estará en `https://TU-USUARIO.github.io/TU-REPOSITORIO/`. Ábrela en el teléfono, escribe tu clave y, si quieres, instálala ("Añadir a pantalla de inicio").

### Paso 3 — Avisos en el teléfono (ntfy)

1. Instala la app **ntfy** (Android o iPhone).
2. En *Mi consumo eléctrico* → **Ajustes** verás el **nombre de tu canal de avisos** (empieza por `cepm-`). Toca "Abrir en ntfy" o cópialo.
3. En ntfy: **Suscribirse a un tema** → pega ese nombre → Suscribirse.

El nombre del canal sale de tu clave; no lo compartas: quien lo conozca puede leer tus avisos.

### Paso 4 — Avisos por correo (opcional)

El correo lo envía GitHub a la dirección de tu cuenta. Para que llegue: en el repositorio, botón **Watch** → **All Activity** (o *Custom* → *Issues*), y en tu cuenta de GitHub → **Settings → Notifications**, que "Watching" tenga marcado **Email**.

El correo solo dice "Tienes un aviso nuevo. Abre la app para verlo." (sin cifras, porque pasa por un sitio público). Se puede apagar en Ajustes de la app.

---

## 3. Cómo saber que está corriendo

- **En la app**: el Resumen muestra la hora de la última corrida. Si el recolector lleva más de 90 minutos sin correr, o la última lectura tiene más de 2 horas, aparece un aviso arriba.
- **En GitHub**: pestaña **Actions**. Debe haber una corrida de "Recolector" cada media hora, más o menos, con una marca verde (se programa cada 15 minutos porque GitHub atrasa u omite parte de las corridas). Dentro solo verás frases como "lectura nueva guardada" o "sin lectura nueva": nunca tus datos.
- **La primera corrida** arranca sola al subir el código. También puedes lanzarla a mano: **Actions → Recolector → Run workflow**.

Qué significan los resultados:

| Mensaje | Qué pasó |
|---|---|
| `lectura nueva guardada` | Todo bien. |
| `sin lectura nueva` | CEPM todavía no había actualizado tu lectura. Normal. |
| `fallo al leer la página: …` | CEPM no respondió o cambió su página. Se reintenta sola a la media hora. La corrida sale en verde igualmente: el aviso te llega por ntfy. |
| `falta el secreto …` | Falta crear un secreto (Paso 1). La corrida sale en rojo y GitHub te manda un correo. |
| `fallo grave: la clave … no abre los datos guardados` | El secreto `CLAVE_DATOS` no es el mismo con el que se cifraron los datos. No se borra ni se pisa nada. Ver el punto 6. |

---

## 4. Qué avisos llegan

Por ntfy (con cifras, o sin ellas si lo apagas en Ajustes):

- **Consumo**: pasaste o vas cerca de tu límite diario, del presupuesto del mes, te queda poco saldo, o un día consumiste mucho más de lo normal. Cada aviso, como mucho una vez al día.
- **Recarga detectada.**
- **Problemas de la medición**: no se pudo leer CEPM, CEPM publicó un dato imposible, o hace más de 2 horas que no hay lectura nueva. Como mucho un aviso cada 3 horas, y uno más cuando vuelve a funcionar.

Por correo (si está activado): como mucho **uno al día** por avisos de consumo y **uno cada 6 horas** por problemas de la medición.

Durante las primeras 6 horas de medición no se envían avisos basados en proyecciones (saldo bajo y presupuesto proyectado): con tan pocas lecturas la estimación no es fiable. Los avisos sobre consumo ya medido sí se envían desde el primer momento.

Un aviso que no se pudo enviar se reintenta en la corrida siguiente. Un fallo al avisar nunca impide guardar la lectura.

---

## 5. Cambiar ajustes o aparatos desde la app

Al guardar en la app, se abre GitHub con una "incidencia" ya rellena con un texto ilegible (tu cambio, cifrado). Solo tienes que tocar el botón verde **Submit new issue**. En la siguiente corrida (hasta 30 minutos) el recolector lo aplica y cierra la incidencia.

- Solo se aceptan incidencias **creadas por el dueño del repositorio** y cuyo título empiece por `[app]`. Las de cualquier otra persona se ignoran, y además nadie sin tu clave puede fabricar un cambio válido.
- No borres esas incidencias a mano antes de que se cierren solas.

---

## 6. Si olvidas la clave

No hay forma de recuperarla ni de abrir los datos ya guardados: esa es precisamente la protección.

Para empezar de cero (se pierde el historial):

1. Crea una clave nueva y cámbiala en el secreto `CLAVE_DATOS`.
2. Borra la rama `datos`: en el repositorio, **Branches** → papelera junto a `datos`.
3. Lanza el recolector (**Actions → Recolector → Run workflow**). Creará la rama de nuevo.
4. En la app: Ajustes → "Olvidar la clave en este dispositivo", y escribe la nueva. El canal de ntfy también cambia: vuelve a suscribirte (Paso 3).

Si solo la olvidaste en el teléfono pero la tienes apuntada, basta con volver a escribirla en la app.

Si **cambias** la clave del secreto sin borrar la rama `datos`, el recolector se detiene con "fallo grave" y no toca nada: vuelve a poner la clave anterior o sigue los pasos de arriba.

---

## 7. Qué es público y qué no

**Nadie puede ver** (está cifrado con tu clave): lecturas, saldo, consumo, ajustes, lista de aparatos, ni el nombre de tu canal de avisos. Tampoco el número de medidor (es un secreto de GitHub y nunca se escribe en los registros).

**Cualquiera puede ver**: que este repositorio existe; a qué horas corre el recolector y si terminó bien; cuántos archivos cifrados hay y cuándo cambian; que se creó una incidencia de aviso (sin saber de qué) o una de cambio de ajustes (sin poder leerla).

---

## 8. Límites conocidos

- **Los horarios de GitHub no son exactos.** GitHub advierte que las corridas programadas pueden retrasarse cuando hay mucha carga (sobre todo al empezar cada hora) y que, con carga muy alta, algunas pueden no ejecutarse. Por eso el recolector corre a los minutos :09 y :39. Es normal ver corridas con 5–20 minutos de retraso o que falte alguna. Intervalo mínimo permitido: 5 minutos. ([documentación de GitHub, evento `schedule`](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows))
- **GitHub apaga los horarios si el repositorio queda inactivo 60 días.** En los repositorios públicos, los flujos programados se desactivan solos cuando pasan 60 días sin actividad en el repositorio ([documentación de GitHub](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows)). Para evitarlo, el vigilante deja un cambio mínimo cada semana en `docs/latido-semanal.json`. La documentación no precisa qué cuenta como "actividad"; si algún día GitHub los desactiva igualmente, la app lo mostrará (medición parada) y se reactivan en **Actions → (el flujo) → Enable workflow**.
- **Si GitHub mismo está caído o desactiva los flujos, nada puede avisarte por ntfy** (el vigilante también vive en GitHub). Lo verás al abrir la app.
- **ntfy.sh gratuito**: 250 mensajes al día, mensajes de hasta 4 096 bytes, guardados 12 horas ([documentación de ntfy](https://docs.ntfy.sh/publish/)). Este sistema envía, en el peor día, unos 25. El límite de ntfy se cuenta por dirección de internet y los servidores de GitHub la comparten con otros usuarios: si ntfy rechaza un aviso, se reintenta en la corrida siguiente y el correo sale igual.
- **El correo no sale por ntfy** (ntfy.sh desactivó el correo anónimo): sale creando y cerrando una incidencia en este repositorio. Queda por confirmar en la primera prueba real que GitHub envía ese correo; depende de tus ajustes de notificaciones (Paso 4).
- **La app puede ir hasta ~5 minutos por detrás** de lo guardado (caché de GitHub).
- **Cambio de medidor.** Si CEPM te cambia el medidor y la lectura nueva es menor que la anterior (o muchísimo mayor), el recolector la descarta como dato imposible y avisa. Solución: empezar de cero (punto 6, pasos 2 y 3; la clave puede ser la misma).
- **Hora.** Todo se calcula en hora de la República Dominicana (UTC−4, sin cambio de horario).
- **Tamaño del repositorio.** Hay un commit cada media hora en la rama `datos` (archivos pequeños). Crece unas decenas de megabytes al año; a varios años vista puede convenir reiniciar el historial de esa rama.
- **Sin lecturas durante días.** Si el recolector sigue corriendo, la app sigue mostrando la última lectura real. Si el recolector lleva parado dos días o más, la app descarga además el archivo del último día que tiene lecturas, para seguir mostrando la última lectura realmente guardada (junto al aviso de medición parada).

---

## 9. Para quien mantenga el código

```
docs/                 la app (GitHub Pages) y el motor de cálculo (engine.js), compartido con el recolector
recolector/
  recolectar.mjs      corrida principal (cada 30 min)
  vigilar.mjs         vigilante (cada 3 h)
  datos.sh            todo el git de los flujos (rama `datos`, reintentos, latido semanal)
  lib/                cifrado, lectura de CEPM, archivos, puntos de control, avisos, incidencias, comandos
  pruebas/            pruebas (node --test), con CEPM, ntfy y GitHub simulados en local
.github/workflows/    recolector.yml, vigilante.yml, pruebas.yml
```

- Sin dependencias: solo Node 20 o posterior. Pruebas: `node --test recolector/pruebas/*.test.mjs` (se listan los archivos: desde Node 22, `node --test carpeta/` ya no la recorre).
- Los scripts **no hacen git**: leen y escriben en la carpeta `DIR_DATOS`. Variables: `CLAVE_DATOS`, `MEDIDOR`, `DIR_DATOS`, `GITHUB_TOKEN`, `GITHUB_REPOSITORY`, `GITHUB_REPOSITORY_OWNER`; para pruebas, `CEPM_URL_BASE`, `NTFY_BASE`, `GITHUB_API_BASE`, `AHORA`, `CEPM_ESPERAS_MS`, `CEPM_LIMITE_MS`, `GITHUB_LIMITE_MS`.
- **Regla de oro: el registro es público.** Todo lo que se imprime pasa por `lib/registro.mjs` y son frases fijas. Las pruebas ejecutan corridas completas y fallan si en la salida aparece la clave, el medidor, una dirección, un nombre de canal, una lectura, una marca de tiempo o el cuerpo de una incidencia.
- Código de salida 1 (corrida en rojo, GitHub avisa al dueño) solo si faltan secretos, si los datos guardados no se pueden abrir, o por un error del programa. CEPM caída **no** es corrida fallida.
- Acciones de terceros: solo `actions/checkout@v7`, sin guardar credenciales; `datos.sh` pasa el token a git por variables de entorno.

### Rama `datos`

```
sal.json          en claro: sal y número de iteraciones de la derivación de clave
latido.json       en claro: hora y resultado de la última corrida
estado.enc  config.enc  aparatos.enc  puntos.enc
dias/AAAA-MM-DD.enc   lecturas de ese día
```

Cifrado: PBKDF2-HMAC-SHA256 (310 000 iteraciones, sal de 16 bytes) → 64 bytes: 32 para AES-256-GCM y 32 de los que salen los nombres de canal. Cada archivo es `{"v":1,"iv":…,"ct":…}`.

### Puntos de control (`puntos.enc`)

Es el resumen que permite a la app calcular todo el historial descargando solo ese archivo y los días de hoy y ayer (más el día del último punto de control, si es anterior a ayer: ocurre cuando el recolector estuvo parado). La regla implantada (en `lib/puntos.mjs`) difiere de la idea inicial de interpolar un punto en cada medianoche: **todos los puntos son lecturas reales**. Entra una lectura si es la primera de la historia; si es la última de su día o la primera del siguiente (las dos que rodean cada medianoche); si el corte cambia respecto a su vecina (recargas); si precede a un hueco de 2 días o más; o, cuando llevan 2 días sin llegar lecturas, las dos últimas ("cierre"). Con puntos interpolados el motor daba un "ritmo" distinto y mostraba lecturas que CEPM nunca publicó. La propiedad *derivar(puntos ∪ hoy ∪ ayer) = derivar(todo)* se prueba con cientos de historias aleatorias.

### Comprobado en la documentación (enero de 2027)

- ntfy — publicar con `POST` y cabeceras `Title`, `Priority`, `Tags`; títulos con tildes en RFC 2047 (`=?UTF-8?B?…?=`); límites: <https://docs.ntfy.sh/publish/>. Límites por visitante (IP): <https://docs.ntfy.sh/config/>.
- GitHub — `schedule` (mínimo 5 minutos, retrasos y omisiones, aviso al último que tocó el cron): <https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows>; regla de los 60 días: <https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows>; `concurrency` (los nombres de grupo valen para todo el repositorio; solo una corrida en espera por grupo): <https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency>; permisos del `GITHUB_TOKEN` con la clave `permissions`: <https://docs.github.com/en/actions/automating-your-workflow-with-github-actions/authenticating-with-the-github_token>.
- Si el push de los datos fallara por permisos: **Settings → Actions → General → Workflow permissions → Read and write permissions**.
