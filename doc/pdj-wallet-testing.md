# Testing the in-app wallet and the PWA

How to test the in-app wallet (the React layer `@pasosdejesus/m/wallet/next` over the
shared core `@pasosdejesus/m/wallet`), its integration in learn.tg, and the PWA shell
(service worker, manifest, offline fallback).

Specs: https://github.com/pasosdeJesus/learn.tg/issues/245 (testing plan),
https://github.com/pasosdeJesus/learn.tg/issues/244 (MVP),
https://github.com/pasosdeJesus/learn.tg/issues/240 (service worker).

The goal is a fast loop: seconds, not the ~45 minute full E2E suite.

**Device capabilities first:** `public/pdj-wallet-probe.html` is a self-contained
page (no build, no React) that reports what the device can do before any code
depends on it: `isUserVerifyingPlatformAuthenticatorAvailable()`,
`getClientCapabilities()` (`extension:prf`), a real passkey + PRF evaluation, and
whether `localStorage` / `sessionStorage` / **IndexedDB** survive closing and
reopening the app. Open `https://learn.tg:9001/pdj-wallet-probe.html` or
`http://localhost:4000/pdj-wallet-probe.html` (after `bin/dev`), press the four
buttons, and paste the report into
https://github.com/pasosdeJesus/learn.tg/issues/246 §8. It is the input for the
three-layer unlock design (PIN, WebAuthn gesture, WebAuthn PRF).

## 1. Unit: the wallet (in `m`)

The in-app wallet no longer lives in learn.tg: the core is `@pasosdejesus/m/wallet`
(`m/REQ/14`) and the React layer `@pasosdejesus/m/wallet/next` (`m/REQ/37`). Both are
consumed **by version**; their unit suites run in the `m` repo (`packages/m`,
`pnpm -r test`), so learn.tg has no package unit target anymore.

What learn.tg exercises here is the integration (below) and the app's own tests. The
current size and per-target count live in
[`apps/web/CONTRIBUTING.md`](../apps/web/CONTRIBUTING.md) (§Coverage Status).

Lo que cubre el núcleo (`m`) sobre R-#246: sellado de la clave con el
secreto PRF y comprobación de que el registro guardado **no contiene la clave
privada**, desbloqueo con un gesto, determinismo entre recargas (misma sal → mismo
secreto), el PIN como respaldo, `auth-failed` con un secreto que no coincide,
`no-prf` y `no-webauthn` sin romper, baja/borrado del sello, un sello que
pertenece a otra billetera, y la confirmación de fondos (L1) del proveedor: pide el
gesto en `eth_sendTransaction`, no lo pide en lecturas ni en `personal_sign`, un
gesto cancelado rechaza con código `4001` sin transmitir, sin passkey deja pasar la
transacción y se puede desactivar con `requireUserVerification: false`.

