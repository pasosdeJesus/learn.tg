// Diligent Records pilot gate (R-#258 §4.2): the tool is offered to a whitelist of
// wallets while it is being piloted with the course.
//
// One variable, `NEXT_PUBLIC_DILIGENT_WALLET` (comma-separated addresses; the
// server also accepts `DILIGENT_WALLETS`), read by the client to decide whether
// the menu entry appears and by the routes to decide whether the API answers.
//
// Two deliberate asymmetries:
// - **No list → the menu entry does not appear for anybody** (a pilot that is not
//   configured stays invisible), but **the API stays open**, so the tests and any
//   future open rollout do not depend on an env var. Closing the API is one line
//   away: set the variable.
// - The menu is only convenience; the route check is the one that decides. Same as
//   `isVerifier` in the header and `authenticateAdmin` in `/[lang]/admin`.

export function diligentWallets(): string[] {
  const raw = process.env.NEXT_PUBLIC_DILIGENT_WALLET || process.env.DILIGENT_WALLETS || ''
  return raw
    .split(',')
    .map((wallet) => wallet.trim().toLowerCase())
    .filter(Boolean)
}

/** Is this wallet in the pilot list? */
export function isDiligentAllowlisted(address?: string | null): boolean {
  if (!address) return false
  return diligentWallets().includes(address.toLowerCase())
}

/** Client: does the menu entry show for this session? (no list → nobody) */
export function showDiligentEntry(address?: string | null): boolean {
  return isDiligentAllowlisted(address)
}

/** Server: may this account use the routes? (no list → open, backwards compatible) */
export function diligentApiAllowed(address?: string | null): boolean {
  if (diligentWallets().length === 0) return true
  return isDiligentAllowlisted(address)
}
