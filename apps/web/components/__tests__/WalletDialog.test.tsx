// @vitest-environment jsdom
// R-#327 / m REQ/97: EOA 12 words by default; PQ is an explicit opt-in with its
// own 24-word seed, separate from the wallet phrase, never created automatically.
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
  let pqBio: { eoa: string; mnemonic: string; pqAddress: string } | null = null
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
    setCached: (eoa: string, phrase: string) => { cached = { eoa: eoa.toLowerCase(), phrase } },
    clearCached: () => { cached = null },
    getCached: (eoa?: string | null) => {
      if (!cached) return null
      if (eoa && cached.eoa !== eoa.toLowerCase()) return null
      return cached.phrase
    },
    getCachedPqSeed: vi.fn((eoa?: string | null) => {
      if (!cached) return null
      if (eoa && cached.eoa !== eoa.toLowerCase()) return null
      return cached.phrase
    }),
    signInWithInAppWallet: vi.fn(async () => EOA),
    signInWithLeanSphincs: vi.fn(async () => PQ_ADDRESS),
    linkPqWithProvider: vi.fn(async () => linkDefaults),
    getStoredPqLink: vi.fn(() => null as null | { eoa: string; pqAddress: string; pqPublicKey: string; linkedAt: string }),
    saveStoredPqLink: vi.fn(),
    clearStoredPqLink: vi.fn(),
    consumeSignInSchemeOverride: vi.fn(() => null as 'pq' | 'eoa' | null),
    clearPqIdentity: vi.fn(),
    hasPqSeed: vi.fn(() => false),
    loadPqSeed: vi.fn(async (_eoa: string, _password: string) => PHRASE),
    savePqSeed: vi.fn(async (_eoa: string, _phrase: string, _password: string) => {}),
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
    canDerivePq: vi.fn((phrase: string | null) => !!phrase && phrase.trim().split(/\s+/).length === 24),
    unlinkAccountWalletRequest: vi.fn(async () => ({ ok: true as const, wallets: [], usuarioId: 7 })),
    clearRestrictedCourseCopies: vi.fn(async () => []),
    hasStoredPqBiometric: vi.fn((eoa?: string | null) => !!pqBio && (!eoa || pqBio.eoa === eoa.toLowerCase())),
    setPqBio: (value: { eoa: string; mnemonic: string; pqAddress: string } | null) => { pqBio = value },
    getPqBio: () => pqBio,
    sealPqSeedWithBiometric: vi.fn(async (eoa: string, pqAddress: string, mnemonic: string) => {
      pqBio = { eoa: eoa.toLowerCase(), mnemonic, pqAddress: pqAddress.toLowerCase() }
      return {
        v: 1,
        eoa: eoa.toLowerCase(),
        address: pqAddress.toLowerCase(),
        credentialId: 'cred-1',
        prfSalt: 's',
        hkdfSalt: 'h',
        iv: 'i',
        data: 'd',
        createdAt: 1,
      }
    }),
    unsealPqSeedWithBiometric: vi.fn(async () => null as null | { mnemonic: string; pqAddress: string }),
    clearStoredPqBiometric: vi.fn(() => { pqBio = null }),
    getProvider: (() => null) as () => any,
  }
})

vi.mock('@pasosdejesus/m/wallet/next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@pasosdejesus/m/wallet/next')>()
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
  }
})

