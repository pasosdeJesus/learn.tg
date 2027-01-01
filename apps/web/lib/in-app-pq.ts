'use client'

/**
 * R-#327 / m REQ/97 §1.1: experimental post-quantum identity (leanSPHINCS) of the
 * in-app wallet.
 *
 * The **EOA** (secp256k1, 12-word phrase) is the primary wallet and the account
 * identity. The PQ identity is an **explicit opt-in**: it has its **own 24-word
 * seed** (never derived from the EOA phrase), shown once as backup and stored
 * encrypted per EOA via `lib/pq-seed.ts` (compatible with m's `PqSeedStore`).
 * Its address is `pqAccountAddress(pqPublicKey)` and is linked to the account as
 * another wallet of the same user (`POST /api/wallet/pq-link`).
 *
 * Here live the operations learn.tg needs: generate/derive the identity, sign the
 * EOA ↔ PQ binding with the unlocked EOA, call `/api/wallet/pq-link`, remember the
 * public link metadata on the device, and keep the decrypted PQ seed only in
 * module memory while the wallet is unlocked.
 */
import { Engine } from 'ox'
import { LeanSphincs } from 'ox/wasm'
import {
  leanSphincsSeed,
  leanSphincsToHex,
  type Eip1193Provider,
} from '@pasosdejesus/m/wallet'
import { pqAccountAddress } from 'generated-pq-connect'
import { buildPqLinkMessage } from '@/lib/pq-link-message'
import {
  canDerivePq,
  clearStoredPqSeed,
  hasStoredPqSeed,
  loadStoredPqSeed,
  newPqMnemonic,
  saveStoredPqSeed,
} from '@/lib/pq-seed'
import { clearStoredPqBiometric } from '@/lib/pq-biometric'

export { canDerivePq }

export interface PqIdentity {
  publicKey: `0x${string}`
  address: `0x${string}`
  privateKey: `0x${string}`
}

export interface StoredPqLink {
  eoa: string
  pqAddress: string
  pqPublicKey: string
  linkedAt: string
}

export interface NewPqIdentity {
  mnemonic: string
  identity: PqIdentity
}

const PQ_LINK_PREFIX = 'learn.tg.wallet.pqLink:'
const SIGN_IN_SCHEME_KEY = 'learn.tg.wallet.signInScheme'

/** Marker used only in the browser to choose the next in-app sign-in scheme. */
export type SignInScheme = 'pq' | 'eoa'

let engineInstalled: Promise<void> | undefined
let cachedPqSeed: { eoa: string; phrase: string } | null = null

/** Installs the leanSPHINCS WebAssembly engine once per page. */
export async function ensurePqEngine(): Promise<void> {
  engineInstalled ??= Engine.install({ LeanSphincs: LeanSphincs.engine() }).then(() => undefined)
  await engineInstalled
}

/** Derives the leanSPHINCS key pair and its counterfactual PQ address. */
export async function derivePqIdentity(
  mnemonic: string,
  options: { account?: number } = {},
): Promise<PqIdentity> {
  const seed = await leanSphincsSeed(mnemonic, { account: options.account ?? 0 })
  await ensurePqEngine()
  const privateKey = leanSphincsToHex(seed)
  const publicKey = LeanSphincs.getPublicKey({ privateKey }).toLowerCase() as `0x${string}`
  const address = pqAccountAddress(publicKey).toLowerCase() as `0x${string}`
  return { publicKey, address, privateKey }
}

/** Generates a new 24-word PQ seed and derives its identity (explicit opt-in). */
export async function createPqIdentity(): Promise<NewPqIdentity> {
  const mnemonic = newPqMnemonic()
  const identity = await derivePqIdentity(mnemonic)
  return { mnemonic, identity }
}

/**
 * Keeps the decrypted PQ seed in module memory during the unlocked session so a
 * PQ sign-in does not ask for the password again. Never persisted in clear text.
 */
export function cachePqSeedForSession(eoa: string, mnemonic: string): void {
  const normalized = mnemonic.trim()
  cachedPqSeed = normalized ? { eoa: eoa.trim().toLowerCase(), phrase: normalized } : null
}

export function getCachedPqSeed(eoa?: string | null): string | null {
  if (!cachedPqSeed) return null
  if (eoa && cachedPqSeed.eoa !== eoa.trim().toLowerCase()) return null
  return cachedPqSeed.phrase
}

export function clearCachedPqSeed(): void {
  cachedPqSeed = null
}

