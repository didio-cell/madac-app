/* MADAC · cola sin señal (versión de prueba en /beta) · Fase B, paso 1.
 * Lo que se guarda sin señal queda en el celular (IndexedDB) y se envía solo, en el mismo orden, cuando vuelve la señal.
 * Mientras tanto la app recibe una respuesta provisional y las listas muestran lo pendiente encima de la copia.
 * El servidor sigue siendo el que numera tickets, descuenta inventario y lleva el registro de cambios.
 * Cada envío lleva un número de operación: si la señal se corta antes de recibir la respuesta y se reenvía,
 * el servidor no lo repite (v14.13). Lo creado sin señal lleva un ID propuesto por el celular, por la misma razón. */
(function () {
  'use strict';
  // Escrituras que pueden esperar a la señal (checklists, tickets, insumos y proveedores).
  var ESCRIBE = { crear: 1, guardar: 1, subirFoto: 1, generarTrabajos: 1, crearTrabajo: 1, guardarTrabajo: 1,
    solicitarInsumosTicket: 1, marcarSinInsumos: 1, crearRetiro: 1, cancelarRetiro: 1, guardarSolicitud: 1, crearCorrectivo: 1, subirFotoPr: 1, solicitarConfirmacion: 1 };
  var DIAS_FOTOS = 7;
  var C = window.MADAC_COLA = { items: [], mapa: {}, enviando: false, ultimoError: '' };
  var servidor = null;   // function (fn, args, extra) → Promise; la asigna madac.js
  C.conectar = function (f) { servidor = f; };

  /* ---------- utilidades ---------- */
  function uid(n) { var s = ''; while (s.length < (n || 6)) s += Math.random().toString(36).slice(2); return s.slice(0, n || 6); }
  function nuevoId(pref) { return (pref || '') + Date.now().toString(36) + uid(5); }
  function dos(n) { return ('0' + n).slice(-2); }
  function hoy(d) { d = d || new Date(); return d.getFullYear() + '-' + dos(d.getMonth() + 1) + '-' + dos(d.getDate()); }
  function ahora(d) { d = d || new Date(); return hoy(d) + ' ' + dos(d.getHours()) + ':' + dos(d.getMinutes()); }
  function copia(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function merge(a, b) {   // igual que merge_ del servidor
    for (var k in b) {
      if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object' && !Array.isArray(a[k])) merge(a[k], b[k]);
      else a[k] = b[k];
    }
    return a;
  }
  function global(n) { try { return (0, eval)('typeof ' + n + ' === "undefined" ? undefined : ' + n); } catch (e) { return undefined; } }
  function yo() { var i = global('INFO') || {}; return { nombre: i.nombre || '', usuario: i.usuario || '', gestor: !!i.gestor }; }
  function enLinea() { return navigator.onLine !== false; }
  /** Errores que no son del servidor sino de la señal: la operación se queda en la cola y se reintenta. */
  function transitorio(e) { return /^Sin conexi[oó]n|El servidor respondi[oó] 5\d\d|El servidor respondi[oó] 429|tard[oó] demasiado|candado|Lock wait|too many times/i.test(String((e && e.message) || e)); }
  function huella(pin) { var h = 5381, t = String(pin || ''); for (var i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0; return 'h' + (h >>> 0).toString(36) + '_' + t.length; }

  /* ---------- IndexedDB: ops (la cola), fotos (las tomadas sin señal) y kv (varios) ---------- */
  var dbp = new Promise(function (ok, no) {
    if (!window.indexedDB) return no(new Error('sin IndexedDB'));
    var r = indexedDB.open('madac_cola', 1);
    r.onupgradeneeded = function () {
      var d = r.result;
      if (!d.objectStoreNames.contains('ops')) d.createObjectStore('ops', { keyPath: 'seq', autoIncrement: true });
      if (!d.objectStoreNames.contains('fotos')) d.createObjectStore('fotos', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv', { keyPath: 'k' });
    };
    r.onsuccess = function () { ok(r.result); };
    r.onerror = function () { no(r.error); };
  });
  function tx(store, modo, f) {
    return dbp.then(function (d) {
      return new Promise(function (ok, no) {
        var t = d.transaction(store, modo), s = t.objectStore(store), out;
        var r = f(s); if (r) r.onsuccess = function () { out = r.result; };
        t.oncomplete = function () { ok(out); }; t.onerror = function () { no(t.error); }; t.onabort = function () { no(t.error); };
      });
    });
  }
  function todos(store) { return tx(store, 'readonly', function (s) { return s.getAll(); }); }
  function poner(store, v) { return tx(store, 'readwrite', function (s) { return s.put(v); }); }
  function quitar(store, k) { return tx(store, 'readwrite', function (s) { return s.delete(k); }); }
  function leerUno(store, k) { return tx(store, 'readonly', function (s) { return s.get(k); }); }
  function kv(k, v) { return arguments.length > 1 ? poner('kv', { k: k, v: v }) : leerUno('kv', k).then(function (x) { return x ? x.v : undefined; }); }

  var listo = dbp.then(function () { return Promise.all([todos('ops'), kv('mapa')]); }).then(function (r) {
    C.items = (r[0] || []).sort(function (a, b) { return a.seq - b.seq; });
    C.mapa = r[1] || {};
    limpiarFotos();
  }).catch(function (e) { C.sinCola = String(e && e.message || e); });

  function limpiarFotos() {
    var lim = Date.now() - DIAS_FOTOS * 86400000, usadas = {};
    C.items.forEach(function (it) { JSON.stringify(it.args).replace(/"(lf[a-z0-9]+)"/g, function (_, x) { usadas[x] = 1; }); });
    todos('fotos').then(function (a) { (a || []).forEach(function (f) { if (f.t < lim && !usadas[f.id]) quitar('fotos', f.id); }); }).catch(function () {});
  }

  /* ---------- lo que la app ya leyó (para armar respuestas provisionales) ---------- */
  var VISTO = { tk: { om: {}, al: {} }, insp: { om: {}, al: {} }, ret: {}, ins: {}, st: { aa: {}, ee: {} }, eq: { aa: {}, ee: {} } };
  function porId(dic, a) { (a || []).forEach(function (x) { if (x && x.id) dic[x.id] = x; }); }

  /* ---------- respuestas provisionales (misma forma que el servidor) ---------- */
  function ticketBase(mod, id) {
    var p = provisionalDe('crearTrabajo', mod, id);
    return copia(p || VISTO.tk[mod][id] || { id: id });
  }
  function provisionalDe(fn, mod, id) {   // lo creado sin señal que todavía no llega
    for (var i = 0; i < C.items.length; i++) { var it = C.items[i]; if (it.fn === fn && it.prov && it.prov.id === id && (mod == null || it.args[1] === mod)) return it.prov; }
    return null;
  }
  function aplicarTicket(o, fn, args) {
    if (fn === 'guardarTrabajo') {
      var c = args[3] || {}, antes = o.estado;
      Object.keys(c).forEach(function (k) { if (['id', 'creado', 'ticket', 'origen', 'clave', 'cerradoPor', 'insumos', 'retiro', 'canal', 'solicitante', 'contacto',
        'confEstado', 'confSolicitud', 'confRespuesta', 'confDetalle'].indexOf(k) < 0) o[k] = c[k]; });
      if (o.estado === 'Completado' && antes !== 'Completado') { o.fechaCompletado = o.fechaCompletado || hoy(); o.horaCierre = o.horaCierre || ahora(); o.cerradoPor = yo().nombre; }
      if (o.estado !== 'Completado' && antes === 'Completado') { o.fechaCompletado = ''; o.horaCierre = ''; o.cerradoPor = ''; }
      o.actualizado = ahora();
    } else if (fn === 'solicitarInsumosTicket') { o.insumos = 'Sí'; o.actualizado = ahora(); }
    else if (fn === 'solicitarConfirmacion') {
      if (o.estado !== 'Completado' && ['Solicitada', 'Conforme', 'Sin respuesta'].indexOf(o.confEstado) < 0) {
        var nota = String(args[3] || '').trim();
        o.confEstado = 'Solicitada'; o.confSolicitud = ahora() + ' · ' + (yo().nombre || '') + (nota ? ' · ' + nota : ''); o.confRespuesta = ''; o.confDetalle = '';
        if (o.estado === 'Pendiente') o.estado = 'En proceso';
        o.actualizado = ahora();
      }
    }
    else if (fn === 'marcarSinInsumos') { if (!o.insumos) o.insumos = 'No'; }
    return o;
  }
  function retiroProv(id, d, ticketRel) {
    var items = (d.items || []).filter(function (x) { return +x.cant > 0; }).map(function (x) {
      var i = VISTO.ins[x.id] || {};
      return { id: x.id, codigo: i.codigo || '', producto: i.producto || 'Insumo', unidad: i.unidad || '', cant: +x.cant, cantAprobada: '' };
    });
    return { id: id, ticket: 'por enviar', estado: 'Pendiente', solicitante: d.solicitante || yo().nombre, usuario: yo().usuario, fecha: ahora(),
      destino: String(d.destino || '').trim(), componente: d.componente || '', ticketRel: ticketRel || d.ticketRel || '', items: items,
      resumen: items.map(function (x) { return x.producto + ': ' + x.cant + ' ' + x.unidad; }).join('; '), resueltoPor: '', fechaRes: '',
      comentario: '', actualizado: ahora(), sinEnviar: true };
  }
  function stBase(sis, id) { var p = provisionalDe('crearCorrectivo', sis, id); return copia(p || VISTO.st[sis][id] || { id: id, tareas: {}, lecturas: {} }); }
  function aplicarST(o, c) {
    var antes = o.estado; c = c || {};
    Object.keys(c).forEach(function (k) {
      if (['id', 'ticket', 'tipo', 'mes', 'equipoId', 'creado', 'origen'].indexOf(k) >= 0) return;
      if ((k === 'tareas' || k === 'lecturas') && c[k] && typeof c[k] === 'object') o[k] = merge(o[k] || {}, c[k]); else o[k] = c[k];
    });
    if (o.estado === 'Completada' && antes !== 'Completada' && !c.horaCierre) o.horaCierre = ahora();
    if (o.estado !== 'Completada' && antes === 'Completada') o.horaCierre = '';
    o.actualizado = ahora();
    return o;
  }
  var PROV = {
    crear: function (a) {
      var x = a[2] || {}, n = Date.now();
      return { id: x.id, plantilla: x.plantilla || '', checklist: x.checklist || '', propiedad: '', componente: x.componente || '',
        ubicacion: x.ubicacion || '', tipo: x.tipo || '', nivel: x.nivel || '', tipoRecorrido: x.tipoRecorrido || '', areas: x.areas || [],
        realizadoPor: yo().nombre || x.realizadoPor || '', fecha: hoy(), horaApertura: ahora(), horaCierre: '', notas: '', estado: 'abierta',
        items: {}, extra: {}, resumen: x.resumen || {}, creado: n, actualizado: n, sinEnviar: true };
    },
    guardar: function (a) {
      var c = a[3] || {}, e = c.estado || 'abierta';
      return { actualizado: Date.now(), horaCierre: e === 'cerrada' ? ahora() : '', estado: e };
    },
    subirFoto: function (a, it) { return it.foto; },
    subirFotoPr: function (a, it) { return it.foto; },
    generarTrabajos: function (a) {
      var n = (a[3] || []).length, t = []; for (var i = 0; i < n; i++) t.push('…');
      return { creados: n, total: n, tickets: t, sinEnviar: true };
    },
    crearTrabajo: function (a) {
      var t = a[2] || {};
      if (!String(t.trabajo || '').trim()) throw new Error('Escribe un título.');
      if (!String(t.responsable || '').trim()) throw new Error('Asigna un responsable antes de guardar.');
      if (t.insumos !== 'Sí' && t.insumos !== 'No') throw new Error('Indica si el trabajo requiere insumos.');
      var o = {}; ['id', 'estado', 'prioridad', 'trabajo', 'detalle', 'checklist', 'ubicacion', 'accion', 'responsable', 'fechaCompromiso',
        'fechaCompletado', 'comentarios', 'origen', 'clave', 'fotosHallazgo', 'fotosCierre', 'creado', 'actualizado', 'tipo', 'categoria',
        'reportadoPor', 'ticket', 'componente', 'horaApertura', 'horaCierre', 'cerradoPor', 'insumos', 'retiro', 'canal', 'solicitante',
        'contacto', 'ejecutor'].forEach(function (k) { o[k] = t[k] != null ? t[k] : ''; });
      o.estado = 'Pendiente'; if (!o.prioridad) o.prioridad = 'Requiere atención'; if (!o.tipo) o.tipo = 'Hallazgo';
      o.fotosHallazgo = t.fotosHallazgo || []; o.fotosCierre = []; o.reportadoPor = yo().nombre || o.reportadoPor;
      o.creado = ahora(); o.actualizado = o.creado; o.horaApertura = o.creado; o.ticket = ''; o.sinEnviar = true;
      if (t.insumos === 'Sí') o.retiroInfo = retiroProv(nuevoId('r'), { destino: t.trabajo, componente: t.componente, items: t.items });
      return o;
    },
    guardarTrabajo: function (a) {
      var o = ticketBase(a[1], a[2]), c = a[3] || {};
      // v14.14: un ticket de Helpdesk se cierra solo con la confirmación del cliente (igual que el servidor)
      if (o.canal === 'Helpdesk' && c.estado === 'Completado' && o.estado !== 'Completado' && ['Conforme', 'Sin respuesta'].indexOf(o.confEstado) < 0 && !yo().gestor)
        throw new Error('Antes de cerrar, solicita a Helpdesk que confirme con el cliente.');
      return aplicarTicket(o, 'guardarTrabajo', a);
    },
    solicitarInsumosTicket: function (a) {
      var o = aplicarTicket(ticketBase(a[1], a[2]), 'solicitarInsumosTicket', a);
      o.retiroInfo = retiroProv(nuevoId('r'), { destino: (o.ticket ? o.ticket + ' · ' : '') + (o.trabajo || 'Actividad'), componente: o.componente, items: a[3] }, o.ticket);
      return o;
    },
    solicitarConfirmacion: function (a) {
      var o = ticketBase(a[1], a[2]);
      if (o.canal && o.canal !== 'Helpdesk') throw new Error('Solo los tickets que llegaron por Helpdesk llevan confirmación del cliente.');
      if (o.estado === 'Completado') throw new Error('Este ticket ya está cerrado.');
      return aplicarTicket(o, 'solicitarConfirmacion', a);
    },
    marcarSinInsumos: function (a) { var o = aplicarTicket(ticketBase(a[1], a[2]), 'marcarSinInsumos', a); return { insumos: o.insumos, retiro: o.retiro || '' }; },
    crearRetiro: function (a) { var d = a[1] || {}; if (!String(d.destino || '').trim()) throw new Error('Indica para qué se usarán los insumos.'); return retiroProv(d.id, d); },
    cancelarRetiro: function (a) {
      var o = copia(provisionalDe('crearRetiro', null, a[1]) || VISTO.ret[a[1]] || { id: a[1] });
      if (o.estado && o.estado !== 'Pendiente') throw new Error('Solo se pueden cancelar solicitudes pendientes.');
      o.estado = 'Cancelada'; o.resueltoPor = yo().nombre; o.fechaRes = ahora(); o.actualizado = ahora(); return o;
    },
    guardarSolicitud: function (a) { return aplicarST(stBase(a[1], a[2]), a[3]); },
    crearCorrectivo: function (a) {
      var d = a[2] || {}; if (!String(d.descripcion || '').trim()) throw new Error('Describe el trabajo correctivo.');
      var e = VISTO.eq[a[1]][d.equipoId] || {}, m = hoy().slice(0, 7);
      return { id: d.id, ticket: 'por enviar', tipo: 'Correctivo', mes: m, equipoId: d.equipoId || '', codigo: e.codigo || '', equipo: e.nombre || d.equipo || 'Sin equipo asociado',
        tipoEquipo: e.tipoEquipo || '', componente: e.componente || d.componente || '', ubicacion: e.ubicacion || d.ubicacion || '', estado: 'Pendiente',
        prioridad: d.prioridad || 'Requiere atención', tecnico: d.tecnico || '', fechaLimite: d.fechaLimite || '', horaApertura: ahora(), horaCierre: '',
        tareas: {}, lecturas: {}, observaciones: '', descripcion: d.descripcion, fotosAntes: d.fotosAntes || [], fotosDespues: [], origen: d.origen || '',
        creado: ahora(), actualizado: ahora(), planTareas: [], sinEnviar: true };
    }
  };

  /* ---------- preparar: IDs del celular y fotos guardadas aparte ---------- */
  function preparar(fn, args) {
    var a = copia(args), it = { op: nuevoId('o') + uid(6), fn: fn, args: a, hora: Date.now(), estado: 'pendiente', intentos: 0 };
    if (fn === 'crear') { a[2] = a[2] || {}; if (!a[2].id) a[2].id = nuevoId(''); }
    if (fn === 'crearTrabajo') { a[2] = a[2] || {}; if (!a[2].id) a[2].id = nuevoId('t'); }
    if (fn === 'crearRetiro') { a[1] = a[1] || {}; if (!a[1].id) a[1].id = nuevoId('r'); }
    if (fn === 'crearCorrectivo') { a[2] = a[2] || {}; if (!a[2].id) a[2].id = nuevoId('s'); }
    if (fn === 'subirFoto' || fn === 'subirFotoPr') { it.foto = nuevoId('lf'); it.b64 = a[3]; a[3] = { __foto: it.foto }; }
    return it;
  }
  /** Los argumentos tal como van al servidor: fotos de vuelta en su lugar y fotos ya subidas con su ID real. */
  function argsReales(it) {
    var a = copia(it.args);
    function cambia(v) {
      if (typeof v === 'string') return Object.prototype.hasOwnProperty.call(C.mapa, v) ? C.mapa[v] : v;
      if (Array.isArray(v)) return v.map(cambia).filter(function (x) { return x !== ''; });
      if (v && typeof v === 'object') { for (var k in v) v[k] = cambia(v[k]); }
      return v;
    }
    a = cambia(a);
    if (it.foto) {
      // 10 dic: con señal la foto se envía directo y todavía no está guardada en el celular (solo se guarda si va a la cola)
      if (it.b64) { a[3] = it.b64; return Promise.resolve(a); }
      return leerUno('fotos', it.foto).then(function (f) {
        if (!f) throw new Error('La foto ya no está en el celular.');
        a[3] = f.b64; return a;
      });
    }
    return Promise.resolve(a);
  }

  /* ---------- envío ---------- */
  function enviar(it, diferido) {
    return argsReales(it).then(function (a) { return servidor(it.fn, a, { op: it.op, hora: it.hora, diferido: !!diferido }); });
  }
  var CREA = { crear: 2, crearTrabajo: 2, crearRetiro: 1, crearCorrectivo: 2 };   // posición de los datos en los argumentos
  function alEnviar(it, r) {   // lo que queda después de que el servidor aceptó una operación
    if (it.foto) { C.mapa[it.foto] = r; kv('mapa', C.mapa); }
    // si el servidor creó el registro con otro ID, lo que sigue en la cola se envía con el ID del servidor
    var p = CREA[it.fn], idc = p != null && it.args[p] && it.args[p].id;
    if (idc && r && r.id && r.id !== idc) { C.mapa[idc] = r.id; kv('mapa', C.mapa); }
    if (window.MADAC_FS && window.MADAC_FS.activo) window.MADAC_FS.despues(it.fn, it.args);
  }
  function guardarFoto(it) { return poner('fotos', { id: it.foto, b64: it.b64, t: Date.now() }).then(function () { delete it.b64; }); }
  function encolar(it) {
    var p = it.foto ? guardarFoto(it) : Promise.resolve();
    return p.then(function () { return poner('ops', it); }).then(function (seq) { it.seq = seq; C.items.push(it); pintar(); });
  }

  C.esEscritura = function (fn) { return !!ESCRIBE[fn]; };
  /** Toda escritura de la lista pasa por aquí. Con señal y sin nada en cola: se envía como siempre. */
  C.escribir = function (fn, args) {
    return listo.then(function () {
      if (C.sinCola) return servidor(fn, args);
      var it = preparar(fn, args);
      var hayCola = C.items.some(function (x) { return x.estado === 'pendiente'; });
      if (!hayCola && enLinea()) {
        return enviar(it, false).then(function (r) { alEnviar(it, r); return r; }, function (e) {
          if (!transitorio(e)) throw e;
          return conProvisional(it);
        });
      }
      return conProvisional(it);
    });
  };
  function conProvisional(it) {
    var r = PROV[it.fn](copia(it.args), it);   // valida igual que el servidor lo básico; si falla, no se guarda nada
    if (r && typeof r === 'object' && /^(crear|crearTrabajo|crearRetiro|crearCorrectivo)$/.test(it.fn)) it.prov = copia(r);
    return encolar(it).then(function () { programar(500); return r; });
  }

  /** Envía la cola en orden. Si no hay señal, para y reintenta luego. Si el servidor rechaza algo, lo deja marcado con el error. */
  function procesar() {
    if (C.enviando || !servidor) return Promise.resolve();
    var it = C.items.filter(function (x) { return x.estado === 'pendiente'; })[0];
    if (!it) { pintar(); return Promise.resolve(); }
    if (!enLinea()) { pintar(); return Promise.resolve(); }
    C.enviando = true; pintar();
    it.intentos++;
    return enviar(it, true).then(function (r) {
      alEnviar(it, r);
      return quitar('ops', it.seq).then(function () { C.items.splice(C.items.indexOf(it), 1); if (it.fn === 'cerrarSesion') C.limpiarSalida(); });
    }, function (e) {
      if (transitorio(e)) { poner('ops', it); C.ultimoError = String(e.message || e); throw e; }
      if (it.fn === 'cerrarSesion') return quitar('ops', it.seq).then(function () { C.items.splice(C.items.indexOf(it), 1); C.limpiarSalida(); });
      it.estado = 'error'; it.error = String(e.message || e);
      if (it.foto) { C.mapa[it.foto] = ''; kv('mapa', C.mapa); }   // la foto no subió: se quita de lo que sigue
      return poner('ops', it);
    }).then(function () { C.enviando = false; C.fallos = 0; pintar(); return procesar(); }, function () {
      // sin señal: reintenta a los 3 s, 6 s, 12 s… hasta cada minuto
      C.enviando = false; C.fallos = (C.fallos || 0) + 1; pintar(); programar(Math.min(60000, 3000 * Math.pow(2, C.fallos - 1)));
    });
  }
  var timer = null;
  function programar(ms) { clearTimeout(timer); timer = setTimeout(function () { listo.then(procesar); }, ms); }
  window.addEventListener('online', function () { programar(1500); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) programar(1500); });
  setInterval(function () { if (C.items.length) programar(10); }, 30000);
  listo.then(function () { programar(3000); });

  /* ---------- lecturas: lo pendiente encima de lo que llega ---------- */
  function pendientes(fn) { return C.items.filter(function (x) { return x.fn === fn && x.estado === 'pendiente'; }); }
  function soloLocal(id) { return !!id && C.items.some(function (x) { return x.estado === 'pendiente' && x.prov && x.prov.id === id; }); }
  /** Antes de ir a la copia o al servidor. Devuelve undefined si no aplica. */
  C.antes = function (fn, args) {
    return listo.then(function () {
      if (fn === 'verFoto' && /^lf/.test(String(args[1] || ''))) {
        var real = C.mapa[args[1]];
        return leerUno('fotos', args[1]).then(function (f) {
          if (f) return 'data:image/jpeg;base64,' + f.b64;
          return real ? undefined : null;
        });
      }
      if (fn === 'obtener' && soloLocal(args[2])) return C.encima('obtener', args, null);
      if (fn === 'ping' && !enLinea()) return true;
      if (fn === 'entrar' && !enLinea()) return kv('entrar_' + huella(args[0]));
      return undefined;
    });
  };
  /** Después de leer (de la copia o del servidor): guarda lo visto y agrega lo pendiente. */
  C.encima = function (fn, args, r) {
    try {
      var mod = args[1];
      if (fn === 'entrar' && r) { kv('entrar_' + huella(args[0]), r); return r; }
      if (fn === 'listarTrabajos' && Array.isArray(r) && VISTO.tk[mod]) {
        porId(VISTO.tk[mod], r);
        var ids = {}; r.forEach(function (x) { ids[x.id] = x; });
        C.items.forEach(function (it) {
          if (it.estado !== 'pendiente' || it.args[1] !== mod) return;
          if (it.fn === 'crearTrabajo' && it.prov && !ids[it.prov.id]) { var n = copia(it.prov); delete n.retiroInfo; r.unshift(n); ids[n.id] = n; }
          else if (/^(guardarTrabajo|solicitarInsumosTicket|marcarSinInsumos|solicitarConfirmacion)$/.test(it.fn) && ids[it.args[2]]) aplicarTicket(ids[it.args[2]], it.fn, it.args);
        });
      }
      if (fn === 'listar' && Array.isArray(r) && VISTO.insp[mod]) {
        porId(VISTO.insp[mod], r);
        var ix = {}; r.forEach(function (x) { ix[x.id] = x; });
        C.items.forEach(function (it) {
          if (it.estado !== 'pendiente' || it.args[1] !== mod) return;
          if (it.fn === 'crear' && it.prov && !ix[it.prov.id]) { var n = copia(it.prov); r.unshift(n); ix[n.id] = n; }
          else if (it.fn === 'guardar' && ix[it.args[2]]) {
            var c = it.args[3] || {}, d = ix[it.args[2]];
            ['estado', 'resumen', 'componente', 'ubicacion', 'tipo', 'nivel', 'fecha', 'horaApertura', 'horaCierre'].forEach(function (k) { if (k in c) d[k] = c[k]; });
            if (c.estado === 'cerrada' && !d.horaCierre) d.horaCierre = ahora();
          }
        });
      }
      if (fn === 'obtener') {
        var id = String(args[2] || ''), d2 = r ? copia(r) : null;
        C.items.forEach(function (it) {
          if (it.estado !== 'pendiente' || it.args[1] !== mod) return;
          if (it.fn === 'crear' && it.prov && it.prov.id === id && !d2) d2 = copia(it.prov);
          else if (it.fn === 'guardar' && it.args[2] === id && d2) {
            var c = copia(it.args[3] || {}), antes = d2.estado;
            ['id', 'creado', 'plantilla', 'areas', 'propiedad'].forEach(function (k) { delete c[k]; });
            merge(d2, c);
            if (d2.estado === 'cerrada' && antes !== 'cerrada' && !d2.horaCierre) d2.horaCierre = ahora();
            d2.actualizado = Date.now();
          }
        });
        return d2;
      }
      if (fn === 'listarInsumos' && Array.isArray(r)) porId(VISTO.ins, r);
      if (fn === 'listarInventario' && Array.isArray(r) && VISTO.eq[mod]) porId(VISTO.eq[mod], r);
      if (fn === 'listarRetiros' && Array.isArray(r)) {
        porId(VISTO.ret, r);
        var ir = {}; r.forEach(function (x) { ir[x.id] = x; });
        C.items.forEach(function (it) {
          if (it.estado !== 'pendiente') return;
          if (it.fn === 'crearRetiro' && it.prov && !ir[it.prov.id]) { r.push(copia(it.prov)); ir[it.prov.id] = 1; }
          if (it.fn === 'cancelarRetiro' && ir[it.args[1]] && typeof ir[it.args[1]] === 'object') ir[it.args[1]].estado = 'Cancelada';
        });
      }
      if (fn === 'listarSolicitudes' && Array.isArray(r) && VISTO.st[mod]) {
        porId(VISTO.st[mod], r);
        var is = {}; r.forEach(function (x) { is[x.id] = x; });
        C.items.forEach(function (it) {
          if (it.estado !== 'pendiente' || it.args[1] !== mod) return;
          if (it.fn === 'crearCorrectivo' && it.prov && !is[it.prov.id]) { var n = copia(it.prov); r.push(n); is[n.id] = n; }
          else if (it.fn === 'guardarSolicitud' && is[it.args[2]]) aplicarST(is[it.args[2]], it.args[3]);
        });
      }
    } catch (e) { C.ultimoError = 'encima: ' + e.message; }
    return r;
  };
  /** Seguridad (8 dic): al cerrar sesión se borran del celular las fotos ya enviadas y los datos de inicio de sesión guardados
   *  para entrar sin señal. Lo que sigue pendiente en la cola se conserva hasta enviarse. */
  C.limpiarSalida = function () {
    return listo.then(function () {
      var usadas = {};
      C.items.forEach(function (it) { if (it.foto) usadas[it.foto] = 1; JSON.stringify(it.args).replace(/"(lf[a-z0-9]+)"/g, function (_, x) { usadas[x] = 1; }); });
      return Promise.all([todos('fotos'), todos('kv')]).then(function (r) {
        (r[0] || []).forEach(function (f) { if (!usadas[f.id]) quitar('fotos', f.id); });
        (r[1] || []).forEach(function (x) { if (/^entrar_/.test(x.k)) quitar('kv', x.k); });
        if (!C.items.length) { C.mapa = {}; kv('mapa', {}); }
      });
    }).catch(function () {});
  };
  /** Cerrar sesión con cambios sin enviar: se intenta enviar primero; si no hay señal, se avisa. */
  C.antesDeSalir = function () {
    return listo.then(procesar).then(function () {
      return C.items.filter(function (x) { return x.estado === 'pendiente'; }).length;
    });
  };
  /** Cerrar sesión con cambios sin enviar: la sesión se cierra en el servidor después de enviarlos (va al final de la cola). */
  C.salirDespues = function (args) {
    var it = { op: nuevoId('o') + uid(6), fn: 'cerrarSesion', args: copia(args), hora: Date.now(), estado: 'pendiente', intentos: 0 };
    return encolar(it).then(function () { programar(500); return true; });
  };

  /* ---------- aviso en pantalla ---------- */
  // Aviso pequeño arriba, bajo el encabezado, para no tapar botones; se esconde con ventanas abiertas o mensajes en pantalla.
  var CSS = '#mc-cola{position:fixed;left:50%;transform:translateX(-50%);top:calc(env(safe-area-inset-top) + 58px);z-index:9000;display:flex;align-items:center;gap:6px;' +
    'background:rgba(22,22,26,.92);color:#F4F2EC;border:1px solid #C9A04A;border-radius:14px;padding:4px 10px;font:600 11px system-ui,-apple-system,Segoe UI,Roboto,sans-serif;' +
    'box-shadow:0 2px 8px rgba(0,0,0,.2);max-width:70%;white-space:nowrap}#mc-cola i{width:6px;height:6px;border-radius:50%;background:#C9A04A;flex:none}' +
    '#mc-cola.oculto{display:none}' +
    '#mc-cola.err{border-color:#D9534F}#mc-cola.err i{background:#D9534F}#mc-cola.off i{background:#9A968C}' +
    '#mc-cola-p{position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.5);display:flex;align-items:flex-end;justify-content:center}' +
    '#mc-cola-p .b{background:#F4F2EC;color:#17181A;width:100%;max-width:560px;max-height:80vh;overflow:auto;border-radius:18px 18px 0 0;padding:18px 18px 28px;font:14px system-ui,-apple-system,Segoe UI,Roboto,sans-serif}' +
    '#mc-cola-p h3{margin:0 0 4px;font-size:18px}#mc-cola-p li{margin:10px 0;padding:10px;background:#fff;border-radius:10px;list-style:none}' +
    '#mc-cola-p ul{padding:0;margin:10px 0}#mc-cola-p small{color:#6A6862;display:block;margin-top:2px}#mc-cola-p .e{color:#B3261E}' +
    '#mc-cola-p button{border:0;border-radius:10px;padding:10px 14px;font-weight:700;margin:6px 6px 0 0}#mc-cola-p .p{background:#16161A;color:#F4F2EC}#mc-cola-p .s{background:#E6E1D6;color:#17181A}';
  var NOMBRES = { crear: 'Nueva inspección o recorrido', guardar: 'Cambio en una inspección', subirFoto: 'Foto', subirFotoPr: 'Foto de proveedor',
    generarTrabajos: 'Tickets desde hallazgos', crearTrabajo: 'Nuevo ticket', guardarTrabajo: 'Cambio en un ticket', solicitarInsumosTicket: 'Insumos para un ticket', solicitarConfirmacion: 'Confirmación a Helpdesk',
    marcarSinInsumos: 'Ticket sin insumos', crearRetiro: 'Solicitud de retiro', cancelarRetiro: 'Cancelación de retiro', guardarSolicitud: 'Mantenimiento de un equipo',
    crearCorrectivo: 'Correctivo', cerrarSesion: 'Cierre de sesión' };
  function describir(it) {
    var a = it.args, t = '';
    if (it.fn === 'crearTrabajo' || it.fn === 'crear') t = (a[2] && (a[2].trabajo || a[2].checklist)) || '';
    if (it.fn === 'guardarTrabajo') { var o = VISTO.tk[a[1]] && VISTO.tk[a[1]][a[2]]; t = o ? (o.ticket ? o.ticket + ' · ' : '') + (o.trabajo || '') : ''; }
    if (it.fn === 'crearRetiro') t = (a[1] && a[1].destino) || '';
    return (NOMBRES[it.fn] || it.fn) + (t ? ' · ' + String(t).slice(0, 60) : '');
  }
  function pintar() {
    if (!document.body) return;
    if (!document.getElementById('mc-cola-css')) { var s = document.createElement('style'); s.id = 'mc-cola-css'; s.textContent = CSS; document.head.appendChild(s); }
    var b = document.getElementById('mc-cola');
    var pend = C.items.filter(function (x) { return x.estado === 'pendiente'; }).length, err = C.items.length - pend;
    if (!pend && !err) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement('button'); b.id = 'mc-cola'; b.type = 'button'; b.onclick = panel; document.body.appendChild(b); }
    var off = !enLinea(), m = document.getElementById('modal'), t = document.getElementById('toast');
    var tapa = (m && !m.hidden) || (t && !t.hidden) || !!document.getElementById('mc-cola-p');
    b.className = (err ? 'err' : off ? 'off' : '') + (tapa && !err ? ' oculto' : '');
    var txt = '<i></i>' + (err ? err + ' sin enviar · Ver' : (off ? 'Sin señal · ' : C.enviando ? 'Enviando · ' : 'Por enviar · ') + pend);
    if (b.innerHTML !== txt) b.innerHTML = txt;
  }
  function esc(t) { return String(t == null ? '' : t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function panel() {
    var v = document.getElementById('mc-cola-p'); if (v) v.remove();
    v = document.createElement('div'); v.id = 'mc-cola-p';
    var li = C.items.map(function (it) {
      return '<li><b>' + esc(describir(it)) + '</b><small>' + esc(ahora(new Date(it.hora))) + (it.estado === 'error' ? '' : ' · por enviar') + '</small>' +
        (it.estado === 'error' ? '<small class="e">No se pudo enviar: ' + esc(it.error) + '</small><button class="s" data-q="' + it.seq + '">Descartar</button>' : '') + '</li>';
    }).join('');
    v.innerHTML = '<div class="b"><h3>Cambios guardados en este celular</h3><small>Se envían solos, en orden, cuando hay señal. No cierres sesión hasta que se envíen.</small>' +
      '<ul>' + li + '</ul><button class="p" id="mc-cola-r">Enviar ahora</button><button class="s" id="mc-cola-x">Cerrar</button></div>';
    document.body.appendChild(v);
    v.onclick = function (e) {
      var t = e.target;
      if (t === v || t.id === 'mc-cola-x') { v.remove(); return; }
      if (t.id === 'mc-cola-r') { C.items.forEach(function (x) { if (x.estado === 'error') { x.estado = 'pendiente'; poner('ops', x); } }); v.remove(); programar(10); return; }
      if (t.dataset && t.dataset.q) {
        var seq = +t.dataset.q, it = C.items.filter(function (x) { return x.seq === seq; })[0];
        if (it && (t.dataset.ok || confirmar(t))) { quitar('ops', seq); C.items.splice(C.items.indexOf(it), 1); v.remove(); pintar(); if (C.items.length) panel(); }
      }
    };
  }
  function confirmar(btn) { btn.dataset.ok = '1'; btn.textContent = 'Toca otra vez para descartar'; return false; }
  setInterval(pintar, 600);
  window.addEventListener('offline', pintar);
})();
