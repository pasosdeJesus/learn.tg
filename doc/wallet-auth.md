# Wallet Auth — Custom Implementation

How wallet connection, SIWE authentication, and transaction signing work in
learn.tg after removing RainbowKit + wagmi (R-#186).

> **Scope:** this is the **learn.tg app** integration (its components, hooks and
> SIWE session). The in-app wallet is shared from `m`: the core
> `@pasosdejesus/m/wallet` (`m/REQ/14`) and the React layer
> `@pasosdejesus/m/wallet/next` (`m/REQ/37`); its architecture and package READMEs
> live in the `m` repo (`m/doc/wallet-architecture.md`).
> For the end user, see [pdJ-wallet.md](pdJ-wallet.md).
>
> **Out of scope:** MiniPay (decision of 2026-11-20). The project does not seek to
> appear in its catalog nor to adapt the flows to its wallet; wallet-browser
> detection covers Rabby/MetaMask/OKX/OneKey and generic embedded webviews.

> **Agent checklist:** the non-negotiables (credential, invites, handover, key handling and
> troubleshooting) are in [auth-wallet-invariants.md](auth-wallet-invariants.md).
>
> **Consumed vendored:** `packages/generated/wallet` (**0.1.8**) and
> `packages/generated/pq-connect` (**0.1.2**). Never edit those copies:
> re-vendor them with `bin/m eng:sync --vendor … --prepare` (AGENTS.md trap 10) and rebuild
> the engines, or `bin/m eng:verify` fails.

## Architecture

```
┌─────────────────────────────────────────────────┐
│                    App Layer                      │
│  ConnectWalletButton  WalletEventListener         │
│         │                    │                   │
│         ▼                    ▼                   │
│  window.ethereum (direct)   useSession()          │
│         │                    │                   │
│         ▼                    ▼                   │
│  ┌──────────┐    ┌──────────────────────┐        │
│  │  SIWE    │───▶│  NextAuth Session     │        │
│  │  sign    │    │  (JWT in cookie)      │        │
│  └──────────┘    └──────────┬───────────┘        │
│                             │                    │
│              ┌──────────────▼──────────────┐     │
│              │      useAuthAddress()        │     │
│              │  session ∥ localStorage      │     │
│              └──────────────┬──────────────┘     │
│                             │                    │
│         ┌───────────────────▼──────────────┐     │
│         │   usePublicClient / useWalletClient│     │
│         │   useWriteContract                │     │
│         │   (viem + custom(window.ethereum)) │     │
│         └──────────────────────────────────┘     │
└─────────────────────────────────────────────────┘
```

**Key principle:** NextAuth session JWT is the single source of truth for
user identity. Wallet connection state (wagmi) is no longer tracked
separately.

**Two wallets (R-#244 MVP):** the header shows **one** "Connect Wallet" button
(`WalletConnect` from the `wallet` engine, R-#265 §3.9) whose modal lets the user pick
between the **in-app wallet** (`@pasosdejesus/m/wallet` core + `@pasosdejesus/m/wallet/next`
React layer) and the **external** wallet (`ConnectWalletButton`, `window.ethereum`).
`useWalletProvider()` resolves the effective EIP-1193 provider — the in-app one while it is
unlocked, otherwise the injected one — and every wallet hook goes through it.

### Detecting the in-app provider (R-#254)

UI that must behave differently can tell which wallet is in use without a request:

| Where | How |
|-------|-----|
| React | `useWalletProvider().isInApp` — the effective provider is the in-app wallet (true while it is unlocked) |
| React | `useAuthAddress().isInAppUnlocked` / `inAppAddress` — the in-app wallet is unlocked, regardless of the session |
| Provider | `provider.isPdJWallet === true` (`@pasosdejesus/m/wallet`, `provider.ts`) — the flag a library can read on `window.ethereum` when the in-app wallet is the injected one |
| Hook | `useInAppWallet().status` — `no-wallet` / `locked` / `unlocked` |

`wallet_watchAsset` is **not** implemented by the in-app provider: its panel always
lists CELO, USDT and SLEARN, so "add token to wallet" buttons are pointless there.
The home page hides its `AddSlearnButton` when `isInApp` is true (the operator
reported on 2026-09-21 that pressing it did nothing with the in-app wallet).

### Provider robustness (R-#236, R-#246 §14)

| Behaviour | Where | Notes |
|-----------|-------|-------|
| Gesture first | `WalletDialog` auto-attempt effect | With a passkey enrolled the dialog asks for the gesture as it opens (no field, no extra tap); a cancelled gesture or a device without one falls back to the password field. Decision of 2026-09-25: the "preferred method" memory (`pdj-wallet:unlockPreference`) was removed, so one cancellation no longer silences the gesture on later opens |
| Lock generation | `currentLockEpoch()` + `assertStillUnlocked()` (provider) | A lock (idle, ✕, delete) bumps the generation: a signature approved before it is not signed nor broadcast after it |
| Passkey cleanup | `signalUnknownCredential()` via `forgetBiometricCredential()` | Disabling the gesture or deleting the wallet tells the authenticator the passkey is gone (Chrome 132+) |
| Cancellation | `isUserCancelledError()` | `NotAllowedError`, `AbortError` and `cancel*` all read as "the user cancelled" in the dialog |
| Provider events | `provider.on('accountsChanged'|'disconnect', …)` | Emitted when the wallet locks or is deleted (module-level registry, so a subscriber survives the provider being recreated); `chainChanged` fires when `wallet_switchEthereumChain` changes the declared network |
| Chain switch | `wallet_switchEthereumChain` | Switches between the two known networks (Celo 42220 ↔ Celo Sepolia 11142220) with `setWalletChain`: the key is the same everywhere, only the network the wallet declares changes (it stays valid, the biometric seal only covers `cipher`/`kdf`). Returns `null`, emits `chainChanged`, and `eth_chainId`/`net_version` answer the new chain. An **unknown** chain answers **4902** (EIP-1193), as does `wallet_addEthereumChain` (both chains are already "added") |
| Chain pre-flight before paying/donating | `lib/ensure-chain.ts` | The payment modals check `eth_chainId` before signing: an **external** wallet is asked to switch to the app's chain (adding it first if unknown); an **in-app** wallet created on the other network switches too (operator report, 2026-09-27: paying the GD course on production with a wallet created on the test site), and the modal only explains the failure if the switch really did not happen. Both `CheckoutModal` (premium purchase) and `DonateModal` (every donation, including the native CELO path) call it, so the raw viem `ChainMismatchError` never reaches the learner (R-#266). `getAppChain()` in `lib/app-chain.ts` is the single source of the chain |
| KDF calibration | `calibrateIterations()` in `crypto.ts` | Measures one derivation and scales it to ~400 ms, clamped to [600 000, 5 000 000]; the count lives in the record and an older record is re-encrypted on unlock |

## Components

### ConnectWalletButton (`components/ConnectWalletButton.tsx`)

Custom connect/disconnect button. Replaces RainbowKit's `ConnectButton`.

**Connect flow:**
1. `window.ethereum.request({ method: 'eth_requestAccounts' })`
2. Ensure correct chain (Celo mainnet or Sepolia)
3. Get CSRF token from `/api/auth/csrf`
4. Build SIWE message with EIP-55 checksummed address (`getAddress()`)
5. Sign via `window.ethereum.request({ method: 'personal_sign', ... })`
6. `signIn('credentials', { redirect: false, message, signature })` from
   `next-auth/react`: it POSTs to `/api/auth/callback/credentials` and then calls
   `__NEXTAUTH._getSession({ event: 'storage' })`, so the SessionProvider is updated
   **without reloading** the page (a reload would drop the in-app key from memory)
7. Store `sessionAddress` in localStorage (cold-session fallback for
   `useSession()`, #5719). There is no API token: the NextAuth session cookie
   (HttpOnly) is the credential (R-#233 Fase 2)

**Disconnect flow:**
1. Remove `sessionAddress` from localStorage
2. Call NextAuth `signOut({ redirect: false })`
3. Redirect to `/`

**Features:**
- i18n support (en/es)
- EIP-55 address normalization (OneKey returns lowercase)
- Hydration-safe localStorage (useState + useEffect, no SSR mismatch)
- Chain detection + auto-switch with fallback to `wallet_addEthereumChain`

### WalletSelector (`components/WalletSelector.tsx`)

Mounted in `Header` (R-#238/R-#265 §3.9). Without a session the header shows **one**
button: `WalletConnect` from the engine (`generated-wallet/next`), whose dialog is the
place to choose (operator decision, 2026-10-17: one modal, not several header buttons).
The body is overridden with `renderBody` to keep learn.tg's flows.

| State | UI |
|-------|----|
| `no-wallet` | "Connect Wallet" → modal: **Use in-app wallet** (opens `WalletDialog`) plus **Use external wallet** (`ConnectWalletButton`, full chain + SIWE) when a provider exists |
| `locked` / `unlocked` with a stored PQ identity (R-#327) | Same modal: the primary action is always the **in-app wallet (EOA)**; a secondary **Sign in with PQ (experimental)** option appears with the warning (authentication only, no funds, address may change, do not send tokens to it) |
| `unlocked` without a session | Same modal: "Sign in with in-app wallet" (opens `WalletDialog`, which runs the SIWE) |
| unlocked **and** session matches | Short address (prefixed `PQ-` when `walletScheme === 'pq'`) + "Disconnect" (clears `sessionAddress`, locks the wallet, signs out); a PQ session also shows "Use EOA wallet"; the pill opens `WalletPanel` **always** (see below) |
| wallet browser | The modal lists the external wallet **first** (`data-external-primary="true"` on `[data-testid="wallet-selector"]`), with the in-app one as the alternative and the WebAuthn note |

The modal also offers "import your recovery phrase" (R-#270 §3.1). `WalletSelector` listens to
`learn.tg:open-in-app-wallet-dialog` (the unlock buttons of the donation/purchase modals and the
Accounts tab "Experimental PQ identity" action).

**The pill always opens the panel** (2026-10-17). The SIWE now goes through
`signIn('credentials', { redirect: false })` of `next-auth/react`, which refreshes the
SessionProvider after the callback (it calls `__NEXTAUTH._getSession({ event: 'storage' })`),
so the page no longer reloads and the in-app key stays in memory. Calling `update()`
instead does **not** work in next-auth 4 when there is no session yet
(`if (loading || !session) return`, an open v4 bug:
[#13173](https://github.com/nextauthjs/next-auth/issues/13173)); posting the callback by
hand forced a reload and a second unlock. `WalletPanel` also opens read-only when the
wallet is locked and its Accounts tab offers "Unlock your in-app wallet"
(`onRequestUnlock` → `WalletDialog`).

**Link and invite live in the account, not in the header** (operator preference, 2026-10-17):
the **Accounts** tab — last (fifth) in `WalletPanel` (`tabOrder={['balances','receive','send','collectibles','accounts']}`)
— and the profile's "Wallets in this account" section. `components/AccountWalletActions.tsx`
composes both and only renders "Link another wallet" when `lib/wallet-availability.ts`
detects another wallet: the in-app one when it is not the session's, another permitted
account on the external provider, a second EIP-6963 provider, or an external wallet while
the session is the in-app one.

The panel's tab bar is a **horizontal scroll** (`flex` + `overflow-x-auto`, each trigger
with its natural width) instead of equal grid columns: with five labels,
`Collectibles`/`Coleccionables` did not fit on a 360-dp Android screen (A54) and overlapped
the next tab, while short labels looked padded unevenly (operator, 2026-10-17).

**Unlinking revokes the credentials of that wallet** (R-#265 §3.3, operator decision
2026-10-18). `POST /api/wallet/unlink` removes the secondary wallet and **then** burns, on
chain, the course SBTs minted to it (`revokeCourseCredential`); doing it after the unlink
means a refused operation (`409`, last wallet) burns nothing. The response carries
`revoked` and `revokeFailures`, both logged in `userevent`, so a verifier can retry
(`POST /api/admin/credentials/revoke`) or re-mint to another wallet of the account. The
Accounts tab states it (`components/AccountWalletActions.tsx`, `showUnlinkWarning`) and
`WalletPanel` calls `reconcileDownloadedCourses()` with the response so the offline copies
stop accepting the removed wallet (and are deleted only when no wallet of the account can
read them).

### Experimental post-quantum identity (leanSPHINCS, R-#327 / m REQ/97)

**The EOA is the primary wallet and account identity in learn.tg; the PQ layer is
experimental and optional.** The in-app EOA is created/imported with **12 words**
(`configureInAppWallet({ mnemonicWords: 12 })`). The PQ identity is an **explicit opt-in**
with its **own 24-word seed**, never derived from the 12-word wallet phrase and never
created or linked automatically. PQ is only for sign-in, identification and
authentication; it holds no funds and cannot sign on-chain transactions.

- **Separate 24-word PQ seed:** `PqSeedStore` from `@pasosdejesus/m/wallet` (created by
  `createPqIdentity` in `generated-pq-connect` with `newMnemonic(24)`) encrypts it with
  PBKDF2-SHA256 600,000 iterations + AES-256-GCM and stores `{ v: 1, salt, iv, ct }`
  (base64) in `localStorage` under `learn.tg.wallet.pqSeed:<eoa>`. Losing the PQ seed
  affects only the PQ identity, never the EOA wallet.
- **Explicit opt-in and link:** from the Accounts tab (or profile) the **Experimental PQ
  identity** action (`AccountWalletActions`, `wallet-pq-manage`) opens `WalletDialog`. In
  the unlocked step the shared **`PqIdentityPanel`** (`@pasosdejesus/m/wallet/next`)
  warns that PQ is experimental, authentication-only, has no funds and its address may
  change; the user creates the identity, saves/copies its 24-word phrase once and passes
  the **three-word quiz** (`WalletRecoveryStep`, shared `VERIFY_WORDS`) before the seed is
  encrypted and linked. The encryption password is entered twice (shared
  `WalletPasswordInput` with the visibility eye) and a mismatch blocks creation. The
  identity is derived with `pqAccountAddress(pqPublicKey)` (`generated-pq-connect`), the
  encrypted seed is stored for the EOA, and the unlocked in-app EOA signs the canonical
  `buildPqLinkMessage` (`appName: 'Learn.tg'`, EIP-191) to `POST /api/wallet/pq-link`
  through `linkPqWithProvider`; the server checks `pqAddressMatchesKey` and links the PQ
  address as another wallet of the same account (`billetera_usuario.tipo = 'pq'`,
  `clave_pq` = 40 bytes). The session stays EOA. An existing 24-word PQ phrase can be
  restored and re-linked on another device.
- **Explicit PQ sign-in only:** the EOA is the default in the connect modal and in the
  dialog. PQ sign-in is offered as a secondary, clearly-labelled experimental option when
  this device has both the public link (`learn.tg.wallet.pqLink:<eoa>`) and the encrypted
  seed. It can be unsealed with the wallet password (fallback) or with the wallet's
  **fingerprint/Face ID** gesture: `PqBiometricStore` from `@pasosdejesus/m/wallet` seals
  the 24-word PQ seed with the WebAuthn PRF secret of the wallet's existing passkey
  (`readBiometricRecord`/`evaluatePrf`/`sealWithPrfSecret`/`unsealWithPrfSecret`) in
  `learn.tg.wallet.pqBiometric:<eoa>` (non-secret record). Creating/restoring a PQ identity
  while biometrics are enabled seals it automatically; the unlocked dialog also offers
  **Protect PQ with fingerprint or Face ID** when a PQ seed is cached. Choosing PQ from the
  connect modal auto-prompts the gesture (`wallet-pq-biometric-unlock`); the decrypted seed
  lives only in module memory while unlocked and is cleared on lock/close. Disabling
  biometrics, unlinking or deleting the wallet clears the PQ PRF record. The leanSPHINCS
  SIWE (`signInWithLeanSphincs` from `@pasosdejesus/m/wallet/next` with learn.tg's
  `buildLearnTgSiweMessage` and `signPqSessionPayload` in `lib/pq-sign-in.ts`;
  `scheme: 'leansphincs'`, `pqPublicKey`) sets `walletScheme: 'pq'` in the
  session/JWT and `authorize()` refuses any PQ login unless the linked row exists
  (`tipo='pq'` and matching `clave_pq`).
- **`PQ-` display prefix:** every PQ address presented to a person starts with `PQ-`
  (`lib/wallet-display.ts`: header pill, account wallet list, wallet panel rows/notice,
  dialogs and the test page). The prefix is display-only: APIs, keys and on-chain values
  always use the bare `0x` + 40 hex address. The vendored `WalletPanel` has no address
  prefix prop; the learn.tg wrapper hides its main address and money tabs in a PQ session
  and shows the prefixed address in its notice.
- **PQ sessions cannot move money (m REQ/97 §5):** with `walletScheme === 'pq'` the
  `WalletPanel` wrapper hides balances, receive, send and collectibles (only Accounts
  remains) and shows a switch-to-EOA notice; `PqFundsBlockedNotice` blocks donations,
  premium checkout, Celo UBI and GoodDollar claims, explaining why and offering
  `openInAppWalletDialog({ scheme: 'eoa' })`. The header also shows **Use EOA**, which
  signs in with the in-app EOA through the normal SIWE. `WalletDialog` does not re-sign or
  downgrade a session when it is only opened to unlock the wallet for the panel.
- **Lifecycle:** unlinking the PQ wallet from the dialog or panel clears the local public
  link and the encrypted seed (`clearPqIdentity`); deleting the wallet clears the PQ
  identity too. Replacing a PQ identity is unlink + create (or restore with the 24 words).
  `GET /api/wallet` exposes `tipo`/`clave_pq` so the UI never guesses the scheme from the
  address (both are `0x` + 40 hex).
- **Server kill switch:** setting `PQ_EXPERIMENTAL_ENABLED=0` (or `false`) in the API
  environment makes `POST /api/wallet/pq-link` answer `503` and `authorize()` reject
  `scheme: 'leansphincs'` logins at runtime; the flag is read by the
  `apps/web/app/api` submodule and deployed with it. The CSP already includes
  `'wasm-unsafe-eval'` for `ox/wasm` (see [csp.md](csp.md)).
- **Production gates still owned by the operator (R-#327):** server-side denial of
  money/credit API routes when the session wallet is PQ (the client blocks cover the UI),
  rehearsed migration backup/rollback, rate limits/logs review and the `:9001` deploy/E2E
  run.

### LinkWalletButton (`components/LinkWalletButton.tsx`)

R-#265 §3.2: adds another wallet to the **account** of the current session (label "Link
another wallet" / "Vincular otra billetera"). It is rendered by `AccountWalletActions` in
the Accounts tab and the profile, and only when another wallet is detected (see
`lib/wallet-availability.ts`). There is no wallet picker — the operator's
decision (2026-10-15) is that the **active** wallet signs. `lib/wallet-link.ts`
(`detectActiveWalletSigner`) resolves it in this order:

1. the **in-app** wallet, when unlocked **and** not the session's (no extension is bothered
   when the case is already solved);
2. otherwise the **external** wallet (`getExternalProvider()`: EIP-6963 / `window.ethereum`).
   Enabling an extension does **not** grant the site access, so when `eth_accounts` returns
   `[]` the wallet is asked with `eth_requestAccounts` (the operator hit this on 2026-10-16:
   OneKey was active but the button answered "that wallet is already in your account");
3. the session's own wallet never signs (it is already in the account).

The SIWE uses the NextAuth `csrfToken` as nonce and the POST goes to `/api/wallet/link`,
where `lib/siwe-server.ts` re-verifies domain/chain/nonce and the `wallet` engine does the
link. The messages explain each outcome (linked, already in the account, no wallet, owned by
another account, cancelled). `e2e/specs/wallet-link-second-wallet.spec.mjs` covers the whole
flow with a mock external wallet whose accounts stay empty until `eth_requestAccounts`.

### InviteWalletControl (`components/InviteWalletControl.tsx`)

R-#265 §3.2, the **between-devices** case: `LinkWalletButton` needs both wallets in the same
browser; the invitation covers the wallet that signs later, on its own device. It sits with
the link control in the Accounts tab of `WalletPanel` and in the profile, and lets the learner
paste an address, invite it, list the **pending invitations** of the account and cancel them.

- The inviter must be a verified profile: `lib/wallet-invite-policy.ts`
  (`INVITER_MIN_PROFILE_SCORE = 50`, the same bar as the on-chain rewards) and
  `POST /api/wallet/invite` answers `403` otherwise. **Exception (2026-10-21):** a
  low-score account may invite an address that already belongs to a **verified account**
  (profile score, Self passport or church verification) — this is the *handover* path of
  R-#288, where the verified account survives; see `HandoverWalletControl` below. The
  invited wallet always signs the `accept`, so nothing is merged without its consent.
- The invited wallet's plain sign-in is **refused** (`authorize()` does not create an
  account for a wallet with a pending invitation), so the client probes the invitation after
  the failed credentials POST, asks for explicit consent and, when accepted, links and
  **retries with the same signature**. The decision lives in `lib/wallet-invitations.ts` and
  is called from `lib/in-app-siwe.ts` (in-app) and `components/ConnectWalletButton.tsx`
  (external); the SIWE message, its domain/chain/nonce and the probe endpoint are described
  in [siwe-auth-flow.md](siwe-auth-flow.md) §7.
- A cancellable invitation releases the partial unique index, so the same address can be
  invited again (`POST /api/wallet/cancel`, idempotent).

### HandoverWalletControl (`components/HandoverWalletControl.tsx`)

R-#288: the in-app wallet joins an **existing verified account** and the duplicate account
it created is deleted. It lives with the account actions (Accounts tab and profile) and has
two sides, decided by the server:

- the **duplicate** (unverified in-app account) types the wallet address of the verified
  account and sends the request (`POST /api/wallet/invite` with `mode: "handover"`);
- the **verified** account sees the request (`GET /api/wallet` → `receivedInvitations`) and
  accepts by signing a SIWE with the session wallet (`POST /api/wallet/accept` with
  `confirm: true`). `lib/wallet-handover.ts` moves every wallet of the duplicate and deletes
  its account in one transaction. It can also **dismiss** the request without signing
  (`POST /api/wallet/cancel` with `receivedId`), which only matches rows addressed to one of
  its own wallets.

The mode is inferred at accept: a `link` invitation can never target an address that already
has an account (the engine refuses it), so a pending invitation for a linked address is a
handover. Nothing is merged: the operator confirmed (2026-10-22) that a duplicate holds no
`transaction` rows, purchases or credentials. Anything of value in the duplicate (monetary
rows, credentials, church/reputation/cluster data, referral relationships) makes the
operation **refuse**; the reference list is read from `pg_constraint`, so a new foreign key
to `usuario` cannot be forgotten. `apps/web/m-engine.json` declares `billetera_invitada`
again because the app now writes the handover request and reads received ones.

### Admin wallet link (R-#325)

`POST /api/admin/user/[id]/wallets` (admin only, `authenticateAdmin`) links a new
in-app wallet address to an existing account from the user modal
(`components/admin/AdminCredentialsSection.tsx`). The existing `usuario` is always
the survivor: its profile, profile score, verification, church data, privacy
switches, progress and credentials are untouched. A free address is inserted into
`billetera_usuario` with `linked_by = admin:<verifier wallet>`; if the address
already belongs to the same account the call is idempotent; if it belongs to a
temporary in-app account, `lib/admin-wallet-link.ts` reuses the handover guard
(R-#288) inside one transaction and only absorbs the duplicate when it is
unverified, not a verifier and holds no value, otherwise it answers `409` with
the blocking reason. The action is recorded in `userevent` as `admin_wallet_link`.

### WalletDialog (`components/WalletDialog.tsx`)

Since F2 of https://gitlab.com/pasosdeJesus/m/-/work_items/75 the modal is the
**shared** `WalletDialog` from `@pasosdejesus/m/wallet/next`. This repo keeps a thin
wrapper that injects only the app decisions: the SIWE glue with invitations
(`lib/in-app-siwe.ts`), the RPC (`lib/rpc-url.ts`), the migration guide, the **legacy**
backup key (`learn.tg.wallet.backupConfirmed`, so already-confirmed backups stay
confirmed) and the device cleanup (`clearRestrictedCourseCopies`, R-#256). The flow
itself (create/import, protect step, 12 words + three-word quiz, unlock, biometrics,
delete) lives and is tested in the package; the wrapper closes the dialog after a
successful sign-in, after the wallet is deleted **and** when the package notifies
`onSignedIn` (`m@0.41.2`), which covers the case where the wallet already had a session
and only had to be unlocked (before that the dialog stayed open, see REQ/75 §10).

Modal with the whole in-app flow (it does not belong in the header): create or
import with a PIN, show the **12 words for manual backup** with a confirmation
step, unlock an existing wallet, delete the wallet, and finish with the SIWE
sign-in (`lib/in-app-siwe.ts`, same `signIn()` of `next-auth/react` as the external
wallet, which refreshes the session without reloading).

Every password field is the package's `WalletPasswordInput` (formerly
`components/PasswordInput.tsx`, now in `m`), with the **eye** to reveal what was typed
(R-#269): the password cannot be recovered (only the 12 words can) and it is asked
again on every unlock and on the enrolment, so a typo is expensive. The button is
`type="button"` (it never submits the form) and carries `aria-pressed` plus the
accessible name.

Two behaviours came out of the operator's manual testing on 2026-09-15:

- The creation used to happen inside the header through `InAppWalletSetup`,
  which had **its own copy of the hook state**: the selector kept seeing `locked`
  and the button looked dead. `useInAppWallet` now keeps a single module-level
  store (via `useSyncExternalStore`) shared by every instance.
- Creating or unlocking the wallet **did not sign in**, so `useAuthAddress()`
  reported an address while there was no session: pages showed "Partial login.
  Please disconnect your wallet and connect and sign again" and authenticated
  calls answered 401. The SIWE is now part of the flow.

The wallet is created with a PIN and stored encrypted (AES-256-GCM + PBKDF2
600k) in IndexedDB (`learn-tg-pdj-wallet` → `wallet`).

Three behaviours came out of the operator's manual testing on 2026-09-16
(https://github.com/pasosdeJesus/learn.tg/issues/244): the modal is also mounted
when the header already shows a session — it is the only listener of
`learn-tg:open-in-app-wallet-dialog`, so without it the "unlock" button of the
donation and purchase modals did nothing — and unlocking skips the SIWE when the
session cookie already belongs to that wallet (this used to force a reload that locked
the wallet again).

**Biometric unlock (layer L2 of
https://github.com/pasosdeJesus/learn.tg/issues/246).** The decrypted key lives in
module memory, so a reload locks the wallet again. With the dialog the user can
register a **passkey** and let the wallet key be stored **sealed with the PRF
secret** of that credential (`@pasosdejesus/m/wallet`, `biometric.ts`): from then on
one Face ID / fingerprint gesture decrypts it, and the PIN remains the fallback
and the 12 words the recovery. Nothing is stored in plaintext —
`PublicKeyCredential`/`prf` do not exist in the in-app browsers of Rabby,
MetaMask, OneKey and OKX (measured 2026-09-18), so there the dialog simply offers
the PIN. The tab-scoped `sessionStorage` entry used in 2026-09-16 was removed: it
kept the key readable and the measurement showed it never survived closing the app.

**The gesture is the default path (R-#246 §10).** The operator's mobile test found
the flow right but "not intuitive": the fingerprint was an outline button next to a
primary "Unlock", so most users would never enrol, and the PIN field appeared first
even with a passkey registered. Now:

- Locked, no passkey, device can verify: the primary action is "desbloquear con
  huella" (it types the PIN once and seals the key) and the secondary is "seguir
  usando solo el PIN".
- **Creating or importing asks explicitly (R-#269).** Right after the password the
  dialog shows the `wallet-protect` step: "con mi huella o Face ID (recomendado)"
  checked by default and "solo con la clave" as the alternative; the password (still
  in memory, `createPasswordRef`) seals the key, so it is never typed twice, and a
  failed enrolment leaves the step open with a notice instead of failing silently.
  The password is the backup in both cases, and the step is skipped when the device
  cannot verify the user or a passkey is already enrolled. Before this it was a
  checkbox under the 12 words, which the operator overlooked on the phone.
- Locked with a passkey: the dialog **asks for the gesture as it opens** and shows
  only "usar el PIN" as the escape; the PIN field appears only if the gesture is
  cancelled or fails, together with "reintentar huella".
- The donation and purchase modals name the gesture in their lock notice
  ("confirma con tu huella") when the device can verify the user, instead of
  sending everybody to type a PIN.

**Moving funds asks for a gesture (layer L1), at most once an hour.** Even inside
an unlocked session, `eth_sendTransaction` on the in-app provider calls
`requireFundsConfirmation()` (`@pasosdejesus/m/wallet`, `provider.ts`), which asks
the device to verify the user before signing; a cancelled prompt rejects with code
`4001` and nothing is broadcast. The gate also covers `eth_signTypedData_v4` and
`eth_signTransaction`, because an EIP-2612 permit or an EIP-3009
`TransferWithAuthorization` (what USDC on Celo uses) moves money without going
through a transaction. Reads and `personal_sign` (the SIWE) are **not** gated, so
signing in never prompts twice. Without a passkey — or without WebAuthn at all — the
request goes through, because the layer needs hardware.

**Grace window + new destinations (R-#253).** Once the user verified with the device
— an L1 assertion or an L2 biometric unlock — a transfer **to an address already
used** does not ask again within `USER_VERIFICATION_GRACE_MS` (**15 minutes**,
`@pasosdejesus/m/wallet`, `web-authn.ts`); a **new destination always asks**, even
inside the window (`@pasosdejesus/m/wallet`, `destinations.ts`, per-wallet in
`localStorage`, remembered only after a successful broadcast).
`lockWallet()`/`deleteWallet()` clear the window, so the idle auto-lock makes the
next move prompt again. Trade-off accepted by the operator: on a stolen *unlocked*
device money can be moved to a known address within the 15 minutes without a
gesture.

**Locking.** `INACTIVITY_LOCK_MS` (**one hour** without pointer, key, touch,
scroll or visibility activity) drops the key in memory and marks
`lockReason: 'idle'`. Ten minutes turned out to be too aggressive on a phone
(the operator had to unlock again while donating, R-#246 §10) and OneKey waits
about an hour; the funds gate below is what keeps a long pause from making a
transfer silent. Activity listens on `document` for `visibilitychange` (the
event does not reach `window`, which was the other half of the defect) and
restarts the timer at most once every five seconds.
`WalletEventListener` signs the user out only for the header ✕ (`'user'`) or when
the wallet is deleted (`'deleted'`), never for the idle lock.

**Injected wallet detection.** `lib/external-provider.ts` resolves the external
wallet from `eip6963:announceProvider` announcements, with `window.ethereum` as
fallback and brief retries, because several wallet browsers do not define
`window.ethereum` at page load (R-#246 §8).

### WalletPanel (`components/WalletPanel.tsx`)

The **unlocked** state of the pill (R-#249): `WalletSelector` opens it when the
in-app wallet is unlocked, and `WalletDialog` when it is locked. It shows the
checksummed address with a Copy button, the CELO/USDT/SLEARN balances, receive
with a `QRCodeSVG`, send (CELO/USDT/SLEARN) and the Celo collectibles read lazily
from Blockscout.

- The three balances are read in parallel with `Promise.allSettled`, so one
  failing read does not blank the others (a `null` shows `—`, never `NaN`).
- The send rules are pure functions in `lib/wallet-amounts.ts`
  (`formatTokenAmount`, `parseTokenAmount`, `validateSend`); the `Max` button
  reserves 0.01 CELO for the fee on native transfers.
- Signing goes through the wallet provider, so it inherits the L1 gesture gate
  (`requireFundsConfirmation`) described above.
- `WalletPanel` accepts `initialTab` and `initialSend` (`{ token, to, amount }`) so
  another screen can open it directly on **Send** with the form pre-filled; it never
  sends by itself. `/{lang}/admin/users` and the leaderboard **Donate** action use
  them (`doc/admin-guide.md`).
- Before sending, the Send tab estimates and shows the **network fee** (`estimateGas`
  / `estimateContractGas` × gas price); after sending it waits for the receipt and
  shows the **final gas cost** next to the transaction link. `onSendSuccess` delivers
  the token, destination, base-unit amount, hash and final gas cost to the consumer;
  learn.tg uses it to call `POST /api/wallet-transfer/notify` for the sender and
  recipient notifications (never for `transaction` accounting).
- The **Send** tab always states why it cannot send: `needWallet` when the wallet
  is locked (with an **Unlock wallet** button wired to the same wallet dialog),
  otherwise the `validateSend()` reason (invalid address/amount, insufficient
  funds, missing CELO for the fee, unknown balance + refresh). The generic
  "invalid address" is suppressed while locked so it does not hide the real
  reason (operator report, 2026-10-17: the disabled button gave no explanation).
- **Diagnostics** go to `logger` (console + DebugConsole with `?debug=1` or
  `NEXT_PUBLIC_M_DEBUGGER_CONSOLE=1`), never to the user: tag `wallet-panel` logs
  panel open (`address`, tokens), signer availability (`MISSING (locked or no
  provider)`), blocked/started/failed sends (token, amount, `validateSend` reason,
  error code/message), per-token balance read failures and Max refusals. The wallet
  dialog logs every caught error as `wallet-dialog` (cancellations go through
  `info`), so a translated message still leaves the raw cause visible.
- Collectibles use `explorerApiNftsUrl` (Blockscout, no key) and degrade silently:
  a failing section never touches the balances.

### Backup confirmation (`lib/wallet-backup.ts`)

The recovery phrase is shown **once**, when the wallet is created. Before the
wallet counts as backed up, `WalletDialog` asks for **three random positions** of
the phrase: `pickVerifyPositions(wordCount)` and `verifyWords(words, inputs)`
(case-insensitive, trimmed) decide, and `markBackupConfirmed()` stores a
`localStorage` flag (not a secret, `learn.tg.wallet.backupConfirmed`). A wrong
word never signs in, and the user can re-read the phrase while confirming.

The user-facing version of this flow is [pdJ-wallet.md](pdJ-wallet.md).

### WalletEventListener (`components/WalletEventListener.tsx`)

Mounts at layout level (`AppProvider`). Listens for wallet events and syncs
app state.

**Events handled:**

| Event | Action |
|-------|--------|
| `accountsChanged` with empty array | Clear localStorage + signOut |
| `disconnect` | Clear localStorage + signOut |
| `session?.address` becomes `null` | Clear localStorage (covers session expiry, signOut from another tab, etc.) |
| in-app wallet leaves the `unlocked` state (locked or deleted) | Clear localStorage + signOut |

When any of these fire, `learn.tg.sessionAddress` is removed from localStorage,
and NextAuth signOut is called. The in-app case only reacts to a **transition**
(a wallet that is already locked when the page loads keeps the session).

## Hooks

### useAuthAddress (`lib/hooks/useAuthAddress.ts`)

Returns the authenticated user's address. Precedence: NextAuth session, then
the in-app wallet (while unlocked), then the localStorage fallback used for
navigation persistence (NextAuth bug #5719).

```ts
const { address, sessionAddress, inAppAddress, isInAppUnlocked } = useAuthAddress()
```

- `address` — `sessionAddress || inAppAddress || storedAddress`
- `sessionAddress` — session address only (undefined if not authenticated)
- `storedAddress` — the `learn.tg.sessionAddress` localStorage fallback
- `inAppAddress` — in-app wallet address (lowercase) while unlocked
- `isInAppUnlocked` — the in-app wallet is unlocked (counts as "wallet available")
- `isAuthenticated` — true if an address exists from any of the sources

Replaces `useAccount().address` from wagmi.

### usePublicClient (`lib/hooks/useWallet.ts`)

Creates a viem `PublicClient` using the provider from `useWalletProvider()`
(the in-app wallet while it is unlocked, otherwise `window.ethereum`).
Memoized — no state, no re-renders.

```ts
const publicClient = usePublicClient()
// → PublicClient with custom(useWalletProvider().provider) transport
```

### useWalletClient (`lib/hooks/useWallet.ts`)

Creates a viem `WalletClient` with the authenticated account from
`useAuthAddress()`.

```ts
const { data: walletClient } = useWalletClient()
// → WalletClient with account from NextAuth session
```

Returns `null` if not authenticated (no address available to sign).

### useWriteContract (`lib/hooks/useWriteContract.ts`)

Encodes contract calls with viem's `encodeFunctionData` and sends via
`eth_sendTransaction` on the provider from `useWalletProvider()` (the in-app
wallet while it is unlocked, otherwise `window.ethereum`).

```ts
const { data: hash, writeContract } = useWriteContract()

await writeContract({
  address: contractAddress,
  abi: contractAbi,
  functionName: 'transfer',
  args: [to, amount],
})
```

## Consumers that need a signer: treat "locked" as a state

A consumer that needs an EIP-1193 provider must not assume the wallet is usable
just because the session exists: after a reload the in-app wallet is **locked** and
`useWalletClient()` returns nothing. Ask for the unlock dialog with
`openInAppWalletDialog()` (`lib/in-app-wallet-dialog.ts`, the same event the
payment modals dispatch) and name *that* as the reason instead of guessing — the
GoodDollar button used to say "Not available on testnet" on mainnet
([R-#271](https://github.com/pasosdeJesus/learn.tg/issues/271)).
`lib/gooddollar-reason.ts` is the pure picker behind that decision.

**The GoodDollar claim reads the protocol directly** (R-#275,
https://github.com/pasosdeJesus/learn.tg/issues/275): `lib/gooddollar-protocol.ts`
holds the Celo mainnet addresses, ABIs, the fixed face-verification message and the
GoodID link builder, and `GoodDollarClaimButton` reads `IdentityV2.getWhitelistedRoot`
+ `UBIScheme.checkEntitlement` and writes `UBIScheme.claim()` — the reference is the
official wallet ([GoodDollar/GoodWallet](https://github.com/GoodDollar/GoodWallet),
`src/gooddollar/`). `@goodsdks/citizen-sdk` is **out of the claim path**: it added its
own verification-freshness gate that blocked a whitelisted, entitled address; it stays
installed only so `lib/__tests__/gooddollar-protocol.test.ts` can cross-check the
constants. Full analysis and maintenance notes: [GoodDollar UBI](gooddollar.md).

## localStorage Convention

One key is managed by the auth system:

| Key | Purpose | Set by | Cleared by |
|-----|---------|--------|------------|
| `learn.tg.sessionAddress` | Wallet address for UI persistence | `ConnectWalletButton` / `WalletSelector` on connect | `WalletEventListener` on disconnect/session loss |
| IndexedDB `learn-tg-pdj-wallet` → `wallet` | Encrypted in-app wallet (AES-256-GCM + PBKDF2 600k) | `@pasosdejesus/m/wallet` `createWallet` / `importWallet` | `deleteWallet` (WalletSelector → Disconnect) |

It survives NextAuth's `useSession()` losing state on client-side
navigation (bug #5719), ensuring the UI doesn't flash "Connect Wallet"
between page transitions.

**Auth model (R-#227 + R-#233 Fase 2):** the only API credential is the
NextAuth session cookie (HttpOnly JWT, `sub` = wallet). The former
`learn.tg.authToken` localStorage entry, `GET /api/auth/token` and
`lib/auth-token.ts` were removed on 2026-09-15, together with the
`billetera_usuario.token` column. See [SIWE Auth Flow](siwe-auth-flow.md) and
[R-#233](https://github.com/pasosdeJesus/learn.tg/issues/233).

## Comparison with Previous Approach

| Aspect | Before (RainbowKit + wagmi) | After (custom) |
|--------|----------------------------|----------------|
| Connect button | `ConnectButton` from RainbowKit | `ConnectWalletButton` (own) |
| Wallet state | wagmi `useAccount()` | NextAuth `useSession()` |
| Public client | wagmi `usePublicClient()` | `usePublicClient()` (viem + custom transport) |
| Wallet client | wagmi `useWalletClient()` | `useWalletClient()` (viem + custom transport) |
| Contract writes | wagmi `useWriteContract()` | `useWriteContract()` (eth_sendTransaction direct) |
| Disconnect detection | wagmi events | `window.ethereum` events + session watch |
| Bundle impact | ~200KB (RainbowKit + wagmi) | ~5KB (custom hooks + viem utilities) |
| Navigation resilience | Fragile (wagmi state loss → reconnect popups) | Solid (NextAuth session + localStorage fallback) |

## Key Files

| File | Purpose |
|------|---------|
| `components/WalletSelector.tsx` | Chooses in-app vs external wallet (R-#244 MVP) |
| `components/WalletPanel.tsx` | Unlocked wallet UI: balances, receive, send, collectibles (R-#249) |
| `lib/wallet-amounts.ts` | Panel format/parse/send-validation helpers |
| `lib/wallet-backup.ts` | Three-word backup confirmation |
| `components/ConnectWalletButton.tsx` | Connect/Disconnect button with SIWE via window.ethereum |
| `components/WalletEventListener.tsx` | Wallet event listener + session-based auth cleanup |
| `lib/hooks/useAuthAddress.ts` | Unified hook: session ∥ in-app wallet ∥ localStorage |
| `lib/hooks/useWalletProvider.ts` | Effective EIP-1193 provider (in-app while unlocked, else window.ethereum) |
| `@pasosdejesus/m/wallet` | Core (consumed by version): create/import/unlock/sign, AES-256-GCM storage, EIP-1193 provider |
| `@pasosdejesus/m/wallet/next` | `useInAppWallet`, `InAppWalletSetup`, `InAppWalletUnlock` |
| `lib/hooks/useWallet.ts` | usePublicClient + useWalletClient (viem, no wagmi) |
| `lib/hooks/useWriteContract.ts` | useWriteContract via eth_sendTransaction |
| `lib/gooddollar-reason.ts` | Why a signer-based flow (GoodDollar) can or cannot run, and the unlock path (R-#271) |
| `lib/gooddollar-protocol.ts` | GoodDollar protocol in one place: Celo addresses/ABIs, FV message, GoodID link, action resolver and change detector (R-#275) |
| [doc/gooddollar.md](gooddollar.md) | GoodDollar UBI direct claim: the citizen-sdk gate, the GoodWallet reference analysis, protocol constants and maintenance (R-#275) |
| `doc/siwe-auth-flow.md` | SIWE handshake protocol (NextAuth backend) |
| https://github.com/pasosdeJesus/learn.tg/issues/186 | Full migration specification and history |
