# Learn.tg - Project Architecture

## Overview

Learn.tg is a live, production gamified educational platform making learning engaging and rewarding. Students complete quality content through interactive guides and crossword puzzles, earning cryptocurrency rewards for correct answers. The platform is currently operational at https://learn.tg with multiple courses across different subjects.

---

## Current Game Implementation

The platform currently features **crossword puzzles** as the primary interactive assessment method. Each guide concludes with a crossword puzzle that tests the material learned. Future development plans include expanding to additional game types while maintaining the core educational value.

### Guide Format and Parsing

Course guides are Markdown files in `resources/{lang}/{prefijoRuta}/guide*.md`.
They contain comprehension questions as numbered lists ending with `(answer)`:

> **Some courses ship as private submodules.** The Global Disciples course is kept
> in its own private repositories, mounted as git submodules at
> `resources/en/gdcluster` (EN) and `resources/es/redgd` (ES); a clone needs
> `--recurse-submodules` (or `git submodule update --init`) to include that content.

```markdown
1. The Celo native cryptocurrency is called ___ . (CELO)
```

The parser (`lib/remarkFillInTheBlank.mjs`) extracts questions and answers
using regex `/^(.*___.*)\s+\(([^)]+)\)\s*$/s`. Key behaviors:
- Questions with `___` become crossword clues (max 5 shown, randomly selected
  from all available).
- The answer in `(...)` is captured — `[^)]+` allows parentheses in the
  question body (e.g. formulas) without interference.
