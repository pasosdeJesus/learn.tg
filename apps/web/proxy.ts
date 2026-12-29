import { NextRequest, NextResponse } from 'next/server'

import { isServerActionProbe, logAbuse } from '@/lib/abuse-log'

// R-#227 Fase 2 (CSRF/origin checks, ver doc/api-security.md y https://github.com/pasosdeJesus/learn.tg/issues/227 §4.3):
// las APIs autenticadas por cookie necesitan protección CSRF en métodos no
// seguros. Los navegadores modernos mandan siempre `Sec-Fetch-Site`; se
// rechaza `cross-site` (y `same-site` no se confía: subdominios hermanos).
// Si el header no viene (cliente no-navegador: specs, scripts, Rails) se
// permite y se cae a verificación de `Origin` cuando está presente — un
// atacante CSRF necesita navegador (que sí manda Sec-Fetch-Site), así que no
// hay bypass con credenciales ambientales.
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const TRUSTED_FETCH_SITE = new Set(['same-origin', 'none'])

// R-#247 (https://github.com/pasosdeJesus/learn.tg/issues/247): Content Security
// Policy. Fase 2 (doc/csp.md): el navegador recibe `Content-Security-Policy`
// (enforcing). El header tambien va en el *request* para que Next.js extraiga el
// nonce y lo inyecte en sus scripts; `report-uri` sigue activo para registrar
// regresiones. El nonce exige render dinámico (ver app/layout.tsx).
const CSP_REPORT_URI = '/api/csp-report'
const CSP_CONNECT_SRC = [
  "'self'",
  'https://forno.celo.org',
  'https://forno.celo-sepolia.celo-testnet.org',
  'https://rpc.ankr.com',
  'https://celo.drpc.org',
  'https://celo-sepolia.drpc.org',
  'https://celo-rpc.publicnode.com',
  'https://celo-sepolia-rpc.publicnode.com',
  'https://1rpc.io',
  'https://lb.drpc.org',
  'https://celo-mainnet.g.alchemy.com',
  'https://celo-sepolia.g.alchemy.com',
  'https://goodserver.gooddollar.org',
  'https://celo.blockscout.com',
  'https://celo-sepolia.blockscout.com',
]

const CSP_IMG_SRC = [
  "'self'",
  'data:',
  'blob:',
  // Any HTTPS image. The wallet collectibles come from arbitrary NFT projects:
  // Blockscout returns each token's image from its own host (pdJ credentials from
  // learn.tg/sivel.xyz/stable-sl.pdj.app, Uniswap/Ubeswap/etc. from theirs), so an
  // allowlist is whack-a-mole. Images are not a script vector; scripts stay
  // restricted by `script-src` below.
  'https:',
]

const CSP_FRAME_SRC = ["'self'", 'https://www.youtube.com']

function buildCsp(nonce: string): string {
  const isDev = process.env.NODE_ENV === 'development'
  return [
    "default-src 'self'",
    // R-#327: leanSPHINCS (ox/wasm) compila WebAssembly en el navegador. Solo
    // requiere `'wasm-unsafe-eval'` (no abre `eval`/`Function` como `'unsafe-eval'`).
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''} 'wasm-unsafe-eval'`,
    "style-src 'self' 'unsafe-inline'",
    `img-src ${CSP_IMG_SRC.join(' ')}`,
    "font-src 'self'",
    `connect-src ${CSP_CONNECT_SRC.join(' ')}`,
    `frame-src ${CSP_FRAME_SRC.join(' ')}`,
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    'upgrade-insecure-requests',
    `report-uri ${CSP_REPORT_URI}`,
  ].join('; ')
}

// R-#227 §4.3 + R-#247 (doc/csp.md). Next 16 renamed `middleware.ts` to `proxy.ts`
// (the function is `proxy`); same API.
export function proxy(req: NextRequest) {
  // 0. Sondeos de Server Actions (doc/api-security.md): un `Next-Action` que no
  //    puede ser un id (40/64 hex) lo manda un escáner. Se registra con su IP y
  //    se responde 400, en vez de dejar que Next falle con un stack completo.
  if (isServerActionProbe(req.headers)) {
    logAbuse({
      reason: 'invalid-server-action',
      headers: req.headers,
      method: req.method,
      url: req.nextUrl.pathname + req.nextUrl.search,
    })
    return NextResponse.json({ error: 'Bad Request' }, { status: 400 })
  }

  // 1. CSRF/origin guard for unsafe API methods (R-#227 §4.3).
  if (UNSAFE_METHODS.has(req.method.toUpperCase())) {
    const secFetchSite = req.headers.get('sec-fetch-site')
    if (secFetchSite) {
      if (!TRUSTED_FETCH_SITE.has(secFetchSite)) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      }
    } else {
      const origin = req.headers.get('origin')
      if (origin) {
        let originHost = ''
        try { originHost = new URL(origin).host } catch { /* inválido */ }
        const reqHost = req.headers.get('x-forwarded-host') || req.headers.get('host') || ''
        if (originHost && originHost !== reqHost) {
          return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
        }
      }
    }
  }

  // 2. CSP enforcing (R-#247). El nonce va en el request para que Next.js lo
  //    inyecte en sus scripts; el navegador recibe la política enforcing y
  //    `report-uri` registra cualquier violación.
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64')
  const policy = buildCsp(nonce)

  const requestHeaders = new Headers(req.headers)
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set('Content-Security-Policy', policy)

  const res = NextResponse.next({ request: { headers: requestHeaders } })
  res.headers.set('Content-Security-Policy', policy)
  return res
}

export const config = {
  matcher: [
    {
      // `sw.js` is excluded: a service worker takes its CSP from its own script
      // response, and it must be able to cache cross-origin images (credential
      // SBTs served from learn.tg / sivel.xyz / stable-sl.pdj.app) for offline.
      // Restricting it with this policy breaks those images (the SW intercepts
      // the page's <img> and its fetch is refused). The page keeps the full CSP.
      source: '/((?!_next/static|_next/image|favicon.ico|sw.js).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
}
