# Claims emitter: identity for the ecosystem sites

> R-#313 (https://github.com/pasosdeJesus/learn.tg/issues/313) and `m/REQ/78`
> (https://gitlab.com/pasosDeJesus/m/-/work_items/78) P1. The consumer side
> (`verifyClaims`, `useIdentity`) lives in `@pasosdejesus/m/auth`; learn.tg is the
> **issuer**.

learn.tg has the account (`usuario`), the KYC fields, the N wallets
(`billetera_usuario`) and the revocation epoch (`usuario.session_epoch`), but its
only credential is its own session cookie. This emitter turns that into signed
**claims** for one site at a time: booleans, an opaque account id, the wallet as an
attribute, the epoch and the income band. **Personal data never leaves learn.tg.**

## 1. Endpoints

All of them are **partner-signed**: the partner signs
`keccak256(encodePacked(wallet, timestamp))` with `personal_sign` and sends
`x-partner-timestamp` + `x-partner-signature`; the signer must be in
`AUTHORIZED_VERIFIERS`, the window is 5 minutes and each route applies a per-IP
limit (`@pasosdejesus/m/ratelimit`). No cookie is accepted or set.

| Route | Body | Answer |
|---|---|---|
| `GET /api/verify` | query: `wallet`, `timestamp`, `signature` | `{ verified, gniBand, bandCutsVersion, gniBandAverage }` |
| `POST /api/claims` | `{ aud, wallet }` | `{ token, exp }` |
| `POST /api/claims/exchange` | `{ aud, token }` | `{ token, exp }` (refresh) |

`/api/verify` (v1) changed on 2026-12-11: it used to add `name` and `countryId` when
the profile was verified (`m/REQ/78` §0.3). It no longer does; the band replaces
them, and a token is needed for anything richer.

## 2. The token

HS256, 5 minutes, one secret per audience (`CLAIMS_SECRET_<AUD>`; `stable-sl` →
`CLAIMS_SECRET_STABLE_SL`). Verification is **offline** at the site with
`verifyClaims` from `@pasosdejesus/m/auth`, so learn.tg being down does not break
the site's already-issued claims:

```json
{
  "iss": "https://learn.tg",
  "aud": "sivel3",
  "sub": "u_7f3a…",
  "wallet": "0xabc…",
  "epoch": 12,
  "claims": { "passport_consistent": true, "profile_complete": true, "donor": false },
  "gni_band": 4,
  "band_cuts_version": 1,
  "iat": 1764115200,
  "exp": 1764115500,
  "jti": "…"
}
```

- `sub = u_` + `HMAC(secreto del sitio, usuario.id)`: **pairwise**. The same account
  gets a different `sub` at sivel3 and at stable-sl, so two sites cannot correlate
  people; the account id never travels.
- `wallet` is an **attribute** (the wallet the partner asked about), never the
  identity: an account may have several wallets (R-#265).
- `epoch` is `usuario.session_epoch` when the token was issued. Bumping the epoch
  (`UPDATE usuario SET session_epoch = session_epoch + 1`) invalidates the token at
  the next exchange (`401 epoch_changed`).
- `gni_band` / `band_cuts_version` come from R-#312 (`doc/premium-pricing.md`);
  `gniBandAverage` at `/api/verify` is the mean GNI of the band, an aggregate that
  identifies nobody.

## 3. Claim derivation

| Claim | Source |
|---|---|
| `passport_consistent` | `passport_name = nombre AND passport_nationality = pais_id`: consistency of two self-declared fields, **not** a verified document |
| `id_verified` | same value, legacy alias: `@pasosdejesus/m` 0.46.1 knows both names, but 0.46.0 drops `passport_consistent` (`KNOWN_CLAIMS`), so both travel until every consumer is on ≥0.46.1 |
| `profile_complete` | `usuario.profilescore >= 50` (the scholarship minimum); the number is not published |
| `donor` | the account has a `transaction` row of type `donation` |
| `verified_human` | **not emitted**: no single source exists yet |
| `documenter` | **not emitted**: today it is the `DOCUMENTER_WALLETS` list; needs a role with validity and audit |

A claim that is absent means "not known", never `true`.

## 4. Configuration

```sh
CLAIMS_AUDIENCES="sivel3,stable-sl"         # allowlist; anything else is 404
CLAIMS_SECRET_SIVEL3="<32+ bytes>"          # one per site, rotatable alone
CLAIMS_SECRET_STABLE_SL="<32+ bytes>"
CLAIMS_ISSUER=https://learn.tg:9001         # production site: https://learn.tg
AUTHORIZED_VERIFIERS="SIVEL_ADDRESS,STABLESL_ADDRESS"   # partner signers
```

`CLAIMS_ISSUER` names the **instance** that signs, so each environment has its own:

| Environment | `iss` | The verifying site passes |
|---|---|---|
| Production (`https://learn.tg`) | `https://learn.tg` | `issuer: 'https://learn.tg'` |
| Development (`https://learn.tg:9001`) | `https://learn.tg:9001` | `issuer: 'https://learn.tg:9001'` |

A token from one environment then cannot be mistaken for one from the other, and the
verifier's `iss` check is meaningful. These variables are read with
`runtimeEnv()` (`process.env['NAME']`): Next would otherwise inline
`process.env.CLAIMS_ISSUER` at build time, so a change in `.env` would need a rebuild;
with the index form a **restart** is enough.

- A secret shorter than 32 bytes is treated as missing (fail closed).
- Enabling a site is adding its `aud` to `CLAIMS_AUDIENCES` and its secret; rotating
  is changing one secret. No deploy is needed for the other sites.
- `AUTHORIZED_VERIFIERS=*` (test mode) is **ignored on the production site**
  (`IS_PRODUCTION`, i.e. `NEXT_PUBLIC_AUTH_URL=https://learn.tg`). The development site
  `learn.tg:9001` builds with `NODE_ENV=production` too, so `NODE_ENV` is not the signal:
  there the wildcard still works.

## 5. Failures (all fail closed)

| Situation | Answer |
|---|---|
| No/invalid signature, wrong signer, tampered wallet | 422 / 403 `Unauthorized partner` |
| Timestamp outside ±5 minutes | 410 `Request expired` |
| Over the per-IP limit | 429 with `Retry-After` |
| `aud` missing from the allowlist or without secret | 404 `unknown_audience` |
| Wallet that belongs to no account | 404 `unknown_wallet` |
| Expired token at `/api/claims/exchange` | 401 `token_invalid` |
| Expired within the 10-minute grace and same epoch | refreshed |
| `session_epoch` moved | 401 `epoch_changed` |

Logs carry the `aud`, the truncated wallet and the reason, never the token.

## 6. What is not here (yet)

- **No JWKS / ES256**: HS256 shares the secret with the site, so a site could forge
  tokens for its own `aud`. Acceptable while every consumer is the same operator;
  ES256 with `kid` is `m/REQ/78` P1b.
- **No embedded widget**: the flows that need personal data (link another wallet,
  complete the profile, consent/ARCO) are a **link** to learn.tg that returns with a
  one-time code (`m/REQ/78` §2.4). That code will be redeemed by
  `/api/claims/link`, deliberately not by `/api/claims/exchange`.
- **No introspección route**: a site that needs a live answer for a money action
  calls `/api/verify` again (cheap, rate limited) until `m/REQ/78` §2.2 defines
  `/api/claims/introspect`.

Another site must not receive the price table: it receives the **band** and its
average and defines its own band → price (R-#312 §5).
