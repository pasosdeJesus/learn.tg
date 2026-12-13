# Environments and Wallets

> "Whatever you do, work at it with all your heart, as working for the Lord,
> not for human masters." (Colossians 3:23)

Operational map of the environments (sites), wallets, and local run modes for
learn.tg. Read this before editing `apps/.env`, deploying, or running the
stack locally.

> **Rails is not needed to run learn.tg.** Neither the live site, local
> development, nor the test suites use it (R-#233): the catalog, auth and rewards
> are served by Next.js. Rails is a **separate application** kept only as an
> on-demand backoffice; see *Rails backoffice* below.

## Names

Three places, three names. Use them consistently in documentation, issues and chat
(they are the ones a new contributor or an agent has to recognise):

| Nombre | English | Qué es | Dónde corre |
|---|---|---|---|
| **Sitio de producción** | production site | `https://learn.tg`, cadena Celo (42220) | Servidor físico remoto (no esta VM) |
| **Sitio de pruebas** | test site | `https://learn.tg:9001`, Celo Sepolia (11142220) | Servidor físico remoto (no esta VM) |
| **Entorno local** | local environment | `http://localhost:4000` (`cd apps/web && bin/dev`) | Esta VM, el sandbox del agente |

- **Sitio de pruebas** y no «sitio de ensayos»: en una plataforma educativa «ensayo» es
  *essay* (contenido de un curso), así que el nombre sería ambiguo. «Sitio de pruebas» es
  inequívoco al hablar de infraestructura; en el código y en las rutas, «prueba» es el
  cuestionario de una guía (`/guide1/test`), por eso **nunca se abrevia a «las pruebas»**:
  siempre «el sitio de pruebas».
- Ninguno de los dos sitios remotos se llama «servidor de desarrollo»: `develop`, `dev server`
  y `bin/dev` son el **entorno local**.
- `doc/e2e-testing.md`, `AGENTS.md` §4b trap 4 y los README usan estos mismos nombres.

## Environments

| | Production | Test |
|---|---|---|
| Nombre | Sitio de producción | Sitio de pruebas |
| Server | own physical machine | own physical machine |
| URL | `https://learn.tg` | `https://learn.tg:9001` |
| Celo network | `celo` (chain 42220) | `celoSepolia` (chain 11142220) |
| Rails admin API (optional) | `https://learn.tg:3250/learntg-admin` | `https://learn.tg:3500/learntg-admin` |
| Next.js API | same host | same host (`:9001`) |
| Wallets | one per role (below) | single wallet for all roles |
| Data | real users | test data |

**La red decide qué billetera sirve.** La app fija su red con `NEXT_PUBLIC_NETWORK`
(`lib/app-chain.ts` → `getAppChain()`). Una billetera **in-app** puede cambiar de red
(`wallet_switchEthereumChain` mueve la red que declara entre Celo y Celo Sepolia: la llave es
la misma), así que una billetera creada en el sitio de pruebas **sí puede pagar** en
producción desde que el pago hace el pre-flight de red (`lib/ensure-chain.ts`). El pre-flight
también cambia la red de una billetera externa cuando puede y, si el cambio no se aplica, lo
explica en el modal en vez de dejar caer el error de viem (reporte del operador, 2026-09-27).

The Rails admin app listens on a **different port per environment** (both under
`https://learn.tg`, behind nginx): **`:3250` in production** and **`:3500` in
the test site**. The `:3500` port is the one used by the frontend quickstart proxy
(`NEXT_PUBLIC_API_BASE=https://learn.tg:3500/learntg-admin`). The course list and
detail are served by the app itself (`/api/course-catalog`, R-#233 §4.4), so the
public site no longer depends on those Rails ports. Rails is therefore a
**separate, optional application**: run it only for backoffice (MSIP/Devise)
work; neither the site nor its tests need it (see *Rails backoffice*).

Chain IDs confirmed by the E2E suites: specs targeting `https://learn.tg`
report `chain: 42220` (mainnet), specs targeting `https://learn.tg:9001`
report `chain: 11142220` (Sepolia).

### Who runs what — and who can deploy

Both sites above run on **other machines**. This VM (where the agent works) has
**no access to either**: the agent cannot deploy to `learn.tg` or to the official
test site `learn.tg:9001` (no shell there), and Git writes (`commit`,
`push`, `tag`) are reserved for the human operator (`AGENTS.md` §7). A change
reaches the test site **only when the operator deploys the branch**; until then the
test site keeps serving the previous build, so a fix can be in the tree and still
not be visible in a manual test there.

The agent's own sandbox is **`http://localhost:4000`** (`cd apps/web &&
bin/dev`, on this VM), used for unit/E2E/smoke checks. It is **not** the official
test site and is **not** a place for the operator's manual testing.
`bin/dev` runs `make engines-dist` first and **aborts on failure** (a stale
`dist/` would otherwise be served along the new app), so a broken engine surfaces
before the server starts.

**The deploy must rebuild the engines.** `packages/*/dist` (and the vendored
`packages/generated/*/dist`) is not in git: `make all`
/ `make prod` run `pnpm i` and then `engines-dist` before the build, and a build that
skips it serves stale engine
code with the new app (or vice versa). `engines-dist` compiles the app's engines
(`diligent`, `rewards`, `gdcluster`) **and** the copies vendored from `m` (`generated/msip`,
`generated/wallet`, R-#285/R-#265) — a fresh checkout fails to resolve
`generated-msip` / `generated-wallet` without it. **`pnpm i` must run before
`engines-dist`**: `generated-wallet` imports `generated-msip`, which only resolves
through the `node_modules` link that the install creates
(`link:packages/generated/msip`); compiling first fails with
`TS2307: Cannot find module 'generated-msip'`. Measured 2026-10-15: the test site's
`make all` failed there because `engines-dist` used to run before the recipe's
`pnpm i` (fixed in the Makefile). That mismatch is a **runtime**
error, not a
compile one. Measured 2026-09-20: after a deploy the test site could not create an
in-app wallet (the e2e specs waited forever for the recovery words and the test page
logged "The password must have at least 8 characters") because the deployed
the wallet React layer still passed `pin` to the renamed core
(`@pasosdejesus/m/wallet`), which expects
`password`; rebuilding the engines fixed it. If a wallet spec fails right after a
deploy, check `engines-dist` before the code.

**Every engine served from `dist/` declares `prepare`.** Each `packages/*` (and
`packages/generated/*`) whose `exports` point at `dist/` carries
`"prepare": "npx tsc -b --force"`, so `pnpm install` already compiles it. The rule
exists because of the 2026-12-03 outage: `diligent` ran the migrations but the
package had no `prepare`, so on the dev checkout `bin/m db:migrate` (which imports
the engine's migration factory) failed right after a `pnpm install` with no build.
A unit test guards it (`apps/web/lib/__tests__/engine-prepare.test.ts`).

### Settings that live on the machine that serves the site, not here

`apps/.env` on this VM feeds the **sandbox** (`http://localhost:4000`) and the
scripts run from here. Each deployed site reads **its own** environment (the
operator s), so a variable added here does not reach `learn.tg:9001` or
`learn.tg`, and the other way around. These matter:

| Group | Where it must be set | What happens when it is missing on the site |
|---|---|---|
| `CLAIMS_AUDIENCES`, `CLAIMS_SECRET_<AUD>`, `CLAIMS_ISSUER` | The machine serving the site (its `.env` or process environment), then restart (no rebuild: they are read at runtime) | `/api/claims` answers `404 unknown_audience` (fail closed). `CLAIMS_ISSUER` is per environment: `https://learn.tg` in production, `https://learn.tg:9001` on the test site |
| `AUTHORIZED_VERIFIERS` (partner signers) | Same machine | Partner-signed routes answer `403 Unauthorized partner` even with a valid signature. `*` works on the test site and is ignored only on `IS_PRODUCTION` (`NEXT_PUBLIC_AUTH_URL=https://learn.tg`) |
| `NEXT_PUBLIC_*` (contract addresses aside, see *Contract addresses*) | Baked at **build** time | The site keeps serving the previous bundle until `make prod` runs there |

`doc/claims-emitter.md` §4 lists the claims variables. The secret is per site and
is **shared with that site's server** (HS256), so it is copied over a secure
channel and never committed. To check one is loaded on the serving machine without
printing it:

```sh
cd apps/web && node -e "
const d = require('dotenv').config({ path: '../.env' }).parsed || {}
console.log('audiencias:', d.CLAIMS_AUDIENCES || 'MISSING')
console.log('secreto sivel3:', (d.CLAIMS_SECRET_SIVEL3 || '').length + ' chars')
"
```

Rotation is per site: change `CLAIMS_SECRET_<AUD>` on that machine and restart; the
other sites keep working, and the tokens issued with the old secret die within
5 minutes (`doc/claims-emitter.md` §5).

From this VM the only way to test those settings is over HTTPS against the site:
the agent can sign with the partner key of the sandbox when that address is the one
listed on the serving machine (`SIVEL_ADDRESS` here points at the local test
wallet), but it cannot read or set their environment.

## Wallets

### Production — one wallet per role

`apps/.env` (see `apps/.env.example`) defines a **separate wallet per role**
on mainnet:

| Role | Private key env | Public address env |
|---|---|---|
| Backend (scholarship payer) | `PRIVATE_KEY` | `NEXT_PUBLIC_ADDRESS` |
| Churches fund | `CHURCHES_WALLET_PRIVATE_KEY` | `NEXT_PUBLIC_CHURCHES_WALLET_ADDRESS` |
| Referral rewards | `PRIVATE_KEY_REFERRAL_WALLET` | `NEXT_PUBLIC_REFERRAL_WALLET_ADDRESS` |
| pdJ treasury | — | `NEXT_PUBLIC_PDJ_TREASURY_ADDRESS` |
| UBI fund | — | `NEXT_PUBLIC_UBI_WALLET_ADDRESS` |
| Reserves | — | `NEXT_PUBLIC_RESERVE_MULTISIG_ADDRESS`, `NEXT_PUBLIC_LEARN_TG_RESERVE_ADDRESS`, `NEXT_PUBLIC_STABLE_SL_RESERVE_ADDRESS` |
| Verifier (admin) | — | `NEXT_PUBLIC_VERIFIER_WALLET` |

`.env.example` states: *"Separate wallet addresses (set to different addresses
for mainnet)"*.

### Test site — single wallet

The test site (`https://learn.tg:9001`) uses **one wallet** for all
roles. In the local `apps/.env`, every address collapses to the same account
(backend = treasury = referral = churches = verifier).

Note: the remote dev server exposes its own addresses via the API (e.g. the
churches fund endpoint returned `0x01a72816…`, distinct from the local
wallet), so the remote dev server's own `.env` may differ from this repo's
`apps/.env`.

### The local `.env` wallet (this machine)

The `apps/.env` in this repo holds a **different** wallet from the site
wallets:

- Address: `0x84272a6dd0D5fE9ea2Ab28Cf96e72f4F7da00C5C` (`NEXT_PUBLIC_ADDRESS`)
- Private key: `PRIVATE_KEY` (`0x81b9…`) — the "Hardhat test key" used by the
  E2E suites.
- Registered on **both** the test site and production.
- On the test site it is a **verifier** (confirmed by
  `e2e/smoke/prerequisites.spec.mjs`: "Verifier confirmed", 3 configured). It
  has a dev profile (userId 191, "DS Dev", profile score 75) and can claim
  CELO UBI (0.75 CELO, mined on Sepolia).
- It has been used for deployment tests: `bin/deploy*` scripts read
  `PRIVATE_KEY`, and `doc/deploy-credentials.md` uses it for `MINTER_ROLE`.

## Local run modes

Rails is **not** a mode here: learn.tg runs on Next.js alone and neither the
site nor its tests use Rails (see *Rails backoffice* below). Pick the lightest
mode that covers your change:

| Mode | Needs | Use it for |
|---|---|---|
| 1. Frontend-only (proxy) | Node only | UI work; `/api` proxied to the test site |
| 2. Next-only (no Rails) | DB | API, auth and rewards against the shared PostgreSQL |
| 3. Local browser / PWA | Node (+ Chrome) | Service worker, offline, install prompt |

### 1. Frontend-only (proxy to the test site) — light

Run only the Next.js client and proxy API requests to the test site.

`apps/.env` (default in this repo):

```
NEXT_PUBLIC_API_URL=https://learn.tg:9001/api
NEXT_PUBLIC_API_BASE=https://learn.tg:3500/learntg-admin
```

```sh
cd apps/web
bin/dev          # Next.js on http://localhost:4000
```

`next.config.ts` rewrites `/api/* → ${NEXT_PUBLIC_API_URL}/:path*`, so the
local frontend uses the remote dev backend for courses, auth, and rewards.
Useful for UI-only frontend work. No database, no Rails, no blockchain writes
needed locally.

### 2. Next-only (no Rails) — how the site runs today

Since R-#233 (Phase 1 + §4.4 + Phase 2, 2026-09-15) the **public site does not
call Rails at runtime**: the course catalog comes from Next
(`/api/course-catalog`), the verifier admin UI uses Next's `/api/admin/*`, and
every authenticated call is same-origin with the NextAuth session cookie (no API
token, no Rails session). Verified on dev with Rails stopped: `prerequisites`
6/6, `fresh-wallet-first-connect`, `ux-mobile-menu`, `premium-course-checkout`
and `full-flow` all green.

Requirements:

- `NEXT_PUBLIC_API_URL` **empty** (otherwise `next.config.ts` proxies `/api/*`
  to that host). `NEXT_PUBLIC_API_BASE` is unused by app code.
- The shared PostgreSQL DB is the integration point; new schema changes are
  Next-side migrations (`bin/m db:migrate`).
- **One PostgreSQL pool per process.** `.config/kysely-db.ts` builds a single
  `Kysely` over one `pg.Pool`, kept on `globalThis` so it survives `next dev` module
  reloads and is shared by every route bundle (`PG_POOL_MAX`, default 10; idle 30 s,
  connect timeout 10 s). Routes must **never** call `db.destroy()`: it would close the
  shared pool (`Cannot use a pool after calling end on the pool`). A pool per request
  (the previous pattern) exhausted PostgreSQL's connections under load; see
  `@pasosdejesus/m`'s `wba` README, "Connection lifecycle".

Rails is kept only as an on-demand backoffice (MSIP UI + Devise on `:3250`
prod / `:3500` dev, `usuarios#foto`, its historical migrations). The
`rails-health` smoke skips when Rails is down unless `RAILS_CHECK=1`; see
R-#233 §8 for the plan and pending decisions.

**Production runs without Rails since 2026-09-15**: the operator stopped the
service that day and **removed it from `/etc/rc.conf.local`**, so it does not
start at boot any more. Verified against `https://learn.tg` with Rails down:

- Pages 200: `/`, `/en`, `/es`, `/en/transparency`, `/en/leaderboard`,
  `/en/web3-and-ubi/guide1`, `/en/gdcluster/guide1`; APIs:
  `/api/course-catalog` and `/api/course-catalog/1` return the real catalog
  (served by Next, so `NEXT_PUBLIC_API_URL` is empty as required).
- SIWE on chain 42220 works: `/api/auth/session` returns the address,
  `/api/profile`, `/api/notifications`, `/api/referral/code` and
  `/api/user-transactions/<userId>` answer 200 with the session cookie, and 401
  without it (no token anywhere).
- `GET /api/auth/token` (removed in R-#233 Phase 2) 404s/falls through to
  NextAuth, which confirms the deployed code is the Rails-free one.
- Read-only smokes green: `landing-page` 3/3, `leaderboard`,
  `verification-timezone` 4/4, `pastor-bonus` 6/6 (churches fund 282.15 SLEARN).
- The app code has no runtime reference to Rails (`NEXT_PUBLIC_API_BASE`,
  `learntg-admin`, `:3250/:3500`, `proyectosfinancieros`) and it has no mailer.

What is lost while Rails is stopped: the MSIP backoffice UI (`:3250`), anything
that used it for data fixes or `usuarios#foto`, and any email sent from Rails
(Devise resets). Verifier work is unaffected: it lives in the Next admin UI
(`/{lang}/admin` → `/api/admin/*`, e.g. `/api/admin/check-verifier`).

### 3. Local browser / PWA testing (`bin/dev` + Chrome)

The app (and most of the PWA) can be exercised in a local browser without
deploying to the test site. This is how the service worker registration, the
manifest and the install prompt were first checked (2026-09-15).

This local server is the **agent's sandbox** (and where local E2E specs are run);
it is not the official test site (`learn.tg:9001`, another machine, see
*Who runs what* above) and the operator does not need it for manual testing.

```sh
cd apps/web
bin/dev          # Next.js on http://localhost:4000 (PORT in apps/.env)
```

- **`ulimit -d` must be ≥ 7 GB** and `bin/dev` enforces it (it aborts
  otherwise). The agent's shell (mvdan/sh) does **not** support `ulimit -d`
  ("unsupported builtin"), so start it through the system `ksh`:
  `/bin/ksh -c 'ulimit -d 7340032; exec bin/dev'`. In an interactive ksh,
  `ulimit -d 7340032 && bin/dev` works directly.
- **Open `localhost`, not `127.0.0.1`.** `authorize()` in
  `app/api/auth/auth-options.ts` accepts `learn.tg`, `learntg.pdj.app` and their
  `:9001`, plus — outside production — `localhost`, `localhost:4000` and
  `localhost:4300`. SIWE signs `window.location.host`, so the host you type is the
  host inside the signed message; anything else fails the check.
- Chrome treats `http://localhost` as a **secure context**, so the service worker
  registers and the install prompt can appear **over plain HTTP**: no certificate
  is needed for local PWA checks.
- **The worker is generated locally too** (next-pwa is only disabled with
  `NEXT_PUBLIC_PWA_DISABLE=1`), so `bin/dev` serves `/sw.js` and
  `components/ServiceWorkerRegistrar.tsx` registers it. Locally you can verify:
  DevTools > Application > Service Workers (`sw.js` activated, page controlled),
  the manifest (`/manifest.webmanifest`), the icons and the install prompt.
  `next.config.ts` also sets `allowedDevOrigins: ['learn.tg', '127.0.0.1']`.
- **Offline cannot be tested on a dev server**: `next-pwa` forces `NetworkOnly`
  in `next dev` (no cache, no precache). For offline, stop the dev server (the
  Makefile `build-guard` refuses to build while `next dev` runs), run `make all`
  and start with `bin/start`.
- `NEXT_PUBLIC_PWA_DISABLE=1 bin/dev` builds with the PWA off; that is how to
  verify the cleanup path (the registrar unregisters any leftover worker and
  deletes its caches), and it is also what the unit tests of
  `ServiceWorkerRegistrar` cover.
- For local **HTTPS** (needed to test from another device, e.g. a phone) use
  `pnpm dev` (the package script), which listens on `:4300` with the certificate
  in `../../.cert/` (`llave.pem`, `cert.pem`). A phone on the LAN still needs its
  host added to the `authorize()` allowlist, or the SIWE check rejects it.
- What the local instance talks to comes from `apps/.env`: with
  `NEXT_PUBLIC_API_URL` empty it serves `/api` from the shared PostgreSQL DB
  (run mode 2); set `NEXT_PUBLIC_API_URL=https://learn.tg:9001/api` to proxy to
  the test site instead (run mode 1).

**Driving the browser from Node.** The E2E helpers (`@pasosdejesus/m/e2e`)
resolve from `apps/web`, so a throwaway script placed inside the app
(`e2e/tmp-*.mjs`, not committed — see `e2e/tmp-hyd-probe.mjs`) can drive the local
instance step by step:

```sh
cd apps/web
CHROME_PATH=/usr/local/bin/chrome IPDES=localhost PUERTOPRU=4000 CHAIN_ID=11142220 \
  node e2e/tmp-mi-prueba.mjs
```

`SITE_URL` + `NEXT_PUBLIC_AUTH_URL` are the alternative to `IPDES`/`PUERTOPRU`.

**The E2E specs also run against the local instance** (no dev-site deploy needed).
The helper of `m` fixes `base` as `https://${IPDES}:${PUERTOPRU}`, so each spec
resolves its target with `resolveSiteTarget(env)` (`@pasosdejesus/m/e2e`),
which honours `SITE_URL` and derives `host`/`domainPort` from it (the SIWE must
sign the host you actually visit, R-#233). Recipe:

```sh
cd apps/web
NEXT_PUBLIC_PWA_DISABLE=1 bin/dev            # http://localhost:4000
bin/warmup-local.mjs                          # 24 rutas, secuencial
SITE_URL=http://localhost:4000 IPDES=localhost PUERTOPRU=4000 CHAIN_ID=11142220 \
  CHROME_PATH=/usr/local/bin/chrome node e2e/specs/<spec>.spec.mjs
```

Return the exit code: a spec that prints `❌` and exits 0 is a bug of the spec
(`doc/e2e-testing.md`). Measured 2026-09-21 on this VM (all of them exit 0):
`header-wallet-dialog`, `in-app-wallet`, `auth-session`,
`church-persistence`, `ux-mobile-menu`, `connect-wallet-flow`,
`wallet-event-disconnect`, `fresh-wallet-first-connect`. Whose fail locally and
why: `profile-data` and `admin-dashboard` hit the navigation race known from
https://github.com/pasosdeJesus/learn.tg/issues/213
(`Execution context was destroyed`), `town-autocomplete` needs data/keys the dev
site has (`Failed to fetch`), `offline-guide` needs a production build and
`offline-crossword` leaves one answer queued locally (the replay needs the rewards
stack). So: **use local for the UI/session specs** and the test site for the specs
that write on-chain or need the deployed content; the throwaway script remains the
fastest path for a one-off UI probe.

Note: `page.waitForTimeout()` no longer exists in the bundled Puppeteer
(24.x); use a small `sleep()` helper.

### HTTPS local (opcional, nginx)

`http://localhost` ya es contexto seguro para Chrome (service worker y WebAuthn
funcionan sin TLS: medido el 2026-09-21, el desbloqueo con passkey se completó en
`http://localhost:4000`), así que los specs corren en HTTP. HTTPS solo hace falta
para probar desde otro dispositivo, o para reproducir el proxy del test site
(`Host $http_host` y el upgrade de `/_next/hmr`, ver `doc/siwe-auth-flow.md` §4).
Alternativa sin root: `pnpm dev` (HTTPS en `:4300` con el certificado de `.cert/`).
Con nginx hay que agregar a `/etc/nginx/nginx.conf`, dentro del bloque `http {}`
(requiere root: `doas nginx -t && doas nginx -s reload`):

```nginx
server {
    listen       4300 ssl;          # authorize() ya permite localhost:4300
    server_name  localhost;
    ssl_certificate      /var/www/adJ-ia/learn.tg/.cert/cert.pem;
    ssl_certificate_key  /var/www/adJ-ia/learn.tg/.cert/llave.pem;

    location / {
        proxy_pass         http://127.0.0.1:4000;   # bin/dev o bin/start
        proxy_http_version 1.1;
        proxy_set_header   Upgrade $http_upgrade;   # /_next/hmr (sin esto Next 16 no hidrata)
        proxy_set_header   Connection "upgrade";
        proxy_set_header   Host $http_host;         # NO $host: el puerto entra en el SIWE
        proxy_set_header   X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;
        proxy_read_timeout 300s;
    }
}
```

Notas para OpenBSD/adJ: el nginx del paquete usa `/var/www` como prefijo (los
`error_log` y temporales relativos se resuelven ahí) y necesita root, así que un
nginx de usuario no sirve; el certificado debe ser legible por el usuario de nginx;
y cualquier puerto distinto de `4300` hay que agregarlo al allowlist de
`authorize()` (no producción: `localhost`, `localhost:4000`, `localhost:4300`).
Prueba:

```sh
SITE_URL=https://localhost:4300 IPDES=localhost PUERTOPRU=4300 CHAIN_ID=11142220 \
  CHROME_PATH=/usr/local/bin/chrome make test-e2e-spec SPEC=header-wallet-dialog
```

Cambiar `$http_host` por `$host` en ese bloque es la forma de reproducir el fallo
`DOMAIN_MISMATCH` documentado en `doc/siwe-auth-flow.md` §4.

## Rails backoffice (separate application, optional)

`servidor/` (Ruby on Rails) is **not** part of running learn.tg and **not** a
local mode of it: the platform runs on Next.js alone (R-#233) and neither the
site nor its tests run or require Rails. It is a **separate application**, kept
only as an on-demand backoffice (MSIP UI + Devise, data fixes, `usuarios#foto`,
its historical migrations). Run it only for that work.

Verified on this VM (adJ/OpenBSD 7.8, Ruby 3.4.9, PostgreSQL 17.9). The
database `learntg_des` already exists (132 tables); the DB credentials come
from `apps/.env` (`PGUSER=learntg`, `PGPASSWORD`, `PGDATABASE=learntg_des`).

Setup steps, in order:

```sh
# 1. servidor/.env from the plantilla, using apps/.env DB data
cd servidor
cp .env.plantilla .env
# edit: BD_CLAVE=<PGPASSWORD from apps/.env>, BD_USUARIO=learntg,
#       BD_DES=learntg_des, BD_SERVIDOR=/var/www/var/run/postgresql,
#       DIRAP=/var/www/adJ-ia/learn.tg/servidor/, IPDES=127.0.0.1

# 2. Install native gems (bundler install fails at `chown root:bin`; use
#    `doas gem install -N --install-dir <BUNDLE_PATH>/ruby/3.4/ ...`, which
#    works from any shell). Native gems: bcrypt bootsnap libxml-ruby pg puma
#    nio4r unicorn kgio raindrops sassc ffi msgpack redcarpet bindex
#    websocket-driver etc.
doas gem install -N --install-dir /var/www/adJ-ia/bundler/ruby/3.4/ bcrypt -v 3.1.22
doas gem install -N --install-dir /var/www/adJ-ia/bundler/ruby/3.4/ pg -v 1.6.3
doas gem install -N --install-dir /var/www/adJ-ia/bundler/ruby/3.4/ libxml-ruby -v 5.0.6
# ... (zsh users may use the `gemil` helper instead; not required)

# 3. rbsecp256k1 needs autotools + GNU libtool:
doas pkg_add -I autoconf-2.69p3 automake-1.16.5p0 metaauto-1.0p4 libtool-2.4.2p3
AUTOMAKE_VERSION=1.16 AUTOCONF_VERSION=2.69 doas gem install -N --install-dir /var/www/adJ-ia/bundler/ruby/3.4/ rbsecp256k1 -v 6.0.0
bundle check   # -> "The Gemfile's dependencies are satisfied"

# 4. JS deps + asset build
CXX=c++ yarn install
bundle exec bin/rails msip:enlaces_motores   # engine asset symlinks
yarn build:css                                # postcss -> app/assets/builds/application.css
yarn build                                    # esbuild -> app/assets/builds/*.js
bundle exec bin/rails assets:precompile

# 5. Run the server (must be via `bundle exec`; dotenv lives in the bundle
#    path, not the system gem path). Use R=f to skip the heavy setup steps.
ulimit -d 7340032 && R=f bundle exec ./bin/corre
# -> Puma on http://127.0.0.1:3000, admin at /learntg-admin
```

Important details discovered while verifying:

- **`ulimit -d` must be >= 7 GB** (`bin/corre` needs the memory for Rails +
  assets; `bin/dev` enforces the same limit for Next).
- **`bin/corre` must run via `bundle exec`** — plain `./bin/corre` fails with
  `cannot load such file -- dotenv` because `BUNDLE_DISABLE_SHARED_GEMS=true`
  puts gems in `/var/www/adJ-ia/bundler`, not the system path.
- **No asset load-path config needed.** sprockets-rails auto-adds every
  existing directory under `app/assets/` to the load path at boot
  (`existent_directories`). So once `yarn build` creates `app/assets/builds/`,
  `stylesheet_link_tag "application"` resolves to the built `application.css`.
  Just start the server *after* `yarn build` (the normal `bin/corre` flow
  already does). `R=f` skips `yarn build`, so a fresh-checkout `R=f` run 500s
  until `yarn build:css` + `yarn build` run once and the server restarts.
- **`R=f` skips asset building**, so the first run needs the `msip:enlaces_motores`
  + `yarn build:css` + `yarn build` steps done manually (or run `bin/corre`
  without `R=f` once).

This setup is memory/CPU intensive and not pre-provisioned in the shared VM:
no `servidor/.env`, no DB credentials in env, native gems and JS deps missing.
It must be set up once before first run.

## Contract addresses

Contract addresses are **not** read from `.env`. They come from:

- `@pasosdejesus/mpdj/blockchain/ecosystem-addresses` — `SLEARN_ADDRESSES`
  (helper `deployments` en el motor `@learn-tg/rewards`, https://gitlab.com/pasosdeJesus/m/-/work_items/35 — `packages/rewards/src/lib/deployments.ts`)
- `@pasosdejesus/mpdj/blockchain` — credentials (SBTs)
- `@pasosdejesus/m/blockchain/deployments` (`readDeployment()`) reading
  `apps/contracts/deployments/<Contract>/<network>.json` — vaults
  (`LearnTGVaults` V3/V4/V5), `ClusterFunds` (V1) y `ClusterFundsV2` (https://github.com/pasosdeJesus/learn.tg/issues/214;
  la app opera con V2)

> En Celo Sepolia esas direcciones se pueden forzar con
> `NEXT_PUBLIC_SLEARN_TESTNET` y `NEXT_PUBLIC_USDT_TESTNET` (en mainnet mandan las
> canónicas). Los nombres viejos `NEXT_PUBLIC_{SLEARN,USDT}_ADDRESS` los ignora
> `mpdj` >= 0.3.0; `make all` corre `bin/m env:check`, que avisa si quedó el nombre
> viejo en `apps/.env`.

> `apps/contracts/deployments/` está en `.gitignore` (artefacto de despliegue): un clon
> nuevo no trae esos JSON y sin el archivo de la red `getClusterFundsAddress()`
> (`packages/gdcluster/src/lib/gd-cluster-routing.ts`) lanza
> `ClusterFundsV2 not deployed — address not found` (no es error de compilación).
> Detalle y direcciones conocidas en
> [apps/contracts/README.md](../apps/contracts/README.md) §Deployment Addresses.

## Notes

- pnpm is pinned to v11.28.6 (`packageManager`); its settings (`overrides`,
  `allowBuilds`, `patchedDependencies`, `minimumReleaseAge`, `catalog`) live in the
  root `pnpm-workspace.yaml` of the single workspace (`apps/*`, `packages/*`,
  `packages/generated/*`), with one `pnpm-lock.yaml` at the root.
- The E2E suites default to `https://learn.tg:9001`; override with
  `SITE_URL` / `NEXT_PUBLIC_AUTH_URL`. Production-targeting specs exist
  (chain 42220).
- The dev server (`:9001`) runs behind **nginx**. The proxy location that
  forwards to `next dev` must (a) forward the WebSocket upgrade for
  `/_next/hmr` (`proxy_http_version 1.1` + `Upgrade`/`Connection` headers) or
  Next 16 dev never hydrates, and (b) forward `Host $http_host` (not `$host`)
  so the SIWE domain matches `window.location.host` on the non-default port.
  See [e2e-testing.md](e2e-testing.md) and [siwe-auth-flow.md](siwe-auth-flow.md).
- **Dev DB — migración de entrevistas:** `usuario.proposed_date_of_interview`
  debe estar en `timestamptz` (migración
  `20260822000000_proposed_interview_timestamptz`); la columna `date` original
  rompe la hora (2PM → 5AM). Aplicar en la BD dev con
  `bin/m db:console "ALTER TABLE usuario ALTER COLUMN proposed_date_of_interview TYPE TIMESTAMPTZ USING (proposed_date_of_interview::timestamp AT TIME ZONE 'UTC');"`.
  La política completa de fechas y horas (almacenamiento UTC, zona del perfil para
  mostrar, excepciones) está en [ARCHITECTURE.md §Dates and Times](../ARCHITECTURE.md#dates-and-times-storage-and-display).
- **Dev SLEARN roles:** para donaciones al vault/país en dev, el backend dev
  (`0x01a728…`) debe tener `MINTER_ROLE` en SLEARN Sepolia y ClusterFundsV2
  dev (`0xcA9c6A…`) también (el cashback de donaciones usa
  `SLEARN.mintAndReserve`). En mainnet ya están otorgados (ver
  [runbook.md](runbook.md) §6).
- **RPC:** forno a veces retrasa indexar receipts recién minados; el backend
  usa `fetchTxWithReceipt` (multi-RPC: forno/ankr/drpc/publicnode). Ver
  [runbook.md](runbook.md) §7.

## Operación en la máquina compartida (producción + sitio de pruebas, 16G RAM)

Esa máquina remota aloja el **sitio de producción** (`https://learn.tg`) y el **sitio de
pruebas** (`https://learn.tg:9001`) con **16G RAM + 16G swap** y otras aplicaciones. Ninguna
de las dos es esta VM: aquí sólo corre el **entorno local** (`bin/dev`).

### Dos modos para servir el sitio de pruebas

`learn.tg:9001` puede correr de dos maneras y **no son equivalentes**:

| Modo | Cómo se arranca | Ventaja | Desventaja |
|---|---|---|---|
| **Dev server** | `bin/dev` (`next dev`, con HTTPS) | **Los errores son más legibles y se ubican en las fuentes**: traza y overlay de Next apuntando al archivo y la línea, más HMR al editar | **No permite probar la parte offline** (`next-pwa` fuerza `NetworkOnly`: el service worker se registra pero no hay caché de páginas ni fallback `/offline`), **es lento** (compila cada ruta bajo demanda) y **exige warmup** |
| **Build de producción** | `make all` + `bin/prod-restart` (o `make prod`, que compila y arranca verificando) | Es el **comportamiento real**: las rutas salen compiladas del build (rápido, **sin warmup**) y el PWA funciona de verdad (service worker, offline, instalación, `make test-e2e-offline`) | **Los errores llegan minificados y sin la ubicación en las fuentes**, así que para diagnosticar hay que apoyarse en el log del servidor (`instrumentation.ts` → `/tmp/learn-tg-server-errors.log`, `SERVER_ERROR_LOG`; ver `doc/e2e-testing.md` §Diagnóstico de errores del servidor) |

**Regla práctica:** elige por lo que estés verificando. Si la duda es **offline, service worker, instalación o
rendimiento real**, usa el build de producción (`make all` + `bin/start`) — y no hace falta warmup. Si la duda es
**un error del servidor o del render y quieres la traza con archivo y línea**, usa `bin/dev`, sabiendo que ahí la
parte offline no se puede probar, que va lento y que hay que calentar con
`bin/warmup.mjs`. `bin/warmup-local.mjs` (secuencial) es el equivalente para un `bin/dev` en
`localhost:4000`; no uses `bin/warmup.mjs` contra local (su pasada en paralelo tumba al `next dev` de esta VM,
ver `doc/e2e-testing.md`).

### Reglas para no tumbar la máquina

(Lección https://gitlab.com/pasosdeJesus/m/-/work_items/35 §12.8: un `next build` con 15 workers × heap grande
derribó el dev server por OOM.)

1. **NO compilar mientras el test site sirve requests ni mientras corre la
   suite E2E.** `make all`/`make prod` verifican con `build-guard` que no haya
   `next dev` activo (aborta con instrucciones). Si la suite E2E está en
   marcha, espera a que termine antes de compilar.
2. **Presupuesto de memoria del build:** `webpack.parallelism` = **8** (`WEBPACK_PARALLELISM`;
   `next.config.ts` lo recorta a 1..8) y `--max-old-space-size=2048` (Makefile y
   `bin/prod.sh`). No subir sin medir. R-#258 P7 probó el 2026-12-04 «un worker
   por CPU» en esta VM de 1 CPU y **pierde 11 min** (106 min contra 95), así que
   se quedan 8; la perilla sirve para otras máquinas. La caché persistente de
   webpack está **apagada** a propósito (`config.cache = false`): `make all` hace
   `rm -rf .next`, la caché nacía vacía y sólo costaba escritura — con ella `.next`
   eran 919 MB y sin ella 44 MB.
3. **La suite E2E agrega carga al sitio de pruebas** (SIWE + claims + páginas). Correr
   en horas de bajo tráfico del sitio de producción, o desde esta VM (ya tiene
   Chromium en `/usr/local/bin/chrome`), con `PUERTOPRU=9001 CHAIN_ID=11142220`.
4. **Secuencia recomendada al desplegar cambios en el sitio de pruebas** (modo build de producción):
   1. Detener el servidor del test site (`make prod-stop` o `pkill -f 'next dev'`).
   2. `make all` (compila sin competencia de memoria; incluye `engines-dist`, obligatorio si cambió `packages/`).
   3. Arrancar (`make prod`, que ya compila y verifica, o `bin/prod-restart`).
   4. `make test-smoke` y luego `make test-e2e` (m 0.20.1+ rota billeteras y
      pausa entre specs; ver `E2E_SPEC_DELAY_MS`). Aplicar las migraciones pendientes del sitio
      (`bin/m db:migrate`) en la misma ventana que el despliegue.

   **El arranque se verifica (`bin/prod-restart`, 2026-12-08).** Antes el target terminaba con
   `./bin/start > prod.log 2>&1 &` y `make prod` daba la tarea por buena aunque el servidor
   muriera al instante; así pasó inadvertido un `EADDRINUSE` (el servidor anterior seguía
   ocupando el puerto) y el sitio siguió sirviendo la compilación vieja. Ahora `make prod`:
   detiene el servidor **de ese puerto** (pid guardado en `tmp/prod.pid` y el que escucha,
   así que también los hijos huérfanos de un arranque anterior), se niega a arrancar si el
   puerto lo ocupa otra cosa, y espera a que `/api/auth/csrf` responda sin 5xx y el proceso
   siga vivo dos segundos después; si no, termina con error y muestra el final de `prod.log`.
   `bin/start` usa `exec` para que el pid que `make prod` registra **sea** el servidor y no un
   shell que lo envuelve. Para parar el sitio: `make prod-stop` (sólo ese puerto). El script es
   el de `m` (`packages/m/templates/apps/web/bin/prod-restart`, R-#84 de `m`): learn.tg no
   mantiene una copia propia, para que las mejoras de portabilidad lleguen a los dos.

   **Chequeo previo al build (`make prod-check`, 2026-12-10).** El puerto es la identidad del
   sitio, así que `apps/web/bin/prod-restart --check` lo mira **antes** del build, que tarda
   minutos: si está libre sigue; si lo atiende el servidor registrado en `tmp/prod.pid` avisa
   que lo reemplazará al final (y dónde queda el log); si lo atiende un Next que no registró
   este despliegue (un `next dev`, o un `bin/start` a mano) o un proceso ajeno, muestra el pid
   y el comando y **aborta**, en vez de descubrirlo con un `EADDRINUSE` después del build y
   dejar el sitio sirviendo la compilación vieja. Es el primer paso de `make prod` en los dos
   Makefiles y se puede correr solo: `make prod-check` desde la raíz (que además expone `prod`,
   `prod-stop` y `dev` delegando en `apps/web`) o desde `apps/web`.

   **La identidad del servidor es el puerto, no el título del proceso.** Next reescribe el
   título a `node: next-server (v16.5.1)`, así que `pgrep -f "next start -p<puerto>"` devuelve
   vacío con el servidor arriba (medido el 2026-12-09 en el sitio de pruebas, que comparte
   máquina con producción y con sivel.xyz). `bin/prod-restart` toma el pid de la línea de
   `fstat -u $(id -un)` (`vtamara node 98426 15* internet stream tcp 0x0 *:3024`), o de
   `lsof -t -iTCP:<puerto> -sTCP:LISTEN` donde no hay `fstat` (Linux/macOS), o de `ss -ltnp`;
   en los tres casos descarta las conexiones y exige que el proceso sea un `next-server` antes
   de matarlo. Un `PORT` del entorno gana al de `apps/.env` (para probar el script con un puerto
   efímero). Al terminar comprueba que quien escucha sea el pid recién arrancado: si contesta
   otro, falla en vez de dar el despliegue por bueno.

   El servidor queda en **su propia sesión** (arrancado con `detached`, como un servicio): un
   Ctrl-C o el cierre de la sesión SSH no lo tumban, y el pid está en `apps/web/tmp/prod.pid`.
   Para ver lo que pasa: `tail -f apps/web/prod.log` en otra terminal, o `PROD_FOLLOW=1 make prod`
   para que el propio target termine siguiendo el log (ahí Ctrl-C cierra sólo la vista y el sitio
   sigue).

   Si en cambio el test site se sirve con **dev server** (`bin/dev`), después de arrancar hay que
   **calentar con `bin/warmup.mjs`** antes de los specs (paso que en el modo build no existe).
5. **Diligent Records (R-#258) va cerrado por lista.** `NEXT_PUBLIC_DILIGENT_WALLETS`
   se incrusta al compilar y **falla
   cerrada**: sin lista nadie ve el menú, la página dice «está en piloto» y la API
   contesta 403. En el sitio de pruebas la lista debe incluir la billetera de los
   specs; en producción, sólo las del piloto. Definirla **antes** de `make all`.
6. **Parche de Next para OpenBSD** (`patches/next@<versión>-pr100607.patch` en la raíz del
   workspace; tras subir Next se regenera con `bin/m next:fix-codeframe-99348`,
   https://github.com/pasosdeJesus/learn.tg/issues/302): lo aplica `pnpm install` (el de
   `make all`) y `make all`/`make prod` verifican con `next-patch-check` que quedó puesto;
   si falta, abortan con instrucciones (`make next-patch` lo aplica y comprueba). No es un
   paso de despliegue aparte y no cambia el sitio en ejecución: sólo evita que un error de
   `next dev` o de `next build` se reporte como el fallo del binding WASM.

## Motores locales (packages/) y pruebas E2E

### Compilar los motores antes de dev/build

Los motores (`packages/rewards`, `packages/gdcluster`) se consumen vía `exports`
→ `dist/`, y `dist/` **no está en git** (artefacto de build). Tras un checkout
fresco hay que compilarlos; imports con `src/` quedan bloqueados por el exports
map (error "not exported from package").

```sh
cd apps/web
make engines-dist        # compila dist de packages/{rewards,gdcluster} (rewards primero)
make engines-assets      # copia assets de los motores a public/ (p.ej. gdcluster.svg)
make engines-sync-abis   # tras regenerar abis (bin/m contract:compile): copia a src/abis/ y recompila
bin/dev                  # ya ejecuta engines-dist automáticamente; Next en :4000
```

`engines-dist` compila los motores de negocio en `packages/`. La billetera in-app ya
no vive en learn.tg: su núcleo (`@pasosdejesus/m/wallet`, `m/REQ/14`) y su capa React
(`@pasosdejesus/m/wallet/next`, `m/REQ/37`) se consumen **por versión** desde
`apps/web/node_modules`, así que no hay que compilarlos ni instalar nada aparte.
Sus pruebas unitarias corren en el repo `m` (`pnpm -r test`).

`build-guard` (en `make all`/`make prod`) aborta si el dev server está activo
(no compilar mientras sirve: máquina compartida, ver arriba).

### E2E contra el sitio de pruebas

```sh
node bin/warmup.mjs      # solo si el sitio se sirve con dev server; pre-compila ~34 rutas (compilación ≠ ausencia de respuesta)
```
- **Smoke directo** (con `node`, no `bin/m`: el CLI recarga `.env` con
  `override:true` y pisa `NEXT_PUBLIC_AUTH_URL`):
  ```sh
  PK=$(grep '^PRIVATE_KEY=' ../.env | cut -d= -f2- | tr -d '"')
  for f in e2e/smoke/*.spec.mjs; do SITE_URL=https://learn.tg:9001 \
    NEXT_PUBLIC_AUTH_URL=https://learn.tg:9001 \
    NEXT_PUBLIC_API_BASE=https://learn.tg:3500/learntg-admin \
    PRIVATE_KEY=$PK NODE_TLS_REJECT_UNAUTHORIZED=0 node "$f" || echo "FAIL $f"; done
  ```
- **Browser specs**: `PUERTOPRU=9001 CHAIN_ID=11142220 make test-e2e` (12s de
  aire entre specs vía `E2E_SPEC_DELAY_MS`).
- **Esperar el despliegue** antes de correr specs: `EXPECT_CHANGE=1 TIMEOUT=1800
  make wait-site` (implementado con `m test:e2e:wait`, R-#305; el build se sirve en
  `:9001` con certificado autofirmado y el target ya pasa `--insecure`). Si el despliegue sólo agrega archivos a `public/` (diagramas,
  PNG de credenciales) el marcador de build **no cambia**: usa
  `EXPECT_ASSET=/img/diagrams/<hash>.svg make wait-site` o
  `make test-e2e-spec SPEC=guide-diagrams` (detalle en `doc/e2e-testing.md` §3.5).
- **Pastores con el curso GD**: los specs de clúster compran uno solos cuando el
  registro no tiene ninguno (`resolveClusterPastors` → `ensureCoursePastors`, mueve
  USDT/SLEARN de prueba). Para reponer de antemano:
  `node bin/e2e-seed-course-pastors.mjs 3`.
- **m ≥ 0.21**: `initTestEnv` lee `apps/.env` (billetera local registrada en el
  sitio), soporta `TEST_PRIVATE_KEYS` (multi-billetera), y el runner rota
  `WALLET_INDEX` por spec. Billeteras extra deben estar registradas en el sitio
  (SIWE 401 si no).
- **Retries**: `@pasosdejesus/m/e2e` (`retry`/`retrySpec`); los specs de claim
  reconectan la billetera (limpiar sesión + re-SIWE) si el botón no aparece.
- Rails admin del dev: `https://learn.tg:3500/learntg-admin` (404 si Puma/nginx
  caído); backoffice local: Puma en `127.0.0.1:3000`.
