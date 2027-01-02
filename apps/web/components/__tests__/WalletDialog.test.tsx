// @vitest-environment jsdom
// R-#327 / m REQ/97: EOA 12 words by default; PQ is an explicit opt-in with its
// own 24-word seed, separate from the wallet phrase, never created automatically.
// The PQ section itself is m's `PqIdentityPanel` (tested in the `m` repo); here we
// test learn.tg's wiring and its sign-in scheme policy.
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
  let cached: { eoa: string; phrase: string } | null = null
  let pqBio = false
  const dialog: Record<string, any> = {}
  const captured: { options: Record<string, any> | null } = { options: null }
  const pqPanel: { props: Record<string, any> | null } = { props: null }
  const linkDefaults = {
    ok: true as const,
    pqAddress: '0x' + '12'.repeat(20),
    pqPublicKey: '0x' + 'ab'.repeat(40),
  }
  return {
    dialog,
    captured,
    pqPanel,
    linkDefaults,
    setCached: (eoa: string, phrase: string) => { cached = { eoa: eoa.toLowerCase(), phrase } },
    clearCached: () => { cached = null },
    getCached: (eoa?: string | null) => {
      if (!cached) return null
      if (eoa && cached.eoa !== eoa.toLowerCase()) return null
      return cached.phrase
    },
    setPqBio: (value: boolean) => { pqBio = value },
    getPqBio: () => pqBio,
    getCachedPqSeed: vi.fn((eoa?: string | null) => {
      if (!cached) return null
      if (eoa && cached.eoa !== eoa.toLowerCase()) return null
      return cached.phrase
    }),
    signInWithInAppWallet: vi.fn(async () => EOA),
    signInWithPqIdentity: vi.fn(async () => PQ_ADDRESS),
    linkPqWithProvider: vi.fn(async () => linkDefaults),
    createPqIdentity: vi.fn(async () => ({
      mnemonic: PHRASE,
      identity: {
        publicKey: PQ_PUBLIC_KEY,
        address: PQ_ADDRESS,
        privateKey: '0x' + '11'.repeat(32),
      },
    })),
    derivePqIdentity: vi.fn(async () => ({
      publicKey: PQ_PUBLIC_KEY,
      address: PQ_ADDRESS,
      privateKey: '0x' + '11'.repeat(32),
    })),
    getStoredPqLink: vi.fn(() => null as null | { eoa: string; pqAddress: string; pqPublicKey: string; linkedAt: string }),
    consumeSignInSchemeOverride: vi.fn(() => null as 'pq' | 'eoa' | null),
    clearPqIdentity: vi.fn(),
    hasPqSeed: vi.fn(() => false),
    hasStoredPqBiometric: vi.fn((_eoa?: string | null) => pqBio),
    loadPqSeed: vi.fn(async (_eoa: string, _password: string) => PHRASE),
    unsealPqSeedWithBiometric: vi.fn(async (_eoa?: string | null) => null as null | { mnemonic: string; pqAddress: string }),
    clearStoredPqBiometric: vi.fn((_eoa?: string) => { pqBio = false }),
    unlinkAccountWalletRequest: vi.fn(async () => ({ ok: true as const, wallets: [], usuarioId: 7 })),
    clearRestrictedCourseCopies: vi.fn(async () => []),
    getProvider: (() => null) as () => any,
  }
})

vi.mock('@pasosdejesus/m/wallet', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@pasosdejesus/m/wallet')>()
  class PqBiometricStore {
    constructor(_storage: unknown, _prefix?: string) {}
    has(eoa?: string | null) { return mocks.hasStoredPqBiometric(eoa) }
    clear(eoa?: string) { mocks.clearStoredPqBiometric(eoa) }
    async unseal(eoa?: string | null) { return mocks.unsealPqSeedWithBiometric(eoa) }
    async seal() { return null }
    get() { return null }
  }
  return {
    ...actual,
    PqBiometricStore,
    getCachedPqSeed: mocks.getCachedPqSeed,
    clearCachedPqSeed: () => { mocks.clearCached() },
  }
})

