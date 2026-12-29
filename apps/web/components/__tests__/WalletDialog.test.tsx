// @vitest-environment jsdom
// R-#327: el diálogo de learn.tg usa el hook/primitivas de `m` y añade el flujo PQ:
// ingreso EOA -> vinculación PQ automática, y al reconectar PQ primero con opción EOA.
import * as React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const EOA = ADDRESS.toLowerCase()
const PQ_ADDRESS = '0x' + '12'.repeat(20)
const PQ_PUBLIC_KEY = '0x' + 'ab'.repeat(40)
const PHRASE = Array.from({ length: 24 }, (_, i) => `word${i + 1}`).join(' ')

const mocks = vi.hoisted(() => {
  let cached: string | null = null
  const dialog: Record<string, any> = {}
  const captured: { options: Record<string, any> | null } = { options: null }
  const linkDefaults = {
    ok: true as const,
    pqAddress: '0x' + '12'.repeat(20),
    pqPublicKey: '0x' + 'ab'.repeat(40),
  }
  return {
    dialog,
    captured,
    linkDefaults,
    setCached: (value: string | null) => { cached = value },
    getCached: () => cached,
    signInWithInAppWallet: vi.fn(async () => EOA),
    signInWithLeanSphincs: vi.fn(async () => '0x' + '12'.repeat(20)),
    fetchAccountWallets: vi.fn(async () => [] as unknown[]),
    linkPqWithProvider: vi.fn(async () => linkDefaults),
    getStoredPqLink: vi.fn(() => null as null | { eoa: string; pqAddress: string; pqPublicKey: string; linkedAt: string }),
    saveStoredPqLink: vi.fn(),
    clearStoredPqLink: vi.fn(),
    consumeSignInSchemeOverride: vi.fn(() => null as 'pq' | 'eoa' | null),
    derivePqIdentity: vi.fn(async () => ({
      publicKey: PQ_PUBLIC_KEY,
      address: PQ_ADDRESS,
      privateKey: '0x' + '11'.repeat(32),
    })),
    canDerivePq: vi.fn((phrase: string | null) => !!phrase && phrase.trim().split(/\s+/).length === 24),
    exportMnemonic: vi.fn(async () => PHRASE),
    clearRestrictedCourseCopies: vi.fn(async () => []),
  }
})

vi.mock('@pasosdejesus/m/wallet/next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@pasosdejesus/m/wallet/next')>()
  return {
    ...actual,
    useInAppWalletDialog: (options: Record<string, any>) => {
      mocks.captured.options = options
      return mocks.dialog
    },
  }
})

vi.mock('@pasosdejesus/m/wallet', () => ({
  exportMnemonic: mocks.exportMnemonic,
}))

vi.mock('@/lib/in-app-siwe', () => ({ signInWithInAppWallet: mocks.signInWithInAppWallet }))
vi.mock('@/lib/pq-login', () => ({ signInWithLeanSphincs: mocks.signInWithLeanSphincs }))
vi.mock('@/lib/in-app-pq', () => ({
  cacheMnemonicForSession: (phrase: string) => mocks.setCached(phrase),
  clearCachedMnemonic: () => mocks.setCached(null),
  getCachedMnemonic: () => mocks.getCached(),
  canDerivePq: mocks.canDerivePq,
  derivePqIdentity: mocks.derivePqIdentity,
  getStoredPqLink: mocks.getStoredPqLink,
  saveStoredPqLink: mocks.saveStoredPqLink,
  clearStoredPqLink: mocks.clearStoredPqLink,
  consumeSignInSchemeOverride: mocks.consumeSignInSchemeOverride,
  linkPqWithProvider: mocks.linkPqWithProvider,
}))
vi.mock('@/lib/wallet-account', () => ({ fetchAccountWallets: mocks.fetchAccountWallets }))
vi.mock('@/lib/rpc-url', () => ({ getRpcUrl: () => 'https://rpc.test' }))
vi.mock('@/lib/offline-course-db', () => ({
  clearRestrictedCourseCopies: mocks.clearRestrictedCourseCopies,
}))

import { WalletDialog } from '../WalletDialog'

