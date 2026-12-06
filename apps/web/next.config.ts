import type { NextConfig } from 'next'
import dotenv from 'dotenv'
import path from 'path'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// Load shared .env from apps/.env
dotenv.config({ path: path.resolve(__dirname, '../.env') })

import withPWA from 'next-pwa';
import type { PWAConfig } from 'next-pwa';

// El PWA se activa siempre (dev y producción) para poder probar la instalación
// en el sitio de desarrollo; `NEXT_PUBLIC_PWA_DISABLE=1` lo apaga en el build
// (y entonces el registrador desregistra cualquier worker sobrante).
// Ojo: en `next dev` next-pwa fuerza NetworkOnly (sin caché ni offline) y
// regenera el worker en cada compilación; el offline solo se prueba en un build
// de producción. Ver doc/pwa-developer-guide.md.
const pwaDisabled = process.env.NEXT_PUBLIC_PWA_DISABLE === '1';

const pwaConfig: PWAConfig = {
  dest: 'public',
  // El auto-registro de next-pwa inyecta register.js en la entrada main.js, que
  // no existe en el App Router: el sw.js se genera pero nadie lo registra. Lo
  // registra components/ServiceWorkerRegistrar.tsx (ver doc/pwa-developer-guide.md).
  register: false,
  skipWaiting: true,
  disable: pwaDisabled,
  fallbacks: {
    document: '/offline',
  } as PWAConfig['fallbacks'],
  additionalManifestEntries: [
    { url: '/offline', revision: null },
    // R-#240 §4b precacheaba también `/en` y `/es` (revision: null) para que el
    // menú ☰ → Courses funcionara sin conexión desde la primera visita. Esa
    // entrada NUNCA se revalidaba (Workbox sirve el precache cache-first) y tras
    // un deploy el armazón del build anterior quedaba apuntando a chunks que ya
    // no existían → ChunkLoadError y "This page couldn't load" en una pestaña
    // nueva (reproducido el 2026-10-01, https://github.com/pasosdeJesus/learn.tg/issues/272 §10). Ahora `/en` y `/es` pasan
    // por la regla NetworkFirst de más abajo; sin conexión siguen sirviéndose
    // desde `learntg-pages` después de la primera visita online.
  ],
  runtimeCaching: [
    {
      urlPattern: /^https?:\/\/[^\/]+\/[a-z]{2}\/diligent-records/,
      handler: 'NetworkFirst' as const,
      options: {
        cacheName: 'diligent-cache',
        expiration: {
          maxEntries: 50,
          maxAgeSeconds: 30 * 24 * 60 * 60, // 30 días
        },
      },
    },
    {
      urlPattern: /^https?:\/\/[^\/]+\/_next\/static\/.*\.(js|css|png|jpg)$/,
      handler: 'CacheFirst' as const,
      options: {
        cacheName: 'diligent-static',
        expiration: {
          // Sin caducidad por edad (decisión del operador, 2026-09-24): una guía
          // descargada tiene que seguir abriéndose sin conexión todo el tiempo que el
          // estudiante esté sin red, y sin estos chunks (JS/CSS) la página guardada no
          // se hidrata y se ve vacía. `maxEntries` sigue acotando el tamaño.
          maxEntries: 300,
        },
      },
    },
    {
      // Imágenes optimizadas por `next/image` (`/_next/image?url=…`): sin esta
      // regla no las cachea ninguna otra (el patrón de `/_next/static/*` exige
      // extensión al final) y la lista de cursos quedaba sin imágenes sin conexión
      // (reporte del operador, iPhone, 2026-09-23).
      urlPattern: /^https?:\/\/[^\/]+\/_next\/image.*$/,
      handler: 'CacheFirst' as const,
      options: {
        cacheName: 'learntg-images',
        expiration: {
          // Sin caducidad por edad: las imágenes de un curso guardado no deben
          // desaparecer por estar semanas sin conexión.
          maxEntries: 200,
        },
      },
    },
    {
      urlPattern: /^https?:\/\/[^\/]+\/(img|icons)\/.*\.(png|jpg|jpeg|svg|webp|gif)$/,
      handler: 'CacheFirst' as const,
      options: {
        cacheName: 'learntg-images',
        expiration: {
          maxEntries: 150,
        },
        // Las figuras de una guía descargada las guarda la app a mano
        // (`warmImageCache` en `lib/offline-course-download.ts`); si esas reglas
        // marcaran `Vary`, la petición del `<img>` no encontraría la entrada. Aquí
        // no hay negociación de contenido (archivo estático), así que ignorarla es
        // seguro — y sin esto la guía guardada se abría sin conexión pero sin sus
        // imágenes (reporte del operador, 2026-09-27).
        matchOptions: { ignoreVary: true },
      },
    },
    {
      // `/en`, `/es`, `/en/…`, `/es/…` y sus query strings (`?iappwallet=1`,
      // `?debug=1`): antes `/(en|es)\/.*` dejaba fuera `/en` y `/es` a secas
      // (los servía el precache, ya retirado por R-#272 §10).
      urlPattern: /^https?:\/\/[^\/]+\/(en|es)(\/|\?|$)/,
      handler: 'NetworkFirst' as const,
      options: {
        cacheName: 'learntg-pages',
        networkTimeoutSeconds: 5,
        // `ignoreVary` es imprescindible (R-#256): el HTML de Next trae
        // `Vary: rsc, next-router-state-tree, next-router-prefetch,
        // next-router-segment-prefetch`, así que las cabeceras de la **petición**
        // forman parte de la clave de caché. La descarga de un curso calienta la
        // caché con un `fetch()` normal y luego la navegación sin conexión llega
        // con otras cabeceras: sin `ignoreVary` no hay acierto, el handler falla y
        // el respaldo `fallbacks.document` sirve `/offline` en vez de la guía
        // descargada (medido en el sitio de desarrollo el 2026-09-22).
        matchOptions: { ignoreVary: true },
        expiration: {
          // **Sin caducidad por edad** (decisión del operador, 2026-09-24): las guías
          // guardadas tienen que abrirse sin conexión **todo el tiempo que el
          // estudiante esté sin red**, no una semana. `maxEntries` acota la caché y
          // tiene que caber todas las guías de todos los cursos accesibles (10 cursos,
          // 4-6 guías, con la página de guía y la del crucigrama por guía); la
          // detección de novedades cuando hay red la hace la app cada 24 h
          // (`REVALIDATION_MS`), no el TTL de la caché.
          maxEntries: 200,
        },
      },
    },
    {
      // El avance del curso (becas USDT/SLEARN, saldo de la bóveda, guías pagadas)
      // es dato **por billetera y cambiante**: nunca se sirve del caché. La regla
      // genérica de `/api/*` lo cacheaba (NetworkFirst 5 s) y, como esta ruta hace
      // lecturas on-chain que a veces tardan más de 5 s, la lista de cursos
      // mostraba el estado viejo (anillos grises) mientras el detalle traía el
      // fresco (reporte del operador, 2026-10-01). Sin conexión la app usa su
      // propia copia (`lib/offline-catalog.ts`).
      urlPattern: ({ url, request }) =>
        url.pathname === '/api/scholarship' && request.method === 'GET',
      handler: 'NetworkOnly' as const,
      options: {},
    },
    {
      // El panel de verificador (R-#280): `/api/admin/*` es dato por verificador
      // y cambiante, y la regla genérica de `/api/*` lo cacheaba (NetworkFirst
      // 5 s). Tras borrar una cita, el listado de CalDAV tarda ~16 s (una
      // petición por evento), así que el re-listado inmediato superaba los 5 s y
      // el service worker devolvía la lista cacheada: la cita borrada reaparecía
      // hasta recargar. Nunca se sirve del caché (tampoco deja datos de usuarios
      // en la caché del dispositivo).
      urlPattern: ({ url, request }) =>
        url.pathname.startsWith('/api/admin/') && request.method === 'GET',
      handler: 'NetworkOnly' as const,
      options: {},
    },
    {
      urlPattern: ({ url, request }) =>
        url.pathname.startsWith('/api/') && request.method === 'GET',
      handler: 'NetworkFirst' as const,
      options: {
        cacheName: 'learntg-api-get',
        networkTimeoutSeconds: 5,
        // R-#256: la descarga de un curso pide `/api/guide` y `/api/crossword` de
        // cada guía; con 200 entradas caben todas las guías accesibles. La copia
        // durable es el store `guides` de IndexedDB, así que 1 h de TTL aquí no
        // limita la lectura sin conexión (y la página del curso cae al registro
        // descargado cuando esta caché ya caducó).
        expiration: {
          maxEntries: 200,
          maxAgeSeconds: 60 * 60, // 1 hora
        },
      },
    },
    {
      urlPattern: ({ url, request }) =>
        url.pathname.startsWith('/api/') && request.method !== 'GET',
      handler: 'NetworkOnly' as const,
      // `options: {}` is required, not cosmetic: with `fallbacks` configured,
      // next-pwa@5.6 reads `entry.options.precacheFallback` for every entry and
      // crashes the production build ("Cannot read properties of undefined
      // (reading 'precacheFallback')") when an entry has no `options`.
      options: {},
    },
  ],
};

