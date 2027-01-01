'use client'

/**
 * Temporary local implementation of the encrypted PQ seed store (R-#327,
 * https://gitlab.com/pasosdeJesus/m/-/work_items/97).
 *
 * `@pasosdejesus/m@0.52.0` does not export the PQ seed helpers yet (they live in
 * `m` `main` for 0.53.0). This module mirrors that API and record format so the
 * records are compatible and can be replaced by `PqSeedStore`/`encryptPqSeed`/
 * `decryptPqSeed`/`canDerivePq` from `@pasosdejesus/m/wallet` once it is
 * published. Do not diverge from `packages/m/src/wallet/pq-seed.ts`:
 * PBKDF2-SHA256 600,000 iterations + AES-256-GCM, record `{ v: 1, salt, iv, ct }`
 * with base64 values, keyed by account (the EOA address) under
 * `learn.tg.wallet.pqSeed:<eoa>`.
 */
import {
  fromBase64,
  LEANSPHINCS_WORDS,
  leanSphincsWordCount,
  newMnemonic,
  toBase64,
} from '@pasosdejesus/m/wallet'

export interface EncryptedPqSeed {
  v: 1
  salt: string
  iv: string
  ct: string
}

/** Compatibility with the m PQ seed records (600,000 iterations). */
export const PQ_SEED_KDF_ITERATIONS = 600_000
export const PQ_SEED_STORAGE_PREFIX = 'learn.tg.wallet.pqSeed:'

function subtle(): SubtleCrypto {
  const c = (globalThis as { crypto?: Crypto }).crypto
  if (!c?.subtle) throw new Error('Web Crypto (crypto.subtle) is not available')
  return c.subtle
}

function randomBytes(length: number): Uint8Array {
  const c = (globalThis as { crypto?: Crypto }).crypto
  if (!c?.getRandomValues) throw new Error('crypto.getRandomValues is not available')
  const bytes = new Uint8Array(length)
  c.getRandomValues(bytes)
  return bytes
}

/** A fresh 24-word seed for the experimental PQ identity (never the EOA phrase). */
export function newPqMnemonic(): string {
  return newMnemonic(LEANSPHINCS_WORDS)
}

/** `true` when the phrase has the 24 BIP39 words leanSPHINCS requires. */
export function canDerivePq(mnemonic: string | null | undefined): boolean {
  if (!mnemonic) return false
  try {
    return leanSphincsWordCount(mnemonic) === LEANSPHINCS_WORDS
  } catch {
    return false
  }
}

async function deriveKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const material = await subtle().importKey(
    'raw',
    new TextEncoder().encode(password) as unknown as ArrayBuffer,
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  return subtle().deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as unknown as ArrayBuffer,
      iterations: PQ_SEED_KDF_ITERATIONS,
      hash: 'SHA-256',
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/** Encrypts a 24-word PQ phrase with the wallet password. */
export async function encryptPqSeed(mnemonic: string, password: string): Promise<EncryptedPqSeed> {
  const phrase = String(mnemonic ?? '').trim()
  if (!canDerivePq(phrase)) throw new Error(`leanSPHINCS requires a ${LEANSPHINCS_WORDS}-word phrase`)
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const key = await deriveKey(password, salt)
  const ciphertext = await subtle().encrypt(
    { name: 'AES-GCM', iv: iv as unknown as ArrayBuffer },
    key,
    new TextEncoder().encode(phrase) as unknown as ArrayBuffer,
  )
  return {
    v: 1,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ct: toBase64(new Uint8Array(ciphertext)),
  }
}

/** True when `record` has the expected encrypted-PQ-seed shape. */
export function isEncryptedPqSeed(record: unknown): record is EncryptedPqSeed {
  if (!record || typeof record !== 'object') return false
  const value = record as Partial<EncryptedPqSeed>
  return value.v === 1
    && typeof value.salt === 'string'
    && typeof value.iv === 'string'
    && typeof value.ct === 'string'
}

/** Decrypts a stored PQ phrase; rejects corrupt records or non-24-word phrases. */
export async function decryptPqSeed(record: EncryptedPqSeed, password: string): Promise<string> {
  if (!isEncryptedPqSeed(record)) throw new Error('pq-seed-invalid')
  const salt = fromBase64(record.salt)
  const iv = fromBase64(record.iv)
  const key = await deriveKey(password, salt)
  const plaintext = await subtle().decrypt(
    { name: 'AES-GCM', iv: iv as unknown as ArrayBuffer },
    key,
    fromBase64(record.ct) as unknown as ArrayBuffer,
  )
  const phrase = new TextDecoder().decode(plaintext).trim()
  if (!canDerivePq(phrase)) throw new Error('pq-seed-invalid')
  return phrase
}

export interface PqSeedStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  key?(index: number): string | null
  length?: number
}

/**
 * Stores encrypted PQ phrases keyed by account (the EOA address). The storage
 * prefix is learn.tg's; records are encrypted, never stored in clear text.
 */
export class PqSeedStore {
  private readonly storage: PqSeedStorage
  private readonly prefix: string

  constructor(storage: PqSeedStorage, prefix = PQ_SEED_STORAGE_PREFIX) {
    this.storage = storage
    this.prefix = prefix
  }

  private key(account: string): string {
    return `${this.prefix}${String(account ?? '').trim().toLowerCase()}`
  }

  readRecord(account: string | null | undefined): EncryptedPqSeed | null {
    if (!account) return null
    try {
      const raw = this.storage.getItem(this.key(account))
      if (!raw) return null
      const parsed: unknown = JSON.parse(raw)
      return isEncryptedPqSeed(parsed) ? parsed : null
    } catch {
      return null
    }
  }

  has(account: string | null | undefined): boolean {
    return this.readRecord(account) !== null
  }

  async save(account: string, mnemonic: string, password: string): Promise<void> {
    const record = await encryptPqSeed(mnemonic, password)
    this.storage.setItem(this.key(account), JSON.stringify(record))
  }

  async load(account: string, password: string): Promise<string | null> {
    const record = this.readRecord(account)
    if (!record) return null
    return decryptPqSeed(record, password)
  }

  clear(account?: string): void {
    try {
      if (account) {
        this.storage.removeItem(this.key(account))
        return
      }
      const keys: string[] = []
      const length = this.storage.length ?? 0
      if (typeof this.storage.key === 'function') {
        for (let i = 0; i < length; i++) {
          const key = this.storage.key(i)
          if (key?.startsWith(this.prefix)) keys.push(key)
        }
      }
      for (const key of keys) this.storage.removeItem(key)
    } catch {
      // storage may be unavailable (private mode); nothing to clear
    }
  }
}

function browserStorage(): PqSeedStorage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function store(): PqSeedStore | null {
  const storage = browserStorage()
  return storage ? new PqSeedStore(storage) : null
}

export function hasStoredPqSeed(eoa: string | null | undefined): boolean {
  return store()?.has(eoa) ?? false
}

export async function saveStoredPqSeed(eoa: string, mnemonic: string, password: string): Promise<void> {
  const pqStore = store()
  if (!pqStore) throw new Error('local-storage-unavailable')
  await pqStore.save(eoa, mnemonic, password)
}

export async function loadStoredPqSeed(eoa: string | null | undefined, password: string): Promise<string | null> {
  if (!eoa) return null
  const pqStore = store()
  if (!pqStore) return null
  return pqStore.load(eoa, password)
}

export function clearStoredPqSeed(eoa?: string): void {
  store()?.clear(eoa)
}