- Answers are stored in `billetera_usuario.answer_fib` as a JSON map keyed by
  `courseId:guideId`, paired with the clue of each word, and validated against
  user submissions (https://github.com/pasosdeJesus/learn.tg/issues/311).
- Guide order is controlled by `nombrecorto` in `cor1440_gen_actividadpf`
  (text sort). The `sufijoRuta` column must match the filename.

See [Guide Writing Conventions](doc/guide-writing.md) for the full style guide.

### Credentials (SBTs)

When a student completes 100% of guides in a course, an SBT (Soul-Bound Token)
is minted via the `rewards` engine (`packages/rewards/src/lib/credentials.ts`
→ `mintCourseCredential()`). The SBT is
non-transferable proof of learning, displayed on the user's public profile.
Emission records are cached in `credential_emission` and metadata in
`credential_metadata`.

## System Architecture Diagram

This diagram illustrates the flow of information and actions between the user, the different parts of the application, and the blockchain.

```mermaid
graph TD
    subgraph User
        A[User's Wallet]
        B[Browser]
    end

    subgraph Platform
        C[Frontend - Next.js/React]
        D[Backend - Rails (backoffice, optional)]
        E[Smart Contract - Solidity/Celo]
        F[Backend - Next.js API]
    end

    subgraph Blockchain
        G[Celo Network]
    end

    A -- 1. Connects & Signs (SIWE) --> C
    B -- 2. Interacts with Content --> C
    C -- 3. Fetches Guides/Data (session cookie) --> F
    F -- 4. Returns Content --> C
    C -- 5. Submits Answers/Actions --> F
    F -- 6. Validates, Records Events, Triggers Reward --> E
    E -- 7. Executes Transaction --> G
    G -- 8. Sends USDT, SLEARN, and CELO Rewards --> A

    style E fill:#f9f,stroke:#333,stroke-width:2px
    style D fill:#bbf,stroke:#333,stroke-width:2px
    style C fill:#9f9,stroke:#333,stroke-width:2px
    style F fill:#9f9,stroke:#333,stroke-width:2px
```

---

## Service Ports

| Service | Port | Purpose |
|---------|------|---------|
| Next.js dev server | `4000` | UI + API routes (local development) |
| Rails admin API | `3500` dev / `3250` prod | Admin backend (`/learntg-admin`); different port per environment |
| Next.js API (HTTPS) | `9001` | API proxied to live server for quickstart mode |

---

## Architecture Stack

### 1. **Major Backend: Rails (servidor/)**
- **Framework:** Ruby on Rails (v8.0)
- **Database:** PostgreSQL (>= 16.2) with unaccent extension
- **Purpose:** Course management, guide organization, user data persistence, teacher administration.
- **Based on:** MSIP and cor1440_gen frameworks
- **Authentication:** No longer an auth boundary. The public course data it used to serve under a token is now public (R-#233); the nextjs app authorizes with its own NextAuth session cookie, so Rails receives no credential from it.

### 2. **Frontend and minor backend: Next.js (apps/web/)**
- **Framework:** Next.js with React + TypeScript.
- **UI Components:** Utilizes Radix UI for building a flexible and accessible component library. Shared utilities and CLI tooling from `@pasosdejesus/m` (i18n, WBA metrics, E2E test harness, debug console, Kysely mocks, shadcn components, blockchain helpers).
- **Purpose:** User interface, content delivery, and user authentication.
- **Authentication:** Implements Sign-In With Ethereum (SIWE) with a custom `window.ethereum`-based wallet layer (no RainbowKit, no wagmi). See [SIWE Auth Flow](doc/siwe-auth-flow.md) and [Wallet Auth](doc/wallet-auth.md) for details.
- **Note:** For a detailed technical breakdown of the Next.js application, refer to the `README.md` file within the `apps/web` directory.

### 3. **Smart Contracts: Hardhat (apps/contracts/)**
- **Language:** Solidity (^0.8.24)
- **Network:** Celo (mainnet) & Celo Sepolia (testnet)
- **Contracts:**
    - `LearnTGVaultsV5.sol`: Manages USDT and SLEARN scholarship rewards for crossword puzzle completions (active; flexible split referrer/learnTgWallet). V4 y V3 legacy.
    - `CeloUbi.sol`: Manages periodic claims of Universal Basic Income (UBI) in CELO.
    - `SLEARN.sol`: ERC-20 utility token, 2 decimals, restricted transfers.
    - Course completion SBTs are minted via the ecosystem `PasosDeJesusCredentials`
      contract (shared from the pdJ/sivel3 ecosystem — **source not in this repo**).
      The rewards engine delegates to `@pasosdejesus/mpdj/blockchain`
      (`mintCourseWithRetry`/`hasCredentialOnChain`) and resolves the address via
      `@pasosdejesus/m/blockchain/deployments` (`getCeloCredentialsAddress`) from
      `apps/contracts/deployments/PasosDeJesusCredentials/{network}.json`, with env
      fallback `NEXT_PUBLIC_PDJCREDENTIALS_CELO_ADDRESS`. See
      [doc/deploy-credentials.md](doc/deploy-credentials.md).
    - `ClusterFunds.sol` / `ClusterFundsV2.sol`: cluster/country funds y donaciones GD (V2 operativo, https://github.com/pasosdeJesus/learn.tg/issues/214).

### 4. **Web3 Engines (packages/)**

The Next.js app is split into a **core** (apps/web) plus self-contained
**engines** (`packages/*`), each compiled to `dist/` with `tsc` and consumed via
its `exports` map (never re-transpiled by Next/SWC). Design: `m` repo https://gitlab.com/pasosdeJesus/m/-/work_items/35;
developer guide: `m` repo `doc/engines.md`. Architecture decisions (D1 next as
peer dep, D2 dependency injection, D3 hooks):

| Engine | Purpose | Handlers / libs / UI | Depends on |
|--------|---------|-----------------|------------|
| **core** (apps/web) | auth SIWE/wallet, guides/crossword UI, scoring, metrics, admin, profiles, catalogs, notifications | `app/api/*` restantes + adapters `lib/{rewards-app,gdcluster-app,gdcluster-ui}.tsx` | — |
| **`@learn-tg/rewards`** | on-chain rewards: `check-crossword`, `claim-celo-ubi`, `add-donation`, `scholarship`, `credential/*`, `ubi-report*`, `slearn`, `churches/fund`, `referrals/fund`, `courses/premium/purchase` + `lib/{crypto,deployments,donate-utils,pastor-bonus,sle-rate,verify-transfer,replay-protection,credentials,premium-pricing,config}` | core (DB, auth, metrics, backend-config inyectados) |
| **`@learn-tg/gdcluster`** | curso GD completo: `/api/cluster/*` (área del clúster), `/api/clusters/*` (lectura pública: listado, página y rankings), `/api/churches/search`; `lib/{gd-utils,gd-cluster-routing,donation-target}`; hook `reward:route-destination` (`src/register.ts`); componentes `{ClusterPage,RankingClient,ReferralsPage,CountryFilter,CountryFlag}` (la landing de pastores, neutral, vive en el core: `components/PastorLanding.tsx`, ruta `/{lang}/pastor`, R-#283); contracts + deployments `ClusterFunds(V2)` con hardhat aislado (`contracts/`) | core, rewards, mr519, `@pasosdejesus/usdt` |
| **`@learn-tg/mr519`** | dynamic forms (`mr519_gen_*`, `DynamicForm`) | core (auth, DB) |
| **`@pasosdejesus/usdt`** (shared, en `m`) | hooks de pago compartidos: `useContractPayment`, `useGasEstimation` (1ª graduación local→shared, adoptado por learn.tg y sivel3) | `m` |
| **`@pasosdejesus/m/notifications`** (shared, en `m`) | almacenamiento canónico de notificaciones (`recipient` opaco `user:<id>`, `body`, `payload`, `read_at`, idempotencia por `(recipient, type, ref_key)`) y campana presentacional (`/notifications/react`); los escritores de learn.tg (`lib/{offline-answer-notice,verifier-alerts,referral-payout}`, `packages/{rewards,gdcluster}`) y las rutas `/api/notifications*` lo consumen (ver [doc/notifications.md](doc/notifications.md)) | `m` |
| **`generated-msip`** / **`generated-wallet`** (vendorizados de `m`, R-#285/R-#265) | modelo base (`usuario` + catálogos geográficos) y la billetera del usuario (`billetera_usuario`/`billetera_invitada`, N billeteras, `m/REQ/50`); se copian con `bin/m eng:sync <checkout>/packages/<motor> --vendor --out packages/generated/<motor>` y se consumen compilados (`dist/`) vía `link:packages/generated/<motor>`; puente de datos `lib/wallet-engine.ts`, vista `WalletPanel` | `m` (motores privados, no publicados) |

**Engine documentation:** each engine package carries its own `README.md`
(what it provides and how to use it) and `ARCHITECTURE.md` (design decisions,
data flow, contracts):

| Engine | Docs |
|--------|------|
| `@learn-tg/rewards` | [`packages/rewards/README.md`](packages/rewards/README.md) · [`packages/rewards/ARCHITECTURE.md`](packages/rewards/ARCHITECTURE.md) |
| `@learn-tg/gdcluster` | [`packages/gdcluster/README.md`](packages/gdcluster/README.md) · [`packages/gdcluster/ARCHITECTURE.md`](packages/gdcluster/ARCHITECTURE.md) |
| `@learn-tg/mr519` | [`packages/mr519/README.md`](packages/mr519/README.md) · [`packages/mr519/ARCHITECTURE.md`](packages/mr519/ARCHITECTURE.md) |

**Patterns:**
- **Adapters**: `lib/rewards-app.ts` / `lib/gdcluster-app.ts` instantiate the
  engine factory (`createRewardsApp` / `createGdclusterApp`) once, injecting DB,
  auth, metrics, and `backend-config` functions (D2). App routes are thin
  re-exports: `export async function POST(req) { return rewardsApp['x'].POST(req) }`.
- **Inverted dependencies (D3)**: the core never imports engine logic. `lib/reward-routing.ts`
  dispatches via the `reward:route-destination` hook (`runHooks`); the `gdcluster`
  engine registers its handler in the server process (`import '@learn-tg/gdcluster/register'`).
- **Engine registry**: `lib/engines.ts` uses `createRegistry('learn-tg:engine')`
  from `@pasosdejesus/m/engine`; `mr519` self-registers on lazy load
  (`getEngineHandler` → `ensureEnginesLoaded`).
- **Build**: `make all` from the repo root installs the single workspace
  (`apps/*`, `packages/*`, `packages/generated/*`), runs `env:check`, compiles the
  engines (`packages/*` → `dist/`, `engines-dist`) and then `pnpm -r build`
  (web + contracts); `bin/dev` in `apps/web` installs and compiles its engines
  first too. `dist/` is not in git. Webpack resolution falls back to the
  app's `node_modules` (`next.config.ts`). The gdcluster engine also carries an
  isolated Solidity project (`packages/gdcluster/contracts/`: `m-contracts.config.ts`,
  `contracts/` and `test/ClusterFunds.test.ts` — 7 tests), a workspace member since
  https://github.com/pasosdeJesus/learn.tg/issues/298.
  Neither project uses Hardhat: `bin/m contract:compile` (pin 0.8.24, `evmVersion
  paris`, `solc` from the project) writes the artifacts and `bin/m contract:test`
  runs the suites (92 cases in `apps/contracts`: 34 vaults + 24 V5 + 15 CeloUbi +
  7 ClusterFunds + 12 V6; 7 in the engine), with `@ethereumjs/vm` on OpenBSD and
  `@pasosdejesus/edr` ≥ 0.1.2 elsewhere.
  See `m` https://gitlab.com/pasosdeJesus/m/-/work_items/35 for pitfalls (webpack parallelism, heap limits, vendored loadable alias).

---

## Authentication & Communication Flow

1.  **Frontend (Next.js):** A user connects their wallet and signs a message
   (SIWE).
2.  **Next.js API:** Validates the signature and creates the NextAuth
  **session cookie** (HttpOnly JWT: `sub` = the wallet that signed in,
  `usuarioId` = the account, `sessionEpoch` = its session epoch, R-#265/R-#250).
  That cookie is the only credential (R-#233 Phase 2): no API token is issued or
  stored, and the CSRF token is only the SIWE handshake nonce. `authenticateUser`
  accepts any wallet of the account and rejects a bumped epoch, so one
  `UPDATE usuario SET session_epoch = session_epoch + 1` revokes every session.
3.  **Backend Communication:** every call is same-origin to the Next.js API,
   which authorizes with the session cookie (`authenticateUser` /
   `authenticateAdmin`):
    - Course and guide data comes from the Next.js app itself
  (`/api/course-catalog`, `/api/guide`).
    - Submitting answers and triggering rewards goes to Next.js API routes
  (`/api/check-crossword`), which talk to the contracts.
    - Rails is an on-demand backoffice only (R-#233): the public site sends it
  no credential.

4.  **The account, not the wallet, is the identity** (R-#265). A learner may link **N
    wallets** to one account: `POST /api/wallet/link` (the active wallet signs a SIWE in
    the act) or `POST /api/wallet/invite` → `POST /api/wallet/accept` (the invited wallet
    signs later, on its own device; its plain sign-in is refused so the consent is
    explicit, and one signature serves to accept and to sign in). When the invited address
    **already belongs to a verified account** and the inviter is the unverified in-app
    duplicate, the accept is a **handover** (R-#288): the verified account absorbs the
    duplicate's wallets and the duplicate row is deleted; the duplicate must prove it holds
    no value (`lib/wallet-handover.ts`). The session cookie
    identifies the **account** (`usuarioId` + `sessionEpoch`); `walletAddress` is only a
    hint that must belong to it. Payouts go to the connected wallet, credentials to the
    wallet that completed the course and bonuses to the last used wallet.

**Key Point:** the platform is **Next-only at runtime** (R-#233). The shared
PostgreSQL database is the integration point, the Next.js server handles answer
validation and blockchain interactions, and Rails remains available as a
backoffice UI.

---

## Reward System

The platform features two distinct reward mechanisms, demonstrating our principle of **amor** through tangible provision.

### 1. Activity Rewards (USDT for Crosswords)
- **Trigger:** A student submits a crossword answer via the `/api/check-crossword` endpoint.
- **Process:**
    1. The Next.js backend validates the answer.
    2. If correct, it calls the `payScholarship()` function on the `LearnTGVaultsV5.sol` contract (handler en el motor `@learn-tg/rewards`).
    3. The contract verifies on-chain that the user has a `profileScore` of at least 50, has not already been rewarded for the guide, and has respected the 24-hour cooldown period.
       The `profileScore` breakdown and scholarship formula are documented in the user-facing course: [Web3 & UBI — Guide 3](resources/en/web3-and-ubi/guide3.md).
    4. If checks pass, the contract calculates and transfers USDT and SLEARN rewards to the student's wallet.
    5. When 100% of guides in a course are completed, `mintCourseCredential()` issues an SBT via `PasosDeJesusCredentials.sol`.

> The full pipeline (validation, grading against the guide answers, vault call, delta
> detection, credential minting, GD routing and referral attribution) is documented
> in [`apps/web/app/api/doc/crossword-reward-flow.md`](apps/web/app/api/doc/crossword-reward-flow.md).

**Insufficient vault funds (no deferral).** Each token (USDT and SLEARN) is paid
independently, so a vault with funds for only one pays that one and the contract emits
`ScholarshipInsufficientFunds` for the other. When a token cannot be paid, no
`transaction` row is written, the guide stays completed and the course page does not
mark that scholarship as received; **the platform does not queue a debt for an unpaid
scholarship**. The behavior is stated to the student in Guide 3 of the GD course
("Scholarship and the course vault"; it lives in one guide only, to keep the others
short) and in [Web3 & UBI — Guide 3](resources/en/web3-and-ubi/guide3.md).

**One award per account (R-#265).** Because an account may hold several wallets
(https://github.com/pasosdeJesus/learn.tg/issues/265), the anti-double-pay rule is measured
per **account**, not per address: before paying, `check-crossword` looks at the
`transaction` rows of the guide for that user and refuses when another wallet of the
account already received it (`paidToOtherWallet` in
`packages/rewards/src/lib/scholarship-records.ts`). A partial payment is still completed
from the same wallet (USDT and SLEARN are paid independently); a different wallet of the
account cannot collect the guide again. The response explains it in the user's language.

### 2. Universal Basic Income (UBI) Claims in CELO
- **Trigger:** A user initiates a UBI claim via the `/api/claim-celo-ubi` endpoint.
- **Process:**
    1. The Next.js backend verifies the user's eligibility (e.g., wallet, `profileScore`, potential cooldowns).
    2. It then calls the `claim()` function on the `CeloUbi.sol` contract.
    3. The contract validates the claim conditions (such as cooldown periods) on-chain.
    4. Upon successful validation, it transfers a set amount of CELO to the user's wallet.

**One claim per account per day (R-#265).** The contract's cooldown is per address, so the
backend also refuses a claim when the account already has a confirmed `ubi-claim`
`transaction` in the previous 24 hours (`packages/rewards/src/routes/claim-celo-ubi.ts`),
whichever wallet of the account made it. The limit is written in the user guide
([Guide 3](resources/en/web3-and-ubi/guide3.md)).

### 3. Referral Program (https://github.com/pasosdeJesus/learn.tg/issues/163)

A general referral program with **three reward forms**, documented in detail in
https://github.com/pasosdeJesus/learn.tg/issues/163:

| Form | Reward | Trigger |
|------|--------|---------|
| **1 — Course purchases** | 10% of the course price (50% USDT + 50% SLEARN) | A referred user buys any premium course |
| **2 — Missional scholarships** | 10% of the scholarship value (50% USDT + 50% SLEARN) | A referred user completes a crossword in a missional course ("Una relación con Jesús"); the student keeps 100% of their scholarship |
| **3 — Pastor bonus** | Additional 1 USDT | A referred **pastor** purchases the **Global Disciples** course |

**Activation:** the program activates for a user when they **purchase a premium
course** and have a **profile score > 90** (checked in `GET /api/referral/code`
→ `activated`).

**Funding rule:** all rewards are paid **from the referral wallet**
(`NEXT_PUBLIC_REFERRAL_WALLET_ADDRESS` / `PRIVATE_KEY_REFERRAL_WALLET`), never
from scholarships or student funds. If the wallet has no funds, the reward is
skipped (logged, not silently swallowed).

**Architecture decision (https://gitlab.com/pasosdeJesus/m/-/work_items/35):** the referral program is part of the
**core** of learn.tg, not a Web3 engine — it is a cross-cutting feature with no
contracts of its own. The on-chain routing is off-chain: the backend reads the
`ReferralReward(referralWallet, usdtAmount, slearnAmount)` event emitted by
`SLEARN.processPayment`, attributes the reward to the referrer of the paying
user (from the `referralrelationship` table), and transfers from the referral
wallet. The contract never calculates the per-referrer split.

**Tables:** `referralcode` (unique per user, created on first use) and
`referralrelationship` (referrer ↔ referred, claimed once, `referral_claimed_at`).
A verifier can correct the referrer from the admin user modal
(`PATCH /api/admin/user/[id]` with `referrer` = user id, username or code; empty
removes it; guards in `lib/referral-admin.ts`, change logged in `verification_log`).
Changing it does not move rewards already paid: the payout is keyed by `referred_id`.

**Endpoints (core, `apps/web/app/api/referral/*`):** `code` (GET),
`stats` (GET), `history` (GET), `claim` (POST, one-time), `share` (POST),
`lookup` (GET, public, powers the `/ref/{CODE}` landing). The referral wallet
on-chain balance is served by the rewards engine at `/api/referrals/fund`.

**Rules:** no self-referral, one claim per user, one reward per relationship
per course, referrer must be older than the referred, pastor bonus requires
`church_relationship = 'pastor'`, idempotent payout via `transaction`
(`type = 'referral_reward'` / `'referral_bonus'`, `subcategoria =
'pastor_bonus'`).

**Events recorded** in `userevent`: `referral_activated`, `referral_claimed`,
`referral_reward_paid`, `referral_bonus_paid`.

### 4. Global Disciples (GD) Program — Cluster Formation (https://github.com/pasosdeJesus/learn.tg/issues/220)

https://github.com/pasosdeJesus/learn.tg/issues/220 simplifies the
original cluster draft: a GD cluster is **3 churches** (lead pastor + 2 invited
pastors) built **on the existing GD cluster model** — no parallel tables, no
duplicated routes. Implemented (2026-08-31, migration
`20260831100000_cluster_formation`).

**Domain model:**

- `clustergd` has `status` (`pending` | `active` | `disbanded`), `initiator_church_id`
  (renamed from `leader_church_id` on 2026-10-27) and, since R-#299, a public `slug`
  (unique). The old `code` (6 characters) and `pseudonym` were dropped: **the slug is the
  alias** the public pages show, `name` stays internal.
- **Invitation is the only way in** (R-#299): the initiator invites by wallet from the
  private page, the invited pastor answers Yes/No from a notification, and a rejection can
  be retried only once (`cluster_invitation.invite_count` 1 → 2). `POST /api/cluster/join`
  (join by code, no approval) no longer exists.
- Membership stays church-based: `church_clustergd`. New table
  `cluster_invitation` (unique per cluster + pastor, status
  `pending`/`accepted`/`rejected`/`expired`), extended by R-#299 with `invite_count`,
  `invited_wallet`, `origin` (`candidates`/`wallet`) and `response_note`.
- Funds stay on `ClusterFundsV2` via the **initiator church's** `cluster_wallet`
  (80% of GD donations); the column is not moved in this phase. The **cluster initiator**
  sets it from the cluster page, with a recommendation to use a multisig shared by the
  cluster's pastors; changing it later does not move funds already credited (the fund is
  keyed by the previous address). From the moment the presentation is requested the wallet is
  **fixed** and neither the initiator nor the verifier can change it (`409 gd_fields_locked`,
  also in `PATCH /api/admin/church/[id]`); an extreme case (a compromised wallet between the
  presentation and the release) is handled by support, editing the database directly.
- **Two approval phases** (R-#161 §4.7): `wallet` first and `data` afterwards, in both
  cases the initiator approves first (anyone else gets `409 initiator_must_approve_first`);
  the initiator's wallet approval sets `wallet_fixed_at` and from there the wallet can no
  longer be changed. The **third data approval is the request** to pdJ: there is no separate
  "request" button, and the cluster goes to `requested` on its own.
- **A wallet that still holds funds**: `PATCH /api/cluster/[id]` answers
  `409 cluster_wallet_has_funds` with the amounts and only proceeds with
  `confirmMigrate: true`; the change is recorded in `clustergd_history` and the previous
  fund stays in the old address (the ranking stops showing it and the page cannot release it).
- **The verifier's transitions** (`app/[lang]/admin/clusters/page.tsx`): `requested` →
  `under_review` | `returned` | `cancelled`; `under_review` → `returned` | `sent`;
  `returned` → `under_review` | `requested` | `sent`. **`approved` is not a state** (it was
  removed); `returned` unlocks the budget and the director offer, the pastors approve again
  and the cluster comes back as `requested`.
- **The 10% of the cluster's students** (course purchases and guide scholarships) goes to
  the cluster fund while that fund exists. A cluster becomes **verified** in the contract
  when pdJ presents it (`sent`, "presented = verified"); it stays in the ranking (shown in
  green, without the Donate button). Every pastor approves the presentation (budget,
  director's offer and wallet, bound to a SHA-256 of those data, so a change invalidates the
  approval), the wallet is fixed from `requested`, and when pdJ records `answered` the
  backend releases automatically: `redistributeCountryFunds` splits the country fund equally
  among the presented/verified clusters and `releaseClusterFunds` sends the answered
  cluster's fund to its wallet (`clustergd.fund_released_at`). From then on
  `resolveGDClusterDestination` routes that 10% to the country fund. States, data and
  approvals are in `clustergd.gd_status`, `cluster_gd_approval` and the budget/director
  columns (see https://github.com/pasosdeJesus/learn.tg/issues/161).

**States:**

| Entity | States |
|--------|--------|
| Pastor | No cluster → Pending invitation → In a cluster |
| Cluster | `pending` (1–2 member churches) → `active` (3 churches) → `disbanded` (< 2 after a leave, or leader decision) |

**Candidate selection** (`GET /api/cluster/candidates`): referred pastors from
the https://github.com/pasosdeJesus/learn.tg/issues/163 referral
graph first, then the leader's referrer if they are a pastor, same type 1 country, declared + verified church, no current cluster, not self.
The initiator can also type or paste the pastor's **wallet** (`POST
/api/cluster/invitation/wallet`): the address is resolved to account → user and must be a
lead pastor of a verified church in the cluster country. Every refusal answers the same
422 `not_invitable` shape with a `reason` (`not_lead_pastor`, `church_not_verified`,
`already_in_cluster`, `wrong_country`, `cluster_completed`, ...), so the endpoint cannot be
used to find out which wallets belong to verified pastors.

**Endpoints (gdcluster engine):** `POST /api/cluster` (name + optional editable slug + 2
invitations), `GET /api/cluster/candidates`, `GET /api/cluster/invitations`,
`POST /api/cluster/invitation/wallet` (initiator only), `POST
/api/cluster/invitation/accept|reject`, `POST /api/cluster/[id]/leave` (leadership transfer
or disband when the initiator leaves), `PATCH /api/cluster/[id]` (initiator-only **slug**
and cluster wallet; `name` is not editable there), `GET /api/clusters` and `GET
/api/clusters/[slug]` (public: slug, churches, total raised, status and release
transaction; never the internal name, wallets or pastors), and `/api/admin/clusters*`
(admin: full CRUD + disband, editing both `name` and `slug`; verifier: view/edit, no
disband).

**Unique identity:** `name` and `slug` are unique across learn.tg (unique indexes on
`lower(btrim(name))` and `slug`); create, pastor-alias and admin-edit answer 409
`name_taken` / `slug_taken`. A **derived** slug is never rejected: when `suggestSlug(name)`
(initials of the words) is taken the cluster gets `<base>-<id>`; a **typed** slug is never
rewritten.

**Rules:** one cluster per church (409 via `getChurchCluster`); activation at
3 members; in-app notifications on invite/accept/reject/re-invite/activation/disband; the
public ranking shows the slug and links each row to `/{lang}/clusters/[slug]`; every step
(invitation sent/accepted/rejected/re-invited, alias change, initiator change, fund release)
is logged in `clustergd_history` and mirrored in `userevent`. **UI:** the private page is a
single `/{lang}/cluster` (creation, pending invitation with Yes/No, and the cluster itself) and
the **only** place where the presentation to Global Disciples is requested (the card on the
course page only links here). Its cards, in order: name/status/**public alias**, **Member
Churches** (each row with its members in learn.tg and its pastor's referrals, and *Leave cluster*
at the end), **Invitations** (referred pastors and by wallet), **Cluster fund balance**, **Country
fund balance**, **Donations to the cluster fund** (the fund-raising indicators), **Cluster
wallet**, **Fourth year budget**, **Program Director**, **Pastors approval**, **Present to Global
Disciples** and **History**. A cluster with fewer than three churches shows
the name, the member churches (with the way out), the invitations card (for the initiator) and
the history; the wallet, budget, director, approvals and presentation cards appear once it is
active.

**Out of scope:** multiple clusters per church, bulk invitations, external
notifications, on-chain member-count activation.

---

## Progress and Scoring System

The platform tracks user progress and scores through two main database tables:

### `guide_usuario` (per-guide progress)
- `points`: 1 if the guide was answered correctly, 0 otherwise
- `amountpaid`: Amount rewarded for this guide — USDT if paid, otherwise SLEARN (0 if not yet paid)
- `profilescore`: User's profile score at the time of submission

### Global user scores (in `usuario` table)
- `learningscore`: Total points across all guides and courses
- `profilescore`: Metric of user engagement (≥50 required for rewards)

### Progress calculation
When a user answers a guide correctly:
1. `guide_usuario.points` is set to 1
2. `updateUserAndCoursePoints()` recalculates the user's total `learningscore`
3. Progress percentages are recomputed based on completed vs total guides

The frontend displays progress using a three-color arc showing completion and payment percentages.

### Admin Dashboard

Verifiers access `/en/admin` to manage users and churches. Key features:
- **Pending Verifications**: Users who requested interviews
- **Recent Users / Churches**: Quick access to recently modified records
- **User Edit Modal**: Edit profile fields, verify data (checkboxes), assign churches, schedule interviews
- **Clusters** (`/{lang}/admin/clusters`, https://github.com/pasosdeJesus/learn.tg/issues/220):
  table of the GD clusters with search and status/country filters; edit the internal
  name, the public alias (`slug`) and the status, and disband (soft delete). The public
  ranking shows each cluster's alias and status (`pending`/`active`) and links to its
  public page `/{lang}/clusters/[slug]`.
- **Church data in the user modal**: while the user's church is not in the `church`
  table yet (`usuario.church_id` empty) the modal shows the declared church name and
  the autocompleted city, plus the **pastor name and WhatsApp** so the verifier can
  contact the pastor and create the church; once the church is registered the modal
  shows only that church's canonical name and location and hides the declared church
  data and the pastor contact. For a lead pastor (`church_relationship = 'pastor'`)
  the modal also shows the **church registration number and document** the pastor
  declared on their profile (`usuario.registration` / `usuario.registration_photo`);
  the verifier can correct the number and the denomination and upload, replace or
  delete the document, and assigning a church copies those to the `church` record.
- **Church Edit Modal**: Edit church details, view members, delete (soft-delete)
- **Calendar**: Verifier availability managed via CalDAV (Radicale)

See [Admin API](apps/web/app/api/admin/) for endpoint details. Verifier manual:
[doc/admin-guide.md](doc/admin-guide.md); church and pastor protocol:
[doc/church-registration.md](doc/church-registration.md).

### Additional Database Tables

##### `church` (places of worship)
- Managed by verifiers via `/api/admin/churches`
- Linked to users via `usuario.church_id`
- Tracks pastor info, location, denomination, registration
- **Lead pastor** (`pastor_id`): the church's **pastor principal** — must
  coincide with the single `usuario` whose `church_relationship = 'pastor'`.
  Roles live on the user (`usuario.church_relationship`): `'pastor'` (principal,
  one per church), `'co_pastor'` (secondary pastors, many allowed), `'leader'`
  (church leader, independent role — not the principal), `'member'`.
  Guarantees (migration `20260901074316_church_principal_roles`): partial unique
  index `one_principal_per_church` (max one principal per church) + trigger
  `trg_sync_church_principal` (keeps `church.pastor_id` in sync with the
  principal). The 22 SLEARN welcome bonus is paid **only** to the verified
  principal (`pastor-bonus.ts`), once per church.

##### `credential_emission` + `credential_metadata` (SBT cache)
- `credential_emission`: Records SBT minting events (user, course, tokenId, txHash)
- `credential_metadata`: Cached on-chain metadata (name, type, image URL, premium status)

---

## Metrics and Analytics System

In line with our principle of **transparency**, the project uses a robust, server-side-only metrics system to ensure data integrity and prevent client-side event manipulation.

-   **Core Principle**: The backend is the single source of truth. Events are not tracked by the client; they are recorded by the server as a side-effect of API calls being successfully processed. For example, a `guide_view` event is recorded when the `/api/guide` endpoint serves the guide content.
-   **Implementation**: The logic is handled within the Next.js backend. For detailed implementation, data flow, and the philosophy behind this approach, please refer to the `README.md` file in the `apps/web` directory.

The existing **Metrics Dashboard** (`/metrics`) visualizes this reliable, server-recorded data.

---

## Database Schema

The PostgreSQL database is shared between the Rails backend and Next.js backend. Rails manages the core schema through ActiveRecord migrations, while Next.js accesses the same tables directly via the Kysely ORM for performance-critical operations like answer validation and progress tracking.

### Core Rails Tables (PostgreSQL)

#### `cor1440_gen_proyectofinanciero` (courses)
- `id`: Primary key, referenced as `courseId` throughout the platform
- `titulo`: Course title displayed to users
- `subtitulo`: Optional subtitle
- `prefijoRuta`: URL path prefix (e.g., "gooddollar")
- `idioma`: Language ("en" or "es")
- Additional administrative fields for project management

#### `cor1440_gen_actividadpf` (guides)
- `id`: Primary key, referenced as `actividadpf_id` in related tables
- `proyectofinanciero_id`: Foreign key to `cor1440_gen_proyectofinanciero`
- `titulo`: Guide title
- `nombrecorto`: Short name used for ordering
- `sufijoRuta`: URL path suffix (e.g., "guide1") - must be non-empty for published guides
- `descripcion`: Optional description

#### Guide Ordering and Mapping
- Guides are filtered by `proyectofinanciero_id = {courseId}` and `sufijoRuta IS NOT NULL AND sufijoRuta <> ''`
- In the crossword validation API (`/api/check-crossword`), guides are ordered by `nombrecorto`
- Guide numbers (1-indexed) correspond to the position in this ordered list
- The frontend uses `sufijoRuta` to construct URLs: `/{lang}/{prefijoRuta}/{sufijoRuta}`
- **Note**: While the validation API orders by `nombrecorto`, other parts of the system (like the Rails backend API) may use different ordering. The `guideId` parameter in API requests is 1-indexed (position in ordered list), but the smart contract receives `actividadpf_id` (database ID from `cor1440_gen_actividadpf.id`). The backend translates between them via `guides.rows[guideId - 1].id`.

#### User Management Tables

##### `usuario` (users)
- `id`: Primary key
- `profilescore`: Engagement metric (≥50 required for blockchain rewards)
- `learningscore`: Total points across all guides and courses
- `updated_at`: Last update timestamp

##### `billetera_usuario` (wallet linking)
- Owned by the `generated-wallet` engine (R-#265 / m/REQ/50): a user may hold **N** wallets
  (`UNIQUE` on `billetera`, none on `usuario_id`), linked/unlinked through the engine.
- `billetera`: Wallet address (case-insensitive)
- `usuario_id`: Foreign key to `usuario`
- `linked_at` / `linked_by`: when and from which wallet the link was made (the oldest is the
  account's public address; there is no principal wallet)
- `answer_fib`: Correct crossword answers of each served puzzle, as a JSON map `{"<courseId>:<guideId>": [{"clue","answer"}]}` (last 12 guides; the pre-R-#311 pipe-separated value is kept under the `*` key and never graded)

##### `billetera_invitada` (pending invitations)
- Owned by the same `wallet` engine: an address invited to join an account
  (`direccion_invitada`, `usuario_id`, `expires_at` 30 days, `used_at`, `cancelled_at`),
  with **partial** unique indexes while pending, so a cancelled or expired invitation can
  be re-sent and the row stays for audit.
- `POST /api/wallet/invite` (verified inviter), `accept` (the invited wallet's SIWE, double
  step: probe then confirm) and `cancel` (idempotent). See `doc/siwe-auth-flow.md` §7.

##### `guide_usuario` (per-guide progress)
- `usuario_id`, `actividadpf_id`: Composite primary key
- `points`: 1 if the guide was answered correctly, 0 otherwise
- `amountpaid`: USDT amount rewarded for this guide (0 if not paid)
- `profilescore`: Snapshot of user's `profilescore` at submission time

##### `userevent` (user events)
- `id`: Primary key
- `usuario_id`: Optional foreign key to `usuario`
- `event_type`: Type identifier (guide_view, game_start, etc.)
- `event_data`: JSON payload with event-specific data
- `created_at`: Timestamp of event

##### `transaction` (blockchain & point transactions)

Single source of truth for all value movements — both on-chain (USDT, SLEARN, CELO) and off-chain (Learning Points). Every operation that changes a user's balance or records a blockchain interaction creates an entry here.

- `id`: Primary key
- `usuario_id`: Foreign key to `usuario`
- `wallet`: Wallet address that signed the transaction
- `type`: Operation type — `scholarship` (crossword reward), `donation` (user gave value), `donation_reward` (SLEARN cashback for donating), `pay-course` (premium course payment), `ubi-claim` (CELO basic income), `conversion` (SLEARN ↔ Learning Points), `pastor_bonus` (22 SLEARN pastor bonus), `referral_reward` / `referral_bonus` (referral incentives)
- `crypto`: Asset — `usdt`, `slearn`, `celo`, `learningpoints`
- `amount`: Human-readable amount (e.g., 10.00 USDT, 5.50 SLEARN)
- `balance_impact`: Net effect on user's balance — negative for outflows (donations), positive for inflows (rewards, scholarships)
- `hash`: Blockchain transaction hash (null for off-chain operations like Learning Points)
- `categoria`: Logical grouping (e.g., `'donation'` groups all donation types)
- `subcategoria`: Detail within category — `'course'` (course donation), `'cluster'` (cluster donation), `'country'` (country donation)
- `metadata`: JSON payload with operation-specific data (courseId, clusterId, processPaymentHash, etc.)
- `date`, `created_at`, `updated_at`: Timestamps
- `descripcion`: Optional human description
- `synced`: Whether synced with blockchain state

**Constraints:**
- `type` CHECK: `scholarship | donation | donation_reward | pay-course | ubi-claim | conversion | pastor_bonus | referral_reward | referral_bonus`
- `crypto` CHECK: `usdt | celo | learningpoints | slearn`
- `(crypto, hash)` UNIQUE (prevents replay attacks)

**Usage in leaderboard:** Leaderboard metrics aggregate this table — SLEARN net balance via `SUM(balance_impact)`, scholarships via `SUM(amount) WHERE type='scholarship'`, donations via `SUM(amount) WHERE type='donation'`. The leaderboard does not filter by `subcategoria`, showing total user donation activity regardless of destination.

**Guide counts (https://github.com/pasosdeJesus/learn.tg/issues/278):** the board also counts, per student, the marks the course page draws in front of each guide — **approved** (`guide_usuario.points > 0`), **paid in USDT** (`guide_usuario.amountpaid > 0`) and **paid in SLEARN** (a `transaction` row with `type = 'scholarship'`, `crypto = 'slearn'` and `metadata->>'guideId'` equal to the guide). Their **sum** is `guide_score` (shown as "Puntaje en Guías"/"Guide Score") and one of the components of the ranking (§ below). All courses count, free and paid, and the counts apply the R-#259 visibility rule like `sbt_count` (`lib/leaderboard-queries.ts`).

**Ranking: `platform_score` (https://github.com/pasosdeJesus/learn.tg/issues/278 §4).** The main criterion is a weighted sum (0-100) of six **normalized** components: `guide_score` 35%, `referral_count` 15%, `donations_usdt` 15%, `sbt_count` 15%, `slearn_balance` 10% and `profilescore` 10%. Each component is scaled with **min-max over `ln(1 + max(x, 0))`** (a single rule; it compresses the tail, so a skewed variable such as referrals does not behave like a binary bonus, and a flat component or a one-row population contributes 0 instead of dividing by zero). The windows are computed over the **board population** — `excluir_leaderboard IS NOT TRUE` **and region type 1 only** (`msip_pais.tipo_region <> 2`; `NULL` counts as type 1) — *before* the country filter, so a student's score and rank do not change with the visitor's filter; the canonical order is `platform_score DESC, usuario_id ASC` and the same definition yields the board's **Rank** column and the profile's rank (`/api/user/[id]`). Because the population carries no region type 2, the formula has no region branch, and `platform_score`, `profilescore` and `referral_count` are published **per row** (§2 of the requirement).

**Referrals (https://github.com/pasosdeJesus/learn.tg/issues/163):** the board lists, per student, the total number of users they referred (`referralrelationship` where the user is the referrer), computed in its own subquery grouped by referrer so the join cannot multiply the rows of `transaction`; its summary also shows the **platform total** (`totalReferrals`, scoped to the selected country when the board is filtered). The detail (pending, completed, payouts) stays in `/api/referral/stats`, which authenticates the owner.

### Data Flow Notes
1. User wallet connection creates/updates `billetera_usuario`; the credential is the NextAuth session cookie — there is no token column (R-#233 Phase 2)
2. Course and guide data is served by the Next.js app (`/api/course-catalog`, `/api/guide`), which queries the above tables
3. Crossword answers are validated against the course+guide entry of `billetera_usuario.answer_fib`, or the guide markdown when there is none (409 `crossword_stale` otherwise)
4. Progress is tracked in `guide_usuario`
5. Blockchain rewards update `guide_usuario.amountpaid`
6. User events (guide views, game completions, etc.) are recorded in `userevent` via the metrics tracking system
7. All blockchain transactions and value movements are recorded in `transaction` — single source of truth for leaderboard, transparency dashboard, and user transaction history

---

## Dates and Times (storage and display)

Rule: **everything is stored as UTC and shown in the user's timezone**, where "the user's
timezone" is the one of their **declared location**, not the device's.

- **Instants the user sees** (an interview date, a transaction, an event) live in a
  `timestamptz` column and travel as ISO strings with a timezone marker. The interview
  columns were migrated to `timestamptz` (`20260822000000_proposed_interview_timestamptz`)
  because the original `date` column shifted the hour (2PM → 5AM).
- **`timestamp without time zone` columns are a wall clock**: write them with
  `toDbTimestamp()` (`apps/web/lib/date-utils.ts`), which serializes UTC. A raw
  `new Date()` inserted by the driver stores the **writing machine's** wall clock, which
  is how the 2PM → 5AM shift appeared.
- **The user's timezone comes from the profile**: `department_timezone` first, then
  `country_timezone` (`msip_pais.timezone`; Colombia `America/Bogota`, Sierra Leone
  `Africa/Freetown`). When it is unknown the UI falls back to `UTC` **and says so**
  (`VerificationScheduler` prints "All times are in UTC (GMT+00:00)").
- **The verifier's working hours** are defined in the verifier's own zone
  (`VERIFIER_TIMEZONE`, default `America/Bogota`) and the availability API converts
  instants without depending on the machine's zone
  (`apps/web/app/api/verification/availability/route.ts`).
- **Deliberate exceptions, where the device zone *is* the user's zone**: the
  `datetime-local` inputs the verifier fills (`dbTimestampToLocalInput`) and the
  verifier's own agenda (`components/admin/CalendarWidget.tsx`).
- **A day in a calendar must be computed in the displayed zone**, never by slicing an ISO
  string (that gives the UTC day): `dateKeyInTimezone()` (`lib/date-utils.ts`) is the
  helper. Before 2026-09-30 the day cells used the device zone while the slots used the
  UTC day, so evening slots lit no cell in `VerificationScheduler`.

---

## Cache Update Triggers

**Policy:** Derived/cached data (scores, aggregates, rankings) must be kept fresh via **database triggers**, not periodic cron jobs or application-level timers. A cache row is stale only between the start and commit of the triggering transaction — never longer.

### Design Rules

1. **Triggers fire on data change, not on a clock.** Every INSERT/UPDATE/DELETE on source tables recalculates affected caches immediately.
2. **Triggers are PostgreSQL functions** defined in migrations alongside the tables they observe.
3. **Application code never writes to cache tables directly** — only triggers do.
4. **Cache tables are read-only from the application layer.**

### Example: Cluster Score Cache (R-#154)

```sql
-- Trigger on transaction table: recalculate cluster score when SLEARN/USDT changes
CREATE OR REPLACE FUNCTION update_cluster_score_from_transaction()
RETURNS TRIGGER AS $$
BEGIN
  -- Recalculate affected cluster score cache
  PERFORM refresh_cluster_score(NEW.usuario_id);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_transaction_cluster_score
  AFTER INSERT OR UPDATE ON transaction
  FOR EACH ROW
  EXECUTE FUNCTION update_cluster_score_from_transaction();
```

### When to use triggers vs application code

| Scenario | Use |
|----------|-----|
| Aggregate score/rank from multiple tables | Trigger |
| Single-row derived value (e.g., `balance = SUM(...)`) | Trigger |
| Complex multi-step business logic with external APIs | Application code (call trigger-compatible functions) |
| Real-time notifications (WebSocket, push) | Application code after DB commit |

### Trigger ordering

If multiple triggers fire on the same event, they execute in alphabetical order by trigger name. Prefix triggers with a sequence number when order matters: `trg_01_...`, `trg_02_...`.

---

## Data Privacy Policy

Communications between users, and between pdJ and users, are **confidential by default**.

### Rules

1. **Communications are not stored in the database** unless explicitly required by a REQ.
2. **If stored, they must be encrypted** using the pattern defined in R-#153 (AES-256-GCM with wallet-derived DEK for users, ECIES for pdJ access).
3. **API responses never include message content** — only metadata (timestamps, status, participant IDs).
4. **Private notes and internal communications** use the messaging system (R-#162), not free-text columns on entity tables.
5. **User-facing text fields** (cluster names, course descriptions, public profiles) may be plaintext — they are intentionally public.
6. **Category B content is private by default** (https://github.com/pasosdeJesus/learn.tg/issues/259): whether a learner completed category B courses is never published unless they opt in, no credential (SBT) is minted for those courses without that opt-in, and the learner can revoke any SBT they hold. The course flag lives in `cor1440_gen_proyectofinanciero.contenido_sensible` and the two visibility switches on `usuario`. The initial state of the category B switch depends on the country: `msip_pais.tipo_region` classifies the country (1 = region type 1, 2 = region type 2, `NULL` = unclassified; migration `20260923152923`, whose list and source live in the private `.crushrules`) and a trigger materialises the switch once the country is known and classified (off in a region-type-2 country, on elsewhere); while the country is unknown or unclassified the switch stays undecided (`NULL`, read as do-not-publish), a change of country recomputes it automatically and the learner can change it by hand afterwards (that value stays while the country does not change; migration `20260923155642`).
7. **What is downloaded to the device follows the same switches** (https://github.com/pasosdeJesus/learn.tg/issues/256): the explicit offline store (`learn-tg-offline`) keeps a downloaded category B course only while the learner's visibility switch is on, paid courses only for the wallet that downloaded them, and disconnecting the wallet or deleting it removes those copies. The device must not reveal the affiliation on its own, and queued (unsent) answers are never deleted by that cleanup.

### Sensitive data that MUST be encrypted or excluded

| Data | Handling |
|------|----------|
| Pastor names, WhatsApp, ID documents | Encrypted (R-#153) |
| Church locations in restricted regions | Encrypted or stored as country-only |
| GD contact notes, internal pdJ notes | R-#162 messaging (Phase 2), not in entity tables |
| Private messages between users | R-#162 encrypted messages |
| Donor identities (if anonymous) | Wallet address only, no personal data |

### What API endpoints expose

```typescript
// ⏳ Planned (https://github.com/pasosdeJesus/learn.tg/issues/157) — not yet implemented
GET /api/gd/contact/:clusterId
→ { cluster_sent_at, pdj_sent_at, gd_responded_at, released_at, status }

// ❌ Never — message content or notes
// Use R-#162 messaging endpoints instead
```

### Quantum Readiness

| Layer | Algorithm | Quantum resistance |
|-------|-----------|-------------------|
| Data at rest | AES-256-GCM | ✅ Grover's reduces to ~128-bit effective — still infeasible |
| User DEK derivation | ECDSA (secp256k1) via `personal_sign` | ❌ Shor's can recover private key → reconstruct DEK |
| pdJ DEK encryption | ECIES over secp256k1 | ❌ Shor's breaks ECC → DEK exposed |

**Impact:** If a cryptographically relevant quantum computer emerges (~4000+ logical qubits), all secp256k1-based operations are compromised. This is not specific to learn.tg — it would break **all Ethereum wallets, all smart contracts, and the entire Celo network simultaneously**. The mitigation path is two-fold: (1) Ethereum's migration to post-quantum signatures for on-chain operations, and (2) R-#166 introduces SPHINCS+ (NIST-standardized, hash-based) at the off-chain encryption layer for learn.tg, which is independent of Ethereum's timeline. A CRQC is widely estimated at 10-20+ years out by NIST, NSA, and academic consensus.

---

## Key Technologies

| Component | Tech | Purpose |
|-----------|------|----------|
| Major Backend | Rails + PostgreSQL | Course/user management, admin interface |
| Smart Contracts | Solidity + Hardhat | USDT reward distribution, vault management |
| Frontend & API | Next.js + React + TypeScript | UI, content delivery, SIWE auth, answer validation |
| Blockchain | Celo | USDT transfers, decentralized rewards |
| Content | Markdown | Guide storage, version control |
| Metrics & Analytics | Next.js + Recharts + PostgreSQL | User engagement tracking, performance metrics, dashboard visualization |
| Wallet | OKX/Metamask/etc | User authentication and reward receipt |

### Smart Contract Addresses

Contract addresses are stored as JSON files in `apps/contracts/deployments/{Contract}/{network}.json` —
the primary source for vaults, SLEARN, and ClusterFunds. Legacy/testnet contracts use documented
env fallbacks (see below). Deployment JSONs present in this repo:

```
apps/contracts/deployments/
  SLEARN/{network}.json
  LearnTGVaults/V4/{network}.json
  LearnTGVaults/V5/{network}.json
  ClusterFunds/{network}.json
  ClusterFundsV2/{network}.json
```

Address resolution per contract:
- **Vaults (V5/V4)**: `LearnTGVaults/V{4,5}/{network}.json` (`getV5Address`/`getV4Address`),
  env fallbacks `NEXT_PUBLIC_DEPLOYED_AT_V5` / `NEXT_PUBLIC_DEPLOYED_AT`. V3 (legacy) uses
  `NEXT_PUBLIC_DEPLOYED_AT` only.
- **SLEARN**: `@pasosdejesus/mpdj/blockchain/ecosystem-addresses` (`SLEARN_ADDRESSES`) first,
  then `SLEARN/{network}.json`.
- **ClusterFunds / ClusterFundsV2**: `ClusterFunds/{network}.json` / `ClusterFundsV2/{network}.json`
  (`@pasosdejesus/m/blockchain/deployments` `readDeployment`).
- **CeloUbi**: env `NEXT_PUBLIC_CELOUBI_ADDRESS` (no deployment JSON).
- **Credentials (SBTs)**: `PasosDeJesusCredentials/{network}.json` (expected, generated by the
  sivel3 ecosystem tooling; not committed here) with env fallback
  `NEXT_PUBLIC_PDJCREDENTIALS_CELO_ADDRESS`.

**Reading addresses in scripts** (`apps/contracts/scripts/`):

```typescript
import * as path from "path"
import * as fs from "fs"
const network = process.env.NEXT_PUBLIC_NETWORK || "celoSepolia"
const file = path.join(__dirname, "..", "deployments", "ClusterFunds", `${network}.json`)
const { address } = JSON.parse(fs.readFileSync(file, "utf8"))
```

**Reading addresses in Next.js backend** (`apps/web/`):

Use `@pasosdejesus/m/blockchain/deployments`:

```typescript
import { readDeployment } from "@pasosdejesus/m/blockchain/deployments"
const network = process.env.NEXT_PUBLIC_NETWORK || "celoSepolia"
const deployment = readDeployment(network,
  path.join(process.cwd(), "..", "contracts", "deployments"),
  { contract: "ClusterFunds" }
)
const address = deployment?.address
```

**Do NOT** add `NEXT_PUBLIC_*_ADDRESS` environment variables for contract addresses.
Environment variables are for secrets and network configuration (RPC URLs, API keys),
not for derived data like deployment addresses.

---

## Development & Deployment

- **Start order:** Rails backend first, then Next.js frontend
- **Environment:** adJ 7.8 recommended (includes all dependencies)
- **Testing:** Hound CI, CodeClimate integration
- **Code Quality:** Automated linting and security checks
- **Live Deployment:** Running at https://learn.tg

---

## Admin API Authentication

All endpoints under `/api/admin/*` that expose or modify sensitive data **MUST**
require authentication. The admin dashboard's client-side wallet check is NOT
sufficient — API endpoints must independently verify the caller.

### Rules

1. **Every admin endpoint** must read `NEXT_PUBLIC_VERIFIER_WALLET` and reject
   requests that don't include a valid verifier wallet address.
2. **The wallet address** must be sent as a query parameter (`?wallet=0x...`) or
   in the request body.
3. **Calendar endpoints** (`/api/admin/calendar/*`) are equally sensitive —
   they expose verifier schedules and must be protected.
4. **Read-only endpoints** (`GET /api/admin/users`, etc.) are also sensitive
   (user emails, phone numbers, verification status) and require auth.

### Implementation pattern

```typescript
const VERIFIER_WALLETS = (process.env.NEXT_PUBLIC_VERIFIER_WALLET || '')
  .split(',').map(w => w.trim().toLowerCase()).filter(Boolean)

function isVerifier(wallet: string): boolean {
  return VERIFIER_WALLETS.length > 0 && VERIFIER_WALLETS.includes(wallet.toLowerCase())
}
```

### Exceptions

- `GET /api/admin/check-verifier` is intentionally public — it lets the
  frontend verify if a wallet is a verifier without exposing data.
