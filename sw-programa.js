/*
 * Service worker de la presentación del programa (se publica como sw-programa.js, 11-dic-2026).
 *
 * Guarda en el navegador la página y sus fuentes para que funcione SIN INTERNET una vez abierta.
 * No pide ningún permiso: el navegador lo acepta solo.
 *
 * 🔴 Su alcance es SOLO programa.html (`register(…, { scope: './programa.html' })`). En el mismo
 *    sitio vive el Portal de Reuniones: si este archivo controlara la carpeta entera, el Portal
 *    quedaría guardado viejo en los navegadores y su sello de versión dejaría de servir.
 *
 * Página: primero internet (con 4 s de espera), y si no hay, la copia guardada. Así una versión
 * nueva llega apenas hay conexión. Fuentes: primero lo guardado (no cambian).
 * Para forzar que todos borren lo viejo, subir CACHE.
 */
var CACHE = 'programa-v1';
var FUENTES_CSS = 'https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600;700&family=M+PLUS+Rounded+1c:wght@700;800;900&family=Nunito:wght@600;700;800;900&display=swap';

function pagina() { return self.registration.scope; }

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    var guardarPagina = c.add(new Request(pagina(), { cache: 'reload' }));
    // Las fuentes se piden ANTES de que este archivo controle la página: hay que bajarlas acá.
    var guardarFuentes = fetch(FUENTES_CSS).then(function (r) {
      if (!r.ok) return;
      return r.clone().text().then(function (css) {
        // Solo los pedazos de letras latinas: «M PLUS Rounded» trae cientos de pedazos para japonés
        // que la presentación no usa (sin este filtro se bajaban ~380 archivos).
        // Los de japonés vienen SIN rótulo, pegados después del bloque «latin»: se lee bloque por bloque.
        var urls = [], m, re = /(?:\/\* ([^*]+) \*\/\s*)?@font-face\s*\{([^}]*)\}/g;
        while ((m = re.exec(css))) {
          if (!/^latin(-ext)?$/.test(m[1] || '')) continue;
          var u = /url\((https:[^)]+)\)/.exec(m[2]);
          if (u && urls.indexOf(u[1]) < 0) urls.push(u[1]);
        }
        return Promise.all([c.put(FUENTES_CSS, r)].concat(urls.map(function (u) { return c.add(u).catch(function () {}); })));
      });
    }).catch(function () {});
    return Promise.all([guardarPagina, guardarFuentes]);
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k.indexOf('programa-') === 0 && k !== CACHE; })
      .map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

function conEspera(promesa, ms) {
  return new Promise(function (ok, mal) {
    var t = setTimeout(function () { mal(new Error('espera')); }, ms);
    promesa.then(function (r) { clearTimeout(t); ok(r); }, function (err) { clearTimeout(t); mal(err); });
  });
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);

  // La página (con o sin ?algo): primero internet, si no, lo guardado.
  if (req.mode === 'navigate' || url.href.split('?')[0] === pagina()) {
    e.respondWith(
      conEspera(fetch(req), 4000).then(function (r) {
        if (r && r.ok) { var copia = r.clone(); caches.open(CACHE).then(function (c) { c.put(pagina(), copia); }); }
        return r;
      }).catch(function () {
        return caches.match(pagina()).then(function (g) { return g || Response.error(); });
      })
    );
    return;
  }

  // Fuentes de Google: primero lo guardado.
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.match(req, { ignoreVary: true }).then(function (g) {
      return g || fetch(req).then(function (r) {
        if (r && (r.ok || r.type === 'opaque')) { var copia = r.clone(); caches.open(CACHE).then(function (c) { c.put(req, copia); }); }
        return r;
      });
    }));
  }
});
