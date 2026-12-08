/* MADAC · cáscara de la app instalable — VERSIÓN DE PRUEBA (/beta) con Firebase.
 * Las pantallas y los datos vienen de Google Apps Script (MADAC_EXEC).
 * Aquí solo: instalación, arranque sin señal con la última versión guardada
 * y el puente que reemplaza a google.script.run fuera de Google. */
(function () {
  'use strict';
  // Dirección de la app web de Apps Script (implementación /exec).
  var MADAC_EXEC = 'https://script.google.com/macros/s/AKfycbyTYqM4kD5jXpOW6thrEnEtW4BsJfz0hVd8cQ9x3xFVdY_3FnmCBnJeZioxhtzwRJGYOg/exec';
  var CLAVE = 'madac_bundle_v1';
  window.MADAC_BETA = true;

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(function () {});
  }

  /* ---------- puente: google.script.run → fetch a Apps Script ---------- */
  // extra (Fase B): { op, hora, diferido } para la cola sin señal (el servidor no repite una operación ya hecha).
  function llamarServidor(fn, args, extra) {
    var cuerpo = { fn: fn, args: args };
    if (extra) for (var k in extra) cuerpo[k] = extra[k];
    var ctl = ('AbortController' in window) ? new AbortController() : null;
    var t = ctl ? setTimeout(function () { ctl.abort(); }, 30000) : 0;
    return fetch(MADAC_EXEC, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(cuerpo),
      signal: ctl ? ctl.signal : undefined
    }).then(function (r) {
      clearTimeout(t);
      if (!r.ok) throw new Error('El servidor respondió ' + r.status);
      return r.json();
    }, function () {
      clearTimeout(t);
      throw new Error('Sin conexión. Revisa la señal e inténtalo de nuevo.');
    }).then(function (o) {
      if (!o || !o.ok) throw new Error((o && o.e) || 'Error del servidor');
      return o.r;
    });
  }
  // Fase A: algunas lecturas salen de la copia de Firebase en el celular; el resto, del servidor.
  function leerNormal(fn, args) {
    var F = window.MADAC_FS;
    if (F && F.activo && F.maneja(fn)) {
      return F.llamar(fn, args).then(function (r) { return r != null ? r : llamarServidor(fn, args).then(function (x) { F.despues(fn, args); return x; }); });
    }
    return llamarServidor(fn, args).then(function (r) { if (F && F.activo) F.despues(fn, args); return r; });
  }
  // Fase B: las escrituras de checklists, tickets, insumos y proveedores pasan por la cola sin señal (cola.js).
  function llamar(fn, args) {
    var C = window.MADAC_COLA;
    if (!C) return leerNormal(fn, args);
    if (C.esEscritura(fn)) return C.escribir(fn, args);
    if (fn === 'cerrarSesion') {
      // con cambios sin enviar, la sesión se cierra en el servidor después de enviarlos; la copia del celular se borra ya
      return C.antesDeSalir().then(function (n) {
        if (!n) return leerNormal(fn, args).then(function (r) { C.limpiarSalida(); return r; }, function (e) { C.limpiarSalida(); throw e; });
        if (window.MADAC_FS && window.MADAC_FS.salir) window.MADAC_FS.salir();
        return C.salirDespues(args);
      });
    }
    return C.antes(fn, args).then(function (v) {
      if (v !== undefined) return v;
      return leerNormal(fn, args).then(function (r) { return C.encima(fn, args, r); });
    });
  }
  if (window.MADAC_FS && window.MADAC_FS.conectar) window.MADAC_FS.conectar(llamarServidor);
  if (window.MADAC_COLA && window.MADAC_COLA.conectar) window.MADAC_COLA.conectar(llamarServidor);
  function runner(ok, fail) {
    return new Proxy({}, {
      get: function (_, k) {
        if (k === 'withSuccessHandler') return function (f) { return runner(f, fail); };
        if (k === 'withFailureHandler') return function (f) { return runner(ok, f); };
        if (k === 'withUserObject') return function () { return runner(ok, fail); };
        return function () {
          var args = Array.prototype.slice.call(arguments);
          llamar(String(k), args).then(function (r) { if (ok) ok(r); }, function (e) { if (fail) fail(e); });
        };
      }
    });
  }
  window.google = window.google || {};
  window.google.script = {
    run: runner(null, null),
    url: {
      getLocation: function (cb) {
        var p = {};
        new URLSearchParams(location.search).forEach(function (v, k) { p[k] = v; });
        cb({ parameter: p, hash: location.hash.replace(/^#/, '') });
      }
    }
  };
  window.MADAC_PWA = true;

  /* ---------- arranque ---------- */
  var CABEZA = '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
    '<meta name="theme-color" content="#16161A"><meta name="apple-mobile-web-app-capable" content="yes">' +
    '<meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="MADAC">' +
    '<link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/icons/icon-192.png">' +
    '<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">';

  function estado(t, boton) {
    var e = document.getElementById('estado'); if (!e) return;
    e.textContent = t;
    var sp = document.querySelector('.sp'); if (sp && boton) sp.remove();
    if (boton && !document.getElementById('reint')) {
      var b = document.createElement('button'); b.id = 'reint'; b.textContent = 'Reintentar';
      b.onclick = function () { location.reload(); };
      e.parentNode.appendChild(b);
    }
  }
  function guardada() { try { return JSON.parse(localStorage.getItem(CLAVE) || 'null'); } catch (e) { return null; } }
  function guardar(o) { try { localStorage.setItem(CLAVE, JSON.stringify(o)); } catch (e) {} }
  function descargar(ms) {
    var ctl = ('AbortController' in window) ? new AbortController() : null;
    var t = ctl ? setTimeout(function () { ctl.abort(); }, ms) : 0;
    return fetch(MADAC_EXEC + '?pwa=bundle', { signal: ctl ? ctl.signal : undefined })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (o) { clearTimeout(t); if (!o || !o.html) throw new Error('vacío'); return o; });
  }
  function mostrar(o) {
    var html = String(o.html).replace(/<head([^>]*)>/i, '<head$1>' + CABEZA);
    document.open(); document.write(html); document.close();
  }

  /* ---------- actualización automática cuando es seguro ---------- */
  // Pantallas de consulta (inicio, listas, tableros): ahí no hay nada a medio llenar.
  var VISTAS_SEGURAS = ['login', 'home', 'modulo', 'lista', 'actividades', 'prHub', 'prSis', 'inv', 'bit', 'sts', 'pdash', 'prPlanes',
    'invHub', 'insList', 'retList', 'entList', 'movs', 'hdList', 'hdCli', 'hdDash', 'dashboard'];
  function global(n) { try { return (0, eval)('typeof ' + n + ' === "undefined" ? undefined : ' + n); } catch (e) { return undefined; } }
  function esSeguro() {
    if (document.hidden) return false;
    var v = global('view');
    if (VISTAS_SEGURAS.indexOf(v) < 0) return false;
    var m = document.getElementById('modal'); if (m && !m.hidden) return false;
    // Un campo con el cursor solo frena si ya tiene algo escrito (el inicio de sesión pone el cursor solo).
    var a = document.activeElement; if (a && /^(INPUT|TEXTAREA)$/.test(a.tagName) && String(a.value || '').trim()) return false;
    if (v === 'login' && [].some.call(document.querySelectorAll('input'), function (i) { return String(i.value || '').trim(); })) return false;
    var p = global('pending'); if (p && typeof p === 'object' && Object.keys(p).length) return false;
    if (+global('inflight') > 0) return false;
    var s = document.getElementById('saving'); if (s && /Guardando/i.test(s.textContent || '')) return false;
    return true;
  }
  var esperando = null;
  function esperarMomento() {
    if (esperando) return;
    // Revisa cada 3 s; cuando la persona está en una pantalla de consulta, recarga con la versión nueva.
    esperando = setInterval(function () { if (esSeguro()) { clearInterval(esperando); location.reload(); } }, 3000);
  }

  /* ---------- aviso de versión nueva ---------- */
  var actual = null, ultimaBusqueda = 0, avisada = false;
  function buscarNueva(v) {
    actual = v; ultimaBusqueda = Date.now();
    if (navigator.onLine === false || avisada) return;
    descargar(30000).then(function (n) {
      if (n.v !== actual) { guardar(n); actual = n.v; window.MADAC_ACTUALIZADA = true; avisar(); esperarMomento(); }
    }).catch(function () {});
  }
  // Aviso arriba mientras la persona termina lo que está llenando; en cuanto vuelve a una pantalla de consulta, se actualiza sola.
  function avisar() {
    if (avisada || document.getElementById('madac-nueva')) return;
    avisada = true;
    var s = document.createElement('style');
    s.textContent = '#madac-nueva{position:fixed;left:12px;right:12px;top:calc(10px + env(safe-area-inset-top));z-index:2147483000;' +
      'display:flex;align-items:center;gap:10px;padding:12px 14px;border-radius:14px;background:#1f2124;color:#fff;' +
      'font:500 14px/1.3 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.35);border:1px solid #C9A04A}' +
      '#madac-nueva span{flex:1}#madac-nueva button{border:0;border-radius:10px;padding:9px 12px;font:600 14px system-ui,sans-serif;cursor:pointer}' +
      '#madac-nueva .si{background:#C9A04A;color:#1f2124}#madac-nueva .no{background:transparent;color:#bbb;padding:9px 6px}';
    var d = document.createElement('div'); d.id = 'madac-nueva'; d.setAttribute('role', 'status');
    d.innerHTML = '<span>Hay una versión nueva de MADAC.</span><button type="button" class="no">Después</button>' +
      '<button type="button" class="si">Actualizar</button>';
    d.querySelector('.si').onclick = function () { location.reload(); };
    d.querySelector('.no').onclick = function () { d.remove(); };
    (document.head || document.documentElement).appendChild(s); document.body.appendChild(d);
  }

  function iniciar() {
  var previa = guardada();
  if (previa) {
    // Abre de inmediato con la última versión guardada y busca la nueva para la próxima vez.
    mostrar(previa);
    buscarNueva(previa.v);
    // Si la app queda abierta (en segundo plano) por horas, vuelve a buscar al regresar a ella.
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && Date.now() - ultimaBusqueda > 30 * 60000) buscarNueva(actual);
    });
  } else {
    estado('Preparando MADAC…');
    descargar(45000).then(function (n) { guardar(n); mostrar(n); })
      .catch(function () { estado('Para la primera apertura MADAC necesita internet. Conéctate y vuelve a intentar.', true); });
  }
  }
  // document.write solo reemplaza la página cuando ya terminó de cargar.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(iniciar, 0); });
  else setTimeout(iniciar, 0);
})();
