# E2E Testing

End-to-end tests for learn.tg run on `@pasosdejesus/m`'s runner (`bin/m test:e2e`).
There are two kinds:

- **HTTP smoke tests** (`apps/web/e2e/smoke/`) — axios/fetch, no browser.
- **Browser specs** (`apps/web/e2e/specs/`) — Puppeteer through the shared helpers.

Related: [SIWE auth flow](siwe-auth-flow.md), [wallet auth](wallet-auth.md),
[environments](environments.md), [API security](api-security.md), and the
[app's testing policy](../apps/web/CONTRIBUTING.md).

---

## 1. Where the suites run

| Environment | URL | Chain | How it is served |
|-------------|-----|-------|------------------|
| **Local environment** | `http://localhost:4000` | `11142220` | `bin/dev` / `next dev` on this machine |
| **Test site** | `https://learn.tg:9001` | `11142220` | Remote server, shared with production (operator deploys) |
| **Production** | `https://learn.tg` | `42220` | Live site (operator deploys) |

The default target of the `make` shortcuts is the **test site**. Production has
its own section, [§2](#2-production-read-only-checks), because almost every
suite writes.

### 1.1 Quick reference (`apps/web/Makefile`)

| Command | What | Chrome? | Target |
|---------|------|:---:|--------|
| `make test-smoke-prod` | Read-only smoke set (GET only) | no | **production** |
| `make test-smoke` | All HTTP smoke tests | no | test site `:9001` |
| `make test-smoke-multiwallet` | `SPEC=multiwallet-rules` (R-#265) | no | test site `:9001` |
| `make test-e2e` | All browser specs | yes | test site `:9001` |
| `make test-e2e-retry` | Browser specs + per-spec retry of failures | yes | test site `:9001` |
| `make test-e2e-spec SPEC=<pattern>` | One spec (or a family) by name | yes | test site `:9001` |
| `make test-e2e-wallet` | `SPEC=in-app-wallet` (R-#245) | yes | test site |
| `make test-e2e-biometric` | `SPEC=biometric-unlock` (R-#246) | yes | test site |
| `make test-e2e-collectibles` | `SPEC=wallet-panel-collectibles` (R-#249) | yes | test site |
| `make test-e2e-offline` | `SPEC=offline` (guide + crossword + download) | yes | test site |
| `make test-e2e-two-courses` | `SPEC=offline-two-courses` (R-#242) | yes | test site |
| `make test-e2e-pwa` | wallet + offline | yes | test site |
| `make test-e2e-gooddollar-not-whitelisted` | Browser check on mainnet, **no transactions** | yes | **production** |
| `bin/m test:e2e:summary <log…>` | Compare the results of two or more runs | no | local files |
| `make wait-site` | Wait until the test site answers 200 | no | test site `:9001` |
| `EXPECT_CHANGE=1 make wait-site` | Wait for a **new build** (a real deploy) | no | test site `:9001` |
| `EXPECT_ASSET=/img/x.svg make wait-site` | Wait until a **static file** is deployed (§3.5) | no | test site `:9001` |

The browser targets (`test-e2e`, `test-e2e-retry`, `test-e2e-spec` and the
shortcuts) export `IPDES=learn.tg PUERTOPRU=9001 CHAIN_ID=11142220`; the smoke
specs default to `:9001` themselves, `test-smoke-prod` sets
`SITE_URL=https://learn.tg`, and the `prod-*` specs force `443`/`42220` on their
own. Override with `IPDES=… PUERTOPRU=… CHAIN_ID=…` or `SITE_URL=…`.

### 1.2 `bin/m test:e2e` without `make` points to PRODUCTION

`initTestEnv()` (`@pasosdejesus/m/dist/e2e/env.js`) defaults to host `learn.tg`,
port `443` and **chain `42220`** (mainnet). Measured on 2026-09-16:
`./bin/m test:e2e premium-course-checkout` without variables signed SIWE for
chain `42220` against a site that expects `11142220`; `auth-options.ts` drops
the message (`return null`, `apps/web/app/api/auth/auth-options.ts:129`) and the
callback answers **401 CredentialsSignin**, so the spec fails with "Buy button
not visible" — a wrong target, not a product defect. With
`make test-e2e-spec SPEC=premium-course-checkout` (variables exported) it passes.

**Rule: use the `make` shortcuts, or export the three variables yourself.**

### 1.3 Pattern and flag order

```sh
cd apps/web
./bin/m test:e2e <pattern> [flags]        # pattern FIRST
```

- A pattern is turned into `*<pattern>*.spec.mjs` **unless** it already contains
  `*` or ends in `.spec.mjs`; in those two cases it is used verbatim. So
  `pastor-bonus` also matches `pastor-bonus-verify.spec.mjs`, while
  `pastor-bonus.spec.mjs` matches only that file.
- `--smoke` forces the smoke directory; without it the runner searches
  `e2e/specs/` first and falls back to `e2e/smoke/` with a warning.
- `--grep <text>` filters by **spec file name**, not by test name.
- Flags after a pattern are fine; a pattern after `--smoke` is ignored (the
  runner then runs every smoke).

Running a spec file directly needs the environment too
(https://github.com/pasosdeJesus/learn.tg/issues/224):

```sh
CHROME_PATH=/usr/local/bin/chrome node e2e/specs/connect-wallet-flow.spec.mjs
node e2e/smoke/leaderboard.spec.mjs
```

### 1.4 Choosing the wallet (`E2E_WALLET`)

Every spec that signs in gets its credentials from `e2e/helpers/e2e-wallet.mjs`.
Without a selector it uses `PRIVATE_KEY` from `apps/.env` (the old behaviour);
with `E2E_WALLET` (or `--wallet` on a direct run) it uses another one:

```sh
E2E_WALLET=TEST_PASTOR1 make test-e2e-spec SPEC=church-persistence
E2E_WALLET=0x…           make test-e2e-spec SPEC=offline-crossword
CHROME_PATH=/usr/local/bin/chrome node e2e/specs/cluster-page.spec.mjs --wallet TEST_PASTOR2
```

`TEST_PASTOR1..3_PRIVATE_KEY` live in `apps/.env` (gitignored) and are **testnet
only**: each has gas (CELO) and the SLEARN for the Global Disciples course, so the
same three pastors can be reused for the cluster flow (form, invite, approve,
dissolve) instead of seeding new ones per run.

---

## 2. Production: read-only checks

Most suites **write**: signing in with SIWE creates a `usuario` and a session,
donations and purchases move testnet/mainnet tokens, the pastor bonus transfers
SLEARN, the admin specs `PATCH` church/user rows. None of that is safe against
`:443`.

`make test-smoke-prod` runs the subset that is **strictly read-only**: public
`GET`s, no session, no wallet, no DB access, no transactions.

```sh
cd apps/web
make test-smoke-prod                    # https://learn.tg
SITE_URL=http://localhost:4000 make test-smoke-prod   # same set elsewhere
```

Exit code is `1` if any check fails; each spec prints its own `passed / failed`.

### 2.1 What the set covers

| Spec | Verifies on production |
|------|------------------------|
| `landing-page.spec.mjs` | `/en` and `/es` answer 200 and do not show "Failed to load courses" |
| `leaderboard.spec.mjs` | Leaderboard page and API in both languages |
| `migration-guide.spec.mjs` | `/en/migration-in-app-wallet` and `/es/migracion-billetera-app` render their title |
| `transparency.spec.mjs` | `/en/transparency` and `/es/transparency` plus the `/api/transparency` contract (`data`, `totals`, `rules`) |
| `verification-timezone.spec.mjs` | `/api/verification/availability` answers; with CalDAV unconfigured the `500` is informational, not a failure |
| `pastor-bonus.spec.mjs` | Churches fund (`/api/churches/fund`, balances), `/en/pastor` and `/es/pastor`, and the legacy `gdcluster/pastors` → `/pastor` redirects |
| `gd-cluster-status.spec.mjs` | R-#220: `/api/clusters/ranking/clusters` exposes the `status` of every cluster (pending/active, disbanded excluded), the country ranking answers, the ranking page renders, and `/api/admin/clusters` answers **403** without a session |

Measured against `https://learn.tg` on 2026-10-27: **6/6 specs ok**
(`landing-page` 3 checks, `transparency` 11, `pastor-bonus` 10, fund with
184.56 SLEARN / 3.05 USDT). `gd-cluster-status.spec.mjs` joined the set the same
day for R-#220 and answered **6/6 ok** on production in a read-only run; note that
the production ranking had **0 clusters** that day, so its `status` assertion was
vacuous there. The real check is the dev-site run with a cluster created by
`cluster-formation.spec.mjs`; until the R-#220 build is deployed the first check
reports the missing `status` (the deployed build is the previous one).

### 2.2 What is deliberately NOT in the set

| Suite / spec | Why it is not production-safe |
|--------------|-------------------------------|
| `make test-smoke` (all 25) | Includes the specs below |
| `premium-courses`, `premium-price`, `rails-auth`, `prerequisites` | SIWE sign-in: creates a `usuario`/session (and profiles) |
| `premium-purchase` | Registers a pastor and, with `PURCHASE=1`, pays on-chain |
| `donate-course`, `donate-gd`, `donate-campaign` | Sign in and post to the donation endpoints (payloads are rejected, the session is not) |
| `celo-claim`, `full-journey`, `multiwallet-rules` | Submit crosswords, claim UBI, link/unlink wallets |
| `referral-payout`, `referral-premium` | Claim referrals and pay rewards |
| `pastor-bonus-verify`, `admin-referrer` | Verifier session; `admin-referrer` `PATCH`es a user (restores it) |
| `caldav-completa` | `PUT`/`DELETE` on the Radicale calendar |
| `prod-landing-to-profile` | Completes the test wallet's profile and reschedules a real interview |
| Any browser spec except `gooddollar-not-whitelisted` | They register wallets, fill profiles, claim or pay |

`church-directory` is a borderline case: its `POST`/`PATCH` are **expected** to
be rejected (`401`/`403`) and nothing changes when authorization works, but it
is not part of the read-only target because a regression would write.

`verification-timezone` is kept in the target because a production site without
CalDAV answers `500`; the spec treats that as "not configured" (2026-10-27).

### 2.3 The one browser spec cleared for production

`gooddollar-not-whitelisted` (R-#271/R-#275) checks that an unverified address
resolves to `verify` (opens GoodID) and sends **no** transaction:

```sh
cd apps/web
make test-e2e-gooddollar-not-whitelisted      # PROD_SPECS=1, learn.tg:443, chain 42220
```

It still opens the site in Chrome and uses the wallet in `apps/.env`, which must
therefore be the **production** wallet for that run (see
[environments](environments.md)). The read-only smoke set needs no wallet at all.

### 2.4 Example: verifying a specific fix on production

The same read-only discipline applies to one-off verifications. For the
new-wallet "cooldown" fix (R-#227, verified 2026-09-12 with `0 failures`,
`ANÓNIMAS 0` in both phases):

```sh
CHROME_PATH=/usr/local/bin/chrome \
  IPDES=learn.tg PUERTOPRU=443 CHAIN_ID=42220 SITE_URL=https://learn.tg \
  bin/m test:e2e fresh-wallet-first-connect
```

It creates a throwaway wallet and only reads the course list
(`/api/course-catalog`, same origin), so it is acceptable on production even
though it is a browser spec. Expect `ANÓNIMAS 0` (never an anonymous
`/api/scholarship`) and `¿cooldown?: no` in both phases.

Note: `packages/*/dist` is **gitignored**. On the deploy machine rebuild the
engines after `pull` (`make engines-dist`) before verifying, otherwise the
change is not live.

---

## 3. Preparing an environment

### 3.1 Requirements

- `puppeteer-core` (devDependency of `apps/web`).
- `CHROME_PATH` for browser specs: `/usr/local/bin/chrome` (OpenBSD).
- Test wallet in `apps/.env` (`PRIVATE_KEY` + `NEXT_PUBLIC_ADDRESS`) for anything
  that signs in or pays. The wallet must be **registered**, a **verifier** when
  the spec says so, and have **profile score ≥ 50**.
- The target site running. For the test site no setup is needed; for local see
  §3.3.

### 3.2 Wallet prerequisites: `prerequisites.spec.mjs`

Run it before the browser specs that depend on an eligible wallet:

```sh
cd apps/web
make test-e2e-spec SPEC=prerequisites      # test site (exports IPDES/CHAIN_ID)
```

Do **not** run `bin/m test:e2e prerequisites` on its own: without the exported
variables it targets production with chain `42220` (§1.2) and would edit a
profile there. It performs the setup over HTTP:

| Step | Call | Effect |
|------|------|--------|
| 1 | `POST /api/auth/callback/credentials` | SIWE sign-in with the `apps/.env` wallet |
| 2 | `GET /api/admin/check-verifier` | Confirms the verifier role |
| 3 | `PATCH /api/profile` | Sets `nombre`, `email`, `whatsapp`, `place_of_worship` |
| 4 | `PATCH /api/admin/user/:id` | Self-verifies `passport_name`, `passport_nationality`, `verified_email`, `verified_whatsapp`, `verified_place_of_worship` |
| 5 | `GET /api/profile` | Confirms `profilescore ≥ 50` (77 expected) |

The wallet must already be registered and be a verifier on the target server
(see the *Developer Wallet Whitelist* section of
[apps/web/README.md](../apps/web/README.md)).

### 3.3 Running against a local server

Useful to separate a product failure from a dev-site environment problem
(nginx hop, RPC, remote compilation).

```sh
cd apps/web
# apps/.env in "full stack" mode: NEXT_PUBLIC_API_URL empty, so Next serves
# /api and talks to Postgres through Kysely (Rails is not needed for this).
NEXT_PUBLIC_PWA_DISABLE=1 bin/dev             # http://localhost:4000
bin/warmup-local.mjs                           # 24 routes, SEQUENTIAL
# other terminal:
IPDES=localhost PUERTOPRU=4000 CHAIN_ID=11142220 \
  SITE_URL=http://localhost:4000 ./bin/m test:e2e pastor-journey
```

Traps that cost time:

- **`SITE_URL` is mandatory.** The helper builds `https://${IPDES}:${PUERTOPRU}`
  (fixed scheme), so without it the browser goes to `https://localhost:4000` and
  dies with `ERR_SSL_PROTOCOL_ERROR`. Since 2026-09-21 every spec resolves its
  target through `resolveSiteTarget(env)` from `@pasosdejesus/m/e2e`, which
  honours `SITE_URL` and derives `host`/`domainPort` (SIWE signs the host that is
  visited).
- **Do not use `bin/warmup.mjs` for local.** Its second pass fires 55 requests in
  parallel and on this VM (1 CPU, chroot data limit) kills `next dev` with
  `Fatal error ... Check failed: (result.ptr) != nullptr`. Use
  `bin/warmup-local.mjs` (sequential, 180s timeout per route).
- **Memory.** Even so, `next dev` can fall under the heaviest spec
  (`in-app-wallet-payments`, measured 2026-09-20); `NEXT_PUBLIC_PWA_DISABLE=1`
  reduces webpack work (offline specs skip in dev anyway).
- **Failures that only appear locally are usually local.** Measured
  `PATCH /api/admin/church/[id]` → 500, caused on-chain: the 22 SLEARN bonus is
  signed with `CHURCHES_WALLET_PRIVATE_KEY`, the test key in `apps/.env`
  (`0x84272a6d…`), which at that moment was **not** in the SLEARN
  `authorizedTransfers` list, so the contract reverted with
  `SLEARN: neither sender nor receiver authorized`; the real fund wallet
  (`0x01a72816…`, used by the test site) was authorized. **Updated 2026-09-21:**
  `authorizedTransfers(0x84272a6d…) = true` on the Sepolia SLEARN
  `0x9fBa3A2Ca0275c4D7A3eA341923f8c531e913BFA`, so the fixture can now send
  SLEARN. If a step fails locally and passes on the test site, check keys and the
  local server (unmigrated database, `next dev`) before the code.

### 3.4 Dev-site warmup: `bin/warmup.mjs`

Only applies when the test site is served by the **dev server** (`next dev`):
each route is compiled on demand and the first request is very slow (suite
timeouts). With a **production build** (`make all` + `bin/start`, or `make prod`)
the routes come precompiled and warmup is unnecessary (see
[environments](environments.md), "Dos modos para servir el sitio de pruebas").

```sh
cd apps/web
bin/warmup.mjs                            # SITE_URL defaults to learn.tg:9001
SITE_URL=https://learn.tg bin/warmup.mjs   # production (read-only routes)
```

It includes the campaign donation routes of
https://github.com/pasosdeJesus/learn.tg/issues/223
(`/en/donations/lensenia`, `/api/donations/lensenia/balance`,
`/api/donations/lensenia/verify`) because they compile the `gdcluster` engine's
client chunks and route handlers.

### 3.5 Waiting for a deploy: `m test:e2e:wait`

When the operator deploys the test site, the site goes through 502/503 while the build is
replaced and then comes back with a **new build mark**. Running a spec too early measures the old
code (or a half-served site) and the failure looks like a product bug. The waiting step is
`m test:e2e:wait`, used through `make wait-site`
(https://gitlab.com/pasosdeJesus/m/-/work_items/73, R-#305): it polls the cluster page and exits
when the site is really serving the new build.

```sh
cd apps/web
make wait-site                                   # up? (max 15 min, exits at once if already up)
EXPECT_CHANGE=1 make wait-site                    # up AND a different build mark than before
EXPECT_ASSET=/img/diagrams/<hash>.svg make wait-site   # up AND that file served (comma-separated)
EXPECT_BUILD=1a2b3c4d5e6f make wait-site          # that exact mark (CI knows it)
QUIET=1 EXPECT_CHANGE=1 make wait-site            # one final line only
./bin/m test:e2e:wait --url https://learn.tg --path /en --timeout 600 --interval 10
```

| Flag | Meaning |
|------|---------|
| `--url` (or `SITE_URL`) | Base URL; `make wait-site` defaults to `https://learn.tg:9001` |
| `--path` (or `WAIT_PATH`) | Page probed, default `/en/cluster` |
| `--timeout` (or `TIMEOUT`) | Seconds before giving up, default 900 |
| `--interval` | Seconds between probes, default 10 |
| `--request-timeout` | Seconds per request, default 30 (a hung server no longer stalls the loop) |
| `--expect-build-change` (`EXPECT_CHANGE=1`) | Do not exit on the first 200: wait for a **new** mark |
| `--expect-build <id>` (`EXPECT_BUILD`) | Wait for that exact mark |
| `--expect-asset <path>` (`EXPECT_ASSET`) | Wait until that URL stops answering the HTML fallback (repeatable, comma-separated) |
| `--insecure` | Accept the self-signed certificate of `:9001` (the target always passes it; never against `:443`) |
| `--no-cache-bust` | Do not add a unique query parameter to each probe |
| `--quiet` (`QUIET=1`) | No intermediate output |

It exits `0` when the expectations hold, `1` on timeout or a malformed/unknown flag, and prints
one line per probe with the status, the latency and the mark. Three behaviours matter, all
learned here:

**The mark** (`markerOf`): the route's own `/page-<hash>.js` chunk first, then `buildId`, then a
SHA-256 of the ordered `/_next/static/…` references. The first chunk of the page is shared and
survives most deploys, so using it made `--expect-build-change` wait for nothing (2026-11-04).

**First 200 after a downtime counts as the new build** (fixed 2026-11-06): with the site down or
answering 502 at start there is no previous mark to compare, and the old logic ran to the timeout
while the deploy had finished (measured: 502 … 200 at 85 s).

**A `public/`-only deploy does not move the mark** (measured 2026-11-19): adding files to
`apps/web/public/` (guide diagrams, credential PNGs) leaves every chunk of `/en/cluster`
untouched — and the site answers `200 text/html` (its SPA fallback) to a path that does not
exist, so a status code proves nothing about a static file. Use `--expect-asset` (it waits for a
non-HTML content type and a non-empty body) or, for the diagrams,
`make test-e2e-spec SPEC=guide-diagrams`, which checks all 12 in under 2 s.

A deploy is not confirmed by the mark alone: check the behaviour that should have changed.
Cheapest probe, no session needed (it must answer `400` with a `code`, which the old version did
not do):

```sh
node -e "process.env.NODE_TLS_REJECT_UNAUTHORIZED='0';fetch('https://learn.tg:9001/api/crossword?lang=en&prefix=gdcluster').then(async r=>console.log(r.status, await r.text()))"
```

---

## 4. Smoke tests (`e2e/smoke/`)

HTTP only, no browser, runnable in CI and without a display server. 26 specs as
of 2026-10-27.

Run with `make test-smoke` (test site) or `make test-smoke-prod` (production,
read-only subset, §2).

**Writes** column: `—` = GET only; `Session` = SIWE sign-in (creates/reuses a
user and a session); `User` = creates or edits a user/profile; `Funds` = moves
tokens or pays; `Data` = creates/deletes domain rows.

| Spec | Writes | What it tests |
|------|:---:|---------------|
| `landing-page.spec.mjs` | — | `/en` and `/es` return 200, no "Failed to load courses" |
| `leaderboard.spec.mjs` | — | Leaderboard page + API in ES and EN |
| `migration-guide.spec.mjs` | — | The in-app wallet migration guide in both languages |
| `transparency.spec.mjs` | — | `/en/transparency` and `/es/transparency` plus the `/api/transparency` contract (`data`, `totals`, `rules`; reserves and coverage when the on-chain reads answer; `premiumSlearn` without the per-course accounting, which is internal) |
| `verification-timezone.spec.mjs` | — | `/api/verification/availability`: 7-day window and timezone echo (`America/Bogota`, `America/Caracas`, `UTC`); a `500` means CalDAV is not configured |
| `pastor-bonus.spec.mjs` | — | R-#192/R-#283: churches fund (address + SLEARN/USDT), `/en/pastor` and `/es/pastor` landing, and the legacy `gdcluster/pastors` + `redgd/pastores` paths → `308` to `/{lang}/pastor` |
| `gd-cluster-status.spec.mjs` | — | R-#220: `/api/clusters/ranking/clusters` exposes the `status` of every row (pending/active, disbanded excluded), `/api/clusters/ranking/countries` answers, `/en/gdcluster/ranking` renders, and `/api/admin/clusters` → **403** without a session |
| `rails-health.spec.mjs` | — | Rails backend health (`NEXT_PUBLIC_API_BASE/proyectosfinancieros.json`): 200 with courses → UP; network error/502 → DOWN. Informative: exits 0 unless `RAILS_CHECK=1`. Production does not need Rails |
| `caldav-http.spec.mjs` | — | CalDAV connectivity (PROPFIND/OPTIONS to Radicale) |
| `church-directory.spec.mjs` | —* | R-#164: `GET /api/directory/churches` shape (`churches`/`total`/`notRecommended`), detail and 404, country filter, claim without session → 401, admin list without a verifier → 403, `/en/directory/churches` → 200. (*The POST/PATCH are expected to be rejected) |
| `pastor-bonus-verify.spec.mjs` | Session | Admin side of the 22 SLEARN bonus: verifier SIWE → `GET /api/admin/pastor-bonus` lists only pastors whose role is verified (`verified_church_relationship='pastor'`, R-#283) → notifications, the church `registration_photo` and the fund. SKIP if the `.env` wallet is not a verifier |
| `admin-referrer.spec.mjs` | Session, Data | Referrer correction from the admin (R-#163 §7.1): read the user (own code, "referred by", rewards paid), validate self-referral and a non-existent referrer (400), re-submitting the current one changes nothing, change and **restore the original**. SKIP without a verifier wallet or any user with a referrer |
| `rails-auth.spec.mjs` | Session | Rails API calls (public course endpoints) in ES and EN |
| `premium-courses.spec.mjs` | Session, User | Course catalogue/purchase endpoints with a **fresh** wallet (its own SIWE): price, eligibility, purchase rejection paths |
| `premium-price.spec.mjs` | Session, User | Price per income band (R-#312): creates two profiles (Sierra Leone and Colombia) and compares `/api/courses/premium/price` — a higher band pays more, SLEARN keeps 10%, amounts match the band table (SL ~0.35, CO ~2.15). No Chrome, no funds |
| `prerequisites.spec.mjs` | Session, Data | The wallet setup of §3.2 |
| `donate-course.spec.mjs` | Session | Course donation endpoint `/api/add-donation`: validation paths (400/401) |
| `donate-gd.spec.mjs` | Session | GD cluster/country donation `/api/cluster/donations/verify`: validation paths (400/401/403) |
| `donate-campaign.spec.mjs` | Session | Campaign donation (R-#223, `/api/donations/{slug}/verify` + balance): 404/400/401, `pdjSharePct` bounds and the multi-chain balance shape |
| `premium-purchase.spec.mjs` | Session, Funds | Money path of a premium purchase over HTTP (R-#128 §4.2): new verified pastor → price → pastor transfers to the backend → `POST /api/courses/premium/purchase` → `processPayment` on-chain → distribution → course access → row in `mine`. **Off by default**: without `PURCHASE=1` only price and authentication are checked. With `PURCHASE=1 SLEARN_PCT=0\|50\|100` it spends test funds and asks for payment from the wallet that publishes `/api/churches/fund` |
| `celo-claim.spec.mjs` | Session, Funds | Full crossword → submit → scholarship claim → CELO UBI claim, plus `/api/metrics` checks |
| `full-journey.spec.mjs` | Session, Funds | All endpoints: CSRF, SIWE, session, profile, crossword, UBI, signout |
| `multiwallet-rules.spec.mjs` | Session, Funds, Data | R-#265: link a new wallet, one UBI claim per account per day, one scholarship per account **and** guide (`alreadyPaid` with the other-wallet message), unlink reports `revoked`/`revokeFailures`, and the wallet is always unlinked at the end. Moves testnet UBI if the account did not claim that day. SKIP without `apps/.env` or a resolvable paid guide |
| `referral-payout.spec.mjs` | Session, Funds | R-#163 Form 2: referred wallet → claim → profile ≥ 50 → perfect missional crossword → `referral_reward` 10% in history. SKIP if the referral wallet has no funds |
| `referral-premium.spec.mjs` | Session, Funds | R-#163 Forms 1 + 3: referred **pastor** → claim → SL profile → church (22 SLEARN bonus) → GD course purchase → `referral_reward` 10% + `referral_bonus` 1 USDT. SKIP if the referral wallet has no funds |
| `caldav-completa.spec.mjs` | Data | CalDAV full cycle: create, list, verify, delete (Radicale) |

The `caldav-*` specs skip when `CALDAV_URL` is unset:

```
ℹ️  CALDAV not configured — skipping CalDAV smoke test
```

Status (2026-10-19): 25 specs. `leaderboard.spec.mjs` may fail when the profile
score explanatory text is not rendered (minor content). Rails course routes are
public (R-#233), so `rails-auth` needs no credential. The two report-only smokes
(`auth-ux`, `auth-cookies`) were removed on 2026-09-21: they could not fail (or
hardcoded a score). Their coverage — SIWE, session cookie, profile — comes from
`prerequisites`, `full-journey` and the browser specs.

---

## 5. Browser specs (`e2e/specs/`)

Puppeteer through `@pasosdejesus/m/e2e` (`initTestEnv`, `launchBrowser`,
`ok`/`fail`/`summary`). 61 specs as of 2026-11-22. **They are not read-only**:
they register wallets, complete profiles, claim UBI, donate and buy (see §2.2),
except `guide-citations.spec.mjs` and `guide-pages.spec.mjs`, which only open guides
and read their text (citations with `chapter:verse`; sections, images, links and the
removed 6-character code).

`guide-diagrams.spec.mjs` is the other exception and needs **no browser and no
session**: it reads every ` ```mermaid ` block of `resources/`, computes the
`/img/diagrams/<hash>.svg` URL the renderer will use (`lib/remarkMermaid.mjs`) and
fetches each one from the site under test, expecting `image/svg+xml` and a real
`<svg>` body (the site answers 200 with its HTML to unknown paths, so the body is
checked, not just the status). It takes under 2 s and catches the case this suite hit
on 2026-11-19: the guides deployed without their Spanish diagrams — 7 of 12 present,
5 soft 404s, and nothing else complained.

`guide-pages.spec.mjs` closes the loop from the browser: with a wallet from the
registry that owns the GD course, it opens the 12 guides and requires, per guide, at
least one `<h2>`, one image per ` ```mermaid ` block of the Markdown with
`naturalWidth > 0` (the renderer resolved the diagram to a **loaded** SVG), a link to
the cluster page or to another guide, and no trace of the 6-character code that
R-#299 removed. It is the browser counterpart of `guides-content.test.ts`: that one
reads the repository, this one reads what the site serves. The courses are bought
**per language** (10 English, 11 Spanish), so a language without the purchase shows
the premium card and is reported as `[SKIP]` of that language, not as a failure.
About 30 s with one language, ~90 s with both.

### 5.1 Wallet in the specs (R-#239 / R-#284)

The wallet **mock** is `setupFullWalletMock` (`m/REQ/14` + `m/REQ/49` P8): it
signs `personal_sign`/`eth_signTypedData_v4` for real (viem) and announces an
EIP-6963 provider (plus `window.ethereum`). Without `rpcUrl` the reads and
`eth_sendTransaction` are mocked; shape them with `fakeCallResult`/`fakeCelo`/
`fakeTxHash`/`fakeReceipt`.

```js
import { setupFullWalletMock } from '@pasosdejesus/m/e2e'
import { connectExternalWallet } from '../helpers/in-app-wallet.mjs'

await setupFullWalletMock(page, { privateKey: pk, address: addr, chainId })  // before goto
await page.goto(`${base}/`)
await connectExternalWallet(page)   // R-#265 §3.9: header = WalletConnect; opens the
                                    // choice modal and signs with the external wallet
```

- `waitForExternalConnect(page)` only **checks** that a connect entry point is on
  screen. Use `connectExternalWallet` to actually sign in, and
  `openWalletDialog(page)` to open learn.tg's in-app dialog (it opens the engine
  choice modal first when there is no session).
- `signInWithCoreWallet(page, { privateKey, address, chainId, baseUrl })` (local
  helper) skips the UI: builds the SIWE message in Node, signs with viem and
  posts the callback inside the page, so the session cookie lands in the browser
  jar.
- `e2e/helpers/eligible-wallet.mjs` (`createEligibleLearner`) gives a spec a wallet ready
  to receive a scholarship: it **reuses** the ones in the local registry
  (`apps/.e2e-wallets.local.json`, gitignored) that already work and only creates a new
  one when none does (SIWE sign-in, profile with name and pilot country, the verifier's
  confirmation of name and nationality, then reads `profilescore` back and requires
  >= 50). Every wallet it touches is traced in that JSON (`role`, `note`, `userId`,
  `profileScore`, `paisId`, `lastUsedAt`). Specs that pay use it when the shared wallet
  cannot (all guides paid, or its church already has a lead pastor) instead of skipping
  or failing.
- **El registro local no se versiona** (`apps/.e2e-wallets.local.json`, gitignored;
  `E2E_WALLETS_REGISTRY` lo cambia para probar el ayudante): la mayoría de pruebas
  interesantes **avanzan estado** (pagan una beca, compran el curso GD, completan sus
  guías, cierran un ciclo de clúster) y no pueden repetirse con la misma billetera. Por
  eso el registro guarda el estado observado y los helpers lo actualizan al avanzar:
  `userId`, `profileScore`, `profileVerifiedAt`, `paisId`, `religionId`,
  `positionIsraelGaza`, `churchId`, `churchName`, `churchRelationship`,
  `churchVerified`/`churchVerifiedAt`, `hasGdCourse`/`gdCoursePurchasedAt`,
  `gdGuidesCompleted` (`{ [prefix]: { done, total } }`), `gdClusterId`,
  `gdClusterRole`, `gdClusterState` (`forming`, `wallet_approved`, `requested`,
  `returned`, `sent`, `answered`, `left`, `disbanded`), `gdClusterJoinedAt`/
  `gdClusterLeftAt`, `gdClusterWallet`, `clusterCompletedAt`, `pastorBonusAt` y
  `linkedTo` (billeteras enlazadas a la misma cuenta). `e2e-wallets-registry.mjs`
  ofrece `getWallet`, `walletHasActiveCluster`, `markWalletUsed`, `markClusterLeft`,
  `markClusterDisbanded` y `rememberWallet` (mezcla campos sin pisar los existentes).
  Las billeteras en un clúster activo se prefieren al final al elegir puestos o
  compradores; las pruebas nuevas (`pastor-journey`, `cluster-*`, `premium-course-checkout`,
  `offline-two-courses`, `scholarship-account-rules`) dejan su rastro con estos campos.
- `e2e/helpers/course-vault.mjs` (`ensureCourseVault`) tops the course vault up (a real
  donation from the fixture wallet) before the guides are solved. Without money in the vault a
  guide is credited but the scholarship is not paid, so the 10% never reaches the cluster fund:
  the cluster is not registered in `ClusterFundsV2` and presenting it cannot verify it
  (`Cluster not found`). The fixture forms the cluster **and sets its wallet before** the
  crosswords for the same reason: the 10% of the initiator's guides has to land in that fund.
- `e2e/helpers/e2e-pastors.mjs` (`resolveClusterPastors`) picks the three pastors of a
  cluster from the same registry: the **initiator** needs `hasGdCourse` and no
  `clusterCompletedAt` (only the initiator must own the GD course), the other seats take any
  registered pastor/member and, when none is left, a wallet is created and registered. The
  registry fields `hasGdCourse` and `clusterCompletedAt` are what make this work: answering
  Global Disciples completes a church's cycle for good (`cluster_completed`), so a spec that
  drives a cluster to `answered` marks its pastors (`markClusterCompleted`) and the next runs
  take others. **Buying the course is automatic**: when no pastor owns it,
  `resolveClusterPastors` calls `ensureCoursePastors` (`e2e/helpers/seed-course-pastor.mjs`),
  which buys one with `FUND_FRESH=1 premium-course-checkout` before picking. If that purchase
  fails (fixture wallet without funds, course vault empty) the specs print `[SKIP]` instead of
  buying in a loop. `node bin/e2e-seed-course-pastors.mjs <n>` runs the same function ahead of
  time; it is a shortcut, not a prerequisite.
- `e2e/helpers/in-app-wallet.mjs` keeps only what is app-specific: that SIWE
  sign-in and the dialog/header drivers (`chooseWalletProtection`,
  `completeBackupVerification`, `waitForExternalConnect`). The wallet mock comes
  from `m` by version (`m/REQ/284`); the old local copy
  (`e2e/helpers/siwe-wallet-mock.mjs`) and `setupSIWEMock` are gone.
- Specs that create/import the wallet in the browser answer the protection step
  with `chooseWalletProtection(page, { gesture })` (R-#269): right after the
  password the dialog asks **how to unlock** — the gesture (fingerprint/Face ID)
  is the default, "only with the password" the alternative — and without an
  answer the flow never reaches the 12 words. The helper waits for the step and
  returns `false` on builds without it, so a spec keeps passing against the
  deployed site until the change lands. `gesture: true` keeps the default option
  (`biometric-unlock` answers "password only" during creation and enrols the
  gesture in its own second step).

The helper imports `viem`/`viem/accounts`/`siwe` from `apps/web/node_modules`, so
there is nothing to build.

What the mock answers: `eth_requestAccounts` → the test address,
`personal_sign` → a real secp256k1 signature (no gas), `eth_chainId` → the
configured chain, `eth_sendTransaction` → a simulated hash, `eth_call` and
`eth_getBalance` → simulated results. It survives page reloads (injected through
`evaluateOnNewDocument`).

### 5.2 Prefixes and production

| Prefix | Target | Port | Use |
|--------|--------|------|-----|
| *(none)* | Test site | `:9001` | Daily work (specs run against the test site) |
| `prod-` | Production | `:443` | Smoke-check the live site |

`prod-landing-to-profile` **writes to production** (completes the test wallet's
profile and cancels/reschedules a real interview), so it self-skips unless
`PROD_SPECS=1`:

```sh
cd apps/web
PROD_SPECS=1 CHROME_PATH=/usr/local/bin/chrome make test-e2e-spec SPEC=prod-landing-to-profile
```

Only `gooddollar-not-whitelisted` and `fresh-wallet-first-connect` are
acceptable on production outside that flag, and neither moves funds — see §2.3
and §2.4.

### 5.3 Spec index

| Spec | What it tests |
|------|---------------|
| `connect-wallet-flow.spec.mjs` | Full Connect → SIWE sign → session → reload |
| `full-flow.spec.mjs` | Complete journey: connect → profile → admin self-verify → courses → crossword → UBI claim → disconnect |
| `auth-session.spec.mjs` | Session persistence across navigation |
| `celo-ubi-claim-sepolia.spec.mjs` | CELO UBI claim on Sepolia |
| `church-persistence.spec.mjs` | Church data persistence in the profile |
| `guide-claims.spec.mjs` | Guide completion and claim flow |
| `scholarship-account-rules.spec.mjs` | R-#303: with a **second wallet linked to the same account** it pays one guide from the first wallet and proves the two per-account rules — the same guide from the second wallet answers `already_paid` ("another wallet"), and another guide of the same course is refused with the 24-hour cooldown message. Verifies the profile first (`profilescore` must be ≥ 50 or the scholarship is not paid), spends one testnet scholarship per run and buys the course when no account is left with two unpaid guides; it submits twice on purpose (wallet A → guide n, linked wallet B → guide n+1) and "
      "uses a pre-existing cooldown as the starting state instead of skipping |
| `crossword-submit-ends.spec.mjs` | F-#295: a crossword submission **always ends** — a wrong answer answers `200` with `points: 0` and `scholarship: 'not_paid'`, a correct one with `points: 1` and `scholarship` in `paid`/`already_paid`/`pending`/`not_paid`, both within `SUBMIT_BUDGET_MS` (45 s) and with the button leaving "Sending..." (~4 s each on the test site; the GD course adds the two 10% transfers, bounded at 20 s). Walks `CROSSWORD_COURSES` (default `en/web3-and-ubi`, `en/a-relationship-with-Jesus`, `en/gdcluster`) until it finds a guide whose two scholarships are not paid; skips when there is none |
| `cluster-formation.spec.mjs` | R-#220: admin list with search and status/country filters, cluster CRUD, member add/remove, `PUT` alias (slug) + status, the **status field and column** in the ranking (API and UI), the public `GET /api/clusters` and `GET /api/clusters/[slug]` (never the internal name) and that `POST /api/cluster/join` is gone, the admin clusters page (`/{lang}/admin/clusters`), the **"Your cluster" card** on the purchased GD course page, and the disband (soft delete + exclusion from the ranking). The 3-pastor invitation flow (accept/reject/activation at 3 churches) is covered by the engine's unit tests; the steps that need that fixture print `[SKIP]` when it is missing |
| `cluster-ready` / `cluster-flow` (fixtures) | **Membresía vieja**: desde REQ/161 §4.7 salir de un clúster aprobado está cerrado (`409 cluster_membership_locked`), así que un puesto que quedó dentro de un clúster anterior hace que la corrida siguiente responda `422 not_invitable/already_in_cluster`. El fixture de clúster listo disuelve ese clúster con la verificadora (`DELETE /api/admin/clusters/<id>`) cuando `leave` no contesta 200 (diagnosticado 2026-11-23: los dos puestos seguían en el clúster #230) |
| `cluster-page.spec.mjs` | R-#220/R-#161: the cluster page while the cluster is **forming** — alias and its validation, the cluster wallet validation (an invalid or zero address answers `400`; a valid-but-foreign one is refused too, and when the church's previous wallet still holds funds or the initiator already approved, the answer is `409 cluster_wallet_has_funds` / `409 gd_fields_locked`), the fourth-year budget field, the invitations section and what is out of scope. Needs a pastor with the GD course |
| `cluster-three-pastors.spec.mjs` | R-#161 §4.7 two-phase approvals: three churches join one cluster, the initiator sets the wallet (retrying with `confirmMigrate: true` when that church still has funds in `ClusterFundsV2`), only the initiator can approve first (`409 initiator_must_approve_first`), from that approval the wallet is **fixed** (`409 gd_fields_locked`), the other two approve and the cluster goes to `wallet_approved` |
| `cluster-flow.spec.mjs` | R-#161 end to end on a ready cluster: the fixture's third data approval **is** the request, so the panel shows "presentation requested" instead of the old checkbox; GD returns it with suggestions (data unlocked), the initiator corrects the budget (the approvals expire), the pastors approve again and the verifier drives the dialog `under_review` → `sent` (there is no `approved` state) |
| `cluster-funds-once.spec.mjs` | R-#161: a cluster cannot receive the GD funds twice — ready cluster, pastors approve, verifier sends it (`sent`), records GD's answer (`answered`: country fund split, cluster fund released, cluster unverified), a **second** answer is refused (409, `answered` is terminal) and the church cannot create another cluster (`403 cluster_completed`). The two-cluster split (answer A, then B) still needs three more pastors and is reported as pending. It **consumes the pastor churches it uses** (answering completes their cycle), so it skips when they are already `cluster_completed`, and also when the cluster fund stays empty (reused wallets already collected their scholarships, so the 10% never arrives) |
| `cluster-fund-split.spec.mjs` | R-#161 §10/§12: **two** presented clusters in the same country. Cluster A becomes ready and is presented (`sent`), then cluster B with **six different pastors**; GD answers A (country fund split, A's fund released) and then B (B's fund released; the country fund has nothing left to split because the first answer already sent each verified cluster its share, and `fund_released_at` keeps A out of later splits); A's record is not rewritten, a third answer for either is refused (409) and neither church can start again (`403 cluster_completed`). **Consumes six pastor churches** (`cluster_completed`), so it skips when the registry cannot give two disjoint sets with the course |
| `course-list-compact.spec.mjs` | R-#272: the course list (`/en`, `/es`) shows compact cards — image, title, description, "Go to course" and the three state circles on the border — without the stats paragraph or the donation row |
| `profile-data.spec.mjs` | Profile data loading and display |
| `admin-dashboard.spec.mjs` | Admin dashboard: widgets load, APIs respond, user/church detail, PATCH |
| `admin-calendar-delete.spec.mjs` | R-#280: verifier SIWE → `POST /api/admin/calendar/block` → the block shows in `GET /api/admin/calendar/events` under the **same** uid → `DELETE` → gone → a second `DELETE` is idempotent (200, not 502). Needs a verifier wallet |
| `admin-course-enrolled.spec.mjs` | R-#282: the verifier lists people **enrolled** in a paid course — admin-only roster (403 without a wallet), 400/404 for bad ids, per-course detail matching `GET /api/admin/premium-purchases` 1:1, and the Premium purchases widget in `/{lang}/admin`. Needs a verifier wallet |
| `admin-wallet-link.spec.mjs` | R-#325: a verifier links a new in-app wallet to an existing account from the admin dashboard — admin-only and invalid-address guards, safe absorption/deletion of the temporary in-app account, existing profile unchanged, the new wallet signs into the survivor account, and the UI confirmation and refreshed wallet list. Cleans up the test wallets |
| `prod-landing-to-profile.spec.mjs` | Production landing → wallet connect → profile save (writes, `PROD_SPECS=1`) |
| `town-autocomplete.spec.mjs` | Town search API + profile autocomplete UI (Sierra Leone data) |
| `offline-crossword.spec.mjs` | R-#242: crossword solved and submitted **offline** → queued (`offline-pending`, counter and IndexedDB agree) → survives a reload → drains when the connection returns → server 200 and the scholarship is paid → guide completed → outcome left as an `offline_answer` notice (matched by `ref_key`). No service worker needed. When the shared wallet has already paid both scholarships of every guide of the test course, it reuses an eligible wallet from the registry (`apps/.e2e-wallets.local.json`) and only creates a new one (`e2e/helpers/eligible-wallet.mjs`) when none works, instead of skipping |
| `offline-two-courses.spec.mjs` | R-#242 (+ `LearnTGVaultsV5` cooldown **per course**): a **new wallet** the spec registers by SIWE and takes to `profilescore >= 50`; loads the guides and crosswords of **two different courses online**, submits both **offline** (two tabs, one queue) and **both must pay** when the connection returns. Skips (never fails) without two eligible courses or without the verifier wallet |
| `crossword-guide-slot.spec.mjs` | R-#311: abrir dos guías seguidas (dos `GET /api/crossword`) **no** borra las respuestas de la primera —una letra cambiada deja mal una parte de las palabras, no todas— y un envío con pistas que el servidor nunca sirvió responde `409 crossword_stale`, sin `mistakesInCW` y sin tocar `guide-status`. **No paga becas y no depende del enfriamiento de 24 h**, así que es repetible; la segunda mitad falla con el código anterior (que calificaba contra el hueco de otra guía) |
| `offline-guide.spec.mjs` | R-#241: guide readable offline from the PWA cached page (needs a production build; `0 failures` on the `make prod` build) |
| `offline-course-download.spec.mjs` | R-#256: full course download and offline reading of a guide that was never opened online. Test course `/en/web3-and-ubi` (free, no sensitive content) |
| `in-app-wallet.spec.mjs` | R-#245: in-app wallet created in `/en/test/wallet`, unlocked, SIWE and session cookie (skips when the page is not deployed) |
| `in-app-wallet-default.spec.mjs` | R-#270 §3.1/§3.2: the in-app wallet is the default option — without an injected provider it is the only path; with an extension (`isMetaMask`) it is primary, the external one secondary and the phrase import is offered |
| `in-app-wallet-payments.spec.mjs` | Reproduces the 2026-09-19 bugs found by hand on the test site: donation/purchase modals showing zero balances and failing with "Unsupported method: eth_call" (the in-app EIP-1193 provider) |
| `wallet-panel-collectibles.spec.mjs` | R-#249: the in-app wallet panel shows its collectibles (credentials/SBT) by address via Blockscout, as Web3 & UBI guide 2 promises |
| `wallet-event-disconnect.spec.mjs` | R-#227 problem 1: `WalletEventListener` does not lose the session or reload the page on transient wallet events (mobile/Rabby/OneKey emit `accountsChanged([])` or `disconnect`) |
| `wallet-link-second-wallet.spec.mjs` | R-#265 §3.2: linking a **second** wallet to the account (the extension existed but the site had no `eth_accounts` permission yet) |
| `in-app-wallet-pq-link.spec.mjs` | R-#327 / m REQ/97: in-app EOA create (12 words, no PQ) → explicit PQ opt-in with its own 24-word backup and link → reconnect offers EOA primary and experimental PQ secondary → PQ session prefixed `PQ-` → switch to EOA from header and modal. The PQ creation runs in a 360×640 mobile viewport and asserts that the 24-word panel scrolls and the continue button stays reachable |
| `in-app-wallet-pq-biometric.spec.mjs` | R-#327 / m REQ/97 §6: virtual authenticator with PRF — creates the EOA with fingerprint, creates the opt-in PQ identity (24-word quiz + PRF seal of the PQ seed), disconnects and chooses PQ from the modal → the biometric gesture opens the PQ session without typing the password |
| `in-app-wallet-pq.spec.mjs` | R-#327 / m REQ/97: `/en/test/wallet` creates the 12-word EOA, then explicitly creates and links the experimental 24-word PQ identity and signs in via leanSPHINCS (`PQ-` display prefix) |
| `wallet-invitation-two-devices.spec.mjs` | R-#265 §3.2: account A invites an **address**; that wallet opens the site in another browser context, signs and accepts on entry (a normal sign-in is rejected on purpose) |
| `wallet-handover.spec.mjs` | R-#288: the in-app wallet is added to an existing **verified** account and the duplicate account (created by the in-app wallet) is deleted. Two isolated browser contexts |
| `header-wallet-dialog.spec.mjs` | R-#245 + REQ/75 F2: real header + modal — create → **the modal cannot be closed while the phrase is on screen (no X, Esc ignored)** → three-word backup → sign-in closes the modal → reopening with a session shows the **panel**, not the phrase or the create form → a reload keeps the session → `✕` returns to signed-out → "Sign in again" when the wallet is remembered |
| `diligent-records.spec.mjs` | R-#258/R-#307: with the `apps/.env` wallet signed in via `signInWithCoreWallet`, `/en/diligent-records` lists the seeded project, shows the summary and the export/receipt buttons, records an income, saves an expense **offline**, and on reconnect the batch is sent — **every POST of the batch must answer 200/201** (F8: they used to be 401) — and the entry appears |
| `diligent-in-app-wallet.spec.mjs` | R-#307 D3: a **fresh incognito profile** creates the in-app wallet from the route's own header (password, protection, 12 words), the creation signs the SIWE, and the route then mounts the book by itself (no reload): `GET /api/diligent/plans` carries the session wallet as the hint and answers 200 or 403, never 401, and no external wallet is requested. With the API open it creates the first project and records an expense; with the pilot list it shows the 403 explanation and does **not** offer “create your first project” |
| `diligent-jrs-demo.spec.mjs` | R-#308: the second demo — the previous book (Mama Grace) is still in the selector, the two JRS projects (329 EUR, 338 COP) appear with their funder, period and logical framework, an expense imputed to A1.1 (`metadata.jrs`) moves R1's execution and the batch answers 200, and the illustrative project says its amounts are examples |
| `header-navigation.spec.mjs` | R-#161 §15: the two-level ☰ menu — as a **guest** only `Courses` and `learn.tg` exist (no `My account`, no `GDCluster`) and each group opens with its links; **with a session** `My account` appears with Profile/Privacy/Referrals, and the cluster group appears only when the profile is the one the server offers the course to (R-#194). The group is labelled `GdCluster` in English and `Redgd` in Spanish; inside it `Ranking` is always there, `Course`/`Curso` only with the purchase, and the cluster page is always linked (it explains to non-pastors that they cannot create one). A section that does not apply is not rendered and no reason is shown |
| `donate-unlock-dialog.spec.mjs` | R-#244: in-app session with the wallet locked — the donation modal's unlock button opens the wallet dialog **on top** with the PIN form, and unlocking removes the notice |
| `biometric-unlock.spec.mjs` | R-#246: real header + dialog with a **CDP virtual authenticator (`hasPrf`)** — create → enable fingerprint → reload → one gesture unlocks → the donation modal stops asking to unlock |
| `privacy-settings.spec.mjs` | R-#259: the two privacy switches of `/{lang}/settings` vs the public profile (`GET /api/user/<id>` without cookies) — off removes the credentials, on returns them, **and the switch is checked visually** (thumb moves, track changes colour; `data-state` alone changes even when the CSS is missing) |
| `pastor-journey.spec.mjs` | New pastor journey: connect → Sierra Leone profile → verifier verifies via admin API → claim UBI → 22 SLEARN bonus |
| `donate-campaign-real.spec.mjs` | **Real campaign donation (R-#223):** USDT testnet → `donations/lensenia/verify` → immediate auto-forward (100%, and 90/10 campaign/pdJ), **round C with cashback ON (10 USDT @ pdJ 5%)**: campaign net 85% (8.50), pdJ 5%, cashback 22.00 SLEARN via `mintAndReserve` (+ donor and `learnTgReserve` on-chain balances), campaign wallet balance and user-transaction rows (deltas vs baseline, cumulative on dev) |
| `donate-campaign-celo-real.spec.mjs` | **Real native CELO donation (R-#223):** `sendTransaction` (value) to the backend → `verify` with `payToken='celo'` → native auto-forward 100% and 90/10, CELO balance and `crypto=celo` rows |
| `donate-campaign-celo-modal.spec.mjs` | **Native CELO donation modal (R-#223, real UI):** real RPC bridge over the SIWE mock; the selector shows CELO, hint "Donable (máx., menos gas)", donates CELO and verifies the campaign wallet's on-chain increase |
| `donate-flow.spec.mjs` | Donation modals of the course vault and of the GD country/cluster ranking: distribution info, submit and toast with SLEARN cashback and the tx link |
| `donate-course-real.spec.mjs` | **Real donation to the GD course vault:** success dialog data from the backend response and the transactions recorded for the user |
| `donate-gd-real.spec.mjs` | **Real donation to a GD country fund:** success dialog data, recorded transactions, and the country fund growing by exactly 80% of the donation |
| `fresh-wallet-first-connect.spec.mjs` | **Brand-new wallet, cold session (#5719):** registers it by SIWE and checks the course page **never** queries `/api/scholarship` anonymously (cause of the false "cooldown" and 0% progress) and that the card shows the real state |
| `premium-course-checkout.spec.mjs` | GD checkout: price next to the Buy button (USDT + SLEARN, `data-testid="premium-price"`) → modal → slider. With `FUND_FRESH=1` it also **buys for real** (`SLEARN_PCT=100\|0\|50`, test funds transferred from the fixture wallet to the new pastor) and verifies the success state with the hash, "Purchased", the purchase in the profile and access to `guide1`; without it those steps report as skipped. It takes the pastor from the local registry (preferring one that has not bought the course, so the modal is exercised; `E2E_WALLET`/`--wallet` overrides it) and only creates one when every candidate answers 409 "Church already has a lead pastor", so it does not depend on the fixture wallet's purchase state |
| `referral-program.spec.mjs` | R-#163 §14: the public referral landing, the CTA per state (score ≤ 90 → "Complete your profile"), the requirements checklist and the referral wallet fund |
| `referral-graph.spec.mjs` | R-#324 Oikos/referral graph: admin API/page (nodes and arrows, name/WhatsApp/religion fields and detail, **person name on node labels**, alphabetical country/religion filters including United States of America, verification gradient legend, drag-to-connect preview/cancel, edit-user link, **My Oikos map view** with admin Oikos endpoint and relation form), user API (no PII), contacts/branch CRUD, labels, and the **private Alias field** on an Oikos node (saved through the UI, shown on the node, persists after reload, cleared back to the account label) |
| `ux-mobile-menu.spec.mjs` | UX regressions R-#230/R-#231 (header + ☰ menu), R-#228 (horizontal scroll of guide tables), R-#217 (no woff2 preload warnings) and R-#218 (no hydration mismatch, footer with `/{lang}`) |
| `sw-stale-shell.spec.mjs` | A stale course-list shell served by the service worker (ChunkLoadError on a chunk removed by a deploy) must recover, not show "This page couldn't load" |
| `interview-date.spec.mjs` | Booking a 2PM interview stores/displays the exact instant (timestamptz regression: 2PM → "05:00 AM") |
| `verified-city-gate.spec.mjs` | Purchase eligibility: unverified pastor NOT eligible (`verified_city_required`), verified pastor eligible |
| `vault-both-donate.spec.mjs` | Vault donation with BOTH USDT+SLEARN through `/api/add-donation` (real testnet tokens to the dev backend) |
| `gas-insufficient-panel.spec.mjs` | Donation without CELO for gas → the modal is replaced by the "Se necesita CELO" panel (EN/ES) with a link to the Web3 & UBI course (Guide 2) and a Close button; regression with enough CELO keeps the form. Mocks `eth_getBalance` |
| `gooddollar-not-whitelisted.spec.mjs` | R-#271/R-#275: an unverified address resolves to `verify` (GoodID) and no `claim()` is sent. Production-safe |
| `gooddollar-claim-real.spec.mjs` | Real GoodDollar claim (mainnet) for a whitelisted address |

`admin-dashboard` waits for widget content before sampling flicker, and
`guide-claims` waits up to 30s for the UBI button — both were flaky under the
full suite (cold on-demand compilation) but pass individually. `full-flow` can
time out on SIWE under suite load (passes alone).

### 5.4 Dev-server prerequisites for on-chain specs

| Spec | Requires on the dev server |
|------|----------------------------|
| `interview-date` | `proposed_date_of_interview` migrated to `timestamptz` (`db/migrations/20260822000000_proposed_interview_timestamptz.ts`) |
| `verified-city-gate`, `premium-course-checkout` | Verifier wallet (`apps/.env`) whitelisted; eligibility = verified worship city. With `FUND_FRESH=1` the fixture wallet also needs USDT (≥3), SLEARN and CELO for gas to fund the new pastor. Measured 2026-09-21: at the current price (SL: 0.70 USDT / 13.86 SLEARN) the 100% mix needs **15.94 SLEARN** and the 50/50 **7.97** (15% margin each); the `premium-purchase` smoke documents the three mixes |
| `vault-both-donate` | Dev backend wallet (`0x01a728…`) with MINTER on dev SLEARN and CELO for gas; local `apps/.env` wallet with USDT+SLEARN |
| `donate-campaign-real` | Campaign engine deployed (`donations/[slug]/verify`, network-aware); dev MockUSDT (`NEXT_PUBLIC_USDT_TESTNET`); `NEXT_PUBLIC_PDJ_TREASURY_ADDRESS` on the test site (single-role wallet). Round C (cashback ON) needs MINTER_ROLE on the SLEARN of the test site + CELO for gas; rounds A/B (cashback OFF) do not |
| `pastor-journey`, `referral-premium` | Dev churches/referral fund (`0x01a728…`, published by `/api/churches/fund`) with **≥22 SLEARN** for the pastor bonus, otherwise the on-chain `transfer` reverts. Top it up from the test wallet (e.g. 300 SLEARN) when the balance is low |
| `cluster-ready`, `cluster-flow`, `cluster-funds-once` | The course vault must have funds (the fixture donates with `ensureCourseVault`) and the cluster's wallet must exist **before** the guides, or the 10% never reaches the cluster fund and `sent` cannot verify the cluster. A pastor with the GD course is bought automatically when the registry has none (§2.2), so the only external need is funds in the fixture wallet |
| `diligent-records`, `diligent-jrs-demo`, `diligent-in-app-wallet` | La billetera que firma tiene que estar en la lista del piloto del **sitio** (`NEXT_PUBLIC_DILIGENT_WALLETS`, se incrusta al compilar): la compuerta falla cerrada y sin ella la página dice «en piloto» y la API contesta 403 |
| `crossword-submit-ends` | A guide whose two scholarships are **not** paid for the wallet (the submit button is disabled once they are). Use `E2E_WALLET=TEST_PASTOR1` or add courses with `CROSSWORD_COURSES` when the default wallet exhausted them; the spec skips (`[SKIP]`) instead of failing |

### 5.5 Returning the funds of ephemeral wallets

The specs that pay fund a fresh wallet from the one in `apps/.env`
(`in-app-wallet-payments` transfers **0.5 CELO + 1 MUSDT**; the premium and cluster
specs fund their own). Leaving those balances behind strands testnet money in
wallets nobody revisits, so:

- `in-app-wallet-payments` generates the key **in Node and imports it** (instead of a
  random key created in the browser) and calls `sweepToTestWallet` before exiting and
  on error: MUSDT/SLEARN in full plus the CELO above **0.05** (gas for the transfer).
- For the wallets in the local registry (`apps/.e2e-wallets.local.json`, keys kept
  out of git) run the sweep after a session:
  ```sh
  make test-e2e-sweep                                  # all registered wallets
  make test-e2e-sweep SWEEP_ARGS="--since 2026-11-25 --dry-run"
  ```
  It skips the `apps/.env` wallet, skips zero balances and never leaves mainnet: the
  helper refuses anything that is not Celo Sepolia.

The helper is `e2e/helpers/ephemeral-funds.mjs` (`loadTestWallet`,
`sweepToTestWallet`, `sweepRegistry`, `summarizeSweep`) and the CLI is
`e2e/sweep-funds.mjs` (`--dry-run`, `--since <ISO>`, `--key 0x…`).

---

## 6. Flakiness, retries and comparing runs

The full suite runs 60 specs sequentially against the remote test site from a
1-CPU VM. Under that load some specs fail on timing (a navigation race, a slow
RPC, a route compiling on demand) and **the same spec passes alone**: those are
**environmental, not product defects**. `make test-e2e-retry` runs the suite and
re-runs each failed spec on its own (`bin/m test:e2e --retry $E2E_RETRIES`,
default 2; `m/REQ/49` P3), so a transient failure does not poison the result. Use
it for the final verification; use `make test-e2e` when you want the raw picture.
Before either, warm the test site (`bin/warmup.mjs`) **if it is served by the dev
server**; a production build needs no warmup. `make test-e2e` and
`test-e2e-retry` also space specs by 12s (`E2E_SPEC_DELAY_MS`) because the dev
site rate-limits per wallet/IP. The shared helper provides `gotoWithRetry()` /
`retry()` (used by the flaky specs), and specs skip gracefully when a
prerequisite is missing (testnet CELO balance, no courses listed on `/en`).

**A spec is only reported green if it exits with the right code.** The runner
decides by the process exit code: a spec that calls `fail()` and ends with
`summary(t0)` without `process.exit(failures > 0 ? 1 : 0)` is reported as
**passed** even when its last line says `❌ 1 failures`. Measured 2026-09-20:
`pastor-journey.spec.mjs` failed the course purchase and the runner accepted it
(no retry). Always end with:

```js
const failures = summary(t0)
process.exit(failures > 0 ? 1 : 0)
```

The `--retry` policy is per exit code, so a badly terminated spec is never
retried.

**Compare two runs** to tell a product failure from an environmental one (for
example the test site vs a local server):

```sh
cd apps/web
./bin/m test:e2e:summary /tmp/e2e-retry-site2.log /tmp/e2e-local.log
```

`--retry` writes `<E2E_LOG_DIR>/e2e-<timestamp>.log` (`/tmp` by default) with one
`[e2e-result] <spec> <ok|fail|skip>` line per spec; `summary` reads those lines
(or the human format) and prints the results side by side, flagging the specs that
differ: one that fails on the test site and passes locally points at the
environment, not the code.

### 6.1 Traps that look like product bugs (measured 2026-11-06)

**The page may not request `/api/crossword` at all.** The guide page saves the
puzzle in `localStorage` (`crossword-state-<wallet>`) and restores it on the next
visit, so a helper that only accepts the network response reports "the crossword did
not appear" while the board is on screen (it hit guide 1 for every pastor, three
attempts each, on every cluster run). `openCrosswordOnline` now falls back to the
stored state and says `[nota] <guide>: crucigrama restaurado del dispositivo`.
When there is neither a response nor a stored puzzle, the error carries the status
and `code` from the server, or the page text, the cell count and the stored entries,
so the next failure is not a guess.

**Purging the stored puzzle before submitting (R-#311).** That restore is also why
a spec that probes several guides and then submits one can be graded against
another guide: the server keeps the answers it served last, and the restored board
never triggers a new `GET`. `submitGuide` in `scholarship-account-rules.spec.mjs`
removes every `crossword-state-*` key before opening the guide, so the board it
solves is the one the server just served, and it reports a rejected correct answer
(`409 crossword_stale`, or `mistakesInCW` on a solution built from the local
markdown) as a **server** failure with the body, never as "the first submission does
not serve the test".

**A guide whose two scholarships are already paid cannot be submitted.** The submit
button is disabled by design; the helper counts it as done (`[nota] <guide>: la beca
ya estaba pagada`) instead of as a failure. It does not affect readiness: the guide
is already credited.

**The cluster fund belongs to the initiator church wallet, and churches are reused.**
`cluster-fund-guard` needs the fund to be **empty**, but a reused church keeps the
`cluster_wallet` of its previous campaign, and that address may already hold the 10%
of earlier purchases and scholarships. The spec reads `/api/clusters/ranking/funds`
first and prints `[fondo] registro: … USDT / … SLEARN`; when the wallet already has
money it reports `[NOTE]` (the acceptance is the correct behaviour) instead of
failing, and the refusal itself stays covered by the route unit tests
(`409 cluster_fund_empty`, `503 cluster_fund_unreadable`).

**"Not ready" must say which pastor and what is missing.** `ready=false` with an
empty `missing` means the block is per pastor; the readiness response now carries
`reasons` (words) and `pastors[].reasons`, and the specs print the blocking pastors
instead of `{"missing":[],"missing_data":[]}`.
**Never run two suites at once.** Both use the same wallet (`apps/.env`) on the
same chain: concurrent runs fight over nonces and shared state (church balance,
premium course already bought) and produce failures that do not exist.

---

## 7. Diagnosing failures

### 7.1 Server errors

A 500 can arrive without a visible cause: in `next dev` the error overlay
sometimes does not paint (measured 2026-09-20: `invalid type: boolean 'false',
expected enum CodeFrameColorMode`) and neither the route's `console.error` nor
the error page reach the console. **The underlying cause is patched** since
2026-09-27 (https://github.com/pasosdeJesus/learn.tg/issues/302):
`patches/next@<versión>-pr100607.patch` (workspace root) normalizes in the WASM wrapper
(`dist/build/swc/index.js`): it mirrors the napi defaults (`color` enum, `maxWidth`
240, lines 2/3, `language`) and strips `undefined` fields before
`serde_wasm_bindgen` (the equivalent of
[vercel/next.js#100607](https://github.com/vercel/next.js/pull/100607)), so the
overlay paints again; see R-#302 §7 to regenerate it.

Since 2026-09-20:

- `apps/web/instrumentation.ts` (`onRequestError` + `unhandledRejection` /
  `uncaughtException`) logs every server error, including streaming routes, to
  `stderr` **and** to a file.
- The file is `/tmp/learn-tg-server-errors.log` (`SERVER_ERROR_LOG` overrides it);
  each entry has method, URL, route, `extra`, the stack, and `sql`/`detail`/`code`
  for Postgres errors.
- `lib/server-errors.ts` (`logServerError`, `devErrorDetail`) is the helper.
  `PATCH /api/admin/church/[id]` uses it and adds `detail` to the response outside
  production; `pastor-journey` prints that body when the PATCH fails.

`e2e/diag/church-patch-check.mjs` is a standalone probe for that endpoint
(https://github.com/pasosdeJesus/learn.tg/issues/229): it replays the form
payload with an empty `pastor_whatsapp`.

### 7.2 Hydration / SIWE on the dev server (R-#208)

The test site `https://learn.tg:9001` sits behind an **nginx reverse proxy**. Two
settings are required on Next 16, otherwise `ConnectWalletButton` never hydrates
(broken HMR socket) and SIWE returns `401 CredentialsSignin` (domain mismatch):

```nginx
location @learntgdes {
    # 1. WebSocket upgrade for /_next/hmr (otherwise it answers 200, not 101,
    #    and Next 16 dev blocks client hydration).
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";

    # 2. Preserve the port in Host so authorize() sees the same domain the client
    #    signs (window.location.host = learn.tg:9001).
    proxy_set_header Host $http_host;   # NOT $host (which strips the port)
    # ...
}
```

Symptoms: `buttonCount: 0` and no `useAuthAddress:` logs (hydration never runs),
or `[ConnectWallet] callback failed: 401`.

---

## 8. CI

**No CI runs the smoke or browser specs today.** The wiring is:

| Pipeline | Runs | File |
|----------|------|------|
| Public GitHub CI | `pnpm test -- --exclude **/api/**` (API route tests need the private submodule) and `node bin/audit-api-auth.mjs` | `.github/workflows/ci.yml` |
| GitLab CI | The Rails app only (rspec/minitest + PostGIS) | `servidor/.gitlab-ci.yml` |

`make test-smoke` and `make test-e2e` are run by hand (or by the agent) against
the test site; browser specs additionally need a display/`xvfb` and Chrome.

---

## 9. OpenBSD / adJ specifics

- Chrome 141+ needs `--ozone-platform=headless` (handled by `@pasosdejesus/m/e2e`).
- Clean `/tmp/puppeteer*` between runs if Chrome hangs.
- `CHROME_PATH=/usr/local/bin/chrome`.
- Self-signed certs: the tests set `NODE_TLS_REJECT_UNAUTHORIZED=0` internally.

---

## 10. Environment variables

| Variable | Default | Purpose |
|----------|---------|---------|
| `SITE_URL` | `https://learn.tg:9001` (smokes) / `https://learn.tg` (`bin/m test:e2e`) | Target site |
| `IPDES` | `learn.tg` | Hostname for the SIWE domain |
| `PUERTOPRU` | `9001` (`make`) / `443` (bare `bin/m`) | Port |
| `CHAIN_ID` | `11142220` (`make`) / `42220` (bare `bin/m`) | Chain the wallet signs for |
| `CHROME_PATH` | — | Chromium/Chrome binary (required for browser specs) |
| `E2E_SPEC_DELAY_MS` | `12000` in `make test-e2e*` | Pause between specs |
| `E2E_RETRIES` | `2` | Retries per failed spec in `make test-e2e-retry` |
| `E2E_LOG_DIR` | `/tmp` | Where `--retry` writes its log |
| `PRIVATE_KEY` | from `apps/.env` | Test wallet private key |
| `NEXT_PUBLIC_ADDRESS` | from `apps/.env` | Test wallet address |
| `PROD_SPECS` | — | Enables the `prod-*` specs (they write) |
| `PURCHASE`, `SLEARN_PCT` | — | Enable real purchases in `premium-purchase` |
| `FUND_FRESH` | — | Enable the real purchase in `premium-course-checkout` |
| `CALDAV_URL` / `CALDAV_USER` / `CALDAV_PASS` | — | Radicale/CalDAV (`caldav-*` smokes; skip when unset) |
| `SERVER_ERROR_LOG` | `/tmp/learn-tg-server-errors.log` | Server error log file |
| `RAILS_CHECK` | — | Makes `rails-health` fail instead of skipping |

---

## 11. Troubleshooting

| Symptom | Likely cause | Fix |
|---------|--------------|-----|
| All specs fail with a connection error | Site not running | `bin/dev` on port 4000, or check the test site |
| Every request returns HTML `502 Bad Gateway` | The target site is down (nginx has no upstream) | Start it (`bin/dev`) or run `make test-smoke-prod` against production to confirm the code is fine |
| SSL errors | Self-signed cert / wrong scheme | Set `SITE_URL` with the right scheme; tests already ignore self-signed certs |
| "CHROME_PATH not set" | No Chrome binary | Install chromium, export `CHROME_PATH` |
| Browser spec fails with `401 CredentialsSignin` | Running with `bin/m` defaults (production, chain `42220`) or wrong host in `Host` header | Use the `make` shortcuts (§1.2) and fix nginx (§7.2) |
| Smoke `celo-claim` fails with "24 hours" | Test wallet cooldown | Wait 24h or use another wallet |
| Chrome hangs on OpenBSD | Zombie Puppeteer processes | `rm -rf /tmp/puppeteer*` and retry |
| CalDAV smokes skipped | `CALDAV_URL` not set | Set the three `CALDAV_*` variables |
| `verification-timezone` reports `500` | CalDAV not configured on that site | Informational ("CalDAV not configured"); configure CalDAV to assert timezones |
| `full-flow.spec.mjs` UBI claim fails | Wallet profile score < 50 | Run `bin/m test:e2e prerequisites` |
| "Transaction … could not be found" on a donation/purchase | forno does not index fresh receipts | Already mitigated by `fetchTxWithReceipt` (multi-RPC) in `lib/backend-config.ts`; check the deploy includes the rebuild |
| Donation/purchase 500 with "exceeds the balance" | Backend wallet out of CELO for gas | Fund `NEXT_PUBLIC_ADDRESS` with CELO ([runbook](runbook.md) §5) |
| `premium-course-checkout` shows no Buy button | Wallet not eligible | The spec creates its own eligible pastor; if it still fails, check the verified city on the dev server |
| `interview-date` shows another hour | `timestamptz` migration not applied on the test site's database | Apply `db/migrations/20260822000000_proposed_interview_timestamptz.ts` |
| A spec passes but prints `❌` | Missing `process.exit(1)` | See §6 |

---

## 12. Related docs

- https://github.com/pasosdeJesus/learn.tg/issues/179 — E2E infrastructure spec
- [SIWE auth flow](siwe-auth-flow.md) — authentication protocol
- [Wallet auth](wallet-auth.md) — custom wallet implementation (no wagmi)
- [Environments](environments.md) — production site, test site, local environment, run modes, wallets
- [API security](api-security.md) — which routes are public, authenticated or admin
- [apps/web/CONTRIBUTING.md](../apps/web/CONTRIBUTING.md) — testing policy and coverage targets
