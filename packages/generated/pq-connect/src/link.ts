/**
 * Canonical EOA ↔ PQ link statement (R-#97 refactor from learn.tg): the EOA signs
 * (EIP-191) that a PQ public key and its derived PQ address belong to it. Client and
 * server build the same text; the consumer puts its product name in `appName`.
 */
import type { Eip1193Provider } from '@pasosdejesus/m/wallet'

/** Normalizes a 40-byte (80 hex) PQ public key, or returns `null`. */
export function normalizePqPublicKey(value: unknown): `0x${string}` | null {
  const key = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return /^0x[0-9a-f]{80}$/.test(key) ? (key as `0x${string}`) : null
}

/** The statement the EOA signs to bind a PQ identity. */
export function buildPqLinkMessage(args: {
  appName: string
  host: string
  pqPublicKey: string
  pqAddress: string
}): string {
  const appName = String(args.appName || '').trim()
  const host = String(args.host || '').trim().toLowerCase()
  const pqPublicKey = String(args.pqPublicKey || '').trim().toLowerCase()
  const pqAddress = String(args.pqAddress || '').trim().toLowerCase()
  return [
    `${appName}: link post-quantum wallet`,
    `Host: ${host}`,
    `PQ public key: ${pqPublicKey}`,
    `PQ address: ${pqAddress}`,
  ].join('\n')
}

export type PqLinkFailure = 'sign-failed' | 'unauthorized' | 'conflict' | 'invalid' | 'error'

export type PqLinkClientResult =
  | { ok: true; pqAddress: string; pqPublicKey: string }
  | { ok: false; reason: PqLinkFailure }

export interface PqLinkWithProviderArgs {
  provider: Eip1193Provider
  /** EOA address whose provider signs the binding statement. */
  walletAddress: string
  identity: { publicKey: string; address: string }
  appName: string
  host?: string
  /** Endpoint to POST the signed statement; default `/api/wallet/pq-link`. */
  endpoint?: string
  /** Injectable fetch for tests. */
  fetchImpl?: typeof fetch
}

/**
 * Asks the unlocked EOA provider to sign the canonical binding statement
 * (`personal_sign`) and POSTs it to the consumer's link endpoint. The consumer
 * endpoint owns the HTTP contract (201/200 ok, 400 invalid, 401 unauthorized,
 * 409 conflict); storage of the public link metadata is left to the caller
 * (`PqLinkStore`) so this helper has no side effects on success.
 */
export async function linkPqWithProvider(args: PqLinkWithProviderArgs): Promise<PqLinkClientResult> {
  const host = args.host ?? (typeof window !== 'undefined' ? window.location.host : '')
  const message = buildPqLinkMessage({
    appName: args.appName,
    host,
    pqPublicKey: args.identity.publicKey,
    pqAddress: args.identity.address,
  })

  let signature: string
  try {
    signature = (await args.provider.request({
      method: 'personal_sign',
      params: [message, args.walletAddress],
    })) as string
  } catch {
    return { ok: false, reason: 'sign-failed' }
  }
  if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]+$/.test(signature)) {
    return { ok: false, reason: 'sign-failed' }
  }

  const doFetch = args.fetchImpl ?? fetch
  try {
    const res = await doFetch(args.endpoint ?? '/api/wallet/pq-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        walletAddress: args.walletAddress,
        pqPublicKey: args.identity.publicKey,
        message,
        signature,
      }),
    })
    if (res.ok) {
      return { ok: true, pqAddress: args.identity.address, pqPublicKey: args.identity.publicKey }
    }
    if (res.status === 401) return { ok: false, reason: 'unauthorized' }
    if (res.status === 409) return { ok: false, reason: 'conflict' }
    if (res.status === 400) return { ok: false, reason: 'invalid' }
    return { ok: false, reason: 'error' }
  } catch {
    return { ok: false, reason: 'error' }
  }
}
