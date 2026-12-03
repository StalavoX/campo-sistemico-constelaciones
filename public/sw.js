// La compilación reemplaza __BUILD_ID__ por un identificador único (ver vite.config.ts),
// así cada publicación renueva la caché y la app instalada muestra el aviso de nueva versión.
const CACHE_NAME = 'campo-sistemico-__BUILD_ID__';

// Archivos imprescindibles: si alguno falla, la instalación offline no es válida.
const CORE_ASSETS = [
  './',
  './manifest.webmanifest',
  './icon.svg',
];

// Catálogos de imágenes: se guardan de forma tolerante (una imagen que falle
// no impide que el resto de la app quede disponible sin conexión).
const IMAGE_CATALOGS = [
  { manifest: './twemoji/manifest.json', prefix: './twemoji/', pattern: /\.svg$/i },
  { manifest: './sapiens/manifest.json', prefix: './sapiens/', pattern: /\.(?:svg|png|jpe?g|webp|gif)$/i },
  { manifest: './sprites-3x3/manifest.json', prefix: './sprites-3x3/', pattern: /\.(?:svg|png|jpe?g|webp|gif)$/i },
];

function scopedUrl(path) {
  return new URL(path, self.registration.scope);
}

async function cacheAppShell(cache) {
  await cache.addAll(CORE_ASSETS.map(scopedUrl));
  const shellResponse = await fetch(scopedUrl('./'), { cache: 'no-cache' });
  const shellMarkup = await shellResponse.text();
  const bundlePaths = [...shellMarkup.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map((match) => match[1]);
  await cache.addAll(bundlePaths.map(scopedUrl));
}

async function cacheImageCatalog(cache, { manifest, prefix, pattern }) {
  try {
    const response = await fetch(scopedUrl(manifest), { cache: 'no-cache' });
    if (!response.ok) return;
    await cache.put(scopedUrl(manifest), response.clone());
    const paths = await response.json();
    if (!Array.isArray(paths)) return;
    const valid = paths.filter((path) => typeof path === 'string' && path.startsWith(prefix) && pattern.test(path));
    const results = await Promise.allSettled(valid.map((path) => cache.add(scopedUrl(path))));
    const failed = results.filter((result) => result.status === 'rejected').length;
    if (failed) console.warn(`[sw] ${failed} imágenes de ${prefix} no se pudieron guardar para uso offline.`);
  } catch (error) {
    console.warn(`[sw] No se pudo guardar el catálogo ${manifest} para uso offline.`, error);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cacheAppShell(cache);
      await Promise.all(IMAGE_CATALOGS.map((catalog) => cacheImageCatalog(cache, catalog)));
    }),
  );
  self.skipWaiting();
});

async function deleteOldCaches() {
  const keys = await caches.keys();
  await Promise.all(keys.filter((key) => key.startsWith('campo-sistemico-') && key !== CACHE_NAME).map((key) => caches.delete(key)));
}

self.addEventListener('activate', (event) => {
  event.waitUntil(deleteOldCaches().then(() => self.clients.claim()));
});

function isStaticAsset(url) {
  // Los catálogos (manifest.json) cambian al agregar figuras: van por red primero.
  if (url.pathname.endsWith('/manifest.json') || url.pathname.endsWith('.webmanifest')) return false;
  return url.pathname.includes('/twemoji/') ||
    url.pathname.includes('/sapiens/') ||
    url.pathname.includes('/sprites-3x3/') ||
    url.pathname.includes('/assets/') ||
    /\.(?:svg|png|jpe?g|webp|gif|css|js)$/i.test(url.pathname);
}

async function putInCache(request, response) {
  if (!response.ok) return;
  const cache = await caches.open(CACHE_NAME);
  await cache.put(request, response);
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;

  // Cache-first para recursos estáticos (los bundles de Vite llevan hash en el nombre).
  if (isStaticAsset(url)) {
    event.respondWith(
      caches.match(event.request, { ignoreVary: true }).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((response) => {
          event.waitUntil(putInCache(event.request, response.clone()));
          return response;
        });
      }),
    );
    return;
  }

  // La versión anterior puede seguir escribiendo en su caché unos segundos tras la
  // actualización: al abrir la app se limpian las cachés que hayan quedado.
  if (event.request.mode === 'navigate') event.waitUntil(deleteOldCaches());

  // Network-first con respaldo en caché para navegación, documentos y catálogos.
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        event.waitUntil(putInCache(event.request, response.clone()));
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(event.request, { ignoreVary: true });
        if (cached) return cached;
        if (event.request.mode === 'navigate') {
          const shell = await caches.match(scopedUrl('./'));
          if (shell) return shell;
        }
        return new Response('Sin conexión y recurso no disponible localmente.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }),
  );
});
