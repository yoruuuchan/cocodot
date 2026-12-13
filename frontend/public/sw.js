/* CocoDot offline app shell (v1.3 NEW-06 / NEW-08).
 *
 * Rules that must not regress:
 *  - Only same-origin, plain GET responses are ever cached or intercepted.
 *  - `/api/*` and `/_AMapService/*` are never cached, so private API data cannot linger on disk.
 *  - Requests carrying credentials/authorisation headers or Range requests are left to the network.
 *  - Navigations: network first -> cached shell -> cached/offline.html.
 *  - Shell assets (hashed bundles, fonts, icons, legal texts): cache first + background refresh,
 *    so an aeroplane-mode start still boots the local IndexedDB library.
 */

const SHELL_CACHE = 'cocodot-shell-v13';
const OFFLINE_PAGE = '/offline.html';

const SHELL_PRECACHE = [
  '/',
  '/index.html',
  OFFLINE_PAGE,
  '/manifest.webmanifest',
  '/icons/map-192.png',
  '/icons/map-512.png',
];

const PRIVATE_PATH_PREFIXES = ['/api/', '/_AMapService/'];
const BYPASS_STATIC_PAGES = ['/download'];
const SHELL_PATH_PREFIXES = ['/assets/', '/fonts/', '/icons/', '/legal/'];

function isLegacyCacheName(name) {
  if (!name || name === SHELL_CACHE) return false;
  return name.indexOf('urbex-offline-') === 0 || name.indexOf('cocodot-shell-') === 0;
}

function isPrivatePath(pathname) {
  return PRIVATE_PATH_PREFIXES.some((prefix) => pathname.indexOf(prefix) === 0);
}

function isBypassStaticPage(pathname) {
  return BYPASS_STATIC_PAGES.some(
    (prefix) => pathname === prefix || pathname.indexOf(`${prefix}/`) === 0,
  );
}

function isShellAssetPath(pathname) {
  if (SHELL_PATH_PREFIXES.some((prefix) => pathname.indexOf(prefix) === 0)) return true;
  return /\.(?:js|css|woff2?|png|jpe?g|webp|svg|txt)$/.test(pathname);
}

function isDocumentRequest(request) {
  return request.mode === 'navigate' || request.destination === 'document';
}

function headerValue(request, name) {
  try {
    if (request.headers && typeof request.headers.get === 'function') {
      return request.headers.get(name);
    }
  } catch (error) {
    return null;
  }
  return null;
}

function isHtmlResponse(response) {
  try {
    if (response.headers && typeof response.headers.get === 'function') {
      const contentType = response.headers.get('content-type');
      if (contentType) return contentType.toLowerCase().indexOf('text/html') >= 0;
    }
  } catch (error) {
    return true;
  }
  // Header-less responses keep the benefit of the doubt; real browsers always expose one.
  return true;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await Promise.all(
        SHELL_PRECACHE.map(async (path) => {
          try {
            await cache.add(path);
          } catch (error) {
            // A missing optional shell file must not block the whole install.
          }
        }),
      );
      if (self.skipWaiting) await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(
          keys.filter(isLegacyCacheName).map(async (key) => {
            try {
              await caches.delete(key);
            } catch (error) {
              // Ignore a cache that disappeared underneath us.
            }
          }),
        );
      } finally {
        if (self.clients && self.clients.claim) await self.clients.claim();
      }
    })(),
  );
});

async function handleNavigation(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request);
    // Only the HTML app shell may replace the cached shell: a Markdown legal page navigated to
    // directly must never become the offline entry point.
    if (response && response.ok && isDocumentRequest(request) && isHtmlResponse(response)) {
      try {
        await cache.put('/', response.clone());
      } catch (error) {
        // Quota / private mode: keep serving the network response.
      }
    }
    return response;
  } catch (error) {
    const cachedShell =
      (await cache.match('/')) ||
      (await cache.match('/index.html')) ||
      (await cache.match(request));
    if (cachedShell) return cachedShell;
    const offlinePage = await cache.match(OFFLINE_PAGE);
    return offlinePage || Response.error();
  }
}

async function revalidateShellAsset(request, cache) {
  try {
    const response = await fetch(request, { cache: 'no-cache' });
    if (response && response.ok) await cache.put(request, response);
  } catch (error) {
    // Offline: keep the cached copy that is already being served.
  }
}

async function handleShellAsset(request, event) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(request);
  if (cached) {
    if (event.waitUntil) event.waitUntil(revalidateShellAsset(request, cache));
    return cached;
  }
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      try {
        await cache.put(request, response.clone());
      } catch (error) {
        // Ignore cache write failures; the network response is still returned.
      }
    }
    return response;
  } catch (error) {
    // A missing asset stays a missing asset; the offline page is only for navigations.
    return Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (!request || request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch (error) {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (isPrivatePath(url.pathname)) return;
  if (isBypassStaticPage(url.pathname)) return;
  if (headerValue(request, 'authorization')) return;
  if (headerValue(request, 'range')) return;

  if (isDocumentRequest(request) || url.pathname === '/' || url.pathname === '/index.html') {
    event.respondWith(handleNavigation(request));
    return;
  }
  if (isShellAssetPath(url.pathname)) {
    event.respondWith(handleShellAsset(request, event));
  }
});
