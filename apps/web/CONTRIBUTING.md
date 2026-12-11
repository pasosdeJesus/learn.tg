# Contributing to learn.tg — Next.js

> *"Whatever you do, work at it with all your heart, as working for the Lord, not for human masters"* (Colossians 3:23, CSB)

This document defines the documentation and testing policies for the Next.js application. For project-wide conventions (structure, languages, code style), see the root [CONTRIBUTING.md](../CONTRIBUTING.md). For available commands (`make test`, `make type`), see [README.md](README.md).

---

## Documentation Policy

### Principles

1. **Good names > Comments.** Self-documenting code with descriptive names is the best documentation.
2. **Tests > JSDoc.** A well-written test documents expected behavior and verifies itself. JSDoc ages poorly and we don't use it.
3. **Document the "why", not the "what".** The "what" is in the code. The "why" (design decisions, platform constraints, protocols) is what deserves explanation.
4. **Architecture and tool documentation.** What actually adds value: flow diagrams, cross-system protocols, API guides, custom tool manuals.

### What We Document

| Type | Location | Purpose | Example |
|------|----------|---------|---------|
| Directory index | `lib/README.md`, `db/README.md`, `app/api/README.md` | Brief map of what's in the directory, references to `doc/` for complex topics | |
| Feature/protocol | `doc/<feature>.md` | Self-contained document that can be understood without reading the codebase. Potentially reusable in other projects. | `app/api/doc/crossword-reward-flow.md` (the API lives in a submodule, so its protocol docs live with it) |
| Module comments | Top of `.ts` files with complex logic | Protocol details, design rationale, external references. | `lib/reward-routing.ts` |

### Decision Criterion: `doc/` vs. Inline Comment

| Criterion | Where | Example |
|-----------|-------|---------|
| Cross-system protocol or cross-project reusable design | `doc/<feature>.md` | Crossword reward flow (check-crossword ↔ scores ↔ contract), SIWE auth flow |
| Internal module decision — *why* this implementation, not another | Comment at top of `.ts` file | Nonce retry in `crypto.ts`, wallet-browser detection in `wallet-browser.ts` |
| What the code does, how it behaves | **Test** | `crypto.test.ts` documents every retry and error case |

### What We Don't Document

- **JSDoc on functions** — tests and descriptive names are sufficient.
- **Obvious line comments** — `// increment counter` next to `counter++` adds nothing.
- **Documentation that duplicates tests** — if a test covers a case, no need to explain it in prose.

### Format

- All code (variable names, comments, commit messages) and documentation in English. Spanish is only acceptable for domain-specific content (e.g., course titles, Bible verses).
- `doc/` documents are feature-specific, self-contained, and potentially migrable to `@pasosdejesus/m`.

---

## Styling (Tailwind v4)

Tailwind v4 derives the classes from the files it scans, and **it does not scan
`node_modules`**: classes written only inside a dependency are never generated. The
shared UI (`Switch`, `Dialog`, `Toast`, …) comes from `@pasosdejesus/m` and ships as
JavaScript, so `app/globals.css` declares `@source '../node_modules/@pasosdejesus/m/dist/shadcn_components'`
to add it to the scan. Without that line the markup is right and the attributes change
(`data-state=checked`) while the control still looks inert — the privacy switches did
exactly that, with the value saved correctly in the API.

When you add a component from another package, add its directory as an `@source` too.
`lib/__tests__/tailwind-sources.test.ts` resolves every `@source` and compiles the CSS
with the same PostCSS plugin Next uses, so a missing entry fails `make test-lib`
instead of being found by hand in a browser.

### Element rules beat Tailwind utilities (invisible text)

`app/globals.css` still styles the bare elements (`a`, `button`, `h1`-`h4`, `code`,
`figcaption`) with rules **outside any `@layer`**. Tailwind v4 puts the utilities in
`@layer utilities`, and **unlayered CSS always wins over layered CSS**, so those
element rules override utilities with no warning:

- `a { color: var(--color-primary-300) }` beats `text-white`. An anchor like
  `<a className="bg-primary text-white">` renders the **dark-purple link color over the
  purple background: invisible**. This was reported on the "Go to my cluster" button
  (operator, 2026-10-27) and had already been "fixed" in place with an inline
  `style={{ color: '#ffffff' }}` in `PastorLanding`.
