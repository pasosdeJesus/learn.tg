// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PqLinkStore, getCachedPqSeed, clearCachedPqSeed } from '@pasosdejesus/m/wallet'
import {
  clearPqIdentity,
  clearStoredPqBiometric,
  consumeSignInSchemeOverride,
  getStoredPqLink,
  hasPqSeed,
  hasStoredPqBiometric,
  loadPqSeed,
  PQ_BIOMETRIC_PREFIX,
  PQ_LINK_PREFIX,
  PQ_SEED_PREFIX,
  pqStorage,
  savePqSeed,
  setSignInSchemeOverride,
} from '@/lib/in-app-pq'

const PHRASE = `${'abandon '.repeat(23)}art`
const EOA = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266'
const PQ_ADDRESS = '0x' + 'cd'.repeat(20)
const PQ_PUBLIC_KEY = '0x' + 'ab'.repeat(40)

const biometricRecord = () => ({
  v: 1,
  eoa: EOA,
  address: PQ_ADDRESS,
  credentialId: 'cred-1',
  prfSalt: 'c2FsdA==',
  hkdfSalt: 'aGtkZg==',
  iv: 'aXY=',
  data: 'ZGF0YQ==',
  createdAt: 1,
})

describe('in-app-pq policy (R-#327 / m REQ/97)', () => {
  beforeEach(() => {
    localStorage.clear()
    clearCachedPqSeed()
  })
  afterEach(() => {
    localStorage.clear()
    clearCachedPqSeed()
  })

  it('consumes the sign-in scheme override once', () => {
    setSignInSchemeOverride('eoa')
    expect(consumeSignInSchemeOverride()).toBe('eoa')
    expect(consumeSignInSchemeOverride()).toBeNull()
  })

  it('reads the public link with learn.tg prefix, sharing records with m PqLinkStore', () => {
    const storage = pqStorage()!
    expect(getStoredPqLink(EOA)).toBeNull()
    new PqLinkStore(storage, PQ_LINK_PREFIX).save({
      eoa: EOA.toUpperCase(),
      pqAddress: PQ_ADDRESS,
      pqPublicKey: PQ_PUBLIC_KEY,
    })
    expect(localStorage.getItem(`${PQ_LINK_PREFIX}${EOA}`)).toBeTruthy()
    expect(getStoredPqLink(EOA)).toMatchObject({
      eoa: EOA,
      pqAddress: PQ_ADDRESS,
      pqPublicKey: PQ_PUBLIC_KEY,
    })
  })

  it('stores and loads the PQ seed under learn.tg prefix with m PqSeedStore format', async () => {
    expect(hasPqSeed(EOA)).toBe(false)
    await savePqSeed(EOA, PHRASE, 'clave-segura')
    expect(localStorage.getItem(`${PQ_SEED_PREFIX}${EOA}`)).toBeTruthy()
    expect(hasPqSeed(EOA)).toBe(true)
    expect(getCachedPqSeed(EOA)).toBe(PHRASE)
    clearCachedPqSeed()
    expect(await loadPqSeed(EOA, 'clave-segura')).toBe(PHRASE)
    expect(getCachedPqSeed(EOA)).toBe(PHRASE)
    await expect(loadPqSeed(EOA, 'incorrecta')).rejects.toThrow()
  })

  it('clears link, seed, biometric record and session cache for the EOA', async () => {
    await savePqSeed(EOA, PHRASE, 'clave-segura')
    new PqLinkStore(pqStorage()!, PQ_LINK_PREFIX).save({
      eoa: EOA,
      pqAddress: PQ_ADDRESS,
      pqPublicKey: PQ_PUBLIC_KEY,
    })
    setSignInSchemeOverride('pq')
    localStorage.setItem(`${PQ_BIOMETRIC_PREFIX}${EOA}`, JSON.stringify(biometricRecord()))
    localStorage.setItem('unrelated', 'keep')
    expect(hasStoredPqBiometric(EOA)).toBe(true)

    clearPqIdentity(EOA)

    expect(hasPqSeed(EOA)).toBe(false)
    expect(getCachedPqSeed(EOA)).toBeNull()
    expect(localStorage.getItem(`${PQ_LINK_PREFIX}${EOA}`)).toBeNull()
    expect(localStorage.getItem(`${PQ_BIOMETRIC_PREFIX}${EOA}`)).toBeNull()
    expect(localStorage.getItem('unrelated')).toBe('keep')
  })

  it('clears only the biometric record of one EOA', () => {
    localStorage.setItem(`${PQ_BIOMETRIC_PREFIX}${EOA}`, JSON.stringify(biometricRecord()))
    const other = '0x' + 'ef'.repeat(20)
    localStorage.setItem(`${PQ_BIOMETRIC_PREFIX}${other}`, JSON.stringify({ ...biometricRecord(), eoa: other }))
    clearStoredPqBiometric(EOA)
    expect(hasStoredPqBiometric(EOA)).toBe(false)
    expect(localStorage.getItem(`${PQ_BIOMETRIC_PREFIX}${other}`)).toBeTruthy()
  })
})
