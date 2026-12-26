# API Security Rules & Route Audit

Scope: the Next.js API routes under `apps/web/app/api/**` (route handlers that
touch the database or files). Rails (`servidor/`) and Web3 engines
(`packages/*`) have their own policies.

## 1. Route authentication rules

Every route handler that reads or writes sensitive data (database, files,
blockchain keys) must authenticate the caller. Four classes exist:

| Class | Meaning | How a route expresses it |
|---|---|---|
| **public** | No auth needed; only non-sensitive data or self-data | Listed in `PUBLIC_ENDPOINTS` of the audit script with a reason comment |
| **authenticated** | Any logged-in user (NextAuth session cookie) | `authenticateUser(db, wallet)` from `lib/authenticateUser.ts` |
| **admin-only** | Only verifier/admin wallets | `authenticateAdmin(db, wallet)` from `lib/admin-auth.ts` |
| **partner-signed** | Another site of the ecosystem (server to server, no cookie) | `verifyPartnerRequest` from `lib/partner-request.ts` |

The partner-signed class (R-#313) is what `/api/verify`, `/api/claims` and
`/api/claims/exchange` use: the partner signs
`keccak256(encodePacked(wallet, timestamp))` with `personal_sign`, the signer must be
in `AUTHORIZED_VERIFIERS`, the window is 5 minutes and each route applies the
per-IP limit of `@pasosdejesus/m/ratelimit`. `AUTHORIZED_VERIFIERS=*` (test mode) is
ignored on the **production site** (`IS_PRODUCTION`: `NEXT_PUBLIC_AUTH_URL=https://learn.tg`);
`learn.tg:9001` also builds with `NODE_ENV=production` but is development, so it keeps the
wildcard. These routes never authenticate a person: they answer claims about a wallet the
partner already knows.

> **Auth model (R-#227 + R-#233 Fase 2, extended by R-#265/R-#250):**
> `authenticateUser` validates the NextAuth session cookie (JWT) and that is
> the **only** credential: the `walletAddress` argument is an untrusted identity
> hint that must be a wallet of the token's account (`usuarioId`), and the
> account's `session_epoch` must still match the token (bumping it revokes every
> session). A legacy token without `usuarioId`/`sessionEpoch` keeps the old rule
> (`sub` == hint). The former
> `billetera_usuario.token` path was removed (2026-09-15) together with
> `GET /api/auth/token`, `lib/auth-token.ts` and the `learn.tg.authToken`
> localStorage entry: no client stores or sends a token and the column is
> dropped. CSRF is never an API credential (it is only the SIWE nonce).
> `DEBUG_AUTH=1` adds gated no-PII tracing. See `doc/siwe-auth-flow.md`.

Rules:

1. **Default to authenticated.** A new route must call `authenticateUser`
   unless it is deliberately public (landing pages, place lists, blockchain
   read-only data). Do not leave auth code commented out: either the route is
   public (say so in a comment + `PUBLIC_ENDPOINTS`) or it authenticates.
2. **Admin-only = `authenticateAdmin`.** Do not approximate admin checks with
   commented code, `isVerifier` on unrelated paths, or duplicated wallet
   lists — use `lib/admin-auth.ts` (driven by `NEXT_PUBLIC_VERIFIER_WALLET`).
3. **Never expose third-party `nombre` (real name) on non-admin endpoints.**
   Public/authenticated endpoints may expose `nusuario` (username), scores and
   credentials; real names only to the owner (own profile, own ZK
   self-verify), to admins (admin-only routes or an explicit admin field such
   as `referral/lookup`'s `nombre` with explicit `wallet`+`token`), or to
   authorized partners (signature-gated KYC). Self-data endpoints stay in the
   audit's `NOMBRE_ADVISORY_ALLOW` list with the reason.
4. **No PII in logs.** Console logs in routes must not print `nombre`,
   `passport_name`, emails or identity fields; log booleans/reasons only.
5. **Public endpoints that return a private field** (e.g. `referral/lookup`)
   must gate that field behind admin credentials explicitly passed by the
   caller (`wallet`+`token`), never via the browser session cookie of a
   public page.
6. **A public list must not reveal that something is hidden.** Per-user privacy
   switches (https://github.com/pasosdeJesus/learn.tg/issues/259) filter the
   public surfaces; when the owner hides their data, return an **empty list** (or
   `404`, as `GET /api/credential/wallet/[wallet]` does), never a shorter list
   next to a total that would let the reader deduce the difference. The rule and
   its single implementation are in `packages/rewards/src/lib/course-privacy.ts`
   (re-exported by `apps/web/lib/privacy-visibility.ts`); a new query that
   publishes credentials (`credential_emission`) must apply it.

## 1b. CSRF / origin checks for mutations (R-#227 §4.3)

Cookie-authenticated APIs need CSRF protection on unsafe methods
(`POST`/`PUT`/`PATCH`/`DELETE`). `apps/web/proxy.ts` rejects:

- `Sec-Fetch-Site` header = `cross-site` or `same-site` → **403** (browsers
  always send it; `same-site` is not trusted because sibling subdomains could
  forge requests). `same-origin`/`none` pass.
- No `Sec-Fetch-Site` (non-browser client: specs, scripts, Rails) with an
  `Origin` that does not match the request host → **403**.

Non-browser clients with neither header pass: a CSRF attacker needs a browser
(which always sends `Sec-Fetch-Site`), so there is no ambient-credentials
bypass. NextAuth keeps its own internal CSRF for `/api/auth/*`.

> **Complementary control — CSP:** the origin checks stop cross-site requests, but
> nothing stops foreign script from *running* in the `learn.tg` origin (XSS,
> compromised dependency), which is what the in-app wallet needs to reach the key.
> Since 2026-10-08 `proxy.ts` serves `Content-Security-Policy` (enforced) on
> every route with a per-request nonce, keeping `report-uri /api/csp-report` to
> collect regressions; the policy and how to change it are in [csp.md](csp.md)
> (https://github.com/pasosdeJesus/learn.tg/issues/247).

## 1c. Bot probes of Next.js Server Actions (2026-12-13)

Scanner bots POST to site pages with a `Next-Action` header that cannot be a real
Server Action id (observed value: `x`). Next tries to resolve it and fails with
`The Server Reference ID did not match the expected format`, which is expensive
(a full stack per request) and does not say who sent it. Those requests do not
stand out in the nginx log, so `proxy.ts` now intercepts them:

- `Next-Action` present and **not** 40 or 64 hex characters → **400**
  immediately, before Next resolves anything.
- Each one is logged as a JSON line (IP, method, path, user agent, value,
  `x-forwarded-for`, host) to `ABUSE_LOG` (default
  `/tmp/learn-tg-abuse.log`) and to stderr with an `[abuse]` prefix.

The helpers live in `apps/web/lib/abuse-log.ts` (`clientIp`,
`isServerActionProbe`, `logAbuse`) with unit tests in
`lib/__tests__/abuse-log.test.ts`. To find who is scanning:

```sh
grep 'invalid-server-action' /tmp/learn-tg-abuse.log | \
  sed -E 's/.*"ip":"([^"]+)".*/\1/' | sort | uniq -c | sort -rn | head
```

If the IP comes out empty, nginx is not forwarding `x-real-ip` /
`x-forwarded-for` for that vhost; fix that before concluding the header is
missing (the proxy reads the first hop of `x-forwarded-for`).

> **Note:** legitimate Server Actions keep working: their ids are sha1
> (40 hex) or sha256 (64 hex). The guard checks the format, not a list of
> allowed actions.

## 2. The route audit script

`apps/web/bin/audit-api-auth.mjs` statically scans every `route.ts` under
`app/api` and classifies each sensitive endpoint (DB or file access):

```sh
cd apps/web && node bin/audit-api-auth.mjs
```

| Marker | Meaning |
|---|---|
| `✅ … (public)` | Endpoint declared public (in `PUBLIC_ENDPOINTS`) |
| `🔒 … (admin-only)` | Authenticated and uses admin auth (`authenticateAdmin`) |
| `✅ … (authenticated)` | Authenticated as a regular user |
| `❌ …` | **DB/file access without auth** — the run fails (exit 1) |
| `ℹ️ …` | Advisory: selects the real `nombre` of a user, but it is allowed (see `NOMBRE_ADVISORY_ALLOW` for the reason) |
| `⚠️ …` | Advisory: selects `nombre` and is **not** in the allow list — review that the response does not expose it |

The audit does **not fail** on advisories (`ℹ️`/`⚠️`); it fails only on routes
that access the DB/files without any auth pattern (`❌`).

Detection patterns (auth, admin, DB, files, `nombre`) live at the top of the
script and are the source of truth; keep them in sync when the auth helpers
change.

Among the auth patterns, `getToken(` recognizes routes that authorize directly
with the NextAuth JWT from the session cookie and return 401 without it. A route
using `getToken(` must still reject when the cookie/subject is missing.

**Blind spot to keep in mind:** the audit reads the `route.ts` file, so it only
sees DB access written **in that file**. A route whose SQL lives in `lib/` and
that does not call an auth helper matches neither pattern and **passes
unnoticed**: `GET /api/metrics` was public that way (its query is in
`lib/metrics/queries`) until 2026-09-21, when it was given `authenticateAdmin`.
When a route is a thin wrapper over a `lib/` function, check it by hand: if it
returns database data, it must authenticate or be declared public in
`PUBLIC_ENDPOINTS` with a reason.

### Engine re-exports (resolved since 2026-10-22)

The routes that delegate to an engine (`packages/rewards`, `packages/gdcluster`,
`packages/mr519`) are also thin files:

```ts
return gdclusterApp['cluster/[id]/approval'].POST!(request, await params)
```

The audit follows that re-export: it parses the engine registry in
`packages/<engine>/src/index.ts`, maps the key and method to the handler in
`src/routes/<file>.ts`, and classifies **each method** by the auth its handler (or
its local helpers, via the call graph in that file) uses. The output marks those
lines with `engine <name>` and ends with the breakdown, so the total is never a
number without a class:

```text
── Motor gdcluster (37 rutas) ──
  🔒 admin/clusters [GET] (admin-only)
  …
  ✅ clusters [GET] (public) — …

── Motor rewards (12 rutas) ──
  …

Rutas de motor por clase:
  gdcluster   37  public 8 · authenticated 21 · admin-only 8
  rewards     12  public 7 · authenticated 5

125 passed / 0 failed — advisories nombre: 6
  core     76  public 16 · authenticated 34 · admin-only 26
  engine   49  public 15 · authenticated 26 · admin-only 8
  total   125  public 31 · authenticated 60 · admin-only 34
```

A public prefix in `PUBLIC_ENDPOINTS` does not force every subroute to be public: if a
subroute authenticates (and does not use only admin auth for an extra field), it is counted
with its real class and the run prints an `ℹ️` note — that is how
`directory/churches/[id]/claim` appears as authenticated instead of inheriting the
`directory/churches` prefix.

- Engine handlers **without** auth fail the run unless the route is declared in
  `ENGINE_PUBLIC_ROUTES` (key `'<METHOD> <engine>:<registry key>'`) with a reason.
- The 401/403 contract of the cluster routes is covered by
  `packages/gdcluster/src/routes/__tests__/route-auth.test.ts`.

| Route | Method | Class | Who |
|---|---|---|---|
| `cluster/[id]/gd-presentation` | GET | authenticated | pastor member of the cluster or the initiator |
| `cluster/[id]/gd-presentation` | POST | authenticated | only the initiator, with the five data, the wallet and every approval |
| `cluster/[id]/gd-presentation` | PUT | **admin-only** | pdJ / verifier |
| `cluster/[id]/gd-presentation` | DELETE | authenticated | only the initiator, while `requested` |
| `cluster/[id]/approval` | GET / POST | authenticated | principal pastor of a member church |
| `cluster/[id]/budget` | PUT | authenticated | only the initiator |
| `cluster/[id]/director` | PUT | authenticated | only the initiator |
| `cluster/[id]/document` | POST / DELETE | authenticated | only the initiator |
| `cluster/[id]/document` | GET | authenticated | member, initiator or admin (private document) |
| `admin/clusters*` | all | **admin-only** | verifier / pdJ |

The public engine routes declared in `ENGINE_PUBLIC_ROUTES` are read-only:
`check-crossword` GET (always 400), `churches/fund`, `credential/[tokenId]`,
`credential/wallet/[wallet]`, `referrals/fund`, `slearn/metadata`, `ubi-report`,
`ubi-report-wallet`, the campaign transparency endpoints
(`donations/[slug]/balance|movements|transparency`) and `clusters/ranking/*`.

Two routes are **mixed** (R-#314, https://github.com/pasosdeJesus/learn.tg/issues/314): they
call `authenticateUser`, so the audit counts them as authenticated, but they answer without a
session on purpose and expose only public data:
- `GET /api/crossword`: serves the guide's puzzle anonymously and skips writing the
  `answer_fib` slot/event; submitting answers still requires the session.
- `GET /api/scholarship`: returns the course/vault fund figures anonymously; the student
  fields (`profileScore`, `canSubmit`, progress/paid counts) stay neutral unless the session
  authenticates, and an invalid `walletAddress` hint adds an `Authentication failed` message.

### Oikos Map routes (R-#324, https://github.com/pasosdeJesus/learn.tg/issues/324)

- `/api/referral/graph` and `/api/referral/graph/*` are **authenticated** and
  additionally require `usuario.religion_id = 2` (Cristianismo); any other
  authenticated user gets 403. Responses expose only `nusuario`/display labels,
  never email, WhatsApp or wallet.
- `/api/admin/referrals/graph` is **admin-only** (`authenticateAdmin`); the admin
  keeps the full referral graph (accounts and `referralrelationship` edges only).
  Private external contacts and labels are not returned by the admin endpoint.
- `POST /api/admin/referrals/relationship` is **admin-only** (`authenticateAdmin`)
  and creates or changes one `referralrelationship` (`referrer_id` → `referred_id`)
  through `setReferrer`; it logs `update_referrer` in `verification_log`.
  `DELETE /api/admin/referrals/relationship` is also **admin-only** and clears the
  referrer of `referred_id` (same `setReferrer('')`, also logged as
  `update_referrer`).
- `/api/admin/referrals/oikos` (GET) is **admin-only** and returns the viewing
  admin's own Oikos map (their contacts, labels and own `referral_oikos_relationship`
  edges; not other users' private data).
- `POST /api/admin/referrals/oikos-relationship` and `PUT /api/admin/referrals/oikos-label`
  are **admin-only**; the owner is always the authenticated admin (`admin.usuario_id`),
  never a client field. They validate existing user ids and stage/category/notes/alias
  fields before writing `referral_oikos_relationship` and `referral_node_label`.
  `DELETE /api/admin/referrals/oikos-relationship/[id]` is **admin-only** and only deletes
  the relationship if its `owner_usuario_id` is the authenticated admin.
- `POST /api/admin/referrals/oikos-contact` and
  `PATCH|DELETE /api/admin/referrals/oikos-contact/[id]` are **admin-only** and manage
  only the admin's own external contacts (`owner_usuario_id = admin.usuario_id`); parent
  links are validated against that owner's map.
- `/api/referral/graph` also includes the authenticated owner's own
  `referral_oikos_relationship` edges, so the new admin associations appear in the
  personal Oikos map too.

### Wallet transfer notices

- `POST /api/wallet-transfer/notify` is **authenticated** (`authenticateUser`): the
  sender is the session account; it only creates in-app notifications
  (`wallet_transfer_sent` and `wallet_transfer_received`) from a validated tx hash,
  token, base-unit amount, destination and optional gas cost. It does not write to
  `transaction` or any accounting table.

### When to run it

- After **adding, removing, or modifying any `app/api/**/route.ts`** that
  touches the DB or files (before opening the PR).
- After changing `lib/authenticateUser.ts`, `lib/admin-auth.ts` or the auth
  env vars (`NEXT_PUBLIC_VERIFIER_WALLET`, `AUTHORIZED_VERIFIERS`).
- In CI, as a cheap static gate (it needs no server, no DB).

### How to fix the three things the audit reports

1. `❌ DB ACCESS WITHOUT AUTH`:
   - public by design → call `authenticateUser`/`authenticateAdmin`, or
   - truly public → declare it in `PUBLIC_ENDPOINTS` with a comment explaining
     why and which data it exposes (and ensure no third-party `nombre`).
2. New admin-only route → use `authenticateAdmin`; the audit marks it `🔒`.
3. New `⚠️` advisory → either stop selecting/returning `nombre` on that route,
   or add it to `NOMBRE_ADVISORY_ALLOW` with the exact reason (self-data,
   admin-gated field, not exposed in the response, etc.).
