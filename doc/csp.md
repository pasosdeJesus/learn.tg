# Content Security Policy (CSP) for learn.tg

**Status: enforced (Phase 2) 2026-10-08.** `apps/web/proxy.ts` serves
`Content-Security-Policy` on every route (per-request nonce; `report-uri`
`/api/csp-report` still collects regressions) and the root layout forces dynamic
rendering (`app/layout.tsx`) so Next.js injects the nonce. Phase 1 (Report-Only) ran
on the test site first. The policy is in §4; the design comes from
https://github.com/pasosdeJesus/learn.tg/issues/247 (2026-09-18). Read this with
[api-security.md](api-security.md) (route auth and origin checks).

## 1. Why

The in-app wallet (`@pasosdejesus/m/wallet`, the shared core consumed by learn.tg)
keeps a private key **in the page**: unlock,
SIWE signature and fund movement are all JavaScript running in the `learn.tg`
origin. A CSP is the only control that stops foreign script from running there in
the first place; the three layers of
https://github.com/pasosdeJesus/learn.tg/issues/246 (PIN, WebAuthn gesture, PRF)
limit what such script could do *if* it reaches the key, but not whether it loads.

What an attacker needs, per https://github.com/pasosdeJesus/learn.tg/issues/246 §7,
is nothing on the device: just code executing in our origin, via (1) an XSS of our
own, (2) a compromised dependency in the bundle, or (3) a poisoned build/asset.

## 2. What the app sends today

`apps/web/next.config.ts` → `headers()` (static, for every path):

| Header | Value |
|---|---|
| `X-DNS-Prefetch-Control` | `on` |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains; preload` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `SAMEORIGIN` |
| `X-XSS-Protection` | `1; mode=block` (deprecated, no effect in modern browsers) |
| `Referrer-Policy` | `origin-when-cross-origin` |
| `Content-Security-Policy` | the §4 policy, built by `proxy.ts` with a per-request nonce (enforced, 2026-10-08) |

The static headers live in `apps/web/next.config.ts`; the CSP is set by
`proxy.ts`, which needs a per-request nonce. `frame-ancestors 'none'` now replaces
`X-Frame-Options`.

## 3. Rollout phases

**Phase 1 — report only** (nothing breaks) — **done 2026-10-08**: it ran on the
test site first, with the collector at `/api/csp-report`.

```
Content-Security-Policy-Report-Only: <policy>; report-uri /api/csp-report
```

**Phase 2 — enforce** — **done 2026-10-08**: the response header is
`Content-Security-Policy`; `report-uri /api/csp-report` stays to catch regressions.

**Phase 3 — Trusted Types** (`require-trusted-types-for 'script'`) as a separate
step: the guide body and the course outline use `dangerouslySetInnerHTML`.

The policy is served by **`proxy.ts`** (it already exists for the CSRF/origin
checks) because a per-request nonce is needed for Next's inline hydration scripts;
`next.config.ts`'s static `headers()` cannot generate one.

## 4. Starting policy

Built by `buildCsp()` in `apps/web/proxy.ts`. The nonce needs a per-request
render, so the root layout forces dynamic rendering (`app/layout.tsx`): every page is
server-rendered and Next.js injects the nonce into its scripts.

The **service worker** (`/sw.js`) is deliberately **excluded** from the matcher: a worker
takes its CSP from the response of its own script, and the SW must be able to cache
cross-origin images (the credential SBTs served from `learn.tg` / `sivel.xyz` /
`stable-sl.pdj.app`) for offline use; restricting it with this policy made the SW's
`fetch` fail and, because the SW intercepts the page's `<img>`, the images did not show.
The page keeps the full CSP.

The policy is:

| Directive | Value | Why |
|---|---|---|
| `default-src` | `'self'` | Baseline deny |
| `script-src` | `'self' 'nonce-<per request>' 'strict-dynamic' 'wasm-unsafe-eval'` | Next injects inline hydration scripts; `strict-dynamic` keeps dynamic imports working without listing every chunk; `'wasm-unsafe-eval'` is required by the leanSPHINCS (`ox/wasm`) WebAssembly module (R-#327), without opening `eval`/`Function` like `'unsafe-eval'` |
| `style-src` | `'self' 'unsafe-inline'` | Tailwind + React inline styles; removing it is a later, separate step (far less dangerous than in `script-src`) |
| `img-src` | `'self' data: blob: https:` | Icons, QR codes, credential SVGs, guide thumbnails and wallet collectibles. The collectibles are NFTs from **arbitrary** projects (Blockscout returns each token's image from its own host: the shared credentials contract serves pdJ credentials from `learn.tg`/`sivel.xyz`/`stable-sl.pdj.app`, and Uniswap/Ubeswap/… from theirs), so a host allowlist is whack-a-mole. Images are not a script vector, which is why only `img-src` is broad |
| `font-src` | `'self'` | System fonts |
| `connect-src` | `'self'` + the Celo RPC hosts (`forno.celo.org`, `forno.celo-sepolia.celo-testnet.org`, `rpc.ankr.com`, `celo.drpc.org`, `celo-sepolia.drpc.org`, `lb.drpc.org`, `celo-rpc.publicnode.com`, `celo-sepolia-rpc.publicnode.com`, `1rpc.io`, `celo-mainnet.g.alchemy.com`, `celo-sepolia.g.alchemy.com` — **track `NEXT_PUBLIC_RPC_URL`**) + `goodserver.gooddollar.org` + the Blockscout APIs (`celo.blockscout.com`, `celo-sepolia.blockscout.com`, for the wallet collectibles) | `fetch`/XHR and WebSocket |
| `worker-src` | `'self' blob:` | `public/sw.js` and Next's workers |
| `frame-src` | `'self' https://www.youtube.com` | YouTube embeds in guides |
| `media-src` | `'self' blob:` | Local/blobb media |
| `manifest-src` | `'self'` | `public/manifest.webmanifest` |
| `frame-ancestors` | `'none'` | Replaces `X-Frame-Options` (no legitimate embedding is known; the Rails admin is out of scope) |
| `base-uri` | `'self'` | Prevents `<base>` hijacking |
| `form-action` | `'self'` | No form should post elsewhere |
| `object-src` | `'none'` | No plugins |
| `upgrade-insecure-requests` | — | The site is HTTPS-only |

