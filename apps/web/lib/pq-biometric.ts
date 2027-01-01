'use client'

/**
 * R-#327 / m REQ/97 §6: biometric (WebAuthn PRF) sealing of the separate 24-word
 * PQ seed, so a PQ sign-in can be unlocked with fingerprint/Face ID just like
 * the EOA wallet. Temporary local bridge until `m` seals the PQ seed itself:
 * it reuses the wallet's existing passkey credential (`readBiometricRecord`)
 * and the shared `evaluatePrf`/`sealWithPrfSecret`/`unsealWithPrfSecret` helpers,
 * storing a separate non-secret record in `localStorage` under
 * `learn.tg.wallet.pqBiometric:<eoa>`. The password-encrypted PQ seed remains
 * the fallback, and the 24 words remain the recovery path.
 */
import {
  evaluatePrf,
  fromBase64,
  readBiometricRecord,
  sealWithPrfSecret,
  unsealWithPrfSecret,
  wipe,
  type BiometricRecord,
} from '@pasosdejesus/m/wallet'
import { canDerivePq } from '@/lib/pq-seed'

export interface StoredPqBiometric extends BiometricRecord {
  eoa: string
}

export interface UnsealedPqSeed {
  mnemonic: string
  pqAddress: string
}

const PQ_BIOMETRIC_PREFIX = 'learn.tg.wallet.pqBiometric:'

function storage(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function key(eoa: string): string {
  return `${PQ_BIOMETRIC_PREFIX}${eoa.trim().toLowerCase()}`
}

function randomSalt(): Uint8Array {
  const c = (globalThis as { crypto?: Crypto }).crypto
  if (!c?.getRandomValues) throw new Error('crypto.getRandomValues is not available')
  const bytes = new Uint8Array(32)
  c.getRandomValues(bytes)
  return bytes
}

function isStoredPqBiometric(value: unknown): value is StoredPqBiometric {
  if (!value || typeof value !== 'object') return false
  const r = value as Partial<StoredPqBiometric>
  return r.v === 1
    && typeof r.eoa === 'string'
    && typeof r.address === 'string'
    && /^0x[0-9a-f]{40}$/i.test(r.address)
    && typeof r.credentialId === 'string'
    && typeof r.prfSalt === 'string'
    && typeof r.hkdfSalt === 'string'
    && typeof r.iv === 'string'
    && typeof r.data === 'string'
    && typeof r.createdAt === 'number'
}

/** Non-secret PRF-sealed PQ record for the EOA, or `null`. */
export function getStoredPqBiometric(eoa: string | null | undefined): StoredPqBiometric | null {
  const store = storage()
  if (!store || !eoa) return null
  try {
    const raw = store.getItem(key(eoa))
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!isStoredPqBiometric(parsed)) return null
    return {
      ...parsed,
      eoa: parsed.eoa.toLowerCase(),
      address: parsed.address.toLowerCase(),
    }
  } catch {
    return null
  }
}

export function hasStoredPqBiometric(eoa: string | null | undefined): boolean {
  return getStoredPqBiometric(eoa) !== null
}

export function clearStoredPqBiometric(eoa?: string): void {
  const store = storage()
  if (!store) return
  try {
    if (eoa) {
      store.removeItem(key(eoa))
      return
    }
    const keys: string[] = []
    for (let i = 0; i < store.length; i++) {
      const name = store.key(i)
      if (name?.startsWith(PQ_BIOMETRIC_PREFIX)) keys.push(name)
    }
    for (const name of keys) store.removeItem(name)
  } catch {
    // ignore
  }
}

/**
 * Seals the PQ mnemonic with the WebAuthn PRF secret of the wallet's passkey.
 * Prompts the biometric gesture. Returns `null` when the wallet has no
 * biometric credential or the authenticator gives no PRF result; throws when
 * the gesture is cancelled/fails.
 */
export async function sealPqSeedWithBiometric(
  eoa: string,
  pqAddress: string,
  mnemonic: string,
): Promise<StoredPqBiometric | null> {
  const store = storage()
  if (!store || !eoa || !pqAddress) return null
  let authRecord: BiometricRecord | null
  try {
    authRecord = await readBiometricRecord()
  } catch {
    return null
  }
  if (!authRecord?.credentialId) return null

  const salt = randomSalt()
  const secret = await evaluatePrf(authRecord.credentialId, salt)
  if (!secret) return null
  try {
    const record = await sealWithPrfSecret(
      secret,
      salt,
      mnemonic as `0x${string}`,
      { address: pqAddress.toLowerCase(), credentialId: authRecord.credentialId },
    )
    const stored: StoredPqBiometric = { ...record, eoa: eoa.toLowerCase() }
    store.setItem(key(eoa), JSON.stringify(stored))
    return stored
  } finally {
    wipe(secret)
  }
}

/**
 * Prompts the biometric gesture and decrypts the stored PQ seed. Returns `null`
 * when this device has no sealed PQ record; throws on cancel/failure.
 */
export async function unsealPqSeedWithBiometric(
  eoa: string | null | undefined,
): Promise<UnsealedPqSeed | null> {
  const record = getStoredPqBiometric(eoa)
  if (!record) return null
  const secret = await evaluatePrf(record.credentialId, fromBase64(record.prfSalt))
  if (!secret) throw new Error('no-prf')
  try {
    const phrase = String(await unsealWithPrfSecret(secret, record)).trim()
    if (!canDerivePq(phrase)) throw new Error('invalid-pq-seed')
    return { mnemonic: phrase, pqAddress: record.address.toLowerCase() }
  } finally {
    wipe(secret)
  }
}