function resetDialog(overrides: Record<string, any> = {}) {
  Object.assign(mocks.dialog, {
    step: 'unlocked',
    mode: 'create',
    status: 'unlocked',
    password: '',
    setPassword: vi.fn(),
    confirm: '',
    setConfirm: vi.fn(),
    mnemonic: '',
    setMnemonic: vi.fn(),
    privateKey: '',
    setPrivateKey: vi.fn(),
    recovery: null,
    error: null,
    busy: false,
    canOfferBiometric: false,
    biometricEnabled: false,
    gestureOnly: false,
    passwordFallback: false,
    biometricNotice: null,
    walletInfo: { address: ADDRESS, chain: 'celoSepolia', createdAt: 1 },
    protectChoice: 'password',
    setProtectChoice: vi.fn(),
    setMode: vi.fn(),
    createWallet: vi.fn(async () => {}),
    importWallet: vi.fn(async () => {}),
    unlock: vi.fn(async () => {}),
    unlockWithBiometric: vi.fn(async () => {}),
    unlockAndEnableBiometric: vi.fn(async () => {}),
    enableBiometric: vi.fn(async () => {}),
    disableBiometric: vi.fn(async () => {}),
    removeWallet: vi.fn(async () => {}),
    completeBackup: vi.fn(async () => {}),
    signIn: vi.fn(async () => {}),
    usePasswordFallback: vi.fn(),
    continueProtection: vi.fn(async () => {}),
    close: vi.fn(),
    ...overrides,
  })
}

function renderDialog(props: Partial<Parameters<typeof WalletDialog>[0]> = {}) {
  const onOpenChange = vi.fn()
  render(<WalletDialog open onOpenChange={onOpenChange} {...props} />)
  return { onOpenChange, options: mocks.captured.options as Record<string, any> }
}

const provider = () => ({
  request: vi.fn(async ({ method }: { method: string }) => (
    method === 'eth_accounts' ? [ADDRESS] : null
  )),
})

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  mocks.setCached(null)
  mocks.captured.options = null
  mocks.getStoredPqLink.mockReturnValue(null)
  mocks.consumeSignInSchemeOverride.mockReturnValue(null)
  mocks.fetchAccountWallets.mockResolvedValue([
    { id: 1, usuario_id: 7, billetera: EOA, tipo: 'eoa', clave_pq: null },
  ])
  mocks.linkPqWithProvider.mockResolvedValue(mocks.linkDefaults)
  mocks.exportMnemonic.mockResolvedValue(PHRASE)
  resetDialog()
})