- `a:hover { color: … }` also beats `hover:text-*`.
- `button { padding: 0.6rem 1.2rem; border-radius; border-color }` beats `px-*`,
  `py-*`, `rounded-*` and `border-*` on `<button>`. So a button's padding utilities are
  silently ignored; do not rely on them to size a `<button>`.

**Rule for anchors with a colored background**: use the important modifier,
`text-white!` (Tailwind v4 syntax, suffix `!`), or an inline color. `<button>` elements
are unaffected (the element rule sets no color).

`lib/__tests__/anchor-contrast.test.ts` scans `app/` and `components/` and fails when a
`<Link>`/`<a>` has a `bg-*` class and a non-important `text-white`. The structural fix
(moving those element rules into `@layer base`) would make utilities win everywhere and
change the size of every button and heading, so it needs a full visual pass first; it
is not a drive-by change.

---

## Testing Policy

### Principles

1. **Tests > JSDoc.** A test is living documentation that never goes out of date.
2. **Coverage focused by layer.** Not everything deserves the same effort.

### Coverage Targets

| Layer | Target | Priority |
|-------|--------|----------|
| Critical logic (`lib/`, `api/`) | 80-90% | High |
| Hooks (`lib/hooks/`) | 60-70% | Medium |
| UI components (`components/`) | 30-50% | Low |

### Full vs `light` component tests

Two files may exist for the same component on purpose:

| File | Scope | Why |
|------|-------|-----|
| `Component.test.tsx` | Exhaustive (every state, env validation, i18n) | The reference suite for the component |
| `Component.light.test.tsx` | One behaviour, minimal mocks | The **fast loop**: the full modal suites are slow, so a regression that matters (e.g. "the locked wallet notice and its unlock button") has a seconds-long test. Add one instead of growing the heavy file when that is all you need to pin down |

`DonateModal` has both (29 + 3 cases) and `CheckoutModal` only the light one
(4 cases). Keep the naming so the intent stays visible.

### What to Test First

1. **Money-touching code** — crossword rewards, Learning Points, balance, signatures.
2. **Integration flows** — full reward pipeline (submit crossword → validate → update scores → contract call).
3. **Edge cases** — nonce out of order, retries, insufficient balance, invalid signatures, network timeouts.
4. **Error handling** — wallet errors, backend errors, user-friendly messages.

### E2E Tests (Puppeteer)

Browser-level end-to-end tests live in `e2e/specs/` (Puppeteer + Chrome) and
`e2e/smoke/` (HTTP-only). They validate full user flows — SIWE authentication,
session persistence, UBI claims, crossword puzzles.

- **Dependencies:** `puppeteer-core` (devDependency in `apps/web/package.json`).
  No separate install needed — just `pnpm install`.