Target platforms: the priority mobile stack of issue #246 (Chrome Android, Safari
iOS and the Rabby/MetaMask/OneKey/OKX in-app browsers). They are Chromium-based but
can be old, so any new directive must be verified against the oldest engine in that
matrix (Chromium 96–99 was still present for Opera).

## 5. Violation collector

`app/api/csp-report` (kept in Phase 2 to catch regressions) logs `document-uri`,
`violated-directive` and `blocked-uri` to the server output. It **never** logs the full
URL query string: it
can carry a wallet address (`?walletAddress=0x…`). It is a **public** endpoint (the
browser posts it without credentials, `application/csp-report`), it stores no PII and
it is declared as public in `bin/audit-api-auth.mjs` with that reason — see
[api-security.md](api-security.md) §1.

Open decision: log only, or persist a `csp_violation` event in `userevent` (which
already exists).

## 6. How it was validated (and how to re-validate)

1. Ship report-only and read the reports.
2. Drive the app on the test site with the existing E2E specs (landing, course,
   guide, profile, donation modal, in-app wallet, biometric unlock, offline) and by
   hand on a phone; every blocked resource shows up in the report.
3. Watch the classic breakages: Next inline scripts without a nonce, the service
   worker registration (`components/ServiceWorkerRegistrar.tsx`), fonts, the QR
   library, and the WASM fallback (if SWC's WASM path is used on OpenBSD,
   `wasm-unsafe-eval` may be needed **for the build**). In the browser,
   `wasm-unsafe-eval` is also required by the leanSPHINCS `ox/wasm` module
   (R-#327); it permits WebAssembly compilation without allowing `eval`/`Function`.
4. Enforce on the test site first; the operator deploys production only after a full
   manual pass on a phone (this VM cannot deploy: AGENTS.md §7 and
   [environments.md](environments.md)).

## 7. How to change the policy

1. Never add a source "to make it work": reproduce the violation, note which
   directive blocked it and why the resource is legitimate.
2. Add the narrowest value (host, not scheme-wide; a nonce over `'unsafe-inline'` in
   `script-src`).
3. Update the table of §4 **in the same change** and say when it was verified.
4. Re-run the wallet E2E specs (`make test-e2e-wallet`, `make test-e2e-biometric`,
   `make test-e2e-offline`) on the test site.
5. A regression test must fail if the header disappears (a future `next.config.ts`
   or `proxy.ts` edit can drop it silently): `app/__tests__/proxy.test.ts`
   asserts the enforcing header and its directives on the proxy response (runs in
   `make test-pages` and CI).

## 8. Open questions

1. Policy in `proxy.ts` (dynamic, nonce) vs `next.config.ts` (static): the
   nonce requires the proxy path — confirmed, the proxy already exists.
2. Do we need `'unsafe-eval'` in production (viem/ethers, QR library)? Measure, do
   not assume.
3. Collector: log only, or `userevent`?
4. Does production enforce in the same rollout as the test site, or one release
   later?

## Related

- https://github.com/pasosdeJesus/learn.tg/issues/247 — the requirement and its
  acceptance criteria
- [api-security.md](api-security.md) — route classes, origin/CSRF checks, the audit
  (`bin/audit-api-auth.mjs`)
- [wallet-auth.md](wallet-auth.md) — where the key lives and what unlocks it
- [pwa-developer-guide.md](pwa-developer-guide.md) — the service worker the policy
  must keep working