vi.mock('@/lib/in-app-siwe', () => ({ signInWithInAppWallet: mocks.signInWithInAppWallet }))
vi.mock('@/lib/pq-login', () => ({ signInWithLeanSphincs: mocks.signInWithLeanSphincs }))
vi.mock('@/lib/in-app-pq', () => ({
  getCachedPqSeed: mocks.getCachedPqSeed,
  clearCachedPqSeed: () => { mocks.clearCached() },
  clearPqIdentity: mocks.clearPqIdentity,
  hasPqSeed: mocks.hasPqSeed,
  loadPqSeed: mocks.loadPqSeed,
  savePqSeed: mocks.savePqSeed,
  createPqIdentity: mocks.createPqIdentity,
  derivePqIdentity: mocks.derivePqIdentity,
  canDerivePq: mocks.canDerivePq,
  getStoredPqLink: mocks.getStoredPqLink,
  saveStoredPqLink: mocks.saveStoredPqLink,
  clearStoredPqLink: mocks.clearStoredPqLink,
  consumeSignInSchemeOverride: mocks.consumeSignInSchemeOverride,
  linkPqWithProvider: mocks.linkPqWithProvider,
}))
vi.mock('@/lib/pq-biometric', () => ({
  hasStoredPqBiometric: (eoa?: string | null) => mocks.hasStoredPqBiometric(eoa),
  sealPqSeedWithBiometric: mocks.sealPqSeedWithBiometric,
  unsealPqSeedWithBiometric: mocks.unsealPqSeedWithBiometric,
  clearStoredPqBiometric: mocks.clearStoredPqBiometric,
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
  return { onOpenChange, options: mocks.captured.options as Record<string, any> }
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
  mocks.setPqBio(null)
  mocks.unsealPqSeedWithBiometric.mockResolvedValue(null)
  mocks.captured.options = null
  mocks.getStoredPqLink.mockReturnValue(null)
  mocks.consumeSignInSchemeOverride.mockReturnValue(null)
  mocks.hasPqSeed.mockReturnValue(false)
  mocks.loadPqSeed.mockImplementation(async (eoa: string, _password: string) => {
    mocks.setCached(eoa, PHRASE)
    return PHRASE
  })
  mocks.savePqSeed.mockImplementation(async (eoa: string, phrase: string) => {
    mocks.setCached(eoa, phrase)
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
    expect(mocks.signInWithLeanSphincs).not.toHaveBeenCalled()
    expect(mocks.linkPqWithProvider).not.toHaveBeenCalled()
    expect(mocks.createPqIdentity).not.toHaveBeenCalled()
    expect(mocks.savePqSeed).not.toHaveBeenCalled()
  })

  it('aunque la PQ esté vinculada en el dispositivo, el ingreso por omisión es la EOA', async () => {
    mocks.getStoredPqLink.mockReturnValue(linkedPq())
    mocks.hasPqSeed.mockReturnValue(true)
    mocks.setCached(EOA, PHRASE)
    const { options } = renderDialog()
    await options.signIn(provider())

    expect(mocks.signInWithInAppWallet).toHaveBeenCalledTimes(1)
    expect(mocks.signInWithLeanSphincs).not.toHaveBeenCalled()
    expect(mocks.linkPqWithProvider).not.toHaveBeenCalled()
  })

  it('con preferredScheme=pq inicia sesión PQ sólo si el usuario la pidió explícitamente', async () => {
    mocks.getStoredPqLink.mockReturnValue(linkedPq())
    mocks.hasPqSeed.mockReturnValue(true)
    mocks.setCached(EOA, PHRASE)
    const { options } = renderDialog({ preferredScheme: 'pq' })
    await options.signIn(provider())

    expect(mocks.signInWithLeanSphincs).toHaveBeenCalledWith(PHRASE)
    expect(mocks.signInWithInAppWallet).not.toHaveBeenCalled()
    expect(mocks.linkPqWithProvider).not.toHaveBeenCalled()
  })

  it('con preferredScheme=pq sin semilla descifrada falla con auth-failed', async () => {
    mocks.getStoredPqLink.mockReturnValue(linkedPq())
    mocks.hasPqSeed.mockReturnValue(true)
    mocks.clearCached()
    const { options } = renderDialog({ preferredScheme: 'pq' })
    await expect(options.signIn(provider())).rejects.toThrow('auth-failed')
    expect(mocks.signInWithLeanSphincs).not.toHaveBeenCalled()
  })

  it('un desbloqueo de una sesión PQ existente no la baja a EOA', async () => {
    resetDialog({ step: 'locked', status: 'locked' })
    mocks.clearCached()
    mocks.getStoredPqLink.mockReturnValue(linkedPq())
    const { options } = renderDialog({ sessionAddress: PQ_ADDRESS })
    await options.signIn(provider())

    expect(mocks.signInWithLeanSphincs).not.toHaveBeenCalled()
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
    expect(mocks.signInWithLeanSphincs).not.toHaveBeenCalled()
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

    expect(mocks.signInWithLeanSphincs).toHaveBeenCalledWith(PHRASE)
  })

  it('muestra el flujo explícito de creación PQ con respaldo de 24 palabras, quiz y vínculo', async () => {
    mocks.hasPqSeed.mockReturnValue(false)
    resetDialog({ biometricEnabled: true })
    renderDialog({ sessionAddress: ADDRESS })

    expect(screen.getByTestId('wallet-pq-warning')).toHaveTextContent(/experimental/i)
    expect(screen.getByTestId('wallet-pq-warning')).toHaveTextContent(/do not send tokens/i)

    fireEvent.click(screen.getByTestId('wallet-pq-create'))
    const pqPasswordInput = screen.getByTestId('wallet-pq-password')
    expect(pqPasswordInput).toHaveAttribute('type', 'password')
    fireEvent.click(screen.getByTestId('wallet-pq-password-visibility'))
    expect(pqPasswordInput).toHaveAttribute('type', 'text')
    fireEvent.change(pqPasswordInput, { target: { value: 'clave-segura' } })
    fireEvent.change(screen.getByTestId('wallet-pq-password-confirm'), { target: { value: 'otra-clave' } })
    fireEvent.click(screen.getByTestId('wallet-pq-generate'))
    expect(screen.getByTestId('wallet-pq-error')).toHaveTextContent(/no coinciden|do not match/i)
    expect(mocks.createPqIdentity).not.toHaveBeenCalled()

    fireEvent.change(screen.getByTestId('wallet-pq-password-confirm'), { target: { value: 'clave-segura' } })
    fireEvent.click(screen.getByTestId('wallet-pq-generate'))

    await waitFor(() => expect(screen.getByTestId('wallet-recovery-words')).toBeInTheDocument())
    expect(screen.getByTestId('wallet-recovery-words')).toHaveClass('overflow-y-auto')
    expect(screen.getByTestId('wallet-recovery-words').querySelectorAll('li')).toHaveLength(24)
    fireEvent.click(screen.getByTestId('wallet-words-done'))

    await waitFor(() => expect(document.querySelectorAll('input[data-testid^="wallet-verify-"]')).toHaveLength(3))
    for (const input of Array.from(document.querySelectorAll<HTMLInputElement>('input[data-testid^="wallet-verify-"]'))) {
      const position = Number((input.getAttribute('data-testid') || '').replace('wallet-verify-', ''))
      fireEvent.change(input, { target: { value: `word${position}` } })
    }
    fireEvent.click(screen.getByTestId('wallet-verify'))

    await waitFor(() => expect(mocks.linkPqWithProvider).toHaveBeenCalledWith(expect.objectContaining({
      walletAddress: EOA,
      identity: expect.objectContaining({ address: PQ_ADDRESS, publicKey: PQ_PUBLIC_KEY }),
    })))
    expect(mocks.savePqSeed).toHaveBeenCalledWith(EOA, PHRASE, 'clave-segura')
    expect(mocks.createPqIdentity).toHaveBeenCalledTimes(1)
    expect(mocks.sealPqSeedWithBiometric).toHaveBeenCalledWith(EOA, PQ_ADDRESS, PHRASE)
    expect(mocks.getPqBio()).toMatchObject({ eoa: EOA, pqAddress: PQ_ADDRESS, mnemonic: PHRASE })
    await waitFor(() => expect(screen.getByTestId('wallet-pq-notice')).toHaveTextContent(`PQ-${PQ_ADDRESS}`))
  })

  it('permite desbloquear e ingresar con PQ usando huella/Face ID', async () => {
    resetDialog({ step: 'locked', status: 'locked', biometricEnabled: true })
    mocks.getStoredPqLink.mockReturnValue(linkedPq())
    mocks.hasPqSeed.mockReturnValue(true)
    mocks.setPqBio({ eoa: EOA, mnemonic: PHRASE, pqAddress: PQ_ADDRESS })
    mocks.unsealPqSeedWithBiometric.mockResolvedValue({ mnemonic: PHRASE, pqAddress: PQ_ADDRESS })
    const { onOpenChange } = renderDialog({ preferredScheme: 'pq' })

    await waitFor(() => expect(mocks.unsealPqSeedWithBiometric).toHaveBeenCalledWith(EOA))
    await waitFor(() => expect(mocks.signInWithLeanSphincs).toHaveBeenCalledWith(PHRASE))
    expect(mocks.signInWithInAppWallet).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('permite ingresar con la PQ desde la sección una vez explícita la elección', async () => {
    mocks.getStoredPqLink.mockReturnValue(linkedPq())
    mocks.hasPqSeed.mockReturnValue(true)
    const { onOpenChange } = renderDialog({ sessionAddress: ADDRESS })

    fireEvent.click(screen.getByTestId('wallet-pq-sign-in'))
    fireEvent.change(screen.getByTestId('wallet-pq-password'), { target: { value: 'clave-segura' } })
    fireEvent.click(screen.getByTestId('wallet-pq-sign-in-submit'))

    await waitFor(() => expect(mocks.signInWithLeanSphincs).toHaveBeenCalledWith(PHRASE))
    expect(mocks.loadPqSeed).toHaveBeenCalledWith(EOA, 'clave-segura')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('desvincula la identidad PQ desde el diálogo y limpia la semilla local', async () => {
    mocks.getStoredPqLink.mockReturnValue(linkedPq())
    mocks.hasPqSeed.mockReturnValue(true)
    renderDialog({ sessionAddress: ADDRESS })

    fireEvent.click(screen.getByTestId('wallet-pq-unlink'))

    await waitFor(() => expect(mocks.unlinkAccountWalletRequest).toHaveBeenCalledWith(EOA, PQ_ADDRESS))
    expect(mocks.clearPqIdentity).toHaveBeenCalledWith(EOA)
    await waitFor(() => expect(screen.getByTestId('wallet-pq-notice')).toBeInTheDocument())
  })

  it('sin sesión EOA pide ingresar con la EOA para gestionar la PQ', () => {
    renderDialog()
    expect(screen.getByTestId('wallet-pq-need-eoa')).toBeInTheDocument()
    expect(screen.queryByTestId('wallet-pq-create')).toBeNull()
  })
})