const nextConfig: NextConfig = {
  // Lo lee components/ServiceWorkerRegistrar.tsx: registra el worker cuando esta
  // compilación lo genera, y si está apagado desregistra el que hubiera quedado.
  env: {
    NEXT_PUBLIC_PWA_ENABLED: pwaDisabled ? '0' : '1',
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  allowedDevOrigins: ['learn.tg', '127.0.0.1'],
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  experimental: {
  },
  async redirects() {
    // R-#283: the pastor landing moved from the GD paths to /{lang}/pastor.
    return [
      {
        source: '/:lang(en|es)/:group(gdcluster|redgd)/:p(pastor|pastors|pastores)',
        destination: '/:lang/pastor',
        permanent: true,
      },
    ]
  },
  async rewrites() {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL
    console.log('**[next.config] NEXT_PUBLIC_API_URL:', apiUrl || '(empty, API served locally)')
    if (!apiUrl) return []
    console.log('**[next.config] proxying /api/* →', apiUrl)
    return {
      beforeFiles: [
        {
          source: '/api/:path*',
          destination: `${apiUrl}/:path*`,
        },
      ],
    }
  },
  headers: async () => [
    {
      source: '/:path*',
      headers: [
        {
          key: 'X-DNS-Prefetch-Control',
          value: 'on',
        },
        {
          key: 'Strict-Transport-Security',
          value: 'max-age=63072000; includeSubDomains; preload',
        },
        {
          key: 'X-Content-Type-Options',
          value: 'nosniff',
        },
        {
          key: 'X-Frame-Options',
          value: 'SAMEORIGIN',
        },
        {
          key: 'X-XSS-Protection',
          value: '1; mode=block',
        },
        {
          key: 'Referrer-Policy',
          value: 'origin-when-cross-origin',
        },
      ],
    },
  ],
  webpack: (config, { isServer }) => {
    // Límite de workers de compilación (https://gitlab.com/pasosdeJesus/m/-/work_items/35 gate): la máquina real tiene
    // 16G RAM (+16G swap) y corre otras apps; 15 workers webpack × heap grande
    // la tumban (OOM). Configurable vía WEBPACK_PARALLELISM (1 = completamente
    // secuencial); `make all` pasa un worker por CPU y aquí se recorta a 1..8
    // (R-#258 P7: 8 workers en 1 CPU sólo producen cambios de contexto).
    const workers = parseInt(process.env.WEBPACK_PARALLELISM || '4', 10)
    config.parallelism = Math.max(1, Math.min(8, Number.isFinite(workers) ? workers : 4))
    config.resolve.alias = {
      ...config.resolve.alias,
      '@react-native-async-storage/async-storage': false,
    }
    // Motores (packages/rewards, packages/mr519): learn.tg no es workspace pnpm,
    // los paquetes link: no tienen node_modules propio. Añadir el node_modules de
    // la app como fallback de resolución (respeta exports map → dist/*, y los
    // subpaths con nombres distintos: shadcn-components → dist/shadcn_components).
    config.resolve.modules = [
      ...(config.resolve.modules ?? []),
      path.join(__dirname, 'node_modules'),
    ]
    // WORKAROUND next@16.3.1 (pre-existente): `next/dynamic` en App Router con
    // webpack requiere `route-modules/app-page/vendored/contexts/loadable`, que
    // 16.3.1 no incluye en app-page (sí en pages). Se alinea al shared-lib, que
    // es el módulo real que el flujo de dynamic usa.
    config.resolve.alias = {
      ...config.resolve.alias,
      'next/dist/server/route-modules/app-page/vendored/contexts/loadable$': path.join(__dirname, 'node_modules/next/dist/shared/lib/loadable.shared-runtime.js'),
      'next/dist/server/route-modules/app-page/vendored/contexts/loadable-context$': path.join(__dirname, 'node_modules/next/dist/shared/lib/loadable-context.shared-runtime.js'),
    }
    config.resolve.fallback = {
      ...config.resolve.fallback,
      '#async_hooks': false,
    }

    // Caché persistente webpack: APAGADA a propósito (R-#258 P7).
    // 1) No sirve en el despliegue: `make all` hace `rm -rf .next` antes de
    //    compilar, así que la caché nace vacía y sólo cuesta escribir y leer.
    // 2) Pesa más que el resto del build: medido 2026-12-03, `.next/cache/webpack`
    //    era 875 MB de los 919 MB de `.next` (server-production 582 MB).
    // 3) Falla en este entorno (`Can't resolve next.config.compiled.js`) y sirve
    //    entradas stale que rompen la resolución de módulos vendored de Next
    //    (app-page/loadable). Re-evaluar con CI Linux (m https://gitlab.com/pasosdeJesus/m/-/work_items/35, antes https://github.com/pasosdeJesus/learn.tg/issues/206).
    config.cache = false

    // Excluir módulos de servidor en cliente
    if (!isServer) {
      config.resolve.alias = {
        ...config.resolve.alias,
        'fs': false,
        'path': false,
        'os': false,
      }
    }

    return config
  },
}

// @ts-ignore - next-pwa type version mismatch
export default withPWA(pwaConfig)(nextConfig)
