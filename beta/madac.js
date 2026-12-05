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
  function llamarServidor(fn, args) {
    return fetch(MADAC_EXEC, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ fn: fn, args: args })
    }).then(function (r) {
      if (!r.ok) throw new Error('El servidor respondió ' + r.status);
      return r.json();
    }, function () {
      throw new Error('Sin conexión. Revisa la señal e inténtalo de nuevo.');
    }).then(function (o) {
      if (!o || !o.ok) throw new Error((o && o.e) || 'Error del servidor');
      return o.r;
    });
  }
  // Fase A: algunas lecturas salen de la copia de Firebase en el celular; el resto, del servidor.
  function llamar(fn, args) {
    var F = window.MADAC_FS;
    if (F && F.activo && F.maneja(fn)) {
      return F.llamar(fn, args).then(function (r) { return r != null ? r : llamarServidor(fn, args).then(function (x) { F.despues(fn); return x; }); });
    }
    return llamarServidor(fn, args).then(function (r) { if (F && F.activo) F.despues(fn); return r; });
  }
  if (window.MADAC_FS && window.MADAC_FS.conectar) window.MADAC_FS.conectar(llamarServidor);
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

  function iniciar() {
  var previa = guardada();
  if (previa) {
    // Abre de inmediato con la última versión guardada y busca la nueva para la próxima vez.
    mostrar(previa);
    if (navigator.onLine !== false) {
      descargar(30000).then(function (n) {
        if (n.v !== previa.v) { guardar(n); window.MADAC_ACTUALIZADA = true; }
      }).catch(function () {});
    }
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
