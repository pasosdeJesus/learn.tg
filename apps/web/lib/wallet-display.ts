'use client'

/**
 * Presentation of wallet addresses (R-#327, m REQ/97).
 *
 * Until the PQ account exists, PQ addresses are also `0x` + 40 hex and cannot be
 * told apart from an EOA by looking at them. Every place that presents a PQ
 * address to a person prefixes it with `PQ-` so the experimental identity is
 * unmistakable. The prefix is **display only**: never send it to an API, use it
 * as a key, or paste it into a wallet (`stripPqPrefix` recovers the bare value).
 */
export const PQ_ADDRESS_PREFIX = 'PQ-'

export interface WalletAddressDisplayOptions {
  /** Session scheme (`useAuthAddress().walletScheme`). */
  scheme?: 'eoa' | 'pq' | null
  /** Account wallet row type (`AccountWallet.tipo`). */
  tipo?: 'eoa' | 'pq' | string | null
  /** Shorten to `0x1234…abcd` (prefix kept when PQ). */
  short?: boolean
}

export function isPqAddress(options: Pick<WalletAddressDisplayOptions, 'scheme' | 'tipo'>): boolean {
  return options.scheme === 'pq' || options.tipo === 'pq'
}

/** Bare `0x` address from a value that may carry the display prefix. */
export function stripPqPrefix(address: string): string {
  return address.startsWith(PQ_ADDRESS_PREFIX)
    ? address.slice(PQ_ADDRESS_PREFIX.length)
    : address
}

export function displayWalletAddress(
  address: string | null | undefined,
  options: WalletAddressDisplayOptions = {},
): string {
  if (!address) return ''
  const bare = stripPqPrefix(address)
  const prefixed = isPqAddress(options) ? `${PQ_ADDRESS_PREFIX}${bare}` : bare
  if (!options.short) return prefixed
  const short = `${bare.slice(0, 6)}…${bare.slice(-4)}`
  return isPqAddress(options) ? `${PQ_ADDRESS_PREFIX}${short}` : short
}
