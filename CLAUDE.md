# CLAUDE.md · App MADAC (app.madacing.com)

Instrucciones para Claude al trabajar en este repositorio. Dueño: Ing. Didio González (MADAC INGENIERIA). Todo en español, en palabras simples.

> Este repositorio es **público** (GitHub Pages). No escribir aquí claves, tokens, IDs de hojas, correos personales ni datos de clientes.

## Qué es
App de operación de propiedades (piloto: Soho City Center): checklists, tickets de O&M y Aseo, Proveedores (AA y EE), Inventario de insumos, Helpdesk y usuarios con roles.

| Parte | Dónde vive | Qué hace |
|---|---|---|
| Servidor | Google Apps Script (no está en este repo) | `Código.gs`, `Firestore.gs`, `MadacIA.gs` + pantallas `Index.html`, `App1`–`App4.html`. Es el cerebro: sesiones, permisos, numeración, inventario, registro de cambios. |
| Datos oficiales | Google Sheets + fotos en Google Drive (unidad compartida "MADAC App") | Las hojas son la base oficial. |
| Copia de lectura | Firebase / Firestore | Copia que el servidor actualiza cada minuto. Los celulares solo leen; **nadie escribe desde un celular** (reglas v2). |
| App instalable | Este repo: `index.html`, `madac.js`, `sw.js` | Cáscara que carga las pantallas del servidor, con actualización automática segura. |
| Versión de prueba | `beta/` (`cola.js`, `datos.js`, `madac.js`) | Lee de Firebase y tiene la cola sin señal. |

Estado actual, decisiones y pendientes: doc `claude/madac-estado-actual.md` del proyecto de Claude "App Operación – Soho City Center". **Leerlo al empezar y actualizarlo después de cada paso.**

## Reglas de trabajo (obligatorias)
1. **No publicar** una versión nueva de Apps Script sin que Didio escriba "publícala". Guardar en el editor sí se puede (ojo: los activadores usan el último código guardado).
2. **No perder ni alterar datos.** Columnas nuevas siempre al final; no renombrar ni mover columnas; no borrar filas ni archivos. Solo se borra lo que Didio pide (p. ej. registros de prueba), dejando constancia en "Registro de cambios".
3. Antes de cambiar permisos o compartir archivos, revisar el dueño y preguntar.
4. Nunca escribir contraseñas, claves de API ni datos de pago; Didio los escribe.
5. Material para clientes: nombres genéricos y sin precios ni costos, salvo que Didio lo pida.
6. Probar primero en `/beta` o en la implementación de prueba (`/dev`, que **escribe en las hojas reales**: no crear datos ahí sin permiso).
7. Un cambio a la vez: no publicar el servidor el mismo día que se cambia la app de los celulares.

## Cómo hacer un cambio
- **Servidor:** partir de una copia exportada idéntica a lo que está en el editor; cambiar; probar con servidor simulado; aplicar en el editor; guardar; **verificar exportando el proyecto por Drive** que el código guardado es idéntico; esperar "publícala"; publicar como *Nueva versión* en la misma implementación (verificar que diga "Nueva versión" antes de Implementar). Subir `APP_VER`.
- **Antes de cambiar una función del servidor**, buscar qué pantallas la usan (App1–App4, `beta/cola.js` con sus respuestas provisionales, `beta/datos.js`) y ajustarlas juntas.
- **Funciones nuevas que llama la app** van en `PWA_FUNCIONES`; si se pueden hacer sin señal, también en `ESCRIBE` y `PROV` de `beta/cola.js` y en `DIFERIBLES_` del servidor.
- **Beta:** al cambiar un archivo, cambiar el `?v=<commit>` de los scripts en `beta/index.html` (GitHub Pages guarda caché 10 min). El service worker usa la copia exacta con su `?v=`; si cambia su lógica, renombrar la caché.
- Commits terminan con las líneas de atribución que indique la sesión.

## Reglas de seguridad
- `doPost` solo ejecuta funciones de la lista blanca `PWA_FUNCIONES`. Desde la página de Google (`google.script.run`) se puede llamar **cualquier función pública**: las funciones internas terminan en `_`; las de mantenimiento llevan `soloEditor_()` al inicio.
- Toda función que llama la app empieza validando la sesión (`credencial_`, `sesion_`, `sesionInv_`, `sesionHd_`, …) y revisa el permiso del rol. Nunca confiar en los chequeos de rol del celular.
- Nada de lo que manda el celular decide permisos, dueño, número de ticket ni hora oficial. La hora del celular solo se acepta para envíos sin señal y el Registro de cambios usa siempre la hora real del servidor.
- Todo texto de usuarios se muestra con `esc()` (pantallas) o `escH_()` (correos). Nunca `innerHTML` con texto sin escapar.
- Firebase: reglas que exigen rol, propiedad y sistema (claims que pone el servidor). `allow write: if false` mientras dure la Fase A. Cuando los celulares escriban (Fase B), validar campos en las reglas y usar `request.time`; probar las reglas por rol en el simulador antes de publicarlas.
- Archivos: fotos solo JPG ≤ 5 MB; reportes PDF o Excel ≤ 25 MB (`fotoSegura_`, `docSeguro_`).
- Sesiones de 30 días; bloqueo de 15 min tras 5 intentos; contraseña mínima de 8 caracteres.
- Informes de seguridad: 6 dic 2026 y 8 dic 2026 (docs del proyecto).

## Roles
`om2` Nivel 2 de O&M (aprueba), `om1` Nivel 1, `al` Aseo y Limpieza, `pr_aa` / `pr_ee` técnicos proveedores (solo su sistema), `hd` Helpdesk; el administrador total entra como `om2` con `gestor`.
