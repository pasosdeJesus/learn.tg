// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const PQ_ADDRESS = `0x${'12'.repeat(20)}` as `0x${string}`
const PQ_PUBLIC_KEY = `0x${'ab'.repeat(40)}` as `0x${string}`
const PHRASE = Array.from({ length: 24 }, (_, i) => `word${i + 1}`).join(' ')

const mocks = vi.hoisted(() => ({
  signIn: vi.fn(),
  derivePqIdentity: vi.fn(),
  signPqSessionPayload: vi.fn(async () => `0x${'11'.repeat(65)}`),
  buildLearnTgSiweMessage: vi.fn(() => 'canonical siwe message'),
  getAppChain: vi.fn(() => ({ id: 11142220 })),
}))

vi.mock('next-auth/react', () => ({ signIn: mocks.signIn }))
vi.mock('generated-pq-connect', () => ({
  derivePqIdentity: mocks.derivePqIdentity,
  signPqSessionPayload: mocks.signPqSessionPayload,
}))
vi.mock('@/lib/app-chain', () => ({ getAppChain: mocks.getAppChain }))
vi.mock('@/lib/siwe-message', () => ({ buildLearnTgSiweMessage: mocks.buildLearnTgSiweMessage }))

import { signInWithPqIdentity } from '@/lib/pq-sign-in'

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  mocks.derivePqIdentity.mockResolvedValue({
    address: PQ_ADDRESS,
    publicKey: PQ_PUBLIC_KEY,
    privateKey: `0x${'22'.repeat(32)}`,
  })
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    json: async () => ({ csrfToken: 'csrf-123' }),
  })))
})

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('signInWithPqIdentity (learn.tg wrapper over m signInWithLeanSphincs)', () => {
  it('builds learn.tg SIWE message, signs the session payload and submits credentials', async () => {
    mocks.signIn.mockResolvedValue({ ok: true })

    const result = await signInWithPqIdentity(PHRASE)

    expect(result).toBe(PQ_ADDRESS)
    expect(mocks.derivePqIdentity).toHaveBeenCalledWith(PHRASE, {})
    expect(fetch).toHaveBeenCalledWith('/api/auth/csrf')
    expect(mocks.buildLearnTgSiweMessage).toHaveBeenCalledWith({
      address: PQ_ADDRESS,
      nonce: 'csrf-123',
      chainId: 11142220,
      domain: window.location.host,
      uri: window.location.origin,
    })
    expect(mocks.signPqSessionPayload).toHaveBeenCalledWith(
      `0x${'22'.repeat(32)}`,
      'canonical siwe message',
    )
    expect(mocks.signIn).toHaveBeenCalledWith('credentials', {
      redirect: false,
      message: 'canonical siwe message',
      signature: `0x${'11'.repeat(65)}`,
      scheme: 'leansphincs',
      pqPublicKey: PQ_PUBLIC_KEY,
    })
    expect(localStorage.getItem('learn.tg.sessionAddress')).toBe(PQ_ADDRESS)
    expect(localStorage.getItem('learn.tg.sessionWalletScheme')).toBe('pq')
  })

  it('fails with no-nonce when the CSRF token is missing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false,
      json: async () => ({}),
    })))
    await expect(signInWithPqIdentity(PHRASE)).rejects.toThrow('no-nonce')
    expect(mocks.signIn).not.toHaveBeenCalled()
  })

  it('fails with auth-failed and stores no session when NextAuth rejects', async () => {
    mocks.signIn.mockResolvedValue({ ok: false, error: 'CredentialsSignin' })
    await expect(signInWithPqIdentity(PHRASE)).rejects.toThrow('auth-failed')
    expect(localStorage.getItem('learn.tg.sessionAddress')).toBeNull()
    expect(localStorage.getItem('learn.tg.sessionWalletScheme')).toBeNull()
  })
})
