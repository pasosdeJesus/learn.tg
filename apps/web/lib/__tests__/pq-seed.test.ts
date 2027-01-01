// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  canDerivePq,
  clearStoredPqSeed,
  decryptPqSeed,
  encryptPqSeed,
  hasStoredPqSeed,
  isEncryptedPqSeed,
  loadStoredPqSeed,
  newPqMnemonic,
  PQ_SEED_STORAGE_PREFIX,
  PqSeedStore,
  saveStoredPqSeed,
  type PqSeedStorage,
} from '@/lib/pq-seed'

const PHRASE = `${'abandon '.repeat(23)}art`
const EOA = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266'

class MapStorage implements PqSeedStorage {
  private readonly map = new Map<string, string>()
  get length(): number { return this.map.size }
  getItem(key: string): string | null { return this.map.get(key) ?? null }
  setItem(key: string, value: string): void { this.map.set(key, value) }
  removeItem(key: string): void { this.map.delete(key) }
  key(index: number): string | null { return [...this.map.keys()][index] ?? null }
}

describe('pq-seed (temporary local PQ seed store, R-#327 / m REQ/97)', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('accepts only 24-word phrases for leanSPHINCS', () => {
    expect(canDerivePq(PHRASE)).toBe(true)
    expect(canDerivePq('test test test test test test test test test test test junk')).toBe(false)
    expect(canDerivePq('')).toBe(false)
    expect(canDerivePq(null)).toBe(false)
  })

  it('generates a 24-word phrase for the PQ identity', () => {
    const phrase = newPqMnemonic()
    expect(phrase.trim().split(/\s+/)).toHaveLength(24)
    expect(canDerivePq(phrase)).toBe(true)
  })

  it('encrypts and decrypts a PQ phrase and rejects a wrong password', async () => {
    const record = await encryptPqSeed(PHRASE, 'clave-segura')
    expect(record).toMatchObject({ v: 1 })
    expect(typeof record.salt).toBe('string')
    expect(typeof record.iv).toBe('string')
    expect(typeof record.ct).toBe('string')
    expect(record.ct).not.toContain('abandon')
    expect(isEncryptedPqSeed(record)).toBe(true)
    expect(await decryptPqSeed(record, 'clave-segura')).toBe(PHRASE)
    await expect(decryptPqSeed(record, 'otra-clave')).rejects.toThrow()
  })

  it('stores records encrypted per account under the learn.tg prefix and clears them', async () => {
    const storage = new MapStorage()
    const store = new PqSeedStore(storage, PQ_SEED_STORAGE_PREFIX)
    expect(store.has(EOA)).toBe(false)
    await store.save(EOA, PHRASE, 'clave-segura')
    expect(store.has(EOA)).toBe(true)
    expect(storage.getItem(`${PQ_SEED_STORAGE_PREFIX}${EOA}`) || '').not.toContain('abandon')
    expect(await store.load(EOA, 'clave-segura')).toBe(PHRASE)

    await store.save('0x' + 'b'.repeat(40), PHRASE, 'clave-segura')
    store.clear(EOA)
    expect(store.has(EOA)).toBe(false)
    expect(store.has('0x' + 'b'.repeat(40))).toBe(true)
    store.clear()
    expect(store.has('0x' + 'b'.repeat(40))).toBe(false)
  })

  it('handles corrupt records as absent/invalid', async () => {
    const storage = new MapStorage()
    storage.setItem('m.wallet.pqSeed:x', '{broken')
    const store = new PqSeedStore(storage)
    expect(store.readRecord('x')).toBeNull()
    expect(isEncryptedPqSeed({ v: 1, salt: 'x' })).toBe(false)
    await expect(decryptPqSeed({ v: 1, salt: 'x', iv: 'y', ct: 'z' }, 'pw')).rejects.toThrow()
  })

  it('localStorage helpers save, read and clear the PQ seed for the EOA', async () => {
    expect(hasStoredPqSeed(EOA)).toBe(false)
    await saveStoredPqSeed(EOA.toUpperCase(), PHRASE, 'clave-segura')
    expect(hasStoredPqSeed(EOA)).toBe(true)
    expect(localStorage.getItem(`${PQ_SEED_STORAGE_PREFIX}${EOA}`)).toBeTruthy()
    expect(await loadStoredPqSeed(EOA, 'clave-segura')).toBe(PHRASE)
    clearStoredPqSeed(EOA)
    expect(hasStoredPqSeed(EOA)).toBe(false)
  })
})