describe('WalletDialog (learn.tg + PQ)', () => {
  it('pasa el RPC, la guía, la clave de respaldo y la sesión al hook de m', () => {
    const { options } = renderDialog({ sessionAddress: ADDRESS })

    expect(screen.getByTestId('wallet-dialog')).toBeInTheDocument()
    expect(options.appName).toBe('learn.tg')
    expect(options.rpcUrl).toBe('https://rpc.test')
    expect(options.migrationHref).toBe('/en/migration-in-app-wallet')
    expect(options.backup).toEqual({ storageKey: 'learn.tg.wallet.backupConfirmed' })
    expect(options.lang).toBe('en')
    expect(options.logger).toBeTruthy()
  })

  it('en español usa la guía de migración en español', () => {
    const { options } = renderDialog({ lang: 'es' })
    expect(options.lang).toBe('es')
    expect(options.migrationHref).toBe('/es/migracion-billetera-app')
  })

  it('el aviso onSignedIn del diálogo cierra', () => {
    const { onOpenChange, options } = renderDialog({ sessionAddress: ADDRESS })
    options.onSignedIn(EOA)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('al borrar la billetera limpia la sesión fría, la caché PQ y las copias del dispositivo', async () => {
    localStorage.setItem('learn.tg.sessionAddress', ADDRESS)
    localStorage.setItem('learn.tg.sessionWalletScheme', 'pq')
    const { onOpenChange, options } = renderDialog()

    await options.onWalletRemoved()

    expect(localStorage.getItem('learn.tg.sessionAddress')).toBeNull()
    expect(localStorage.getItem('learn.tg.sessionWalletScheme')).toBeNull()
    expect(mocks.clearStoredPqLink).toHaveBeenCalledWith(EOA)
    expect(mocks.clearRestrictedCourseCopies).toHaveBeenCalledTimes(1)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('al crear/ingresar con EOA vincula automáticamente la PQ derivada a la misma cuenta', async () => {
    // La frase de 24 palabras recién creada llega por `dialog.recovery`.
    resetDialog({ recovery: PHRASE })
    const { options } = renderDialog()
    await options.signIn(provider())

    expect(mocks.signInWithInAppWallet).toHaveBeenCalledTimes(1)
    expect(mocks.derivePqIdentity).toHaveBeenCalledWith(PHRASE)
    expect(mocks.getCached()).toBe(PHRASE)
    expect(mocks.fetchAccountWallets).toHaveBeenCalledWith(EOA)
    // La EOA firma el vínculo (el provider se lo entrega a linkPqWithProvider).
    expect(mocks.linkPqWithProvider).toHaveBeenCalledWith(expect.objectContaining({
      walletAddress: EOA,
      identity: expect.objectContaining({ address: PQ_ADDRESS, publicKey: PQ_PUBLIC_KEY }),
    }))
    // En esta primera conexión la sesión sigue siendo EOA.
    expect(mocks.signInWithLeanSphincs).not.toHaveBeenCalled()
  })

  it('si la EOA ya tiene su PQ vinculada en el dispositivo, empieza sesión por PQ', async () => {
    resetDialog({ recovery: PHRASE })
    mocks.getStoredPqLink.mockReturnValue({
      eoa: EOA,
      pqAddress: PQ_ADDRESS,
      pqPublicKey: PQ_PUBLIC_KEY,
      linkedAt: '2026-01-01T00:00:00Z',
    })
    const { options } = renderDialog()
    await options.signIn(provider())

    expect(mocks.signInWithLeanSphincs).toHaveBeenCalledWith(PHRASE)
    expect(mocks.signInWithInAppWallet).not.toHaveBeenCalled()
    expect(mocks.linkPqWithProvider).not.toHaveBeenCalled()
  })

  it('con preferredScheme=eoa entra con la EOA aunque la PQ esté vinculada', async () => {
    resetDialog({ recovery: PHRASE })
    mocks.getStoredPqLink.mockReturnValue({
      eoa: EOA,
      pqAddress: PQ_ADDRESS,
      pqPublicKey: PQ_PUBLIC_KEY,
      linkedAt: '2026-01-01T00:00:00Z',
    })
    const { options } = renderDialog({ preferredScheme: 'eoa' })
    await options.signIn(provider())

    expect(mocks.signInWithInAppWallet).toHaveBeenCalledTimes(1)
    expect(mocks.signInWithLeanSphincs).not.toHaveBeenCalled()
    expect(mocks.linkPqWithProvider).not.toHaveBeenCalled()
  })

  it('al desbloquear con password captura la frase para poder derivar la PQ', async () => {
    resetDialog({ step: 'locked', status: 'locked', password: '12345678' })
    const { options } = renderDialog()
    mocks.getStoredPqLink.mockReturnValue({
      eoa: EOA,
      pqAddress: PQ_ADDRESS,
      pqPublicKey: PQ_PUBLIC_KEY,
      linkedAt: '2026-01-01T00:00:00Z',
    })

    fireEvent.click(screen.getByTestId('wallet-unlock'))
    await waitFor(() => expect(mocks.exportMnemonic).toHaveBeenCalledWith('12345678'))
    await options.signIn(provider())

    expect(mocks.signInWithLeanSphincs).toHaveBeenCalledWith(PHRASE)
  })
  it('un desbloqueo de una sesión PQ existente no la baja a EOA sin la frase', async () => {
    resetDialog({ step: 'locked', status: 'locked' })
    mocks.setCached(null)
    mocks.getStoredPqLink.mockReturnValue({
      eoa: EOA,
      pqAddress: PQ_ADDRESS,
      pqPublicKey: PQ_PUBLIC_KEY,
      linkedAt: '2026-01-01T00:00:00Z',
    })
    const { options } = renderDialog({ sessionAddress: PQ_ADDRESS })
    await options.signIn(provider())

    expect(mocks.signInWithLeanSphincs).not.toHaveBeenCalled()
    expect(mocks.signInWithInAppWallet).not.toHaveBeenCalled()
    expect(mocks.linkPqWithProvider).not.toHaveBeenCalled()
  })

})