vi.mock('@pasosdejesus/m/wallet/next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@pasosdejesus/m/wallet/next')>()
  const React = await import('react')
  return {
    ...actual,
    useInAppWallet: () => ({
      status: 'unlocked',
      walletInfo: { address: ADDRESS, chain: 'celoSepolia', createdAt: 1 },
      getProvider: () => mocks.getProvider(),
    }),
    useInAppWalletDialog: (options: Record<string, any>) => {
      mocks.captured.options = options
      return mocks.dialog
    },
    PqIdentityPanel: (props: Record<string, any>) => {
      mocks.pqPanel.props = props
      const children = props.isEoaSession
        ? [
            React.createElement('button', {
              key: 'signin',
              type: 'button',
              'data-testid': 'wallet-pq-sign-in',
              onClick: () => { void props.signInPq('seed-from-panel') },
            }, 'sign in'),
            React.createElement('button', {
              key: 'unlink',
              type: 'button',
              'data-testid': 'wallet-pq-unlink',
              onClick: () => { void props.unlinkPq?.({ walletAddress: props.eoaAddress, pqAddress: PQ_ADDRESS }) },
            }, 'unlink'),
          ]
        : [
            React.createElement('p', {
              key: 'need-eoa',
              'data-testid': 'wallet-pq-need-eoa',
            }, props.isPqSession ? props.messages?.pqSessionNotice : props.messages?.needEoaSession),
          ]
      return React.createElement(
        'section',
        { 'data-testid': 'wallet-pq-section' },
        React.createElement('p', { 'data-testid': 'wallet-pq-warning' }, props.messages?.warning),
        ...children,
      )
    },
  }
})

vi.mock('@/lib/in-app-siwe', () => ({ signInWithInAppWallet: mocks.signInWithInAppWallet }))
vi.mock('@/lib/pq-sign-in', () => ({ signInWithPqIdentity: mocks.signInWithPqIdentity }))
vi.mock('generated-pq-connect', () => ({
  createPqIdentity: mocks.createPqIdentity,
  derivePqIdentity: mocks.derivePqIdentity,
  linkPqWithProvider: mocks.linkPqWithProvider,
}))
vi.mock('@/lib/in-app-pq', () => ({
  getCachedPqSeed: mocks.getCachedPqSeed,
  clearCachedPqSeed: () => { mocks.clearCached() },
  getStoredPqLink: mocks.getStoredPqLink,
  hasPqSeed: mocks.hasPqSeed,
  hasStoredPqBiometric: (eoa?: string | null) => mocks.hasStoredPqBiometric(eoa),
  clearStoredPqBiometric: mocks.clearStoredPqBiometric,
  clearPqIdentity: mocks.clearPqIdentity,
  loadPqSeed: mocks.loadPqSeed,
  consumeSignInSchemeOverride: mocks.consumeSignInSchemeOverride,
  PQ_BIOMETRIC_PREFIX: 'learn.tg.wallet.pqBiometric:',
  PQ_LINK_PREFIX: 'learn.tg.wallet.pqLink:',
  PQ_SEED_PREFIX: 'learn.tg.wallet.pqSeed:',
  pqStorage: () => localStorage,
}))
vi.mock('@/lib/wallet-account', () => ({ unlinkAccountWalletRequest: mocks.unlinkAccountWalletRequest }))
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
  return {
    onOpenChange,
    options: mocks.captured.options as Record<string, any>,
    pqPanel: mocks.pqPanel.props as Record<string, any>,
  }
}

const provider = () => ({
  request: vi.fn(async ({ method }: { method: string }) => (
    method === 'eth_accounts' ? [ADDRESS] : null
  )),
})

const linkedPq = () => ({
  eoa: EOA,
  pqAddress: PQ_ADDRESS,
  pqPublicKey: PQ_PUBLIC_KEY,
  linkedAt: '2026-01-01T00:00:00Z',
})

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  mocks.clearCached()
  mocks.setPqBio(false)
  mocks.unsealPqSeedWithBiometric.mockResolvedValue(null)
  mocks.captured.options = null
  mocks.pqPanel.props = null
  mocks.getStoredPqLink.mockReturnValue(null)
  mocks.consumeSignInSchemeOverride.mockReturnValue(null)
  mocks.hasPqSeed.mockReturnValue(false)
  mocks.loadPqSeed.mockImplementation(async (eoa: string, _password: string) => {
    mocks.setCached(eoa, PHRASE)
    return PHRASE
  })
  mocks.linkPqWithProvider.mockResolvedValue(mocks.linkDefaults)
  mocks.unlinkAccountWalletRequest.mockResolvedValue({ ok: true, wallets: [], usuarioId: 7 })
  mocks.getProvider = () => provider()
  resetDialog()
})

