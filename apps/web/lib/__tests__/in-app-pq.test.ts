// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pqAccountAddress } from 'generated-pq-connect'
import {
  cachePqSeedForSession,
  canDerivePq,
  clearCachedPqSeed,
  clearPqIdentity,
  clearStoredPqLink,
  consumeSignInSchemeOverride,
  createPqIdentity,
  derivePqIdentity,
  getCachedPqSeed,
  getStoredPqLink,
  hasPqSeed,
  linkPqWithProvider,
  loadPqSeed,
  savePqSeed,
  saveStoredPqLink,
  setSignInSchemeOverride,
} from '@/lib/in-app-pq'
import { buildPqLinkMessage } from '@/lib/pq-link-message'

const PHRASE = `${'abandon '.repeat(23)}art`
const EOA = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266'

describe('in-app-pq (R-#327)', () => {
  beforeEach(() => {
    localStorage.clear()
    clearCachedPqSeed()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
    clearCachedPqSeed()
  })

  it('sólo acepta frases de 24 palabras para derivar leanSPHINCS', () => {
    expect(canDerivePq(PHRASE)).toBe(true)
    expect(canDerivePq('test test test test test test test test test test test junk')).toBe(false)
    expect(canDerivePq('')).toBe(false)
    expect(canDerivePq(null)).toBe(false)
  })

  it('deriva una clave pública de 40 bytes y su dirección PQ determinista', async () => {
    const identity = await derivePqIdentity(PHRASE)
    expect(identity.publicKey).toMatch(/^0x[0-9a-f]{80}$/)
    expect(identity.privateKey).toMatch(/^0x[0-9a-f]{64}$/)
    expect(identity.address).toMatch(/^0x[0-9a-f]{40}$/)
    expect(identity.address).toBe(pqAccountAddress(identity.publicKey).toLowerCase())

    const again = await derivePqIdentity(PHRASE)
    expect(again.publicKey).toBe(identity.publicKey)
    expect(again.address).toBe(identity.address)
  })

  it('recuerda la semilla PQ descifrada en memoria sólo durante la sesión', () => {
    expect(getCachedPqSeed()).toBeNull()
    cachePqSeedForSession(EOA, `  ${PHRASE}  `)
    expect(getCachedPqSeed()).toBe(PHRASE)
    expect(getCachedPqSeed(EOA.toUpperCase())).toBe(PHRASE)
    expect(getCachedPqSeed('0x' + 'ef'.repeat(20))).toBeNull()
    clearCachedPqSeed()
    expect(getCachedPqSeed()).toBeNull()
  })

  it('crea una identidad PQ opt-in con su propia semilla de 24 palabras', async () => {
    const created = await createPqIdentity()
    expect(created.mnemonic.trim().split(/\s+/)).toHaveLength(24)
    expect(created.identity.publicKey).toMatch(/^0x[0-9a-f]{80}$/)
    expect(created.identity.address).toBe(pqAccountAddress(created.identity.publicKey).toLowerCase())
  })

  it('cifra, carga y borra la semilla PQ separada de la EOA', async () => {
    expect(hasPqSeed(EOA)).toBe(false)
    await savePqSeed(EOA, PHRASE, 'clave-segura')
    expect(hasPqSeed(EOA)).toBe(true)
    expect(getCachedPqSeed(EOA)).toBe(PHRASE)
    clearCachedPqSeed()
    expect(await loadPqSeed(EOA, 'clave-segura')).toBe(PHRASE)
    expect(getCachedPqSeed(EOA)).toBe(PHRASE)
    clearPqIdentity(EOA)
    expect(hasPqSeed(EOA)).toBe(false)
  })

  it('guarda y lee los metadatos públicos del vínculo EOA ↔ PQ', () => {
    const pqAddress = `0x${'cd'.repeat(20)}`
    const pqPublicKey = `0x${'ab'.repeat(40)}`
    expect(getStoredPqLink(EOA)).toBeNull()

    saveStoredPqLink({ eoa: EOA.toUpperCase(), pqAddress, pqPublicKey })

    const stored = getStoredPqLink(EOA)
    expect(stored).toMatchObject({ eoa: EOA, pqAddress, pqPublicKey })
    expect(stored?.linkedAt).toBeTruthy()

    clearStoredPqLink(EOA)
    expect(getStoredPqLink(EOA)).toBeNull()
  })

  it('consume una sola vez el override de esquema para el próximo desbloqueo', () => {
    setSignInSchemeOverride('eoa')
    expect(consumeSignInSchemeOverride()).toBe('eoa')
    expect(consumeSignInSchemeOverride()).toBeNull()
  })

  it('firma el mensaje con la EOA, llama a /api/wallet/pq-link y guarda el vínculo', async () => {
    const pqPublicKey = `0x${'ab'.repeat(40)}` as `0x${string}`
    const pqAddress = pqAccountAddress(pqPublicKey).toLowerCase() as `0x${string}`
    const signature = `0x${'11'.repeat(65)}`
    const request = vi.fn(async ({ method }: { method: string }) => {
      if (method === 'personal_sign') return signature
      return null
    })
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ linked: pqAddress }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await linkPqWithProvider({
      provider: { request } as never,
      walletAddress: EOA,
      identity: { publicKey: pqPublicKey, address: pqAddress },
      host: 'learn.tg:9001',
    })

    expect(result).toEqual({ ok: true, pqAddress, pqPublicKey })
    const message = buildPqLinkMessage({
      host: 'learn.tg:9001',
      pqPublicKey,
      pqAddress,
    })
    expect(request).toHaveBeenCalledWith({
      method: 'personal_sign',
      params: [message, EOA],
    })
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/wallet/pq-link',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          walletAddress: EOA,
          pqPublicKey,
          message,
          signature,
        }),
      }),
    )
    expect(getStoredPqLink(EOA)).toMatchObject({ eoa: EOA, pqAddress, pqPublicKey })
  })

  it('informa los errores del servidor y no guarda el vínculo si falla', async () => {
    const identity = {
      publicKey: `0x${'ab'.repeat(40)}` as `0x${string}`,
      address: `0x${'cd'.repeat(20)}` as `0x${string}`,
    }
    const request = vi.fn(async () => `0x${'11'.repeat(65)}`)
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false,
      status: 409,
      json: async () => ({ error: 'Wallet belongs to another account' }),
    })))

    const result = await linkPqWithProvider({
      provider: { request } as never,
      walletAddress: EOA,
      identity,
      host: 'learn.tg',
    })

    expect(result).toEqual({ ok: false, reason: 'conflict' })
    expect(getStoredPqLink(EOA)).toBeNull()
  })

  it('no llama al servidor si la EOA rechaza la firma', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const request = vi.fn(async () => { throw new Error('user rejected') })

    const result = await linkPqWithProvider({
      provider: { request } as never,
      walletAddress: EOA,
      identity: {
        publicKey: `0x${'ab'.repeat(40)}` as `0x${string}`,
        address: `0x${'cd'.repeat(20)}` as `0x${string}`,
      },
      host: 'learn.tg',
    })

    expect(result).toEqual({ ok: false, reason: 'sign-failed' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
