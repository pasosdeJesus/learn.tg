'use client'

/**
 * R-#327 / m REQ/93 §3.4.1: identidad post-cuántica de la billetera in-app.
 *
 * El par leanSPHINCS se deriva de la misma frase de 24 palabras que la EOA
 * (secp256k1) y su dirección es `pqAccountAddress(pqPublicKey)`. La billetera
 * in-app no guarda la clave PQ: la re-deriva en memoria mientras está desbloqueada
 * (misma frase, mismo seed). Aquí viven las operaciones que learn.tg necesita:
 * derivar, firmar el vínculo EOA ↔ PQ, llamar a `/api/wallet/pq-link` y recordar
 * en el dispositivo (datos públicos) qué EOA ya tiene su PQ vinculada.
 */
import { Engine } from 'ox'
import { LeanSphincs } from 'ox/wasm'
import {
  leanSphincsSeed,
  leanSphincsToHex,
  leanSphincsWordCount,
  LEANSPHINCS_WORDS,
  type Eip1193Provider,
} from '@pasosdejesus/m/wallet'
import { pqAccountAddress } from 'generated-pq-connect'
import { buildPqLinkMessage } from '@/lib/pq-link-message'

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

const PQ_LINK_PREFIX = 'learn.tg.wallet.pqLink:'
const SIGN_IN_SCHEME_KEY = 'learn.tg.wallet.signInScheme'

/** Marker used only in the browser to know the PQ key can be re-derived. */
export type SignInScheme = 'pq' | 'eoa'

let engineInstalled: Promise<void> | undefined
let cachedMnemonic: string | null = null

/** Installs the leanSPHINCS WebAssembly engine once per page. */
export async function ensurePqEngine(): Promise<void> {
  engineInstalled ??= Engine.install({ LeanSphincs: LeanSphincs.engine() }).then(() => undefined)
  await engineInstalled
}

/** True when the phrase can derive leanSPHINCS (24 BIP39 words). */
export function canDerivePq(mnemonic: string | null | undefined): boolean {
  if (!mnemonic) return false
  try {
    return leanSphincsWordCount(mnemonic) === LEANSPHINCS_WORDS
  } catch {
    return false
  }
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

/**
 * Keeps the phrase in module memory during the unlocked session so PQ sign-in can
 * re-derive the key without asking for the password again. Never persisted.
 */
export function cacheMnemonicForSession(mnemonic: string): void {
  const normalized = mnemonic.trim()
  cachedMnemonic = normalized ? normalized : null
}

export function getCachedMnemonic(): string | null {
  return cachedMnemonic
}

export function clearCachedMnemonic(): void {
  cachedMnemonic = null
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
