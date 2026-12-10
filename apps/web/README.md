# Learn.tg - Frontend

This directory contains the Next.js frontend for the Learn.tg platform. It is the primary user-facing application, responsible for content delivery, user interaction, and authentication via crypto wallets.

## Developer Wallet Whitelist

To prevent abuse, write operations (scholarship, crossword submissions, learning points)
require your wallet to be whitelisted. Submit yours in
[GitHub Discussion #142](https://github.com/pasosdeJesus/learn.tg/discussions/142).
Read-only operations (courses, guides, leaderboard, metrics) work without it.

## Quick Start (for frontend developers)

```sh
git clone <this-repo>
cd learn.tg
cp apps/.env.example apps/.env
# Edit apps/.env: set PRIVATE_KEY, NEXTAUTH_SECRET, DB_PASSWORD
pnpm install    # from the repo root: one workspace, one lockfile
cd apps/web
bin/dev    # starts on port 4000
```

Open [http://localhost:4000](http://localhost:4000). No database, no API submodule required.

---

## Overview

The frontend is built with [Next.js](https://nextjs.org/) and uses [Sign-In with Ethereum (SIWE)](https://login.xyz/) for passwordless authentication, allowing users to connect with their Ethereum-based wallets. It interacts with the Rails backend to fetch course content and user data.

## Features

- **Decentralized Authentication**: Securely sign in using your Ethereum wallet (e.g., MetaMask, Rainbow).
- **Interactive Learning**: Engage with course content through interactive guides and crossword puzzle challenges.
- **Crypto Rewards**: Earn USDT rewards for completing guides and demonstrating your knowledge.
- **Responsive Design**: Access the platform on any device with a clean and intuitive user interface.
- **Internationalization**: Available in multiple languages to serve a global audience.

## Tech Stack

- **Framework**: [Next.js](https://nextjs.org/) (v15) with React (v19)
- **Language**: [TypeScript](https://www.typescriptlang.org/) (v5)
- **Styling**: [Tailwind CSS](https://tailwindcss.com/) (v4) with PostCSS
- **UI Components**: [Radix UI](https://www.radix-ui.com/) and [shadcn/ui](https://ui.shadcn.com/)
- **Authentication**: [NextAuth.js](https://next-auth.js.org/) (v4) with [SIWE](https://login.xyz/) — [auth flow docs](../../doc/siwe-auth-flow.md)
- **Wallet Integration**: Custom `window.ethereum` direct (no wagmi, no RainbowKit) — see [wallet-auth docs](../../doc/wallet-auth.md)
- **State Management**: [React Query](https://tanstack.com/query) for server state and React Context for global UI state
- **Testing**: [Vitest](https://vitest.dev/) for unit and integration testing, with [React Testing Library](https://testing-library.com/)
- **Quick dev**: `bin/dev` starts the frontend on port 4000 without any backend setup. On start it reinstalls, compiles the Web3 engines (`packages/*` → `dist/`, see `make engines-dist`) and cleans the PWA artefacts; if the engine build fails it **aborts** (it never serves a stale `dist/` with the new app), and **restart it after editing anything under `packages/`**, because a running `next dev` keeps serving the previous `dist/`
- **Linting & Formatting**: [ESLint](https://eslint.org/) and [Prettier](https://prettier.io/)

## In-Depth Architecture

This section provides a deeper look into the technical implementation of the Next.js application. For a system-wide overview, please see the main `ARCHITECTURE.md` file in the root directory.

### Business Logic and Utilities (lib/)
This directory contains crucial application logic, decoupled from the UI and API routes, ensuring reusability and testability.
- **`lib/guide-utils.ts`**: Manages logic related to course and guide progress.
- **`lib/scores.ts`**: Refreshes the learning score (`learningscore_deprecated`)
  from SLEARN transactions and computes donation SLEARN rewards. Profile score
  updates live in `lib/gd-utils.ts` (`updateProfileScore` / `recalculateProfileScore`).
- **`lib/metrics-server.ts`**: Provides server-side functions for recording user events.
- **`lib/rewards-app.ts` / `lib/gdcluster-app.ts`**: Adapters that instantiate the
  `@learn-tg/rewards` / `@learn-tg/gdcluster` engines (dependency injection).
- **`lib/reward-routing.ts`**: Dispatcher that runs the `reward:route-destination`
  hook (GD cluster/country routing registered by the `gdcluster` engine).
- **`lib/engines.ts`**: Engine registry backed by `createRegistry('learn-tg:engine')`
  from `@pasosdejesus/m/engine`; `mr519` self-registers on lazy load.

> **Web3 engines (`packages/`)**: on-chain business logic (crypto, deployments,
> credentials/SBTs, pastor-bonus, premium pricing, GD cluster routing, donations)
> lives in the `@learn-tg/rewards`, `@learn-tg/gdcluster`, and `@learn-tg/mr519`
> packages, compiled to `dist/` and consumed via `exports`. See
> [ARCHITECTURE.md](../../ARCHITECTURE.md) §Web3 Engines and the `m` repo
> (`https://gitlab.com/pasosdeJesus/m/-/work_items/35`, `doc/engines.md`) for the design.

### UI Components (components/ui)
The application uses **Radix UI** as a foundation for its UI components. Our library of reusable and custom components is located in `apps/web/components/ui`, providing a consistent look and feel across the platform.

### Database Interaction (db/)
While the main schema is managed by the Rails backend, the Next.js app interacts directly with the database for performance-critical operations using the Kysely query builder.
- **Connection**: The database connection is configured in `apps/web/db/database.ts`.
- **Migrations**: Schema changes and triggers specific to the Next.js application's needs (e.g., for analytics or specific caching logic) are managed via migrations in `apps/web/db/migrations`.

### Testing Strategy
The project emphasizes code quality and reliability through a comprehensive testing strategy.
- **Framework**: **Vitest** is used to run unit, integration, and component tests.
- **Location**: Test files are co-located with the source code in `__tests__` directories (e.g., `apps/web/components/__tests__/`).
- **Execution**: Tests can be run with the `make test` command from this directory.
- **Type Checking for Tests**: `make type` covers source **and** test files; `make type-check-tests` checks the test files alone (`make type-source` is source only, despite the name).
- **Documentation**: See [test-utils/README.md](test-utils/README.md) for mocking utilities and testing architecture.

### Server-Side Analytics and Metrics

In line with our principle of **transparency**, our metrics system is a robust, server-side-only process to ensure data integrity and provide a single source of truth.

-   **Philosophy**: The backend is the source of truth. The client-side application no longer tracks events. Instead, events are recorded as a direct side-effect of an API call being processed on the server.
-   **Data Flow**:
    1.  A user's action triggers a standard API request to the Next.js backend (e.g., `GET /api/guide`).
    2.  After the API endpoint executes its primary logic, it calls the `recordEvent()` function from `lib/metrics-server.ts`.
    3.  This function inserts a new entry into the `userevent` table.
-   **Result**: This approach makes the system more secure and reliable. The existing **Metrics Dashboard** (`/metrics`) and its API (`/api/metrics`) draw from this accurate dataset.

## Prerequisites

- [Node.js](https://nodejs.org/) (>= 18)
- [pnpm](https://pnpm.io/) (v11.28.6, pinned in the root `package.json`)

## Environment Variables

Environment is configured via a single shared `apps/.env` file. Copy the example:

```sh
cd apps
cp .env.example .env
```

Then edit `.env` with your values. Key variables:

| Variable | Description |
|---|---|
| `PRIVATE_KEY` | Backend wallet private key (used for blockchain transactions) |
| `NEXT_PUBLIC_ADDRESS` | Backend wallet address |
| `NEXT_PUBLIC_RPC_URL` | Celo RPC endpoint |
| `NEXTAUTH_SECRET` | Session secret. Generate with `openssl rand -hex 32` |
| `DB_PASSWORD` / `PGPASSWORD` | PostgreSQL password |
| `NEXT_PUBLIC_NETWORK` | `celoSepolia` (testnet) or `celo` (mainnet) |

> **Note:** After changing `.env`, delete `.next` and restart: `rm -rf .next && pnpm dev`.

## Local Development

1.  **Install Dependencies** (from the repo root; single workspace):

    ```sh
    cd ../.. && pnpm install
    ```

2. **Check syntax and typing errors:**

    ```sh
    make type
    ```

3.  **Run the Development Server:**

    The provided script will start the Next.js development server.

    ```sh
    bin/dev
    ```

    The application will be available at [http://localhost:4000](http://localhost:4000) (or the `$PORT` you set in `.env`).

    `bin/dev` is a wrapper that configures HTTPS with local certificates and
    loads environment variables before starting Next.js. Use `pnpm dev` for a
    plain HTTP server without these extras.

## Available Scripts

- `pnpm dev`: Starts the development server without HTTPS (plain `next dev`).
- `pnpm build`: Builds the application for production.
- `pnpm start`: Starts a production server.
- `pnpm lint`: Lints the codebase for errors.
- `pnpm test`: Runs the test suite with Vitest.
- `pnpm coverage`: Generates a test coverage report.
- `pnpm typecheck`: Checks the project for TypeScript errors.
- `pnpm format`: Formats the code with Prettier.

### Next.js patch (OpenBSD)

`patches/next@<versión>-pr100607.patch` en la raíz del workspace —hoy
`next@16.5.1`— (https://github.com/pasosdeJesus/learn.tg/issues/302). Tras subir Next se
regenera con `bin/m next:fix-codeframe-99348` (m ≥ 0.44)
fixes `codeFrameColumns` so a 500 shows its real cause instead of crashing. It is
applied **only** by `pnpm install` (declared in `patchedDependencies` of
`pnpm-workspace.yaml`); never
edit `node_modules` by hand. `make next-patch` re-applies it with `pnpm install` and
then checks it, `make next-patch-check` only checks (it fails if the installed
`node_modules` has the old code, and it also runs `m next:check-codeframe-99348
--require-wasm`, which loads the WASM bindings and renders eight code-frame shapes — so it
proves the patch *works*, not just that it landed; the same command runs as a regression
test, `lib/__tests__/next-codeframe-wasm.test.ts`, inside `make test`), and `make all`/`make prod`
verify it before building. The check lives in `m` (R-#83 of `m`): this app keeps no copy of it. To regenerate it, see the requirement §7 and `CONTRIBUTING.md`.

## Available Pages and Routing

The application uses Next.js's App Router. Here are the main user-facing pages:

- **`app/layout.tsx`**: The root layout of the application. It defines the basic HTML structure, including the `<html>` and `<body>` tags, and wraps the entire application with the `AppProvider` for global state management.

- **`app/page.tsx`**: The main landing page of the platform. It presents a general welcome message and prompts the user to select their preferred language (English or Spanish) to continue.

- **`app/[lang]/page.tsx`**: The home page for a specific language. It displays a grid of available courses for the selected language, showing the course title, image, and scholarship information.

- **`app/[lang]/profile/page.tsx`**: The user's profile page. It allows users to view and edit their profile information, check their learning and profile scores, and manage their verification status through "Sign-In With Ethereum" (SIWE) and GoodDollar.

- **`app/[lang]/privacy-policy/page.tsx`**: A simple page that displays the platform's privacy policy.

- **`app/[lang]/[pathPrefix]/page.tsx`**: The main page for a specific course. It shows the course summary, the list of guides within the course, and the user's progress.

- **`app/[lang]/[pathPrefix]/[pathSuffix]/page.tsx`**: This page displays the content of a specific guide. It renders the guide's markdown content, including any interactive elements, and provides navigation to the previous and next guides.

- **`app/[lang]/[pathPrefix]/[pathSuffix]/test/page.tsx`**: This is the testing page for a guide, featuring the crossword puzzle that assesses understanding of the material. It fetches the game data, handles user input, and communicates with the backend to check the answers and distribute rewards.

- **`app/metrics/page.tsx`**: An internal dashboard for platform administrators to visualize key metrics, such as user engagement, course completion rates, and user growth. It dynamically loads several chart components to display the data.

- **`app/[lang]/invitegd/[inviter]/page.tsx`**: This page is part of the GoodDollar invitation and rewards system. It allows users to claim rewards for inviting new users to the platform and to get their own invite link.

## Production

1.  **Build the Application:**

    ```sh
    pnpm build
    ```

    `pnpm build` uses `bin/build`, which raises the file-descriptor limit for
    Next's output tracing. If the build still fails with
    `EMFILE: too many open files` (for example `.../.next/export-marker.json`),
    the **hard** limit is too low: raise `openfiles-cur`/`openfiles-max` in
    `/etc/login.conf`, run `doas cap_mkdb /etc/login.conf`, and log in again.
    Check with `ulimit -Hn` (needs at least 4096).

2.  **Run in Production Mode:**

    The `bin/prod.sh` script is configured to build and start the application in production mode.

    ```sh
    ./bin/prod.sh
    ```

    It is recommended to run this behind a reverse proxy like Nginx for handling SSL and routing traffic correctly.

## Internationalization (i18n)

This project uses `@pasosdejesus/m/i18n` for translations with key-based lookups.

### Usage

```tsx
import { useMemo } from 'react'
import { createComponentT } from '@/lib/hooks/useTranslation'

const t = useMemo(() => createComponentT(lang, {
  en: { hello: 'Hello', greeting: 'Hello {{0}}' },
  es: { hello: 'Hola', greeting: 'Hola {{0}}' },
}), [lang])

t('hello')              // 'Hello' or 'Hola'
t('greeting', 'World')  // 'Hello World' or 'Hola Mundo'
```

### Rules

1. **Use `createComponentT`** with key-based objects. No `t(en, es)` positional calls.
2. **English is the source language** — translate from English to Spanish.
3. **`{{0}}`, `{{1}}`** for dynamic values.
4. **Add `lang` prop** to components with user-facing text.
5. **Common terms** → `lib/i18n/common.ts`. **Component terms** → inline.

### Testing

```ts
vi.mock('@/lib/hooks/useTranslation', () => ({
  createComponentT: (lang, translations) => {
    const dict = (translations && translations.en) || {}
    return (key, ...args) => {
      let val = dict[key] || key
      args.forEach((arg, i) => { val = val.replace(`{{${i}}}`, arg) })
      return val
    }
  },
}))
```
