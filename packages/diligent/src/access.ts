// Diligent Records pilot gate (R-#258 §4.2): the tool is offered to a whitelist of
// wallets while it is being piloted with the course.
//
// One variable, `NEXT_PUBLIC_DILIGENT_WALLETS` (comma-separated addresses), read
// by the client to decide whether the menu entry and the page are available, and
// by the routes to decide whether the API answers. It is a single variable on
// purpose: two names (one for the client, one for the server) drift, and the
// failure mode is somebody seeing the tool but getting 403 from every route.
//
// **It fails closed**: with no list nobody enters — the menu entry is hidden, the
// page shows the "not available" screen and the routes answer 403. While the tool
// is a pilot, an unconfigured deploy must stay dark instead of opening an
// unfinished feature to every session (operator decision, 2026-12-04). Both sites
// list their wallets: the pilot ones in production, the pilot plus the E2E wallet
// in development.
//
// The menu is only convenience; the route check is the one that decides. Same as
// `isVerifier` in the header and `authenticateAdmin` in `/[lang]/admin`.

export function diligentWallets(): string[] {
  const raw = process.env.NEXT_PUBLIC_DILIGENT_WALLETS || ''
  return raw
    .split(',')
    .map((wallet) => wallet.trim().toLowerCase())
    .filter(Boolean)
}

/** Is this wallet in the pilot list? (no list → nobody) */
export function isDiligentAllowlisted(address?: string | null): boolean {
  if (!address) return false
  return diligentWallets().includes(address.toLowerCase())
}

/** Client: does the menu entry show for this session? (no list → nobody) */
export function showDiligentEntry(address?: string | null): boolean {
  return isDiligentAllowlisted(address)
}

/** Client: is the page usable? (same list as the menu and the routes) */
export function showDiligentPage(address?: string | null): boolean {
  return isDiligentAllowlisted(address)
}

/** Server: may this wallet use the routes? (no list → nobody, fail closed) */
export function diligentApiAllowed(address?: string | null): boolean {
  return isDiligentAllowlisted(address)
}