function storage(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/** Public metadata: which EOA has a PQ wallet linked on this device. */
export function getStoredPqLink(eoa: string | null | undefined): StoredPqLink | null {
  const store = storage()
  if (!store || !eoa) return null
  const key = `${PQ_LINK_PREFIX}${eoa.trim().toLowerCase()}`
  try {
    const raw = store.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredPqLink>
    if (
      typeof parsed.eoa !== 'string'
      || typeof parsed.pqAddress !== 'string'
      || typeof parsed.pqPublicKey !== 'string'
      || !/^0x[0-9a-f]{40}$/i.test(parsed.pqAddress)
      || !/^0x[0-9a-f]{80}$/i.test(parsed.pqPublicKey)
    ) {
      return null
    }
    return {
      eoa: parsed.eoa.toLowerCase(),
      pqAddress: parsed.pqAddress.toLowerCase(),
      pqPublicKey: parsed.pqPublicKey.toLowerCase(),
      linkedAt: typeof parsed.linkedAt === 'string' ? parsed.linkedAt : '',
    }
  } catch {
    return null
  }
}

export function saveStoredPqLink(link: Omit<StoredPqLink, 'linkedAt'>): StoredPqLink {
  const stored: StoredPqLink = {
    eoa: link.eoa.toLowerCase(),
    pqAddress: link.pqAddress.toLowerCase(),
    pqPublicKey: link.pqPublicKey.toLowerCase(),
    linkedAt: new Date().toISOString(),
  }
  const store = storage()
  if (store) {
    try {
      store.setItem(`${PQ_LINK_PREFIX}${stored.eoa}`, JSON.stringify(stored))
    } catch {
      // Sin almacenamiento local la vinculación sigue validada en el servidor.
    }
  }
  return stored
}

export function clearStoredPqLink(eoa?: string): void {
  const store = storage()
  if (!store) return
  try {
    if (eoa) {
      store.removeItem(`${PQ_LINK_PREFIX}${eoa.trim().toLowerCase()}`)
      return
    }
    const keys: string[] = []
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i)
      if (key?.startsWith(PQ_LINK_PREFIX)) keys.push(key)
    }
    for (const key of keys) store.removeItem(key)
  } catch {
    // ignore
  }
}

/** `true` when this device holds the encrypted 24-word PQ seed for the EOA. */
export function hasPqSeed(eoa: string | null | undefined): boolean {
  return hasStoredPqSeed(eoa)
}

/** Encrypts and stores the PQ seed for the EOA, and caches it for this session. */
export async function savePqSeed(eoa: string, mnemonic: string, password: string): Promise<void> {
  await saveStoredPqSeed(eoa, mnemonic, password)
  cachePqSeedForSession(eoa, mnemonic)
}

/** Decrypts the PQ seed with the wallet password, or `null` if absent. */
export async function loadPqSeed(
  eoa: string | null | undefined,
  password: string,
): Promise<string | null> {
  if (!eoa) return null
  const phrase = await loadStoredPqSeed(eoa, password)
  if (phrase) cachePqSeedForSession(eoa, phrase)
  return phrase
}

/** Forgets the local PQ identity (public link metadata, encrypted seed, PRF seal). */
export function clearPqIdentity(eoa?: string): void {
  clearStoredPqLink(eoa)
  clearStoredPqSeed(eoa)
  clearStoredPqBiometric(eoa)
  const cached = cachedPqSeed
  if (!eoa || !cached || cached.eoa === eoa.trim().toLowerCase()) clearCachedPqSeed()
}

/** One-shot preference for the next in-app unlock (e.g. "use my EOA"). */
export function setSignInSchemeOverride(scheme: SignInScheme): void {
  const store = storage()
  if (!store) return
  try {
    store.setItem(SIGN_IN_SCHEME_KEY, scheme)
  } catch {
    // ignore
  }
}

export function consumeSignInSchemeOverride(): SignInScheme | null {
  const store = storage()
  if (!store) return null
  try {
    const value = store.getItem(SIGN_IN_SCHEME_KEY)
    store.removeItem(SIGN_IN_SCHEME_KEY)
    return value === 'eoa' || value === 'pq' ? value : null
  } catch {
    return null
  }
}

export type PqLinkResult =
  | { ok: true; pqAddress: string; pqPublicKey: string }
  | {
      ok: false
      reason: 'sign-failed' | 'unauthorized' | 'conflict' | 'invalid' | 'error'
    }

/**
 * Asks the unlocked EOA to sign the binding statement (EIP-191) and links the PQ
 * address to the session account through `POST /api/wallet/pq-link`.
 */
export async function linkPqWithProvider(args: {
  provider: Eip1193Provider
  walletAddress: string
  identity: Pick<PqIdentity, 'publicKey' | 'address'>
  host?: string
}): Promise<PqLinkResult> {
  const host = args.host ?? (typeof window !== 'undefined' ? window.location.host : '')
  const message = buildPqLinkMessage({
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

  try {
    const res = await fetch('/api/wallet/pq-link', {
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
      saveStoredPqLink({
        eoa: args.walletAddress,
        pqAddress: args.identity.address,
        pqPublicKey: args.identity.publicKey,
      })
      return {
        ok: true,
        pqAddress: args.identity.address,
        pqPublicKey: args.identity.publicKey,
      }
    }
    if (res.status === 401) return { ok: false, reason: 'unauthorized' }
    if (res.status === 409) return { ok: false, reason: 'conflict' }
    if (res.status === 400) return { ok: false, reason: 'invalid' }
    return { ok: false, reason: 'error' }
  } catch {
    return { ok: false, reason: 'error' }
  }
}