- **Helpers:** `@pasosdejesus/m/e2e` provides `launchBrowser`, `initTestEnv`,
  `ok`/`fail`/`summary`. The SIWE mock is the **core wallet running in Node**
  (`e2e/helpers/in-app-wallet.mjs`, R-#239): `simulateSIWE`/`setupSIWEMock` are no
  longer used by the specs (see `doc/e2e-testing.md`).
- **Ejecución:**
  ```bash
  # Smoke (HTTP, fast, no Chrome)
  make test-smoke

  # Read-only smoke set against production (GET only, no session, no wallet)
  make test-smoke-prod

  # Full E2E (Puppeteer + Chrome)
  CHROME_PATH=/usr/local/bin/chrome IPDES=learn.tg make test-e2e

  # Single spec
  CHROME_PATH=/usr/local/bin/chrome IPDES=learn.tg node e2e/specs/auth-session.spec.mjs
  ```
  Which suites are safe on production and which write is catalogued in
  `doc/e2e-testing.md` §2 (Production: read-only checks) and in the *Writes*
  column of the smoke index.
- **OpenBSD:** Requiere `--ozone-platform=headless` para Chrome 141+.
  Limpiar `/tmp/puppeteer*` entre ejecuciones si Chrome se cuelga.

Ojo: `make type` cubre fuente **y** pruebas (ver el README raíz). `auth-session.spec.mjs`
valida el ciclo de sesión:

| Test | Qué valida |
|------|-----------|
| Test 1 | `/en` sin auth → NO muestra "Partial login" |
| Test 2 | SIWE → navegación `/en` → curso → guía → `/en` → sin "Partial login" |
| Test 3 | `/en/profile` sin SIWE → SÍ muestra "Partial login" (guard estricto) |

Exit code > 0 si algún test falla (compatible con CI).

### On-chain / eligibility specs

Documented **once** in [`doc/e2e-testing.md`](../../doc/e2e-testing.md) — do not
duplicate it here: see *Dev-server prerequisites for on-chain specs* (migrations,
funded wallets, `MINTER_ROLE`, churches fund balance), *Estabilidad* (retries and
the known flaky specs) and *Troubleshooting* (forno receipt lag, backend wallet gas).

### Tools

- **Vitest** with `--coverage` (v8 provider).
- **`@pasosdejesus/m/test-utils`** for reusable mocks (database, viem, rainbowkit, radix, fs). See `node_modules/@pasosdejesus/m/src/test-utils/README.md`.
- **`test-utils/`** for learn.tg-specific mocks: `learn-tg-mocks.ts`, `crossword-mocks.ts`. See [`test-utils/README.md`](test-utils/README.md).
- **`vi.mock`** for module mocking.
- **`// @vitest-environment jsdom`** pragma for React hook tests.

### Mock Usage

```typescript
// Import mocks BEFORE importing modules under test
import '@pasosdejesus/m/test-utils/radix-mocks'
import { setupApiMocks } from '@/test-utils/learn-tg-mocks'
import { apiDbMocks } from '@pasosdejesus/m/test-utils/kysely-mocks'

beforeAll(() => {
  setupApiMocks()
  apiDbMocks.setupMocks()
})
```

**Import order:** 1) Import mock utilities → 2) Setup mocks in `beforeAll` → 3) Import modules under test → 4) Configure mock responses in `beforeEach`

**Mock lifecycle:** `setup*Mocks()` in `beforeAll` · `reset*Mocks()` in `beforeEach` · `vi.clearAllMocks()` in `afterEach`

### Coverage Status (Current)

**Suite size (measured 2026-11-24, after the shared `WalletDialog` of `m@0.41.0`):**
`make test` = **1683 passed / 6 skipped, 0 failed** in 224 files: `test-lib` 499,
`test-hooks` 93, `test-api` 364, `test-components` 295, `test-pages` 81, `test-db` 5,
`test-rewards` 113, `test-gdcluster` 233.

| Layer | Statements | Notes |
|-------|-----------|-------|
| Core lib/ (crypto, scores, guide-utils, etc.) | 88-100% | Excellent. Edge cases: nonces, retries, errors |
| API Routes (`app/api`, in the submodule) | 36 route test dirs | Sin prueba unitaria propia: `church`, `churches`, `cluster`, `course-catalog`, `courses/premium/purchase`, `donations`, `gdcluster`, `referral`, `referrals`, `towns` — los que viven en motores (`gdcluster`, `cluster`, `referrals`, `donations`, `churches`) están cubiertos por `packages/rewards`/`packages/gdcluster`, `towns`/`course-catalog` por los specs `town-autocomplete` y `fresh-wallet-first-connect`, `courses/premium/purchase` por su spec E2E y las rutas con parámetros de `mr519` por `app/api/engine/__tests__/mr519-forms.test.ts` |
| Hooks (useFetchData, useApiData, useGuideData, useSort, etc.) | 75-100% | Newer hooks (useScholarshipData, useGuideNavigation) now tested |
| UI Components (shadcn) | 96-100% | Structural tests: render, props, className, refs |
| Custom components (Header, Footer, DonateModal, etc.) | 90-100% | Complex modals and wallet flows covered |
| **Overall project** | **~55% statements** | Weighted down by untested scripts/ (0%) and migrations/ (0%) |

### Untested Code (Low Priority)

| File | Lines | Reason |
|------|-------|--------|
| `scripts/` | ~2,500 | CLI maintenance scripts — impractical to test |
| `db/migrations/` | ~1,100 | One-shot schema migrations |
| `lib/leaderboard-queries.ts` | ~190 | Complex SQL — needs DB integration test |
| `lib/ability.ts` | ~24 | Static CASL rules — low risk |
| `lib/user-transactions.ts` | ~43 | Simple query passthrough |