describe('WalletDialog (learn.tg + experimental PQ opt-in)', () => {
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

  it('el aviso onSignedIn del diálogo cierra tras un ingreso nuevo', () => {
    const { onOpenChange, options } = renderDialog()
    options.onSignedIn(EOA)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('un desbloqueo con sesión vigente mantiene el diálogo abierto para gestionar la PQ', () => {
    const { onOpenChange, options } = renderDialog({ sessionAddress: ADDRESS })
    options.onSignedIn(EOA)
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('al borrar la billetera limpia la sesión fría, la identidad PQ y las copias del dispositivo', async () => {
    localStorage.setItem('learn.tg.sessionAddress', ADDRESS)
    localStorage.setItem('learn.tg.sessionWalletScheme', 'pq')
    mocks.setCached(EOA, PHRASE)
    const { onOpenChange, options } = renderDialog()

    await options.onWalletRemoved()

    expect(localStorage.getItem('learn.tg.sessionAddress')).toBeNull()
    expect(localStorage.getItem('learn.tg.sessionWalletScheme')).toBeNull()
    expect(mocks.clearPqIdentity).toHaveBeenCalledWith(EOA)
    expect(mocks.getCached()).toBeNull()
    expect(mocks.clearRestrictedCourseCopies).toHaveBeenCalledTimes(1)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('al crear/ingresar con EOA no crea ni vincula la PQ automáticamente', async () => {
    resetDialog({ recovery: PHRASE })
    const { options } = renderDialog()
    await options.signIn(provider())

    expect(mocks.signInWithInAppWallet).toHaveBeenCalledTimes(1)
    expect(mocks.signInWithPqIdentity).not.toHaveBeenCalled()
    expect(mocks.linkPqWithProvider).not.toHaveBeenCalled()
    expect(mocks.createPqIdentity).not.toHaveBeenCalled()
  })

  it('aunque la PQ esté vinculada en el dispositivo, el ingreso por omisión es la EOA', async () => {
    mocks.getStoredPqLink.mockReturnValue(linkedPq())
    mocks.hasPqSeed.mockReturnValue(true)
    mocks.setCached(EOA, PHRASE)
    const { options } = renderDialog()
    await options.signIn(provider())

    expect(mocks.signInWithInAppWallet).toHaveBeenCalledTimes(1)
    expect(mocks.signInWithPqIdentity).not.toHaveBeenCalled()
    expect(mocks.linkPqWithProvider).not.toHaveBeenCalled()
  })

  it('con preferredScheme=pq inicia sesión PQ sólo si el usuario la pidió explícitamente', async () => {
    mocks.getStoredPqLink.mockReturnValue(linkedPq())
    mocks.hasPqSeed.mockReturnValue(true)
    mocks.setCached(EOA, PHRASE)
    const { options } = renderDialog({ preferredScheme: 'pq' })
    await options.signIn(provider())

    expect(mocks.signInWithPqIdentity).toHaveBeenCalledWith(PHRASE)
    expect(mocks.signInWithInAppWallet).not.toHaveBeenCalled()
    expect(mocks.linkPqWithProvider).not.toHaveBeenCalled()
  })

  it('con preferredScheme=pq sin semilla descifrada falla con auth-failed', async () => {
    mocks.getStoredPqLink.mockReturnValue(linkedPq())
    mocks.hasPqSeed.mockReturnValue(true)
    mocks.clearCached()
    const { options } = renderDialog({ preferredScheme: 'pq' })
    await expect(options.signIn(provider())).rejects.toThrow('auth-failed')
    expect(mocks.signInWithPqIdentity).not.toHaveBeenCalled()
  })

  it('un desbloqueo de una sesión PQ existente no la baja a EOA', async () => {
    resetDialog({ step: 'locked', status: 'locked' })
    mocks.clearCached()
    mocks.getStoredPqLink.mockReturnValue(linkedPq())
    const { options } = renderDialog({ sessionAddress: PQ_ADDRESS })
    await options.signIn(provider())

    expect(mocks.signInWithPqIdentity).not.toHaveBeenCalled()
    expect(mocks.signInWithInAppWallet).not.toHaveBeenCalled()
    expect(mocks.linkPqWithProvider).not.toHaveBeenCalled()
  })

  it('preferredScheme=eoa con sesión PQ cambia la sesión a la EOA', async () => {
    mocks.getStoredPqLink.mockReturnValue(linkedPq())
    mocks.hasPqSeed.mockReturnValue(true)
    mocks.setCached(EOA, PHRASE)
    const { options } = renderDialog({ sessionAddress: PQ_ADDRESS, preferredScheme: 'eoa' })
    await options.signIn(provider())

    expect(mocks.signInWithInAppWallet).toHaveBeenCalledTimes(1)
    expect(mocks.signInWithPqIdentity).not.toHaveBeenCalled()
  })

  it('al desbloquear con password para una PQ explícita descifra la semilla y la usa', async () => {
    resetDialog({ step: 'locked', status: 'locked', password: '12345678' })
    mocks.getStoredPqLink.mockReturnValue(linkedPq())
    mocks.hasPqSeed.mockReturnValue(true)
    const { options } = renderDialog({ preferredScheme: 'pq' })
    expect(screen.getByTestId('wallet-pq-password-hint')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('wallet-unlock'))
    await waitFor(() => expect(mocks.loadPqSeed).toHaveBeenCalledWith(EOA, '12345678'))
    await options.signIn(provider())

    expect(mocks.signInWithPqIdentity).toHaveBeenCalledWith(PHRASE)
  })

  it('muestra la sección PQ de m con los callbacks, prefijos y formato PQ- de learn.tg', async () => {
    resetDialog({ biometricEnabled: true })
    const { onOpenChange, pqPanel } = renderDialog({ sessionAddress: ADDRESS })

    expect(screen.getByTestId('wallet-pq-warning')).toHaveTextContent(/experimental/i)
    expect(screen.getByTestId('wallet-pq-warning')).toHaveTextContent(/do not send tokens/i)
    expect(pqPanel.eoaAddress).toBe(EOA)
    expect(pqPanel.isEoaSession).toBe(true)
    expect(pqPanel.isPqSession).toBe(false)
    expect(pqPanel.biometricEnabled).toBe(true)
    expect(pqPanel.pq.createIdentity).toBe(mocks.createPqIdentity)
    expect(pqPanel.pq.deriveIdentity).toBe(mocks.derivePqIdentity)
    expect(pqPanel.seedPrefix).toBe('learn.tg.wallet.pqSeed:')
    expect(pqPanel.linkPrefix).toBe('learn.tg.wallet.pqLink:')
    expect(pqPanel.biometricPrefix).toBe('learn.tg.wallet.pqBiometric:')
    expect(pqPanel.backupStorageKey).toBe('learn.tg.wallet.backupConfirmed.pq')
    expect(pqPanel.formatAddress(PQ_ADDRESS)).toBe(`PQ-${PQ_ADDRESS}`)

    const p = provider()
    expect(pqPanel.getProvider()).toMatchObject({ request: expect.any(Function) })
    const identity = { publicKey: PQ_PUBLIC_KEY, address: PQ_ADDRESS }
    await pqPanel.linkPq({ provider: p, walletAddress: EOA, identity })
    expect(mocks.linkPqWithProvider).toHaveBeenCalledWith({
      provider: p,
      walletAddress: EOA,
      identity,
      appName: 'Learn.tg',
    })
    await pqPanel.unlinkPq({ walletAddress: EOA, pqAddress: PQ_ADDRESS })
    expect(mocks.unlinkAccountWalletRequest).toHaveBeenCalledWith(EOA, PQ_ADDRESS)
    pqPanel.onSignedIn()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('el botón de ingreso de la sección usa signInWithPqIdentity', async () => {
    renderDialog({ sessionAddress: ADDRESS })
    fireEvent.click(screen.getByTestId('wallet-pq-sign-in'))
    await waitFor(() => expect(mocks.signInWithPqIdentity).toHaveBeenCalledWith('seed-from-panel'))
  })

  it('permite desbloquear e ingresar con PQ usando huella/Face ID', async () => {
    resetDialog({ step: 'locked', status: 'locked', biometricEnabled: true })
    mocks.getStoredPqLink.mockReturnValue(linkedPq())
    mocks.hasPqSeed.mockReturnValue(true)
    mocks.setPqBio(true)
    mocks.unsealPqSeedWithBiometric.mockResolvedValue({ mnemonic: PHRASE, pqAddress: PQ_ADDRESS })
    const { onOpenChange } = renderDialog({ preferredScheme: 'pq' })

    await waitFor(() => expect(mocks.unsealPqSeedWithBiometric).toHaveBeenCalledWith(EOA))
    await waitFor(() => expect(mocks.signInWithPqIdentity).toHaveBeenCalledWith(PHRASE))
    expect(mocks.signInWithInAppWallet).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('sin sesión EOA pide ingresar con la EOA para gestionar la PQ', () => {
    renderDialog()
    expect(screen.getByTestId('wallet-pq-need-eoa')).toBeInTheDocument()
    expect(screen.queryByTestId('wallet-pq-create')).toBeNull()
  })
})
