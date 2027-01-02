'use client'

/**
 * R-#327 / m REQ/97: learn.tg policy for the experimental post-quantum identity.
 *
 * The shared primitives live in `@pasosdejesus/m/wallet` (`PqSeedStore`,
 * `PqLinkStore`, `PqBiometricStore`, session cache) and `generated-pq-connect`
 * (`createPqIdentity`, `derivePqIdentity`, `linkPqWithProvider`,
 * `signPqSessionPayload`). This module keeps only learn.tg's storage prefixes,
 * the one-shot sign-in scheme preference and thin helpers over those stores so
 * existing device records (`learn.tg.wallet.pqSeed:*`, `pqLink:*`, `pqBiometric:*`)
 * keep working without migration.
 */
import {
  PqBiometricStore,
  PqLinkStore,
  PqSeedStore,
  cachePqSeedForSession,
  clearCachedPqSeed,
  getCachedPqSeed,
  type PqSeedStorage,
  type StoredPqLink,
} from '@pasosdejesus/m/wallet'

/** Marker used only in the browser to choose the next in-app sign-in scheme. */
export type SignInScheme = 'pq' | 'eoa'

const SIGN_IN_SCHEME_KEY = 'learn.tg.wallet.signInScheme'
export const PQ_SEED_PREFIX = 'learn.tg.wallet.pqSeed:'
export const PQ_LINK_PREFIX = 'learn.tg.wallet.pqLink:'
export const PQ_BIOMETRIC_PREFIX = 'learn.tg.wallet.pqBiometric:'

/** localStorage as a store, or `null` outside the browser / in private mode. */
export function pqStorage(): PqSeedStorage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

const seedStore = () => {
  const storage = pqStorage()
  return storage ? new PqSeedStore(storage, PQ_SEED_PREFIX) : null
}

const linkStore = () => {
  const storage = pqStorage()
  return storage ? new PqLinkStore(storage, PQ_LINK_PREFIX) : null
}

const biometricStore = () => {
  const storage = pqStorage()
  return storage ? new PqBiometricStore(storage, PQ_BIOMETRIC_PREFIX) : null
}

/** Public metadata: which EOA has a PQ identity linked on this device. */
export function getStoredPqLink(eoa: string | null | undefined): StoredPqLink | null {
  return linkStore()?.get(eoa) ?? null
}

/** `true` when this device holds the encrypted 24-word PQ seed for the EOA. */
export function hasPqSeed(eoa: string | null | undefined): boolean {
  return seedStore()?.has(eoa) ?? false
}

/** `true` when the PQ seed is sealed with the EOA passkey PRF on this device. */
export function hasStoredPqBiometric(eoa: string | null | undefined): boolean {
  return biometricStore()?.has(eoa) ?? false
}

export function clearStoredPqBiometric(eoa?: string): void {
  biometricStore()?.clear(eoa)
}

/** Encrypts and stores the PQ seed for the EOA, and caches it for this session. */
export async function savePqSeed(eoa: string, mnemonic: string, password: string): Promise<void> {
  const store = seedStore()
  if (!store) throw new Error('storage-unavailable')
  await store.save(eoa, mnemonic, password)
  cachePqSeedForSession(eoa, mnemonic)
}

/** Decrypts the PQ seed with the wallet password, or `null` if absent. */
export async function loadPqSeed(
  eoa: string | null | undefined,
  password: string,
): Promise<string | null> {
  if (!eoa) return null
  const store = seedStore()
  if (!store) return null
  const phrase = await store.load(eoa, password)
  if (phrase) cachePqSeedForSession(eoa, phrase)
  return phrase
}

/** Forgets the local PQ identity (public link metadata, encrypted seed, PRF seal). */
export function clearPqIdentity(eoa?: string): void {
  linkStore()?.clear(eoa)
  seedStore()?.clear(eoa)
  biometricStore()?.clear(eoa)
  if (!eoa || getCachedPqSeed(eoa)) clearCachedPqSeed()
}

/** One-shot preference for the next in-app unlock (e.g. "use my EOA"). */
export function setSignInSchemeOverride(scheme: SignInScheme): void {
  const storage = pqStorage()
  if (!storage) return
  try {
    storage.setItem(SIGN_IN_SCHEME_KEY, scheme)
  } catch {
    // ignore
  }
}

export function consumeSignInSchemeOverride(): SignInScheme | null {
  const storage = pqStorage()
  if (!storage) return null
  try {
    const value = storage.getItem(SIGN_IN_SCHEME_KEY)
    storage.removeItem(SIGN_IN_SCHEME_KEY)
    return value === 'eoa' || value === 'pq' ? value : null
  } catch {
    return null
  }
}

export { clearCachedPqSeed, getCachedPqSeed }
