/* MADAC · capa de datos con Firebase (versión de prueba en /beta).
 * Fase A: las hojas siguen siendo la fuente oficial; el servidor copia cada cambio a Firestore cada minuto.
 * Aquí las LECTURAS de tickets, inspecciones, recorridos, Proveedores, Insumos y Clientes salen de la copia en el celular (Firestore con caché persistente),
 * trayendo del servidor solo lo que cambió (_sync). Las ESCRITURAS siguen yendo al servidor como hoy.
 * Si algo falla, se usa el camino de siempre (servidor). */
(function () {
  'use strict';
  var PROP = 'soho';
  var CFG = { apiKey: 'AIzaSyBoE2jEpV-JexJR1us8tshb2paH1iGgUzc', authDomain: 'madac-app.firebaseapp.com', projectId: 'madac-app',
    storageBucket: 'madac-app.firebasestorage.app', messagingSenderId: '996326198385', appId: '1:996326198385:web:751d1b7f2ce21c38ae1fd0' };
  var TK = ['id', 'estado', 'prioridad', 'trabajo', 'detalle', 'checklist', 'ubicacion', 'accion', 'responsable', 'fechaCompromiso',
    'fechaCompletado', 'comentarios', 'origen', 'clave', 'fotosHallazgo', 'fotosCierre', 'creado', 'actualizado', 'tipo', 'categoria',
    'reportadoPor', 'ticket', 'componente', 'horaApertura', 'horaCierre', 'cerradoPor', 'insumos', 'retiro', 'canal', 'solicitante',
    'contacto', 'ejecutor'];
  var HD_CAMPOS = ['id', 'ticket', 'estado', 'prioridad', 'trabajo', 'detalle', 'categoria', 'componente', 'ubicacion', 'responsable',
    'fechaCompromiso', 'fechaCompletado', 'horaApertura', 'horaCierre', 'comentarios', 'cerradoPor', 'reportadoPor', 'solicitante',
    'contacto', 'fotosHallazgo', 'fotosCierre', 'creado', 'actualizado'];
  // Operaciones que solo leen (no ensucian la copia local).
  var SOLO_LEE = /^(listar|obtener|ping|verFoto|infoIA|tokenFirebase|preguntarIA)/;
  // Solo cerrar sesión borra la copia. 'entrar' (abrir la app) no; otra sesión en el celular se detecta con la huella (entrar()).
  var SESION = /^(cerrarSesion)$/;
  var SUCIO = 'madac_fs_sucio', ESPERA_SYNC = 3500, MARGEN_SUCIO = 90000;
  var DUENO = 'madac_fs_dueno';   // huella de la sesión de la app a la que pertenece la copia de este celular

  var F = window.MADAC_FS = { activo: false, stats: { cache: 0, servidor: 0, sync: 0, errores: [] } };
  if (!window.firebase) return;
  var app = firebase.initializeApp(CFG), auth = firebase.auth(), db = firebase.firestore(app);
  var persistente = false;
  var listoPersist = db.enablePersistence({ synchronizeTabs: true }).then(function () { persistente = true; }, function (e) {
    F.stats.errores.push('persistencia: ' + (e && e.code)); });
  F.activo = true;

  var servidor = null;                       // lo asigna madac.js: function (fn, args) → Promise
  F.conectar = function (fnServidor) { servidor = fnServidor; };
  function sucio() { try { return +(localStorage.getItem(SUCIO) || 0) > Date.now(); } catch (e) { return false; } }
  function marcarSucio() { try { localStorage.setItem(SUCIO, String(Date.now() + MARGEN_SUCIO)); } catch (e) {} }
  function conTiempo(p, ms) { return Promise.race([p, new Promise(function (_, no) { setTimeout(function () { no(new Error('tiempo')); }, ms); })]); }

  /* ---------- sesión de Firebase ---------- */
  // H5: la copia del celular pertenece a UNA sesión de la app. Si entra otra persona (o la misma con otra sesión),
  // o alguien cierra sesión, se borra la copia completa (caché de Firestore y marcas en localStorage) antes de seguir.
  var entrando = null, borrando = null;
  function huella(pin) {   // no se guarda la sesión tal cual, solo una huella
    var h = 5381, t = String(pin || ''); for (var i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0;
    return 'h' + (h >>> 0).toString(36) + '_' + t.length;
  }
  function dueno() { try { return localStorage.getItem(DUENO) || ''; } catch (e) { return ''; } }
  function borrarMarcas() {
    try {
      var k = [], i;
      for (i = 0; i < localStorage.length; i++) if (/^madac_fs_/.test(localStorage.key(i))) k.push(localStorage.key(i));
      k.forEach(function (x) { localStorage.removeItem(x); });
    } catch (e) {}
  }
  /** Cierra la sesión de Firebase y borra la copia del celular. Después de esto la página sigue solo con el servidor. */
  function borrarCopia(motivo) {
    if (borrando) return borrando;
    entrando = null; F.activo = false; F.stats.borrada = motivo || 'salir';
    borrarMarcas();
    borrando = auth.signOut().catch(function () {})
      .then(function () { return db.terminate(); })
      .then(function () { return db.clearPersistence(); })
      .catch(function (e) { F.stats.errores.push('borrar copia: ' + (e && (e.code || e.message))); });
    return borrando;
  }
  function usuarioActual() {
    return new Promise(function (ok) { var u = auth.onAuthStateChanged(function (x) { u(); ok(x); }); });
  }
  function entrar(pin) {
    if (entrando) return entrando;
    var mia = huella(pin);
    entrando = listoPersist.then(usuarioActual).then(function (u) {
      if (u && dueno() === mia) return u;
      if (u || dueno()) {   // la copia es de otra sesión: se borra y esta página sigue por el servidor
        borrarCopia('otra sesion');
        throw new Error('copia de otra sesión: borrada');
      }
      if (!servidor || navigator.onLine === false) throw new Error('sin sesión de Firebase');
      return servidor('tokenFirebase', [pin]).then(function (t) { return auth.signInWithCustomToken(t.token); })
        .then(function (c) { try { localStorage.setItem(DUENO, mia); } catch (e) {} return c.user; });
    }).then(function (u) {
      return u.getIdTokenResult().then(function (r) { return { uid: u.uid, claims: r.claims }; });
    });
    entrando.catch(function () { entrando = null; });
    return entrando;
  }
  function salir() { return borrarCopia('salir'); }

  /* ---------- copia local: trae solo lo que cambió ---------- */
  function col(c) { return db.collection('propiedades').doc(PROP).collection(c); }
  // filtro = [campo, valor] para los roles que solo pueden leer parte de una colección (las reglas lo exigen en la consulta):
  // técnicos proveedores por sistema (sis), Helpdesk por canal, Nivel 1 y Aseo sus propios retiros (usuario).
  function claveUlt(uid, c, filtro) { return 'madac_fs_ult_' + PROP + '_' + uid + '_' + c + (filtro ? '_' + filtro[0] + '=' + filtro[1] : ''); }
  function consulta(c, filtro) { var q = col(c); return filtro ? q.where(filtro[0], '==', filtro[1]) : q; }
  var enCurso = {};
  function sincronizar(uid, c, filtro) {
    if (navigator.onLine === false) return Promise.resolve(0);
    var ek = claveUlt(uid, c, filtro);
    if (enCurso[ek]) return enCurso[ek];
    var ult = persistente ? (localStorage.getItem(ek) || '') : '';
    var q = ult ? consulta(c, filtro).where('_sync', '>', ult) : consulta(c, filtro);
    enCurso[ek] = q.get({ source: 'server' }).then(function (s) {
      var m = ult; s.forEach(function (d) { var v = d.get('_sync') || ''; if (v > m) m = v; });
      if (m && persistente) localStorage.setItem(ek, m);
      F.stats.sync += s.size; enCurso[ek] = null; return s.size;
    }, function (e) { enCurso[ek] = null; throw e; });
    return enCurso[ek];
  }
  function deLaCopia(c, filtro) {
    return consulta(c, filtro).get({ source: 'cache' }).then(function (s) {
      var a = []; s.forEach(function (d) { var o = d.data(); if (!o._borrado) a.push(o); });
      a.sort(function (x, y) { return (+x._fila || 0) - (+y._fila || 0); });
      return a;
    });
  }
  /** Actualiza (con tope de tiempo) y lee la copia. Si la copia está vacía y no se pudo actualizar, devuelve null. */
  function leer(uid, c, filtro) {
    return conTiempo(sincronizar(uid, c, filtro), ESPERA_SYNC).catch(function (e) { F.stats.errores.push(c + ': ' + (e && e.message)); })
      .then(function () { return deLaCopia(c, filtro); })
      .then(function (a) {
        if (!a.length) { try { localStorage.removeItem(claveUlt(uid, c, filtro)); } catch (e) {} return null; }
        return a;
      });
  }
  /* ---------- mismas formas que devuelve el servidor (leerT_, vistaHd_) ---------- */
  function lista(v) { return v ? String(v).split(',').filter(String) : []; }
  function comoTicket(d) {
    var o = {}; TK.forEach(function (k) { o[k] = String(d[k] == null ? '' : d[k]); });
    o.fotosHallazgo = lista(o.fotosHallazgo); o.fotosCierre = lista(o.fotosCierre);
    return o;
  }

  /* ---------- inspecciones (om) y recorridos (al): el registro completo está en "Datos (no editar)" ---------- */
  var INSP = { om: 'inspecciones_om', al: 'recorridos_al' };
  function puedeInsp(rol, mod) { return mod === 'om' ? ['om2', 'om1'].indexOf(rol) >= 0 : mod === 'al' ? ['om2', 'om1', 'al'].indexOf(rol) >= 0 : false; }
  function datosInsp(d) { try { return JSON.parse(d.datos_no_editar); } catch (e) { return null; } }

  /* ---------- Proveedores (aire acondicionado y elevadores) ---------- */
  // Nivel 1 y 2 leen ambos sistemas (toda la colección); cada técnico proveedor solo el suyo (consulta filtrada por sis).
  var FRECS = { D: 'Diaria', S: 'Semanal', M: 'Mensual', T: 'Trimestral', SA: 'Semestral', A: 'Anual', '2A': 'Cada 2 años',
    '5A': 'Cada 5 años', H: 'Por horas', AN: 'Según análisis' };   // igual que FRECS en Code.gs
  function puedePr(rol, sis) { return (sis === 'aa' || sis === 'ee') && (rol === 'om2' || rol === 'om1' || rol === 'pr_' + sis); }   // infoPr_ del servidor
  function filtroPr(rol, sis) { return rol === 'pr_' + sis ? ['sis', sis] : null; }
  function delSis(a, sis) { return a.filter(function (d) { return d.sis === sis && String(d.id || '').trim(); }); }
  function campos(d, claves) { var o = {}; claves.forEach(function (k) { o[k] = String(d[k] == null ? '' : d[k]); }); return o; }
  function json(v, def) { try { return v ? JSON.parse(v) : def; } catch (e) { return def; } }
  var IK = ['id', 'codigo', 'nombre', 'tipoEquipo', 'componente', 'ubicacion', 'marca', 'modelo', 'serie', 'capacidad',
    'electrico', 'motores', 'vfd', 'vfdDatos', 'paradas', 'estado', 'observaciones', 'fotos', 'creado', 'actualizado', 'actualizadoPor',
    'criticidad', 'plan', 'estadoPlan', 'fuentePlan', 'instalado', 'vidaUtil', 'repuestos', 'permisoVence', 'ultimaPrueba', 'empresaMant'];
  var SK = ['id', 'ticket', 'tipo', 'mes', 'equipoId', 'codigo', 'equipo', 'tipoEquipo', 'componente', 'ubicacion',
    'estado', 'prioridad', 'tecnico', 'fechaLimite', 'horaApertura', 'horaCierre', 'tareas', 'lecturas',
    'observaciones', 'descripcion', 'fotosAntes', 'fotosDespues', 'origen', 'creado', 'actualizado', 'planTareas'];
  var PLK = ['id', 'sis', 'plan', 'frec', 'tarea', 'quien', 'fuente', 'mesInicio', 'activo', 'orden', 'actualizado', 'actualizadoPor'];
  // El servidor genera los preventivos del mes la primera vez que alguien abre las solicitudes en el mes.
  // Por eso, la primera apertura del mes en este celular va al servidor; las demás salen de la copia.
  function mesHoy() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2); }
  function claveMes(sis) { return 'madac_fs_mes_st_' + sis; }

  /* ---------- Inventario de insumos ---------- */
  // Igual que infoInv_ del servidor: aprueban Nivel 2 y administración (gestor); piden Nivel 1 y Aseo.
  // Insumos: todos los que piden ven la lista completa. Retiros: quien no aprueba solo los suyos (consulta filtrada por usuario).
  var IKV = ['id', 'codigo', 'producto', 'categoria', 'almacen', 'unidad', 'minimo', 'existencia', 'estado', 'creado', 'actualizado', 'actualizadoPor'];
  var RK = ['id', 'ticket', 'estado', 'solicitante', 'usuario', 'fecha', 'destino', 'componente', 'ticketRel', 'resumen', 'items', 'resueltoPor', 'fechaRes', 'comentario', 'actualizado'];
  var EK = ['id', 'ticket', 'tipo', 'fecha', 'proveedor', 'documento', 'resumen', 'items', 'registradoPor', 'obs'];
  function aprueba(c) { return c.rol === 'om2' || !!c.gestor; }
  function pide(c) { return aprueba(c) || c.rol === 'om1' || c.rol === 'al'; }
  function num(v) { var n = Number(String(v == null ? '' : v).replace(',', '.')); return isFinite(n) ? Math.round(n * 1000) / 1000 : 0; }   // num_ del servidor
  function estadoIns(ex, mn) { return ex <= 0 ? 'Sin existencia' : (ex < mn ? 'Bajo mínimo' : 'OK'); }                         // estadoIns_
  function conItems(d, K) { var o = campos(d, K); o.items = json(o.items, []); return o; }                                      // leerJ_
  function conId(a) { return a.filter(function (d) { return d.id != null && String(d.id) !== ''; }); }

  /* ---------- Clientes del Helpdesk ---------- */
  var CK = ['id', 'nombre', 'unidad', 'tipo', 'telefono', 'correo', 'ubicacion', 'notas', 'estado', 'alias', 'creado', 'actualizado', 'creadoPor'];
  function veHd(c) { return c.rol === 'hd' || c.rol === 'om2' || !!c.gestor; }   // infoHd_ del servidor

  /* ---------- operaciones que se sirven desde la copia ---------- */
  var OPS = {
    listarClientes: function (s) {
      if (!veHd(s.claims)) return null;
      return leer(s.uid, 'clientes').then(function (a) {
        return a && conId(a).map(function (d) { var o = campos(d, CK); if (!o.estado) o.estado = 'Activo'; return o; })
          .sort(function (x, y) { return x.nombre.localeCompare(y.nombre, 'es'); });
      });
    },
    listarInsumos: function (s) {
      if (!pide(s.claims)) return null;
      return leer(s.uid, 'insumos').then(function (a) {
        return a && conId(a).map(function (d) {
          var o = campos(d, IKV); o.minimo = num(o.minimo); o.existencia = num(o.existencia);
          o.estado = estadoIns(o.existencia, o.minimo); return o;
        });
      });
    },
    listarRetiros: function (s) {
      if (!pide(s.claims)) return null;
      var todos = aprueba(s.claims);
      return leer(s.uid, 'retiros', todos ? null : ['usuario', s.uid]).then(function (a) {
        return a && conId(a).filter(function (d) { return todos || d.usuario === s.uid; }).map(function (d) { return conItems(d, RK); });
      });
    },
    listarEntradas: function (s) {
      if (!aprueba(s.claims)) return null;
      // Si aún no hay entradas registradas, la copia está vacía y leer() devuelve null: va al servidor (que devuelve []).
      return leer(s.uid, 'entradas').then(function (a) { return a && conId(a).map(function (d) { return conItems(d, EK); }); });
    },
    listarInventario: function (s, args) {
      var sis = args[1];
      if (!puedePr(s.claims.rol, sis)) return null;
      return leer(s.uid, 'equipos', filtroPr(s.claims.rol, sis)).then(function (a) {
        return a && delSis(a, sis).map(function (d) { var o = campos(d, IK); o.fotos = lista(o.fotos); return o; });
      });
    },
    listarSolicitudes: function (s, args) {
      var sis = args[1];
      if (!puedePr(s.claims.rol, sis)) return null;
      try { if (navigator.onLine !== false && localStorage.getItem(claveMes(sis)) !== mesHoy()) return null; } catch (e) { return null; }
      return leer(s.uid, 'solicitudes_pr', filtroPr(s.claims.rol, sis)).then(function (a) {
        return a && delSis(a, sis).map(function (d) {
          var o = campos(d, SK);
          o.tareas = json(o.tareas, {}); o.lecturas = json(o.lecturas, {}); o.planTareas = json(o.planTareas, []);
          o.fotosAntes = lista(o.fotosAntes); o.fotosDespues = lista(o.fotosDespues);
          return o;
        });
      });
    },
    listarPlanes: function (s, args) {
      var sis = args[1];
      if (!puedePr(s.claims.rol, sis)) return null;
      return leer(s.uid, 'planes', filtroPr(s.claims.rol, sis)).then(function (a) {
        if (!a) return null;
        return { planes: a.filter(function (d) { return String(d.id || '').trim() && d.sis === sis; })
          .map(function (d) { return campos(d, PLK); }), frecs: FRECS };
      });
    },
    // misma forma que listar() del servidor
    listar: function (s, args) {
      var mod = args[1];
      if (!puedeInsp(s.claims.rol, mod)) return null;
      return leer(s.uid, INSP[mod]).then(function (a) {
        if (!a) return null;
        return a.map(datosInsp).filter(Boolean).map(function (d) {
          return { id: d.id, plantilla: d.plantilla, checklist: d.checklist, ubicacion: d.ubicacion, tipo: d.tipo,
            realizadoPor: d.realizadoPor, fecha: d.fecha, estado: d.estado, resumen: d.resumen || null, creado: d.creado,
            actualizado: d.actualizado, componente: d.componente || '', nivel: d.nivel || '', tipoRecorrido: d.tipoRecorrido || '',
            areas: d.areas || [], horaApertura: d.horaApertura || '', horaCierre: d.horaCierre || '' };
        }).sort(function (a, b) { return (b.creado || 0) - (a.creado || 0); });
      });
    },
    // registro completo de una inspección; si no está en la copia, va al servidor
    obtener: function (s, args) {
      var mod = args[1], id = String(args[2] || '');
      if (!puedeInsp(s.claims.rol, mod)) return null;
      return leer(s.uid, INSP[mod]).then(function (a) {
        if (!a) return null;
        for (var i = 0; i < a.length; i++) { var d = datosInsp(a[i]); if (d && String(d.id) === id) return d; }
        return null;
      });
    },
    listarTrabajos: function (s, args) {
      var mod = args[1];
      var puede = mod === 'om' ? ['om2', 'om1'] : mod === 'al' ? ['om2', 'om1', 'al'] : [];
      if (puede.indexOf(s.claims.rol) < 0) return null;
      return leer(s.uid, 'tickets_' + mod).then(function (a) {
        return a && a.filter(function (d) { return String(d.id || '').trim(); }).map(comoTicket);
      });
    },
    listarHelpdesk: function (s) {
      if (!veHd(s.claims)) return null;
      // Nivel 2 ya tiene en la copia todos los tickets; el rol Helpdesk solo puede leer los del canal Helpdesk (consulta filtrada).
      var f = s.claims.rol === 'om2' ? null : ['canal', 'Helpdesk'];
      return Promise.all([leer(s.uid, 'tickets_om', f), leer(s.uid, 'tickets_al', f)]).then(function (r) {
        if (!r[0] || !r[1]) return null;
        var out = [];
        [['om', r[0]], ['al', r[1]]].forEach(function (x) {
          x[1].forEach(function (d) {
            if (!String(d.id || '').trim() || d.canal !== 'Helpdesk') return;
            var t = comoTicket(d), v = {}; HD_CAMPOS.forEach(function (k) { v[k] = t[k]; }); v.mod = x[0]; out.push(v);
          });
        });
        return out;
      });
    }
  };

  /** ¿Esta operación se puede servir desde la copia? */
  // Sin señal se usa siempre la copia (aunque haya cambios recientes que aún no llegan: la cola los pone encima).
  F.maneja = function (fn) { return !!OPS[fn] && (!sucio() || navigator.onLine === false); };
  /** Devuelve el resultado o null (null = usar el servidor). */
  F.llamar = function (fn, args) {
    var t0 = Date.now();
    return entrar(args[0]).then(function (s) { return OPS[fn](s, args); }).then(function (r) {
      if (r != null) { F.stats.cache++; F.stats.ultimo = fn + ' ' + (Date.now() - t0) + ' ms'; }
      return r;
    }).catch(function (e) { F.stats.errores.push(fn + ': ' + (e && e.message)); return null; });
  };
  /** Después de cada llamada al servidor. */
  F.despues = function (fn, args) {
    F.stats.servidor++;
    if (fn === 'listarSolicitudes' && args && args[1]) {
      // primera vez en el mes: el servidor pudo crear los preventivos; la copia los recibe en ≤1 min
      try { if (localStorage.getItem(claveMes(args[1])) !== mesHoy()) { localStorage.setItem(claveMes(args[1]), mesHoy()); marcarSucio(); } } catch (e) {}
    }
    if (SESION.test(fn)) { salir(); return; }
    if (/^(iniciarSesion|entrar|cambiarClave)$/.test(fn)) return;
    if (!SOLO_LEE.test(fn)) marcarSucio();
  };
  F.salir = salir;
})();
