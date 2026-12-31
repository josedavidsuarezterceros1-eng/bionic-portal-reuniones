/**
 * ══════════════════════════════════════════════════════════════════════════
 * PORTAL DE REUNIONES BIONIC MIND — Frontend
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Un solo archivo, pero por módulos separados (Cfg · API · Reloj · Sesion ·
 * Audio · Confeti · UI · Sala · Dashboard · Asistencia · Config · App).
 *
 * Por qué NO son módulos ES separados: el requisito es que index.html funcione
 * abriéndolo directo con doble clic, y desde file:// el navegador bloquea los
 * `import` (los trata como petición cross-origin). Con <script> clásicos anda en
 * los dos lados. La separación es real igual — cada módulo es un IIFE que expone
 * solo lo suyo.
 */

/* eslint-env browser */
(function () {
'use strict';

/* ══════════════════════════════════════════════════════════════════════════
   Cfg — configuración
   ══════════════════════════════════════════════════════════════════════════ */
var Cfg = (function () {
  var LLAVE_API = 'portal_api_url';

  return {
    /*
     * La app web de Apps Script del portal (Bionic Mind, ago 2026).
     *
     * Si algún día se vuelve a publicar el backend con "Nueva implementación" en
     * vez de "Gestionar implementaciones → editar", la URL CAMBIA y hay que
     * actualizarla acá. Desde la pestaña Configuración se puede pisar sin tocar el
     * código: lo que se guarde en el navegador tiene prioridad sobre esta línea.
     */
    /*
     * 🔴 Desde oct 2026 la dirección vive en UN solo lugar: el <meta name="portal-api">
     * de index.html (la usa también el pedido adelantado de la sesión). Escrita acá y
     * allá, una quedaría vieja, y el preview —que la reemplaza para no tocar el backend
     * REAL— podría quedar apuntando a producción. Sin el <meta>, queda vacía y el
     * portal pide configurarla (un fallo que se ve, no uno callado).
     */
    URL_POR_DEFECTO: (function () {
      try { var m = document.querySelector('meta[name="portal-api"]'); return (m && m.content) || ''; }
      catch (e) { return ''; }
    })(),

    /*
     * 🔴 EL SONDEO RÁPIDO ES SOLO DE LA PANTALLA DEL ANFITRIÓN (oct 2026).
     *
     * El festejo se ve en la pantalla que el anfitrión comparte en Meet, y la
     * producción se carga ANTES de la reunión: el participante no tiene nada que
     * apretar durante la llamada y su pantalla no la muestra. Aun así preguntaba
     * cada 3,5 s (2 s en el festejo), y seguía con la pestaña escondida detrás de
     * Meet toda la reunión — y todo el día, si no la cerraba. Con 40 personas eso
     * llena las ~30 ejecuciones simultáneas de Apps Script, y los guardados de todos
     * (el pozo, la asistencia, el editor) hacían fila detrás: un ping que no hace
     * nada llegó a tardar 42 s el 16-oct-2026.
     *
     *  · Anfitrión: 2 s en el festejo, 3,5 s en el horario de su reunión, 15 s fuera
     *    de él (lo dice el servidor: `sala.enHorario`). No se frena con la pestaña
     *    escondida: su pantalla es la que se comparte, y su lectura es la que hace
     *    avanzar la ronda y renueva su presencia.
     *  · Participante: 15 s con la pestaña a la vista; NADA con la pestaña escondida,
     *    y al volver pregunta en el acto (`alVolverAlFrente`). El latido de asistencia
     *    va aparte (1 por minuto) y no cambia.
     *
     * ⚠️ Lo de abajo explicaba por qué el participante no podía ir lento: tenía que
     * anotar su venta DURANTE el conteo. Desde que el pozo se carga antes, eso ya no
     * existe (`registrarProduccion_` responde «obsoleto»).
     *
     * Hubo una tercera cadencia de 10 s "para cuando la sala está cerrada" y el
     * test con dos navegadores la mató: el asesor se pasó el countdown ENTERO
     * viendo "el festejo se habilita cuando la sala esté abierta" y se enteró
     * recién en el cierre. El razonamiento fallado era que con la sala cerrada no
     * hay nada que perderse — pero lo que se está esperando ahí es justo que la
     * sala se abra, y el sondeo que iba a notarlo estaba a 10 segundos.
     *
     * En una reunión eso se ve como "no me dio tiempo a anotar mi venta", nunca
     * como un error, y el que lo sufre es el que vendió. Los pedidos que se
     * ahorraban eran de una lectura de caché: nada, al lado de eso.
     *
     * El sondeo barato vive en el DASHBOARD (12 s), que es donde de verdad no
     * hay nada urgente que mirar.
     */
    POLL_ACTIVO_MS: 2000,    // llamada o destape en curso
    POLL_SALA_MS: 3500,      // el anfitrión, en el horario de su reunión
    POLL_FUERA_MS: 15000,    // el anfitrión, fuera del horario y sin festejo
    POLL_PARTICIPANTE_MS: 15000, // quien no conduce, con la pestaña a la vista
    ASIS_PING_MS: 60000,     // un latido por minuto con la cámara encendida
    ASIS_ESPERA_MS: 180000,  // en una sala que no toma asistencia: por si pasa a tomarla

    url: function () {
      try { return localStorage.getItem(LLAVE_API) || this.URL_POR_DEFECTO; }
      catch (e) { return this.URL_POR_DEFECTO; }
    },
    guardarUrl: function (u) {
      try { localStorage.setItem(LLAVE_API, String(u || '').trim()); } catch (e) {}
    }
  };
})();


/* ══════════════════════════════════════════════════════════════════════════
   API — el puente con Google Apps Script
   ══════════════════════════════════════════════════════════════════════════ */
var API = (function () {

  /**
   * 🔴 El Content-Type es text/plain A PROPÓSITO, aunque el cuerpo sea JSON.
   *
   * Con application/json el navegador manda antes un preflight OPTIONS, y Apps
   * Script no puede contestarlo: ContentService no deja poner headers, así que no
   * hay forma de responder el CORS. Con text/plain la petición es "simple", no
   * hay preflight, y el backend hace JSON.parse del cuerpo igual.
   *
   * ⚠️ Si alguien lo "corrige" a application/json, el portal deja de funcionar
   * entero desde el navegador y sigue andando perfecto desde curl o Postman.
   */
  /*
   * ══════════════════════════════════════════════════════════════════════════
   * 🔴 El transporte de Apps Script es de UN SOLO USO. Por eso hay reintentos.
   * ══════════════════════════════════════════════════════════════════════════
   *
   * `/exec` no devuelve datos: devuelve un 302 a
   * `script.googleusercontent.com/macros/echo?user_content_key=…`, y esa clave se
   * CONSUME en la primera lectura (comprobado contra el backend de producción:
   * primera lectura 200, segunda 302 y después 404).
   *
   * Si el navegador pide esa URL dos veces —reintento silencioso de conexión, la
   * carrera QUIC/TCP de Chrome la primera vez que habla con ese host, una pestaña
   * ocupada— la segunda llega con la clave gastada y sale un 404.
   * No es un fallo del portal ni del despliegue: es cómo funciona Apps Script, y
   * pasa MÁS AL PRINCIPIO, que es cuando la conexión todavía se está armando.
   *
   * Sin esto el síntoma era: recargar la página tiraba la sesión guardada a la
   * pantalla de login sin ningún mensaje, y el intento siguiente acusaba al
   * despliegue con un cartel rojo que no tenía nada que ver.
   */
  var REINTENTOS = 2;
  var ESPERA_MS  = [400, 1200];

  /*
   * 🔴 Qué se puede reintentar y qué NO.
   *
   * Cuando el navegador ve el 404, EL BACKEND YA CORRIÓ. Repetir la llamada la
   * ejecuta de nuevo. Los GET son todos de lectura, así que van todos. Los POST
   * escriben, y solo entran los que repetir NO CAMBIA NADA OBSERVABLE:
   *
   *   · login            — repetir emite un segundo token y nada más. El contador
   *                        de intentos fallidos no se infla: una contraseña mala
   *                        vuelve HTTP 200 con {ok:false}, que no es un fallo
   *                        transitorio y por lo tanto no se reintenta.
   *   · pingAsistencia   — `pingAsistencia_` descarta los latidos separados por
   *                        menos de 51 s (ASIS_PING_MS * 0.85), así que el
   *                        reintento es un no-op por construcción del backend.
   *
   * ⚠️ `registrarProduccion` NO está y no puede estar: un reintento anotaría la
   * matrícula DOS VECES en pleno festejo, y nadie lo notaría hasta cuadrar los
   * números. Tampoco `iniciarRonda` ni `reclamarAnfitrion`. Los tres fallan a la
   * vista (toast rojo) y con el botón ahí para volver a apretar.
   *
   * La lista corta es a propósito: cada entrada es una promesa de que repetir es
   * inofensivo. Antes de agregar una, hay que poder escribir el porqué acá.
   */
  /*
   * `abrirSala` es REPETIBLE y tiene que serlo: solo enciende una marca, así que
   * mandarla dos veces deja la sala abierta las dos veces. Sin esto, el 404 del
   * transporte —que pega sobre todo al arrancar, justo cuando el anfitrión abre la
   * sala— le haría creer que no se abrió y toda la filial esperaría de más.
   */
  /*
   * `cargarPozo` (oct 2026) también: rearma la foto del pozo desde la hoja, así que
   * mandarla dos veces deja la MISMA foto. Sin reintento, un 404 del transporte justo
   * antes del festejo dejaría al anfitrión con «No se pudo» y el pozo sin cargar.
   */
  // `ruletaSincronizar` (dic 2026): de cada lista gana la versión más nueva; repetirla no cambia nada.
  var POST_REPETIBLE = { login: true, pingAsistencia: true, abrirSala: true, cargarPozo: true, ruletaSincronizar: true };

  function post(data) {
    var url = Cfg.url();
    if (!url) return Promise.reject(new Error('Falta configurar la dirección del backend.'));
    var repetible = !!(data && POST_REPETIBLE[data.accion]);
    return conReintento(function () {
      return pedir(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(data),
        redirect: 'follow'
      });
    }, repetible);
  }

  /**
   * Adopta la respuesta del pedido que hizo el <head> antes de que llegara este archivo
   * (`window.__yoTemprano`, solo la sesión guardada). Pasa por el MISMO lector que
   * cualquier otra: sesión vencida, token renovado y reloj se tratan igual. Sin reintento:
   * si falla, quien la adopta pide de nuevo por el camino normal.
   */
  function adoptar(respPromesa) {
    return respPromesa.then(leer, function () {
      throw transitorio_(new Error('No se pudo contactar con el servidor. Revise la conexión.'));
    });
  }

  function get(params) {
    var url = Cfg.url();
    if (!url) return Promise.reject(new Error('Falta configurar la dirección del backend.'));
    var qs = Object.keys(params)
      .filter(function (k) { return params[k] !== undefined && params[k] !== null; })
      .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); })
      .join('&');
    // Todas las acciones GET del backend son de lectura: reintentar es gratis.
    return conReintento(function () {
      return pedir(url + '?' + qs, { method: 'GET', redirect: 'follow' });
    }, true);
  }

  /**
   * Una petición, con el fallo de red convertido en error marcado.
   *
   * ⚠️ El segundo argumento de `.then` atrapa SOLO el rechazo de `fetch` (red
   * caída, CORS), nunca lo que lance `leer`. Con un `.catch` encadenado se
   * tragaría también la sesión vencida y el reintento la repetiría al pedo.
   */
  function pedir(url, opciones) {
    return fetch(url, opciones).then(leer, function () {
      throw transitorio_(new Error('No se pudo contactar con el servidor. Revise la conexión.'));
    });
  }

  /**
   * Reintenta solo lo que se marcó como transitorio, y solo si repetirlo es
   * seguro. Un error de negocio o de sesión sale derecho, sin esperas inútiles.
   */
  function conReintento(hacer, repetible) {
    function intento(n) {
      return hacer().catch(function (e) {
        if (!repetible || !e || !e.transitorio || n >= REINTENTOS) throw e;
        return new Promise(function (listo) { setTimeout(listo, ESPERA_MS[n]); })
          .then(function () { return intento(n + 1); });
      });
    }
    return intento(0);
  }

  function transitorio_(e) { e.transitorio = true; return e; }

  /**
   * 🔴 El STATUS se mira ANTES que el cuerpo.
   *
   * Mientras no se miraba, un 404 entraba como texto, `JSON.parse` fallaba, y como
   * el cuerpo del 404 de Google ES HTML se disparaba la rama de abajo: el usuario
   * veía "se publicó con acceso restringido" y salía a revisar un despliegue que
   * estaba perfecto. El mensaje de acceso restringido vale solo con HTTP 200,
   * que es como llega de verdad el HTML del login de Google.
   */
  function leer(res) {
    if (!res.ok) throw errorHttp_(res.status);

    return res.text().then(function (txt) {
      var r;
      try {
        r = JSON.parse(txt);
      } catch (e) {
        /*
         * En vez de JSON llegó una PÁGINA. Dos causas con el mismo síntoma: la app
         * web publicada con el acceso equivocado (el HTML del login de Google,
         * siempre), o Apps Script desbordado —demasiadas ejecuciones a la vez, que es
         * justo lo que pasa a las 8:00 con toda la filial entrando— que responde su
         * página de error con un 200 (a veces).
         *
         * 🔴 Se marca PASAJERO (oct 2026). Antes no lo era, y en el arranque eso
         * mandaba a la persona a escribir la contraseña con un cartel que acusaba al
         * despliegue: un desborde de un minuto se leía como «no me recuerda». Las
         * lecturas se reintentan solas; si la causa es el despliegue, el mensaje
         * aparece igual, un segundo más tarde.
         */
        if (/<!DOCTYPE|<html/i.test(txt)) {
          throw transitorio_(new Error('Google respondió una página en vez de datos. Si pasa a veces, es una falla pasajera de Google: vuelva a intentar. Si pasa siempre, la app web quedó publicada con acceso restringido (tiene que estar en "Cualquier persona").'));
        }
        throw new Error('El backend respondió algo que no se pudo leer.');
      }
      // Sesión vencida: se distingue de un error cualquiera para no mostrar un
      // cartel rojo inútil cuando lo que hay que hacer es volver a entrar.
      if (r && r.error === 'auth') { Sesion.caida(); throw new Error(r.message || 'Sesión vencida.'); }
      // La sesión recordada se renueva sola (ver `tokenRenovable_` en el backend).
      if (r && r.tokenNuevo) Sesion.renovar(r.tokenNuevo);
      Reloj.sincronizar(r);
      return r;
    });
  }

  /**
   * El mensaje es el que la persona ve DESPUÉS de que los reintentos se agotaron,
   * así que no dice "reintentando": dice qué pasó y qué hacer.
   */
  function errorHttp_(status) {
    if (status === 404) {
      return transitorio_(new Error('Google no entregó la respuesta (404). Suele ser pasajero: vuelva a intentar.'));
    }
    if (status === 429) {
      return transitorio_(new Error('El servidor está saturado. Espere unos segundos y vuelva a intentar.'));
    }
    if (status >= 500) {
      return transitorio_(new Error('El servidor de Google falló (' + status + '). Vuelva a intentar.'));
    }
    return new Error('El servidor respondió ' + status + '.');
  }

  return { post: post, get: get, adoptar: adoptar };
})();


/* ══════════════════════════════════════════════════════════════════════════
   Reloj — desfase contra el servidor
   ══════════════════════════════════════════════════════════════════════════ */
var Reloj = (function () {
  /*
   * La llamada NO se canta desde el servidor: el backend manda `finTs` (un
   * instante absoluto) y `serverNow`. Acá se guarda la diferencia contra el reloj
   * local y los golpes avanzan sin pedir nada por red.
   *
   * Así corren suaves aunque la respuesta tarde, y las pantallas de la sala van
   * casi juntas porque apuntan al mismo instante. Con el pozo el margen es
   * generoso: sin carrera, un golpe medio segundo corrido no le cuesta nada a
   * nadie — lo que sí importa es que ninguna pantalla lo cante al revés.
   */
  var desfase = 0;
  var sincronizado = false;

  /* Un salto por debajo de esto se toma como demora de la red, no como que el
     reloj se corrió de verdad. */
  var TOLERANCIA_MS = 2000;

  return {
    /*
     * ⚠️ El desfase se fija UNA vez y solo se corrige ante una diferencia grande.
     *
     * Recalcularlo en cada respuesta parece lo más exacto, pero `serverNow` se
     * mide antes de que la respuesta viaje: cada consulta llega con una demora
     * distinta (200 ms, 600 ms, 300 ms…) y el desfase se mueve con ella. Con el
     * redondeo hacia arriba del contador, eso hace que el número repita o saltee
     * segundos — un reloj que titubea, y en la pantalla que toda la sala está
     * mirando fijo. Se prefiere un desfase estable y levemente conservador antes
     * que uno exacto y nervioso.
     */
    sincronizar: function (r) {
      if (!r || typeof r.serverNow !== 'number') return;
      var nuevo = r.serverNow - Date.now();
      if (!sincronizado || Math.abs(nuevo - desfase) > TOLERANCIA_MS) {
        desfase = nuevo;
        sincronizado = true;
      }
    },
    ahora: function () { return Date.now() + desfase; },
    /** Segundos que faltan hasta un instante del servidor, nunca negativos. */
    faltan: function (finTs) {
      if (!finTs) return 0;
      return Math.max(0, Math.ceil((finTs - this.ahora()) / 1000));
    }
  };
})();


/* ══════════════════════════════════════════════════════════════════════════
   Sesion
   ══════════════════════════════════════════════════════════════════════════ */
var Sesion = (function () {
  var LLAVE = 'portal_token';

  /*
   * Dónde se guarda el token depende de "mantener la sesión iniciada":
   *
   *   sin marcar → sessionStorage: muere al cerrar la pestaña. Es lo correcto en
   *                una computadora compartida, que en la oficina es lo normal.
   *   marcado    → localStorage: sobrevive, y el servidor emite un token de 30
   *                días en vez de 12 h.
   *
   * 🔴 Lo que se guarda es el TOKEN, NUNCA la contraseña. Los paneles del CRM
   * arrastran de antes la costumbre de guardar contraseñas en el navegador; acá
   * no se repite. El token se puede vencer y se revalida contra la hoja en cada
   * llamada; una contraseña guardada no se puede deshacer.
   *
   * El portal vive en github.io, otro dominio que los paneles del CRM, así que su
   * almacenamiento es independiente: no hay forma de que pise las llaves de sesión
   * de los otros paneles.
   */
  function leer(almacen) {
    try { return almacen.getItem(LLAVE); } catch (e) { return null; }
  }

  /** De quién es un token (lo que dice su primera mitad), o '' si no se entiende.
   *  Solo para comparar: quien decide si vale es el servidor, con la firma. */
  function emailDe(token) {
    try {
      var b64 = String(token).split('.')[0].replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      return String(JSON.parse(atob(b64)).e || '');
    } catch (e) { return ''; }
  }

  return {
    token: null,
    usuario: null,

    recuperar: function () {
      // Primero el recordado, después el de esta pestaña.
      this.token = leer(localStorage) || leer(sessionStorage);
      return this.token;
    },
    guardar: function (token, usuario, recordar) {
      this.token = token; this.usuario = usuario;
      try {
        // Se limpian los DOS antes de escribir: si alguien entra sin marcar
        // "recordar" después de haberlo marcado, el token viejo tiene que
        // desaparecer del almacenamiento persistente, no quedar ahí vigente.
        localStorage.removeItem(LLAVE);
        sessionStorage.removeItem(LLAVE);
        (recordar ? localStorage : sessionStorage).setItem(LLAVE, token);
      } catch (e) {}
    },
    /*
     * ¿La respuesta de un pedido hecho con `tok` es todavía de quien está adentro? (dic 2026,
     * revisión de Hydrogen). Se compara la PERSONA, no el texto del token: con la sesión
     * recordada pasada la mitad de su vida, `renovar` cambia el token EN MEDIO del pedido, y
     * comparar el texto hacía descartar la propia respuesta (el banco quedaba en «Cargando…»,
     * el voto guardado no se veía). Salir y entrar otra persona sí cambia el correo.
     */
    mismaPersona: function (tok) {
      return !!this.token && !!tok && emailDe(tok) === emailDe(this.token);
    },
    limpiar: function () {
      this.token = null; this.usuario = null;
      try { sessionStorage.removeItem(LLAVE); } catch (e) {}
      try { localStorage.removeItem(LLAVE); } catch (e) {}
    },
    /*
     * El servidor mandó la sesión recordada RENOVADA (oct 2026): se guarda en lugar de
     * la vieja, en el MISMO lugar donde estaba.
     *
     * ⚠️ Solo si es de la misma persona. Una respuesta pedida con el token anterior
     * puede llegar DESPUÉS de que alguien cerró sesión y entró otro en esta pestaña:
     * guardarla a ciegas le devolvería al segundo la sesión del primero.
     */
    renovar: function (nuevo) {
      if (!this.token || !nuevo || emailDe(nuevo) !== emailDe(this.token)) return;
      this.token = nuevo;
      try {
        if (leer(localStorage)) localStorage.setItem(LLAVE, nuevo);
        else if (leer(sessionStorage)) sessionStorage.setItem(LLAVE, nuevo);
      } catch (e) {}
    },
    /** La sesión venció mientras se usaba el portal. */
    caida: function () {
      if (!this.token) return;
      this.limpiar();
      App.mostrarLogin('Su sesión venció. Ingrese de nuevo.');
    }
  };
})();


/* ══════════════════════════════════════════════════════════════════════════
   Audio — porteado de audioCelebration.ts (Web Audio API)
   ══════════════════════════════════════════════════════════════════════════ */
var Audio_ = (function () {
  var ctx = null;
  var desbloqueado = false;

  function contexto() {
    if (!ctx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { ctx = new AC(); } catch (e) { return null; }
    }
    if (ctx.state === 'suspended') { try { ctx.resume(); } catch (e) {} }
    return ctx;
  }

  /**
   * 🔴 Se llama desde el clic de ingresar, y no cuando suena el primer festejo.
   *
   * Los navegadores no dejan reproducir nada hasta que la persona interactuó con
   * la página. Si el AudioContext se creara recién en el destape, la PRIMERA
   * sirena —la única que importa, con toda la sala mirando— saldría muda, y la
   * segunda ya andaría. Un fallo que no se puede reproducir probando.
   */
  function desbloquear() {
    if (desbloqueado) return;
    var c = contexto();
    if (!c) return;
    try {
      var b = c.createBuffer(1, 1, 22050);
      var s = c.createBufferSource();
      s.buffer = b; s.connect(c.destination); s.start(0);
      desbloqueado = true;
    } catch (e) {}
  }

  /** Ruido blanco con picos, filtrado en banda: suena a gente aplaudiendo. */
  function aplausos(c, inicio, duracion, volMax) {
    var muestras = Math.floor(c.sampleRate * duracion);
    var buffer = c.createBuffer(2, muestras, c.sampleRate);
    var izq = buffer.getChannelData(0);
    var der = buffer.getChannelData(1);
    for (var i = 0; i < muestras; i++) {
      var pico = Math.random() > 0.985 ? Math.random() * 3 : 1;   // el golpe de una palmada
      izq[i] = (Math.random() * 2 - 1) * pico;
      der[i] = (Math.random() * 2 - 1) * pico;
    }

    var ruido = c.createBufferSource();
    ruido.buffer = buffer;

    var gain = c.createGain();
    gain.gain.setValueAtTime(0, inicio);
    gain.gain.linearRampToValueAtTime(volMax, inicio + 0.2);
    gain.gain.setValueAtTime(volMax, inicio + duracion - 0.8);
    gain.gain.exponentialRampToValueAtTime(0.001, inicio + duracion);

    [{ f: 1400, q: 1.2 }, { f: 2800, q: 2.0 }].forEach(function (cfg) {
      var filtro = c.createBiquadFilter();
      filtro.type = 'bandpass';
      filtro.frequency.setValueAtTime(cfg.f, inicio);
      filtro.Q.setValueAtTime(cfg.q, inicio);
      ruido.connect(filtro);
      filtro.connect(gain);
    });

    gain.connect(c.destination);
    ruido.start(inicio);
    ruido.stop(inicio + duracion);
  }

  /** Abono: arpegio ascendente corto + aplausos. */
  function sonidoAbono() {
    var c = contexto(); if (!c) return;
    var t0 = c.currentTime;
    [523.25, 659.25, 783.99, 1046.50, 1318.51].forEach(function (freq, i) {
      var osc = c.createOscillator(), gain = c.createGain();
      var t = t0 + i * 0.1;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.3, t + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 1.2);
      osc.connect(gain); gain.connect(c.destination);
      osc.start(t); osc.stop(t + 1.2);
    });
    aplausos(c, t0 + 0.2, 2.5, 0.15);
  }

  /** Matrícula: sirena doble + fanfarria de metales + aplausos. */
  function sonidoMatricula() {
    var c = contexto(); if (!c) return;
    var t0 = c.currentTime;
    var dur = 4.8;

    [{ base: 450, det: 0 }, { base: 540, det: 12 }].forEach(function (s) {
      var osc = c.createOscillator(), gain = c.createGain(), filtro = c.createBiquadFilter();
      osc.type = 'sawtooth';
      osc.detune.setValueAtTime(s.det, t0);
      filtro.type = 'lowpass';
      filtro.frequency.setValueAtTime(2200, t0);
      for (var i = 0; i < 4; i++) {
        var ini = t0 + i * (dur / 4);
        var med = ini + (dur / 4) * 0.5;
        var fin = ini + (dur / 4);
        osc.frequency.setValueAtTime(s.base, ini);
        osc.frequency.exponentialRampToValueAtTime(s.base * 2.2, med);
        osc.frequency.exponentialRampToValueAtTime(s.base, fin);
      }
      gain.gain.setValueAtTime(0, t0);
      gain.gain.linearRampToValueAtTime(0.22, t0 + 0.2);
      gain.gain.setValueAtTime(0.22, t0 + dur - 0.5);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
      osc.connect(filtro); filtro.connect(gain); gain.connect(c.destination);
      osc.start(t0); osc.stop(t0 + dur);
    });

    [
      { t: 0.3, notas: [261.63, 329.63, 392.00, 523.25], largo: 0.6 },
      { t: 0.9, notas: [349.23, 440.00, 523.25, 698.46], largo: 0.6 },
      { t: 1.5, notas: [392.00, 493.88, 587.33, 783.99], largo: 0.7 },
      { t: 2.3, notas: [523.25, 659.25, 783.99, 1046.50, 1318.51], largo: 2.2 }
    ].forEach(function (acorde) {
      acorde.notas.forEach(function (freq) {
        var osc = c.createOscillator(), gain = c.createGain(), filtro = c.createBiquadFilter();
        var t = t0 + acorde.t;
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, t);
        filtro.type = 'lowpass';
        filtro.frequency.setValueAtTime(1800, t);
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(0.18, t + 0.05);
        gain.gain.exponentialRampToValueAtTime(0.001, t + acorde.largo);
        osc.connect(filtro); filtro.connect(gain); gain.connect(c.destination);
        osc.start(t); osc.stop(t + acorde.largo);
      });
    });

    aplausos(c, t0 + 0.1, dur, 0.25);
  }

  /*
   * Un aviso CORTO, para cuando arranca la llamada.
   *
   * ⚠️ Es deliberadamente distinto del festejo: dos notas secas de medio segundo,
   * no la sirena. Si sonara parecido, la sala no distinguiría "empieza la llamada"
   * de "destaparon a alguien" y el suspenso se arruina.
   *
   * ⚠️ Suena IGUAL con el pozo vacío, y tiene que ser así: una llamada que solo
   * sonara cuando queda producción le contaría a toda la sala cuándo no queda.
   *
   * 🔴 Quién lo toca lo decide `Sala`, no este módulo: solo el ANFITRIÓN (ver
   * `sonarSiAnfitrion`). Acá vive solo el sonido.
   */
  function sonidoAviso() {
    var c = contexto(); if (!c) return;
    var t0 = c.currentTime;
    [[880, 0], [1320, 0.18]].forEach(function (par) {
      var osc = c.createOscillator();
      var gain = c.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(par[0], t0 + par[1]);
      gain.gain.setValueAtTime(0, t0 + par[1]);
      gain.gain.linearRampToValueAtTime(0.16, t0 + par[1] + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + par[1] + 0.3);
      osc.connect(gain); gain.connect(c.destination);
      osc.start(t0 + par[1]); osc.stop(t0 + par[1] + 0.32);
    });
  }

  /*
   * ══════════════════════════════════════════════════════════════════════════
   * LA LLAMADA SUENA (sep 2026): un golpe por «a la una / a las dos / a las tres»,
   * el REDOBLE desde «a las dos» hasta el destape, y el PLATILLO al destapar.
   * ══════════════════════════════════════════════════════════════════════════
   *
   * Es el sonido del prototipo que aprobó el dueño. Como todo el sonido automático,
   * lo decide `Sala.sonarSiAnfitrion`: sale de UNA máquina y viaja por Meet.
   */

  /** El golpe de cada número: una campana y un bombo grave que sube con la cuenta. */
  function sonidoGolpe(n) {
    var c = contexto(); if (!c) return;
    var t0 = c.currentTime;
    var tono = [330, 440, 554.37, 659.25][n] || 440;
    var osc = c.createOscillator(), gain = c.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(tono, t0);
    gain.gain.setValueAtTime(0.5, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + 1.2);
    osc.connect(gain); gain.connect(c.destination);
    osc.start(t0); osc.stop(t0 + 1.25);

    var sub = c.createOscillator(), subGain = c.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(110 + n * 25, t0);
    sub.frequency.exponentialRampToValueAtTime(45, t0 + 0.5);
    subGain.gain.setValueAtTime(0.55, t0);
    subGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.6);
    sub.connect(subGain); subGain.connect(c.destination);
    sub.start(t0); sub.stop(t0 + 0.65);
  }

  /** El platillo del destape: un racimo metálico y un soplo de ruido brillante. */
  function sonidoPlatillo() {
    var c = contexto(); if (!c) return;
    var t0 = c.currentTime;
    [312, 420, 545, 680, 890, 1120].forEach(function (f) {
      var osc = c.createOscillator(), gain = c.createGain(), bpf = c.createBiquadFilter();
      osc.type = 'square';
      osc.frequency.setValueAtTime(f, t0);
      bpf.type = 'bandpass';
      bpf.frequency.setValueAtTime(f * 1.5, t0);
      bpf.Q.setValueAtTime(6, t0);
      gain.gain.setValueAtTime(0.06, t0);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.8);
      osc.connect(bpf); bpf.connect(gain); gain.connect(c.destination);
      osc.start(t0); osc.stop(t0 + 1.85);
    });
    var dur = 2.4;
    var buf = c.createBuffer(1, Math.floor(c.sampleRate * dur), c.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (c.sampleRate * 0.7));
    var ruido = c.createBufferSource(), filtro = c.createBiquadFilter(), g = c.createGain();
    ruido.buffer = buf;
    filtro.type = 'highpass';
    filtro.frequency.setValueAtTime(4500, t0);
    filtro.frequency.linearRampToValueAtTime(2800, t0 + dur);
    g.gain.setValueAtTime(0.55, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    ruido.connect(filtro); filtro.connect(g); g.connect(c.destination);
    ruido.start(t0);
  }

  /*
   * ── El REDOBLE ──────────────────────────────────────────────────────────
   *
   * Es un archivo (`sonidos/redoble.mp3`, de Pixabay, licencia de uso libre): el que
   * eligió el dueño. Se baja y se decodifica al DESBLOQUEAR el audio —en el clic de
   * ingresar—, no cuando arranca la llamada: decodificar en ese momento lo haría
   * entrar tarde, con la sala esperando el «a las dos».
   *
   * 🔴 Si el archivo no llega (404, sin red, un navegador que no decodifica mp3),
   * suena un redoble SINTETIZADO. No hay error a la vista en ninguno de los dos
   * casos; la diferencia es solo cómo suena.
   */
  var redobleBuf = null, redobleCargando = false;
  var redobleFuente = null, redobleTimer = null;

  function cargarRedoble() {
    var c = contexto();
    if (!c || redobleBuf || redobleCargando || typeof fetch !== 'function') return;
    redobleCargando = true;
    fetch('sonidos/redoble.mp3')
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
      .then(function (ab) {
        return new Promise(function (ok, mal) { c.decodeAudioData(ab, ok, mal); });
      })
      .then(function (b) { redobleBuf = b; })
      .catch(function () { /* queda el sintetizado */ })
      .then(function () { redobleCargando = false; });
  }

  function redobleParar() {
    if (redobleTimer) { clearTimeout(redobleTimer); redobleTimer = null; }
    if (redobleFuente) {
      try { redobleFuente.stop(); redobleFuente.disconnect(); } catch (e) {}
      redobleFuente = null;
    }
  }

  function redobleEmpezar() {
    redobleParar();
    var c = contexto(); if (!c) return;
    if (redobleBuf) {
      var s = c.createBufferSource(), g = c.createGain();
      s.buffer = redobleBuf;
      s.loop = true;            // si la llamada se estira, el redoble no se corta
      g.gain.setValueAtTime(0.8, c.currentTime);
      s.connect(g); g.connect(c.destination);
      s.start(0);
      redobleFuente = s;
      return;
    }
    // Sintetizado: golpes de tambor cada vez más rápidos y más fuertes.
    var inicio = c.currentTime, n = 0;
    var golpe = function () {
      var ahora = c.currentTime, pasado = ahora - inicio;
      var ritmo = Math.min(36, 16 + pasado * 1.8);
      var b = c.createBuffer(1, Math.floor(c.sampleRate * 0.045), c.sampleRate);
      var d = b.getChannelData(0);
      for (var i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (d.length * 0.28));
      var r = c.createBufferSource(), f = c.createBiquadFilter(), g2 = c.createGain();
      r.buffer = b;
      f.type = 'highpass'; f.frequency.value = 1100;
      var acento = n % 4 === 0 ? 1.3 : 0.88, crescendo = Math.min(1.8, 0.45 + pasado * 0.12);
      g2.gain.setValueAtTime(0.3 * acento * crescendo, ahora);
      g2.gain.exponentialRampToValueAtTime(0.001, ahora + 0.04);
      r.connect(f); f.connect(g2); g2.connect(c.destination);
      r.start(ahora);
      n++;
      redobleTimer = setTimeout(golpe, 1000 / ritmo);
    };
    golpe();
  }

  return {
    desbloquear: function () { desbloquear(); cargarRedoble(); },
    aviso: function () { try { sonidoAviso(); } catch (e) {} },
    golpe: function (n) { try { sonidoGolpe(n); } catch (e) {} },
    redobleEmpezar: function () { try { redobleEmpezar(); } catch (e) {} },
    redobleParar: function () { try { redobleParar(); } catch (e) {} },
    tocar: function (tipo) {
      try { tipo === 'matricula' ? sonidoMatricula() : sonidoAbono(); } catch (e) {}
    },
    /** El destape entero: corta el redoble, platillo, y el sonido del tipo. */
    destape: function (tipo) {
      try { redobleParar(); sonidoPlatillo(); } catch (e) {}
      try { tipo === 'matricula' ? sonidoMatricula() : sonidoAbono(); } catch (e) {}
    }
  };
})();


/* ══════════════════════════════════════════════════════════════════════════
   Tema — claro por defecto, oscuro si lo eligió esta persona
   ══════════════════════════════════════════════════════════════════════════

   🔴 El tema ya viene puesto ANTES de que este archivo corra: lo hace un script
   chiquito en el <head> de index.html. Acá solo está el interruptor.

   Si esto lo hiciera app.js, que se carga con `defer`, la página se dibujaría con
   el claro y un instante después cambiaría entera — un parpadeo en cada carga, y
   proyectado en la reunión se ve roto.

   ⚠️ NO se consulta `prefers-color-scheme`: el dueño pidió que arranque en claro,
   punto. Mirar la preferencia del sistema dejaría a media oficina en oscuro sin
   haberlo elegido, y encima con la pantalla de reunión distinta para cada uno.
   ══════════════════════════════════════════════════════════════════════════ */
var Tema = (function () {
  var LLAVE = 'portal_tema';

  function actual() {
    return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  }

  function poner(t) {
    if (t === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
    else document.documentElement.removeAttribute('data-theme');
    /*
     * ⚠️ Guardar puede LANZAR (ventana privada, almacenamiento bloqueado). El tema
     * ya cambió en pantalla; que no se pueda recordar no puede tirar el clic.
     */
    try { localStorage.setItem(LLAVE, t); } catch (e) {}
  }

  return {
    actual: actual,
    alternar: function () { poner(actual() === 'dark' ? 'light' : 'dark'); Ruleta.tema(); }
  };
})();


/* ══════════════════════════════════════════════════════════════════════════
   Confeti
   ══════════════════════════════════════════════════════════════════════════ */
var Confeti = (function () {
  var DORADOS = ['#D97706', '#F59E0B', '#059669', '#10B981', '#FFD700', '#FDE047'];
  var lanzador = null;

  /*
   * 🔴 El confeti se dibuja en un lienzo PROPIO, adentro de la sala (`#confetiLienzo`).
   *
   * canvas-confetti, llamado a secas, pega su lienzo en el <body>. En pantalla
   * completa el navegador dibuja SOLO lo que está adentro del elemento maximizado —
   * la sala—, así que en la pantalla que se PROYECTA el confeti no se veía nunca. Sin
   * ningún error: en la computadora de cada uno, fuera de pantalla completa, salía
   * perfecto.
   */
  function disparar(opts) {
    if (typeof window.confetti !== 'function') return;   // el CDN no cargó: se sigue sin papelitos
    if (!lanzador) {
      var lienzo = document.getElementById('confetiLienzo');
      lanzador = lienzo && typeof window.confetti.create === 'function'
        ? window.confetti.create(lienzo, { resize: true })
        : window.confetti;
    }
    try { lanzador(opts); } catch (e) {}
  }

  /** Matrícula: cinco ráfagas doradas y dos cañones; abono: una ráfaga más chica. */
  function tirar(tipo) {
    var base = { origin: { y: 0.7 }, colors: DORADOS };
    var rafaga = function (proporcion, extra, total) {
      disparar(Object.assign({}, base, extra, { particleCount: Math.floor(total * proporcion) }));
    };
    if (tipo === 'matricula') {
      rafaga(0.25, { spread: 26, startVelocity: 55 }, 200);
      rafaga(0.2, { spread: 60 }, 200);
      rafaga(0.35, { spread: 100, decay: 0.91, scalar: 1.1 }, 200);
      rafaga(0.1, { spread: 120, startVelocity: 25, decay: 0.92, scalar: 1.3 }, 200);
      rafaga(0.1, { spread: 120, startVelocity: 45 }, 200);
      setTimeout(function () {
        disparar({ particleCount: 50, angle: 60, spread: 55, origin: { x: 0, y: 0.75 }, colors: DORADOS });
        disparar({ particleCount: 50, angle: 120, spread: 55, origin: { x: 1, y: 0.75 }, colors: DORADOS });
      }, 250);
    } else {
      rafaga(1, { spread: 70 }, 80);
    }
  }
  return { tirar: tirar };
})();


/* ══════════════════════════════════════════════════════════════════════════
   UI — helpers de pantalla
   ══════════════════════════════════════════════════════════════════════════ */
var UI = (function () {
  function $(sel) { return document.querySelector(sel); }
  function id(x) { return document.getElementById(x); }

  /** Todo lo que viene de la hoja pasa por acá antes de tocar innerHTML. */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function mostrar(el, si) {
    if (!el) return;
    el.classList.toggle('oculto', !si);
  }

  var ICONO = { ok: 'check_circle', error: 'error', info: 'info' };

  /**
   * Rastro en la consola de las decisiones que MUEVEN al usuario de lugar.
   *
   * 🔴 No es depuración olvidada: es lo único que contesta "¿por qué me sacó de la
   * sala?" cuando pasa en una reunión de verdad. Los carteles duran segundos y la
   * persona está mirando el video, no la esquina; el registro del navegador queda.
   *
   * Va con prefijo fijo para que se pueda filtrar escribiendo `[portal]` en la
   * consola, entre lo que escriban las librerías de terceros.
   *
   * Se anota SOLO lo que decide algo —entrar a una sala, salir, quién es
   * anfitrión— y nunca datos de personas ni el enlace de la reunión.
   */
  function rastro(que, detalle) {
    try {
      console.log('[portal] ' + que, detalle === undefined ? '' : detalle);
    } catch (e) {}
  }

  /**
   * @param {number} [ms] Cuánto queda en pantalla. Sin esto, todos duran lo mismo
   *   y un aviso que EXPLICA POR QUÉ pasó algo se va antes de que la persona
   *   termine de mirar la pantalla. Le pasó al dueño: lo sacó de una sala, vio un
   *   cartel y no llegó a leerlo — así que no se pudo saber si lo había sacado el
   *   portal o la videollamada.
   */
  function toast(mensaje, tipo, ms) {
    tipo = tipo || 'info';
    var cont = id('toasts');
    if (!cont) return;
    var el = document.createElement('div');
    el.className = 'toast toast-' + tipo;
    el.innerHTML = '<span class="material-symbols-rounded">' + ICONO[tipo] + '</span><span>' + esc(mensaje) + '</span>';
    cont.appendChild(el);
    setTimeout(function () {
      el.classList.add('saliendo');
      setTimeout(function () { el.remove(); }, 220);
    }, ms || (tipo === 'error' ? 6000 : 3800));
  }

  /** "Natalia Romay" → "NR". Lo que se muestra cuando no hay foto cargada. */
  function iniciales(nombre) {
    var p = String(nombre || '').trim().split(/\s+/).filter(Boolean);
    if (!p.length) return '?';
    return (p[0][0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
  }

  /**
   * Avatar de una persona: su foto, o sus iniciales.
   *
   * ⚠️ Las fotos son enlaces de Drive (drive.google.com/thumbnail?id=…) y dependen
   * de que ese archivo esté compartido. Si uno no carga, se cae a las iniciales en
   * vez de dejar el ícono de imagen rota: media empresa sin foto se vería peor que
   * media empresa con iniciales.
   */
  function avatar(foto, nombre, clase) {
    var cls = 'avatar' + (clase ? ' ' + clase : '');
    /*
     * 🔴 Las iniciales van SIEMPRE, y la foto las tapa cuando termina de cargar.
     *
     * Al revés —foto primero, iniciales solo si falla— el círculo se ve VACÍO todo
     * el tiempo que tarda la descarga. Son fotos de Drive: en la oficina cargan al
     * instante, pero con internet flojo se ve un hueco, y el internet flojo es
     * justo el de la reunión. Así nunca hay un momento sin nada.
     *
     * Si la imagen no llega, se saca y quedan las iniciales, que ya estaban.
     */
    return '<span class="' + cls + '"><i>' + esc(iniciales(nombre)) + '</i>' +
      (foto ? '<img src="' + esc(foto) + '" alt="" loading="lazy" onerror="this.remove()">' : '') +
      '</span>';
  }

  /*
   * 🔴 Formato de 24 HORAS, siempre.
   *
   * `es-BO` sin `hour12:false` devuelve "03:02 p. m." — y la oficina habla de las
   * 8:00 y las 14:00, igual que el manual y que el modelo operativo. Justo en la
   * pantalla que existe para que nadie discuta una hora, un "p. m." obliga a
   * traducir mentalmente y deja lugar a la duda que veníamos a sacar. De paso,
   * ese formato termina en punto y dejaba un ".." al lado del texto.
   */
  /*
   * 🔴 Y en HORA DE BOLIVIA, no la del dispositivo (oct 2026). Sin `timeZone`, una
   * compu con la zona horaria mal puesta —o alguien conectado desde afuera— veía
   * «Ingreso 12:02» donde la planilla dice 08:02: justo en la pantalla de la
   * puntualidad. El servidor ya escribe todo en America/La_Paz (`horaDe_`).
   */
  function hora(ts) {
    if (!ts) return '—';
    var d = new Date(ts);
    return d.toLocaleTimeString('es-BO', { hour: '2-digit', minute: '2-digit', hour12: false,
                                           timeZone: 'America/La_Paz' });
  }

  /*
   * 🔴 CONFIRMAR EN LA PÁGINA, NUNCA CON window.confirm (dic 2026).
   *
   * Con el Portal metido en el Sites (un marco de otro origen), Chrome bloquea confirm()
   * EN SILENCIO y devuelve «no»: «Tomar la sala» se hundía y no pasaba nada, sin cartel ni
   * error. Esto esconde el botón y pone en su lugar la pregunta con «Sí, …» y «Cancelar».
   *   o = { pregunta (texto), siHtml (el botón «Sí», con su icono ESCRITO), claseSi, idSi, idNo }
   *   alConfirmar(botonSi, cerrar) — «cerrar()» saca la pregunta y devuelve el botón.
   * Un segundo toque mientras pregunta no hace nada. ⚠️ Los botones son type="button": en un
   * <form> un botón sin tipo lo mandaría.
   */
  function confirmarAlLado(btn, o, alConfirmar) {
    if (!btn || !btn.parentNode) return;
    if (btn.nextElementSibling && btn.nextElementSibling.classList.contains('confirmar-linea')) return;
    var caja = document.createElement('div');
    caja.className = 'confirmar-linea';
    caja.setAttribute('role', 'group');
    caja.innerHTML = '<p class="confirmar-pregunta">' + esc(o.pregunta) + '</p>' +
      '<div class="confirmar-botones">' +
        '<button type="button" class="' + (o.claseSi || 'btn btn-primario') + '" id="' + o.idSi + '">' + o.siHtml + '</button>' +
        '<button type="button" class="btn btn-fantasma" id="' + o.idNo + '">Cancelar</button>' +
      '</div>';
    caja._boton = btn;
    btn.parentNode.insertBefore(caja, btn.nextSibling);
    mostrar(btn, false);
    var cerrar = function () {
      if (caja.parentNode) caja.parentNode.removeChild(caja);
      mostrar(btn, true);
    };
    caja.querySelector('#' + o.idNo).onclick = function () { cerrar(); btn.focus(); };
    var si = caja.querySelector('#' + o.idSi);
    si.onclick = function () { alConfirmar(si, cerrar); };
    si.focus();
  }

  /** Saca toda pregunta abierta dentro de `cont` (al abrir otra cosa en el mismo lugar). */
  function confirmarCerrar(cont) {
    if (!cont) return;
    Array.prototype.forEach.call(cont.querySelectorAll('.confirmar-linea'), function (c) {
      if (c._boton) mostrar(c._boton, true);
      if (c.parentNode) c.parentNode.removeChild(c);
    });
  }

  return { $: $, id: id, esc: esc, mostrar: mostrar, toast: toast, rastro: rastro,
           hora: hora, avatar: avatar, iniciales: iniciales,
           confirmarAlLado: confirmarAlLado, confirmarCerrar: confirmarCerrar };
})();



/* ══════════════════════════════════════════════════════════════════════════
   Pozo — lo que cada uno deja cargado para que se cante en la reunión
   ══════════════════════════════════════════════════════════════════════════

   🔴 Existe para matar la carrera contra el reloj. Hasta sep 2026 había que
   apretar "¡Tengo Matrícula!" DENTRO de los 30 segundos del conteo: quien tenía
   internet lento perdía su venta por medio segundo, delante de toda la filial y
   sin forma de reclamar.

   Ahora se carga antes —tranquilo, desde el celular, cuando se quiera— y el
   anfitrión saca una por pulsación.

   ⚠️ Las reglas que DECIDEN viven en el servidor: que el lead esté en MATRICULA o
   ABONO, que no se cargue lo mismo dos veces, y que el detalle salga de la
   planilla del CRM. Acá solo se pide y se muestra.
   ══════════════════════════════════════════════════════════════════════════ */
var Pozo = (function () {
  /*
   * ══════════════════════════════════════════════════════════════════════════
   * MI PRODUCCIÓN (sep 2026, paso 3): el pozo vive en la PÁGINA, no en un cuadro.
   * ══════════════════════════════════════════════════════════════════════════
   *
   * Orden de lo más rápido a lo más lento (decisión del dueño): lo que ya está en el
   * pozo; las listas del CRM, que se cargan con un toque; buscar por teléfono; y la
   * carga a mano, plegada.
   *
   * ⚠️ Solo se repintan las LISTAS (#pozoCuerpo, #pozoListas, #pozoBuscarRes). Los
   * formularios son fijos en el HTML: repintarlos le borraría a la persona lo que
   * está escribiendo cada vez que llega un sondeo.
   */
  var P = { pendientes: [], destapadas: [], enviando: false, recientes: null, recientesError: '', buscado: null };

  function cuantas() { return P.pendientes.length; }

  function aplicar(pozo) {
    if (!pozo) return;
    P.pendientes = pozo.pendientes || [];
    P.destapadas = pozo.destapadas || [];
    pintarMio();
    Sala.repintarFestejo();
  }

  function refrescar() {
    return API.get({ accion: 'pozoMio', token: Sesion.token })
      .then(function (r) { if (r && r.ok) aplicar(r.pozo); })
      .catch(function () { /* el pozo no puede tirar abajo la sala */ });
  }

  /* ⚠️ Si no se pudo leer el CRM, la lista LO DICE en vez de mostrarse vacía: "no
     hay ninguna sin cargar" le decía a la persona que ya había cargado todo. */
  /*
   * ⚠️ `silencioso` = el refresco de fondo (volver a la pestaña, el reloj de 2 min):
   * no borra la lista para poner «Buscando…» ni la cambia por un error si ya había
   * una. Si parpadeara cada dos minutos, la persona perdería de vista el botón que
   * iba a tocar.
   */
  function pedirRecientes(silencioso) {
    if (!silencioso) {
      P.recientes = null;
      P.recientesError = '';
      pintarListas();
    }
    P.recientesPedido = Date.now();
    return API.get({ accion: 'pozoRecientes', token: Sesion.token })
      .then(function (r) {
        if (r && r.ok) { P.recientes = r.items || []; P.recientesError = ''; return; }
        if (silencioso && P.recientes) return;
        P.recientes = [];
        P.recientesError = (r && r.message) || 'No se pudo leer el CRM.';
      })
      .catch(function (e) {
        if (silencioso && P.recientes) return;
        P.recientes = [];
        P.recientesError = (e && e.message) || 'Error de conexión.';
      })
      .then(pintarListas);
  }

  /*
   * 🔴 LAS LISTAS DEL CRM SE REFRESCAN SOLAS (oct 2026). Antes se pedían UNA vez al
   * entrar a la sala: quien registraba la matrícula en el CRM con la sala ya abierta
   * —lo normal: termina la videollamada, llena el formulario y vuelve— no la veía en
   * «Listas para cantar» hasta salir y volver a entrar, y lo leía como que el portal
   * no traía la matrícula. Ahora se piden al volver a esta pestaña (que es justo
   * cuando viene de llenar el formulario) y cada 2 min mientras se la mira.
   *
   * ⚠️ Con un freno de 20 s entre pedidos: ir y volver de Meet varias veces seguidas
   * no puede mandar una lectura de la planilla del CRM por cada vuelta.
   */
  var POZO_REFRESCO_MS = 2 * 60 * 1000;
  var POZO_FRENO_MS = 20 * 1000;

  function alVolver() {
    if (!P.activo || document.hidden) return;
    if (Date.now() - (P.recientesPedido || 0) < POZO_FRENO_MS) return;
    refrescar();
    pedirRecientes(true);
  }

  /** Al entrar a una sala: lo mío y las listas del CRM. */
  function entrar() {
    P.buscado = null;
    P.activo = true;
    pintarBuscado();
    refrescar();
    pedirRecientes();
    clearInterval(P.timer);
    P.timer = setInterval(alVolver, POZO_REFRESCO_MS);
  }

  function chip(tipo) {
    return '<span class="chip ' + (tipo === 'matricula' ? 'chip-mat' : 'chip-abono') + '">' +
      (tipo === 'matricula' ? 'Matrícula' : 'Abono') + '</span>';
  }

  /** Una tarjeta de producción: tipo, plan, usuario(s), titular, ciudad y teléfono. */
  function tarjeta(it, derecha) {
    var usuarios = [it.alumno, it.alumno2].filter(function (x) { return !!x; });
    var plan = it.planTxt !== undefined ? it.planTxt : it.plan;
    return '<div class="pozo-tarjeta">' +
      '<div class="pt-cab">' + chip(it.tipo) +
        // Otro estudiante del mismo cliente (oct 2026): se canta aparte, y acá se nota por qué
        // el mismo cliente aparece dos veces.
        (it.adicional ? '<span class="chip">Otro estudiante</span>' : '') +
        (plan ? '<span class="pt-plan">' + UI.esc(plan) + '</span>' : '') +
        '<span class="pt-der">' + (derecha || '') + '</span>' +
      '</div>' +
      '<p class="pt-usuario"><span>' + (usuarios.length > 1 ? 'Usuarios' : 'Usuario') + ':</span> ' +
        (usuarios.length ? UI.esc(usuarios.join(' y ')) : '<em>(sin nombre del usuario)</em>') + '</p>' +
      (it.titular ? '<p class="pt-linea">Titular: ' + UI.esc(it.titular) + '</p>' : '') +
      '<p class="pt-linea">' + [it.origen ? 'Origen: ' + UI.esc(it.origen) : '', it.ciudad ? UI.esc(it.ciudad) : '',
        it.telefono ? 'Tel: ' + UI.esc(it.telefono) : '']
        .filter(function (x) { return !!x; }).join(' · ') + '</p>' +
      /* Desde oct 2026 el upline carga la venta de su gente: a nombre de quién va (la ve el
         jefe) y quién la cargó (la ve el asesor). En el festejo sale siempre el asesor. */
      ((it.de || it.cargadaPor) ? '<p class="pt-linea pt-quien">' + [
        it.de ? 'A nombre de <b>' + UI.esc(it.de) + '</b>' : '',
        it.cargadaPor ? 'La cargó <b>' + UI.esc(it.cargadaPor) + '</b>' : ''
      ].filter(function (x) { return !!x; }).join(' · ') + '</p>' : '') +
    '</div>';
  }

  /** Mi producción en el pozo: lo que espera (con Quitar) y lo que se cantó hoy. */
  function pintarMio() {
    var c = UI.id('pozoCuerpo');
    if (!c) return;
    var html = P.pendientes.map(function (it) {
      // La saca solo quien la cargó. Sin el campo (servidor viejo), como antes: todo era propio.
      return tarjeta(it, '<span class="chip chip-azul">En el pozo</span>' + (it.puedeQuitar === false ? '' :
        '<button class="btn pt-quitar" data-quitar="' + UI.esc(it.id) + '" title="Sacar del pozo">' +
          '<span class="material-symbols-rounded">cancel</span> Quitar</button>'));
    }).join('') + P.destapadas.map(function (it) {
      return tarjeta(it, '<span class="chip chip-verde"><span class="material-symbols-rounded">check_circle</span> ' +
        'Cantada' + (it.cantada ? ' · ' + UI.esc(it.cantada) : '') + '</span>');
    }).join('');
    c.innerHTML = html || '<p class="pozo-vacio">No tiene producción cargada.</p>';
    Array.prototype.forEach.call(c.querySelectorAll('[data-quitar]'), function (b) {
      b.onclick = function () { quitar(b.getAttribute('data-quitar'), b); };
    });
  }

  /* 🔴 Lleva el ID de la matrícula: un mismo lead puede tener varias (otro estudiante), y
     con solo el teléfono el servidor cargaba siempre la misma. */
  function botonCargar(it) {
    return '<button class="btn btn-verde btn-bloque pt-cargar" data-toque="' + UI.esc(it.telefono) + '"' +
      ' data-tipo="' + UI.esc(it.tipo) + '" data-mat="' + UI.esc(it.matId || '') + '">' +
      '<span class="material-symbols-rounded">add_circle</span> Cargar al pozo</button>';
  }

  function conectarToques(c) {
    Array.prototype.forEach.call(c.querySelectorAll('[data-toque]'), function (b) {
      b.onclick = function () {
        cargar({ tipo: b.getAttribute('data-tipo'), telefono: b.getAttribute('data-toque'),
                 matId: b.getAttribute('data-mat') || '' }, b);
      };
    });
  }

  /** Listas para cantar: lo del CRM de las últimas 48 h que TODAVÍA no está en el pozo. */
  function pintarListas() {
    var c = UI.id('pozoListas');
    if (!c) return;
    var html;
    if (P.recientes === null) html = '<p class="pozo-vacio">Buscando en el CRM…</p>';
    else if (P.recientesError) {
      html = '<p class="pozo-vacio pozo-error">No se pudo revisar el CRM: ' + UI.esc(P.recientesError) +
        ' Puede buscarla por teléfono o cargarla a mano.</p>';
    }
    else if (!P.recientes.length) html = '<p class="pozo-vacio">No hay ninguna sin cargar.</p>';
    else html = P.recientes.map(function (it) { return tarjeta(it) + botonCargar(it); }).join('');
    c.innerHTML = html;
    conectarToques(c);
  }

  /** Buscar por teléfono: muestra lo que el CRM tiene, ANTES de cargar. */
  function buscar() {
    var tel = UI.id('pozoBuscarTel').value;
    P.buscado = { cargando: true };
    pintarBuscado();
    API.get({ accion: 'pozoBuscar', token: Sesion.token, telefono: tel })
      .then(function (r) {
        P.buscado = r && r.ok ? { item: r.encontrado } : { error: (r && r.message) || 'No se encontró.' };
      })
      .catch(function (e) { P.buscado = { error: (e && e.message) || 'Error de conexión.' }; })
      .then(pintarBuscado);
  }

  function pintarBuscado() {
    var c = UI.id('pozoBuscarRes');
    if (!c) return;
    var b = P.buscado;
    if (!b) { c.innerHTML = ''; return; }
    if (b.cargando) { c.innerHTML = '<p class="pozo-vacio">Buscando…</p>'; return; }
    if (b.error) { c.innerHTML = '<p class="pozo-vacio pozo-error">' + UI.esc(b.error) + '</p>'; return; }
    c.innerHTML = tarjeta(b.item) + (b.item.yaCargada
      ? '<p class="pozo-vacio">' + (b.item.de ? 'Ya está en el pozo, esperando turno.' : 'Ya está en su pozo, esperando turno.') + '</p>'
      : botonCargar(b.item));
    conectarToques(c);
  }

  function cargar(datos, boton) {
    if (P.enviando) return Promise.resolve(false);
    P.enviando = true;
    if (boton) boton.disabled = true;
    return API.post({
      accion: 'pozoCargar', token: Sesion.token,
      tipo: datos.tipo, telefono: datos.telefono,
      alumno: datos.alumno || '', alumno2: datos.alumno2 || '', titular: datos.titular || '',
      ciudad: datos.ciudad || '', plan: datos.plan || '', usuarios: datos.usuarios || '',
      matId: datos.matId || '',
      // Desde la lista del equipo se carga por el ID del lead (esa lista no trae su teléfono).
      leadId: datos.leadId || ''
    }).then(function (r) {
      if (!r || !r.ok) { UI.toast((r && r.message) || 'No se pudo cargar.', 'error', 7000); return false; }
      UI.toast(r.a ? 'Cargada a nombre de ' + r.a + '. En el festejo sale con su nombre y su foto.'
                   : 'Cargada. Se canta cuando el anfitrión pida producción.', 'ok');
      if (r.aviso) UI.toast(r.aviso, 'info', 6000);
      aplicar(r.pozo);
      P.buscado = null;
      pintarBuscado();
      pedirRecientes();
      return true;
    }).catch(function (e) {
      UI.toast((e && e.message) || 'Error de conexión.', 'error');
      return false;
    }).then(function (cargada) {
      P.enviando = false;
      if (boton && boton.isConnected) boton.disabled = false;
      return cargada === true;
    });
  }

  function quitar(id, boton) {
    if (P.enviando) return;
    P.enviando = true;
    if (boton) boton.disabled = true;
    API.post({ accion: 'pozoQuitar', token: Sesion.token, id: id })
      .then(function (r) {
        if (!r || !r.ok) { UI.toast((r && r.message) || 'No se pudo quitar.', 'error'); return; }
        aplicar(r.pozo);
        pedirRecientes();
      })
      .catch(function (e) { UI.toast((e && e.message) || 'Error de conexión.', 'error'); })
      .then(function () { P.enviando = false; if (boton && boton.isConnected) boton.disabled = false; });
  }

  var marcado = function (nombre) { var el = UI.$('input[name="' + nombre + '"]:checked'); return el ? el.value : ''; };

  /** Con «2x1» aparece el segundo usuario: el CRM guarda uno solo, el otro lo escribe quien carga. */
  function alCambiarPlan() {
    var dos = marcado('pozoPlan') === '2';
    UI.mostrar(UI.id('pozoAlumno2Campo'), dos);
    UI.id('pozoAlumnoEtq').firstChild.textContent = dos ? 'Usuario 1 ' : 'Usuario ';
  }

  /*
   * ⚠️ Lo que escribió la persona QUEDA en el formulario si la carga se rechaza: que
   * corrija solo lo que haga falta. Se limpia recién cuando se cargó.
   */
  function cargarDelForm() {
    var campos = ['pozoTel', 'pozoAlumno', 'pozoAlumno2', 'pozoTitular', 'pozoCiudad'];
    var usuarios = marcado('pozoPlan') || '1';
    cargar({
      tipo: marcado('pozoTipo'),
      telefono: UI.id('pozoTel').value,
      alumno: UI.id('pozoAlumno').value,
      alumno2: usuarios === '2' ? UI.id('pozoAlumno2').value : '',
      titular: UI.id('pozoTitular').value,
      ciudad: UI.id('pozoCiudad').value,
      plan: marcado('pozoPlazo'),
      usuarios: usuarios
    }, UI.id('btnPozoGuardar')).then(function (cargada) {
      if (!cargada) return;
      campos.forEach(function (id) { UI.id(id).value = ''; });
    });
  }

  /** Los formularios fijos se conectan UNA vez, al arrancar. */
  function conectar() {
    UI.id('btnPozoGuardar').addEventListener('click', cargarDelForm);
    UI.id('btnPozoBuscar').addEventListener('click', buscar);
    UI.id('pozoBuscarTel').addEventListener('keydown', function (e) { if (e.key === 'Enter') buscar(); });
    Array.prototype.forEach.call(document.querySelectorAll('input[name="pozoPlan"]'), function (r) {
      r.addEventListener('change', alCambiarPlan);
    });
  }

  return {
    cuantas: cuantas, refrescar: refrescar, entrar: entrar, conectar: conectar, alVolver: alVolver,
    // La usa la lista del equipo (el jefe carga la venta de su gente, oct 2026).
    cargar: cargar,
    /* ⚠️ Al salir de la sesión: la pantalla del pozo no puede quedar mostrando lo de
       la sesión anterior. */
    limpiar: function () {
      P.activo = false;
      clearInterval(P.timer); P.timer = null;
      P.pendientes = []; P.destapadas = []; P.recientes = null; P.recientesError = ''; P.buscado = null;
      ['pozoCuerpo', 'pozoListas', 'pozoBuscarRes'].forEach(function (id) { var c = UI.id(id); if (c) c.innerHTML = ''; });
    }
  };
})();


/* ══════════════════════════════════════════════════════════════════════════
   Sala — el corazón: polling, llamada y festejo
   ══════════════════════════════════════════════════════════════════════════ */
var Sala = (function () {
  var S = {
    sala: null,          // {id, nombre, ...}
    estado: null,        // última respuesta de estadoSala
    ultimoDestape: null, // rondaId:revelados ya festejado, para no repetirlo en cada poll
    timerPoll: null,
    timerTick: null,
    timerAsis: null,
    enReunion: false,   // apretó "Entrar a la reunión" (ver Sala.alEntrarAReunion)
    // Sube en cada `salir()`: un pedido que vuelve de la visita ANTERIOR no toca la actual.
    visita: 0,
    enviando: false,
    genMando: 0,         // sube al cambiar quién conduce: ver `refrescarTrasCambio`
    tomando: null,       // texto del botón mientras viaja un pedido de tomar la sala: ver `botonOcupado`
    asisValidada: false, // asistencia ya registrada EN ESTA SALA
    redCaida: false,     // para no repetir el aviso de conexión en cada sondeo
    asisFaltan: null,
    asisIngreso: null,   // a qué hora quedó registrado (lo dice el servidor)
    asisTarde: false,    // …y si esa hora llegó tarde a la reunión
    ultimoItem: null,    // para el botón de repetir sirena
    ceroPedido: null,    // finTs para el que ya se pidió la consulta del segundo cero
    /* La tarjeta del HISTORIAL que el anfitrión eligió volver a mostrar (su número de
       orden), o null = la de ahora. Es local: no toca el pozo ni a nadie más. */
    verOrdinal: null,
    rondaVista: null,    // rondaId de la última ronda vista: al cambiar, se olvida `verOrdinal`
    ultimoGolpe: null,   // rondaId:golpe ya sonado, para que cada golpe suene UNA vez
    pidiendo: false,     // «Pedir producción» o «Cargar pozo» viajando (ver `pedirProduccion`)
    cargandoPozo: false, // …y cuál de los dos, para el botón
    ignorarRonda: null,  // {id, hasta}: la ronda de ANTES de apretar, que ya no puede volver
    rtt: 0,              // cuánto tarda una consulta de ida y vuelta (promedio): ver `tick`
    destapeEnVuelo: 0,    // preguntas adelantadas del destape en vuelo (ver `tick`)
    destapeUltimo: 0,
    cerrandoCancion: false,
    cancionCerradaHasta: 0
  };

  /* ── ciclo de vida ─────────────────────────────────────────────────── */

  function entrar(salaId) {
    salir();
    S.sala = { id: salaId };
    // Hasta que llegue la primera respuesta no se sabe el nombre. Sin esto queda
    // el título de la sala ANTERIOR unos segundos, que es peor que no decir nada.
    UI.id('salaTitulo').textContent = 'Cargando…';
    UI.id('salaManager').textContent = '';
    UI.id('asistenciaCuerpo').innerHTML = '';   // el «no registra asistencia» era de la sala anterior
    S.ultimoDestape = null;
    // ⚠️ La asistencia se cuenta POR SALA. Sin este reset, quien pasa de una sala
    // a otra arrastra el "ya validada" de la anterior y su asistencia a la segunda
    // reunión no se registra nunca — sin ningún error a la vista.
    S.asisValidada = false;
    S.asisFaltan = null;
    S.asisIngreso = null;
    S.asisTarde = false;
    S.asisNoCuenta = '';   // la reunión anterior podía no ser la de ingreso; esta, sí
    S.redCaida = false;
    S.ceroPedido = null;
    S.verOrdinal = null;
    S.rondaVista = null;
    S.ultimoGolpe = null;
    S.pidiendo = false;
    S.cargandoPozo = false;
    S.ignorarRonda = null;
    S.destapeEnVuelo = 0;
    S.destapeUltimo = 0;
    S.cerrandoCancion = false;
    S.cancionCerradaHasta = 0;
    S.verif = null;
    // "Ya se decidió algo sobre esta sala en esta visita". Ver `autoTomarSala`.
    S.autoTomaResuelta = false;
    /*
     * ⚠️ El pozo se pide UNA vez al entrar, no en cada sondeo: es una lectura de
     * hoja y el contenido solo cambia cuando esta persona carga o quita algo —o
     * cuando el anfitrión destapa, que ya trae su propio repintado.
     */
    Pozo.entrar();
    // Quien tiene gente a cargo ve además la pestaña «Mi equipo» (paso 4). Un asesor no.
    Equipo.entrarSala();
    poll();
    /*
     * ⚠️ 250 ms y no 1 s. El tick solo trabaja durante la llamada (el resto del
     * tiempo sale en la primera línea), y ahí cada golpe dura ~1,5 s: con un tick
     * de un segundo, un golpe se quedaría en pantalla 1 o 2 s según en qué momento
     * cayera, y la cuenta de la pantalla proyectada sonaría a tropiezos.
     */
    S.timerTick = setInterval(tick, 250);
    // Lo que dijo el jefe: al entrar y cada 3 min (el jefe revisa durante la reunión).
    pedirVerif();
    S.timerVerif = setInterval(pedirVerif, 3 * 60 * 1000);
  }

  function salir() {
    // Va acá y no en el botón "Salas": por esta función pasan TODOS los caminos de
    // salida —colgar, cerrar sesión, la sesión vencida, cambiar de sala— y cualquiera
    // de ellos deja la pantalla completa puesta sobre una vista escondida.
    Pantalla.apagar();
    // ⚠️ Y el título vuelve a lo que era: si no, quien sale en mitad de una ronda
    // se queda con la pestaña gritando "¡PRODUCCIÓN!" para siempre.
    tituloSegunRonda(false);
    Pozo.limpiar();
    Equipo.salirSala();
    // La franja vuelve y los botones del encabezado se van: la próxima sala decide de nuevo.
    modoCompacto(false);
    clearTimeout(S.timerPoll); clearInterval(S.timerTick); clearInterval(S.timerAsis); clearInterval(S.timerVerif);
    S.timerPoll = S.timerTick = S.timerAsis = null;
    S.enReunion = false;
    // El redoble corre con su propio temporizador: salir en plena llamada lo dejaría
    // sonando en una pantalla que ya no muestra nada.
    Audio_.redobleParar();
    UI.mostrar(UI.id('escenario'), false);
    /*
     * 🔴 Un pedido colgado de esta sala no puede trabar la próxima (dic 2026): con `enviando`
     * en true, todo clic de la sala nueva se descartaba en silencio. `visita` sube para que,
     * cuando ese pedido vuelva, no toque el estado de la sala nueva (ver `accion`).
     */
    S.enviando = false;
    S.tomando = null;
    S.cerrandoCancion = false;
    S.cancionCerradaHasta = 0;
    S.visita++;
    S.sala = null; S.estado = null;
  }

  /* ── polling ───────────────────────────────────────────────────────── */

  /*
   * 🔴 UNA sola consulta en vuelo y UNA sola cadena de sondeo. No es prolijidad.
   *
   * Tres lugares piden una consulta inmediata además del temporizador: el tick
   * cuando el reloj llega a cero, cada acción del usuario, y la confirmación del
   * moderador. Sin el freno de `enVuelo`, cualquiera de esos disparado mientras
   * ya había una consulta en curso deja DOS cadenas corriendo: cada una agenda su
   * propio temporizador al terminar y la segunda pisa la referencia de la
   * primera, que queda armada igual y ya nadie puede cancelar.
   *
   * Se duplica en cada segundo cero, o sea una vez por ronda: 2 cadenas, 4, 8…
   * A la quinta ronda son 32 consultas cada 2 segundos contra un Apps Script que
   * admite 30 ejecuciones simultáneas. El portal se pone lento y empieza a fallar
   * justo cuando más se lo usa, y el motivo no se ve por ningún lado.
   */
  /*
   * 🔴 Por VISITA (31-dic-2026), igual que el latido: con una sola marca para todas las salas,
   * la consulta de la sala anterior frenaba la de la nueva y su respuesta la devolvía a ella
   * (`aplicar` escribe `S.sala`), así que la asistencia se seguía contando en la sala equivocada.
   */
  var enVuelo = 0;   // la visita cuya consulta está viajando (0 = ninguna)

  function poll() {
    if (!S.sala || enVuelo === S.visita) return;
    // El participante con la pestaña escondida no pregunta: está en Meet y su pantalla
    // no muestra el festejo. La cadena se corta acá y la reanuda `alVolverAlFrente`.
    if (document.hidden && S.estado && !S.estado.soyAnfitrion) return;
    var visita = enVuelo = S.visita;
    var t0 = Date.now(), gen = S.genMando;
    API.get({ accion: 'estadoSala', token: Sesion.token, salaId: S.sala.id })
      .then(function (r) {
        if (visita !== S.visita) return;   // salió de esa sala: su estado no es el de esta
        if (!r || !r.ok) { avisarCaida((r && r.message) || 'No se pudo leer la sala.'); return; }
        medirViaje(Date.now() - t0);
        avisarRecuperada();
        if (gen !== S.genMando) return;   // salió antes de cambiar el mando: ver `refrescarTrasCambio`
        if (respuestaVieja(r)) return;
        aplicar(r);
      })
      .catch(function (e) { if (visita === S.visita) avisarCaida(e.message || 'Error de conexión.'); })
      .then(function () {
        if (enVuelo === visita) enVuelo = 0;
        if (visita !== S.visita) return;               // la sala nueva tiene su propia cadena
        clearTimeout(S.timerPoll);                     // por si quedó alguno vivo
        S.timerPoll = setTimeout(poll, cadencia());
      });
  }

  /** Promedio de cuánto tarda una consulta: de ahí sale cuándo adelantar el pedido del destape. */
  function medirViaje(ms) {
    if (!(ms > 0) || ms > 30000) return;
    S.rtt = S.rtt ? Math.round(S.rtt * 0.7 + ms * 0.3) : ms;
  }

  /*
   * ══════════════════════════════════════════════════════════════════════════
   * 🔴 UNA RESPUESTA QUE LLEGA TARDE NO PUEDE HACER RETROCEDER LA CEREMONIA (oct 2026).
   * ══════════════════════════════════════════════════════════════════════════
   *
   * Desde que la pantalla del anfitrión pinta la llamada en el acto (ver
   * `pedirProduccion`) y adelanta el pedido del destape (ver `tick`), hay más de una
   * consulta viajando a la vez, y Apps Script no garantiza que vuelvan en orden. Una
   * que salió ANTES del clic y vuelve después diría «no hay ronda», y la pantalla
   * proyectada saltaría de la llamada al reposo y de vuelta a la llamada — el «se
   * mezcla todo» que reportó el dueño.
   *
   * Dos reglas, las dos sobre lo que el servidor ya dijo:
   *   · la ronda que se veía al APRETAR no vuelve (por un rato: a las 13:00 el
   *     servidor sí puede volver legítimamente a «sin ronda»);
   *   · dentro de una MISMA ronda la fase no va para atrás (llamada → destape → fin).
   */
  function rangoFase(f) { return f === 'llamada' ? 1 : (f === 'reveal' || f === 'fin') ? 2 : 0; }

  function respuestaVieja(r) {
    var nueva = (r && r.ronda) || {};
    var ign = S.ignorarRonda;
    if (ign) {
      if (Date.now() > ign.hasta) S.ignorarRonda = null;
      else if ((nueva.rondaId || '') === ign.id) return true;
    }
    var actual = (S.estado && S.estado.ronda) || {};
    if (nueva.rondaId && nueva.rondaId === actual.rondaId) {
      if (rangoFase(nueva.fase) < rangoFase(actual.fase)) return true;
      if ((nueva.revelados || 0) < (actual.revelados || 0)) return true;
    }
    return false;
  }

  /**
   * Una consulta POR FUERA de la cadena del sondeo, para el destape del anfitrión.
   * La cadena puede tener una consulta en vuelo justo en el «¡a las tres!», y esperar
   * a que vuelva y a la siguiente dejaba la pantalla proyectada colgada 2-5 s.
   */
  function consultarAparte() {
    if (!S.sala) return Promise.resolve();
    // 🔴 La VISITA y no la sala: quien sale y vuelve a la misma sala tiene todavía viajando lo de antes.
    var visita = S.visita, t0 = Date.now(), gen = S.genMando;
    return API.get({ accion: 'estadoSala', token: Sesion.token, salaId: S.sala.id })
      .then(function (r) {
        if (visita !== S.visita || !r || !r.ok) return;
        medirViaje(Date.now() - t0);
        if (gen !== S.genMando) return;
        if (respuestaVieja(r)) return;
        aplicar(r);
      })
      .catch(function () { /* la cadena del sondeo sigue: esto era solo para llegar antes */ });
  }

  /**
   * Pedir una consulta YA, sin romper la cadena.
   *
   * Si justo hay una en vuelo, `poll()` no hace nada — y está bien: esa consulta
   * va a agendar la siguiente al terminar. Lo que NO se puede hacer es cancelar
   * el temporizador y quedarse sin nadie que agende el próximo, porque el panel
   * se congela en silencio.
   */
  function pollYa() {
    clearTimeout(S.timerPoll);
    S.timerPoll = null;
    poll();
  }

  /*
   * 🔴 DESPUÉS DE CAMBIAR QUIÉN CONDUCE, LA PANTALLA SE ENTERA EN EL ACTO (nov 2026).
   *
   * El dueño: «pongo mi contraseña pero no pasa nada; a veces sí, a veces no». La
   * sala SÍ cambiaba de mano. Lo que fallaba era esta pantalla: `pollYa()` no hace
   * nada si hay una consulta del sondeo en camino, y esa consulta había salido ANTES
   * del clic — volvía diciendo «conduce la otra persona», se pintaba, y quien no
   * conduce recién vuelve a preguntar a los 15 s.
   *
   * Dos piezas, y hacen falta las dos:
   *   · `genMando` sube: toda consulta que salió antes se DESCARTA al volver (poll y
   *     consultarAparte la comparan). Sin esto, la vieja pisa a la nueva si llega después.
   *   · una consulta aparte SALE YA, aunque el sondeo tenga una en vuelo.
   *
   * ⚠️ Solo para las acciones del mando (tomar, desplazar, liberar, abrir): el
   * festejo tiene sus propias reglas contra respuestas tardías (`respuestaVieja`).
   * Guard: verify-tomar-sala.mjs (fuerza el cruce con el ritmo de verdad).
   */
  function refrescarTrasCambio() {
    S.genMando++;
    if (enVuelo === S.visita) consultarAparte();
    else pollYa();
  }

  /*
   * El aviso de conexión se da UNA vez, no en cada intento.
   *
   * Dentro de una sala se pregunta cada 2-3,5 s: con el backend caído, avisar en
   * cada vuelta llena la pantalla de carteles rojos durante una reunión que suele
   * estar proyectada en la pared. Se avisa al caer, y se avisa al volver — que es
   * el dato que la persona necesita para saber si puede seguir trabajando.
   */
  function avisarCaida(mensaje) {
    if (S.redCaida) return;
    S.redCaida = true;
    UI.toast(mensaje, 'error');
  }

  function avisarRecuperada() {
    if (!S.redCaida) return;
    S.redCaida = false;
    UI.toast('Conexión restablecida.', 'ok');
  }

  /** ¿Hay algo que mirar en el panel ahora mismo? Cuenta regresiva o destape.
   *  Lo usan la cadencia del sondeo y la apertura automática del panel. */
  /*
   * El título de la pestaña grita mientras hay ronda.
   *
   * 🔴 Es lo ÚNICO del portal que se ve desde la pestaña de Meet. Con la reunión
   * afuera, el panel más lindo del mundo no sirve si está en una pestaña de fondo.
   *
   * ⚠️ Se guarda el título original en vez de escribirlo a mano: si mañana cambia
   * el <title>, esto lo sigue solo en vez de restaurar un texto que ya no es.
   */
  var TITULO_BASE = document.title;

  function tituloSegunRonda(hay) {
    try {
      document.title = hay ? '🔴 ¡PRODUCCIÓN! · ' + TITULO_BASE : TITULO_BASE;
    } catch (e) { /* un título que no se puede escribir no puede tirar el sondeo */ }
  }

  /*
   * ¿Hay FESTEJO ahora? La llamada, o los primeros segundos de un destape.
   *
   * 🔴 No es «hay una tarjeta en pantalla»: desde sep 2026 la tarjeta se queda hasta
   * la próxima pulsación, que pueden ser minutos de felicitaciones. Si esto siguiera
   * a la tarjeta, la pestaña gritaría «¡PRODUCCIÓN!» y el sondeo iría al ritmo rápido
   * durante media reunión. Lo decide el SERVIDOR (`enShow`), con su reloj, así todas
   * las pantallas cambian juntas.
   *
   * ⚠️ Sin `enShow` (un backend anterior, durante los minutos del despliegue) vale la
   * regla vieja: ahí la tarjeta todavía se iba sola.
   */
  function hayShow(est) {
    var r = est && est.ronda;
    if (!r) return false;
    if (typeof r.enShow === 'boolean') return r.enShow;
    return r.fase === 'llamada' || r.fase === 'reveal';
  }

  function cadencia() {
    var r = S.estado;
    if (!r || !r.soyAnfitrion) return Cfg.POLL_PARTICIPANTE_MS;
    if (hayShow(r)) return Cfg.POLL_ACTIVO_MS;
    return (r.sala && r.sala.enHorario === false) ? Cfg.POLL_FUERA_MS : Cfg.POLL_SALA_MS;
  }

  /*
   * ══════════════════════════════════════════════════════════════════════════
   * 🔴 EL SONIDO AUTOMÁTICO SUENA SOLO EN LA MÁQUINA DEL ANFITRIÓN (sep 2026).
   * ══════════════════════════════════════════════════════════════════════════
   *
   * Antes sonaba en TODOS los navegadores con el portal abierto, cada uno cuando su
   * propio sondeo se enteraba: en la oficina eran hasta 20 sirenas desfasadas 0 a 3
   * segundos. El festejo es UN momento colectivo y así sonaba como una feria.
   *
   * Ahora suena en la pantalla que el anfitrión comparte en Meet, y de ahí les
   * llega a todos — si comparte la PESTAÑA con «compartir audio» (ver el
   * recordatorio en su bloque de Producción).
   *
   * 🔴 Se lee `S.estado.soyAnfitrion` EN EL MOMENTO, nunca un valor guardado. Se
   * puede pasar a ser anfitrión a mitad de reunión (toma automática, desplazamiento,
   * rescate del ausente): quien la acaba de tomar tiene que empezar a sonar, y quien
   * la perdió, callarse.
   *
   * ⚠️ «Repetir sirena» NO pasa por acá: es un sonido que la persona PIDIÓ, y un
   * botón que no hace nada para el 95 % de la sala es peor que un poco de ruido.
   */
  function sonarSiAnfitrion(sonar) {
    if (S.estado && S.estado.soyAnfitrion) sonar();
  }

  function aplicar(r) {
    // Se lee ANTES de pisar S.estado: el aviso de la llamada y el título van por TRANSICIÓN.
    var showAntes = hayShow(S.estado);
    /*
     * 🔴 Si me sacaron la sala, tengo que enterarme por un cartel, no por deducirlo.
     *
     * Al desplazado el panel le cambia solo —el botón "Liberar la sala" se va y
     * aparece la ficha del otro— y sin aviso eso se lee como que el portal se rompió,
     * justo en la persona que estaba conduciendo la reunión.
     *
     * ⚠️ Se compara contra el estado ANTERIOR y se exige que HAYA otro anfitrión: al
     * liberar la sala uno mismo, `anfitrion` queda en null y ahí no hay nada que
     * avisar. Esa distinción es lo que evita el cartel absurdo de "le sacaron la
     * sala" cuando la soltó usted.
     */
    if (S.estado && S.estado.soyAnfitrion && !r.soyAnfitrion && r.anfitrion) {
      UI.toast(r.anfitrion.nombre + ' tomó el control de la sala.', 'info');
    }

    if (S.cancionCerradaHasta && Date.now() < S.cancionCerradaHasta &&
        S.estado && S.estado.cancion && S.estado.cancion.estado === 'cerrada' &&
        r.cancion && r.cancion.estado === 'abierta') {
      r.cancion = S.estado.cancion;
    }

    S.estado = r;
    S.sala = r.sala;

    autoTomarSala(r);

    // El título se escribe en CADA respuesta, no solo en la primera. Antes iba
    // atado a un flag de "primera consulta": si esa fallaba —justo lo que pasa con
    // la red floja— el encabezado se quedaba en "Cargando…" para siempre, aunque
    // el resto del panel funcionara bien.
    UI.id('salaTitulo').textContent = r.sala.nombre;
    UI.id('salaManager').textContent = r.sala.manager || '';

    /*
     * 🔴 ACÁ YA NO SE MONTA NINGÚN VIDEO (sep 2026).
     *
     * Google Meet no se puede incrustar, así que la videollamada vive en otra
     * pestaña y el portal solo guarda el enlace. Lo que el servidor manda en
     * `r.sala.meetUrl` es todo lo que hace falta: `renderEspera` pinta el botón de
     * entrar cuando la sala está abierta.
     *
     * Y por eso desapareció de acá el reintento de "confirmar moderador": eso
     * existía porque el aviso de Jitsi llegaba UNA sola vez y podía perderse. Ahora
     * la sala la abre el anfitrión con un botón, así que si el clic no llega, lo
     * ve él en pantalla y vuelve a apretar. No hay nada que reintentar a ciegas.
     */

    /*
     * El estado de la asistencia viaja TAMBIÉN en el sondeo, no solo en la
     * respuesta del latido.
     *
     * 🔴 El latido se APAGA al validar y no corre con la cámara apagada, así que
     * quien vuelve a entrar a la sala se quedaba sin saber si ya estaba anotado ni
     * a qué hora: el panel le pedía encender la cámara a alguien que ya había
     * cumplido. Manda el servidor, que es el único que lo sabe de verdad.
     */
    if (r.asistencia) {
      if (r.asistencia.validado) S.asisValidada = true;
      if (r.asistencia.ingreso) S.asisIngreso = r.asistencia.ingreso;
      S.asisTarde = !!r.asistencia.tarde;
      if (S.asisFaltan == null && r.asistencia.faltanMin != null) {
        S.asisFaltan = r.asistencia.faltanMin;
      }
      /*
       * 🔴 La sala pasó a tomar asistencia con la persona YA adentro (31-dic-2026): el
       * Director canceló la de ingreso y esta la reemplaza. El latido estaba cortado
       * (`noCuenta`) y nadie va a volver a tocar «Entrar»: sin esto no se le contaría nunca.
       */
      if (r.asistencia.cuenta === true && S.asisNoCuenta) {
        S.asisNoCuenta = '';
        S.asisFaltan = null;
        arrancarLatido();
      }
    }

    /*
     * ══════════════════════════════════════════════════════════════════════
     * 🔴 QUE LA RONDA LLEGUE A QUIEN ESTÁ MIRANDO MEET, NO EL PORTAL.
     * ══════════════════════════════════════════════════════════════════════
     *
     * Este es el agujero que abrió Google Meet: la reunión vive en OTRA PESTAÑA,
     * así que cuando el anfitrión pide producción **nadie está mirando el portal**.
     * Lo único que llega hasta la pestaña de al lado son el TÍTULO y el SONIDO.
     *
     * ⚠️ Va por TRANSICIÓN: por estado sonaría en cada sondeo, o sea cada 2 segundos
     * durante toda la ronda.
     */
    if (showAntes !== hayShow(r)) {
      if (hayShow(r)) sonarSiAnfitrion(Audio_.aviso);
      tituloSegunRonda(hayShow(r));
      /*
       * 🔴 El pozo se relee en la TRANSICIÓN de la ronda, no en cada sondeo.
       *
       * Leerlo por sondeo sería una lectura de hoja por persona cada 2-3,5 s, y
       * `estadoSala` está escrito para no tocar Sheets ni una vez — con la filial
       * adentro son decenas por minuto contra las 30 ejecuciones simultáneas que
       * Apps Script le da a todo el proyecto.
       *
       * 🔴 Solo al TERMINAR el festejo, y escalonado (oct 2026). Se releía también al
       * EMPEZAR la llamada: toda la sala pedía su pozo en el mismo segundo en que el
       * anfitrión necesita que el servidor le conteste rápido, y no había nada nuevo
       * que mostrar — durante la llamada lo cantado sigue figurando «En el pozo»
       * (`pozoEnLlamada_`). Al terminar es cuando el dato cambia: lo que se cantó
       * tiene que salir de "esperando turno" en la pantalla de su dueño. El sorteo de
       * hasta 4 s reparte los pedidos de la sala en vez de juntarlos.
       *
       * ⚠️ Límite conocido: si la misma persona carga desde el celular, la
       * computadora se entera recién en la ronda siguiente. Es cosmético —el
       * contador— y cargar dos veces lo rechaza el servidor con un mensaje claro.
       */
      if (!hayShow(r)) {
        setTimeout(function () { if (S.sala) Pozo.refrescar(); }, Math.floor(Math.random() * 4000));
      }
    }

    var ronda = r.ronda || {};
    // Una ronda nueva olvida la tarjeta del historial que se estaba volviendo a mirar.
    if (ronda.rondaId !== S.rondaVista) { S.rondaVista = ronda.rondaId; S.verOrdinal = null; }
    // Terminó la llamada (destape, pozo vacío o cambio de reunión): el redoble se corta.
    if (ronda.fase !== 'llamada') Audio_.redobleParar();

    detectarDestape(ronda);
    render();
  }

  /**
   * Un destape se festeja UNA vez. La clave es ronda + cuántos van, así que el
   * mismo destape leído en cinco polls seguidos no vuelve a sonar, y dos destapes
   * del mismo tipo y la misma persona en una ronda sí se festejan por separado.
   *
   * ⚠️ La TARJETA la pinta `renderEscenario` y se queda; acá solo va el FESTEJO: el
   * sonido y el confeti. Y solo si el destape es fresco (`enShow`): quien entra a la
   * sala con una tarjeta ya quieta en pantalla la ve, pero no le suena una sirena a
   * destiempo — y si es el anfitrión, no se la hace sonar a toda la reunión.
   */
  function detectarDestape(ronda) {
    if (!ronda || ronda.fase !== 'reveal' || !ronda.itemActual) return;
    var clave = ronda.rondaId + ':' + ronda.revelados;
    if (clave === S.ultimoDestape) return;
    S.ultimoDestape = clave;
    S.ultimoItem = ronda.itemActual;
    if (ronda.enShow === false) return;
    var tipo = ronda.itemActual.tipo;
    // Solo en la máquina del anfitrión: de ahí viaja por Meet (ver sonarSiAnfitrion).
    // Sonido Y confeti, los dos solo en la pantalla de quien conduce: es la que se
    // proyecta. Los demás no ven la ceremonia en la suya (paso 3).
    sonarSiAnfitrion(function () { Audio_.destape(tipo); Confeti.tirar(tipo); });
  }

  /* ── la llamada: «Preparando… ¡a la una! ¡a las dos! ¡a las tres!» ──── */

  /*
   * ══════════════════════════════════════════════════════════════════════════
   * LA LLAMADA REEMPLAZA A LA CUENTA REGRESIVA (sep 2026).
   * ══════════════════════════════════════════════════════════════════════════
   *
   * La cuenta de 30 s y su antesala existían por una CARRERA: había que apretar
   * dentro de la ventana. Con el pozo la producción se carga antes, así que no hay
   * plazo que las pantallas tengan que compartir, y lo que queda es un remate.
   *
   * ⚠️ El golpe sale de lo que FALTA para `finTs`, como PROPORCIÓN de `llamadaMs`
   * —no de lo transcurrido—. Quien se entera tarde entra en el golpe que
   * corresponde en vez de arrancar de cero: es el problema que la antesala tapaba,
   * resuelto sin ella. Y como es proporción, el preview puede acortar la llamada
   * sin que se desarme.
   */
  /*
   * Hasta qué fracción de la llamada dura cada golpe. Son los tiempos del prototipo
   * que aprobó el dueño (sep 2026), sobre una llamada de 11,5 s: «a la una» a los
   * 2 s, «a las dos» a los 5 —ahí entra el redoble—, «¡a las tres!» a los 8,2 y el
   * destape al final. Como son PROPORCIONES, el preview puede cambiar la duración
   * sin desarmar la cuenta.
   */
  var GOLPES = [
    { hasta: 0.174, clave: 'prep', num: '',  txt: 'Preparando…' },
    { hasta: 0.435, clave: 'una',  num: '1', txt: '¡A la una!' },
    { hasta: 0.713, clave: 'dos',  num: '2', txt: '¡A las dos!' },
    { hasta: 1.01,  clave: 'tres', num: '3', txt: '¡A las tres!' }
  ];

  /*
   * 🔴 La llamada nombra SOLO el orden: «la primera», «la segunda»… NUNCA el tipo
   * (decisión del dueño, sep 2026). «Primera matrícula» mentiría cuando sale un
   * abono; «primer abono» delataría que los abonos van siempre primero, y en dos
   * reuniones la sala sabría cuándo empiezan las matrículas. El tipo lo dice la
   * TARJETA, cuando ya no se puede desarmar.
   */
  var ORDINALES = ['PRIMERA', 'SEGUNDA', 'TERCERA', 'CUARTA', 'QUINTA',
                   'SEXTA', 'SÉPTIMA', 'OCTAVA', 'NOVENA', 'DÉCIMA'];
  function ordinalTxt(n) {
    n = parseInt(n, 10) || 1;
    return 'LA ' + (ORDINALES[n - 1] || (n + 'ª'));
  }

  function golpeDe(ronda) {
    // La llamada LOCAL (el clic todavía viaja): «Preparando…» hasta que el servidor diga cuándo termina.
    if (ronda.provisional) return GOLPES[0];
    var total = ronda.llamadaMs || 6500;
    var falta = Math.max(0, (ronda.finTs || 0) - Reloj.ahora());
    var frac = Math.min(1, Math.max(0, 1 - falta / total));
    for (var i = 0; i < GOLPES.length; i++) {
      if (frac < GOLPES[i].hasta) return GOLPES[i];
    }
    return GOLPES[GOLPES.length - 1];
  }

  /** Pinta el golpe sobre el DOM que ya puso `renderEscenario`, sin repintar el bloque. */
  function pintarLlamada(ronda) {
    var caja = UI.id('llamada');
    var golpe = UI.id('llamadaGolpe');
    if (!caja || !golpe) return;
    var g = golpeDe(ronda);
    // Solo se toca el DOM cuando CAMBIA el golpe: la animación de entrada de cada
    // golpe se reinicia al cambiar el atributo, y tocarlo en cada tick la cortaría.
    if (caja.getAttribute('data-golpe') === g.clave) return;
    caja.setAttribute('data-golpe', g.clave);
    golpe.textContent = g.txt;
    var num = UI.id('llamadaNum');
    if (num) num.textContent = g.num;

    /*
     * El SONIDO de cada golpe, y el redoble desde «a las dos». Solo en la máquina
     * del anfitrión, como todo el sonido automático.
     *
     * ⚠️ UNA vez por golpe y por ronda: el bloque se repinta (y este atributo vuelve
     * a vacío) cada vez que cambia su firma, y sin esta marca el mismo golpe sonaría
     * de nuevo en cada repintado.
     */
    var marca = ronda.rondaId + ':' + g.clave;
    if (g.num && S.ultimoGolpe !== marca) {
      S.ultimoGolpe = marca;
      sonarSiAnfitrion(function () {
        Audio_.golpe(parseInt(g.num, 10));
        if (g.clave === 'dos') Audio_.redobleEmpezar();
      });
    }
  }

  function tick() {
    if (!S.estado || !S.estado.ronda) return;
    var ronda = S.estado.ronda;
    if (ronda.fase !== 'llamada') return;

    pintarLlamada(ronda);
    if (ronda.provisional) return;   // todavía no se sabe cuándo termina

    /*
     * ══════════════════════════════════════════════════════════════════════
     * 🔴 EL DESTAPE, EN LA PANTALLA QUE SE PROYECTA, SALE A TIEMPO (oct 2026).
     * ══════════════════════════════════════════════════════════════════════
     *
     * Para enterarse del destape hay que preguntarle al servidor, y con Apps Script
     * la pregunta tarda 1-3 s: preguntando recién en el cero, «¡a las tres!» quedaba
     * colgado ese tiempo —y más si el sondeo tenía otra consulta en vuelo— con el
     * redoble sonando. En el anfitrión se pregunta ANTES, por fuera de la cadena del
     * sondeo: casi la mitad de un viaje antes del cero, que es lo que tarda en llegar
     * la pregunta. Si llega temprano, el servidor contesta «sigue la llamada»: por eso
     * se vuelve a preguntar cada 0,6 s SIN esperar la respuesta anterior (con a lo
     * sumo dos en vuelo), o una pregunta temprana haría llegar tarde a la siguiente.
     *
     * ⚠️ Solo en el anfitrión. Los demás no ven la ceremonia (la miran por Meet) y
     * multiplicar las preguntas de toda la sala en el segundo del destape es lo que
     * no hay que hacer.
     */
    if (S.estado.soyAnfitrion) {
      var adelanto = Math.min(1500, Math.max(250, Math.round((S.rtt || 1500) * 0.45)));
      if (Reloj.ahora() >= ronda.finTs - adelanto && S.destapeEnVuelo < 2 &&
          Date.now() - S.destapeUltimo >= 600) {
        S.destapeEnVuelo++;
        S.destapeUltimo = Date.now();
        var visita = S.visita;   // al entrar a otra sala la cuenta empieza de nuevo
        consultarAparte().then(function () { if (visita === S.visita) S.destapeEnVuelo = Math.max(0, S.destapeEnVuelo - 1); });
      }
      return;
    }

    /*
     * Terminó la llamada: el servidor ya puede destapar. Se pregunta enseguida en
     * vez de esperar el próximo sondeo, o «¡a las tres!» queda colgado hasta 2 s
     * antes de que aparezca la tarjeta.
     *
     * ⚠️ UNA sola vez por llamada. El tick corre varias veces por segundo y la fase
     * no cambia hasta que el servidor conteste: sin recordar que ya se preguntó, se
     * dispara una consulta por tick — y son los segundos en que TODA la sala está
     * mirando la misma pantalla, o sea el peor momento para multiplicar los pedidos.
     */
    if (Reloj.ahora() >= ronda.finTs && S.ceroPedido !== ronda.finTs) {
      S.ceroPedido = ronda.finTs;
      pollYa();
    }
  }

  /* ── render del panel lateral ──────────────────────────────────────── */

  function render() {
    if (!S.estado) return;
    /*
     * 🔴 La ceremonia vive en el ESCENARIO (sep 2026), no en el panel.
     *
     * Hasta acá la llamada se dibujaba adentro del bloque Producción —que con la
     * ronda en curso se estiraba a lo ancho— y el destape era un overlay oscuro que
     * tapaba la pantalla entera. Con la tarjeta que ahora se QUEDA minutos, ese
     * overlay tapaba todo lo demás: el panel, «Liberar la sala», la barra. El
     * escenario es una franja propia, entre la barra y el panel, y en pantalla
     * completa es lo que se proyecta.
     */
    renderEspera();
    renderEscenario();
    renderAnfitrion();
    marcarTomando();     // un repintado mientras viaja el pedido no deja un botón «libre»
    renderFestejo();
    renderAsistencia();
  }

  /**
   * Repinta un bloque SOLO si su contenido lógico cambió.
   *
   * 🔴 No es una optimización: `render()` corre en cada respuesta del servidor
   * (cada 2 s durante la ronda). Repintando siempre, a quien está escribiendo su
   * contraseña para reclamar la sala se le borra el campo cada dos segundos y no
   * llega a apretar el botón nunca — y la llamada perdería su animación en cada
   * vuelta. La firma lleva solo lo que cambia la ESTRUCTURA; los golpes de la
   * llamada los alterna `pintarLlamada` sobre el DOM que ya está puesto.
   *
   * @return {boolean} true si repintó (hay que volver a enganchar los handlers)
   */
  function pintarSi(el, firma, html) {
    if (!el || el.getAttribute('data-firma') === firma) return false;
    el.setAttribute('data-firma', firma);
    el.innerHTML = html;
    return true;
  }

  /**
   * El panel de entrada a la reunión. Reemplaza al recuadro del video (sep 2026).
   *
   * 🔴 Google Meet NO se puede incrustar, así que acá no hay video: hay un botón
   * que la abre en otra pestaña. Este panel es ahora la única puerta a la reunión,
   * y eso es deliberado — pasar por el portal es lo que hace que la asistencia se
   * cuente y que el festejo llegue.
   *
   * ⚠️ El botón se pinta con `pintarSi`, no reescribiendo el HTML en cada sondeo:
   * el sondeo corre cada 2 s y un botón reemplazado justo entre el apretar y el
   * soltar se come el clic, sin que se vea nada raro.
   */
  /**
   * Franja arriba (todos) o dos botones chicos en el encabezado (quien conduce).
   *
   * ⚠️ Los botones del encabezado son FIJOS en el HTML y acá solo se les cambia el
   * texto y el `onclick`: reemplazarlos en cada sondeo (cada 2 s) se come el clic
   * que cae justo en el medio, igual que con el botón de la franja.
   *
   * ⚠️ La franja se esconde solo FUERA de pantalla completa (la regla vive en el
   * CSS): adentro es el lienzo de la proyección, y ahí están el ojo y la salida.
   */
  function modoCompacto(si) {
    var layout = document.querySelector('#vista-sala .sala-layout');
    if (layout) layout.classList.toggle('sala-conduce', !!si);
    UI.mostrar(UI.id('salaCabAcciones'), !!si);
    if (!si) return;
    UI.id('btnEntrarCabTxt').textContent = S.enReunion ? 'Volver a la reunión' : 'Entrar a la reunión';
    UI.id('btnEntrarCab').onclick = entrarAReunion;
    UI.id('btnPantallaCab').onclick = function () { Pantalla.alternar(); };
  }

  function renderEspera() {
    var r = S.estado;
    // Ya no hay video que pueda taparlo: este panel está siempre.
    UI.mostrar(UI.id('videoEspera'), true);

    var icono = UI.id('esperaIcono'), titulo = UI.id('esperaTitulo'), txt = UI.id('esperaTexto');
    var cajaAccion = UI.id('esperaAccion');
    var url = (r.sala && r.sala.meetUrl) || '';
    var firma = [r.sala.abierta, !!url, S.enReunion, r.soyAnfitrion].join('|');

    /*
     * 🎬 Quien CONDUCE, con la sala abierta y con enlace, no ve la franja (arte
     * aprobado, sep 2026): sus dos acciones pasan al encabezado, chicas, y el
     * escenario queda arriba. En cualquier otro caso —esperando, «Falta el enlace»,
     * el rescate «Abrir la sala»— la franja se queda: ahí trae una acción o un
     * aviso que el anfitrión necesita. Y el asesor la conserva siempre: su botón
     * grande es lo que le arranca la asistencia.
     */
    var compacto = !!(r.sala.abierta && url && r.soyAnfitrion);
    modoCompacto(compacto);

    /* ── la sala está abierta: se puede entrar ──────────────────────────── */
    if (r.sala.abierta && url) {
      icono.textContent = S.enReunion ? 'how_to_reg' : 'videocam';
      titulo.textContent = S.enReunion ? 'Está en la reunión' : 'La reunión está abierta';
      /*
       * 🔴 Se le pide explícitamente que NO cierre esta pantalla, y hay que
       * decirlo: la llamada de producción, el festejo y el conteo de asistencia
       * viven acá, no en Meet. Quien cierre el portal creyendo que ya
       * está adentro de la reunión se queda sin asistencia y sin festejo, y nada
       * se lo avisa.
       */
      txt.textContent = S.enReunion
        ? 'Deje esta pantalla abierta: acá se canta la producción y se registra su asistencia.'
        : 'Se abre en otra pestaña. Vuelva a esta pantalla para el festejo de producción.';
      /*
       * ⚠️ El botón queda aunque ya se haya entrado, y dice "Volver a la reunión":
       * quien cierre la pestaña de Meet por error necesita poder volver sin salir
       * de la sala y entrar de nuevo.
       */

      if (pintarSi(cajaAccion, firma,
        '<button class="btn btn-primario btn-bloque" id="btnEntrarReunion">' +
          '<span class="material-symbols-rounded">open_in_new</span> ' +
          (S.enReunion ? 'Volver a la reunión' : 'Entrar a la reunión') + '</button>')) {
        UI.id('btnEntrarReunion').onclick = entrarAReunion;
      }
      return;
    }

    /*
     * 🔴 El vaciado de la caja de acción va POR RAMA, no acá arriba.
     *
     * Mientras estuvo suelto antes de las ramas, dejaba la firma ya escrita: la
     * rama de RESCATE llamaba después a `pintarSi` con esa misma firma, `pintarSi`
     * la veía igual y devolvía false — así que el botón «Abrir la sala» NO SE
     * PINTABA NUNCA. Sin ningún error: un anfitrión con la sala trabada y sin
     * ninguna forma de destrabarla.
     */
    var sinAccion = function () {
      cajaAccion.setAttribute('data-firma', firma);
      cajaAccion.innerHTML = '';
    };

    /* ── abierta pero SIN enlace cargado ───────────────────────────────── */
    /*
     * 🔴 Esta rama existe porque sin ella el portal MIENTE.
     *
     * Si la sala está abierta y el enlace no está cargado, el código caía en "falta
     * abrir la sala" — o sea que al anfitrión que acababa de abrirla le seguía
     * pidiendo abrirla. Apretaría el botón una y otra vez, el panel de al lado le
     * diría que está abierta, y no habría ninguna pista de que el problema es una
     * propiedad del proyecto que solo un administrador puede cargar.
     *
     * Lo encontró una CAPTURA, con la suite entera en verde. Ver el README.
     */
    if (r.sala.abierta) {
      sinAccion();
      icono.textContent = 'error';
      titulo.textContent = 'Falta el enlace de la reunión';
      /*
       * ⚠️ El texto decía "se carga una sola vez, en la configuración del portal",
       * que era cierto con el enlace a mano. Desde Google Meet lo pone la
       * sincronización del calendario, así que una organización recién fundada no
       * tiene enlace hasta la corrida de la madrugada — y el cartel mandaba al
       * administrador a buscar una propiedad que no tiene nada que ver.
       */
      txt.textContent = 'La sala está abierta pero todavía no tiene reunión creada. ' +
        'Avise a un administrador: se crea sola con la sincronización del calendario, ' +
        'y se puede adelantar ejecutando «sincronizarCalendario».';
      return;
    }

    /* ── la tengo yo y quedó sin abrir: RESCATE ────────────────────────── */
    /*
     * 🔴 Desde sep 2026 esta rama casi no se ve: tomar la sala la abre en el mismo
     * gesto. Se llega acá solo si ese POST se perdió en el transporte de un solo
     * uso de Apps Script, o si el registro quedó de un despliegue anterior.
     *
     * Y por eso el botón vive ACÁ y no en el panel: es un rescate, no un paso del
     * flujo. Sin él, un 404 pasajero deja al anfitrión con la sala tomada y cerrada
     * y sin ninguna forma de destrabarla salvo liberarla y volver a entrar.
     */
    if (r.soyAnfitrion) {
      icono.textContent = 'lock_clock';
      titulo.textContent = 'La sala quedó sin abrir';
      txt.textContent = 'Pasa cuando se corta la conexión justo al entrar. ' +
        'Ábrala para que su filial pueda entrar.';
      if (pintarSi(cajaAccion, firma,
        '<button class="btn btn-primario btn-bloque" id="btnAbrirSala">' +
          '<span class="material-symbols-rounded">login</span> Abrir la sala</button>')) {
        UI.id('btnAbrirSala').onclick = abrirSala;
      }
      return;
    }

    /* ── la tiene otro, todavía sin abrir ──────────────────────────────── */
    if (r.anfitrion) {
      sinAccion();
      icono.textContent = 'hourglass_top';
      titulo.textContent = 'Abriendo la sala…';
      // textContent NO necesita escapado (no interpreta HTML); pasarlo por esc()
      // mostraría "&amp;" literal en un apellido con "&".
      txt.textContent = r.anfitrion.nombre + ' está tomando el control de la reunión.';
      return;
    }

    /* ── nadie la tomó ─────────────────────────────────────────────────── */
    sinAccion();
    icono.textContent = 'lock_clock';
    titulo.textContent = 'Esperando al anfitrión';
    txt.textContent = r.puedoReclamar
      ? 'Puede conducirla usted: use el bloque «Anfitrión».'
      : 'La reunión se abre cuando un responsable toma la sala.';
  }

  /**
   * Abre Google Meet en otra pestaña y arranca el conteo de asistencia.
   *
   * ⚠️ El `window.open` va DIRECTO en el manejador del clic. Si se hiciera después
   * de una respuesta del servidor, el navegador lo trataría como una ventana
   * emergente y la bloquearía — sin ningún error visible, solo un botón que no
   * hace nada. Por eso el enlace ya viene en el sondeo y no se pide al apretar.
   */
  function entrarAReunion() {
    var url = S.estado && S.estado.sala && S.estado.sala.meetUrl;
    if (!url) { UI.toast('Todavía no hay enlace de reunión para esta sala.', 'error'); return; }
    window.open(url, '_blank', 'noopener');
    Sala.alEntrarAReunion(true);
  }

  /*
   * EL BLOQUE DEL ANFITRIÓN, con el estilo del escenario (sep 2026).
   *
   * Una ficha —foto con aro, nombre, cargo y un chip de estado— y, debajo, lo que
   * esta persona puede hacer. Vive en el PANEL y no en el escenario a propósito:
   * «Liberar la sala» no puede estar a un clic en plena ceremonia (decisión del
   * dueño), y en pantalla completa el panel queda detrás del ojito.
   *
   * Las REGLAS no cambiaron, solo cómo se ven: tomar una sala libre no pide nada;
   * sacársela a alguien presente pide la contraseña y un cargo superior; si el
   * anfitrión dejó de dar señal, cualquiera que pueda conducir la toma sin
   * contraseña. Todo eso lo decide el servidor (`puedoReclamar`, `puedoDesplazar`).
   *
   * ⚠️ «Sin señal» lo ve TODO EL MUNDO, no solo quien puede rescatar: el asesor es
   * el que más rato mira una reunión donde no pasa nada, y sin ese chip no distingue
   * "el anfitrión se cayó" de "todavía no pidió producción".
   */
  function renderAnfitrion() {
    var r = S.estado;
    var cont = UI.id('anfitrionCuerpo');
    var a = r.anfitrion;
    var mod = !!(a && a.moderadorOk);
    var firma = [
      r.soyAnfitrion ? 'yo' : (a ? 'otro' : 'nadie'),
      a ? a.nombre : '', a ? !!a.ausente : false,
      mod, r.puedoReclamar, r.puedoDesplazar
    ].join('|');

    /** La ficha de quien conduce, con su chip de estado. */
    var ficha = function (chip, claseChip) {
      return '<div class="anf-cara' + (a && a.ausente ? ' anf-caido' : '') + '">' +
        UI.avatar(a.foto, a.nombre, 'avatar-anf') +
        '<div class="anf-datos"><strong>' + UI.esc(a.nombre) + '</strong>' +
          '<span>' + UI.esc(a.cargo || '') + '</span></div>' +
        '<span class="anf-chip ' + claseChip + '">' + chip + '</span>' +
      '</div>';
    };
    var desde = a && a.desde ? '<p class="anf-nota">Conduce desde las ' + UI.hora(a.desde) + '.</p>' : '';
    // ⚠️ El icono va ESCRITO al lado del <span>, no en una variable: el auditor de
    // iconos (verify-frontend) solo resuelve los literales, y uno que no ve lo daría
    // por sobrante de `icon_names` — ahí el botón mostraría la PALABRA.
    var accion = function (id, texto) {
      return '<button class="btn-accion" id="' + id + '">' +
        '<span class="material-symbols-rounded">shield_person</span> ' + texto + '</button>';
    };

    /* ── yo conduzco ─────────────────────────────────────────────────────── */
    if (r.soyAnfitrion) {
      if (!pintarSi(cont, firma,
        ficha(mod ? 'Usted conduce' : 'Sin abrir', mod ? 'anf-chip-ok' : 'anf-chip-alerta') +
        (mod
          ? desde + '<p class="anf-nota">Su filial ya puede entrar.</p>'
          : '<div class="anf-alerta"><span class="material-symbols-rounded">lock_clock</span>' +
            '<span>Tomó la sala, pero todavía figura cerrada. Use «Abrir la sala» de la barra de arriba.</span></div>') +
        '<button class="btn btn-fantasma btn-bloque" id="btnLiberar">' +
          '<span class="material-symbols-rounded">logout</span> Liberar la sala</button>')) return;
      UI.id('btnLiberar').onclick = liberar;
      return;
    }

    /* ── la conduce otra persona ─────────────────────────────────────────── */
    if (a) {
      if (a.ausente) {
        var aviso = '<div class="anf-alerta"><span class="material-symbols-rounded">network_check</span>' +
          '<span>' + UI.esc(a.nombre) + ' dejó de responder.' +
          (r.puedoReclamar ? ' Puede tomar la sala para seguir con la reunión.'
                           : ' La reunión sigue cuando alguien de Sub Gerencia para arriba tome la sala.') +
          '</span></div>';
        if (!pintarSi(cont, firma, ficha('Sin señal', 'anf-chip-alerta') + aviso +
          (r.puedoReclamar ? accion('btnReclamar', 'Tomar la sala') : ''))) return;
        if (r.puedoReclamar) UI.id('btnReclamar').onclick = reclamar;
        return;
      }

      if (!r.puedoDesplazar) { pintarSi(cont, firma, ficha('Conduce', 'anf-chip-ok') + desde); return; }

      if (!pintarSi(cont, firma, ficha('Conduce', 'anf-chip-ok') + desde +
        '<p class="anf-nota">Su cargo es superior: puede tomarle la sala. ' +
          UI.esc(a.nombre) + ' deja de conducir, pero <strong>la videollamada no se corta</strong>.</p>' +
        '<div class="campo anf-pass">' +
          '<input type="password" id="passAnfitrion" placeholder="Confirme con su contraseña" autocomplete="current-password">' +
        '</div>' +
        accion('btnDesplazar', 'Tomar la sala'))) return;

      UI.id('btnDesplazar').onclick = desplazar;
      UI.id('passAnfitrion').onkeydown = function (e) { if (e.key === 'Enter') desplazar(); };
      return;
    }

    /* ── nadie conduce ───────────────────────────────────────────────────── */
    if (!r.puedoReclamar) {
      pintarSi(cont, firma,
        '<div class="anf-vacia"><span class="material-symbols-rounded">hourglass_top</span>' +
        '<div><strong>Esperando al anfitrión</strong>' +
        '<p>La abre un responsable de Sub Gerencia para arriba.</p></div></div>');
      return;
    }

    if (!pintarSi(cont, firma,
      '<div class="anf-vacia"><span class="material-symbols-rounded">shield_person</span>' +
      '<div><strong>Esta sala no tiene anfitrión</strong>' +
      '<p>Tómela para conducir la reunión.</p></div></div>' +
      accion('btnReclamar', 'Conducir esta reunión'))) return;

    UI.id('btnReclamar').onclick = reclamar;
  }

  /*
   * El bloque MI PRODUCCIÓN: acá solo va el aviso de arriba. Las listas y los
   * formularios los maneja el módulo `Pozo` (sep 2026, paso 3).
   *
   * 🔴 CON LA SALA CERRADA IGUAL SE PUEDE CARGAR, y esto es el punto del pozo:
   * existe para cargar ANTES de la reunión.
   */
  function renderFestejo() {
    var r = S.estado;
    pintarSi(UI.id('festejoCuerpo'), String(!!r.sala.abierta), r.sala.abierta ? '' :
      '<p class="pozo-ayuda" style="margin-bottom:10px">El festejo empieza cuando el anfitrión abra la sala. ' +
      'Mientras tanto puede dejar su producción cargada.</p>');
  }


  /* ══════════════════════════════════════════════════════════════════════
     EL ESCENARIO: la llamada, la tarjeta del destape, el historial y los
     controles del anfitrión (sep 2026, diseño del prototipo que aprobó el dueño)
     ══════════════════════════════════════════════════════════════════════

     Qué se ve:
       · LLAMADA   el número de orden, el golpe en grande y las tres marcas.
       · TARJETA   quien hizo la producción, en grande, y el detalle. Se QUEDA
                   hasta la próxima pulsación (decisión del dueño, 26-sep-2026).
       · CIERRE    «No hay más producción», con el pozo vacío.
       · y para el ANFITRIÓN, la barra de controles: Pedir producción y Repetir
         sirena, con el recordatorio del audio.

     🔴 Es un escenario CLARO en los dos temas (decisión del dueño, 28-sep): es lo
     que se proyecta. Lleva sus propios colores, como antes los llevaba el overlay.
  */

  /** «LA TERCERA» → «la tercera»: lo que va entre paréntesis en el botón. */
  function ordinalMin(n) { return ordinalTxt(n).toLowerCase(); }

  /** «¡LA TERCERA!»: el rótulo grande arriba de la tarjeta. */
  function ordinalTitulo(n) { return '¡' + ordinalTxt(n) + '!'; }

  function renderEscenario() {
    var r = S.estado, esc = UI.id('escenario');
    if (!esc || !r) return;
    var ronda = r.ronda || {};
    var fase = ronda.fase || 'idle';
    var conduce = !!(r.soyAnfitrion && r.sala.abierta);
    var hist = ronda.historial || [];

    // Qué tarjeta va: la de ahora, o una del historial que el anfitrión eligió volver a ver.
    var tarjeta = fase === 'reveal' ? ronda.itemActual : null;
    if (S.verOrdinal && fase !== 'llamada') {
      var elegida = hist.filter(function (h) { return h.ordinal === S.verOrdinal; })[0];
      if (elegida) tarjeta = elegida;
    }
    if (tarjeta) S.ultimoItem = tarjeta;   // lo que suena al apretar «Repetir sirena»

    var cierre = fase === 'fin' && !tarjeta;
    /*
     * 🔴 SOLO QUIEN CONDUCE ve el escenario (decisión del dueño, 28-sep-2026, paso 3).
     * Los demás miran la ceremonia por Meet, en la pantalla compartida del anfitrión:
     * una segunda copia en su pantalla llega con 2-3 s de diferencia y compite con esa.
     */
    var visible = conduce;
    UI.mostrar(esc, visible);
    if (!visible) return;

    /* ── el rótulo: «¡LA TERCERA!» sobre la tarjeta ─────────────────────── */
    var orden = UI.id('escOrden');
    var titulo = tarjeta && tarjeta.ordinal ? ordinalTitulo(tarjeta.ordinal) : '';
    orden.textContent = titulo;
    UI.mostrar(orden, !!titulo);

    /* ── el cuerpo ───────────────────────────────────────────────────────── */
    var cuerpo = UI.id('escCuerpo');
    if (fase === 'llamada') {
      /*
       * ⚠️ El número de orden va en el HTML (cambia por ronda, y `rondaId` está en
       * la firma); el golpe lo alterna `pintarLlamada` sobre el DOM ya puesto,
       * porque cambia por RELOJ y `pintarSi` no se enteraría.
       *
       * 🔴 Se ve EXACTAMENTE IGUAL haya producción o no, y NUNCA dice el tipo: si
       * con el pozo vacío se viera distinta, la sala sabría que no queda nada.
       */
      /*
       * ⚠️ La firma lleva el NÚMERO, no el `rondaId`: la llamada local que se pinta al
       * apretar (con el número que ya decía el botón) y la del servidor son la misma
       * llamada, y repintar entre una y otra cortaría la animación de «Preparando…» en
       * la pantalla proyectada. Dos llamadas seguidas siempre tienen un destape o un
       * cierre en el medio, así que la firma igual cambia entre una y otra.
       * Sin número conocido (0) no se inventa «la primera»: va en blanco hasta que
       * llegue, y en blanco CON su alto (un espacio duro) — sin él la caja quedaba más
       * baja y al llegar el número todo lo de abajo saltaba, en la pantalla proyectada.
       */
      pintarSi(cuerpo, 'llamada|' + (ronda.ordinal || 0),
        '<div class="llamada" id="llamada" data-golpe="">' +
          '<p class="llamada-orden" id="llamadaOrden">' + (ronda.ordinal ? UI.esc(ordinalTxt(ronda.ordinal)) : '&nbsp;') + '</p>' +
          '<div class="llamada-num" id="llamadaNum" aria-hidden="true"></div>' +
          '<p class="llamada-golpe" id="llamadaGolpe" aria-live="assertive">Preparando…</p>' +
          // Tres marcas que se prenden con cada golpe: se lee desde el fondo de la sala.
          '<div class="llamada-marcas" aria-hidden="true">' +
            '<span><b>1</b> A la una</span><span><b>2</b> A las dos</span><span><b>3</b> ¡A las tres!</span>' +
          '</div>' +
        '</div>');
      pintarLlamada(ronda);
    } else if (tarjeta) {
      pintarSi(cuerpo, 'tarjeta|' + ronda.rondaId + '|' + tarjeta.ordinal + '|' + (tarjeta.ejecutivo || ''),
        tarjetaHtml(tarjeta));
    } else if (cierre) {
      pintarSi(cuerpo, 'cierre|' + ronda.rondaId,
        '<div class="esc-cierre">' +
          '<span class="material-symbols-rounded">emoji_events</span>' +
          '<h3>¡No hay más producción!</h3>' +
          '<p>¡Gran reunión, equipo! 🎉</p>' +
        '</div>');
    } else {
      // Solo el anfitrión llega acá: la sala está abierta y todavía no pidió nada.
      var can = r.cancion;
      if (can && (can.estado === 'abierta' || can.estado === 'cerrada')) {
        // Si la pregunta «¿Cerrar…?» está abierta y la votación sigue abierta, no se repinta
        // para no cerrarle la confirmación en la cara mientras la está por tocar.
        var confirmando = can.estado === 'abierta' && !!cuerpo.querySelector('#btnCancionCerrarSi');
        if (!confirmando && pintarSi(cuerpo, firmaEscCancion(can), escCancionHtml(can))) {
          var btnCerrar = UI.id('btnCancionCerrar');
          if (btnCerrar) btnCerrar.onclick = cerrarCancionPreguntar;
        }
      } else {
        pintarSi(cuerpo, 'listo',
          '<div class="esc-listo">' +
            '<span class="material-symbols-rounded">campaign</span>' +
            '<p>Todo listo. Cuando quiera, pida la primera producción.</p>' +
          '</div>');
      }
    }

    /* ── el historial: «Primera · Lucía, Segunda · Renato…» ─────────────── */
    /*
     * Solo lo YA cantado (lo manda el servidor). Se esconde durante la llamada —ahí
     * todos miran el número— y cuando tendría una sola entrada que es la misma
     * tarjeta que está en pantalla.
     */
    var eh = UI.id('escHistorial');
    var verHist = fase !== 'llamada' && (hist.length >= 2 || (hist.length === 1 && !tarjeta));
    UI.mostrar(eh, verHist);
    if (verHist) {
      var actual = tarjeta ? tarjeta.ordinal : 0;
      if (pintarSi(eh, 'hist|' + conduce + '|' + actual + '|' +
                       hist.map(function (h) { return h.ordinal + h.ejecutivo; }).join(','),
                   historialHtml(hist, actual, conduce)) && conduce) {
        Array.prototype.forEach.call(eh.querySelectorAll('[data-ordinal]'), function (b) {
          b.onclick = function () { verDelHistorial(parseInt(b.getAttribute('data-ordinal'), 10)); };
        });
      }
    }

    /* ── los controles del anfitrión ─────────────────────────────────────── */
    var dock = UI.id('escDock');
    UI.mostrar(dock, conduce);
    if (conduce) {
      var enLlamada = fase === 'llamada';
      var dk = { enLlamada: enLlamada, preparando: !!ronda.provisional, siguiente: ronda.siguiente || 0,
                 pozoCargado: ronda.pozoCargado || '', cargando: !!S.cargandoPozo };
      if (pintarSi(dock, 'dock|' + JSON.stringify(dk), dockHtml(dk))) {
        UI.id('btnPedir').onclick = function () { pedirProduccion(); };
        UI.id('btnCargarPozo').onclick = cargarPozo;
        UI.id('btnRepetirSirena').onclick = repetirSirena;
      }
    }
  }

  /** El anfitrión toca un nombre del historial: vuelve a mostrar esa tarjeta, solo en su pantalla. */
  function verDelHistorial(n) {
    var ronda = (S.estado && S.estado.ronda) || {};
    var deAhora = ronda.fase === 'reveal' && ronda.itemActual && ronda.itemActual.ordinal === n;
    S.verOrdinal = deAhora ? null : n;
    renderEscenario();
  }

  /*
   * LA TARJETA DEL DESTAPE.
   *
   * La jerarquía la pide la proyección (se ve por Meet, comprimida): primero QUIÉN
   * —nombre y foto en grande—, después QUÉ fue —MATRÍCULA o ABONO— y el número en el
   * rótulo de arriba. El plan, el usuario, el titular y la ciudad van en segundo
   * plano.
   *
   * ⚠️ Lo que no vino, no se pinta: una caja vacía proyectada se lee como que el
   * portal perdió el dato. (El plan rápido del CRM no pide el usuario, y una carga a
   * mano puede no traer titular.)
   *
   * 🔴 El teléfono NO está: el servidor no lo manda (`tarjetaDe_`), y esto se proyecta.
   */
  function tarjetaHtml(t) {
    var esMat = t.tipo === 'matricula';
    var usuarios = [t.alumno, t.alumno2].filter(function (x) { return !!x; });
    var cajas = '';
    if (usuarios.length) {
      cajas += '<div class="td-caja"><p class="td-etq">' + (usuarios.length > 1 ? 'Usuarios' : 'Usuario') + '</p>' +
        '<p class="td-valor" id="celUsuario">' + usuarios.map(UI.esc).join('<br>') + '</p></div>';
    }
    if (t.titular) {
      cajas += '<div class="td-caja"><p class="td-etq">Titular</p>' +
        '<p class="td-valor" id="celTitular">' + UI.esc(t.titular) + '</p></div>';
    }
    return '<article class="tarjeta-destape' + (esMat ? '' : ' es-abono') + '" id="celebracion">' +
      '<div class="td-persona">' +
        '<div class="td-foto" id="celFoto">' + UI.avatar(t.foto, t.ejecutivo, 'avatar-td') +
          (esMat ? '<span class="td-medalla"><span class="material-symbols-rounded fill">star</span></span>' : '') +
        '</div>' +
        '<p class="td-cargo" id="celCargo">' + UI.esc(t.cargo || '') + '</p>' +
        '<h3 class="td-nombre" id="celNombre">' + UI.esc(t.ejecutivo || '') + '</h3>' +
      '</div>' +
      '<div class="td-datos">' +
        '<div class="td-cabeza">' +
          '<span class="td-tipo" id="celTipo">' + (esMat ? 'MATRÍCULA' : 'ABONO') + '</span>' +
          (t.hora ? '<span class="td-hora"><span class="material-symbols-rounded">schedule</span>' +
                    UI.esc(t.hora) + '</span>' : '') +
        '</div>' +
        (t.plan ? '<div class="td-caja td-caja-plan"><p class="td-etq">Plan</p>' +
                  '<p class="td-plan" id="celPlan">' + UI.esc(t.plan) + '</p></div>' : '') +
        (cajas ? '<div class="td-par">' + cajas + '</div>' : '') +
        (t.ciudad ? '<p class="td-ciudad" id="celCiudad"><span class="material-symbols-rounded">location_on</span>' +
                    UI.esc(t.ciudad) + '</p>' : '') +
        // De dónde vino el lead (oct 2026, decisión del dueño: se proyecta).
        (t.origen ? '<p class="td-ciudad td-origen" id="celOrigen"><span class="material-symbols-rounded">campaign</span>' +
                    'Origen: ' + UI.esc(t.origen) + '</p>' : '') +
      '</div>' +
    '</article>';
  }

  function historialHtml(hist, actual, conduce) {
    var chips = hist.map(function (h) {
      var nombre = String(h.ejecutivo || '').split(' ')[0];
      var palabra = ordinalTxt(h.ordinal).replace(/^LA /, '');
      var cont = UI.avatar(h.foto, h.ejecutivo, 'avatar-mini') +
        '<span>' + UI.esc(palabra.charAt(0) + palabra.slice(1).toLowerCase()) + ' · ' + UI.esc(nombre) + '</span>';
      var cls = 'eh-chip' + (h.ordinal === actual ? ' actual' : '');
      // Solo el anfitrión puede volver a mostrar una: es SU pantalla la que se proyecta.
      return conduce
        ? '<button type="button" class="' + cls + '" data-ordinal="' + h.ordinal + '">' + cont + '</button>'
        : '<span class="' + cls + '">' + cont + '</span>';
    }).join('');
    return '<span class="eh-titulo"><span class="material-symbols-rounded">emoji_events</span> Historial</span>' +
      '<div class="eh-chips">' + chips + '</div>';
  }

  /*
   * LOS CONTROLES DEL ANFITRIÓN: dos botones y el recordatorio del audio.
   *
   * ⚠️ El botón dice SIEMPRE «Pedir producción», nunca «Siguiente» —ni siquiera
   * cuando ya hubo destapes—: un «siguiente» delataría que queda otra (decisión 07).
   * El número de abajo («la cuarta») no delata nada: con el pozo vacío la llamada
   * también tiene número. Sin número conocido (`siguiente` 0) no se muestra.
   *
   * 🔴 EL RECORDATORIO DEL AUDIO, porque sin él el fallo es mudo: el sonido sale
   * SOLO de esta máquina y les llega a los demás por Meet únicamente si comparte la
   * PESTAÑA con «También compartir el audio». Va en ámbar, NUNCA en verde: el portal
   * no puede saber si el audio se está compartiendo, así que no puede mostrarlo
   * como un estado confirmado.
   */
  /*
   * 🔴 «CARGAR POZO» (oct 2026, propuesta del dueño): arma ANTES de empezar la foto
   * de lo que se va a cantar, y «Pedir producción» saca de ahí sin releer la hoja con
   * la filial mirando. El estado dice SOLO la hora, nunca cuántas: la barra se
   * proyecta (decisión 07). Sin cargar también funciona — el primer «Pedir» la arma.
   */
  function dockHtml(dk) {
    var pedirIcono = dk.preparando ? '<span class="material-symbols-rounded girando">sync</span>'
                                   : '<span class="material-symbols-rounded">campaign</span>';
    var pedirTxt = dk.preparando ? 'Preparando…' : (dk.enLlamada ? 'Llamada en curso…' : 'Pedir producción');
    return '<button type="button" class="btn-pedir" id="btnPedir"' + (dk.enLlamada ? ' disabled' : '') + '>' +
        pedirIcono +
        '<span class="bp-txt"><strong>' + pedirTxt + '</strong>' +
          (!dk.enLlamada && dk.siguiente ? '<small>(' + UI.esc(ordinalMin(dk.siguiente)) + ')</small>' : '') +
        '</span>' +
      '</button>' +
      '<button type="button" class="btn" id="btnCargarPozo"' + (dk.enLlamada || dk.cargando ? ' disabled' : '') + '>' +
        (dk.cargando ? '<span class="material-symbols-rounded girando">sync</span> Cargando…'
                     : '<span class="material-symbols-rounded">savings</span> Cargar pozo') +
      '</button>' +
      '<button type="button" class="btn" id="btnRepetirSirena">' +
        '<span class="material-symbols-rounded">volume_up</span> Repetir sirena</button>' +
      '<p class="pozo-estado' + (dk.pozoCargado ? ' cargado' : '') + '" id="pozoEstado">' +
        (dk.pozoCargado
          ? '<span class="material-symbols-rounded">check_circle</span> Pozo cargado · ' + UI.esc(dk.pozoCargado)
          : '<span class="material-symbols-rounded">info</span> Pozo sin cargar en esta reunión') +
      '</p>' +
      '<p class="aviso-audio" id="avisoAudio">' +
        '<span class="material-symbols-rounded">volume_up</span>' +
        '<span>¿Compartió la pestaña con audio? En Meet, comparta <strong>esta pestaña</strong> ' +
        'y tilde «También compartir el audio».</span></p>';
  }

  /* ── la canción de la mañana en el escenario (solo rama quieta, dic 2026) ── */

  function firmaEscCancion(can) {
    if (can.estado === 'cerrada') {
      var g = can.ganadora;
      return 'cancion|cerrada|' + (g ? [g.id, g.titulo, g.artista, g.votos, g.pct, g.url].join(':') : 'sin_votos') + '|' + (can.cerradaPor || '');
    }
    var ops = (can.opciones || []).map(function (o) {
      return [o.id, o.titulo, o.artista, o.votos, o.pct, o.primero ? 1 : 0].join(':');
    }).join(',');
    return 'cancion|abierta|' + (can.total || 0) + '|' + (can.cierra || '') + '|' + (can.puedeCerrar ? 1 : 0) + '|' + ops;
  }

  function escCancionHtml(can) {
    if (can.estado === 'cerrada') {
      var g = can.ganadora;
      if (!g) {
        return '<div class="esc-cancion esc-cancion-ganadora" data-esc-cancion>' +
          '<span class="material-symbols-rounded esc-can-trofeo">music_note</span>' +
          '<h3 class="esc-can-tit">Hoy nadie votó</h3>' +
          '<p class="esc-can-meta">La votación cerró sin votos registrados.</p>' +
          '<p class="esc-can-nota">Cuando quiera, pida la primera producción abajo.</p>' +
        '</div>';
      }
      var gv = Number(g.votos || 0);
      var gMeta = (g.votos === undefined ? '' : (gv === 1 ? '1 voto' : gv + ' votos')) +
        (g.pct !== undefined ? ' · ' + Number(g.pct) + ' %' : '') +
        (can.cerradaPor ? ' · Cerrada por ' + UI.esc(can.cerradaPor) : '');
      return '<div class="esc-cancion esc-cancion-ganadora" data-esc-cancion>' +
        '<span class="esc-cancion-etq"><span class="material-symbols-rounded">emoji_events</span> Canción ganadora de hoy</span>' +
        '<h3 class="esc-can-tit">' + UI.esc(g.titulo) + '</h3>' +
        (g.artista ? '<p class="esc-can-art">' + UI.esc(g.artista) + '</p>' : '') +
        '<p class="esc-can-meta">' + gMeta + '</p>' +
        (g.url
          ? '<a class="btn btn-primario btn-grande cancion-reproducir" data-cancion-reproducir href="' + UI.esc(g.url) + '" target="_blank" rel="noopener noreferrer">' +
              '<span class="material-symbols-rounded">play_arrow</span> Reproducir</a>'
          : '') +
        '<p class="esc-can-nota">Se abre en otra pestaña. Cuando quiera, pida la primera producción abajo.</p>' +
      '</div>';
    }
    var tot = Number(can.total || 0);
    var totTxt = tot === 1 ? '1 voto' : tot + ' votos';
    var filas = (can.opciones || []).map(function (o) {
      var pct = o.pct !== undefined ? Number(o.pct) : null;
      return '<div class="esc-cancion-op' + (o.primero ? ' es-primera' : '') + '">' +
        (pct !== null ? '<span class="esc-cancion-barra" style="width:' + pct + '%"></span>' : '') +
        '<span class="esc-cancion-op-txt">' +
          '<span class="esc-cancion-op-tit">' + UI.esc(o.titulo) + '</span>' +
          (o.artista ? '<span class="esc-cancion-op-art">' + UI.esc(o.artista) + '</span>' : '') +
        '</span>' +
        (pct !== null ? '<span class="esc-cancion-op-pct">' + pct + ' %</span>' : '') +
      '</div>';
    }).join('');
    return '<div class="esc-cancion" data-esc-cancion>' +
      '<div class="esc-cancion-cab">' +
        '<span class="esc-cancion-etq"><span class="material-symbols-rounded">music_note</span> Canción de la mañana</span>' +
        '<span class="esc-cancion-meta">' +
          '<span>' + UI.esc(totTxt) + '</span>' +
          (can.cierra ? '<span>· Cierra ' + UI.esc(can.cierra) + '</span>' : '') +
        '</span>' +
      '</div>' +
      '<div class="esc-cancion-lista">' + filas + '</div>' +
      (can.puedeCerrar
        ? '<div class="esc-cancion-acc">' +
            '<button type="button" class="btn-accion esc-cancion-cerrar" id="btnCancionCerrar">' +
              '<span class="material-symbols-rounded">emoji_events</span> Cerrar y revelar ahora</button>' +
          '</div>'
        : '') +
    '</div>';
  }

  function cerrarCancionPreguntar() {
    if (S.cerrandoCancion || !S.sala) return;
    UI.confirmarAlLado(UI.id('btnCancionCerrar'), {
      pregunta: '¿Cerrar la votación ahora y revelar la canción ganadora para toda la filial?',
      siHtml: '<span class="material-symbols-rounded">emoji_events</span> Sí, cerrar y revelar',
      claseSi: 'btn-accion',
      idSi: 'btnCancionCerrarSi',
      idNo: 'btnCancionCerrarNo'
    }, cerrarCancionConfirmado);
  }

  function cerrarCancionConfirmado(btnSi, cerrar) {
    if (S.cerrandoCancion || !S.sala || !Sesion.token) return;
    S.cerrandoCancion = true;
    if (btnSi) btnSi.disabled = true;
    var btnNo = UI.id('btnCancionCerrarNo');
    if (btnNo) btnNo.disabled = true;
    var tok = Sesion.token;
    var visita = S.visita;
    API.post({ accion: 'cancionCerrar', token: tok })
      .then(function (r) {
        if (!Sesion.mismaPersona(tok)) return;
        if (!r || !r.ok) {
          UI.toast((r && r.message) || 'No se pudo cerrar la votación.', 'error');
          if (visita === S.visita && cerrar) cerrar();
          return;
        }
        Cancion.aplicar(r.cancion, true);
        if (visita === S.visita && S.estado) {
          S.cancionCerradaHasta = Date.now() + 15000;
          S.estado.cancion = r.cancion;
          renderEscenario();
        }
      })
      .catch(function (e) {
        if (!Sesion.mismaPersona(tok)) return;
        UI.toast((e && e.message) || 'Error de conexión', 'error');
        if (visita === S.visita && cerrar) cerrar();
      })
      .then(function () {
        if (visita === S.visita) S.cerrandoCancion = false;
      });
  }

  /*
   * LO QUE DIJO SU JEFE de esta reunión (sep 2026, paso 3), debajo del estado.
   *
   *   · confirmada          → una línea: «✓ Confirmada por su jefe».
   *   · marcada AUSENTE     → en rojo y con el MOTIVO: es lo único que la perjudica,
   *                           y tiene que poder reclamar a tiempo.
   *   · con OBSERVACIÓN     → la ve (decisión del dueño): es una devolución para
   *                           mejorar, «mejore su iluminación».
   *   · sin revisar         → NADA. No depende de la persona y solo la inquietaría.
   *
   * Lo trae un pedido aparte (`miVerificacion`), no el sondeo de la sala: lee la
   * hoja de verificación, y el sondeo está escrito para no tocar planillas.
   */
  function verifHtml() {
    var v = S.verif;
    if (!v || !v.revisado) return '';
    var obs = v.observacion
      ? '<div class="asis-obs"><span class="material-symbols-rounded">edit_note</span><span>' +
          '<strong>Observación de su jefe</strong> (' + UI.esc(v.por || '') +
          (v.porCargo ? ' · ' + UI.esc(v.porCargo) : '') + '): «' + UI.esc(v.observacion) + '»</span></div>'
      : '';
    if (v.estado === 'AUSENTE') {
      return '<div class="aviso aviso-error asis-verif"><span class="material-symbols-rounded">event_busy</span>' +
        '<span><strong>Su jefe lo marcó ausente</strong>' +
        (v.motivo ? '<br>Motivo: ' + UI.esc(v.motivo) : '') + '</span></div>' + obs;
    }
    // 🔴 La llegada tarde que marcó el jefe (paso 4) también PERJUDICA: va en rojo y con
    // su motivo, para que pueda reclamar a tiempo. `situacion` la trae el backend nuevo.
    if (v.situacion === 'TARDE') {
      return '<div class="aviso aviso-error asis-verif"><span class="material-symbols-rounded">schedule</span>' +
        '<span><strong>Su jefe marcó su ingreso como tardío</strong>' +
        (v.motivo ? '<br>Motivo: ' + UI.esc(v.motivo) : '') + '</span></div>' + obs;
    }
    return '<p class="asis-verif-ok"><span class="material-symbols-rounded">check_circle</span> Confirmada por su jefe</p>' + obs;
  }

  function pedirVerif() {
    if (!S.sala) return;
    var visita = S.visita;
    API.get({ accion: 'miVerificacion', token: Sesion.token })
      .then(function (r) {
        if (visita !== S.visita || !r || !r.ok) return;   // de otra visita, y quizás de otra PERSONA (computadora compartida)
        S.verif = r.verif;
        renderAsistencia();
      })
      .catch(function () { /* se reintenta en el próximo turno del temporizador */ });
  }

  function renderAsistencia() {
    var cont = UI.id('asistenciaCuerpo');
    // `latirAsistencia` llama acá desde su respuesta: si mientras tanto se salió
    // de la sala, `S.estado` ya es null. El `.catch` de esa promesa se tragaba el
    // TypeError sin decir nada, que es peor que el error mismo.
    if (!S.estado || !S.estado.sala) return;
    /*
     * 🗓️ Una reunión que no es la de ingreso no registra asistencia (oct 2026,
     * decisión del dueño). Lo dice el SERVIDOR (`asistencia.cuenta`, o el latido
     * rechazado): acá no se compara ninguna hora.
     */
    var asisE = S.estado.asistencia || {};
    if (asisE.cuenta === false || S.asisNoCuenta) {
      // Se canceló y otra la reemplaza (31-dic-2026): se le dice a cuál tiene que ir.
      var otra = S.estado.sala.hoyCambio && S.estado.sala.hoyCambio.reemplazo;
      cont.innerHTML = '<div class="aviso aviso-info">' +
        '<span class="material-symbols-rounded">info</span>' +
        '<span><strong>Esta reunión no registra asistencia</strong><br>' +
        (otra && otra.nombre
          ? 'Se canceló hoy. Su asistencia se toma en «' + UI.esc(otra.nombre) + '», a las ' + UI.esc(otra.hora || '')
          : 'La asistencia es la de las reuniones de ingreso' +
            (asisE.ingresoHora ? ' (en este turno, la de las ' + UI.esc(asisE.ingresoHora) + ')' : '')) +
        '.</span></div>' + verifHtml();
      return;
    }
    if (!S.estado.sala.abierta) {
      cont.innerHTML = '<p style="font-size:13px;color:var(--txt-dim)">Se registra durante la reunión.</p>' + verifHtml();
      return;
    }
    /*
     * 🔴 Se le dice a QUÉ HORA quedó registrado, y si llegó tarde.
     *
     * Decisión del dueño (ago 2026): las reuniones son a las 8:00 y a las 14:00 y
     * un minuto después ya es tarde. Un "Asistencia registrada" a secas no le
     * sirve a nadie para eso — la persona no tiene forma de saber con qué hora
     * quedó, y se entera recién si alguien se lo reclama días después.
     *
     * ⚠️ Quién llegó tarde lo decide el SERVIDOR (`asisTarde_`). Acá no se compara
     * ninguna hora: sería una segunda copia de la regla, y con el reloj del
     * navegador, que puede estar corrido. El portal solo lo muestra.
     */
    if (S.asisValidada) {
      var hIng = S.asisIngreso ? UI.hora(S.asisIngreso) : null;
      /*
       * 🔴 Si el jefe lo confirmó PUNTUAL, eso gana sobre el cálculo (paso 4,
       * decisión 19): entró a Meet a tiempo y abrió el portal después. Sin esto, la
       * tarjeta le diría «Ingreso tardío» y «Confirmada por su jefe» a la vez.
       */
      var v = S.verif;
      var tarde = S.asisTarde && !(v && v.revisado && v.situacion === 'PRESENTE');
      /*
       * ⚠️ El paréntesis del ternario NO es estético. Sin él, `+ verifHtml()` se
       * pegaba solo a la rama de «Asistencia registrada»: quien llegaba tarde no veía
       * nunca lo que dijo su jefe —ni la observación—, justo quien más la necesita.
       */
      cont.innerHTML = (tarde
        ? '<div class="aviso aviso-error">' +
            '<span class="material-symbols-rounded">running_with_errors</span>' +
            '<span><strong>Ingreso tardío</strong>' +
            (hIng ? '<br>Quedó registrado a las ' + UI.esc(hIng) + '.' : '') +
            '</span></div>'
        : '<div class="aviso aviso-ok">' +
            '<span class="material-symbols-rounded">verified</span>' +
            '<span><strong>Asistencia registrada</strong>' +
            (hIng ? '<br>Hora de ingreso: ' + UI.esc(hIng) + '.' : '') +
            '</span></div>') + verifHtml();
      return;
    }
    /*
     * Los minutos los dice el SERVIDOR (`estado.asistencia.minutos`): la reunión de
     * la tarde pide menos que la de la mañana, y el navegador no puede deducir el
     * turno por su cuenta sin volverse una segunda copia de la regla del corte.
     * Mientras no haya llegado el estado se dice "unos minutos" en vez de arriesgar
     * un número que después cambie en pantalla.
     */
    /*
     * ⚠️ Los minutos los dice el SERVIDOR. Antes esto hablaba de "cámara"; con
     * Google Meet en otra pestaña el portal NO PUEDE VER LA CÁMARA DE NADIE, así
     * que decía una cosa y medía otra. Ahora se dice lo que de verdad se mide:
     * estar en la sala. Lo que la cámara no prueba lo corrige el jefe en la
     * pestaña Asistencia, con su observación al lado.
     */
    var mins = S.estado.asistencia && S.estado.asistencia.minutos;
    var cuanto = mins ? (mins === 1 ? 'un minuto' : mins + ' minutos') : 'unos minutos';

    var faltan = S.asisFaltan;   // minutos, ya calculados por el servidor

    if (S.enReunion) {
      cont.innerHTML = '<div class="aviso aviso-info">' +
        '<span class="material-symbols-rounded">how_to_reg</span>' +
        '<span>En la reunión. ' +
        (faltan != null
          ? (faltan <= 1 ? 'Falta menos de un minuto.' : 'Faltan ' + faltan + ' min.')
          : 'Contando…') +
        '</span></div>' + verifHtml();
      return;
    }

    /*
     * 🔴 Si salió de la reunión A MITAD de la cuenta NO se dice "quédese N
     * minutos": el servidor conserva lo que ya lleva, así que ese texto le pediría
     * empezar de nuevo algo que no se perdió — y quien crea que perdió el progreso
     * es probable que ni lo intente.
     */
    if (faltan != null && faltan > 0 && faltan < mins) {
      cont.innerHTML = '<div class="aviso aviso-info">' +
        '<span class="material-symbols-rounded">hourglass_top</span>' +
        '<span>Se pausó: lo que lleva no se pierde. Vuelva a esta pantalla — ' +
        (faltan <= 1 ? 'falta menos de un minuto' : 'faltan ' + faltan + ' min') +
        '.</span></div>' + verifHtml();
      return;
    }

    cont.innerHTML = '<p style="font-size:13px;color:var(--txt-dim)">' +
      'Deje esta pantalla abierta ' + cuanto +
      ' para que quede registrada su asistencia.</p>' + verifHtml();
  }

  /* ── acciones ──────────────────────────────────────────────────────── */

  // Devuelve SIEMPRE una promesa, incluso al cortar por reentrada: los llamadores
  // encadenan un .then para volver a habilitar su botón, y devolver undefined lo
  // dejaría deshabilitado para siempre por un doble clic. Resuelve `true` solo si
  // el servidor dijo ok (ver `botonOcupado`).
  function accion(payload, alOk) {
    if (S.enviando) return Promise.resolve();
    S.enviando = true;
    var visita = S.visita;
    var salioBien = false;
    return API.post(payload)
      .then(function (r) {
        if (!r || !r.ok) { UI.toast((r && r.message) || 'No se pudo completar.', 'error'); return; }
        salioBien = true;
        if (visita !== S.visita) return;   // ya está en otra sala: lo de esta no se aplica allá
        if (alOk) alOk(r);
        refrescarTrasCambio();
      })
      .catch(function (e) { UI.toast(e.message || 'Error de conexión.', 'error'); })
      .then(function () { if (visita === S.visita) S.enviando = false; return salioBien; });
  }

  /*
   * 🔴 Lo que contestó el servidor al tomar la sala se aplica EN EL ACTO (dic 2026). Antes
   * se esperaba a la consulta siguiente, y si esa consulta se caía (o la pestaña quedaba
   * escondida detrás de Meet) el bloque seguía en «Tomando la sala…». Solo el bloque del
   * mando: el resto de la pantalla lo pone la próxima consulta, como siempre.
   */
  function aplicarMando(r) {
    if (!S.estado || !r || !r.anfitrion) return;
    S.estado.anfitrion = r.anfitrion;
    S.estado.soyAnfitrion = !!r.soyAnfitrion;
  }

  /*
   * El botón dice que el clic entró mientras el pedido viaja (segundos, en Apps
   * Script). Sin esto, quien toma la sala no veía NADA, volvía a apretar —y el
   * segundo clic lo descarta `S.enviando` en silencio—.
   *
   * Revisión de Gemini (7-nov-2026), dos huecos con el mismo origen —el bloque solo se
   * repinta si cambia su FIRMA (`pintarSi`)—:
   *   · Si el bloque se repinta MIENTRAS viaja el pedido (el anfitrión pasó a «sin
   *     señal»), el botón nuevo nacía habilitado y apretarlo no hacía nada. Por eso
   *     `S.tomando` y `marcarTomando()`, que corre después de cada repintado.
   *   · Al volver, se BORRA la firma: el bloque se repinta sí o sí. Si salió bien, con
   *     el estado nuevo; si salió mal, en el acto. Sin eso, si el estado nuevo era igual
   *     al de antes del clic (otro la volvió a tomar), el botón quedaba en «Tomando…».
   */
  function botonOcupado(id, texto) {
    if (!UI.id(id)) return function () {};
    var visita = S.visita;
    S.tomando = texto;
    marcarTomando();
    return function () {
      if (visita !== S.visita) return;   // salió de la sala mientras viajaba
      S.tomando = null;
      var cont = UI.id('anfitrionCuerpo');
      if (cont) cont.removeAttribute('data-firma');
      // Salga bien o mal, el bloque se repinta YA: si salió bien, con lo que contestó el
      // servidor (`aplicarMando`); si no, como estaba. Nunca queda en «Tomando…».
      if (S.estado && S.sala) renderAnfitrion();
    };
  }

  /** Mientras viaja un pedido de tomar la sala, todo botón de acción del bloque se ve ocupado. */
  function marcarTomando() {
    var cont = UI.id('anfitrionCuerpo');
    if (!S.tomando || !cont) return;
    Array.prototype.forEach.call(cont.querySelectorAll('.btn-accion'), function (b) {
      b.disabled = true;
      b.innerHTML = '<span class="material-symbols-rounded">hourglass_top</span> ' + UI.esc(S.tomando);
    });
  }

  /* Tomar una sala LIBRE. Sin contraseña: ver el comentario de `renderAnfitrion`. */
  function reclamar() {
    if (S.enviando) return;
    // Cuenta como decisión: si sale mal, no se reintenta sola en el próximo sondeo.
    S.autoTomaResuelta = true;
    var devolver = botonOcupado('btnReclamar', 'Tomando la sala…');
    accion({ accion: 'reclamarAnfitrion', token: Sesion.token, salaId: S.sala.id },
      function (r) { aplicarMando(r); UI.toast('Tomó la sala.', 'ok'); }).then(devolver);
  }

  /*
   * Sacarle la sala a otro. Pide confirmación aparte de la contraseña: la contraseña
   * responde "¿es usted?" y esto responde "¿seguro que quiere sacársela a él?", que
   * son dos preguntas distintas. Es una acción sobre el trabajo de otra persona,
   * delante de toda la filial.
   *
   * 🔴 La pregunta va EN LA PÁGINA (`UI.confirmarAlLado`), nunca con window.confirm: en el
   * Sites el navegador la bloqueaba en silencio y el botón no hacía nada (dic 2026).
   * Guard: verify-tomar-sala.mjs (rechaza todo diálogo del navegador, como el Sites).
   */
  function desplazar() {
    // Un Enter o un clic de más mientras viaja no vuelve a preguntar «¿tomarla?».
    if (S.enviando) return;
    var input = UI.id('passAnfitrion');
    var pass = input ? input.value : '';
    if (!pass) { UI.toast('Escriba su contraseña.', 'error'); return; }

    var quien = (S.estado && S.estado.anfitrion) ? S.estado.anfitrion.nombre : 'el anfitrión actual';
    UI.confirmarAlLado(UI.id('btnDesplazar'), {
      pregunta: '¿Tomarle la sala a ' + quien + '? Deja de poder pedir producción; la videollamada no se corta.',
      siHtml: '<span class="material-symbols-rounded">shield_person</span> Sí, tomar la sala',
      claseSi: 'btn-accion', idSi: 'btnDesplazarSi', idNo: 'btnDesplazarNo'
    }, desplazarConfirmado);
  }

  function desplazarConfirmado() {
    if (S.enviando || !S.sala) return;
    var input = UI.id('passAnfitrion');
    var pass = input ? input.value : '';
    if (!pass) { UI.toast('Escriba su contraseña.', 'error'); return; }
    var no = UI.id('btnDesplazarNo');
    if (no) no.disabled = true;
    var devolver = botonOcupado('btnDesplazarSi', 'Tomando la sala…');
    accion({ accion: 'reclamarAnfitrion', token: Sesion.token, salaId: S.sala.id,
             password: pass, desplazar: true },
      function (r) {
        aplicarMando(r);
        UI.toast('Tomó la sala' + (r.desplazado ? ' (era de ' + r.desplazado + ')' : '') + '.', 'ok');
      })
      .then(devolver);
  }

  /*
   * Entrar a una sala LIBRE siendo quien puede abrirla la toma sola.
   *
   * Abrir la reunión costaba dos pantallas: entrar a la sala y después escribir la
   * contraseña en el panel de la derecha. Con toda la filial esperando el video,
   * esa segunda pantalla es puro trámite: la sala está vacía, no se le quita nada a
   * nadie y soltarla es un clic.
   *
   * 🔴 UNA sola vez por visita a la sala, y LIBERAR también cuenta como decidido.
   *
   * Esto no es prolijidad: sin la marca, soltar la sala estando adentro la volvía a
   * tomar en el sondeo siguiente —dos segundos después— y no había manera de
   * liberarla sin salirse de la reunión. Lo encontró el test, no el razonamiento.
   *
   * El mismo freno evita que un rechazo del servidor se convierta en un POST cada
   * 2 s durante toda la reunión, y encima sobre una acción que ESCRIBE.
   *
   * ⚠️ Y solo con la sala VACÍA. Si ya la tiene otro, el camino es el de desplazar
   * —con contraseña y confirmación—, nunca este.
   */
  function autoTomarSala(r) {
    if (S.autoTomaResuelta) return;
    if (!r.puedoReclamar || r.anfitrion || r.soyAnfitrion) return;
    S.autoTomaResuelta = true;

    accion({ accion: 'reclamarAnfitrion', token: Sesion.token, salaId: S.sala.id },
      function () { UI.toast('Abriendo la sala…', 'info'); });
  }

  /**
   * Abre la sala para toda la filial. Solo el anfitrión.
   *
   * 🔴 Es lo que antes hacía solo el video incrustado al darle la corona al
   * anfitrión. Ver el comentario largo en `renderAnfitrion`.
   *
   * ⚠️ Va por `accion()`, que ya frena el doble clic y refresca el sondeo. Es
   * idempotente en el servidor: apretarlo dos veces deja la sala abierta las dos
   * veces, así que un reintento no puede romper nada.
   */
  function abrirSala() {
    accion({ accion: 'abrirSala', token: Sesion.token, salaId: S.sala.id },
      function () { UI.toast('Sala abierta para todos.', 'ok'); });
  }

  function liberar() {
    // Soltar la sala es una decisión: no se la vuelve a tomar sola en el próximo
    // sondeo. Se marca ANTES de mandar, o el sondeo que corre en paralelo llega
    // primero a `autoTomarSala` con la sala ya libre.
    S.autoTomaResuelta = true;
    accion({ accion: 'liberarAnfitrion', token: Sesion.token, salaId: S.sala.id },
      function () { UI.toast('Sala liberada.', 'ok'); });
  }

  /*
   * Pedir producción tarda: el clic viaja a Apps Script y hasta que vuelve no pasa
   * NADA en pantalla. El anfitrión, con toda la filial mirándolo, no sabe si su clic
   * entró — y vuelve a apretar.
   *
   * 🔴 Que se deshabilite al instante no es solo cortesía: `iniciarRonda` ESCRIBE, y
   * los POST que escriben no se reintentan solos justamente porque repetirlos
   * duplica (ver POST_REPETIBLE). El doble clic ya lo frenaba `S.enviando`, pero en
   * silencio: el segundo clic no hacía nada y tampoco se veía que el primero seguía
   * en camino.
   */
  /*
   * ══════════════════════════════════════════════════════════════════════════
   * 🔴 LA LLAMADA ARRANCA EN EL ACTO EN LA PANTALLA QUE SE PROYECTA (oct 2026).
   * ══════════════════════════════════════════════════════════════════════════
   *
   * El dueño lo reportó así: «a veces ni hace la cuenta y todo el show… tarda mucho y
   * parece que mientras carga y da el show todo se mezcla». Medido en el preview con
   * la demora de Apps Script: al apretar, la pantalla esperaba la respuesta Y DESPUÉS
   * un sondeo entero (que podía estar en vuelo con el estado de antes del clic) para
   * enterarse de la llamada. Con 2 s por pedido se perdía «Preparando…»; con 3,5,
   * también «¡a la una!»; con Apps Script cargado, la llamada entera — y la pantalla
   * pasaba directo a la tarjeta, sin cuenta.
   *
   * Ahora, en el mismo clic:
   *   1. se pinta la llamada LOCAL —«LA SEGUNDA · Preparando…», con el número que ya
   *      decía el botón—, que no dice nada de lo que viene (es igual con el pozo
   *      vacío), y el botón dice «Preparando…»;
   *   2. la respuesta del servidor YA trae la llamada con su `finTs`: se pinta sin
   *      esperar a ningún sondeo, y los golpes siguen desde ahí;
   *   3. una respuesta vieja que llegue después no la puede deshacer (`respuestaVieja`).
   *
   * 🔴 `iniciarRonda` ESCRIBE y no se reintenta sola (POST_REPETIBLE): si falla, la
   * pantalla VUELVE a lo que tenía y el botón queda listo para apretar de nuevo, con el
   * motivo a la vista. Una llamada local colgada en «Preparando…» sería peor que nada.
   */
  function pedirProduccion() {
    if (S.pidiendo || !S.estado || !S.sala) return;
    var antes = S.estado;
    var rAntes = antes.ronda || {};
    S.pidiendo = true;
    S.ultimoDestape = null;
    S.destapeEnVuelo = 0;
    S.destapeUltimo = 0;
    S.ignorarRonda = { id: rAntes.rondaId || '', hasta: Date.now() + 25000 };

    var local = copiaEstado(antes);
    local.ronda = {
      rondaId: 'local', fase: 'llamada', provisional: true, finTs: 0,
      llamadaMs: rAntes.llamadaMs || 0, ordinal: rAntes.siguiente || 0,
      itemActual: null, revelados: 0, enShow: true, destapeTs: 0,
      siguiente: rAntes.siguiente || 0, pozoCargado: rAntes.pozoCargado || '',
      historial: rAntes.historial || []
    };
    aplicar(local);

    var visita = S.visita;   // la visita y no la sala: ver `consultarAparte`
    API.post({ accion: 'iniciarRonda', token: Sesion.token, salaId: S.sala.id })
      .then(function (r) {
        if (visita !== S.visita) return;
        if (!r || !r.ok) throw new Error((r && r.message) || 'No se pudo pedir producción.');
        var est = copiaEstado(S.estado);
        est.ronda = r.ronda;
        if (!respuestaVieja(est)) aplicar(est);
      })
      .catch(function (e) {
        if (visita !== S.visita) return;
        S.ignorarRonda = null;
        if (S.estado && S.estado.ronda && S.estado.ronda.provisional) aplicar(antes);
        UI.toast((e && e.message) || 'Error de conexión.', 'error');
      })
      .then(function () { if (visita === S.visita) { S.pidiendo = false; pollYa(); } });
  }

  /** Copia superficial del estado de la sala: lo justo para cambiarle la ronda. */
  function copiaEstado(est) {
    var c = {};
    Object.keys(est || {}).forEach(function (k) { c[k] = est[k]; });
    return c;
  }

  /*
   * «Cargar pozo»: la foto de lo que se va a cantar, ANTES de empezar (ver `dockHtml`).
   * Es idempotente en el servidor, así que el transporte la puede reintentar sola.
   */
  function cargarPozo() {
    if (S.pidiendo || !S.sala) return;
    S.pidiendo = true;
    S.cargandoPozo = true;
    renderEscenario();
    var visita = S.visita;   // la visita y no la sala: ver `consultarAparte`
    API.post({ accion: 'cargarPozo', token: Sesion.token, salaId: S.sala.id })
      .then(function (r) {
        if (visita !== S.visita) return;
        if (!r || !r.ok) throw new Error((r && r.message) || 'No se pudo cargar el pozo.');
        UI.toast('Pozo cargado.', 'ok');
        var est = copiaEstado(S.estado);
        est.ronda = r.ronda;
        if (!respuestaVieja(est)) aplicar(est);
      })
      .catch(function (e) {
        if (visita !== S.visita) return;
        UI.toast((e && e.message) || 'Error de conexión.', 'error');
      })
      .then(function () {
        if (visita !== S.visita) return;
        S.pidiendo = false;
        S.cargandoPozo = false;
        renderEscenario();
      });
  }

  /*
   * ⚠️ Acá vivía `anotar`, que mandaba `registrarProduccion` desde el countdown.
   * Se fue con el pozo (sep 2026): ahora se carga ANTES, con el teléfono del lead,
   * y eso lo maneja el módulo `Pozo`. El backend responde 'obsoleto' a la acción
   * vieja, con un mensaje que dice qué hacer.
   */

  /*
   * ══════════════════════════════════════════════════════════════════════════
   * 🔴 Volver a la pestaña: repintar la llamada YA, sin esperar el próximo tick.
   * ══════════════════════════════════════════════════════════════════════════
   *
   * Chromium FRENA las pestañas que no están adelante: al minuto baja los
   * temporizadores a uno por segundo y, tras unos minutos de fondo, a uno por
   * MINUTO. El tick de la llamada es un `setInterval`, así que en una pestaña de
   * fondo —o en un celular con la pantalla apagada— el golpe SE CONGELA.
   *
   * Lo caro no es que se congele mientras nadie mira: es que al VOLVER puede
   * quedarse mostrando un golpe viejo hasta un minuto, y el sondeo también está
   * frenado, así que la persona vuelve al festejo y ve una pantalla que miente.
   * El síntoma que reportó el dueño: 'se quedó clavado y después pegó un salto'.
   *
   * No se puede desactivar el frenado desde la página. Lo que sí se puede es no
   * hacerle esperar ni un segundo cuando vuelve.
   */
  function alVolverAlFrente() {
    if (!S.sala) return;
    if (S.estado && S.estado.ronda && S.estado.ronda.fase === 'llamada') {
      pintarLlamada(S.estado.ronda);
    }
    pollYa();
  }

  /**
   * "Entré a la reunión" / "salí de la reunión".
   *
   * 🔴 REEMPLAZA a `alCambiarCamara` (sep 2026). Antes esto lo disparaba el video
   * incrustado al avisar que la cámara se prendía o apagaba. Con Google Meet en
   * otra pestaña **el portal no puede ver la cámara de nadie**, así que ahora lo
   * dispara la persona al apretar "Entrar a la reunión".
   *
   * ⚠️ Es un auto-reporte más débil que el anterior y no se disimula: quien deja
   * el portal abierto y se va sigue sumando latidos. Lo corrige la lista de
   * verificación, donde el responsable confirma a su gente.
   */
  function alEntrarAReunion(entro) {
    S.enReunion = !!entro;
    arrancarLatido();
    render();
  }

  /** El primer latido ya, y después uno por minuto. Solo si dijo que entró y falta registrarla. */
  function arrancarLatido() {
    clearInterval(S.timerAsis);
    S.timerAsis = null;
    if (S.enReunion && !S.asisValidada) {
      latirAsistencia();
      ritmoLatido(Cfg.ASIS_PING_MS);
    }
  }

  /** Cada cuánto late. No manda ninguno en el acto. */
  function ritmoLatido(ms) {
    clearInterval(S.timerAsis);
    S.timerAsis = (S.enReunion && !S.asisValidada) ? setInterval(latirAsistencia, ms) : null;
  }

  /*
   * ⚠️ Un latido por vez. El de la cámara al encenderse y el del intervalo pueden
   * salir juntos, y el servidor —que no toma candado para esto— contaría los dos:
   * la asistencia se validaría un minuto antes, o quedaría la fila duplicada en la
   * planilla. No es grave, pero una persona listada dos veces en el control de
   * asistencia es justo el tipo de cosa que después hay que explicar.
   *
   * 🔴 Por VISITA (31-dic-2026): quien toca la reunión cancelada y se pasa enseguida a la
   * que la reemplaza tiene todavía viajando el latido de la primera. Con una sola marca
   * para todas las salas, ese latido frenaba el de la nueva y su respuesta le apagaba el conteo.
   */
  var latiendo = 0;   // la visita cuyo latido está viajando (0 = ninguno)

  function latirAsistencia() {
    if (!S.sala || latiendo === S.visita) return;
    var visita = latiendo = S.visita;
    /*
     * ⚠️ Se manda `enReunion` Y `camaraActiva` con el mismo valor, a propósito.
     *
     * El backend y el frontend se publican por separado. Si el FRONTEND llegara
     * primero y mandara solo el nombre nuevo, el backend viejo leería undefined →
     * "no está presente" → **nadie quedaría registrado en toda la reunión**, sin un
     * solo error en pantalla. El backend nuevo acepta los dos nombres; esto cubre
     * el orden de despliegue contrario. Se saca en el paso de limpieza, cuando
     * ambos lados lleven un despliegue de convivencia.
     */
    API.post({ accion: 'pingAsistencia', token: Sesion.token, salaId: S.sala.id,
               enReunion: S.enReunion, camaraActiva: S.enReunion })
      .then(function (r) {
        if (visita !== S.visita) return;   // ya está en otra sala: su latido no toca a esta
        if (!r || !r.ok) return;
        /*
         * Esta reunión no es la de ingreso (oct 2026): el servidor no cuenta nada y el
         * panel lo explica (`renderAsistencia`).
         * 🔴 El latido se ESPACIA, no se corta (31-dic-2026): el Director puede hacer que
         * esta reunión reemplace a la de ingreso con la gente ya adentro, y con la pestaña
         * escondida —todos están mirando Meet— el sondeo no corre: nadie más se enteraría.
         */
        if (r.noCuenta) {
          S.asisNoCuenta = r.motivo || 'Esta reunión no registra asistencia.';
          ritmoLatido(Cfg.ASIS_ESPERA_MS);
          renderAsistencia();
          return;
        }
        if (S.asisNoCuenta) {   // pasó a tomar asistencia, y este latido ya contó
          S.asisNoCuenta = '';
          ritmoLatido(Cfg.ASIS_PING_MS);
        }
        // Contó: el panel no puede seguir diciendo que esta reunión no registra (con el Portal escondido no hay sondeo).
        if (S.estado && S.estado.asistencia) S.estado.asistencia.cuenta = true;
        S.asisFaltan = (r.faltanMin != null) ? r.faltanMin : r.faltan;
        // La hora de ingreso y la puntualidad las decide el SERVIDOR; acá solo
        // se guardan para pintarlas. Ver `renderAsistencia`.
        if (r.ingreso != null) S.asisIngreso = r.ingreso;
        S.asisTarde = !!r.tarde;
        if (r.validado) {
          S.asisValidada = true;
          clearInterval(S.timerAsis); S.timerAsis = null;
          /*
           * El aviso lleva la HORA, y dura más si llegó tarde: es el momento en
           * que la persona se entera de con qué hora quedó, y un cartel de 3,8 s
           * que dice algo que después le van a reclamar no alcanza.
           */
          UI.toast(S.asisTarde
            ? 'Ingreso tardío: quedó registrado a las ' + UI.hora(S.asisIngreso) + '.'
            : 'Asistencia registrada. Hora de ingreso: ' + UI.hora(S.asisIngreso) + '.',
            S.asisTarde ? 'error' : 'ok', 8000);
        }
        renderAsistencia();
      })
      .catch(function () {})
      .then(function () { if (latiendo === visita) latiendo = 0; });
  }

  /* ── festejo ───────────────────────────────────────────────────────── */

  /*
   * ⚠️ Acá vivían `celebrar` y `cerrarCelebracion`, que abrían y cerraban el
   * overlay oscuro del destape. Se fueron en sep 2026: la tarjeta la pinta el
   * escenario (`renderEscenario`) y se queda; el sonido y el confeti los dispara
   * `detectarDestape`.
   */

  function repetirSirena() { if (S.ultimoItem) { Audio_.tocar(S.ultimoItem.tipo); Confeti.tirar(S.ultimoItem.tipo); } }

  return {
    entrar: entrar, salir: salir,
    activa: function () { return !!S.sala; },
    alVolverAlFrente: alVolverAlFrente,
    alEntrarAReunion: alEntrarAReunion,
    /*
     * ⚠️ El Pozo lo llama al cargar o quitar: el contador del panel ("2 esperando
     * turno") cambia sin que cambie nada del estado de la sala, así que el sondeo
     * NO lo repintaría — `pintarSi` compara una firma y esa firma no lo incluye.
     * Sin esto, la persona carga y el panel sigue diciendo que no tiene nada.
     */
    repintarFestejo: function () { if (S.estado) renderFestejo(); },
    repetirSirena: repetirSirena
  };
})();


/* ══════════════════════════════════════════════════════════════════════════
   Pantalla completa — la pantalla que se PROYECTA
   ══════════════════════════════════════════════════════════════════════════ */
/*
 * 🔴 Por qué existe: con Google Meet en OTRA pestaña, esta es la pantalla que la
 * filial mira junta. Acá viven la cuenta regresiva, los botones de producción y el
 * festejo, y es lo que se proyecta en la reunión.
 *
 * Nació cuando el video estaba incrustado, porque la pantalla completa de aquel
 * maximizaba solo su iframe y se llevaba puesto todo lo que dibuja el portal. Hoy
 * vale más todavía: no hay ningún video que pueda taparla.
 */
var Pantalla = (function () {
  var DESTINO = '.sala-layout';
  var guardados = [];

  function elemento() { return document.querySelector(DESTINO); }
  function activa() { return !!document.fullscreenElement; }

  /*
   * 🔴 Los avisos y el festejo viven FUERA de la sala en el árbol de la página, y en
   * pantalla completa el navegador dibuja SOLO lo que está adentro del elemento
   * maximizado. Sin mudarlos, al entrar en pantalla completa desaparecen los dos —
   * o sea que se perdería el festejo, que es exactamente lo que este cambio viene a
   * salvar, y encima sin ningún error.
   *
   * Se mudan al entrar y se devuelven al salir. Se guarda de dónde salió cada uno
   * en vez de suponer que era `body`: suponerlo funciona hasta que alguien los
   * mueva, y ahí falla en silencio.
   */
  function mudar(hacia) {
    // Idempotente: `fullscreenchange` puede llegar más de una vez estando ya
    // maximizado, y mudar dos veces dejaría `guardados` con entradas repetidas.
    if (guardados.length) return;
    ['toasts'].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      guardados.push({ el: el, padre: el.parentNode });
      try { hacia.appendChild(el); } catch (e) {}
    });
  }

  function devolver() {
    guardados.forEach(function (g) {
      try { g.padre.appendChild(g.el); } catch (e) {}
    });
    guardados = [];
  }

  /*
   * 🔴 iPhone NO deja poner en pantalla completa un elemento cualquiera: Safari en
   * iOS solo la da para un <video>. El botón ahí no puede funcionar nunca.
   *
   * Se esconde por CAPACIDAD (`document.fullscreenEnabled`), no adivinando el
   * teléfono por su user-agent: la lista de excepciones envejece y hoy falla al
   * revés en las tablets. Un botón que no hace nada es peor que no tenerlo: la
   * persona lo aprieta en medio de la reunión y cree que el portal se colgó.
   */
  function ajustarDisponibilidad() {
    var puede = (typeof document.fullscreenEnabled === 'undefined') || document.fullscreenEnabled;
    // Los dos botones: el de la franja y el del encabezado (quien conduce).
    ['btnPantalla', 'btnPantallaCab'].forEach(function (id) {
      var b = UI.id(id);
      if (b) b.style.display = puede ? '' : 'none';
    });
  }

  function alternar() {
    var el = elemento();
    if (!el) return;
    if (activa()) {
      if (document.exitFullscreen) document.exitFullscreen();
      return;
    }
    var pedir = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!pedir) { UI.toast('Su navegador no permite pantalla completa acá.', 'info'); return; }
    // Puede rechazarse (permisos, un gesto que el navegador no considera válido):
    // se avisa en vez de dejar un botón que no hace nada.
    Promise.resolve(pedir.call(el)).catch(function () {
      UI.toast('El navegador no dejó abrir la pantalla completa.', 'error');
    });
  }

  /*
   * ════════════════════════════════════════════════════════════════════════
   * EL PANEL: en pantalla completa arranca ESCONDIDO para todos (sep 2026)
   * ════════════════════════════════════════════════════════════════════════
   *
   * En pantalla completa —que es como se proyecta la reunión— se ve el ESCENARIO:
   * la llamada, la tarjeta y, para el anfitrión, sus controles. El panel (el pozo,
   * la asistencia, el anfitrión) queda detrás del ojito.
   *
   * ⚠️ Hasta sep 2026 el panel se abría SOLO al empezar la ronda y al anfitrión le
   * arrancaba abierto: la llamada y el botón de pedir vivían ADENTRO del panel, y
   * sin abrirlo nadie veía la cuenta. Desde que viven en el escenario, abrirlo en
   * plena ceremonia solo le achicaría a la sala la tarjeta proyectada. Si alguien
   * lo abre a mano, se queda abierto y el escenario le deja lugar al costado.
   *
   * ⚠️ Nada de esto se guarda entre sesiones: alcanzaría con haberlo dejado abierto
   * una vez para que apareciera proyectado en la reunión siguiente.
   */
  function panelOculto() {
    var el = elemento();
    return !!(el && el.classList.contains('panel-oculto'));
  }

  function ponerPanel(oculto) {
    var el = elemento();
    if (!el) return;
    // El icono lo alterna el CSS a partir de esta clase: ver `.ico-full`.
    el.classList.toggle('panel-oculto', !!oculto);
    var b = UI.id('btnPanel');
    if (b) {
      var txt = oculto ? 'Mostrar el panel' : 'Esconder el panel';
      b.title = txt;
      b.setAttribute('aria-label', txt);
    }
  }

  function alternarPanel() { ponerPanel(!panelOculto()); }

  function alCambiar() {
    var el = elemento();
    // El icono lo alterna el CSS con `:fullscreen`: no hay estado que sincronizar.
    // Solo si lo maximizado es la SALA: la ruleta también tiene pantalla completa.
    if (el && document.fullscreenElement === el) {
      mudar(el);
      ponerPanel(true);
    } else {
      devolver();
      // Al salir, el panel vuelve a ser una columna del layout: dejarlo escondido
      // dejaría un hueco al costado y ningún botón a la vista para recuperarlo
      // (el de esconderlo solo se ve en pantalla completa).
      if (el) el.classList.remove('panel-oculto');
    }
  }

  /*
   * 🔴 Salir de la sala DEBE apagar la pantalla completa, y no es cosmético.
   *
   * El elemento maximizado es la vista de la sala. Al salir, esa vista se esconde
   * pero la pantalla completa sigue puesta: queda el navegador maximizado mostrando
   * NADA, y sin más salida que Escape. Peor todavía, los avisos y el festejo están
   * mudados adentro de esa vista escondida, así que el portal se queda SIN AVISOS
   * en todas las pantallas — un portal a medio funcionar, sin un solo error.
   *
   * Se comprobó con una sonda: salir con "Salas" dejaba las tres cosas rotas a la vez.
   */
  function apagar() {
    if (activa() && document.exitFullscreen) {
      try { document.exitFullscreen(); } catch (e) {}
    }
  }

  return {
    alternar: alternar, alternarPanel: alternarPanel,
    alCambiar: alCambiar, activa: activa, apagar: apagar,
    panelOculto: panelOculto,
    ajustarDisponibilidad: ajustarDisponibilidad
  };
})();


/* ══════════════════════════════════════════════════════════════════════════
   Dashboard
   ══════════════════════════════════════════════════════════════════════════ */
var Dashboard = (function () {
  var timer = null;

  /*
   * Las salas que ya vinieron en la respuesta de arranque (`login` o `yo`).
   *
   * 🔴 Lleva marca de tiempo y se usa UNA sola vez. El dato es efímero —el estado
   * de una sala cambia solo, con quien la toma o la libera—, así que pintar una
   * precarga vieja mostraría salas "sin abrir" que ya están en vivo, sin ningún
   * error y justo en la pantalla que se mira para decidir a cuál entrar.
   */
  var precarga = null;

  function precargar(salas) {
    precarga = salas ? { salas: salas, ts: Date.now() } : null;
  }

  var ESTADO = {
    live:    { chip: 'chip-verde', txt: 'En vivo' },
    pending: { chip: 'chip-ambar', txt: 'Pendiente' },
    offline: { chip: 'chip', txt: 'Sin abrir' }
  };

  /*
   * 🔴 UN pedido por vez, nada con la pestaña escondida, y UN aviso por caída (oct
   * 2026). Era un `setInterval` de 12 s sin freno: con Apps Script lento (cada pedido
   * tarda ~2 s en el mejor caso, y mucho más saturado) se encimaban, cada caída de
   * red tiraba un cartel rojo cada 12 s, y la pestaña escondida —la gente está en
   * Meet— seguía preguntando por una pantalla que nadie mira.
   */
  var enVuelo = false, avisoCaida = false;

  function cargar() {
    if (enVuelo || document.hidden || !Sesion.token) return;
    enVuelo = true;
    var tok = Sesion.token;
    API.get({ accion: 'salas', token: tok })
      .then(function (r) {
        if (!Sesion.mismaPersona(tok)) return;
        if (!r || !r.ok) return;
        avisoCaida = false;
        pintar(r.salas);
        App.aplicarIngreso(r.ingreso);
        if (r.cancion !== undefined) Cancion.aplicar(r.cancion);
      })
      .catch(function (e) {
        if (!Sesion.mismaPersona(tok)) return;
        if (avisoCaida) return;
        avisoCaida = true;
        UI.toast((e && e.message) || 'No se pudieron leer las salas.', 'error');
      })
      .then(function () { enVuelo = false; });
  }

  /*
   * Las portadas viven en el repo (img/), no en la nube de quien las generó.
   *
   * El prototipo apuntaba a URLs de AI Studio (lh3.googleusercontent.com/aida-public/…),
   * que es alojamiento temporal: responden hoy y pueden desaparecer sin aviso. Una
   * tarjeta rota en la pantalla de entrada, en plena reunión, por un servidor que no
   * es nuestro. Están descargadas y versionadas al lado del resto.
   *
   * El mapa es del FRONTEND a propósito: la portada es identidad visual, no un dato
   * del negocio, y no tiene por qué viajar en cada respuesta del servidor.
   */
  var PORTADA = { sirari: 'img/sirari.svg', leones: 'img/leones.svg', jaguares: 'img/jaguares.svg' };

  /*
   * 🗓️ Desde oct 2026 las reuniones las configura el Director, y el SERVIDOR las manda
   * ordenadas para quien mira: primero la suya de ahora (o la próxima de hoy), después
   * el resto de las suyas, y las demás al final. Acá no se reordena nada.
   */
  function pintar(salas) {
    var cont = UI.id('grillaSalas');
    var hayOtras = salas.some(function (s) { return s.mia === false; });
    var yaSeparo = false;
    var html = salas.map(function (s) {
      var e = ESTADO[s.estado] || ESTADO.offline;
      // La imagen que subió el Director; sin ella, la portada de siempre (si la hay).
      var img = s.imagen || PORTADA[s.id];
      /*
       * Un separador antes de la primera que NO es suya, solo si además hay suyas:
       * con todas ajenas (alguien sin grupo) sería un título sobre nada.
       */
      var sep = '';
      if (hayOtras && s.mia === false && !yaSeparo) {
        yaSeparo = true;
        if (salas.some(function (x) { return x.mia; })) sep = '<div class="salas-sep">Otras reuniones</div>';
      }
      var cuando = s.ahora
        ? '<span class="sala-cuando ahora"><span class="latido"></span>Ahora</span>'
        : (s.hoyHora ? '<span class="sala-cuando">Hoy ' + UI.esc(s.hoyHora) + '</span>' : '');
      var hoyCambioHtml = '';
      if (s.hoyCambio && s.hoyCambio.tipo) {
        var hc = s.hoyCambio;
        var hcTipo = String(hc.tipo);
        var hcTxt = '';
        if (hcTipo === 'cancelada') {
          hcTxt = 'Cancelada hoy' + (Array.isArray(hc.extras) && hc.extras.length
            ? ' · Extra a las ' + hc.extras.join(', ') : '');
          // A cuál tiene que ir: la extra que la reemplaza para quien mira (31-dic-2026).
          if (hc.reemplazo && hc.reemplazo.nombre) hcTxt += ' · vaya a «' + hc.reemplazo.nombre + '», ' + (hc.reemplazo.hora || '');
        } else if (hcTipo === 'movida') {
          hcTxt = 'Hoy a las ' + (hc.hora || '') + (Array.isArray(hc.extras) && hc.extras.length
            ? ' · Extra a las ' + hc.extras.join(', ') : '');
        } else if (hcTipo === 'extra') {
          hcTxt = (Array.isArray(hc.extras) && hc.extras.length > 1)
            ? 'Hoy hay extras a las ' + hc.extras.join(' y ')
            : 'Hoy hay una extra a las ' + (hc.hora || (hc.extras && hc.extras[0]) || '');
        }
        // Esa extra ES hoy su reunión de ingreso (el servidor lo decide por persona).
        if (hc.ingreso === true) hcTxt += ' · toma asistencia';
        if (hcTxt) {
          var hcIco = hcTipo === 'cancelada'
            ? '<span class="material-symbols-rounded">event_busy</span>'
            : (hcTipo === 'movida'
                ? '<span class="material-symbols-rounded">schedule</span>'
                : '<span class="material-symbols-rounded">add_circle</span>');
          hoyCambioHtml = '<div class="sala-hoy-cambio" data-hoy-cambio="' + UI.esc(hcTipo) + '">' +
            hcIco + '<span>' + UI.esc(hcTxt) + '</span></div>';
        }
      }
      return sep +
        '<button class="sala-card' + (s.ahora ? ' es-ahora' : '') + '" data-sala="' + UI.esc(s.id) + '"' +
          ' data-meet="' + UI.esc(s.meetUrl || '') + '"' +
          ' data-cuenta="' + (s.cuentaAsistencia === false ? '0' : '1') + '"' +
          ' style="--acento:' + UI.esc(s.color) + '">' +
          // Un LOGO subido (con transparencia) se ve entero, como los escudos; una foto llena la portada.
          '<div class="sala-portada' + (s.imagen && s.imagenModo !== 'logo' ? ' es-foto' : '') + '">' +
            // Sin imagen (una reunión nueva): un ícono, no un recuadro oscuro vacío.
            // Solo ahí: los escudos tienen fondo transparente y lo dejarían ver detrás.
            (img ? '<img src="' + UI.esc(img) + '" alt="" loading="lazy"' +
                   (s.imagen ? ' data-portada="' + UI.esc(PORTADA[s.id] || '') + '"' : '') + '>'
                 : '<span class="material-symbols-rounded sala-portada-ico">groups</span>') +
            '<span class="chip ' + e.chip + ' sala-estado">' +
              (s.estado === 'live' ? '<span class="latido"></span>' : '') + e.txt +
            '</span>' +
            // La plataforma, discreta en la esquina (decisión del dueño). Sale del enlace.
            (s.plataforma ? '<span class="sala-plataforma">' + UI.esc(s.plataforma) + '</span>' : '') +
          '</div>' +
          '<div class="sala-cuerpo">' +
            '<span class="sala-badge">' + UI.esc(s.badge) + '</span>' + cuando +
            '<h3>' + UI.esc(s.nombre) + '</h3>' +
            (s.horario ? '<div class="sala-horario">' +
              '<span class="material-symbols-rounded">schedule</span>' + UI.esc(s.horario) + '</div>' : '') +
            hoyCambioHtml +
            '<div class="manager">' +
              '<span class="material-symbols-rounded">manage_accounts</span>' +
              UI.esc(s.manager) +
            '</div>' +
            '<div class="pie">' +
              '<span>' + (s.anfitrion
                ? '<span class="material-symbols-rounded" style="font-size:15px">shield_person</span> ' + UI.esc(s.anfitrion.nombre)
                : 'Sin anfitrión') + '</span>' +
              '<span class="sala-entrar">' + (s.meetUrl ? 'Entrar a la reunión' : 'Entrar a la sala') +
                '<span class="material-symbols-rounded">' +
                (s.meetUrl ? 'open_in_new' : 'arrow_forward') + '</span></span>' +
            '</div>' +
          '</div>' +
        '</button>';
    }).join('');

    /*
     * 🔴 Si nada cambió, NO se repinta (oct 2026). El sondeo de 12 s reemplazaba la
     * grilla entera aunque fuera igual: un clic que caía justo en ese instante
     * (apretar sobre una tarjeta y soltar sobre su reemplazo) no abría nada, y la
     * persona lo leía como que el portal tarda. Misma idea que `pintarSi` en la sala.
     */
    if (cont.getAttribute('data-firma') === html) return;
    cont.setAttribute('data-firma', html);
    cont.innerHTML = html;

    /*
     * ══════════════════════════════════════════════════════════════════════
     * UN SOLO CLIC (sep 2026, decisión del dueño)
     * ══════════════════════════════════════════════════════════════════════
     *
     * Antes entrar a una reunión costaba 2 clics al asesor y 3 al anfitrión, con
     * una espera ciega en el medio. Ahora el clic en la tarjeta hace las tres
     * cosas: abre Meet, entra a la sala del portal y arranca el conteo de
     * asistencia. Si además esta persona puede ser anfitrión y la sala está
     * libre, la toma y la abre sola (ver `autoTomarSala`).
     *
     * 🔴 EL ORDEN NO ES ESTÉTICO, y `window.open` va PRIMERO Y SÍNCRONO.
     *
     * El navegador solo deja abrir una pestaña dentro del manejador del clic. En
     * cuanto se hace después de un `then` —o de cualquier viaje al servidor— la
     * trata como ventana emergente y la BLOQUEA: no hay error, no hay aviso, solo
     * una tarjeta que aparenta no hacer nada. Por eso el enlace viene en la lista
     * de salas y no se pide al apretar.
     *
     * ⚠️ Y la asistencia va DESPUÉS de `irASala`: `Sala.entrar` pasa por
     * `salir()`, que pone `S.enReunion` en false. Llamándola antes, el latido
     * arranca y el cambio de sala lo apaga en el mismo gesto — sin que nada falle.
     */
    Array.prototype.forEach.call(cont.querySelectorAll('.sala-card'), function (c) {
      c.onclick = function () {
        var url = c.getAttribute('data-meet') || '';
        /*
         * Sin enlace NO se abre una pestaña en blanco: se entra igual a la sala y
         * el panel explica que falta crear la reunión (pasa con una organización
         * recién fundada, hasta la sincronización de la madrugada).
         */
        if (url) window.open(url, '_blank', 'noopener');
        App.irASala(c.getAttribute('data-sala'));
        /*
         * Se avisa SIEMPRE que entró, también en una reunión que no es de ingreso: quien
         * decide si cuenta es el servidor (`noCuenta` corta el latido en el primero). Hasta
         * el 31-dic-2026 ese viaje se ahorraba, y quien ya estaba adentro cuando el Director
         * la hacía reemplazar a la de ingreso no quedaba registrado, o quedaba tarde.
         */
        if (url) Sala.alEntrarAReunion(true);
      };
    });

    /*
     * Si una portada no carga: primero se prueba el PNG, y si tampoco, se saca.
     *
     * Los emblemas van en SVG —vector, la mitad de peso y filoso proyectado en la
     * pared—, y el PNG queda al lado como red. Que un navegador raro del equipo no
     * dibuje un SVG es improbable, pero el costo de cubrirlo son dos líneas y el
     * costo de NO cubrirlo es una tarjeta sin escudo proyectada en la reunión.
     * Sacarla del todo es mejor que dejar el ícono de imagen rota: la tarjeta se
     * ve bien igual con su fondo y nadie nota que faltaba algo.
     */
    Array.prototype.forEach.call(cont.querySelectorAll('.sala-portada img'), function (im) {
      im.onerror = function () {
        /*
         * La imagen que subió el Director vive en Drive: si deja de estar compartida,
         * cae a la portada de siempre (si la sala tiene) y si no, se saca.
         */
        var portada = im.getAttribute('data-portada');
        if (portada !== null) {
          im.removeAttribute('data-portada');
          im.parentNode.classList.remove('es-foto');
          if (portada) { im.src = portada; return; }
          im.remove(); return;
        }
        if (im.getAttribute('data-respaldo')) { im.remove(); return; }
        im.setAttribute('data-respaldo', '1');
        // Sin expresión regular a propósito: sabemos que la ruta termina en '.svg',
        // y una regex acá ya se escribió mal dos veces al pasar el parche por el
        // shell (quedó /.svg$/, con el punto sin escapar). Cortar los 4 caracteres
        // finales no tiene forma de salir mal.
        im.src = im.src.slice(0, -4) + '.png';
      };
    });
  }

  return {
    // El escudo de siempre de una sala (o ''). Lo usa el editor de reuniones, sin copiar el mapa.
    portada: function (id) { return PORTADA[id] || ''; },
    activar: function () {
      /*
       * Si el arranque ya trajo las salas, se pintan en el acto y se ahorra el
       * segundo viaje a Apps Script. El plazo es el mismo del sondeo: más viejo que
       * eso ya lo habríamos refrescado, así que no vale pintarlo.
       */
      /*
       * ⚠️ Se exige que la precarga traiga el ESTADO de cada sala, no solo su nombre.
       *
       * El backend viejo devolvía en el login la lista pelada, sin estado ni
       * anfitrión. Si el frontend se publica antes que el backend —y son dos
       * despliegues distintos, así que va a pasar— pintar esa lista mostraría TODAS
       * las filiales como "Sin abrir", incluida la que está en vivo, justo en la
       * pantalla que se mira para decidir a cuál entrar. Se corrige sola al primer
       * sondeo, pero esos segundos son los del arranque de la reunión.
       *
       * Con este control, el orden de despliegue deja de importar: si la precarga no
       * sirve, se pide la lista como antes.
       */
      var completa = precarga && precarga.salas &&
        precarga.salas.length && precarga.salas.every(function (s) { return !!s.estado; });
      var fresca = completa && (Date.now() - precarga.ts) < 12000;
      if (fresca) pintar(precarga.salas); else cargar();
      precarga = null;
      timer = setInterval(cargar, 12000);
    },
    precargar: precargar,
    /* Al volver a la pestaña, el estado de las salas YA: escondida no se preguntó. */
    alVolver: function () { if (timer) cargar(); },
    desactivar: function () { clearInterval(timer); timer = null; }
  };
})();


/* ══════════════════════════════════════════════════════════════════════════
   Mi equipo — la asistencia de la gente de quien mira (sep 2026, paso 4)
   ══════════════════════════════════════════════════════════════════════════ */
var Equipo = (function () {
  /*
   * La lista vive en DOS lugares y la pinta este mismo código:
   *   · 'sala'  la pestaña «Mi equipo» adentro de la reunión: la de AHORA, en vivo,
   *             con «Todavía no entraron» y la producción del equipo sin cargar.
   *   · 'asis'  la pestaña Asistencia: otra fecha u otro turno (el Director).
   * Con dos listas escritas por separado, la misma persona se vería distinta en
   * cada una y el jefe no sabría a cuál creerle.
   *
   * 🔴 Todo lo que DECIDE algo lo decide el SERVIDOR: a quién se puede tildar, si el
   * turno sigue abierto, qué midió el portal (`medido`), qué vale hoy (`situacion`) y
   * si alguien entró después de que lo marcaran ausente. Acá solo se ordena y se
   * pinta. Si el navegador dedujera, por ejemplo, la llegada tarde con su reloj, la
   * pantalla diría una cosa y la planilla otra.
   *
   * 🔴 Lo que se escribe va EN LA FILA, nunca con `prompt()`: la reunión se proyecta,
   * una ventana del navegador queda encima de todo y algunos la bloquean.
   */
  var FRASES = ['Mejore la iluminación', 'Ambiente ruidoso', 'Cámara apagada', 'Buena presencia', 'Buena actitud'];
  /** Con más gente que esto, los equipos de abajo arrancan plegados (decisión 21). */
  var PLEGAR_DESDE = 12;
  /** La lista de la sala se refresca sola: quien no entró puede entrar en cualquier momento. */
  var REFRESCO_MS = 60 * 1000;
  var PROD_MS = 3 * 60 * 1000;

  // pend = tildes sin mandar · envio = la tanda en viaje · antes = cómo estaba cada fila (para revertir)
  function nuevo(cont) { return { cont: cont, d: null, abierto: {}, modo: {}, plegado: {}, pend: {}, envio: null, antes: {}, borrador: {} }; }
  var CTX = { sala: nuevo('equipoLista'), asis: nuevo('verifTabla') };
  var SALA = { pestana: 'equipo', timer: null, timerProd: null, visita: 1, pidiendo: 0, prod: null, prodError: '' };

  /*
   * ⚠️ `situacion` y `medido` llegan desde el paso 4. Con un backend anterior (se
   * publican por separado) se deducen del `estado` viejo, que solo dice PRESENTE o
   * AUSENTE: la lista se ve como antes, sin la llegada tarde, en vez de romperse.
   */
  function situ(p) { return p.situacion || (p.estado === 'PRESENTE' ? 'PRESENTE' : 'AUSENTE'); }
  function medido(p) { return p.medido || (p.automatico === 'VALIDADO' ? 'PRESENTE' : 'AUSENTE'); }
  /** Lo que el jefe todavía tiene que mirar. «Entró después» vuelve a ser pendiente; con licencia, feriado o sin reunión no. */
  function pendiente(p) { var s = situ(p); return s !== 'LICENCIA' && s !== 'FERIADO' && s !== 'SIN_REUNION' && (!p.revisado || !!p.entroDespues); }
  /** Lo que confirma «Confirmar los N presentes»: presente A TIEMPO según el portal y sin revisar. */
  function confirmable(p) { return !p.revisado && medido(p) === 'PRESENTE' && situ(p) === 'PRESENTE'; }

  /* Orden por lo que hay que decidir (decisión del dueño): ausentes → tarde → presentes → licencias, feriados y sin reunión. */
  // ENTRANDO: está en la sala y todavía no completó su minuto. Se mira, pero no apura.
  var PESO = { SIN_ENTRAR: 1, AUSENTE: 1, TARDE: 2, ENTRANDO: 2.5, PRESENTE: 3, LICENCIA: 4, FERIADO: 4, SIN_REUNION: 4 };
  function peso(p) { return p.entroDespues ? 0 : (PESO[situ(p)] || 1); }
  function orden(a, b) {
    if (peso(a) !== peso(b)) return peso(a) - peso(b);
    if (pendiente(a) !== pendiente(b)) return pendiente(a) ? -1 : 1;
    return a.nombre < b.nombre ? -1 : (a.nombre > b.nombre ? 1 : 0);
  }

  /**
   * Agrupa por RAMA (la persona a cargo directo por la que cuelga cada uno).
   * Los directos sin gente propia van juntos arriba; cada directo CON gente es un
   * «Equipo de …» con su fila arriba y los suyos debajo.
   */
  function grupos(personas) {
    var porRama = {}, ramas = [];
    personas.forEach(function (p) {
      var r = p.rama || p.email;
      if (!porRama[r]) { porRama[r] = []; ramas.push(r); }
      porRama[r].push(p);
    });
    var directos = [], equipos = [];
    ramas.forEach(function (r) {
      var gente = porRama[r];
      var cabeza = gente.filter(function (p) { return p.email === r; })[0] || null;
      var resto = gente.filter(function (p) { return p.email !== r; }).sort(orden);
      if (!resto.length) { if (cabeza) directos.push(cabeza); return; }
      equipos.push({ rama: r, cabeza: cabeza, gente: resto,
        nombre: cabeza ? cabeza.nombre : (resto[0].ramaNombre || ''),
        cargo: cabeza ? cabeza.cargo : (resto[0].ramaCargo || '') });
    });
    return { directos: directos.sort(orden), equipos: equipos };
  }

  /** Enlace de WhatsApp. Sin un número boliviano válido, no hay botón: un enlace roto no avisa nada. */
  function waUrl(tel, texto) {
    var t = String(tel || '').replace(/\D/g, '');
    if (t.length === 8) t = '591' + t;
    if (!/^591\d{8}$/.test(t)) return '';
    return 'https://wa.me/' + t + '?text=' + encodeURIComponent(texto);
  }
  function waBoton(url, etiqueta, titulo) {
    if (!url) return '<span class="eq-sintel">Sin teléfono en la hoja</span>';
    return '<a class="btn btn-wa" href="' + UI.esc(url) + '" target="_blank" rel="noopener" title="' + UI.esc(titulo) + '">' +
      '<span class="material-symbols-rounded">chat</span> ' + UI.esc(etiqueta) + '</a>';
  }

  /* ── una fila ──────────────────────────────────────────────────────────── */

  function btnEstado(p, e, s, m) {
    var attr = e === 'PRESENTE' ? 'data-presente' : (e === 'TARDE' ? 'data-tarde' : 'data-ausente');
    var etq = e === 'PRESENTE' ? 'Presente' : (e === 'TARDE' ? 'Tarde' : 'Ausente');
    return '<span class="eq-est-col">' +
      '<button type="button" class="eq-est eq-est-' + e.toLowerCase() + (s === e ? ' activo' : '') + '" ' +
        attr + '="' + UI.esc(p.email) + '" aria-pressed="' + (s === e) + '">' + etq + '</button>' +
      // Lo que midió el portal, para que confirmar sea tocar el que ya está marcado.
      (m === e ? '<span class="eq-segun">Según el portal</span>' : '') +
    '</span>';
  }

  function linea(d, p, s) {
    var partes = [];
    if (s === 'LICENCIA') {
      partes.push('Con licencia');
      if (p.guardando) partes.push('<span class="eq-guardando">guardando…</span>');
      else if (p.revisado) partes.push('<span class="eq-rev">Revisado por ' + UI.esc(p.por) + (p.cuando ? ' · ' + UI.hora(p.cuando) : '') + '</span>');
      return partes.join(' · ');
    }
    if (s === 'FERIADO') {
      partes.push('Feriado');
      if (p.guardando) partes.push('<span class="eq-guardando">guardando…</span>');
      else if (p.revisado) partes.push('<span class="eq-rev">Revisado por ' + UI.esc(p.por) + (p.cuando ? ' · ' + UI.hora(p.cuando) : '') + '</span>');
      return partes.join(' · ');
    }
    if (s === 'SIN_REUNION') {
      partes.push('Sin reunión');
      if (p.guardando) partes.push('<span class="eq-guardando">guardando…</span>');
      else if (p.revisado) partes.push('<span class="eq-rev">Revisado por ' + UI.esc(p.por) + (p.cuando ? ' · ' + UI.hora(p.cuando) : '') + '</span>');
      return partes.join(' · ');
    }
    if (s === 'ENTRANDO') partes.push('En la sala desde las <span class="eq-hora">' + UI.hora(p.ingreso) + '</span> · se está registrando');
    else if (p.ingreso) partes.push('<span class="eq-hora">Ingreso ' + UI.hora(p.ingreso) + '</span>');
    else if (s === 'SIN_ENTRAR') partes.push('Todavía no entró a la sala');
    else partes.push('<span class="' + (s === 'AUSENTE' ? 'eq-rojo' : '') + '">El portal no lo registró</span>');
    if (p.horaIngreso) partes.push('<span class="eq-hora-dia" data-hora-dia>Reunión de ese día: ' + UI.esc(p.horaIngreso) + '</span>');
    if (p.salas && p.salas.length) partes.push('En ' + UI.esc(p.salas.join(' · ')));
    // Quién la revisó: gana la última corrección, y sin esto dos jefes se pisan sin enterarse.
    if (p.guardando) partes.push('<span class="eq-guardando">guardando…</span>');
    else if (p.revisado) partes.push('<span class="eq-rev">Revisado por ' + UI.esc(p.por) + (p.cuando ? ' · ' + UI.hora(p.cuando) : '') + '</span>');
    // 🔴 Y si nadie la revisó, se DICE: «sin revisar» no es lo mismo que «faltó».
    else partes.push('<span class="eq-sinrev">sin revisar</span>');
    return partes.join(' · ');
  }

  function campoTexto(attr, email, ph, max, valor) {
    return '<input type="text" class="verif-texto" ' + attr + '="' + UI.esc(email) + '" placeholder="' + UI.esc(ph) + '" ' +
      'maxlength="' + max + '" value="' + UI.esc(valor || '') + '">';
  }

  function fila(ctx, p) {
    var c = CTX[ctx], d = c.d, s = situ(p), m = medido(p);
    var edita = !!d.puedeEditar, modo = c.modo[p.email] || '';
    var e = UI.esc(p.email);

    /*
     * Presente y a tiempo, sin nada que decidir: UN renglón. Tocarlo lo abre.
     * ⚠️ Con una observación escrita queda ABIERTA: en un renglón no se vería, y el
     * jefe no sabría qué le dejaron anotado a esa persona.
     */
    if (s === 'PRESENTE' && !p.entroDespues && !p.observacion && !c.abierto[p.email] && !modo) {
      return '<div class="eq-fila eq-compacta eq-s-presente" data-email="' + e + '">' +
        '<button type="button" class="eq-compacta-btn" data-expandir="' + e + '" title="Tocar para cambiar o anotar">' +
          UI.avatar(p.foto, p.nombre, 'avatar-mini') +
          '<span class="eq-nom">' + UI.esc(p.nombre) + '</span>' +
          '<span class="eq-dim">· ' + UI.esc(p.cargo) + '</span>' +
          (p.ingreso ? '<span class="eq-dim">· Ingreso ' + UI.hora(p.ingreso) + '</span>' : '') +
          (p.horaIngreso ? '<span class="eq-dim eq-hora-dia" data-hora-dia>· Reunión de ese día: ' + UI.esc(p.horaIngreso) + '</span>' : '') +
          '<span class="eq-der">' +
            (p.guardando ? '<span class="eq-guardando">guardando…</span>' : p.revisado
              ? '<span class="eq-rev">Revisado por ' + UI.esc(p.por) + (p.cuando ? ' · ' + UI.hora(p.cuando) : '') + '</span>'
              : '<span class="eq-sinrev">sin revisar</span>') +
            '<span class="material-symbols-rounded eq-tilde">check_circle</span>' +
          '</span>' +
        '</button>' +
      '</div>';
    }

    var pideMotivo = modo === 'TARDE' || modo === 'AUSENTE';
    var html = '<div class="eq-fila eq-s-' + s.toLowerCase() + (p.entroDespues ? ' eq-alerta' : '') + '" data-email="' + e + '">' +
      '<div class="eq-cab">' +
        '<span class="eq-foto eq-punto-' + (p.entroDespues ? 'ausente' : s.toLowerCase()) + '">' + UI.avatar(p.foto, p.nombre) + '</span>' +
        '<div class="eq-id">' +
          '<div><span class="eq-nom">' + UI.esc(p.nombre) + '</span> <span class="eq-dim">· ' + UI.esc(p.cargo) + '</span>' +
            (c.abierto[p.email] ? ' <button type="button" class="eq-link" data-expandir="' + e + '">cerrar</button>' : '') + '</div>' +
          '<div class="eq-linea">' + linea(d, p, s) + '</div>' +
        '</div>' +
        (s === 'LICENCIA'
          ? '<div class="eq-botones"><span class="chip chip-azul" data-lic-chip>Licencia</span></div>'
          : (s === 'FERIADO'
              ? '<div class="eq-botones"><span class="chip chip-azul" data-cal-chip>Feriado</span></div>'
              : (s === 'SIN_REUNION'
                  ? '<div class="eq-botones"><span class="chip chip-azul" data-reu-chip>Sin reunión</span></div>'
                  : (edita
                      ? '<div class="eq-botones">' + btnEstado(p, 'PRESENTE', s, m) + btnEstado(p, 'TARDE', s, m) + btnEstado(p, 'AUSENTE', s, m) +
                          (s === 'SIN_ENTRAR' ? '<span class="eq-sinentrar">Sin entrar</span>' : '') + '</div>'
                      : '<div class="eq-botones"><span class="chip ' + (s === 'PRESENTE' ? 'chip-verde' : s === 'TARDE' ? 'chip-ambar' : s === 'AUSENTE' ? 'chip-rojo' : '') + '">' +
                          ({ PRESENTE: 'Presente', TARDE: 'Tarde', AUSENTE: 'Ausente', SIN_ENTRAR: 'Sin entrar', ENTRANDO: 'Entrando' }[s] || s) + '</span></div>')))) +
      '</div>';

    // 🔴 La franja roja de «entró después» (decisión 23). No se corrige sola: el jefe decide.
    if (p.entroDespues) {
      html += '<div class="eq-banda"><span class="material-symbols-rounded">error</span><span>' +
        'Entró a las ' + UI.hora(p.ingreso) + ', después de que lo marcaran ausente. Revise la corrección.</span></div>';
    }
    if (p.motivo && !pideMotivo) {
      html += '<div class="eq-motivo"><strong>Motivo:</strong> ' + UI.esc(p.motivo) + '</div>';
    }

    if (pideMotivo && edita) {
      html += '<div class="eq-editor verif-motivo">' +
        // Cortos a propósito: en la fila, uno largo se cortaba a la mitad del ejemplo.
        campoTexto('data-motivo', p.email, modo === 'TARDE'
          ? 'Motivo (ej. «Entró a Meet a las 8:14»)'
          : '¿Por qué faltó? (ej. «No estuvo en Meet»)', 120,
          // Si ya estaba marcado así, el motivo que ya tenía: que no tenga que reescribirlo.
          c.borrador[p.email] ? c.borrador[p.email].motivo : (s === modo ? p.motivo : '')) +
        campoTexto('data-obs', p.email, 'Observación (opcional)', 300,
          c.borrador[p.email] ? c.borrador[p.email].obs : p.observacion) +
        '<button type="button" class="btn ' + (modo === 'AUSENTE' ? 'btn-peligro' : 'btn-primario') + '" data-guardar="' + e + '">Guardar</button>' +
        '<button type="button" class="btn" data-cancelar="1">Cancelar</button>' +
        '<span class="eq-lave">La observación la ve la persona.</span>' +
      '</div>';
    } else if (modo === 'OBS' && edita) {
      var faltaMotivo = (s === 'TARDE' || s === 'AUSENTE') && !p.motivo;
      html += '<div class="eq-editor verif-motivo">' +
        '<div class="eq-frases">' + FRASES.map(function (f) {
          return '<button type="button" class="eq-frase" data-frase="' + UI.esc(f) + '" data-email="' + e + '">«' + UI.esc(f) + '»</button>';
        }).join('') + '</div>' +
        (faltaMotivo ? campoTexto('data-motivo', p.email, 'Motivo (obligatorio)', 120, '') : '') +
        campoTexto('data-obs', p.email, 'Observación', 300, p.observacion) +
        '<button type="button" class="btn btn-primario" data-guardar-ok="' + e + '">Guardar</button>' +
        '<button type="button" class="btn" data-cancelar="1">Cancelar</button>' +
        '<span class="eq-lave">La ve la persona.</span>' +
      '</div>';
    } else if (p.observacion) {
      html += '<div class="eq-obs"><span class="material-symbols-rounded">edit_note</span><span>' +
        '<strong>Observación:</strong> «' + UI.esc(p.observacion) + '» <span class="eq-lave">· La ve la persona</span></span>' +
        (edita && s !== 'SIN_ENTRAR' && s !== 'LICENCIA' && s !== 'FERIADO' && s !== 'SIN_REUNION' ? '<button type="button" class="eq-link" data-observar="' + e + '">editar</button>' : '') +
      '</div>';
    } else if (edita && s !== 'SIN_ENTRAR' && s !== 'LICENCIA' && s !== 'FERIADO' && s !== 'SIN_REUNION') {
      html += '<button type="button" class="eq-link eq-mas" data-observar="' + e + '">+ Observación</button>';
    }
    return html + '</div>';
  }

  function botonConfirmar(ctx, clave, gente) {
    if (!CTX[ctx].d.puedeEditar) return '';
    var n = gente.filter(confirmable).length;
    if (!n) return '';
    return '<div class="eq-confirmar"><button type="button" class="btn btn-verde" data-confirmar="' + UI.esc(clave) + '">' +
      '<span class="material-symbols-rounded">check_circle</span> ' +
      (n === 1 ? 'Confirmar el presente' : 'Confirmar los ' + n + ' presentes') + '</button></div>';
  }

  /** La lista entera, agrupada. */
  function pintarLista(ctx, r) {
    var c = CTX[ctx];
    /*
     * Otra reunión (el Director cambió la fecha, o en la sala pasó el corte de las
     * 13:00): lo que estaba abierto era de la anterior. Sin esto, el editor de una
     * fila quedaba abierto en una reunión donde nadie lo abrió.
     */
    if (c.d && (c.d.fecha !== r.fecha || c.d.turno !== r.turno)) { c.modo = {}; c.abierto = {}; }
    c.d = r;
    var cont = UI.id(c.cont);
    if (!cont) return;
    var g = grupos(r.personas || []);
    var plegarPorDefecto = (r.personas || []).length > PLEGAR_DESDE;
    var html = '';
    if (g.directos.length) {
      html += '<section class="eq-grupo">' +
        (g.equipos.length ? '<h5 class="eq-gtit">Su gente directa</h5>' : '') +
        g.directos.map(function (p) { return fila(ctx, p); }).join('') +
        botonConfirmar(ctx, '__directos', g.directos) +
      '</section>';
    }
    g.equipos.forEach(function (eq) {
      var plegado = c.plegado[eq.rama] !== undefined ? c.plegado[eq.rama] : plegarPorDefecto;
      var todos = (eq.cabeza ? [eq.cabeza] : []).concat(eq.gente);
      var pend = eq.gente.filter(pendiente).length;
      html += '<section class="eq-grupo" data-rama="' + UI.esc(eq.rama) + '">' +
        '<div class="eq-gcab"><h5 class="eq-gtit">Equipo de ' + UI.esc(eq.nombre) +
          (eq.cargo ? ' <span class="eq-dim">· ' + UI.esc(eq.cargo) + '</span>' : '') + '</h5>' +
          '<button type="button" class="eq-link" data-plegar="' + UI.esc(eq.rama) + '">' +
            (plegado ? 'Ver su equipo (' + eq.gente.length + (pend ? ' · ' + pend + ' sin revisar' : '') + ')' : 'Plegar') +
            (plegado ? ' <span class="material-symbols-rounded">expand_more</span>' : ' <span class="material-symbols-rounded">expand_less</span>') + '</button>' +
        '</div>' +
        (eq.cabeza ? fila(ctx, eq.cabeza) : '') +
        (plegado ? '' : '<div class="eq-gente">' + eq.gente.map(function (p) { return fila(ctx, p); }).join('') + '</div>') +
        botonConfirmar(ctx, eq.rama, plegado ? (eq.cabeza ? [eq.cabeza] : []) : todos) +
      '</section>';
    });
    cont.innerHTML = html;

    // Si una fila tenía un campo abierto, el cursor vuelve ahí.
    var abierta = Object.keys(c.modo)[0];
    if (abierta) {
      var campo = cont.querySelector('[data-motivo="' + abierta + '"]') || cont.querySelector('[data-obs="' + abierta + '"]');
      if (campo) campo.focus();
    }
  }

  /** Cuántos quedan por revisar en lo que se ve. */
  function pendientes(ctx) {
    var d = CTX[ctx].d;
    return d && d.personas ? d.personas.filter(pendiente).length : 0;
  }

  /* ── escribir ──────────────────────────────────────────────────────────── */

  /** Lo que llega después de escribir se pinta en el lugar de donde salió el pedido. */
  function alResponder(ctx, r) {
    if (ctx === 'asis') Asistencia.pintarVerif(r); else pintarSala(r);
  }

  /*
   * ══════════════════════════════════════════════════════════════════════════
   * 🔴 EL TILDE SE VE AL INSTANTE Y SE GUARDA EN TANDAS (oct 2026).
   * ══════════════════════════════════════════════════════════════════════════
   *
   * Antes cada tilde esperaba la respuesta (4-5 s en producción: el viaje a Apps
   * Script, el candado, la escritura y releer la lista) con TODOS los botones
   * apagados. En el preview el servidor es instantáneo y no se notaba; en la
   * reunión revisar a 20 personas llevaba minutos.
   *
   * Ahora:
   *   · la fila cambia EN EL ACTO, con «guardando…», y se puede seguir tildando;
   *   · lo que se toca mientras viaja un pedido se junta y sale en el SIGUIENTE, de
   *     una vez (`verificarVarios`): 20 toques son 2 o 3 viajes, nunca 20;
   *   · UN pedido por vez. Dos en paralelo podrían llegar al revés y dejar escrito
   *     lo primero que se tocó en vez de lo último.
   *
   * 🔴 Lo que NO se guarda, SE VE: la fila vuelve a como estaba y un aviso rojo
   * nombra a la persona. Un tilde que se ve guardado y no lo está es exactamente lo
   * que esta lista existe para evitar. Ante una falla de red se relee la lista: el
   * servidor pudo haber guardado igual (el transporte de Apps Script es de un solo
   * uso, ver `API`), y lo que manda es lo que dice la planilla.
   *
   * ⚠️ Escribe y NO se reintenta sola (no está en POST_REPETIBLE): un reintento
   * agregaría las mismas filas otra vez.
   */
  function ocupado(c) { return !!c.envio || Object.keys(c.pend).length > 0; }

  function miNombre() { return (Sesion.usuario && Sesion.usuario.nombre) || ''; }

  /** Pone la marca sobre la persona, como la va a devolver el servidor. */
  function aplicarMarca(p, m) {
    p.situacion = m.estado;
    p.estado = m.estado === 'AUSENTE' ? 'AUSENTE' : 'PRESENTE';
    p.revisado = true;
    p.por = miNombre() || p.por;
    p.cuando = Date.now();
    p.motivo = m.estado === 'PRESENTE' ? '' : m.motivo;
    p.observacion = m.observacion;
    p.entroDespues = false;
    p.guardando = true;
  }

  /** Vuelve a poner encima lo que todavía no se mandó (una lista que llega no lo pisa). */
  function aplicarPendientes(c, r) {
    if (!r || !r.personas) return;
    r.personas.forEach(function (p) {
      var m = c.pend[p.email];
      if (m && m.fecha === r.fecha && m.turno === r.turno) aplicarMarca(p, m);
    });
  }

  function marcar(ctx, email, estado, motivo, observacion, soloConfirmar) {
    var c = CTX[ctx];
    var p = persona(ctx, email);
    if (!p || !c.d) return;
    // La foto de ANTES se toma una sola vez: si se vuelve a tocar antes de guardar,
    // revertir tiene que volver a lo que dice la planilla, no al tilde anterior.
    if (!c.antes[email]) c.antes[email] = JSON.parse(JSON.stringify(p));
    var m = { email: email, estado: estado, motivo: motivo || '', observacion: observacion || '',
              soloConfirmar: !!soloConfirmar, fecha: c.d.fecha, turno: c.d.turno };
    c.pend[email] = m;
    aplicarMarca(p, m);
    delete c.borrador[email];
    delete c.modo[email];
    delete c.abierto[email];
    alResponder(ctx, c.d);
    despachar(ctx);
  }

  function despachar(ctx) {
    var c = CTX[ctx];
    if (c.envio) return;
    var emails = Object.keys(c.pend);
    if (!emails.length) return;
    // Una tanda es de UNA reunión: si el Director cambió de fecha a mitad, lo de la
    // otra sale en la tanda siguiente.
    var primera = c.pend[emails[0]];
    var lote = emails.map(function (e) { return c.pend[e]; }).filter(function (m) {
      return m.fecha === primera.fecha && m.turno === primera.turno;
    });
    lote.forEach(function (m) { delete c.pend[m.email]; });
    c.envio = lote;
    API.post({
      accion: 'verificarVarios', token: Sesion.token, fecha: primera.fecha, turno: primera.turno,
      marcas: lote.map(function (m) {
        return { email: m.email, estado: m.estado, motivo: m.motivo, observacion: m.observacion,
                 soloConfirmar: m.soloConfirmar };
      })
    }).then(function (r) {
      if (!r || !r.ok) { fallo(ctx, c, lote, (r && r.message) || 'No se pudo guardar.', false); return; }
      lote.forEach(function (m) { if (!c.pend[m.email]) delete c.antes[m.email]; });
      var rech = r.rechazados || [];
      if (rech.length) {
        UI.toast('No se guardó: ' + rech.map(function (x) {
          var q = persona(ctx, x.email);
          return (q ? q.nombre : x.email) + ' (' + x.motivo + ')';
        }).join(' · '), 'error', 8000);
      }
      // Si el jefe cambió de reunión mientras viajaba, la lista que llega es de la
      // otra: se guardó igual, pero no se pinta encima de lo que está mirando.
      if (c !== CTX[ctx]) return;   // salió de la sala mientras viajaba: se guardó, no hay qué pintar
      if (c.d && (c.d.fecha !== r.fecha || c.d.turno !== r.turno)) return;
      aplicarPendientes(c, r);
      alResponder(ctx, r);
    }).catch(function (e) {
      fallo(ctx, c, lote, (e && e.message) || 'Error de conexión.', true);
    }).then(function () {
      c.envio = null;
      despachar(ctx);
    });
  }

  /** La tanda no se guardó: cada fila vuelve a como estaba y se nombra a quién. */
  function fallo(ctx, c, lote, mensaje, releer) {
    var nombres = [];
    lote.forEach(function (m) {
      var antes = c.antes[m.email];
      if (c.pend[m.email]) return;   // la volvió a tocar: esa marca sale en la tanda siguiente
      delete c.antes[m.email];
      if (!antes || !c.d || !c.d.personas) return;
      var i = c.d.personas.map(function (p) { return p.email; }).indexOf(m.email);
      if (i >= 0 && c.d.fecha === m.fecha && c.d.turno === m.turno) {
        c.d.personas[i] = antes;
        /* 🔴 Lo ESCRITO no se pierde: un tarde o un ausente vuelve a abrir su editor con
           el motivo y la observación que se habían puesto, listo para reintentar. */
        if (m.estado !== 'PRESENTE' && !m.soloConfirmar) {
          c.modo[m.email] = m.estado;
          c.borrador[m.email] = { motivo: m.motivo, obs: m.observacion };
        }
      }
      nombres.push(antes.nombre);
    });
    UI.toast('No se guardó' + (nombres.length ? ': ' + nombres.join(', ') : '') + '. ' + mensaje, 'error', 8000);
    if (c.d && c === CTX[ctx]) alResponder(ctx, c.d);
    // 🔴 Ante una falla de RED el servidor pudo haber guardado igual: se relee la lista.
    if (releer && c === CTX[ctx]) {
      if (ctx === 'sala') cargarSala(true);
      else Asistencia.cargarVerif(true);
    }
  }

  /*
   * «Confirmar los N presentes». Se marcan al instante los que se VEN confirmables y
   * van en la misma cola; el servidor vuelve a aplicar la regla (`soloConfirmar`) y
   * saltea a quien haya cambiado en el medio.
   */
  function confirmar(ctx, clave) {
    var c = CTX[ctx];
    if (!c.d) return;
    var g = grupos(c.d.personas || []);
    var gente = clave === '__directos' ? g.directos : (function () {
      var eq = g.equipos.filter(function (x) { return x.rama === clave; })[0];
      if (!eq) return [];
      var plegado = c.plegado[eq.rama] !== undefined ? c.plegado[eq.rama] : (c.d.personas || []).length > PLEGAR_DESDE;
      // Plegado, el botón cuenta solo lo que se ve: no se confirma a quien no se miró.
      return (eq.cabeza ? [eq.cabeza] : []).concat(plegado ? [] : eq.gente);
    })();
    gente.filter(confirmable).forEach(function (p) {
      var q = persona(ctx, p.email);
      if (!q) return;
      if (!c.antes[p.email]) c.antes[p.email] = JSON.parse(JSON.stringify(q));
      var m = { email: p.email, estado: 'PRESENTE', motivo: '', observacion: q.observacion || '',
                soloConfirmar: true, fecha: c.d.fecha, turno: c.d.turno };
      c.pend[p.email] = m;
      aplicarMarca(q, m);
    });
    alResponder(ctx, c.d);
    despachar(ctx);
  }

  /*
   * Al salir con tildes sin mandar: salen YA, aunque haya otro pedido en viaje (el
   * candado del servidor los ordena). Sin esto, irse de la sala los perdía.
   */
  function vaciar(ctx) {
    var c = CTX[ctx];
    if (!Object.keys(c.pend).length) return;
    c.envio = null;   // el contexto se descarta enseguida: no hay orden que cuidar
    despachar(ctx);
  }

  /** ¿Queda algo sin guardar en alguna lista? (para avisar al cerrar la pestaña) */
  function sinGuardar() { return ocupado(CTX.sala) || ocupado(CTX.asis); }

  function valor(ctx, attr, email) {
    var campo = UI.id(CTX[ctx].cont).querySelector('[' + attr + '="' + email + '"]');
    return campo ? campo.value.trim() : '';
  }

  function persona(ctx, email) {
    var d = CTX[ctx].d;
    return d ? (d.personas || []).filter(function (p) { return p.email === email; })[0] : null;
  }

  function alClic(ctx, ev) {
    var b = ev.target.closest && ev.target.closest('button');
    if (!b) return;
    var c = CTX[ctx];
    var repintar = function () { pintarLista(ctx, c.d); };
    var email;

    if ((email = b.getAttribute('data-expandir'))) {
      if (c.abierto[email]) delete c.abierto[email]; else c.abierto[email] = true;
      delete c.modo[email];
      repintar(); return;
    }
    if ((email = b.getAttribute('data-plegar'))) {
      var actual = c.plegado[email] !== undefined ? c.plegado[email] : (c.d.personas || []).length > PLEGAR_DESDE;
      c.plegado[email] = !actual;
      repintar();
      return;
    }
    if ((email = b.getAttribute('data-confirmar'))) { confirmar(ctx, email); return; }
    if (b.getAttribute('data-cancelar')) { c.modo = {}; c.borrador = {}; repintar(); return; }

    // Presente: un toque. Conserva la observación que ya tenía: tocar «Presente» no
    // puede borrar en silencio lo que otro jefe anotó.
    if ((email = b.getAttribute('data-presente'))) {
      var p = persona(ctx, email);
      if (p && p.revisado && situ(p) === 'PRESENTE' && !p.entroDespues) {
        UI.toast('Ya está confirmado.', 'info'); return;
      }
      marcar(ctx, email, 'PRESENTE', '', p ? p.observacion : '');
      return;
    }
    // Tarde y ausente PERJUDICAN: piden el motivo en la fila antes de guardar.
    if ((email = b.getAttribute('data-tarde'))) { c.modo = {}; c.modo[email] = 'TARDE'; repintar(); return; }
    if ((email = b.getAttribute('data-ausente'))) { c.modo = {}; c.modo[email] = 'AUSENTE'; repintar(); return; }
    if ((email = b.getAttribute('data-observar'))) { c.modo = {}; c.modo[email] = 'OBS'; repintar(); return; }

    if ((email = b.getAttribute('data-frase') && b.getAttribute('data-email'))) {
      var campo = UI.id(c.cont).querySelector('[data-obs="' + email + '"]');
      if (campo) {
        var f = b.getAttribute('data-frase');
        campo.value = campo.value.trim() ? campo.value.trim().replace(/[.\s]*$/, '') + '. ' + f : f;
        campo.focus();
      }
      return;
    }

    if ((email = b.getAttribute('data-guardar'))) {
      var modo = c.modo[email];
      var texto = valor(ctx, 'data-motivo', email);
      // El servidor lo exige igual; acá se avisa sin gastar un viaje.
      if (texto.length < 4) {
        UI.toast(modo === 'TARDE' ? 'Escriba el motivo para marcar la llegada tarde.' : 'Escriba el motivo para marcar ausente.', 'error');
        return;
      }
      marcar(ctx, email, modo, texto, valor(ctx, 'data-obs', email));
      return;
    }
    if ((email = b.getAttribute('data-guardar-ok'))) {
      var q = persona(ctx, email);
      if (!q) return;
      var s = situ(q);
      var est = s === 'TARDE' || s === 'AUSENTE' ? s : 'PRESENTE';
      var motivo = q.motivo || valor(ctx, 'data-motivo', email);
      if (est !== 'PRESENTE' && motivo.length < 4) { UI.toast('Escriba el motivo.', 'error'); return; }
      marcar(ctx, email, est, est === 'PRESENTE' ? '' : motivo, valor(ctx, 'data-obs', email));
    }
  }

  /* ── la pestaña «Mi equipo» de la sala ─────────────────────────────────── */

  var TXT_TURNO = { 'MAÑANA': 'Turno mañana', 'TARDE': 'Turno tarde' };

  /** La hora de ingreso de la lista: {min, txt} o null. Ver el comentario en `pintarEntrar`. */
  function inicioDe(r) {
    var m = String(r.inicioTexto || '').match(/^(\d{1,2}):(\d{2})$/);
    if (m) return { min: parseInt(m[1], 10) * 60 + parseInt(m[2], 10), txt: r.inicioTexto };
    return r.inicioHora ? { min: r.inicioHora * 60, txt: r.inicioHora + ':00' } : null;
  }

  function pintarSala(r) {
    /*
     * `data-listo`: la respuesta LLEGÓ. Sin esta marca, un check de «el asesor no
     * tiene pestañas» encuentra las pestañas escondidas —como nacen— antes de que
     * conteste el servidor y pasa siempre, diga lo que diga el código.
     */
    UI.id('salaPestanas').setAttribute('data-listo', '1');
    /*
     * 🔴 Un RECHAZO del servidor con la lista ya en pantalla NO la borra. Sin esto,
     * un error pasajero en un refresco escondía las pestañas y mostraba el pozo: al
     * jefe le desaparecía su equipo en plena reunión, como si no tuviera gente.
     */
    if (r && r.ok === false && CTX.sala.d) {
      UI.toast(r.message || 'No se pudo actualizar la lista de su equipo.', 'error');
      return;
    }
    var tiene = !!(r && r.ok && r.personas && r.personas.length);
    UI.mostrar(UI.id('salaPestanas'), tiene);
    if (!tiene) {
      // Un asesor no tiene a quién revisar: ni pestañas ni lista. Su pozo, como siempre.
      UI.mostrar(UI.id('bloqueEquipo'), false);
      UI.mostrar(UI.id('bloqueFestejo'), true);
      /*
       * 🔴 Y deja de preguntar. La lista lee dos planillas y la producción del equipo
       * lee la de Matrículas del CRM: con 40 asesores refrescando cada minuto algo
       * que para ellos siempre viene vacío, son 40 lecturas por minuto justo en la
       * reunión, cuando Apps Script está más cargado. Solo con una respuesta VÁLIDA:
       * si fue un error, se vuelve a intentar en el próximo refresco.
       */
      if (r && r.ok) apagarRefrescos();
      return;
    }
    // La producción del equipo recién se pide cuando se sabe que HAY equipo.
    if (!SALA.timerProd) {
      cargarProd();
      SALA.timerProd = setInterval(function () { if (!document.hidden) cargarProd(); }, PROD_MS);
    }
    pintarLista('sala', r);
    var ps = r.personas;
    var cuenta = function (s) { return ps.filter(function (p) { return !p.entroDespues && situ(p) === s; }).length; };
    var pend = pendientes('sala');

    var iniSub = inicioDe(r);
    UI.id('equipoSub').textContent = (TXT_TURNO[r.turno] || r.turno) +
      (iniSub ? ' · ' + iniSub.txt : '') + ' · ' + ps.length + (ps.length === 1 ? ' persona' : ' personas');
    var ausentes = cuenta('AUSENTE') + ps.filter(function (p) { return p.entroDespues; }).length;
    var chip = function (n, uno, varios, clase) {
      return n ? '<span class="chip' + (clase ? ' ' + clase : '') + '">' + n + ' ' + (n === 1 ? uno : varios) + '</span>' : '';
    };
    UI.id('equipoChips').innerHTML =
      chip(cuenta('PRESENTE'), 'presente', 'presentes', 'chip-verde') +
      chip(cuenta('TARDE'), 'tarde', 'tarde', 'chip-ambar') +
      chip(cuenta('ENTRANDO'), 'entrando', 'entrando', 'chip-azul') +
      chip(cuenta('SIN_ENTRAR'), 'sin entrar', 'sin entrar', '') +
      chip(ausentes, 'ausente', 'ausentes', 'chip-rojo') +
      chip(cuenta('LICENCIA'), 'con licencia', 'con licencia', 'chip-azul') +
      chip(cuenta('FERIADO'), 'en feriado', 'en feriado', 'chip-azul') +
      chip(cuenta('SIN_REUNION'), 'sin reunión', 'sin reunión', 'chip-azul') +
      '<span class="chip">' + pend + ' sin revisar</span>';
    UI.id('equipoAviso').innerHTML =
      (r.licenciasIlegibles
        ? '<div class="aviso aviso-error" data-lic-ilegibles><span class="material-symbols-rounded">warning</span>' +
          '<span>No se pudieron leer las licencias. La lista no puede mostrar quién tiene licencia.</span></div>'
        : '') +
      (r.feriadosIlegibles
        ? '<div class="aviso aviso-error" data-cal-ilegibles><span class="material-symbols-rounded">warning</span>' +
          '<span>No se pudieron leer los feriados. La lista no puede mostrar quién tiene feriado.</span></div>'
        : '') +
      (r.puedeEditar ? '' :
        '<div class="aviso aviso-info"><span class="material-symbols-rounded">lock_clock</span><span>' +
        UI.esc(r.motivoCerrado || '') + '</span></div>');

    var n = UI.id('pestEquipoN');
    n.textContent = pend ? pend + ' sin revisar' : '';
    UI.mostrar(n, pend > 0);

    pintarEntrar(r);
    aplicarPestana();
  }

  /** «Todavía no entraron»: en vivo, para escribirles antes de que sea falta. */
  function pintarEntrar(r) {
    var cont = UI.id('equipoEntrar');
    if (!r.enCurso) { cont.innerHTML = ''; return; }
    var faltan = r.personas.filter(function (p) { return situ(p) === 'SIN_ENTRAR'; }).sort(orden);
    if (!faltan.length) {
      cont.innerHTML = '<div class="aviso aviso-ok"><span class="material-symbols-rounded">check_circle</span>' +
        '<span>Todo su equipo entró a la sala.</span></div>';
      return;
    }
    /*
     * ⚠️ El mensaje depende de la hora: antes del inicio, «ya empezó» es mentira y
     * el que lo recibe a las 7:45 ya no le cree al siguiente. La hora de Bolivia
     * sale del reloj alineado con el servidor, no del de la computadora.
     */
    var partes = new Intl.DateTimeFormat('en-US', { timeZone: 'America/La_Paz', hour: 'numeric',
      minute: 'numeric', hour12: false }).formatToParts(new Date(Reloj.ahora()));
    var parte = function (t) { var x = partes.filter(function (q) { return q.type === t; })[0]; return x ? parseInt(x.value, 10) % 24 : 0; };
    var minBo = parte('hour') * 60 + parte('minute');
    /*
     * Desde oct 2026 la hora de ingreso se configura y puede traer minutos (8:30):
     * manda `inicioTexto`; `inicioHora` queda para un backend todavía sin publicar.
     */
    var ini = inicioDe(r);
    var empezo = !ini || minBo >= ini.min;
    var mensaje = function (p) {
      return empezo
        ? 'Hola ' + p.nombre + ', la reunión ya empezó. ¿Tiene algún inconveniente para entrar?'
        : 'Hola ' + p.nombre + ', la reunión empieza a las ' + ini.txt + '. ¿Ya se está conectando?';
    };
    cont.innerHTML = '<section class="eq-entrar">' +
      '<h5><span class="eq-latido"></span> Todavía no entraron a la sala <span class="eq-dim">· ' + faltan.length + '</span></h5>' +
      '<div class="eq-entrar-grilla">' + faltan.map(function (p) {
        return '<div class="eq-entrar-it" data-email="' + UI.esc(p.email) + '">' + UI.avatar(p.foto, p.nombre, 'avatar-mini') +
          '<span class="eq-entrar-nom"><b>' + UI.esc(p.nombre) + '</b><span class="eq-dim">' + UI.esc(p.cargo) + '</span></span>' +
          waBoton(waUrl(p.telefono, mensaje(p)),
            'WhatsApp', 'Escribirle por WhatsApp') +
        '</div>';
      }).join('') + '</div>' +
    '</section>';
  }

  /**
   * La producción del equipo que no está en el pozo. Desde oct 2026 el jefe la puede
   * CARGAR él (sale a nombre del asesor) o recordársela por WhatsApp.
   */
  function pintarProd() {
    var cont = UI.id('equipoProd');
    if (!cont) return;
    if (SALA.prod === null) { cont.innerHTML = '<p class="pozo-vacio">Buscando en el CRM…</p>'; return; }
    if (SALA.prodError) {
      cont.innerHTML = '<p class="pozo-vacio pozo-error">No se pudo revisar el CRM: ' + UI.esc(SALA.prodError) + '</p>';
      return;
    }
    if (!SALA.prod.length) { cont.innerHTML = '<p class="pozo-vacio">Nadie de su equipo tiene producción sin cargar.</p>'; return; }
    cont.innerHTML = SALA.prod.map(function (it) {
      var abono = it.tipo === 'abono';
      return '<div class="pozo-tarjeta eq-prod-it">' +
        '<div class="pt-cab">' + UI.avatar(it.foto, it.asesor, 'avatar-mini') +
          '<span class="eq-nom">' + UI.esc(it.asesor) + '</span>' +
          '<span class="chip ' + (abono ? 'chip-abono' : 'chip-mat') + '">' + (abono ? 'Abono' : 'Matrícula') + '</span>' +
          (it.adicional ? '<span class="chip">Otro estudiante</span>' : '') +
        '</div>' +
        (function () {
          var usuarios = [it.alumno, it.alumno2].filter(function (x) { return !!x; });
          return '<p class="pt-usuario"><span>' + (usuarios.length > 1 ? 'Usuarios:' : 'Usuario:') + '</span> ' +
            (usuarios.length ? UI.esc(usuarios.join(' y ')) : '<em>(sin nombre)</em>') + '</p>';
        })() +
        '<p class="pt-linea">' + [it.titular ? 'Titular: ' + UI.esc(it.titular) : '', it.planTxt ? UI.esc(it.planTxt) : '',
          it.origen ? 'Origen: ' + UI.esc(it.origen) : '',
          it.ciudad ? UI.esc(it.ciudad) : ''].filter(function (x) { return !!x; }).join(' · ') + '</p>' +
        '<div class="eq-prod-acc">' +
          /* 🔴 Carga por el ID del lead: esta lista no trae su teléfono. Sin ID (filas muy
             viejas, o un servidor anterior al cambio) no hay botón: queda «Buscar por teléfono». */
          (it.leadId ? '<button class="btn btn-verde eq-prod-cargar" data-lead="' + UI.esc(it.leadId) + '"' +
            ' data-tipo="' + UI.esc(it.tipo) + '" data-mat="' + UI.esc(it.matId || '') + '"' +
            ' title="Cargarla al pozo a nombre de ' + UI.esc(it.asesor) + '">' +
            '<span class="material-symbols-rounded">add_circle</span> Cargar al pozo</button>' : '') +
          waBoton(waUrl(it.telefonoAsesor, 'Hola ' + it.asesor + ', en el CRM está ' + (abono ? 'el abono' : 'la matrícula') +
            (it.alumno ? ' de ' + it.alumno : '') + '. Cárguela al pozo desde su portal antes de la ceremonia.'),
            'Recordarle', 'Escribirle por WhatsApp para que la cargue') +
        '</div>' +
      '</div>';
    }).join('');
    Array.prototype.forEach.call(cont.querySelectorAll('[data-lead]'), function (b) {
      b.onclick = function () {
        Pozo.cargar({ tipo: b.getAttribute('data-tipo'), leadId: b.getAttribute('data-lead'),
                      matId: b.getAttribute('data-mat') || '' }, b)
          .then(function (cargada) { if (cargada) cargarProd(); });
      };
    });
  }

  function aplicarPestana() {
    var conPestanas = !UI.id('salaPestanas').classList.contains('oculto');
    var eq = conPestanas && SALA.pestana === 'equipo';
    UI.mostrar(UI.id('bloqueEquipo'), eq);
    UI.mostrar(UI.id('bloqueFestejo'), !eq);
    Array.prototype.forEach.call(document.querySelectorAll('.sala-pest'), function (b) {
      var activa = b.getAttribute('data-pest') === SALA.pestana;
      b.classList.toggle('activa', activa);
      b.setAttribute('aria-selected', activa ? 'true' : 'false');
    });
  }

  function cargarSala() {
    // Una consulta a la vez: con la planilla lenta, dos en vuelo pintarían en desorden.
    // 🔴 Por VISITA (31-dic-2026): lo que llega después de salir no pinta nada ni prende el refresco de la
    // producción, y en una computadora compartida no le muestra a uno el equipo de otro.
    if (SALA.pidiendo === SALA.visita) return;
    var v = SALA.pidiendo = SALA.visita;
    API.get({ accion: 'verificacion', token: Sesion.token })
      .then(function (r) { if (v === SALA.visita) pintarSala(r); })
      .catch(function () { /* se reintenta en el próximo refresco */ })
      .then(function () { if (SALA.pidiendo === v) SALA.pidiendo = 0; });
  }

  function cargarProd() {
    var v = SALA.visita;
    API.get({ accion: 'pozoEquipo', token: Sesion.token })
      .then(function (r) {
        if (v !== SALA.visita) return;
        if (r && r.ok) { SALA.prod = r.items || []; SALA.prodError = ''; }
        else { SALA.prod = []; SALA.prodError = (r && r.message) || 'No se pudo leer el CRM.'; }
      })
      .catch(function (e) { if (v === SALA.visita) { SALA.prod = []; SALA.prodError = (e && e.message) || 'Error de conexión.'; } })
      .then(function () { if (v === SALA.visita) pintarProd(); });
  }

  /*
   * ⚠️ El refresco NO pisa una fila que se está escribiendo: repintar borraría el
   * motivo a medio tipear. Espera al próximo turno.
   */
  function refrescar() {
    if (document.hidden) return;
    // Con tildes guardándose no se relee: la lista vieja taparía lo que el jefe acaba de marcar.
    if (Object.keys(CTX.sala.modo).length || ocupado(CTX.sala)) return;
    cargarSala();
  }

  function apagarRefrescos() {
    clearInterval(SALA.timer); clearInterval(SALA.timerProd);
    SALA.timer = SALA.timerProd = null;
  }

  return {
    pintarLista: pintarLista,
    pendientes: pendientes,
    alClic: alClic,
    /** Al entrar a una sala: la lista de ahora y la producción del equipo. */
    entrarSala: function () {
      SALA.visita++;
      vaciar('sala');
      CTX.sala = nuevo('equipoLista');
      UI.id('salaPestanas').removeAttribute('data-listo');
      SALA.prod = null; SALA.prodError = '';
      UI.id('equipoLista').innerHTML = '';
      pintarProd();
      apagarRefrescos();
      cargarSala();
      // La producción del equipo NO se pide acá: recién cuando la lista dice que hay equipo.
      SALA.timer = setInterval(refrescar, REFRESCO_MS);
    },
    salirSala: function () {
      SALA.visita++;
      apagarRefrescos();
      vaciar('sala');   // lo tildado y sin mandar sale ahora: irse no lo pierde
      CTX.sala = nuevo('equipoLista');
      UI.mostrar(UI.id('salaPestanas'), false);
      UI.mostrar(UI.id('bloqueEquipo'), false);
      UI.mostrar(UI.id('bloqueFestejo'), true);
    },
    /*
     * 🔴 Al volver a la pestaña del portal, la lista se trae de nuevo. El jefe pasa
     * la reunión en la pestaña de Meet —el portal queda escondido y el refresco no
     * corre—, y al volver veía quién faltaba hace un minuto. Solo si hay equipo: a
     * quien no tiene, los refrescos ya se le apagaron.
     */
    alVolver: function () { if (SALA.timer) refrescar(); },
    sinGuardar: sinGuardar,
    elegirPestana: function (p) {
      SALA.pestana = p === 'produccion' ? 'produccion' : 'equipo';
      aplicarPestana();
      // Al volver a «Mi equipo» se trae lo último: puede haber entrado alguien.
      if (SALA.pestana === 'equipo') refrescar();
    }
  };
})();

/* ══════════════════════════════════════════════════════════════════════════
   Asistencia
   ══════════════════════════════════════════════════════════════════════════ */
var Asistencia = (function () {
  /*
   * ── La lista de verificación (pestaña Asistencia) ──────────────────────────
   *
   * Desde el paso 4 (sep 2026) la lista la pinta `Equipo`, el MISMO código que la
   * pestaña «Mi equipo» de la sala. Acá quedan la caja, la fecha y el turno: esta
   * pestaña sirve para revisar OTRA reunión (el Director, que no tiene plazo).
   *
   * 🔴 Todo lo que decide algo lo decide el SERVIDOR: a quién se puede tildar
   * (`personas`), si el turno sigue abierto (`puedeEditar`) y qué vale hoy para cada
   * uno (`situacion`). Si el navegador dedujera, por ejemplo, el plazo por su reloj,
   * la pantalla mostraría los botones habilitados y el servidor los rechazaría uno
   * por uno, sin que se entienda por qué.
   */
  function pintarVerif(r) {
    var caja = UI.id('verifCaja');
    /*
     * `data-listo` marca que la respuesta LLEGÓ, se muestre o no la caja.
     *
     * ⚠️ No es decoración: sin esa marca, un check que mire si la caja está escondida
     * la encuentra escondida ANTES de que el servidor conteste y pasa siempre, diga lo
     * que diga el código.
     */
    caja.setAttribute('data-listo', '1');
    /*
     * 🔴 Un RECHAZO del servidor se muestra; no se esconde la caja: "no tengo gente a
     * cargo" y "el servidor no aceptó lo que pediste" no pueden verse igual.
     */
    if (r && r.ok === false) {
      UI.mostrar(caja, true);
      UI.id('verifSubtitulo').textContent = '';
      UI.id('verifTabla').innerHTML = '';
      UI.id('verifAviso').innerHTML =
        '<div class="aviso aviso-info"><span class="material-symbols-rounded">info</span>' +
        '<span>' + UI.esc(r.message || 'No se pudo mostrar la lista.') + '</span></div>';
      return;
    }
    // Sin gente a cargo no hay nada que verificar: la caja no existe para esa persona.
    if (!r || !r.ok || !r.personas || !r.personas.length) { UI.mostrar(caja, false); return; }
    UI.mostrar(caja, true);

    UI.id('verifFecha').value = r.fecha;
    // El tope lo manda el servidor (ver `hoy` en verificacionLista_): una reunión que
    // todavía no pasó no se verifica, y así ni se puede elegir.
    if (r.hoy) UI.id('verifFecha').max = r.hoy;
    UI.id('verifTurno').value = r.turno;

    Equipo.pintarLista('asis', r);
    var faltan = Equipo.pendientes('asis');
    UI.id('verifSubtitulo').innerHTML = r.personas.length + ' en su equipo · ' +
      (faltan ? '<b>' + faltan + ' sin revisar</b>' : 'todos revisados');
    UI.id('verifAviso').innerHTML =
      (r.licenciasIlegibles
        ? '<div class="aviso aviso-error" data-lic-ilegibles><span class="material-symbols-rounded">warning</span>' +
          '<span>No se pudieron leer las licencias. La lista no puede mostrar quién tiene licencia.</span></div>'
        : '') +
      (r.feriadosIlegibles
        ? '<div class="aviso aviso-error" data-cal-ilegibles><span class="material-symbols-rounded">warning</span>' +
          '<span>No se pudieron leer los feriados. La lista no puede mostrar quién tiene feriado.</span></div>'
        : '') +
      (r.puedeEditar ? '' :
        '<div class="aviso aviso-info"><span class="material-symbols-rounded">lock_clock</span>' +
        '<span>' + UI.esc(r.motivoCerrado) + '</span></div>');
  }

  /*
   * 🔴 Al ABRIR no se manda ni fecha ni turno: los elige el SERVIDOR, que es el único
   * que sabe qué reunión corre (y con qué reloj). La primera versión mandaba lo que
   * tenía el desplegable —MAÑANA, su primera opción— así que a las 14:00 la lista
   * abría en la reunión de la mañana, ya cerrada.
   */
  function cargarVerif(desdeControles) {
    var fecha = desdeControles ? (UI.id('verifFecha').value || '') : '';
    var turno = desdeControles ? (UI.id('verifTurno').value || '') : '';
    var tok = Sesion.token;
    API.get({ accion: 'verificacion', token: tok, fecha: fecha, turno: turno })
      .then(function (r) { if (!Sesion.mismaPersona(tok)) return; pintarVerif(r); })
      /*
       * 🔴 El fallo NO se traga: el jefe no puede quedarse mirando una pantalla sin
       * lista sin saber si no tiene gente a cargo o si no se pudo cargar.
       */
      .catch(function (e) {
        if (!Sesion.mismaPersona(tok)) return;
        var caja = UI.id('verifCaja');
        caja.setAttribute('data-listo', 'error');
        UI.mostrar(caja, true);
        UI.id('verifSubtitulo').textContent = '';
        UI.id('verifTabla').innerHTML = '';
        UI.id('verifAviso').innerHTML =
          '<div class="aviso aviso-error"><span class="material-symbols-rounded">error</span>' +
          '<span>No se pudo cargar la lista de su equipo. ' + UI.esc(e && e.message || '') + '</span></div>';
      });
  }

  function alClic(ev) { Equipo.alClic('asis', ev); }

  function cargar() {
    cargarVerif();
    Licencias.cargarEquipo();
    var cont = UI.id('asistenciaTabla');
    cont.innerHTML = '<div class="vacio"><span class="material-symbols-rounded">hourglass_top</span>Cargando…</div>';
    var tok = Sesion.token;
    API.get({ accion: 'asistencia', token: tok, limite: 300 })
      .then(function (r) {
        if (!Sesion.mismaPersona(tok)) return;
        if (!r || !r.ok) { cont.innerHTML = '<div class="vacio">No se pudo cargar.</div>'; return; }
        pintar(r.logs);
      })
      .catch(function (e) {
        if (!Sesion.mismaPersona(tok)) return;
        cont.innerHTML = '<div class="vacio"><span class="material-symbols-rounded">error</span>' +
          UI.esc(e.message || 'Error de conexión.') + '</div>';
      });
  }

  function pintar(logs) {
    var cont = UI.id('asistenciaTabla');
    if (!logs || !logs.length) {
      cont.innerHTML = '<div class="vacio"><span class="material-symbols-rounded">event_busy</span>' +
        'Todavía no hay asistencias registradas.</div>';
      return;
    }
    cont.innerHTML =
      '<div class="tabla-scroll"><table><thead><tr>' +
        // "Ingreso", no "Hora": desde ago 2026 la hora guardada es la de PRENDER LA
        // CÁMARA, no la de completar los minutos. Con el rótulo viejo la columna
        // seguía diciendo lo mismo y significando otra cosa, que es la peor forma
        // de cambiar un dato que la gente usa para saber quién llegó a horario.
        '<th>Fecha</th><th>Turno</th><th>Nombre</th><th>Cargo</th><th>Sala</th><th>Ingreso</th><th>Estado</th>' +
      '</tr></thead><tbody>' +
      logs.map(function (l) {
        /*
         * 🔴 Lo que marcó el jefe (dic 2026): quien entró por su enlace de Meet guardado no
         * tiene registro del portal, pero su jefe lo marcó. La fila no tiene hora de ingreso
         * —no se inventa— y dice quién la marcó. En una fila con registro, la corrección
         * ya viene aplicada a `tarde` desde el servidor; acá solo se dice quién corrigió.
         */
        var quien = l.corregidoPor ? ' <span style="color:var(--txt-dim);font-size:12px">· lo marcó ' + UI.esc(l.corregidoPor) + '</span>' : '';
        if (l.porJefe) {
          return '<tr data-registro-jefe>' +
            '<td>' + UI.esc(l.fecha) + '</td>' +
            '<td><span class="chip">' + UI.esc(l.turno || '—') + '</span></td>' +
            '<td style="font-weight:600">' + UI.esc(l.nombre) + '</td>' +
            '<td style="color:var(--txt-dim);font-size:12.5px">' + UI.esc(l.cargo) + '</td>' +
            '<td style="color:var(--txt-dim)">—</td>' +
            '<td style="color:var(--txt-dim)">—</td>' +
            '<td>' + (l.tarde ? '<span class="chip chip-rojo">Tarde</span>' : '<span class="chip chip-verde">Presente</span>') + quien + '</td>' +
          '</tr>';
        }
        return '<tr>' +
          '<td>' + UI.esc(l.fecha) + '</td>' +
          '<td><span class="chip">' + UI.esc(l.turno || '—') + '</span></td>' +
          '<td style="font-weight:600">' + UI.esc(l.nombre) + '</td>' +
          '<td style="color:var(--txt-dim);font-size:12.5px">' + UI.esc(l.cargo) + '</td>' +
          '<td style="color:var(--txt-dim)">' + UI.esc(l.sala) + '</td>' +
          /*
           * 🔴 La hora se marca en ROJO si llegó tarde, y lo decide el servidor
           * (`asisTarde_`). Sin la marca, la columna es una lista de horas que hay
           * que comparar de memoria contra las 8:00 y las 14:00 fila por fila —
           * justo lo que esta pantalla existe para evitar.
           */
          '<td' + (l.tarde ? ' style="color:var(--rojo,#ef4444);font-weight:600"' : '') + '>' +
            UI.hora(l.timestamp) + (l.tarde ? ' ⚠' : '') + '</td>' +
          '<td><span class="chip ' + (l.validado ? 'chip-verde' : 'chip-ambar') + '">' +
            (l.validado ? 'Validado' : 'Parcial') + '</span>' +
            // Rojo, igual que la hora: un chip ámbar al lado de una hora roja se lee
            // como dos gravedades distintas para el mismo hecho.
            (l.tarde ? ' <span class="chip chip-rojo">Tarde</span>' : '') +
            (l.corregido === 'AUSENTE' ? ' <span class="chip chip-rojo">Ausente</span>' : '') +
            (l.corregido ? quien : '') + '</td>' +
        '</tr>';
      }).join('') +
      '</tbody></table></div>';
  }

  return { cargar: cargar, alClic: alClic, cargarVerif: cargarVerif, pintarVerif: pintarVerif };
})();


/* ══════════════════════════════════════════════════════════════════════════
   Config
   ══════════════════════════════════════════════════════════════════════════ */
var Config = (function () {
  function activar() { UI.id('apiUrl').value = Cfg.url(); }

  function guardar() {
    var v = UI.id('apiUrl').value.trim();
    // /dev también se acepta: es la URL de "Probar implementaciones", la que se
    // usa mientras se ajusta el backend antes de publicar la definitiva.
    if (v && !/^https:\/\/script\.google\.com\/.*\/(exec|dev)$/.test(v)) {
      UI.toast('La dirección debería empezar con https://script.google.com/ y terminar en /exec.', 'error');
      return;
    }
    Cfg.guardarUrl(v);
    UI.toast('Dirección guardada.', 'ok');
    UI.mostrar(UI.id('loginSinApi'), !Cfg.url());
  }

  function probar() {
    var caja = UI.id('apiResultado');
    caja.innerHTML = '<div class="aviso aviso-info"><span class="material-symbols-rounded">sync</span>' +
      '<span>Probando…</span></div>';
    API.get({ accion: 'ping' })
      .then(function (r) {
        caja.innerHTML = (r && r.ok)
          ? '<div class="aviso aviso-ok"><span class="material-symbols-rounded">check_circle</span>' +
            '<span>El backend responde correctamente.</span></div>'
          : '<div class="aviso aviso-error"><span class="material-symbols-rounded">error</span>' +
            '<span>Respondió, pero con un error.</span></div>';
      })
      .catch(function (e) {
        caja.innerHTML = '<div class="aviso aviso-error"><span class="material-symbols-rounded">error</span>' +
          '<span>' + UI.esc(e.message) + '</span></div>';
      });
  }

  return { activar: activar, guardar: guardar, probar: probar };
})();


/* ══════════════════════════════════════════════════════════════════════════
   Reuniones — el editor del Director (oct 2026)
   ══════════════════════════════════════════════════════════════════════════ */
/*
 * Qué reuniones hay, cuándo, para quién y con qué enlace. Lo que se guarda acá es lo
 * que la gente ve en «Salas».
 *
 * 🔴 NO decide nada: quién puede editar, qué organizaciones son de su filial, si el
 * enlace sirve y con qué otras reuniones choca lo dice el SERVIDOR. La pestaña se
 * esconde a quien no administra, pero esconderla no protege nada.
 *
 * ⚠️ Guardar, pausar y borrar ESCRIBEN y no se reintentan (no están en POST_REPETIBLE):
 * un reintento de «crear» dejaría la reunión dos veces.
 */
var Reuniones = (function () {
  var DIAS = ['LUN', 'MAR', 'MIE', 'JUE', 'VIE', 'SAB', 'DOM'];
  var DIAS_TXT = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  var R = { datos: null, editando: null, enviando: false };

  /* El ícono sale del tipo con LITERALES: el auditor de `icon_names` no ve uno que llegue en una variable. */
  function aviso(caja, tipo, html) {
    UI.id(caja).innerHTML = html ? '<div class="aviso aviso-' + tipo + '">' +
      '<span class="material-symbols-rounded">' + (tipo === 'error' ? 'error' : 'info') + '</span>' +
      '<span>' + html + '</span></div>' : '';
  }

  function cargar() {
    aviso('reuAviso', 'info', 'Cargando las reuniones…');
    // Lo subido ANTES de este pedido ya lo trae el servidor: solo hay que cubrir lo que se suba mientras viaja.
    R.imagenes = {};
    API.get({ accion: 'reunionesEditor', token: Sesion.token })
      .then(function (r) {
        if (!r || !r.ok) {
          aviso('reuAviso', 'error', UI.esc((r && r.message) || 'No se pudieron leer las reuniones.'));
          return;
        }
        R.datos = r;
        aplicarImagenes();
        aviso('reuAviso');
        pintarLista();
        if (R.editando && R.editando !== 'nueva') pintarImagen();
        pintarIngreso();
        App.aplicarIngreso(r.ingreso);
      })
      .catch(function (e) {
        aviso('reuAviso', 'error', UI.esc((e && e.message) || 'Error de conexión.'));
      });
  }

  function textoAudiencia(x) {
    if (x.audTipo !== 'organizaciones') return 'Toda la filial ' + x.filial;
    return (x.audiencia.length === 1 ? 'Organización ' : 'Organizaciones ') + x.audiencia.join(', ');
  }

  function pintarLista() {
    var lista = (R.datos && R.datos.reuniones) || [];
    var cont = UI.id('reuLista');
    if (!lista.length) {
      cont.innerHTML = '<p class="reu-vacia">Todavía no hay reuniones. Toque «Nueva reunión».</p>';
      return;
    }
    cont.innerHTML = lista.map(function (x) {
      var pausada = x.estado === 'pausada';
      return '<div class="reu-item' + (pausada ? ' pausada' : '') + '">' +
        '<div class="reu-item-txt">' +
          '<strong>' + UI.esc(x.nombre) + '</strong>' +
          '<span class="reu-item-sub">' + UI.esc(x.horario) + '</span>' +
          '<span class="reu-item-sub">' + UI.esc(textoAudiencia(x)) + ' · ' + UI.esc(x.plataforma || '') + '</span>' +
          (x.choques && x.choques.length
            ? '<span class="reu-item-choque"><span class="material-symbols-rounded">warning</span>Se pisa con: ' +
              UI.esc(x.choques.map(function (c) { return c.nombre; }).join(', ')) + '</span>'
            : '') +
        '</div>' +
        (pausada ? '<span class="chip chip-ambar">Pausada</span>' : '') +
        '<button class="btn" type="button" data-editar="' + UI.esc(x.id) + '">' +
          '<span class="material-symbols-rounded">edit_note</span> Editar</button>' +
      '</div>';
    }).join('');
  }

  function pintarIngreso() {
    var ing = (R.datos && R.datos.ingreso) || {};
    UI.id('ingManana').value = ing['MAÑANA'] || '';
    UI.id('ingTarde').value = ing['TARDE'] || '';
  }

  /* ── el formulario ── */

  function opcionesFilial() {
    return (R.datos && R.datos.filiales) || [];
  }

  function filialElegida() {
    var fs = opcionesFilial();
    var v = UI.id('reuFilial').value;
    return fs.filter(function (f) { return f.valor === v; })[0] || fs[0] || { valor: '', nombre: '', organizaciones: [] };
  }

  function pintarOrgs(marcadas) {
    var f = filialElegida();
    var marc = (marcadas || []).map(function (m) { return String(m).toUpperCase(); });
    UI.id('reuOrgs').innerHTML = f.organizaciones.length
      ? f.organizaciones.map(function (o) {
          return '<label class="reu-opcion"><input type="checkbox" value="' + UI.esc(o) + '"' +
            (marc.indexOf(o.toUpperCase()) >= 0 ? ' checked' : '') + '> ' + UI.esc(o) + '</label>';
        }).join('')
      : '<p class="reu-nota">Esta filial todavía no tiene organizaciones.</p>';
  }

  function radio(nombre) {
    var r = document.querySelector('input[name="' + nombre + '"]:checked');
    return r ? r.value : '';
  }

  function ponerRadio(nombre, valor) {
    Array.prototype.forEach.call(document.querySelectorAll('input[name="' + nombre + '"]'), function (r) {
      r.checked = r.value === valor;
    });
  }

  function alCambiarOpciones() {
    UI.mostrar(UI.id('reuOrgs'), radio('reuAud') === 'organizaciones');
    UI.mostrar(UI.id('reuEnlace'), radio('reuModo') === 'propio');
  }

  function abrir(x) {
    R.editando = x ? x.id : 'nueva';
    var fs = opcionesFilial();
    UI.id('reuFilial').innerHTML = fs.map(function (f) {
      return '<option value="' + UI.esc(f.valor) + '">' + UI.esc(f.nombre) + '</option>';
    }).join('');
    UI.mostrar(UI.id('reuFilialCampo'), fs.length > 1);
    if (x) {
      var fx = fs.filter(function (f) { return f.nombre.toUpperCase() === String(x.filial).toUpperCase(); })[0];
      if (fx) UI.id('reuFilial').value = fx.valor;
    }
    UI.id('reuFormTitulo').textContent = x ? 'Editar «' + x.nombre + '»' : 'Nueva reunión';
    UI.id('reuNombre').value = x ? x.nombre : '';
    ponerRadio('reuAud', x ? x.audTipo : 'filial');
    pintarOrgs(x && x.audTipo === 'organizaciones' ? x.audiencia : []);
    var dias = x ? x.dias : [];
    UI.id('reuDias').innerHTML = DIAS.map(function (d, i) {
      return '<label class="reu-dia"><input type="checkbox" value="' + d + '"' +
        (dias.indexOf(d) >= 0 ? ' checked' : '') + '><span>' + DIAS_TXT[i] + '</span></label>';
    }).join('');
    UI.id('reuHora').value = x ? x.hora : '08:00';
    UI.id('reuDur').value = x ? x.duracion : 60;
    ponerRadio('reuModo', x ? x.enlaceModo : 'portal');
    UI.id('reuEnlace').value = x ? (x.enlace || '') : '';
    alCambiarOpciones();
    var pausada = !!(x && x.estado === 'pausada');
    UI.mostrar(UI.id('reuPausar'), !!x && !pausada);
    UI.mostrar(UI.id('reuReactivar'), pausada);
    UI.confirmarCerrar(UI.id('reuForm'));   // una pregunta que quedó abierta en la reunión anterior
    UI.mostrar(UI.id('reuBorrar'), !!x);
    aviso('reuFormAviso');
    pintarImagen();
    UI.mostrar(UI.id('reuForm'), true);
    UI.id('reuForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
    UI.id('reuNombre').focus();
  }

  function cerrar() {
    R.editando = null;
    UI.mostrar(UI.id('reuForm'), false);
  }

  function leer() {
    var marcados = function (sel) {
      return Array.prototype.map.call(document.querySelectorAll(sel + ' input:checked'), function (c) { return c.value; });
    };
    var aud = radio('reuAud');
    return {
      id: R.editando && R.editando !== 'nueva' ? R.editando : '',
      nombre: UI.id('reuNombre').value,
      filial: filialElegida().valor,
      audTipo: aud,
      audiencia: aud === 'organizaciones' ? marcados('#reuOrgs') : [],
      dias: marcados('#reuDias'),
      hora: UI.id('reuHora').value,
      duracion: parseInt(UI.id('reuDur').value, 10),
      enlaceModo: radio('reuModo'),
      enlace: UI.id('reuEnlace').value.trim()
    };
  }

  function guardar(ev) {
    if (ev) ev.preventDefault();
    if (R.enviando) return;
    R.enviando = true;
    UI.id('reuGuardar').disabled = true;
    API.post({ accion: 'reunionGuardar', token: Sesion.token, reunion: leer() })
      .then(function (r) {
        if (!r || !r.ok) {
          aviso('reuFormAviso', 'error', UI.esc((r && r.message) || 'No se pudo guardar.'));
          return;
        }
        UI.toast('Reunión guardada.', 'ok');
        if (r.choques && r.choques.length) {
          UI.toast('Ojo: se pisa con ' + r.choques.map(function (c) { return c.nombre; }).join(', ') +
            '. A quien esté en las dos le aparece primero la de alcance más amplio.', 'info', 9000);
        }
        if (r.avisoEnlace) UI.toast(r.avisoEnlace, 'info', 9000);
        avisoCalendario(r.calendario);
        cerrar();
        cargar();
      })
      .catch(function (e) { aviso('reuFormAviso', 'error', UI.esc((e && e.message) || 'Error de conexión.')); })
      .then(function () { R.enviando = false; UI.id('reuGuardar').disabled = false; });
  }

  /*
   * El servidor sincroniza el calendario al guardar una reunión con el Meet del Portal.
   * Si el enlace no salió, se dice: la tarjeta quedaría sin «Entrar a la reunión».
   */
  function avisoCalendario(cal) {
    if (!cal || cal.ok) return;
    UI.toast('La reunión se guardó, pero el enlace de Meet todavía no se creó' +
      (cal.motivo ? ' (' + cal.motivo + ')' : '') + '. Se vuelve a intentar a las 6:00, o pídale al ' +
      'administrador que corra sincronizarCalendario.', 'error', 12000);
  }

  function cambiarEstado(estado) {
    var id = R.editando;
    if (!id || id === 'nueva' || R.enviando) return;
    R.enviando = true;
    API.post({ accion: 'reunionEstado', token: Sesion.token, id: id, estado: estado })
      .then(function (r) {
        if (!r || !r.ok) { aviso('reuFormAviso', 'error', UI.esc((r && r.message) || 'No se pudo cambiar.')); return; }
        UI.toast(estado === 'borrada' ? 'Reunión borrada.' : (estado === 'pausada' ? 'Reunión pausada.' : 'Reunión reactivada.'), 'ok');
        avisoCalendario(r.calendario);
        cerrar();
        cargar();
      })
      .catch(function (e) { aviso('reuFormAviso', 'error', UI.esc((e && e.message) || 'Error de conexión.')); })
      .then(function () { R.enviando = false; });
  }

  /*
   * ══════════════════════════════════════════════════════════════════════════
   * LA IMAGEN DE LA TARJETA (oct 2026, decisión del dueño)
   * ══════════════════════════════════════════════════════════════════════════
   *
   * Se guarda EN EL MOMENTO, aparte del «Guardar» del formulario, y solo en una
   * reunión que ya existe (el servidor la busca por su id).
   *
   * El navegador la prepara antes de mandarla:
   *   · un SVG se DIBUJA y se manda como PNG: al servidor llegan solo PNG o JPG (un SVG
   *     puede traer código, y Drive no lo sirve bien a una página pública);
   *   · se achica a 1000 px de lado (una foto de celular pesa 5 MB y no hace falta);
   *   · con TRANSPARENCIA es un LOGO (PNG, se ve entero, como los escudos); sin ella
   *     es una FOTO (JPG, llena la portada). Decide la imagen, no quien la sube.
   */
  var IMG_LADO = 1000;
  var IMG_ARCHIVO_MAX = 15 * 1024 * 1024;   // lo que se acepta elegir
  var IMG_ENVIO_MAX = 2 * 1024 * 1024;      // lo que acepta el servidor (REU_IMG_MAX_BYTES)

  function reunionActual() {
    if (!R.datos || !R.editando || R.editando === 'nueva') return null;
    return R.datos.reuniones.filter(function (r) { return r.id === R.editando; })[0] || null;
  }

  /*
   * 🔴 Anota la imagen en la reunión POR SU ID, en la lista VIGENTE. Abrir la pestaña
   * recarga la lista en segundo plano: si la recarga llegaba mientras la imagen subía,
   * la lista quedaba con objetos nuevos, la imagen se anotaba en el viejo y la vista
   * previa seguía mostrando el escudo (lo cazó verify-frontend).
   */
  function anotarImagen(id, imagen, modo) {
    // Y queda anotada para la PRÓXIMA lista: una recarga pedida antes de subir la traería sin ella.
    R.imagenes = R.imagenes || {};
    R.imagenes[id] = { imagen: imagen, modo: modo };
    aplicarImagenes();
  }

  function aplicarImagenes() {
    var locales = R.imagenes || {};
    ((R.datos && R.datos.reuniones) || []).forEach(function (r) {
      if (locales[r.id]) { r.imagen = locales[r.id].imagen; r.imagenModo = locales[r.id].modo; }
    });
  }

  /** La vista previa, con el mismo fondo y el mismo criterio que la tarjeta de «Salas». */
  function pintarImagen() {
    var x = reunionActual();
    var vista = UI.id('reuImagenVista');
    var portada = x ? Dashboard.portada(x.id) : '';
    var src = x && x.imagen ? x.imagen : portada;
    var icono = '<span class="material-symbols-rounded">groups</span>';
    vista.classList.toggle('es-foto', !!(x && x.imagen && x.imagenModo !== 'logo'));
    vista.innerHTML = src ? '<img src="' + UI.esc(src) + '" alt="">' : icono;
    var im = vista.querySelector('img');
    /*
     * ⚠️ Drive genera la MINIATURA unos segundos después de subir el archivo: pedida
     * enseguida, falla. Una imagen subida se reintenta antes de caer al ícono, o el
     * Director cree que no se subió y la vuelve a subir. Con un parámetro distinto en
     * cada intento: el mismo `src` no siempre vuelve a pedirse.
     */
    var intentos = 0;
    if (im) im.onerror = function () {
      if (x && x.imagen && src === x.imagen && intentos < 3) {
        intentos++;
        setTimeout(function () {
          if (im.isConnected) im.src = src + (src.indexOf('?') < 0 ? '?' : '&') + 'r=' + intentos;
        }, 1500 * intentos);
        return;
      }
      vista.classList.remove('es-foto');
      vista.innerHTML = icono;
    };
    UI.mostrar(UI.id('reuImagenSubir'), !!x);
    UI.mostrar(UI.id('reuImagenQuitar'), !!(x && x.imagen));
    UI.id('reuImagenNota').textContent = !x
      ? 'Guarde la reunión primero; después le puede poner una imagen.'
      : (x.imagen
          ? (portada ? 'Esta imagen reemplaza al escudo; si la quita, el escudo vuelve. ' : '')
          : (portada ? 'Tiene el escudo de siempre. ' : 'Sin imagen, la tarjeta muestra un ícono. ')) +
        'SVG, PNG o JPG. Un logo con fondo transparente se ve entero; una foto llena la tarjeta.';
  }

  function leerTexto(file) {
    return new Promise(function (ok, mal) {
      var fr = new FileReader();
      fr.onload = function () { ok(String(fr.result || '')); };
      fr.onerror = function () { mal(new Error('No se pudo leer el archivo.')); };
      fr.readAsText(file);
    });
  }

  function abrirImg(src) {
    return new Promise(function (ok, mal) {
      var im = new Image();
      im.onload = function () { ok(im); };
      im.onerror = function () { mal(new Error('Esa imagen no se pudo abrir. Pruebe con otro archivo.')); };
      im.src = src;
    });
  }

  /*
   * El SVG con ancho y alto EXPLÍCITOS, al tamaño final: sin medidas (o con «100%»), el
   * navegador no sabe de qué tamaño dibujarlo y la imagen sale vacía o diminuta.
   */
  function svgConTamano(texto) {
    var doc = new DOMParser().parseFromString(texto, 'image/svg+xml');
    var svg = doc.documentElement;
    if (!svg || String(svg.nodeName).toLowerCase() !== 'svg' || doc.getElementsByTagName('parsererror').length) {
      throw new Error('Ese SVG no se pudo leer. Pruebe exportarlo de nuevo, o súbalo como PNG.');
    }
    var vb = String(svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    var medida = function (a) { var v = String(svg.getAttribute(a) || ''); return /%/.test(v) ? 0 : parseFloat(v); };
    var w = medida('width'), h = medida('height');
    var tieneVb = vb.length === 4 && vb[2] > 0 && vb[3] > 0;
    if (!tieneVb && w > 0 && h > 0) svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    var prop = tieneVb ? vb[2] / vb[3] : (w > 0 && h > 0 ? w / h : 1);
    svg.setAttribute('width', String(prop >= 1 ? IMG_LADO : Math.round(IMG_LADO * prop)));
    svg.setAttribute('height', String(prop >= 1 ? Math.round(IMG_LADO / prop) : IMG_LADO));
    return new XMLSerializer().serializeToString(svg);
  }

  function tieneTransparencia(ctx, w, h) {
    var d = ctx.getImageData(0, 0, w, h).data;
    for (var i = 3; i < d.length; i += 4) if (d[i] < 250) return true;
    return false;
  }

  /** El archivo elegido → { base64, modo }. Rechaza con un mensaje para la persona. */
  function prepararImagen(file) {
    var esSvg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name || '');
    var esJpg = file.type === 'image/jpeg';
    if (!esSvg && !esJpg && file.type !== 'image/png') return Promise.reject(new Error('Suba una imagen SVG, PNG o JPG.'));
    if (file.size > IMG_ARCHIVO_MAX) return Promise.reject(new Error('Ese archivo es muy grande (más de 15 MB).'));
    var url = '';
    var abrir = esSvg
      ? leerTexto(file).then(function (t) {
          url = URL.createObjectURL(new Blob([svgConTamano(t)], { type: 'image/svg+xml' }));
          return abrirImg(url);
        })
      : abrirImg(url = URL.createObjectURL(file));
    return abrir.then(function (im) {
      var w = im.naturalWidth, h = im.naturalHeight;
      if (!w || !h) throw new Error('Esa imagen no tiene tamaño. Pruebe con otro archivo.');
      // Una foto solo se ACHICA; un SVG ya viene dibujado al tamaño final.
      var k = Math.min(1, IMG_LADO / Math.max(w, h));
      var c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * k));
      c.height = Math.max(1, Math.round(h * k));
      var logo, dataUrl;
      try {
        var ctx = c.getContext('2d');
        ctx.drawImage(im, 0, 0, c.width, c.height);
        logo = !esJpg && tieneTransparencia(ctx, c.width, c.height);
        dataUrl = logo ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.86);
      } catch (err) {
        throw new Error('Esa imagen no se pudo preparar en este navegador. Pruebe con un PNG.');
      }
      var base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
      if (base64.length * 0.75 > IMG_ENVIO_MAX) throw new Error('La imagen quedó demasiado pesada. Pruebe con un PNG o JPG más simple.');
      return { base64: base64, modo: logo ? 'logo' : 'foto' };
    }).then(function (r) { if (url) URL.revokeObjectURL(url); return r; },
            function (e) { if (url) URL.revokeObjectURL(url); throw e; });
  }

  function subirImagen(file) {
    var x = reunionActual();
    if (!x || !file) return;
    if (R.enviando) {
      // Ignorarla en silencio dejaba el archivo elegido: elegir el MISMO otra vez no hacía nada.
      UI.id('reuImagenArchivo').value = '';
      UI.toast('Espere a que termine de guardar y vuelva a elegir la imagen.', 'info', 6000);
      return;
    }
    R.enviando = true;
    var lbl = UI.id('reuImagenSubir');
    lbl.classList.add('ocupado');
    aviso('reuFormAviso', 'info', 'Preparando la imagen…');
    prepararImagen(file)
      .then(function (img) {
        aviso('reuFormAviso', 'info', 'Subiendo la imagen…');
        return API.post({ accion: 'reunionImagen', token: Sesion.token, id: x.id, imagen: img.base64, modo: img.modo });
      })
      .then(function (r) {
        if (!r || !r.ok) { aviso('reuFormAviso', 'error', UI.esc((r && r.message) || 'No se pudo subir la imagen.')); return; }
        anotarImagen(x.id, r.imagen, r.imagenModo);
        aviso('reuFormAviso');
        pintarImagen();
        UI.toast(r.imagenModo === 'logo' ? 'Imagen guardada como logo: se ve entera en la tarjeta.'
                                         : 'Imagen guardada como foto: llena la tarjeta.', 'ok');
      })
      .catch(function (e) { aviso('reuFormAviso', 'error', UI.esc((e && e.message) || 'Error de conexión.')); })
      .then(function () {
        R.enviando = false;
        lbl.classList.remove('ocupado');
        UI.id('reuImagenArchivo').value = '';   // elegir el MISMO archivo otra vez tiene que volver a subirlo
      });
  }

  /* La pregunta va EN LA PÁGINA, nunca con window.confirm (ver `UI.confirmarAlLado`). */
  function preguntarQuitarImagen() {
    var x = reunionActual();
    if (!x || R.enviando) return;
    UI.confirmarAlLado(UI.id('reuImagenQuitar'), {
      pregunta: '¿Quitar la imagen? La tarjeta vuelve a mostrar ' +
        (Dashboard.portada(x.id) ? 'el escudo de siempre.' : 'el ícono.'),
      siHtml: '<span class="material-symbols-rounded">delete</span> Sí, quitarla',
      claseSi: 'btn btn-peligro', idSi: 'reuImagenQuitarSi', idNo: 'reuImagenQuitarNo'
    }, function (si, cerrar) { cerrar(); quitarImagen(); });
  }

  function preguntarBorrar() {
    if (!R.editando || R.editando === 'nueva' || R.enviando) return;
    UI.confirmarAlLado(UI.id('reuBorrar'), {
      pregunta: '¿Borrar esta reunión? Deja de aparecer en «Salas», y si usa el Meet del Portal, ' +
        'su reunión del calendario se cancela mañana.',
      siHtml: '<span class="material-symbols-rounded">delete</span> Sí, borrarla',
      claseSi: 'btn btn-peligro', idSi: 'reuBorrarSi', idNo: 'reuBorrarNo'
    }, function (si, cerrar) { cerrar(); cambiarEstado('borrada'); });
  }

  function quitarImagen() {
    var x = reunionActual();
    if (!x || R.enviando) return;
    R.enviando = true;
    API.post({ accion: 'reunionImagenQuitar', token: Sesion.token, id: x.id })
      .then(function (r) {
        if (!r || !r.ok) { aviso('reuFormAviso', 'error', UI.esc((r && r.message) || 'No se pudo quitar.')); return; }
        anotarImagen(x.id, '', '');
        pintarImagen();
        UI.toast('Imagen quitada.', 'ok');
      })
      .catch(function (e) { aviso('reuFormAviso', 'error', UI.esc((e && e.message) || 'Error de conexión.')); })
      .then(function () { R.enviando = false; });
  }

  function guardarIngreso() {
    if (R.enviando) return;
    R.enviando = true;
    API.post({ accion: 'ingresoGuardar', token: Sesion.token,
               manana: UI.id('ingManana').value, tarde: UI.id('ingTarde').value })
      .then(function (r) {
        if (!r || !r.ok) { UI.toast((r && r.message) || 'No se pudo guardar.', 'error'); return; }
        UI.toast('Horarios de ingreso guardados.', 'ok');
        /*
         * 🔴 Una reunión que estaba a la hora de ingreso y quedó fuera deja de registrar
         * asistencia para todos: se dice cuál, para moverla (lo calcula el servidor).
         */
        if (r.sinAsistencia && r.sinAsistencia.length) {
          UI.toast('Ojo: ' + r.sinAsistencia.join(', ') + ' ya no empieza a la hora de ingreso y deja de registrar ' +
            'asistencia. Cámbiele la hora si debe seguir contándola.', 'error', 12000);
        }
        App.aplicarIngreso(r.ingreso);
        cargar();
      })
      .catch(function (e) { UI.toast((e && e.message) || 'Error de conexión.', 'error'); })
      .then(function () { R.enviando = false; });
  }

  function conectar() {
    UI.id('btnReuNueva').addEventListener('click', function () { abrir(null); });
    UI.id('reuForm').addEventListener('submit', guardar);
    UI.id('reuCancelar').addEventListener('click', cerrar);
    UI.id('reuPausar').addEventListener('click', function () { cambiarEstado('pausada'); });
    UI.id('reuReactivar').addEventListener('click', function () { cambiarEstado('activa'); });
    UI.id('reuBorrar').addEventListener('click', preguntarBorrar);
    UI.id('btnIngresoGuardar').addEventListener('click', guardarIngreso);
    UI.id('reuImagenArchivo').addEventListener('change', function (ev) {
      subirImagen(ev.target.files && ev.target.files[0]);
    });
    UI.id('reuImagenQuitar').addEventListener('click', preguntarQuitarImagen);
    UI.id('reuFilial').addEventListener('change', function () { pintarOrgs([]); });
    Array.prototype.forEach.call(document.querySelectorAll('input[name="reuAud"], input[name="reuModo"]'), function (r) {
      r.addEventListener('change', alCambiarOpciones);
    });
    // Delegado: la lista se repinta entera en cada carga.
    UI.id('reuLista').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-editar]');
      if (!b || !R.datos) return;
      var x = R.datos.reuniones.filter(function (r) { return r.id === b.getAttribute('data-editar'); })[0];
      if (x) abrir(x);
    });
  }

  return { activar: function () { cerrar(); cargar(); }, conectar: conectar };
})();


/* ══════════════════════════════════════════════════════════════════════════
   Licencias — aviso/justificación propia, gestión de equipo y visor (dic 2026)
   ══════════════════════════════════════════════════════════════════════════ */
var Licencias = (function () {
  var TURNO_TXT = { 'DIA': 'Día entero', 'MAÑANA': 'Mañana', 'TARDE': 'Tarde' };
  var COMP_ACHICAR_DESDE = Math.round(1.5 * 1024 * 1024);
  var COMP_MAX_BYTES = 3 * 1024 * 1024;
  var COMP_LADO_MAX = 1600;

  var L = {
    gen: 0,
    pendientes: 0,
    enviandoJust: {},
    cargandoPanel: false,
    hoy: '',
    personas: [],
    licencias: [],
    guardando: false,
    confirmarAnular: null,
    anulando: {},
    visorUrl: null,
    visorReq: 0,
    cargandoVisor: false
  };

  function fechaCorta(ymd) {
    var p = String(ymd || '').split('-');
    return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : String(ymd || '');
  }

  function rangoFechas(desde, hasta) {
    var d = fechaCorta(desde), h = fechaCorta(hasta);
    return !h || d === h ? d : d + ' al ' + h;
  }

  function turnoTxt(t) {
    return TURNO_TXT[String(t || '').toUpperCase()] || String(t || '');
  }

  function ponerError(el, msg) {
    if (!el) return;
    el.textContent = msg || '';
    UI.mostrar(el, !!msg);
  }

  function mostrarAviso(n) {
    var cant = Number(n) || 0;
    L.pendientes = cant;
    var tit = UI.id('licAvisoTitulo');
    if (tit) {
      tit.textContent = cant === 1
        ? 'Tiene una licencia sin justificar'
        : 'Tiene ' + cant + ' licencias sin justificar';
    }
    UI.mostrar(UI.id('licAviso'), cant > 0);
  }

  function leerComoBase64(file) {
    return new Promise(function (ok, mal) {
      var fr = new FileReader();
      fr.onload = function () {
        var res = String(fr.result || '');
        var idx = res.indexOf(',');
        ok(idx >= 0 ? res.slice(idx + 1) : res);
      };
      fr.onerror = function () { mal(new Error('No se pudo leer el archivo.')); };
      fr.readAsDataURL(file);
    });
  }

  function abrirImagen(src) {
    return new Promise(function (ok, mal) {
      var im = new Image();
      im.onload = function () { ok(im); };
      im.onerror = function () { mal(new Error('No se pudo abrir la imagen.')); };
      im.src = src;
    });
  }

  function bytesDeBase64(b64) {
    return Math.floor(String(b64 || '').length * 3 / 4);
  }

  /**
   * Prepara el comprobante antes de enviarlo:
   *  - Sin archivo → null.
   *  - PDF > 3 MB → error; PDF ≤ 3 MB → bytes exactos en base64.
   *  - Imagen ≤ 1,5 MB → bytes exactos en base64.
   *  - Imagen > 1,5 MB → redibujada en canvas (lado máx 1600 px) como JPEG calidad 0,8
   *    (bajando calidad si aún pasa 3 MB) y nombre terminado en .jpg.
   */
  function prepararComprobante(file) {
    if (!file) return Promise.resolve(null);
    var nomOrig = String(file.name || '').trim();
    var esPdf = file.type === 'application/pdf' || /\.pdf$/i.test(nomOrig);
    var esImg = file.type === 'image/jpeg' || file.type === 'image/png' || /\.(jpe?g|png)$/i.test(nomOrig);
    if (!esPdf && !esImg) {
      return Promise.reject(new Error('El comprobante tiene que ser una foto (JPG o PNG) o un PDF.'));
    }
    if (esPdf) {
      if (file.size > COMP_MAX_BYTES) {
        return Promise.reject(new Error('El archivo pesa más de 3 MB.'));
      }
      return leerComoBase64(file).then(function (b64) {
        return { datos: b64, nombre: nomOrig || 'comprobante.pdf' };
      });
    }
    if (file.size <= COMP_ACHICAR_DESDE) {
      return leerComoBase64(file).then(function (b64) {
        return { datos: b64, nombre: nomOrig || 'comprobante.jpg' };
      });
    }
    var url = URL.createObjectURL(file);
    return abrirImagen(url).then(function (im) {
      var w = im.naturalWidth, h = im.naturalHeight;
      if (!w || !h) throw new Error('No se pudo preparar la imagen.');
      var k = Math.min(1, COMP_LADO_MAX / Math.max(w, h));
      var c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * k));
      c.height = Math.max(1, Math.round(h * k));
      var ctx = c.getContext('2d');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(im, 0, 0, c.width, c.height);

      var q = 0.8;
      var b64 = '';
      while (q >= 0.2) {
        var du = c.toDataURL('image/jpeg', q);
        b64 = du.slice(du.indexOf(',') + 1);
        if (bytesDeBase64(b64) <= COMP_MAX_BYTES) break;
        q = Math.round((q - 0.1) * 10) / 10;
      }
      if (bytesDeBase64(b64) > COMP_MAX_BYTES) {
        throw new Error('El archivo pesa más de 3 MB.');
      }
      var nomJpg = (nomOrig ? nomOrig.replace(/\.[^.]+$/, '') : 'comprobante') + '.jpg';
      return { datos: b64, nombre: nomJpg };
    }).then(function (r) { URL.revokeObjectURL(url); return r; },
            function (e) { URL.revokeObjectURL(url); throw e; });
  }

  function pintarPanel(licencias) {
    var cuerpo = UI.id('licPanelCuerpo');
    if (!cuerpo) return;
    var lista = licencias || [];
    if (!lista.length) {
      cuerpo.innerHTML = '<p class="lic-vacio">No tiene licencias registradas en el último mes.</p>';
      return;
    }
    var pendientes = lista.filter(function (l) { return !l.justificada; });
    var justificadas = lista.filter(function (l) { return !!l.justificada; });
    var html = '';

    if (pendientes.length) {
      html += '<div><div class="lic-sec-tit">Pendientes de justificar</div>' +
        pendientes.map(function (l) {
          var idEsc = UI.esc(l.id);
          var idMot = 'licMot-' + idEsc;
          var idArch = 'licArch-' + idEsc;
          return '<div class="lic-pend-card" data-lic-pend="' + idEsc + '">' +
            '<div class="lic-card-cab">' +
              '<div>' +
                '<div class="lic-card-fechas">' + UI.esc(rangoFechas(l.desde, l.hasta)) + ' · ' + UI.esc(turnoTxt(l.turno)) + '</div>' +
                (l.marcadaPor ? '<div class="lic-card-meta">Marcada por ' + UI.esc(l.marcadaPor) + '</div>' : '') +
              '</div>' +
              '<span class="chip chip-ambar">Sin justificar</span>' +
            '</div>' +
            '<div class="campo">' +
              '<label for="' + idMot + '">Motivo</label>' +
              '<textarea id="' + idMot + '" data-lic-motivo rows="3" maxlength="500" placeholder="Explique el motivo de la licencia"></textarea>' +
            '</div>' +
            '<div class="campo">' +
              '<label for="' + idArch + '">Adjuntar comprobante</label>' +
              '<input id="' + idArch + '" class="lic-archivo-input" type="file" data-lic-archivo accept="image/jpeg,image/png,application/pdf">' +
            '</div>' +
            '<div class="lic-error oculto" data-lic-error></div>' +
            '<div class="lic-pend-acc">' +
              '<button type="button" class="btn btn-primario" data-lic-enviar>Enviar</button>' +
            '</div>' +
          '</div>';
        }).join('') +
      '</div>';
    }

    if (justificadas.length) {
      html += '<div><div class="lic-sec-tit">Justificadas</div>' +
        justificadas.map(function (l) {
          var idEsc = UI.esc(l.id);
          return '<div class="lic-mia-card" data-lic-mia="' + idEsc + '">' +
            '<div class="lic-card-cab">' +
              '<div class="lic-card-fechas">' + UI.esc(rangoFechas(l.desde, l.hasta)) + ' · ' + UI.esc(turnoTxt(l.turno)) + '</div>' +
              '<span class="chip chip-verde"><span class="material-symbols-rounded">check_circle</span> Justificada</span>' +
            '</div>' +
            '<p class="lic-card-meta"><strong>Motivo:</strong> ' + UI.esc(l.motivo) + '</p>' +
            (l.comprobante
              ? '<div><button type="button" class="btn" data-lic-ver="' + idEsc + '">' +
                  '<span class="material-symbols-rounded">visibility</span> Ver comprobante</button></div>'
              : '') +
          '</div>';
        }).join('') +
      '</div>';
    }

    cuerpo.innerHTML = html;
  }

  function abrirPanel() {
    var panel = UI.id('licPanel');
    var cuerpo = UI.id('licPanelCuerpo');
    var btnAbrir = UI.$('[data-lic-justificar-abrir]');
    if (!panel || !cuerpo || !Sesion.token || L.cargandoPanel) return;
    L.cargandoPanel = true;
    if (btnAbrir) btnAbrir.disabled = true;
    var gen = L.gen;
    API.get({ accion: 'misLicencias', token: Sesion.token })
      .then(function (r) {
        if (!Sesion.token || L.gen !== gen) return;
        if (!r || !r.ok) {
          cuerpo.innerHTML = '<div class="lic-error">' + UI.esc((r && r.message) || 'No se pudieron cargar sus licencias.') + '</div>';
          UI.mostrar(panel, true);
          return;
        }
        mostrarAviso(r.pendientes);
        pintarPanel(r.licencias);
        UI.mostrar(panel, true);
      })
      .catch(function (e) {
        if (!Sesion.token || L.gen !== gen) return;
        cuerpo.innerHTML = '<div class="lic-error">' + UI.esc((e && e.message) || 'Error de conexión') + '</div>';
        UI.mostrar(panel, true);
      })
      .then(function () {
        L.cargandoPanel = false;
        if (btnAbrir) btnAbrir.disabled = false;
      });
  }

  function cerrarPanel() {
    UI.mostrar(UI.id('licPanel'), false);
  }

  function enviarJustificacion(bloque, btn) {
    var id = bloque.getAttribute('data-lic-pend');
    if (!id || L.enviandoJust[id] || !Sesion.token) return;
    var errEl = bloque.querySelector('[data-lic-error]');
    var motEl = bloque.querySelector('textarea[data-lic-motivo]');
    var archEl = bloque.querySelector('input[type="file"][data-lic-archivo]');
    var motivo = String((motEl && motEl.value) || '').trim();
    ponerError(errEl, '');

    if (!motivo) {
      ponerError(errEl, 'Escriba el motivo de la licencia.');
      if (motEl) motEl.focus();
      return;
    }

    var file = archEl && archEl.files && archEl.files[0] ? archEl.files[0] : null;
    L.enviandoJust[id] = true;
    if (btn) btn.disabled = true;
    var gen = L.gen;

    prepararComprobante(file)
      .then(function (comp) {
        if (!Sesion.token || L.gen !== gen) return null;
        return API.post({
          accion: 'licenciaJustificar',
          token: Sesion.token,
          id: id,
          motivo: motivo,
          comprobante: comp
        });
      })
      .then(function (r) {
        if (!r || !Sesion.token || L.gen !== gen) return;
        if (!r.ok) {
          ponerError(errEl, r.message || 'No se pudo enviar la justificación.');
          return;
        }
        UI.toast('Justificación enviada.', 'ok');
        mostrarAviso(r.pendientes);
        pintarPanel(r.licencias);
        if (!r.pendientes) cerrarPanel();
      })
      .catch(function (e) {
        if (!Sesion.token || L.gen !== gen) return;
        ponerError(errEl, (e && e.message) || 'Error de conexión');
      })
      .then(function () {
        delete L.enviandoJust[id];
        if (btn && btn.isConnected) btn.disabled = false;
      });
  }

  /* ── El jefe: caja de licencias en Asistencia ────────────────────────── */

  function poblarPersonas(personas) {
    var sel = UI.id('licPersona');
    if (!sel) return;
    var previo = sel.value;
    var formAbierto = !UI.id('licForm').classList.contains('oculto');
    sel.innerHTML = (personas || []).map(function (p) {
      return '<option value="' + UI.esc(p.email) + '">' + UI.esc(p.nombre) + '</option>';
    }).join('');
    if (formAbierto && previo && (personas || []).some(function (p) { return p.email === previo; })) {
      sel.value = previo;
    }
  }

  function pintarListaEquipo() {
    var cont = UI.id('licLista');
    if (!cont) return;
    var lista = L.licencias || [];
    if (!lista.length) {
      cont.innerHTML = '<p class="lic-vacio">No hay licencias registradas para su equipo.</p>';
      return;
    }
    cont.innerHTML = lista.map(function (l) {
      var idEsc = UI.esc(l.id);
      var conf = L.confirmarAnular === l.id;
      var acc = '';
      if (l.comprobante) {
        acc += '<button type="button" class="btn lic-btn-sm" data-lic-ver="' + idEsc + '">' +
          '<span class="material-symbols-rounded">visibility</span> Ver comprobante</button>';
      }
      if (l.puedeAnular) {
        if (conf) {
          acc += '<span class="lic-confirmar-anular">' +
            '<span class="lic-conf-txt">¿Anular?</span>' +
            '<button type="button" class="btn btn-peligro lic-btn-sm" data-lic-anular-si="' + idEsc + '">Sí, anular</button>' +
            '<button type="button" class="btn lic-btn-sm" data-lic-anular-no="' + idEsc + '">No</button>' +
          '</span>';
        } else {
          acc += '<button type="button" class="btn btn-peligro lic-btn-sm" data-lic-anular="' + idEsc + '">' +
            '<span class="material-symbols-rounded">delete</span> Anular</button>';
        }
      }
      return '<div class="lic-fila" data-lic-fila="' + idEsc + '">' +
        '<div class="lic-fila-info">' +
          '<div class="lic-fila-cab">' +
            '<span class="lic-fila-nom">' + UI.esc(l.nombre) + '</span>' +
            (l.justificada
              ? '<span class="chip chip-verde"><span class="material-symbols-rounded">check_circle</span> Justificada</span>'
              : '<span class="chip chip-ambar">Sin justificar</span>') +
          '</div>' +
          '<div class="lic-fila-rango">' + UI.esc(rangoFechas(l.desde, l.hasta)) + ' · ' + UI.esc(turnoTxt(l.turno)) + '</div>' +
          (l.justificada && l.motivo ? '<div class="lic-fila-motivo"><strong>Motivo:</strong> ' + UI.esc(l.motivo) + '</div>' : '') +
        '</div>' +
        (acc ? '<div class="lic-fila-acc">' + acc + '</div>' : '') +
      '</div>';
    }).join('');
  }

  function aplicarEquipo(r) {
    var caja = UI.id('licCaja');
    if (!caja) return;
    if (!r || !r.ok || !r.personas || !r.personas.length) {
      L.personas = [];
      L.licencias = [];
      UI.mostrar(caja, false);
      UI.mostrar(UI.id('licForm'), false);
      var listaEl = UI.id('licLista');
      if (listaEl) listaEl.innerHTML = '';
      return;
    }
    L.hoy = r.hoy || '';
    L.personas = r.personas;
    L.licencias = r.licencias || [];
    if (L.confirmarAnular && !L.licencias.some(function (x) { return x.id === L.confirmarAnular && x.puedeAnular; })) {
      L.confirmarAnular = null;
    }
    poblarPersonas(L.personas);
    pintarListaEquipo();
    UI.mostrar(caja, true);
  }

  function cargarEquipo() {
    if (!Sesion.token) return;
    var gen = L.gen;
    API.get({ accion: 'licenciasEquipo', token: Sesion.token })
      .then(function (r) {
        if (!Sesion.token || L.gen !== gen) return;
        aplicarEquipo(r);
      })
      .catch(function () {
        if (!Sesion.token || L.gen !== gen) return;
      });
  }

  function abrirForm() {
    var form = UI.id('licForm');
    if (!form) return;
    var estabaOculto = form.classList.contains('oculto');
    poblarPersonas(L.personas);
    if (estabaOculto) {
      if (L.hoy) {
        UI.id('licDesde').value = L.hoy;
        UI.id('licHasta').value = L.hoy;
      }
      UI.id('licTurno').value = 'DIA';
      ponerError(form.querySelector('[data-lic-error]'), '');
    }
    UI.mostrar(form, true);
    var sel = UI.id('licPersona');
    if (sel) sel.focus();
  }

  function cerrarForm() {
    var form = UI.id('licForm');
    if (!form) return;
    ponerError(form.querySelector('[data-lic-error]'), '');
    UI.mostrar(form, false);
  }

  function guardarLicencia(ev) {
    if (ev) ev.preventDefault();
    if (L.guardando || !Sesion.token) return;
    var form = UI.id('licForm');
    var errEl = form.querySelector('[data-lic-error]');
    var btn = form.querySelector('button[data-lic-guardar]');
    var email = UI.id('licPersona').value;
    var desde = UI.id('licDesde').value;
    var hasta = UI.id('licHasta').value;
    var turno = UI.id('licTurno').value;
    ponerError(errEl, '');

    L.guardando = true;
    if (btn) btn.disabled = true;
    var gen = L.gen;
    API.post({
      accion: 'licenciaMarcar',
      token: Sesion.token,
      email: email,
      desde: desde,
      hasta: hasta,
      turno: turno
    }).then(function (r) {
      if (!Sesion.token || L.gen !== gen) return;
      if (!r || !r.ok) {
        ponerError(errEl, (r && r.message) || 'No se pudo guardar la licencia.');
        return;
      }
      UI.toast('Licencia marcada.', 'ok');
      cerrarForm();
      aplicarEquipo(r);
      var fv = UI.id('verifFecha') && UI.id('verifFecha').value;
      if (fv && desde <= fv && (!hasta || hasta >= fv)) Asistencia.cargarVerif(true);
    }).catch(function (e) {
      if (!Sesion.token || L.gen !== gen) return;
      ponerError(errEl, (e && e.message) || 'Error de conexión');
    }).then(function () {
      L.guardando = false;
      if (btn) btn.disabled = false;
    });
  }

  function anularLicencia(id, btn) {
    if (!id || L.anulando[id] || !Sesion.token) return;
    L.anulando[id] = true;
    if (btn) btn.disabled = true;
    var gen = L.gen;
    API.post({ accion: 'licenciaAnular', token: Sesion.token, id: id })
      .then(function (r) {
        if (!Sesion.token || L.gen !== gen) return;
        if (!r || !r.ok) {
          UI.toast((r && r.message) || 'No se pudo anular la licencia.', 'error');
          return;
        }
        L.confirmarAnular = null;
        UI.toast('Licencia anulada.', 'ok');
        aplicarEquipo(r);
        Asistencia.cargarVerif(true);
      })
      .catch(function (e) {
        if (!Sesion.token || L.gen !== gen) return;
        UI.toast((e && e.message) || 'Error de conexión', 'error');
      })
      .then(function () {
        delete L.anulando[id];
        if (btn && btn.isConnected) btn.disabled = false;
      });
  }

  /* ── Visor del comprobante (adentro de la página, nunca otra pestaña) ── */

  function liberarVisorUrl() {
    if (!L.visorUrl) return;
    try { URL.revokeObjectURL(L.visorUrl); } catch (e) {}
    L.visorUrl = null;
  }

  function base64ABlob(b64, tipo) {
    var limpio = String(b64 || '').replace(/\s+/g, '');
    var bin = atob(limpio);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: tipo || 'application/octet-stream' });
  }

  function cerrarVisor() {
    L.visorReq++;
    liberarVisorUrl();
    var cuerpo = UI.id('licVisorCuerpo');
    if (cuerpo) cuerpo.innerHTML = '';
    UI.mostrar(UI.id('licVisor'), false);
  }

  function abrirComprobante(id, btn) {
    if (!id || !Sesion.token || L.cargandoVisor) return;
    var visor = UI.id('licVisor');
    var cuerpo = UI.id('licVisorCuerpo');
    var nom = UI.id('licVisorNombre');
    if (!visor || !cuerpo) return;

    L.cargandoVisor = true;
    if (btn) btn.disabled = true;
    var gen = L.gen;
    var req = ++L.visorReq;
    API.get({ accion: 'licenciaComprobante', token: Sesion.token, id: id })
      .then(function (r) {
        if (!Sesion.token || L.gen !== gen || L.visorReq !== req) return;
        if (!r || !r.ok) {
          UI.toast((r && r.message) || 'No se pudo cargar el comprobante.', 'error');
          return;
        }
        var blob;
        try {
          blob = base64ABlob(r.datos, r.tipo);
        } catch (err) {
          UI.toast('No se pudo leer el comprobante.', 'error');
          return;
        }
        liberarVisorUrl();
        L.visorUrl = URL.createObjectURL(blob);
        if (nom) nom.textContent = r.nombre || 'Comprobante';
        if (r.tipo === 'application/pdf') {
          cuerpo.innerHTML = '<iframe class="lic-visor-pdf" src="' + UI.esc(L.visorUrl) + '" title="Comprobante"></iframe>';
        } else {
          cuerpo.innerHTML = '<img class="lic-visor-img" src="' + UI.esc(L.visorUrl) + '" alt="Comprobante">';
        }
        UI.mostrar(visor, true);
      })
      .catch(function (e) {
        if (!Sesion.token || L.gen !== gen || L.visorReq !== req) return;
        UI.toast((e && e.message) || 'Error de conexión', 'error');
      })
      .then(function () {
        L.cargandoVisor = false;
        if (btn && btn.isConnected) btn.disabled = false;
      });
  }

  function conectar() {
    var btnAbrir = UI.$('[data-lic-justificar-abrir]');
    if (btnAbrir) btnAbrir.addEventListener('click', abrirPanel);
    var btnCerrar = UI.id('btnLicPanelCerrar');
    if (btnCerrar) btnCerrar.addEventListener('click', cerrarPanel);
    var panel = UI.id('licPanel');
    if (panel) {
      panel.addEventListener('click', function (ev) {
        if (ev.target === panel) cerrarPanel();
      });
    }
    var cuerpo = UI.id('licPanelCuerpo');
    if (cuerpo) {
      cuerpo.addEventListener('click', function (ev) {
        var bVer = ev.target.closest && ev.target.closest('[data-lic-ver]');
        if (bVer) {
          abrirComprobante(bVer.getAttribute('data-lic-ver'), bVer);
          return;
        }
        var bEnv = ev.target.closest && ev.target.closest('[data-lic-enviar]');
        if (bEnv) {
          var blq = bEnv.closest('[data-lic-pend]');
          if (blq) enviarJustificacion(blq, bEnv);
          return;
        }
      });
    }

    var btnMarcar = UI.$('[data-lic-marcar-abrir]');
    if (btnMarcar) btnMarcar.addEventListener('click', abrirForm);
    var btnCancelar = UI.id('btnLicCancelar');
    if (btnCancelar) btnCancelar.addEventListener('click', cerrarForm);
    var form = UI.id('licForm');
    if (form) form.addEventListener('submit', guardarLicencia);

    var lista = UI.id('licLista');
    if (lista) {
      lista.addEventListener('click', function (ev) {
        var b = ev.target.closest && ev.target.closest('button');
        if (!b) return;
        var id;
        if ((id = b.getAttribute('data-lic-ver'))) {
          abrirComprobante(id, b);
          return;
        }
        if ((id = b.getAttribute('data-lic-anular'))) {
          L.confirmarAnular = id;
          pintarListaEquipo();
          return;
        }
        if (b.getAttribute('data-lic-anular-no')) {
          L.confirmarAnular = null;
          pintarListaEquipo();
          return;
        }
        if ((id = b.getAttribute('data-lic-anular-si'))) {
          anularLicencia(id, b);
          return;
        }
      });
    }

    var btnVisorCerrar = UI.$('[data-lic-visor-cerrar]');
    if (btnVisorCerrar) btnVisorCerrar.addEventListener('click', cerrarVisor);
    var visor = UI.id('licVisor');
    if (visor) {
      visor.addEventListener('click', function (ev) {
        if (ev.target === visor) cerrarVisor();
      });
    }
    document.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape') return;
      if (visor && !visor.classList.contains('oculto')) { cerrarVisor(); return; }
      if (panel && !panel.classList.contains('oculto')) { cerrarPanel(); }
    });
  }

  function limpiar() {
    L.gen++;
    L.cargandoPanel = false;
    L.cargandoVisor = false;
    cerrarVisor();
    L.pendientes = 0;
    L.enviandoJust = {};
    L.hoy = '';
    L.personas = [];
    L.licencias = [];
    L.guardando = false;
    L.confirmarAnular = null;
    L.anulando = {};
    UI.mostrar(UI.id('licAviso'), false);
    UI.mostrar(UI.id('licPanel'), false);
    var cuerpo = UI.id('licPanelCuerpo');
    if (cuerpo) cuerpo.innerHTML = '';
    UI.mostrar(UI.id('licCaja'), false);
    UI.mostrar(UI.id('licForm'), false);
    var form = UI.id('licForm');
    if (form) ponerError(form.querySelector('[data-lic-error]'), '');
    var lista = UI.id('licLista');
    if (lista) lista.innerHTML = '';
    var sel = UI.id('licPersona');
    if (sel) sel.innerHTML = '';
    if (UI.id('licDesde')) UI.id('licDesde').value = '';
    if (UI.id('licHasta')) UI.id('licHasta').value = '';
    if (UI.id('licTurno')) UI.id('licTurno').value = 'DIA';
  }

  return {
    mostrarAviso: mostrarAviso,
    cargarEquipo: cargarEquipo,
    conectar: conectar,
    limpiar: limpiar
  };
})();


/* ══════════════════════════════════════════════════════════════════════════
   Cancion — canción de la mañana (franja en Salas y banco de canciones)
   ══════════════════════════════════════════════════════════════════════════ */
var Cancion = (function () {
  var C = {
    gen: 0,
    estado: null,
    votando: false,
    votoError: '',
    bancoReq: 0,
    items: [],
    max: 0,
    filial: '',
    guardando: false,
    quitando: false
  };

  function puedeReproducir() {
    return !!(Sesion.usuario && Sesion.usuario.puedeSerAnfitrion);
  }

  function ponerBancoMsg(msg) {
    var el = UI.id('cancionBancoMsg');
    if (!el) return;
    el.textContent = msg || '';
    UI.mostrar(el, !!msg);
  }

  function aplicar(cancion, desdeAccion) {
    if (C.votando && !desdeAccion) return;
    if (!cancion || cancion.estado !== 'abierta') C.votoError = '';
    C.estado = cancion || null;
    pintarFranja();
  }

  function pintarFranja() {
    var cont = UI.id('cancionFranja');
    if (!cont) return;
    var c = C.estado;
    if (!c || (c.estado === 'sin_banco' && !c.puedeGestionar)) {
      UI.mostrar(cont, false);
      if (cont.getAttribute('data-firma') !== null || cont.innerHTML) {
        cont.removeAttribute('data-firma');
        cont.innerHTML = '';
      }
      return;
    }

    var rep = puedeReproducir();
    var firma = JSON.stringify([c, C.votoError, C.votando, rep]);
    if (cont.getAttribute('data-firma') === firma) {
      UI.mostrar(cont, true);
      return;
    }

    var btnBanco = c.puedeGestionar
      ? '<button type="button" class="btn lic-btn-sm" data-cancion-banco-abrir>' +
          '<span class="material-symbols-rounded">queue_music</span> Banco de canciones</button>'
      : '';
    var html = '';

    if (c.estado === 'sin_banco') {
      var notaSin = c.enBanco === 1
        ? 'Hay 1 canción en el banco. Agregue al menos una más para habilitar la votación de la mañana.'
        : 'Todavía no hay canciones cargadas. Agregue al menos 2 para habilitar la votación de la mañana.';
      html = '<div class="cancion-cab">' +
        '<div class="cancion-cab-izq">' +
          '<span class="cancion-ico"><span class="material-symbols-rounded">music_note</span></span>' +
          '<div class="cancion-cab-txt">' +
            '<h3>Canción de la mañana' + (c.filial ? ' · ' + UI.esc(c.filial) : '') + '</h3>' +
            '<p>' + notaSin + '</p>' +
          '</div>' +
        '</div>' +
        '<div class="cancion-cab-der">' + btnBanco + '</div>' +
      '</div>';
    } else if (c.estado === 'abierta') {
      var destapada = !!c.destapada;
      var tot = Number(c.total || 0);
      var totTxt = tot === 1 ? '1 voto' : tot + ' votos';
      var sub = destapada
        ? 'Resultados parciales · puede cambiar su voto hasta el cierre.'
        : 'Elija una canción para ver cómo va la votación.';
      var opsHtml = (c.opciones || []).map(function (o) {
        var mio = destapada && !!c.miVoto && c.miVoto === o.id;
        var primero = destapada && !!o.primero;
        var pct = destapada && o.pct !== undefined ? Number(o.pct) : null;
        var cls = 'cancion-op' + (mio ? ' es-mia' : '') + (primero ? ' es-primera' : '');
        return '<button type="button" class="' + cls + '" data-cancion-opcion="' + UI.esc(o.id) + '"' +
          (mio ? ' data-cancion-mio="1"' : '') +
          (primero ? ' data-cancion-primero="1"' : '') +
          (C.votando ? ' disabled' : '') + '>' +
          (destapada && pct !== null ? '<span class="cancion-op-barra" style="width:' + pct + '%"></span>' : '') +
          '<span class="cancion-op-txt">' +
            '<strong class="cancion-op-tit">' + UI.esc(o.titulo) + '</strong>' +
            (o.artista ? '<span class="cancion-op-art">' + UI.esc(o.artista) + '</span>' : '') +
          '</span>' +
          (destapada
            ? '<span class="cancion-op-der">' +
                (pct !== null ? '<span class="cancion-op-pct" data-cancion-pct>' + pct + ' %</span>' : '') +
                (mio ? '<span class="cancion-op-mio"><span class="material-symbols-rounded">check_circle</span> Su voto</span>' : '') +
              '</span>'
            : '') +
        '</button>';
      }).join('');
      html = '<div class="cancion-cab">' +
        '<div class="cancion-cab-izq">' +
          '<span class="cancion-ico"><span class="material-symbols-rounded">music_note</span></span>' +
          '<div class="cancion-cab-txt">' +
            '<h3>' + (destapada ? 'Canción de la mañana' : 'Vote para destapar') + '</h3>' +
            '<p>' + sub + '</p>' +
          '</div>' +
        '</div>' +
        '<div class="cancion-cab-der">' +
          '<div class="cancion-meta">' +
            '<span class="cancion-meta-item" data-cancion-total><span class="material-symbols-rounded">how_to_reg</span> ' + UI.esc(totTxt) + '</span>' +
            (c.cierra ? '<span class="cancion-meta-item" data-cancion-cierra><span class="material-symbols-rounded">schedule</span> Cierra ' + UI.esc(c.cierra) + '</span>' : '') +
          '</div>' +
          btnBanco +
        '</div>' +
      '</div>' +
      (C.votoError
        ? '<div class="aviso aviso-error" role="alert"><span class="material-symbols-rounded">error</span><span>' + UI.esc(C.votoError) + '</span></div>'
        : '') +
      '<div class="cancion-ops">' + opsHtml + '</div>';
    } else if (c.estado === 'cerrada') {
      var g = c.ganadora;
      var bodyHtml = '';
      if (g) {
        var gv = Number(g.votos || 0);
        var gMeta = (g.votos === undefined ? '' : (gv === 1 ? '1 voto' : gv + ' votos')) +
          (g.pct !== undefined ? ' · ' + Number(g.pct) + ' %' : '') +
          (c.cerradaPor ? ' · Cerrada por ' + UI.esc(c.cerradaPor) : '');
        var btnRep = (rep && g.url)
          ? '<a class="btn btn-primario cancion-reproducir" data-cancion-reproducir href="' + UI.esc(g.url) + '" target="_blank" rel="noopener noreferrer">' +
              '<span class="material-symbols-rounded">play_arrow</span> Reproducir</a>'
          : '';
        bodyHtml = '<div class="cancion-ganadora" data-cancion-ganadora>' +
          '<div class="cancion-gan-info">' +
            '<span class="material-symbols-rounded">emoji_events</span>' +
            '<div class="cancion-gan-txt">' +
              '<div class="cancion-gan-tit">' + UI.esc(g.titulo) + '</div>' +
              (g.artista ? '<div class="cancion-gan-art">' + UI.esc(g.artista) + '</div>' : '') +
              '<div class="cancion-gan-meta">' + gMeta + '</div>' +
            '</div>' +
          '</div>' +
          btnRep +
        '</div>';
      } else {
        bodyHtml = '<div class="cancion-ganadora" data-cancion-ganadora>' +
          '<div class="cancion-gan-info">' +
            '<span class="material-symbols-rounded">music_note</span>' +
            '<div class="cancion-gan-txt">' +
              '<div class="cancion-gan-tit">Hoy nadie votó</div>' +
              '<div class="cancion-gan-meta">La votación cerró sin votos registrados.</div>' +
            '</div>' +
          '</div>' +
        '</div>';
      }
      html = '<div class="cancion-cab">' +
        '<div class="cancion-cab-izq">' +
          '<span class="cancion-ico"><span class="material-symbols-rounded">music_note</span></span>' +
          '<div class="cancion-cab-txt">' +
            '<h3>Canción de la mañana</h3>' +
            '<p>Votación cerrada.</p>' +
          '</div>' +
        '</div>' +
        '<div class="cancion-cab-der">' +
          '<span class="chip chip-ambar">Cerrada</span>' +
          btnBanco +
        '</div>' +
      '</div>' +
      bodyHtml;
    }

    cont.setAttribute('data-firma', firma);
    cont.innerHTML = html;
    UI.mostrar(cont, true);
  }

  function votar(cancionId) {
    if (!cancionId || C.votando || !Sesion.token) return;
    C.votando = true;
    C.votoError = '';
    var franja = UI.id('cancionFranja');
    if (franja) {
      Array.prototype.forEach.call(franja.querySelectorAll('[data-cancion-opcion]'), function (b) {
        b.disabled = true;
      });
    }
    var tok = Sesion.token;
    var gen = C.gen;
    API.post({ accion: 'cancionVotar', token: tok, cancionId: cancionId })
      .then(function (r) {
        if (!Sesion.mismaPersona(tok) || C.gen !== gen) return;
        if (!r || !r.ok) {
          C.votoError = (r && r.message) || 'No se pudo registrar el voto.';
          return;
        }
        C.votoError = '';
        if (r.cancion) C.estado = r.cancion;
      })
      .catch(function (e) {
        if (!Sesion.mismaPersona(tok) || C.gen !== gen) return;
        C.votoError = (e && e.message) || 'Error de conexión';
      })
      .then(function () {
        if (C.gen !== gen) return;
        C.votando = false;
        if (Sesion.mismaPersona(tok)) pintarFranja();
      });
  }

  /* ── Banco de canciones ────────────────────────────────────────────── */

  function aplicarBanco(r) {
    C.items = (r && r.canciones) || [];
    C.max = (r && r.max) || 0;
    C.filial = (r && r.filial) || '';
    var tit = UI.id('cancionBancoTitTxt');
    if (tit) tit.textContent = C.filial ? 'Banco de canciones · ' + C.filial : 'Banco de canciones';
    pintarBanco();
  }

  function pintarBanco() {
    var lista = UI.id('cancionBancoLista');
    if (!lista) return;
    if (!C.items.length) {
      lista.innerHTML = '<p class="lic-vacio">Todavía no hay canciones en el banco de esta filial.</p>';
      return;
    }
    var resumen = '<div class="cancion-banco-resumen">' +
      C.items.length + (C.items.length === 1 ? ' canción' : ' canciones') +
      (C.max ? ' de ' + C.max : '') + '</div>';
    lista.innerHTML = resumen + C.items.map(function (it) {
      var idEsc = UI.esc(it.id);
      var ori = it.origen === 'drive' ? 'Google Drive' : 'YouTube';
      var sub = [];
      if (it.artista) sub.push(UI.esc(it.artista));
      if (it.propuestaNombre) sub.push('Propuesta por ' + UI.esc(it.propuestaNombre));
      return '<div class="cancion-item" data-cancion-item="' + idEsc + '">' +
        '<div class="cancion-item-info">' +
          '<div class="cancion-item-cab">' +
            '<span class="cancion-item-tit">' + UI.esc(it.titulo) + '</span>' +
            '<span class="chip">' + ori + '</span>' +
          '</div>' +
          (sub.length ? '<div class="cancion-item-sub">' + sub.join(' · ') + '</div>' : '') +
        '</div>' +
        (it.puedeQuitar
          ? '<div class="cancion-item-acc"><button type="button" class="btn btn-peligro lic-btn-sm" data-cancion-quitar="' + idEsc + '">' +
              '<span class="material-symbols-rounded">delete</span> Quitar</button></div>'
          : '') +
      '</div>';
    }).join('');
  }

  function abrirBanco() {
    if (!Sesion.token) return;
    var modal = UI.id('cancionBanco');
    var lista = UI.id('cancionBancoLista');
    if (!modal || !lista) return;
    ponerBancoMsg('');
    lista.innerHTML = '<p class="lic-vacio">Cargando canciones…</p>';
    UI.mostrar(modal, true);
    var tok = Sesion.token;
    var gen = C.gen;
    var req = ++C.bancoReq;
    API.get({ accion: 'cancionBanco', token: tok })
      .then(function (r) {
        if (!Sesion.mismaPersona(tok) || C.gen !== gen || C.bancoReq !== req) return;
        if (!r || !r.ok) {
          lista.innerHTML = '';
          ponerBancoMsg((r && r.message) || 'No se pudo cargar el banco de canciones.');
          return;
        }
        aplicarBanco(r);
      })
      .catch(function (e) {
        if (!Sesion.mismaPersona(tok) || C.gen !== gen || C.bancoReq !== req) return;
        lista.innerHTML = '';
        ponerBancoMsg((e && e.message) || 'Error de conexión');
      });
  }

  function cerrarBanco() {
    C.bancoReq++;
    UI.confirmarCerrar(UI.id('cancionBancoLista'));
    UI.mostrar(UI.id('cancionBanco'), false);
  }

  function guardarCancion(ev) {
    if (ev) ev.preventDefault();
    if (C.guardando || !Sesion.token) return;
    ponerBancoMsg('');
    C.guardando = true;
    var btn = UI.id('cancionGuardar');
    if (btn) btn.disabled = true;
    var tok = Sesion.token;
    var gen = C.gen;
    API.post({
      accion: 'cancionGuardar',
      token: tok,
      titulo: UI.id('cancionTitulo').value,
      artista: UI.id('cancionArtista').value,
      url: UI.id('cancionUrl').value
    }).then(function (r) {
      if (!Sesion.mismaPersona(tok) || C.gen !== gen) return;
      if (!r || !r.ok) {
        ponerBancoMsg((r && r.message) || 'No se pudo guardar la canción.');
        return;
      }
      UI.id('cancionTitulo').value = '';
      UI.id('cancionArtista').value = '';
      UI.id('cancionUrl').value = '';
      aplicarBanco(r);
      UI.toast('Canción guardada en el banco.', 'ok');
    }).catch(function (e) {
      if (!Sesion.mismaPersona(tok) || C.gen !== gen) return;
      ponerBancoMsg((e && e.message) || 'Error de conexión');
    }).then(function () {
      if (C.gen !== gen) return;
      C.guardando = false;
      var b = UI.id('cancionGuardar');
      if (b) b.disabled = false;
    });
  }

  function preguntarQuitar(id, btn) {
    if (!id || C.quitando || !Sesion.token) return;
    UI.confirmarCerrar(UI.id('cancionBancoLista'));
    var it = C.items.filter(function (x) { return x.id === id; })[0];
    UI.confirmarAlLado(btn, {
      pregunta: '¿Quitar «' + (it ? it.titulo : 'esta canción') + '» del banco?',
      siHtml: '<span class="material-symbols-rounded">delete</span> Sí, quitar',
      claseSi: 'btn btn-peligro lic-btn-sm',
      idSi: 'cancionQuitarSi',
      idNo: 'cancionQuitarNo'
    }, function (btnSi, cerrar) {
      quitarCancion(id, btnSi, cerrar);
    });
  }

  function quitarCancion(id, btnSi, cerrar) {
    if (!id || C.quitando || !Sesion.token) return;
    C.quitando = true;
    if (btnSi) btnSi.disabled = true;
    var btnNo = UI.id('cancionQuitarNo');
    if (btnNo) btnNo.disabled = true;
    var tok = Sesion.token;
    var gen = C.gen;
    API.post({ accion: 'cancionQuitar', token: tok, id: id })
      .then(function (r) {
        if (!Sesion.mismaPersona(tok) || C.gen !== gen) return;
        if (!r || !r.ok) {
          ponerBancoMsg((r && r.message) || 'No se pudo quitar la canción.');
          if (cerrar) cerrar();
          return;
        }
        ponerBancoMsg('');
        aplicarBanco(r);
        UI.toast('Canción quitada del banco.', 'ok');
      })
      .catch(function (e) {
        if (!Sesion.mismaPersona(tok) || C.gen !== gen) return;
        ponerBancoMsg((e && e.message) || 'Error de conexión');
        if (cerrar) cerrar();
      })
      .then(function () {
        if (C.gen !== gen) return;
        C.quitando = false;
      });
  }

  function conectar() {
    var franja = UI.id('cancionFranja');
    if (franja) {
      franja.addEventListener('click', function (ev) {
        var bAbrir = ev.target.closest && ev.target.closest('[data-cancion-banco-abrir]');
        if (bAbrir) { abrirBanco(); return; }
        var bOp = ev.target.closest && ev.target.closest('[data-cancion-opcion]');
        if (bOp) { votar(bOp.getAttribute('data-cancion-opcion')); }
      });
    }
    var modal = UI.id('cancionBanco');
    if (modal) {
      modal.addEventListener('click', function (ev) {
        if (ev.target === modal) { cerrarBanco(); return; }
        var bCerrar = ev.target.closest && ev.target.closest('[data-cancion-banco-cerrar]');
        if (bCerrar) { cerrarBanco(); }
      });
    }
    var form = UI.id('cancionForm');
    if (form) form.addEventListener('submit', guardarCancion);
    var lista = UI.id('cancionBancoLista');
    if (lista) {
      lista.addEventListener('click', function (ev) {
        var bQ = ev.target.closest && ev.target.closest('[data-cancion-quitar]');
        if (bQ) preguntarQuitar(bQ.getAttribute('data-cancion-quitar'), bQ);
      });
    }
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && modal && !modal.classList.contains('oculto')) cerrarBanco();
    });
  }

  function limpiar() {
    C.gen++;
    C.bancoReq++;
    C.estado = null;
    C.votando = false;
    C.votoError = '';
    C.items = [];
    C.max = 0;
    C.filial = '';
    C.guardando = false;
    C.quitando = false;
    var franja = UI.id('cancionFranja');
    if (franja) {
      UI.mostrar(franja, false);
      franja.removeAttribute('data-firma');
      franja.innerHTML = '';
    }
    UI.mostrar(UI.id('cancionBanco'), false);
    var lista = UI.id('cancionBancoLista');
    if (lista) lista.innerHTML = '';
    ponerBancoMsg('');
    var tit = UI.id('cancionBancoTitTxt');
    if (tit) tit.textContent = 'Banco de canciones';
    ['cancionTitulo', 'cancionArtista', 'cancionUrl'].forEach(function (id) {
      var el = UI.id(id);
      if (el) el.value = '';
    });
    var btnG = UI.id('cancionGuardar');
    if (btnG) btnG.disabled = false;
  }

  return {
    aplicar: aplicar,
    conectar: conectar,
    limpiar: limpiar
  };
})();


/* ══════════════════════════════════════════════════════════════════════════
   Calendario — feriados: franja y aviso en Salas, calendario en Reuniones
   ══════════════════════════════════════════════════════════════════════════ */
var Calendario = (function () {
  var DIAS_SEM = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

  var C = {
    gen: 0,
    req: 0,
    datos: null,
    guardando: false,
    guardandoReu: false,
    confirmarAnular: null,
    anulando: {},
    decidiendo: {},
    cambiandoDepto: {}
  };

  /** «yyyy-MM-dd» → «Jue 10/12» sin pasar por Date(iso) en UTC. Con el año si no es el de
   *  hoy (el del servidor): las propuestas abarcan más de un año y «Vie 25/12 Navidad»
   *  confirmada al lado de «Sáb 25/12 Navidad» propuesta se leía como un duplicado. */
  function fechaLegible(ymd) {
    var p = String(ymd || '').split('-');
    if (p.length !== 3) return String(ymd || '');
    var a = parseInt(p[0], 10), m = parseInt(p[1], 10), d = parseInt(p[2], 10);
    if (!a || !m || !d) return String(ymd || '');
    var dt = new Date(a, m - 1, d, 12);
    var sem = isNaN(dt.getTime()) ? '' : (DIAS_SEM[dt.getDay()] + ' ');
    var hoyA = C.datos && C.datos.hoy ? String(C.datos.hoy).slice(0, 4) : '';
    var anio = hoyA && p[0] !== hoyA ? '/' + p[0] : '';
    return sem + p[2] + '/' + p[1] + anio;
  }

  function turnoTxt(t) {
    return String(t || '').toUpperCase() === 'TARDE'
      ? 'Medio día (desde las 13:00)'
      : 'Día entero';
  }

  function pintarFranja(feriados) {
    var cont = UI.id('calFranja');
    if (!cont) return;
    var lista = Array.isArray(feriados) ? feriados : [];
    if (!lista.length) {
      UI.mostrar(cont, false);
      cont.innerHTML = '';
      return;
    }
    cont.innerHTML =
      '<div class="cal-franja-cab">' +
        '<span class="cal-franja-ico"><span class="material-symbols-rounded">event_busy</span></span>' +
        '<div class="cal-franja-cab-txt">' +
          '<h3>Próximos feriados</h3>' +
          '<p>Un feriado de día entero se trata como domingo; medio día rige desde las 13:00.</p>' +
        '</div>' +
      '</div>' +
      '<div class="cal-franja-lista">' +
        lista.map(function (f) {
          var esTarde = String(f.turno || '').toUpperCase() === 'TARDE';
          return '<div class="cal-franja-it" data-cal-feriado="' + UI.esc(f.fecha) + '">' +
            '<div class="cal-franja-izq">' +
              '<span class="cal-fecha-tag">' + UI.esc(fechaLegible(f.fecha)) + '</span>' +
              '<span class="cal-franja-nom">' + UI.esc(f.nombre) + '</span>' +
            '</div>' +
            '<span class="chip ' + (esTarde ? 'chip-ambar' : 'chip-azul') + '">' + UI.esc(turnoTxt(f.turno)) + '</span>' +
          '</div>';
        }).join('') +
      '</div>';
    UI.mostrar(cont, true);
  }

  function pintarPropAviso(n) {
    var aviso = UI.id('calPropAviso');
    var txt = UI.id('calPropAvisoTxt');
    if (!aviso || !txt) return;
    var cant = typeof n === 'number' && n > 0 ? n : 0;
    if (!cant) {
      UI.mostrar(aviso, false);
      txt.innerHTML = '';
      return;
    }
    txt.innerHTML =
      '<strong>' + (cant === 1
        ? 'Hay 1 feriado de la lista oficial sin confirmar en los próximos 7 días'
        : 'Hay ' + cant + ' feriados de la lista oficial sin confirmar en los próximos 7 días') + '</strong>' +
      '<p>Revise y confirme o descarte las propuestas en el calendario de Reuniones.</p>';
    UI.mostrar(aviso, true);
  }

  function aplicarAlEntrar(feriados, propuestasPronto) {
    pintarFranja(feriados);
    pintarPropAviso(propuestasPronto);
  }

  /* ── El calendario en Reuniones ────────────────────────────────────── */

  function nombreFilial(valor) {
    if (!valor) return 'Todas las filiales';
    var fs = (C.datos && C.datos.filiales) || [];
    for (var i = 0; i < fs.length; i++) {
      if (fs[i].valor === valor) return fs[i].nombre || valor;
    }
    return valor;
  }

  function ponerErrorForm(msg) {
    var form = UI.id('calForm');
    if (!form) return;
    var el = form.querySelector('[data-cal-error]');
    if (!el) return;
    el.textContent = msg || '';
    UI.mostrar(el, !!msg);
  }

  function ponerErrorCarga(msg) {
    var wrap = UI.id('calErrorCargaWrap');
    if (!wrap) return;
    if (!msg) {
      wrap.innerHTML = '';
      return;
    }
    wrap.innerHTML =
      '<div class="aviso aviso-error" data-cal-error-carga role="alert">' +
        '<span class="material-symbols-rounded">error</span>' +
        '<span>' + UI.esc(msg) + '</span>' +
      '</div>';
  }

  function pintarCitas(citas) {
    var wrap = UI.id('calCitasWrap');
    if (!wrap) return;
    if (citas === null || citas === undefined) {
      wrap.innerHTML =
        '<div class="aviso aviso-error" data-cal-citas role="status">' +
          '<span class="material-symbols-rounded">warning</span>' +
          '<span>No se pudieron contar las citas de ese día.</span>' +
        '</div>';
      return;
    }
    var total = Number(citas.total || 0);
    if (!total) {
      wrap.innerHTML =
        '<div class="aviso aviso-ok" data-cal-citas role="status">' +
          '<span class="material-symbols-rounded">check_circle</span>' +
          '<span>No hay citas agendadas ese día.</span>' +
        '</div>';
      return;
    }
    var det = (citas.porEjecutivo || []).map(function (x) {
      return x.ejecutivo + ' (' + x.n + ')';
    }).join(', ');
    var txt = (total === 1
      ? 'Hay 1 cita agendada ese día' + (det ? ': ' + det : '') + '. Se avisa, no se toca.'
      : 'Hay ' + total + ' citas agendadas ese día' + (det ? ': ' + det : '') + '. Se avisan, no se tocan.');
    wrap.innerHTML =
      '<div class="aviso aviso-info" data-cal-citas role="status">' +
        '<span class="material-symbols-rounded">info</span>' +
        '<span>' + UI.esc(txt) + '</span>' +
      '</div>';
  }

  function poblarFilialesForm() {
    var sel = UI.id('calFilial');
    if (!sel || !C.datos) return;
    var form = UI.id('calForm');
    var formAbierto = form && !form.classList.contains('oculto');
    var previo = sel.value;
    var ops = [];
    if (C.datos.puedeTodas) {
      ops.push({ valor: '', nombre: 'Todas las filiales' });
    }
    (C.datos.filiales || []).forEach(function (f) {
      ops.push({ valor: f.valor, nombre: f.nombre || f.valor });
    });
    sel.innerHTML = ops.map(function (o) {
      return '<option value="' + UI.esc(o.valor) + '">' + UI.esc(o.nombre) + '</option>';
    }).join('');
    if (formAbierto && ops.some(function (o) { return o.valor === previo; })) {
      sel.value = previo;
    }
  }

  function pintarLista() {
    var wrap = UI.id('calListaWrap');
    if (!wrap || !C.datos) return;
    var hoy = C.datos.hoy || '';
    var lista = (C.datos.excepciones || []).filter(function (x) {
      return x.tipo === 'FERIADO' && x.estado === 'confirmada' && (!hoy || x.fecha >= hoy);
    });
    var html = '<h4 class="cal-sec-tit">Feriados confirmados</h4>';
    if (!lista.length) {
      wrap.innerHTML = html + '<p class="cal-vacio">No hay feriados confirmados de hoy en adelante.</p>';
      return;
    }
    html += '<div class="cal-lista">' + lista.map(function (x) {
      var idEsc = UI.esc(x.id);
      var esTarde = String(x.turno || '').toUpperCase() === 'TARDE';
      var acc = '';
      if (x.anulable) {
        if (C.confirmarAnular === x.id) {
          var dis = C.anulando[x.id] ? ' disabled' : '';
          acc = '<span class="cal-confirmar-anular">' +
            '<span class="cal-conf-txt">¿Anular?</span>' +
            '<button type="button" class="btn btn-peligro lic-btn-sm" data-cal-anular-si="' + idEsc + '"' + dis + '>Sí, anular</button>' +
            '<button type="button" class="btn lic-btn-sm" data-cal-anular-no="' + idEsc + '"' + dis + '>Cancelar</button>' +
          '</span>';
        } else {
          acc = '<button type="button" class="btn btn-peligro lic-btn-sm" data-cal-anular="' + idEsc + '">' +
            '<span class="material-symbols-rounded">delete</span> Anular</button>';
        }
      }
      return '<div class="cal-fila" data-cal-fila="' + idEsc + '">' +
        '<div class="cal-fila-info">' +
          '<div class="cal-fila-cab">' +
            '<span class="cal-fecha-tag">' + UI.esc(fechaLegible(x.fecha)) + '</span>' +
            '<span class="cal-fila-nom">' + UI.esc(x.nombre) + '</span>' +
          '</div>' +
          '<div class="cal-fila-meta">' +
            '<span class="chip ' + (esTarde ? 'chip-ambar' : 'chip-azul') + '">' + UI.esc(turnoTxt(x.turno)) + '</span>' +
            '<span>' + UI.esc(nombreFilial(x.filial)) + '</span>' +
          '</div>' +
        '</div>' +
        (acc ? '<div class="cal-fila-acc">' + acc + '</div>' : '') +
      '</div>';
    }).join('') + '</div>';
    wrap.innerHTML = html;
  }

  function pintarPropuestas() {
    var wrap = UI.id('calPropsWrap');
    if (!wrap || !C.datos) return;
    var props = C.datos.propuestas || [];
    var html = '<h4 class="cal-sec-tit">Propuestas de la lista oficial</h4>';
    if (!props.length) {
      wrap.innerHTML = html + '<p class="cal-vacio">No hay feriados oficiales pendientes de confirmar.</p>';
      return;
    }
    html += '<div class="cal-lista">' + props.map(function (p) {
      var fil = p.filial || '';
      var llave = p.clave + '§' + fil;
      var dis = C.decidiendo[llave] ? ' disabled' : '';
      return '<div class="cal-fila cal-prop" data-cal-prop data-clave="' + UI.esc(p.clave) + '" data-filial="' + UI.esc(fil) + '">' +
        '<div class="cal-fila-info">' +
          '<div class="cal-fila-cab">' +
            '<span class="cal-fecha-tag">' + UI.esc(fechaLegible(p.fecha)) + '</span>' +
            '<span class="cal-fila-nom">' + UI.esc(p.nombre) + '</span>' +
          '</div>' +
          '<div class="cal-fila-meta">' +
            '<span>' + UI.esc(nombreFilial(fil)) + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="cal-fila-acc">' +
          '<button type="button" class="btn btn-verde lic-btn-sm" data-cal-confirmar' + dis + '>' +
            '<span class="material-symbols-rounded">check_circle</span> Confirmar</button>' +
          '<button type="button" class="btn lic-btn-sm" data-cal-descartar' + dis + '>' +
            '<span class="material-symbols-rounded">cancel</span> Descartar</button>' +
        '</div>' +
      '</div>';
    }).join('') + '</div>';
    wrap.innerHTML = html;
  }

  function pintarDeptos() {
    var wrap = UI.id('calDeptosWrap');
    if (!wrap || !C.datos) return;
    var filiales = C.datos.filiales || [];
    var deptos = C.datos.departamentos || [];
    if (!filiales.length) {
      wrap.innerHTML = '';
      return;
    }
    wrap.innerHTML =
      '<h4 class="cal-sec-tit">Departamento de cada filial</h4>' +
      '<p class="cal-ayuda">El departamento define qué feriados departamentales se proponen para cada filial.</p>' +
      '<div class="cal-deptos-grid">' +
        filiales.map(function (f, i) {
          var selId = 'calDepto-' + i;
          var actual = f.departamento || '';
          var dis = C.cambiandoDepto[f.valor] ? ' disabled' : '';
          var ops = '<option value=""' + (!actual ? ' selected' : '') + '>Sin departamento</option>' +
            deptos.map(function (d) {
              return '<option value="' + UI.esc(d.valor) + '"' + (d.valor === actual ? ' selected' : '') + '>' +
                UI.esc(d.nombre) + '</option>';
            }).join('');
          return '<div class="cal-depto-item">' +
            '<label for="' + selId + '"><span class="material-symbols-rounded">location_on</span> ' + UI.esc(f.nombre || f.valor) + '</label>' +
            '<select id="' + selId + '" data-cal-depto="' + UI.esc(f.valor) + '"' + dis + '>' + ops + '</select>' +
          '</div>';
        }).join('') +
      '</div>';
  }

  /* ── Cambios de reuniones de un día (dic 2026) ──────────────────────── */

  function reunionPorId(id) {
    var reus = (C.datos && C.datos.reuniones) || [];
    var bus = String(id || '').toLowerCase();
    for (var i = 0; i < reus.length; i++) {
      if (String(reus[i].id || '').toLowerCase() === bus) return reus[i];
    }
    return null;
  }

  function nombreReunion(x) {
    var r = reunionPorId(x && x.reunion);
    return (r && r.nombre) || (x && (x.reunion || x.nombre)) || '';
  }

  function ponerErrorReuForm(msg) {
    var form = UI.id('calReuForm');
    if (!form) return;
    var el = form.querySelector('[data-cal-reu-error]');
    if (!el) return;
    el.textContent = msg || '';
    UI.mostrar(el, !!msg);
  }

  function ajustarCamposReuTipo() {
    var tipo = UI.id('calReuTipo') ? UI.id('calReuTipo').value : 'cancelada';
    var conHora = tipo === 'movida' || tipo === 'extra';
    UI.mostrar(UI.id('calReuHoraCampo'), conHora);
    UI.mostrar(UI.id('calReuDurCampo'), conHora);
    var lbl = UI.$('#calReuHoraCampo label');
    if (lbl) lbl.textContent = tipo === 'extra' ? 'Hora de la extra' : 'Hora nueva';
    var dur = UI.id('calReuDuracion');
    if (conHora && dur && !String(dur.value || '').trim()) aplicarDuracionReunion();
  }

  function aplicarDuracionReunion() {
    var sel = UI.id('calReuReunion');
    var dur = UI.id('calReuDuracion');
    if (!sel || !dur) return;
    var r = reunionPorId(sel.value);
    dur.value = (r && r.duracion !== undefined && r.duracion !== null && r.duracion !== '')
      ? String(r.duracion) : '';
  }

  function poblarReunionesForm() {
    var sel = UI.id('calReuReunion');
    if (!sel || !C.datos) return;
    var form = UI.id('calReuForm');
    var formAbierto = form && !form.classList.contains('oculto');
    var previo = sel.value;
    var reus = Array.isArray(C.datos.reuniones) ? C.datos.reuniones : [];
    sel.innerHTML = reus.map(function (r) {
      var etq = (r.nombre || r.id) + (r.hora ? ' (' + r.hora + ')' : '');
      return '<option value="' + UI.esc(r.id) + '">' + UI.esc(etq) + '</option>';
    }).join('');
    if (formAbierto && reus.some(function (r) { return r.id === previo; })) {
      sel.value = previo;
    } else if (reus.length) {
      sel.value = reus[0].id;
      aplicarDuracionReunion();
    }
  }

  function pintarCambiosReunion() {
    var avisoWrap = UI.id('calReuAvisoWrap');
    var listaWrap = UI.id('calReuListaWrap');
    var btnAbrir = UI.$('#calCaja [data-cal-reu-abrir]');
    if (!avisoWrap || !listaWrap || !C.datos) return;

    var ilegibles = !!C.datos.reunionesIlegibles;
    var reus = Array.isArray(C.datos.reuniones) ? C.datos.reuniones : [];

    if (ilegibles) {
      avisoWrap.innerHTML =
        '<div class="aviso aviso-error" data-cal-reu-ilegibles role="alert">' +
          '<span class="material-symbols-rounded">warning</span>' +
          '<span>No se pudieron leer las reuniones. Intente recargar en unos segundos.</span>' +
        '</div>';
      UI.mostrar(btnAbrir, false);
      cerrarReuForm(true);
      var selI = UI.id('calReuReunion');
      if (selI) selI.innerHTML = '';
    } else if (!reus.length) {
      avisoWrap.innerHTML =
        '<p class="cal-vacio" data-cal-reu-vacio>No hay reuniones que usted pueda cambiar.</p>';
      UI.mostrar(btnAbrir, false);
      cerrarReuForm(true);
      var selV = UI.id('calReuReunion');
      if (selV) selV.innerHTML = '';
    } else {
      avisoWrap.innerHTML = '';
      UI.mostrar(btnAbrir, true);
      poblarReunionesForm();
    }

    var hoy = C.datos.hoy || '';
    var lista = (C.datos.excepciones || []).filter(function (x) {
      return String(x.tipo || '').indexOf('REUNION_') === 0 &&
        x.estado === 'confirmada' && (!hoy || x.fecha >= hoy);
    });
    if (!lista.length) {
      listaWrap.innerHTML = (!ilegibles && reus.length)
        ? '<p class="cal-vacio">No hay cambios programados de hoy en adelante.</p>'
        : '';
      return;
    }
    listaWrap.innerHTML = '<div class="cal-lista">' + lista.map(function (x) {
      var idEsc = UI.esc(x.id);
      var chipCls = x.tipo === 'REUNION_CANCELADA'
        ? 'chip-rojo'
        : (x.tipo === 'REUNION_MOVIDA' ? 'chip-ambar' : 'chip-azul');
      var desc = x.tipo === 'REUNION_CANCELADA'
        ? 'Cancelada'
        : (x.tipo === 'REUNION_MOVIDA'
            ? 'Movida a las ' + (x.hora || '')
            : 'Extra a las ' + (x.hora || ''));
      var durMeta = (x.tipo !== 'REUNION_CANCELADA' && x.duracion)
        ? '<span>' + UI.esc(String(x.duracion)) + ' min</span>'
        : '';
      var acc = '';
      if (x.anulable) {
        if (C.confirmarAnular === x.id) {
          var dis = C.anulando[x.id] ? ' disabled' : '';
          acc = '<span class="cal-confirmar-anular">' +
            '<span class="cal-conf-txt">¿Anular?</span>' +
            '<button type="button" class="btn btn-peligro lic-btn-sm" data-cal-anular-si="' + idEsc + '"' + dis + '>Sí, anular</button>' +
            '<button type="button" class="btn lic-btn-sm" data-cal-anular-no="' + idEsc + '"' + dis + '>Cancelar</button>' +
          '</span>';
        } else {
          acc = '<button type="button" class="btn btn-peligro lic-btn-sm" data-cal-anular="' + idEsc + '">' +
            '<span class="material-symbols-rounded">delete</span> Anular</button>';
        }
      }
      return '<div class="cal-fila" data-cal-reu-fila="' + idEsc + '">' +
        '<div class="cal-fila-info">' +
          '<div class="cal-fila-cab">' +
            '<span class="cal-fecha-tag">' + UI.esc(fechaLegible(x.fecha)) + '</span>' +
            '<span class="cal-fila-nom">' + UI.esc(nombreReunion(x)) + '</span>' +
          '</div>' +
          '<div class="cal-fila-meta">' +
            '<span class="chip ' + chipCls + '">' + UI.esc(desc) + '</span>' +
            durMeta +
            // La extra que reemplaza a una de ingreso cancelada (31-dic-2026): lo dice el servidor.
            (x.reemplaza === true ? '<span class="cal-reemplaza" data-cal-reemplaza>Reemplaza a la de ingreso: toma asistencia</span>' : '') +
          '</div>' +
        '</div>' +
        (acc ? '<div class="cal-fila-acc">' + acc + '</div>' : '') +
      '</div>';
    }).join('') + '</div>';
  }

  function abrirReuForm() {
    var form = UI.id('calReuForm');
    if (!form || !C.datos || C.datos.reunionesIlegibles) return;
    if (!Array.isArray(C.datos.reuniones) || !C.datos.reuniones.length) return;
    var estabaOculto = form.classList.contains('oculto');
    poblarReunionesForm();
    if (estabaOculto) {
      if (UI.id('calReuFecha')) UI.id('calReuFecha').value = '';
      if (UI.id('calReuTipo')) UI.id('calReuTipo').value = 'cancelada';
      if (UI.id('calReuHora')) UI.id('calReuHora').value = '';
      aplicarDuracionReunion();
      ajustarCamposReuTipo();
      ponerErrorReuForm('');
    }
    UI.mostrar(form, true);
    var sel = UI.id('calReuReunion');
    if (sel) sel.focus();
  }

  function cerrarReuForm(vaciar) {
    var form = UI.id('calReuForm');
    if (!form) return;
    ponerErrorReuForm('');
    if (vaciar) {
      if (UI.id('calReuFecha')) UI.id('calReuFecha').value = '';
      if (UI.id('calReuTipo')) UI.id('calReuTipo').value = 'cancelada';
      if (UI.id('calReuHora')) UI.id('calReuHora').value = '';
      if (UI.id('calReuDuracion')) UI.id('calReuDuracion').value = '';
      ajustarCamposReuTipo();
    }
    UI.mostrar(form, false);
  }

  function guardarCambioReunion(ev) {
    if (ev) ev.preventDefault();
    if (C.guardandoReu || !Sesion.token) return;
    var form = UI.id('calReuForm');
    var btn = form && form.querySelector('button[data-cal-reu-guardar]');
    var reunion = UI.id('calReuReunion') ? UI.id('calReuReunion').value : '';
    var fecha = UI.id('calReuFecha') ? UI.id('calReuFecha').value : '';
    var tipo = UI.id('calReuTipo') ? UI.id('calReuTipo').value : '';
    ponerErrorReuForm('');

    var payload = {
      accion: 'calendarioReunion',
      token: Sesion.token,
      reunion: reunion,
      fecha: fecha,
      tipo: tipo
    };
    if (tipo === 'movida' || tipo === 'extra') {
      payload.hora = UI.id('calReuHora') ? UI.id('calReuHora').value : '';
      var durTxt = UI.id('calReuDuracion') ? String(UI.id('calReuDuracion').value || '').trim() : '';
      if (durTxt !== '') payload.duracion = Number(durTxt);
    }

    C.guardandoReu = true;
    if (btn) btn.disabled = true;
    var tok = Sesion.token;
    var gen = C.gen;
    API.post(payload).then(function (r) {
      if (!Sesion.mismaPersona(tok) || C.gen !== gen) return;
      if (!r || !r.ok) {
        ponerErrorReuForm((r && r.message) || 'No se pudo guardar el cambio.');
        return;
      }
      UI.toast('Cambio guardado.', 'ok');
      if (r.publicado === false) {
        UI.toast('El cambio se guardó, pero no se pudo actualizar la hoja compartida.', 'error', 9000);
      }
      cerrarReuForm(true);
      cargar(true);
    }).catch(function (e) {
      if (!Sesion.mismaPersona(tok) || C.gen !== gen) return;
      ponerErrorReuForm((e && e.message) || 'Error de conexión');
    }).then(function () {
      if (C.gen !== gen) return;
      C.guardandoReu = false;
      if (btn && btn.isConnected) btn.disabled = false;
    });
  }

  function mostrarFalloCarga(msg) {
    var caja = UI.id('calCaja');
    C.datos = null;
    C.confirmarAnular = null;
    ponerErrorCarga(msg);
    UI.mostrar(UI.id('calEstadoCarga'), false);
    UI.mostrar(UI.$('#calCaja [data-cal-nuevo-abrir]'), false);
    UI.mostrar(UI.$('#calCaja [data-cal-reu-abrir]'), false);
    cerrarForm(true);
    cerrarReuForm(true);
    var selReu = UI.id('calReuReunion');
    if (selReu) selReu.innerHTML = '';
    UI.mostrar(UI.id('calContenido'), false);
    ['calListaWrap', 'calPropsWrap', 'calDeptosWrap', 'calReuAvisoWrap', 'calReuListaWrap'].forEach(function (id) {
      var el = UI.id(id);
      if (el) el.innerHTML = '';
    });
    if (caja) caja.setAttribute('data-listo', 'error');
  }

  function aplicarCalendario(r) {
    var caja = UI.id('calCaja');
    if (!r || !r.ok) {
      mostrarFalloCarga((r && r.message) || 'No se pudo leer el calendario.');
      return;
    }
    C.datos = r;
    if (C.confirmarAnular && !(r.excepciones || []).some(function (x) {
      return x.id === C.confirmarAnular && x.estado === 'confirmada' && x.anulable;
    })) {
      C.confirmarAnular = null;
    }
    ponerErrorCarga('');
    UI.mostrar(UI.id('calEstadoCarga'), false);
    UI.mostrar(UI.$('#calCaja [data-cal-nuevo-abrir]'), true);
    UI.mostrar(UI.id('calContenido'), true);
    poblarFilialesForm();
    pintarLista();
    pintarPropuestas();
    pintarDeptos();
    pintarCambiosReunion();
    if (caja) caja.setAttribute('data-listo', '1');
  }

  function cargar(silencioso) {
    if (!Sesion.token) return;
    var caja = UI.id('calCaja');
    if (!silencioso) {
      if (caja) caja.removeAttribute('data-listo');
      ponerErrorCarga('');
      UI.mostrar(UI.$('#calCaja [data-cal-nuevo-abrir]'), false);
      UI.mostrar(UI.$('#calCaja [data-cal-reu-abrir]'), false);
      UI.mostrar(UI.id('calContenido'), false);
      var est = UI.id('calEstadoCarga');
      if (est) {
        est.textContent = 'Cargando calendario…';
        UI.mostrar(est, true);
      }
    }
    var tok = Sesion.token;
    var gen = C.gen;
    var req = ++C.req;
    API.get({ accion: 'calendario', token: tok })
      .then(function (r) {
        if (!Sesion.mismaPersona(tok) || C.gen !== gen || C.req !== req) return;
        aplicarCalendario(r);
      })
      .catch(function (e) {
        if (!Sesion.mismaPersona(tok) || C.gen !== gen || C.req !== req) return;
        mostrarFalloCarga((e && e.message) || 'Error de conexión');
      });
  }

  function abrirForm() {
    var form = UI.id('calForm');
    if (!form || !C.datos) return;
    var estabaOculto = form.classList.contains('oculto');
    poblarFilialesForm();
    if (estabaOculto) {
      if (UI.id('calFecha')) UI.id('calFecha').value = '';
      if (UI.id('calTurno')) UI.id('calTurno').value = 'DIA';
      if (UI.id('calNombre')) UI.id('calNombre').value = '';
      ponerErrorForm('');
    }
    UI.mostrar(form, true);
    var fec = UI.id('calFecha');
    if (fec) fec.focus();
  }

  function cerrarForm(vaciar) {
    var form = UI.id('calForm');
    if (!form) return;
    ponerErrorForm('');
    if (vaciar) {
      if (UI.id('calFecha')) UI.id('calFecha').value = '';
      if (UI.id('calTurno')) UI.id('calTurno').value = 'DIA';
      if (UI.id('calNombre')) UI.id('calNombre').value = '';
    }
    UI.mostrar(form, false);
  }

  function guardarFeriado(ev) {
    if (ev) ev.preventDefault();
    if (C.guardando || !Sesion.token) return;
    var form = UI.id('calForm');
    var btn = form && form.querySelector('button[data-cal-guardar]');
    var fecha = UI.id('calFecha') ? UI.id('calFecha').value : '';
    var turno = UI.id('calTurno') ? UI.id('calTurno').value : '';
    var filial = UI.id('calFilial') ? UI.id('calFilial').value : '';
    var nombre = UI.id('calNombre') ? UI.id('calNombre').value : '';
    ponerErrorForm('');
    var citasWrap = UI.id('calCitasWrap');
    if (citasWrap) citasWrap.innerHTML = '';

    C.guardando = true;
    if (btn) btn.disabled = true;
    var tok = Sesion.token;
    var gen = C.gen;
    API.post({
      accion: 'calendarioGuardar',
      token: tok,
      fecha: fecha,
      turno: turno,
      filial: filial,
      nombre: nombre
    }).then(function (r) {
      if (!Sesion.mismaPersona(tok) || C.gen !== gen) return;
      if (!r || !r.ok) {
        ponerErrorForm((r && r.message) || 'No se pudo guardar el feriado.');
        return;
      }
      pintarCitas(r.citas);
      UI.toast('Feriado guardado.', 'ok');
      if (r.publicado === false) {
        UI.toast('El feriado se guardó, pero no se pudo publicar en la hoja compartida.', 'error', 9000);
      }
      cerrarForm(true);
      cargar(true);
    }).catch(function (e) {
      if (!Sesion.mismaPersona(tok) || C.gen !== gen) return;
      ponerErrorForm((e && e.message) || 'Error de conexión');
    }).then(function () {
      if (C.gen !== gen) return;
      C.guardando = false;
      if (btn && btn.isConnected) btn.disabled = false;
    });
  }

  function decidirPropuesta(fila, confirmar) {
    if (!fila || !Sesion.token) return;
    var clave = fila.getAttribute('data-clave') || '';
    var filial = fila.getAttribute('data-filial') || '';
    var llave = clave + '§' + filial;
    if (!clave || C.decidiendo[llave]) return;

    C.decidiendo[llave] = true;
    if (confirmar) {
      var citasWrap = UI.id('calCitasWrap');
      if (citasWrap) citasWrap.innerHTML = '';
    }
    Array.prototype.forEach.call(fila.querySelectorAll('button'), function (b) { b.disabled = true; });
    var tok = Sesion.token;
    var gen = C.gen;
    API.post({
      accion: confirmar ? 'calendarioConfirmar' : 'calendarioDescartar',
      token: tok,
      clave: clave,
      filial: filial
    }).then(function (r) {
      if (!Sesion.mismaPersona(tok) || C.gen !== gen) return;
      if (!r || !r.ok) {
        UI.toast((r && r.message) || 'No se pudo actualizar la propuesta.', 'error');
        return;
      }
      if (confirmar) {
        pintarCitas(r.citas);
        UI.toast('Feriado confirmado.', 'ok');
        if (r.publicado === false) {
          UI.toast('El feriado se confirmó, pero no se pudo publicar en la hoja compartida.', 'error', 9000);
        }
      } else {
        UI.toast('Propuesta descartada.', 'ok');
      }
      cargar(true);
    }).catch(function (e) {
      if (!Sesion.mismaPersona(tok) || C.gen !== gen) return;
      UI.toast((e && e.message) || 'Error de conexión', 'error');
    }).then(function () {
      if (C.gen !== gen) return;
      delete C.decidiendo[llave];
      if (fila.isConnected) {
        Array.prototype.forEach.call(fila.querySelectorAll('button'), function (b) { b.disabled = false; });
      }
    });
  }

  function anularFeriado(id, btn) {
    if (!id || C.anulando[id] || !Sesion.token) return;
    C.anulando[id] = true;
    var filaReu = btn && btn.closest ? btn.closest('[data-cal-reu-fila]') : null;
    var fila = filaReu || (btn && btn.closest ? btn.closest('[data-cal-fila]') : null);
    var esReu = !!filaReu;
    if (fila) {
      Array.prototype.forEach.call(fila.querySelectorAll('button'), function (b) { b.disabled = true; });
    } else if (btn) {
      btn.disabled = true;
    }
    var tok = Sesion.token;
    var gen = C.gen;
    API.post({ accion: 'calendarioAnular', token: tok, id: id })
      .then(function (r) {
        if (!Sesion.mismaPersona(tok) || C.gen !== gen) return;
        if (!r || !r.ok) {
          UI.toast((r && r.message) || (esReu ? 'No se pudo anular el cambio.' : 'No se pudo anular el feriado.'), 'error');
          return;
        }
        C.confirmarAnular = null;
        UI.toast(esReu ? 'Cambio anulado.' : 'Feriado anulado.', 'ok');
        if (r.publicado === false) {
          UI.toast(esReu
            ? 'El cambio se anuló, pero no se pudo actualizar la hoja compartida.'
            : 'El feriado se anuló, pero no se pudo actualizar la hoja compartida.', 'error', 9000);
        }
        cargar(true);
      })
      .catch(function (e) {
        if (!Sesion.mismaPersona(tok) || C.gen !== gen) return;
        UI.toast((e && e.message) || 'Error de conexión', 'error');
      })
      .then(function () {
        if (C.gen !== gen) return;
        delete C.anulando[id];
        if (fila && fila.isConnected) {
          Array.prototype.forEach.call(fila.querySelectorAll('button'), function (b) { b.disabled = false; });
        } else if (btn && btn.isConnected) {
          btn.disabled = false;
        }
      });
  }

  function cambiarDepto(sel) {
    if (!sel || !Sesion.token) return;
    var filial = sel.getAttribute('data-cal-depto') || '';
    var depto = sel.value || '';
    if (!filial || C.cambiandoDepto[filial]) return;

    var previo = '';
    var fs = (C.datos && C.datos.filiales) || [];
    for (var i = 0; i < fs.length; i++) {
      if (fs[i].valor === filial) { previo = fs[i].departamento || ''; break; }
    }

    C.cambiandoDepto[filial] = true;
    sel.disabled = true;
    var tok = Sesion.token;
    var gen = C.gen;
    API.post({ accion: 'calendarioDepto', token: tok, filial: filial, departamento: depto })
      .then(function (r) {
        if (!Sesion.mismaPersona(tok) || C.gen !== gen) return;
        if (!r || !r.ok) {
          sel.value = previo;
          UI.toast((r && r.message) || 'No se pudo guardar el departamento.', 'error');
          return;
        }
        UI.toast('Departamento actualizado.', 'ok');
        cargar(true);
      })
      .catch(function (e) {
        if (!Sesion.mismaPersona(tok) || C.gen !== gen) return;
        sel.value = previo;
        UI.toast((e && e.message) || 'Error de conexión', 'error');
      })
      .then(function () {
        if (C.gen !== gen) return;
        delete C.cambiandoDepto[filial];
        if (sel.isConnected) sel.disabled = false;
      });
  }

  function activar() {
    cerrarForm(true);
    cerrarReuForm(true);
    C.confirmarAnular = null;
    var citasWrap = UI.id('calCitasWrap');
    if (citasWrap) citasWrap.innerHTML = '';
    cargar(false);
  }

  function conectar() {
    var btnIr = UI.$('#calPropAviso [data-cal-ir]');
    if (btnIr) {
      btnIr.addEventListener('click', function () {
        App.irA('reuniones');
        var caja = UI.id('calCaja');
        if (caja && caja.scrollIntoView) caja.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }

    var btnAbrir = UI.$('#calCaja [data-cal-nuevo-abrir]');
    if (btnAbrir) btnAbrir.addEventListener('click', abrirForm);
    var btnCancelar = UI.id('btnCalCancelar');
    if (btnCancelar) btnCancelar.addEventListener('click', function () { cerrarForm(false); });
    var form = UI.id('calForm');
    if (form) form.addEventListener('submit', guardarFeriado);

    var btnReuAbrir = UI.$('#calCaja [data-cal-reu-abrir]');
    if (btnReuAbrir) btnReuAbrir.addEventListener('click', abrirReuForm);
    var btnReuCancelar = UI.id('btnCalReuCancelar');
    if (btnReuCancelar) btnReuCancelar.addEventListener('click', function () { cerrarReuForm(false); });
    var formReu = UI.id('calReuForm');
    if (formReu) formReu.addEventListener('submit', guardarCambioReunion);
    var selReu = UI.id('calReuReunion');
    if (selReu) selReu.addEventListener('change', aplicarDuracionReunion);
    var selReuTipo = UI.id('calReuTipo');
    if (selReuTipo) selReuTipo.addEventListener('change', ajustarCamposReuTipo);

    var alClicAnular = function (ev) {
      var b = ev.target.closest && ev.target.closest('button');
      if (!b) return;
      var id;
      if ((id = b.getAttribute('data-cal-anular'))) {
        C.confirmarAnular = id;
        pintarLista();
        pintarCambiosReunion();
        return;
      }
      if (b.getAttribute('data-cal-anular-no')) {
        C.confirmarAnular = null;
        pintarLista();
        pintarCambiosReunion();
        return;
      }
      if ((id = b.getAttribute('data-cal-anular-si'))) {
        anularFeriado(id, b);
      }
    };

    var listaWrap = UI.id('calListaWrap');
    if (listaWrap) listaWrap.addEventListener('click', alClicAnular);
    var reuListaWrap = UI.id('calReuListaWrap');
    if (reuListaWrap) reuListaWrap.addEventListener('click', alClicAnular);

    var propsWrap = UI.id('calPropsWrap');
    if (propsWrap) {
      propsWrap.addEventListener('click', function (ev) {
        var bConf = ev.target.closest && ev.target.closest('[data-cal-confirmar]');
        if (bConf) {
          decidirPropuesta(bConf.closest('[data-cal-prop]'), true);
          return;
        }
        var bDesc = ev.target.closest && ev.target.closest('[data-cal-descartar]');
        if (bDesc) {
          decidirPropuesta(bDesc.closest('[data-cal-prop]'), false);
        }
      });
    }

    var deptosWrap = UI.id('calDeptosWrap');
    if (deptosWrap) {
      deptosWrap.addEventListener('change', function (ev) {
        var sel = ev.target.closest && ev.target.closest('select[data-cal-depto]');
        if (sel) cambiarDepto(sel);
      });
    }
  }

  function limpiar() {
    C.gen++;
    C.req++;
    C.datos = null;
    C.guardando = false;
    C.guardandoReu = false;
    C.confirmarAnular = null;
    C.anulando = {};
    C.decidiendo = {};
    C.cambiandoDepto = {};
    pintarFranja([]);
    pintarPropAviso(0);
    var caja = UI.id('calCaja');
    if (caja) caja.removeAttribute('data-listo');
    UI.mostrar(UI.$('#calCaja [data-cal-nuevo-abrir]'), false);
    UI.mostrar(UI.$('#calCaja [data-cal-reu-abrir]'), false);
    ponerErrorCarga('');
    var est = UI.id('calEstadoCarga');
    if (est) {
      est.textContent = '';
      UI.mostrar(est, false);
    }
    var citasWrap = UI.id('calCitasWrap');
    if (citasWrap) citasWrap.innerHTML = '';
    cerrarForm(true);
    cerrarReuForm(true);
    var selFil = UI.id('calFilial');
    if (selFil) selFil.innerHTML = '';
    var selReu = UI.id('calReuReunion');
    if (selReu) selReu.innerHTML = '';
    var btnG = UI.$('#calForm button[data-cal-guardar]');
    if (btnG) btnG.disabled = false;
    var btnGR = UI.$('#calReuForm button[data-cal-reu-guardar]');
    if (btnGR) btnGR.disabled = false;
    UI.mostrar(UI.id('calContenido'), false);
    ['calListaWrap', 'calPropsWrap', 'calDeptosWrap', 'calReuAvisoWrap', 'calReuListaWrap'].forEach(function (id) {
      var el = UI.id(id);
      if (el) el.innerHTML = '';
    });
  }

  return {
    aplicarAlEntrar: aplicarAlEntrar,
    activar: activar,
    conectar: conectar,
    limpiar: limpiar
  };
})();


/* ══════════════════════════════════════════════════════════════════════════
   Ruleta de la Fortuna (dic 2026) — de Coordinador para arriba

   Es una página aparte (ruleta/ruleta.html) en un marco del mismo sitio: su CSS y su
   código no se mezclan con los del Portal. Las LISTAS se guardan en la cuenta de cada uno
   (hoja Ruleta_Listas) por `dueno` y `sincronizar`, que la página llama con window.parent;
   los participantes, sus fotos y el historial viven en el navegador.

   ⚠️ El permiso es solo de PANTALLA: el sitio es público y quien tenga la dirección del
   archivo lo abre. Por eso la ruleta no puede llevar nada confidencial.
   ══════════════════════════════════════════════════════════════════════════ */
var Ruleta = (function () {
  var NIVEL_MAX = 8;   // COORDINADOR. 🔴 La escala va al revés: 1 es PRESIDENTE.

  /** Falla CERRADO: 0, vacío o cualquier cosa que no sea un número de 1 a 8 es «no». */
  function puede(u) {
    var n = u ? u.nivel : null;
    return typeof n === 'number' && n >= 1 && n <= NIVEL_MAX;
  }

  function marco() { return UI.id('vista-ruleta').querySelector('iframe'); }

  function activar() {
    if (marco()) return;
    var f = document.createElement('iframe');
    f.title = 'Ruleta de la Fortuna';
    f.setAttribute('allow', 'fullscreen; autoplay');
    f.src = 'ruleta/ruleta.html';
    f.onload = tema;   // por si el tema cambió mientras bajaba
    UI.id('vista-ruleta').appendChild(f);
  }

  function tema() {
    var f = marco();
    try { f.contentWindow.ruletaTema(Tema.actual()); } catch (e) {}   // sin abrir, o bajando
  }

  /** Al salir: el que entre después en esta pestaña arranca sin el marco del anterior. */
  function limpiar() {
    var f = marco();
    if (f) f.parentNode.removeChild(f);
  }

  /** De quién son las listas de la página que se está abriendo. */
  function dueno() { return Sesion.usuario ? String(Sesion.usuario.email || '').toLowerCase() : ''; }

  function sincronizar(de, listas) {
    return API.post({ accion: 'ruletaSincronizar', token: Sesion.token, de: de, listas: listas });
  }

  return { puede: puede, activar: activar, tema: tema, limpiar: limpiar, dueno: dueno, sincronizar: sincronizar };
})();


/* ══════════════════════════════════════════════════════════════════════════
   App — router y arranque
   ══════════════════════════════════════════════════════════════════════════ */
var App = (function () {
  var vista = 'dashboard';

  function irA(nombre) {
    // La pestaña "Reunión" no tiene sentido sin una sala elegida: sin este guard
    // muestra el cascarón de la última sala (o vacío) y no sondea a nadie, lo que
    // se ve como un portal roto en vez de como un paso que falta.
    if (nombre === 'sala' && !Sala.activa()) {
      UI.toast('Elija primero una sala.', 'info');
      nombre = 'dashboard';
    }
    // El editor es de quien administra una filial. Esto es solo navegación: cada
    // acción del editor se controla de nuevo en el servidor.
    if (nombre === 'reuniones' && !(Sesion.usuario && Sesion.usuario.puedeAdministrar)) nombre = 'dashboard';
    if (nombre === 'ruleta' && !Ruleta.puede(Sesion.usuario)) nombre = 'dashboard';

    if (vista === 'dashboard') Dashboard.desactivar();
    if (vista === 'sala' && nombre !== 'sala') Sala.salir();

    vista = nombre;
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
      t.classList.toggle('activo', t.getAttribute('data-vista') === nombre);
    });
    ['dashboard', 'sala', 'asistencia', 'reuniones', 'ruleta', 'config'].forEach(function (v) {
      UI.mostrar(UI.id('vista-' + v), v === nombre);
    });

    if (nombre === 'dashboard') Dashboard.activar();
    if (nombre === 'asistencia') Asistencia.cargar();
    if (nombre === 'config') Config.activar();
    document.body.classList.toggle('en-ruleta', nombre === 'ruleta');
    if (nombre === 'ruleta') Ruleta.activar();
    if (nombre === 'reuniones') { Reuniones.activar(); Calendario.activar(); }
  }

  /*
   * Las horas de ingreso (oct 2026: las configura el Director) en el selector de turno
   * de la lista de verificación. Las manda el servidor en `yo`, `login` y `salas`.
   */
  function aplicarIngreso(ing) {
    if (!ing) return;
    var sel = UI.id('verifTurno');
    Array.prototype.forEach.call(sel.options, function (o) {
      var h = ing[o.value];
      if (h) o.textContent = (o.value === 'TARDE' ? 'Tarde' : 'Mañana') + ' (' + h + ')';
    });
  }

  /*
   * ⚠️ El ORDEN importa: primero se toma la sala, después se navega.
   *
   * Al revés —que era como estaba— el guard de `irA` se mira `Sala.activa()`
   * cuando todavía no hay ninguna sala tomada, rebota al listado, y entrar a una
   * sala deja de funcionar por completo. La pantalla se queda en el dashboard sin
   * ningún error: parece que el clic no hizo nada.
   */
  function irASala(salaId) {
    Sala.entrar(salaId);
    irA('sala');
  }

  /** La marca del <head> que esconde el formulario mientras se prueba la sesión guardada. */
  function arranqueResuelto() {
    try { document.documentElement.removeAttribute('data-arranque'); } catch (e) {}
  }

  /**
   * @param {string}  mensaje
   * @param {boolean} conReintento  la sesión guardada sigue ahí y no se pudo confirmar
   *                                por la RED: se ofrece «Reintentar» además del formulario.
   */
  function mostrarLogin(mensaje, conReintento) {
    arranqueResuelto();
    Sala.salir();
    Dashboard.desactivar();
    Licencias.limpiar();
    Cancion.limpiar();
    Calendario.limpiar();
    Ruleta.limpiar();
    UI.mostrar(UI.id('tabReuniones'), false);   // «Configurar» muestra la barra también sin sesión
    UI.mostrar(UI.id('tabRuleta'), false);
    UI.mostrar(UI.id('app'), false);
    UI.mostrar(UI.id('login'), true);
    UI.mostrar(UI.id('loginEntrando'), false);
    UI.mostrar(UI.id('loginForm'), true);
    UI.mostrar(UI.id('loginReintentar'), !!conReintento);
    if (mensaje) avisoLogin(mensaje);
    UI.mostrar(UI.id('loginSinApi'), !Cfg.url());
  }

  /** «Entrando…» en lugar del formulario: hay sesión guardada y el servidor todavía no contestó. */
  function mostrarEntrando(texto) {
    arranqueResuelto();
    UI.mostrar(UI.id('app'), false);
    UI.mostrar(UI.id('login'), true);
    avisoLogin('');
    UI.id('loginEntrandoTxt').textContent = texto || 'Entrando con su sesión guardada…';
    UI.mostrar(UI.id('loginEntrando'), true);
    UI.mostrar(UI.id('loginForm'), false);
    UI.mostrar(UI.id('loginReintentar'), false);
  }

  function avisoLogin(msg) {
    UI.id('loginAvisoTxt').textContent = msg;
    UI.mostrar(UI.id('loginAviso'), !!msg);
  }

  function entrarApp(usuario, salas, ingreso, licPendientes, cancion, feriados, propuestasPronto) {
    arranqueResuelto();
    // Antes de pintar nada: `irA('dashboard')` activa el Dashboard, y si las salas
    // llegan después ya disparó su propio pedido y el ahorro se pierde.
    Dashboard.precargar(salas);
    Sesion.usuario = usuario;
    UI.id('uFoto').innerHTML = UI.avatar(usuario.fotoUrl, usuario.nombre);
    UI.id('uNombre').textContent = usuario.nombre;
    UI.id('uCargo').textContent = usuario.cargo || '—';
    UI.mostrar(UI.id('tabReuniones'), !!usuario.puedeAdministrar);
    UI.mostrar(UI.id('tabRuleta'), Ruleta.puede(usuario));
    Ruleta.limpiar();
    aplicarIngreso(ingreso);
    Licencias.limpiar();
    Licencias.mostrarAviso(licPendientes);
    Cancion.limpiar();
    Cancion.aplicar(cancion || null);
    Calendario.limpiar();
    Calendario.aplicarAlEntrar(feriados, propuestasPronto);
    UI.mostrar(UI.id('login'), false);
    UI.mostrar(UI.id('app'), true);
    irA('dashboard');
  }

  function login(e) {
    if (e) e.preventDefault();
    Audio_.desbloquear();   // 🔴 acá y no en el primer festejo: ver el comentario en Audio_

    var email = UI.id('loginEmail').value.trim();
    var pass = UI.id('loginPass').value;
    var recordar = UI.id('loginRecordar').checked;
    var btn = UI.id('loginBtn');
    avisoLogin('');

    if (!Cfg.url()) { avisoLogin('Falta configurar la dirección del backend.'); return; }

    btn.disabled = true;
    API.post({ accion: 'login', email: email, password: pass, recordar: recordar })
      .then(function (r) {
        if (!r || !r.ok) { avisoLogin((r && r.message) || 'No se pudo ingresar.'); return; }
        Sesion.guardar(r.token, r.usuario, recordar);
        UI.id('loginPass').value = '';
        entrarApp(r.usuario, r.salas, r.ingreso, r.licPendientes, r.cancion, r.feriados, r.propuestasPronto);
      })
      .catch(function (err) { avisoLogin(err.message || 'Error de conexión.'); })
      .then(function () { btn.disabled = false; });
  }

  function salir() {
    // El token es firmado y sin almacén, así que no hay nada que revocar del lado
    // del servidor: vence solo a las 12 h. Se borra de la pestaña y listo.
    Sesion.limpiar();
    mostrarLogin('');
  }

  /*
   * ══════════════════════════════════════════════════════════════════════════
   * 🔴 SESIÓN GUARDADA: se reanuda sin pedir contraseña, y SE INSISTE (oct 2026).
   * ══════════════════════════════════════════════════════════════════════════
   *
   * El dueño lo reportó así: «por más que tenga recordar mi inicio de sesión, a veces
   * no recuerda, o tarda demasiado, o tengo que poner correo y contraseña». Eran tres
   * caminos que terminaban en el formulario con la sesión todavía VIVA:
   *
   *   · el servidor contestaba un error que no era de sesión (Apps Script desbordado
   *     a las 8:00, una hoja que tardó) y `{ok:false}` mandaba al formulario SIN
   *     MENSAJE — exactamente igual que una sesión vencida;
   *   · Google contestaba una página en vez de datos, y el cartel decía «ingrese de
   *     nuevo»;
   *   · y mientras tanto el formulario estaba a la vista desde el primer instante, así
   *     que la persona se ponía a escribir antes de que el servidor contestara.
   *
   * Ahora: con sesión guardada se ve «Entrando…»; un fallo que NO es de sesión se
   * reintenta solo, dos veces más con pausa; y si igual no se pudo, el formulario
   * aparece con «Reintentar» y diciendo que la sesión sigue guardada.
   *
   * 🔴 Solo `error:'auth'` es una sesión vencida, y ahí `Sesion.caida()` ya borró el
   * token y mostró su propio mensaje: pisarlo sería mentirle a la persona.
   */
  var REANUDAR_ESPERAS_MS = [2000, 5000];

  function reanudar(intento) {
    intento = intento || 0;
    if (!Sesion.recuperar() || !Cfg.url()) { mostrarLogin(''); return; }
    // Con #config a la vista no se la tapa: es la puerta para arreglar la dirección del backend.
    if (location.hash !== '#config') {
      mostrarEntrando(intento ? 'Reconectando con el servidor… (intento ' + (intento + 1) + ' de ' +
                                (REANUDAR_ESPERAS_MS.length + 1) + ')' : '');
    }
    /*
     * En el primer intento, la respuesta que el <head> ya pidió (oct 2026). Si no sirve
     * —fallo de red, página de Google, `ok:false`—, se pide de nuevo por el camino
     * normal, con sus reintentos. Una sesión vencida NO: `leer` ya la cerró
     * (`Sesion.caida`) y se corta acá, igual que antes.
     */
    var temprano = window.__yoTemprano;
    window.__yoTemprano = null;
    var pedirYo = function () { return API.get({ accion: 'yo', token: Sesion.token }); };
    var pedido = (!intento && temprano && temprano.token === Sesion.token)
      ? API.adoptar(temprano.resp)
          .then(function (r) { return (r && r.ok) ? r : pedirYo(); },
                function (e) { if (!Sesion.token) throw e; return pedirYo(); })
      : pedirYo();
    pedido
      .then(function (r) {
        if (r && r.ok) { entrarApp(r.usuario, r.salas, r.ingreso, r.licPendientes, r.cancion, r.feriados, r.propuestasPronto); return; }
        throw new Error((r && r.message) || 'El servidor no pudo confirmar la sesión.');
      })
      .catch(function () {
        if (!Sesion.token) return;   // venció de verdad: ya se mostró el login
        if (intento < REANUDAR_ESPERAS_MS.length) {
          setTimeout(function () { reanudar(intento + 1); }, REANUDAR_ESPERAS_MS[intento]);
          return;
        }
        mostrarLogin('No se pudo conectar con el servidor. Su sesión sigue guardada: toque «Reintentar» ' +
                     'en unos segundos.', true);
      });
  }

  /** Muestra la pantalla técnica, con o sin sesión iniciada. */
  function abrirConfig() {
    arranqueResuelto();
    UI.mostrar(UI.id('login'), false);
    UI.mostrar(UI.id('app'), true);
    irA('config');
  }

  function iniciar() {
    /*
     * 🔴 El audio se desbloquea con el PRIMER gesto que haga la persona, sea cual
     * sea, no solo con el clic de "Entrar".
     *
     * Los navegadores no dejan sonar nada hasta que hubo una interacción. Estaba
     * atado únicamente al botón de ingresar, y eso deja afuera el camino más común
     * en plena reunión: recargar la página. Ahí se entra por la sesión guardada,
     * sin ningún clic, y la PRIMERA sirena sale muda — la única que importa, con
     * toda la sala mirando. La segunda ya sonaría, así que es un fallo que no se
     * reproduce probando dos veces.
     *
     * `desbloquear` no hace nada si ya se hizo, así que sobra con dejar los tres
     * escuchas puestos.
     */
    ['click', 'keydown', 'touchstart'].forEach(function (ev) {
      document.addEventListener(ev, Audio_.desbloquear, { once: true, capture: true });
    });

    /*
     * La pantalla técnica no tiene pestaña: se entra poniendo #config al final de
     * la dirección. Funciona incluso sin sesión iniciada, que es justo cuando hace
     * falta — si la URL del backend quedara mal, el portal no deja ingresar y sin
     * esta puerta habría que republicar el sitio para arreglarlo.
     */
    if (location.hash === '#config') abrirConfig();
    window.addEventListener('hashchange', function () {
      if (location.hash === '#config') abrirConfig();
    });

    UI.id('loginForm').addEventListener('submit', login);
    UI.id('loginReintentar').addEventListener('click', function () { Audio_.desbloquear(); reanudar(0); });
    UI.id('btnSalir').addEventListener('click', salir);
    UI.id('btnTema').addEventListener('click', Tema.alternar);
    Pozo.conectar();
    Reuniones.conectar();
    Licencias.conectar();
    Cancion.conectar();
    Calendario.conectar();
    UI.id('btnVolverSalas').addEventListener('click', function () { irA('dashboard'); });
    UI.id('btnRecargarAsistencia').addEventListener('click', Asistencia.cargar);
    UI.id('btnGuardarApi').addEventListener('click', Config.guardar);
    UI.id('btnProbarApi').addEventListener('click', Config.probar);
    UI.id('btnPantalla').addEventListener('click', Pantalla.alternar);
    UI.id('btnPanel').addEventListener('click', Pantalla.alternarPanel);
    /*
     * Se escucha el CAMBIO, no solo el clic: de la pantalla completa también se sale
     * con Escape o con el botón del navegador, y ahí nadie pasa por `alternar`. Sin
     * este escucha, el icono quedaría diciendo "salir" fuera de pantalla completa y
     * —peor— los avisos y el festejo se quedarían mudados adentro de un contenedor
     * que ya no está maximizado.
     */
    document.addEventListener('fullscreenchange', Pantalla.alCambiar);
    /* Ver `Sala.alVolverAlFrente`: el navegador frena las pestañas de fondo y el
       reloj se queda clavado hasta que alguien lo despierta. */
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) { Sala.alVolverAlFrente(); Equipo.alVolver(); Pozo.alVolver(); Dashboard.alVolver(); }
    });
    // Tildes de asistencia guardándose: cerrar la pestaña ahora los perdería. El navegador pregunta.
    window.addEventListener('beforeunload', function (ev) {
      if (!Equipo.sinGuardar()) return;
      ev.preventDefault();
      ev.returnValue = '';
    });
    Pantalla.ajustarDisponibilidad();

    UI.id('linkConfig').addEventListener('click', function (ev) { ev.preventDefault(); abrirConfig(); });
    // Delegado sobre la tabla: se repinta entera en cada marcado, así que los botones
    // de cada fila no existen todavía cuando esto corre.
    UI.id('verifTabla').addEventListener('click', Asistencia.alClic);
    UI.id('equipoLista').addEventListener('click', function (ev) { Equipo.alClic('sala', ev); });
    Array.prototype.forEach.call(document.querySelectorAll('.sala-pest'), function (b) {
      b.addEventListener('click', function () { Equipo.elegirPestana(b.getAttribute('data-pest')); });
    });
    // `true`: acá sí manda lo que eligió la persona, que es de lo que se trata.
    UI.id('verifFecha').addEventListener('change', function () { Asistencia.cargarVerif(true); });
    UI.id('verifTurno').addEventListener('change', function () { Asistencia.cargarVerif(true); });

    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
      t.addEventListener('click', function () { irA(t.getAttribute('data-vista')); });
    });

    // Al salir de la página se corta todo: nada de timers latiendo en una pestaña
    // que ya nadie mira.
    window.addEventListener('beforeunload', function () { Sala.salir(); });

    reanudar();
  }

  return {
    iniciar: iniciar, irA: irA, irASala: irASala,
    mostrarLogin: mostrarLogin, aplicarIngreso: aplicarIngreso
  };
})();

// Expuesto solo lo que otros módulos necesitan nombrar entre sí.
window.App = App;
window.Sala = Sala;
window.Ruleta = Ruleta;   // su página la llama con window.parent para guardar las listas
window.Cfg = Cfg;   // los tiempos, para que las pruebas los ajusten (no trae nada secreto)

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', App.iniciar);
else App.iniciar();

})();
