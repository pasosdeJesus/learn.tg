// Unit tests for lib/admin-wallet-link.ts (R-#325).
//
// The admin link keeps the existing account as the survivor. It inserts a free
// wallet, treats the same account idempotently, and only absorbs another account
// through the R-#288 guard (unverified, verifier-free, valueless duplicate).

import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => {
  let ownerRows: Array<{ usuario_id: number }> = []
  class HandoverError extends Error {
    code: string
    detail?: string
    constructor(code: string, detail?: string) {
      super(detail ? `${code}: ${detail}` : code)
      this.name = 'HandoverError'
      this.code = code
      this.detail = detail
    }
  }
  class WalletOwnedByOtherError extends Error {}
  return {
    setOwnerRows: (rows: Array<{ usuario_id: number }>) => { ownerRows = rows },
    sql: vi.fn(() => ({ execute: async () => ({ rows: ownerRows }) })),
    loadAccount: vi.fn(),
    handoverWalletInTransaction: vi.fn(),
    linkWallet: vi.fn(),
    listWallets: vi.fn(),
    kyselySqlExecutor: vi.fn((db: unknown) => ({ db })),
    isValidAddress: (wallet: string) => /^0x[0-9a-fA-F]{40}$/.test(wallet),
    HandoverError,
    WalletOwnedByOtherError,
  }
})

vi.mock('kysely', () => ({ sql: mocks.sql }))
vi.mock('../wallet-handover', () => ({
  HandoverError: mocks.HandoverError,
  handoverWalletInTransaction: mocks.handoverWalletInTransaction,
  loadAccount: mocks.loadAccount,
}))
vi.mock('../wallet-engine', () => ({
  isValidAddress: mocks.isValidAddress,
  kyselySqlExecutor: mocks.kyselySqlExecutor,
  linkWallet: mocks.linkWallet,
  listWallets: mocks.listWallets,
  WalletOwnedByOtherError: mocks.WalletOwnedByOtherError,
}))

import { adminLinkWallet, AdminWalletLinkError } from '../admin-wallet-link'

const USER_ID = 7
const DUPLICATE_ID = 99
const ADMIN = '0x3333333333333333333333333333333333333333'
const NEW_WALLET = '0xAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAa'
const NEW_WALLET_LOWER = NEW_WALLET.toLowerCase()
const EXISTING = '0x1111111111111111111111111111111111111111'

const trx = { tag: 'trx' }
const db = {
  transaction: () => ({ execute: async (callback: (t: any) => Promise<any>) => callback(trx) }),
} as any