En `@pasosdejesus/m/wallet/next` tres pruebas cubren el auto-lock por inactividad: tras
`INACTIVITY_LOCK_MS` (una hora) sin actividad la clave se suelta con
`lockReason: 'idle'`, la actividad real de un teléfono lo reinicia
(`visibilitychange` llega a `document`, no a `window` — el defecto de R-#246), y el
✕ de la cabecera marca `'user'`.

The core lives in `m`: its dependencies (`viem` and `fake-indexeddb`) resolve from
the app's `node_modules`, so there is nothing to install here. The
`IndexedDBStorage` behavior and the Node-side import of the built core (E2E,
R-#239) come from `@pasosdejesus/m/wallet`.

`pnpm test` inside a package runs its own script, which forwards to `apps/web` with
the aliases; the Makefile targets and the commands above are the direct path.

## 2. Integration in learn.tg

```sh
cd apps/web
make test-hooks test-components
```

Expected: los objetivos pasan (0 fallas). La mayor parte del tiempo es el montaje de jsdom
por archivo, no las aserciones. El tamaño vigente de la suite y el conteo por objetivo
están en **un solo lugar**:
[`apps/web/CONTRIBUTING.md`](../apps/web/CONTRIBUTING.md) (§Coverage Status).

What these cover:

- `useAuthAddress` solo se **mockea** (`useGuideData`); su precedencia
  (`sessionAddress || inAppAddress || storedAddress`) y los campos `inAppAddress` /
  `isInAppUnlocked` **no** los cubre ninguna prueba directa todavía.
- `WalletSelector` states (mocked `useInAppWallet`) and its use from `Header`
  and `Layout` (both tests mock `@/components/WalletSelector`).
- `useOfflineStatus` and `OfflineBanner` (3 tests each).
- Locking or deleting the in-app wallet signs out (`WalletEventListener`).
- Offline guide reading: `useCachedGuide` (6 tests) and the IndexedDB store
  `lib/offline-guide-db.ts` (4 tests). jsdom has no IndexedDB, so these exercise
  the in-memory fallback; install `fake-indexeddb` to cover the real store.
- Offline crossword queue: `lib/__tests__/offline-queue-db.test.ts` (5) and
  `lib/hooks/__tests__/useOfflineQueue.test.ts` (5).
- Both payment modals tell the user to unlock the wallet when it is locked
  instead of the misleading "Connect and sign with your wallet"
  (`DonateModal.test.tsx` and `CheckoutModal.light.test.tsx`, 4 tests): the amber
  notice appears, the old message does not, and the
  `data-testid="wallet-unlock-request"` button dispatches
  `learn-tg:open-in-app-wallet-dialog`.
- Pre-flight de red antes de pagar: `lib/__tests__/ensure-chain.test.ts` (5) y su
  integración con el proveedor de la billetera in-app
  `lib/__tests__/ensure-chain-in-app.test.ts` (2, con `// @vitest-environment node`
  porque hace cifrado real). Cubre el reporte del operador del 2026-09-27: una billetera
  creada en Celo Sepolia cambia de red y termina pagando en Celo. Es la forma de cubrirlo
  sin mover fondos en mainnet (el sitio de pruebas corre en Celo Sepolia, así que su
  red no discrepa de la billetera y el E2E no reproduce el desajuste).

If a hook test fails to resolve `@pasosdejesus/m/wallet/next` (or the core), the
aliases at the top of `apps/web/vitest.config.ts` are missing. Order matters:
`@pasosdejesus/m/wallet/next` and `@pasosdejesus/m/wallet/storage` must be listed
before `@pasosdejesus/m/wallet`.

## 3. Minimal E2E

`e2e/specs/in-app-wallet.spec.mjs` creates the wallet in `/en/test/wallet`,
unlocks it, signs in with SIWE and checks the session cookie. On the test site
(which serves this branch since 2026-09-15) it passes in ~18 s; it **skips**
instead of failing where that page is not deployed:

```sh
cd apps/web
make test-e2e-wallet                                        # = SPEC=in-app-wallet
CHROME_PATH=/usr/local/bin/chrome make test-e2e-spec SPEC=in-app-wallet
```

`e2e/specs/header-wallet-dialog.spec.mjs` drives the **real header + modal**
instead of `/en/test/wallet`: it opens the wallet from the header, creates one,
closes the modal, checks that reopening starts a fresh flow, unlocks from the
header, signs in with SIWE and verifies that the header **keeps the session
after a reload** (the R-#238 regression where it fell back to "Unlock your
in-app wallet"), then disconnects with `✕`. It passes in ~32 s against the dev
site.

```sh
cd apps/web
CHROME_PATH=/usr/local/bin/chrome make test-e2e-spec SPEC=header-wallet-dialog
```

`e2e/specs/donate-unlock-dialog.spec.mjs` cubre el camino que reportó el
operador el 2026-09-16 ("quise donar y el botón de desbloquear no hacía nada"):
con sesión de la billetera in-app (que queda **bloqueada** tras recargar) abre el
modal de donación del curso, presiona el botón del aviso y exige que el diálogo
de la billetera aparezca **encima** (`elementFromPoint`) con el formulario de PIN.
Acepta `SITE_URL` para apuntar a un servidor local (`next dev -p 4000` sirve
HTTP, mientras que `initTestEnv()` siempre arma `https://`).

```sh
cd apps/web
CHROME_PATH=/usr/local/bin/chrome make test-e2e-spec SPEC=donate-unlock-dialog
SITE_URL=http://localhost:4000 IPDES=localhost PUERTOPRU=4000 CHAIN_ID=11142220 \
  CHROME_PATH=/usr/local/bin/chrome ./bin/m test:e2e donate-unlock-dialog
```

`e2e/specs/biometric-unlock.spec.mjs` (R-#246) cubre el desbloqueo por huella con
un **authenticator virtual de Chrome por CDP** (`WebAuthn.addVirtualAuthenticator`
con `hasPrf: true`, que auto-verifica al usuario como haría Face ID): crea la
billetera desde la cabecera (y responde "sólo con la clave" en el paso de protección
de R-#269, para dejar el gesto a este spec), activa "desbloquear con huella la próxima
vez", recarga —la clave salió de memoria— y comprueba que **un gesto** deja la
billetera lista y que el modal de donación deja de pedir desbloqueo.

El spec parte de una **billetera limpia**: `resetWalletState()` borra el registro de
la billetera y la preferencia de desbloqueo antes de crearla, porque con una
billetera heredada el flujo de creación (y con él el sellado de la huella de
R-#254) no se ejecutaba y la corrida no era determinista (medido 2026-09-24).
También acepta como válida la huella que la **propia creación** ya selló: en builds
anteriores a R-#269 el sellado ocurría en el paso de las 12 palabras, sin pregunta
explícita, y con el authenticator virtual el gesto arranca al abrir el diálogo y se
completa antes de que el botón alcance a verse. Cuando no encuentra ninguna señal
imprime la capacidad del dispositivo
(`isUserVerifyingPlatformAuthenticatorAvailable()`, `getClientCapabilities()`) para
distinguir "el dispositivo no puede" de "la UI no lo ofreció".

```sh
cd apps/web
CHROME_PATH=/usr/local/bin/chrome make test-e2e-spec SPEC=biometric-unlock
```

Dos defectos de R-#244 relacionados: (1) `WalletSelector` devolvía la cabecera
con sesión sin montar `WalletDialog`, el único que atiende
`OPEN_IN_APP_WALLET_DIALOG`, así que el evento no tenía quien lo escuchara; (2)
`WalletDialog` volvía a firmar el SIWE aunque la sesión ya fuera de esa
billetera, y el `window.location.reload()` posterior aterrizaba con la clave
fuera de memoria (billetera bloqueada otra vez): un ciclo en el que la donación
nunca se podía completar.

**Versión mínima de `m` (F-#300).** El firmante del núcleo resolvía `viem` con
`loadFromProject` (`createRequire`), que solo existe en Node, así que en el navegador la
billetera no se creaba ni se desbloqueaba. Corregido en **`m@0.37.20`**: el campo `browser`
de `@pasosdejesus/m` mapea `dist/wallet/signer-runtime.js` a la variante con `import`
estático de `viem`. Con versiones anteriores los specs de esta página quedan en rojo; el
catálogo de learn.tg fija hoy `^0.52.0` (las mejoras de REQ/76 entraron en `0.41.1`:
`onSignedIn`, peers de UI, dobles de shadcn, gesto automático y `@types/node` sólo donde el
motor lo necesita; el mínimo histórico para este defecto sigue siendo `0.37.20`).

**Receta local (esta VM sí puede servir):** `bin/dev` levanta
`http://localhost:4000` y los specs aceptan `SITE_URL`, así que se pueden correr
**sin desplegar** (`doc/environments.md`). Medido el 2026-09-28 con `next dev`:

```sh
cd apps/web && bin/dev            # en segundo plano
export SITE_URL=http://localhost:4000 IPDES=localhost PUERTOPRU=4000 CHAIN_ID=11142220
export CHROME_PATH=/usr/local/bin/chrome
node e2e/specs/in-app-wallet.spec.mjs          # 0 failures (75 s)
node e2e/specs/header-wallet-dialog.spec.mjs   # 0 failures (144 s)
node e2e/specs/biometric-unlock.spec.mjs       # 0 failures (85 s)
```

Dos avisos de la corrida local: (1) la **primera** visita a cada ruta compila bajo
demanda y puede agotar el `timeout` de 60 s de un `waitForFunction` (medido: la
primera corrida de `in-app-wallet` falló en el SIWE y la segunda pasó; conviene
calentar la página antes o repetir); (2) `donate-unlock-dialog` **no** se puede
correr en local porque el botón "Donar a este curso" sólo aparece en una página de
curso con **bóveda creada** (`sData.vaultCreated`) y la base local no tiene bóvedas:
el paso final falla por entorno, no por código.

`e2e/specs/offline-crossword.spec.mjs` (R-#242) fills the crossword at
`/en/gdcluster/guide1/test`, submits it offline, checks the `offline-pending`
indicator, reloads and waits for the queue to drain. It needs **no** service
worker, so it also works against a dev server; it signs in with the core through
`e2e/helpers/in-app-wallet.mjs` (R-#239).

It must end with a real NextAuth **session cookie** (there is no API token since
R-#233 Phase 2), so any Node-side call has to forward the `Cookie` header
captured from the browser context.

`e2e/specs/offline-guide.spec.mjs` visits `/en/gdcluster/guide1` online, goes
offline, reloads and checks that the guide is still readable and that the
offline banner shows. It needs the service worker (a **production build**: the
deployed site, or `make all` + `bin/start` locally) and it **skips** when the site
has none:

```sh
cd apps/web
make test-e2e-offline      # = SPEC=offline: corre offline-guide y offline-crossword
CHROME_PATH=/usr/local/bin/chrome make test-e2e-spec SPEC=offline-guide
```

Medido el 2026-09-21 contra el test site con el build de `make prod`: los dos specs
en **0 failures** (el worker se registra y controla la página, la guía se sirve de
`learntg-pages` sin conexión, 289 caracteres, con el banner, y vuelve a cargar al
recuperar la conexión). En local con `make all` + `bin/start` y
`SITE_URL=http://localhost:4000` el spec también recorre el camino completo, pero
la guía sale corta porque el curso GD es premium y la billetera local no tiene
entitlement.

## 4. Manual: service worker, manifest and offline

Prerequisites: a **production build** deployed (the site, or a dev instance
started with `make all` + `bin/start`), Chrome on a phone (or desktop Chrome with
device emulation). A plain `next dev` instance will not do: next-pwa disables
cache and precache in development, so there is no offline to test (see
`doc/pwa-developer-guide.md`).

1. Open `https://learn.tg/<lang>` and reload once. The service worker is
   registered by `components/ServiceWorkerRegistrar.tsx` (`skipWaiting: true`,
   and `NEXT_PUBLIC_PWA_ENABLED=1` because the build does not set
   `NEXT_PUBLIC_PWA_DISABLE`). On a dev server the worker also registers, but it
   is `NetworkOnly`: offline only works on a production build.
2. DevTools > Application > Service Workers: `sw.js` is activated.
   Application > Manifest: name "Learn.tg - Learn through games", icons
   `/icons/learntg-*.png`.
3. Install: Chrome menu > "Add to Home Screen" / install icon in the address
   bar. The app opens standalone (`display: standalone`).
4. Visit `/en` and `/en/gdcluster/guide1` while online (they get cached).
5. Network throttling > Offline (or airplane mode), then reload `/en`: the page
   still renders from cache (`NetworkFirst` for `/[en|es]/*`, 24 h).
6. Navigate to `/offline`: the fallback page is shown. Uncached navigations show
   it automatically (`fallbacks.document`).
7. With the connection still off, the offline banner ("You are offline. Your
   progress will be saved locally.") shows at the top of every page that uses
   the app shell (`components/Layout.tsx`).
8. Check that `/api/*` POST/PATCH/DELETE are never served from cache
   (`NetworkOnly`).
9. **Downloaded course (R-#256)**, automated in
   `e2e/specs/offline-course-download.spec.mjs` (skips itself when the feature is
   not deployed): on `/en/web3-and-ubi` (free, non-category-B) press "Download for
   offline", wait for the confirmation, then with the network off open
   `/en/web3-and-ubi/guide5` — a guide **never** visited online. The spec also
   reads the IndexedDB record to check that the stored crossword carries no
   answers. Manually: DevTools > Application > IndexedDB > `learn-tg-offline`,
   stores `courses` (one record per course and language: guides, wallet, revision,
   size) and `guides` (the HTML of each guide). Deleting the wallet or
   disconnecting must remove the copies of paid and category B courses while the
   `pending` store keeps its queued answers.

To discard stale cached pages after deploying changes: DevTools > Application >
Storage > "Clear site data", or unregister the service worker.

## 5. Manual: offline crossword (R-#242)

No service worker needed: this works on a dev server too.
**Automatizado** en `e2e/specs/offline-crossword.spec.mjs` (0 fallas el 2026-09-21 contra el dev
site): resuelve el crucigrama con las respuestas de `resources/en/gdcluster/guide1.md`, lo envía
sin conexión, comprueba la cola en IndexedDB, la ve drenarse al volver la conexión y **afirma la
recompensa** — el servidor responde 200 y paga (medido: 0.75 USDT + 3.75 SLEARN) con
`guide_usuario.points` pasando de 0 a 1 (`/api/guide-status` antes y después). Los pasos de abajo
quedan como el procedimiento humano:

1. Open `https://learn.tg:9001/en/gdcluster/guide1/test` while online; the puzzle
   is stored in `localStorage` (`crossword-state-<address>`).
2. Turn the connection off and reload: the puzzle is restored without network.
3. Solve it and press submit: instead of an error you get "Sin conexión: tu
   respuesta quedó guardada y se enviará sola cuando vuelvas a tener conexión."
   and a counter `N respuesta(s) guardada(s) sin conexión, pendiente(s) de enviar.`
4. Turn the connection back on: the queue is replayed automatically (watch the
   counter disappear) and the backend processes the reward as usual.
5. If a replayed answer keeps failing it is retried up to five times, then
   dropped (see `MAX_ATTEMPTS` in `lib/offline-queue-db.ts`).

## 6. Troubleshooting (OpenBSD/adJ)

- `CHROME_PATH=/usr/local/bin/chrome` for the browser specs (the m docs also
  mention `/usr/local/bin/chromium`; this VM has `chrome`).
- Browser specs need `IPDES=learn.tg PUERTOPRU=9001 CHAIN_ID=11142220`; running a
  spec directly with `node` does not read them from the Makefile.
- If Puppeteer hangs, remove `/tmp/puppeteer*`.
- A service worker makes "I changed the code but the browser still shows the old
  page" the most likely failure: clear site data before blaming the build.
- Do not run `pnpm build` (or `make all`) while the test site is serving requests
  or while the E2E suite runs: the shared machine has 16 GB RAM and a build
  competes with production.

## 7. Budget

| Layer | Time | Memory |
|-------|------|--------|
| Package units (React layer) | ~15 s | <1 GB |
| Integration (`make test-hooks test-components`) | ~2 min | <1 GB |
| Minimal E2E | ~30 s | <1 GB |
| Manual PWA / offline guide / offline crossword | minutes | - |
