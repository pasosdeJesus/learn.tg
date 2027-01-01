// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  readBiometricRecord: vi.fn(),
  evaluatePrf: vi.fn(),
}))

vi.mock('@pasosdejesus/m/wallet', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@pasosdejesus/m/wallet')>()
  return {
    ...actual,
    readBiometricRecord: mocks.readBiometricRecord,
    evaluatePrf: mocks.evaluatePrf,
  }
})

import {
  clearStoredPqBiometric,
  getStoredPqBiometric,
  hasStoredPqBiometric,
  sealPqSeedWithBiometric,
  unsealPqSeedWithBiometric,
} from '@/lib/pq-biometric'

const PHRASE = `${'abandon '.repeat(23)}art`
const EOA = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266'
const PQ_ADDRESS = '0x' + 'cd'.repeat(20)

describe('pq-biometric (R-#327 / m REQ/97 §6)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.readBiometricRecord.mockResolvedValue({
      v: 1,
      address: EOA,
      credentialId: 'cred-1',
      prfSalt: 'c2FsdA==',
      hkdfSalt: 'aGtkZg==',
      iv: 'aXY=',
      data: 'ZGF0YQ==',
      createdAt: 1,
    })
    mocks.evaluatePrf.mockImplementation(async () => new Uint8Array(32).fill(7))
  })

  it('seals the PQ phrase with the wallet PRF secret and unseals it', async () => {
    expect(hasStoredPqBiometric(EOA)).toBe(false)
    const sealed = await sealPqSeedWithBiometric(EOA.toUpperCase(), PQ_ADDRESS, PHRASE)
    expect(sealed).toMatchObject({ eoa: EOA, address: PQ_ADDRESS, credentialId: 'cred-1' })
    expect(hasStoredPqBiometric(EOA)).toBe(true)
    const raw = localStorage.getItem(`learn.tg.wallet.pqBiometric:${EOA}`) || ''
    expect(raw).not.toContain('abandon')
    expect(getStoredPqBiometric(EOA)).toMatchObject({ eoa: EOA, address: PQ_ADDRESS })

    const unsealed = await unsealPqSeedWithBiometric(EOA)
    expect(unsealed).toEqual({ mnemonic: PHRASE, pqAddress: PQ_ADDRESS })
    expect(mocks.evaluatePrf).toHaveBeenCalledTimes(2)
    expect(mocks.evaluatePrf).toHaveBeenCalledWith('cred-1', expect.any(Uint8Array))
  })

  it('returns null when the wallet has no biometric credential or PRF result', async () => {
    mocks.readBiometricRecord.mockResolvedValue(null)
    expect(await sealPqSeedWithBiometric(EOA, PQ_ADDRESS, PHRASE)).toBeNull()

    mocks.readBiometricRecord.mockResolvedValue({ credentialId: 'cred-1' })
    mocks.evaluatePrf.mockResolvedValue(null)
    expect(await sealPqSeedWithBiometric(EOA, PQ_ADDRESS, PHRASE)).toBeNull()
    expect(hasStoredPqBiometric(EOA)).toBe(false)
  })

  it('unseals null without a stored record and clears records by account', async () => {
    expect(await unsealPqSeedWithBiometric(EOA)).toBeNull()
    await sealPqSeedWithBiometric(EOA, PQ_ADDRESS, PHRASE)
    clearStoredPqBiometric(EOA)
    expect(hasStoredPqBiometric(EOA)).toBe(false)
    expect(await unsealPqSeedWithBiometric(EOA)).toBeNull()
  })

  it('rejects a corrupted stored record', async () => {
    localStorage.setItem(`learn.tg.wallet.pqBiometric:${EOA}`, JSON.stringify({ v: 1, eoa: EOA }))
    expect(getStoredPqBiometric(EOA)).toBeNull()
  })
})