describe('adminLinkWallet', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.setOwnerRows([])
    mocks.loadAccount.mockResolvedValue({
      id: USER_ID,
      nusuario: 'ana',
      profilescore: 80,
      passport_name: null,
      verified_church_relationship: 'pastor',
      fechadeshabilitacion: null,
    })
    mocks.linkWallet.mockResolvedValue(undefined)
    mocks.listWallets.mockResolvedValue([
      { id: 1, usuario_id: USER_ID, billetera: EXISTING },
      { id: 2, usuario_id: USER_ID, billetera: NEW_WALLET_LOWER },
    ])
    mocks.handoverWalletInTransaction.mockResolvedValue({
      moved: 1,
      wallets: [
        { id: 1, usuario_id: USER_ID, billetera: EXISTING },
        { id: 2, usuario_id: USER_ID, billetera: NEW_WALLET_LOWER },
      ],
      deleted: { guide_usuario: 0 },
    })
  })

  it('rejects an invalid address without opening a transaction', async () => {
    await expect(
      adminLinkWallet(db, { userId: USER_ID, address: 'nope', adminWallet: ADMIN }),
    ).rejects.toMatchObject({ code: 'invalid-address' })
    expect(mocks.loadAccount).not.toHaveBeenCalled()
  })

  it('rejects a missing user', async () => {
    mocks.loadAccount.mockResolvedValue(null)
    await expect(
      adminLinkWallet(db, { userId: USER_ID, address: NEW_WALLET, adminWallet: ADMIN }),
    ).rejects.toMatchObject({ code: 'user-not-found' })
  })

  it('rejects a disabled survivor', async () => {
    mocks.loadAccount.mockResolvedValue({
      id: USER_ID,
      nusuario: 'ana',
      profilescore: 80,
      passport_name: null,
      verified_church_relationship: null,
      fechadeshabilitacion: '2026-01-01',
    })
    await expect(
      adminLinkWallet(db, { userId: USER_ID, address: NEW_WALLET, adminWallet: ADMIN }),
    ).rejects.toMatchObject({ code: 'survivor-disabled' })
  })

  it('links a free wallet to the existing account with lowercase address and admin audit', async () => {
    const result = await adminLinkWallet(db, {
      userId: USER_ID,
      address: NEW_WALLET,
      adminWallet: ADMIN,
    })

    expect(result.action).toBe('linked')
    expect(result.linked).toBe(NEW_WALLET_LOWER)
    expect(result.wallets).toHaveLength(2)
    expect(mocks.linkWallet).toHaveBeenCalledWith(
      expect.anything(),
      USER_ID,
      NEW_WALLET_LOWER,
      { linkedBy: `admin:${ADMIN}` },
    )
    expect(mocks.handoverWalletInTransaction).not.toHaveBeenCalled()
  })

  it('treats a wallet already in the same account as idempotent', async () => {
    mocks.setOwnerRows([{ usuario_id: USER_ID }])
    const result = await adminLinkWallet(db, {
      userId: USER_ID,
      address: NEW_WALLET,
      adminWallet: ADMIN,
    })

    expect(result.action).toBe('already-linked')
    expect(mocks.linkWallet).not.toHaveBeenCalled()
    expect(mocks.handoverWalletInTransaction).not.toHaveBeenCalled()
  })

  it('maps a race where the wallet is now owned by another account', async () => {
    mocks.linkWallet.mockRejectedValue(new mocks.WalletOwnedByOtherError('other'))
    await expect(
      adminLinkWallet(db, { userId: USER_ID, address: NEW_WALLET, adminWallet: ADMIN }),
    ).rejects.toMatchObject({ code: 'wallet-owned-by-other' })
  })

  it('absorbs a safe duplicate account and keeps the survivor', async () => {
    mocks.setOwnerRows([{ usuario_id: DUPLICATE_ID }])
    const result = await adminLinkWallet(db, {
      userId: USER_ID,
      address: NEW_WALLET,
      adminWallet: ADMIN,
    })

    expect(result.action).toBe('absorbed-duplicate')
    expect(result.duplicateId).toBe(DUPLICATE_ID)
    expect(result.moved).toBe(1)
    expect(result.wallets).toHaveLength(2)
    expect(mocks.handoverWalletInTransaction).toHaveBeenCalledWith(trx, {
      duplicateId: DUPLICATE_ID,
      survivorId: USER_ID,
      linkedBy: `admin:${ADMIN}`,
      allowUnverifiedSurvivor: true,
    })
  })

  it('refuses a duplicate with value without touching the database', async () => {
    mocks.setOwnerRows([{ usuario_id: DUPLICATE_ID }])
    mocks.handoverWalletInTransaction.mockRejectedValue(
      new mocks.HandoverError('duplicate-has-value', 'transaction.usuario_id (1)'),
    )

    await expect(
      adminLinkWallet(db, { userId: USER_ID, address: NEW_WALLET, adminWallet: ADMIN }),
    ).rejects.toMatchObject({
      code: 'duplicate-has-value',
      detail: 'transaction.usuario_id (1)',
    })
  })

  it('is an AdminWalletLinkError instance', async () => {
    await expect(
      adminLinkWallet(db, { userId: USER_ID, address: 'nope', adminWallet: ADMIN }),
    ).rejects.toBeInstanceOf(AdminWalletLinkError)
  })
})