### Running Tests

```bash
# From apps/web/

# ── Fast (no coverage, parallel-safe sub-targets) ──
make test           # Run all tests (app sub-targets + test-engines + eng-verify, in sequence)
make test-lib       # Only lib/__tests__
make test-hooks     # Only lib/hooks/__tests__
make test-api       # Only app/api
make test-components # Only components/__tests__ + components/admin/__tests__ + components/ui/__tests__ + providers/__tests__
make test-pages     # Only app/__tests__ + app/[lang]/**/__tests__
make test-db        # Only db/__tests__
make eng-verify     # Engine manifests vs sources/intention (R-#285; no DB)
make eng-check      # Engine + base model conformance against the live DB (R-#260/R-#285; non-zero on drift)

# ── E2E shortcuts ──
make test-e2e-wallet   # SPEC=in-app-wallet (billetera in-app, R-#245)
make test-e2e-offline  # SPEC=offline (guía + crucigrama + descarga del curso, R-#241/R-#242/R-#256)
make test-e2e-two-courses # SPEC=offline-two-courses (R-#242: billetera nueva, dos cursos sin conexión)
make test-e2e-pwa      # los tres del MVP PWA
# make test-e2e-spec SPEC=privacy-settings  # R-#259: interruptores de privacidad vs perfil público
# make test-e2e-spec SPEC=offline-course-download  # R-#256: descarga del curso (ya entra en test-e2e-offline)

# ── Type checking ──
make type           # TypeScript check (source + test files)

# ── Coverage (slow, runs all tests at once) ──
make coverage       # pnpm coverage with v8 provider

# ── Interactive ──
pnpm test:ui        # Interactive Vitest UI

# ── Entorno OpenBSD (Next 16) ──
make next-patch       # Re-aplica el parche de Next (pnpm install) y comprueba que quedó
make next-patch-check # Sólo comprueba: el parche está y los code frames renderizan
                      # (con `m next:check-codeframe-99348 --require-wasm`, el mismo
                      # comando que corre como prueba de regresión en `make test`)
```

El parche de Next (`patches/next@16.3.5-pr100607.patch`,
https://github.com/pasosdeJesus/learn.tg/issues/302) se aplica **solo** con
`pnpm install`; `make next-patch` es para aplicarlo a mano y comprobarlo, y
`make all`/`make prod` ya lo verifican antes de compilar. Para regenerarlo, ver el
issue (nunca editar `node_modules` a mano).

### TypeScript build cache after a dependency upgrade

`make type` reads two kinds of **generated** inputs: the incremental caches
(`tsconfig.tsbuildinfo`, `tsconfig.test.tsbuildinfo`) and the types Next generates
(`.next/types`, `.next/dev/types`, both gitignored). When one of them is stale or
half-written, `tsc` can abort with a V8 error:

```text
# Fatal error in , line 0
# Check failed: (result.ptr) != nullptr.
Abort trap (core dumped)
```

or report errors that do not exist in the source. The known triggers are
`pnpm install` replacing a workspace dependency (e.g. a `@pasosdejesus/m` bump) and
stopping `bin/dev` in the middle of its first compile. The remedy is to drop the
generated inputs and rerun:

```sh
cd apps/web
rm -f tsconfig.tsbuildinfo tsconfig.test.tsbuildinfo
rm -rf .next/types .next/dev/types     # or the whole .next/
make type
```

This is **not specific to OpenBSD** (it is TypeScript on V8 and would happen on
Linux or macOS) and **not a memory problem**: the check peaks around 0.8 GB of this
VM's 16 GB. Raising the heap is not the fix and can make it worse: asking for more
than the free memory aborts with `libc++abi: terminating ... std::bad_alloc`. A core
file (`node.core`, gitignored) may be left behind; it is safe to delete.

**Why sub-targets?** On OpenBSD, running all tests at once via `pnpm coverage`
can hit esbuild memory limits. The sub-targets run isolated Vitest processes
that stay within safe memory bounds. They also complete faster since they
don't generate coverage reports.
