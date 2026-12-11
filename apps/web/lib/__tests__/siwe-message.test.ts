// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { SiweMessage } from 'siwe'
import { verifySiwe } from '@pasosdejesus/m/auth/siwe'
import { buildLearnTgSiweMessage, SIWE_STATEMENT } from '@/lib/siwe-message'

// The global mock of `siwe` (vitest.setup.ts) does not implement `prepareMessage`;
// this test compares against the real library on purpose.
vi.unmock('siwe')

const ADDRESS = '0x84272a6dd0D5fE9ea2Ab28Cf96e72f4F7da00C5C'
const DOMAIN = 'localhost:4000'
const URI = 'http://localhost:4000'
const NONCE = 'abcdef1234567890'

describe('buildLearnTgSiweMessage', () => {
  const issuedAt = '2026-12-11T10:00:00.000Z'
  const build = () =>
    buildLearnTgSiweMessage({ address: ADDRESS, nonce: NONCE, chainId: 11142220, domain: DOMAIN, uri: URI, issuedAt })

  it('is byte-identical to siwe v3 prepareMessage', () => {
    const reference = new SiweMessage({
      domain: DOMAIN,
      address: ADDRESS,
      statement: SIWE_STATEMENT,
      uri: URI,
      version: '1',
      chainId: 11142220,
      nonce: NONCE,
      issuedAt,
    }).prepareMessage()

    expect(build()).toBe(reference)
  })

  it('is verifiable with the m verifier and the app policy', async () => {
    // The message must carry the signer's address: sign with a throwaway key.
    const { privateKeyToAccount } = await import('viem/accounts')
    const account = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d')
    const message = buildLearnTgSiweMessage({
      address: account.address,
      nonce: NONCE,
      chainId: 11142220,
      domain: DOMAIN,
      uri: URI,
      issuedAt,
    })
    const signature = await account.signMessage({ message })
    const result = await verifySiwe({
      message,
      signature,
      policy: { domains: [DOMAIN], chainIds: [11142220], nonce: NONCE },
    })

    expect(result.ok).toBe(true)
    if (result.ok) expect(result.address.toLowerCase()).toBe(account.address.toLowerCase())

    const wrongNonce = await verifySiwe({
      message,
      signature,
      policy: { domains: [DOMAIN], chainIds: [11142220], nonce: 'other' },
    })
    expect(wrongNonce).toEqual({ ok: false, reason: 'nonce' })
  })

  it('checksums the address whatever case it receives', () => {
    const lower = buildLearnTgSiweMessage({
      address: ADDRESS.toLowerCase(),
      nonce: NONCE,
      chainId: 11142220,
      domain: DOMAIN,
      uri: URI,
      issuedAt,
    })
    const checksummed = buildLearnTgSiweMessage({
      address: ADDRESS,
      nonce: NONCE,
      chainId: 11142220,
      domain: DOMAIN,
      uri: URI,
      issuedAt,
    })
    expect(lower).toBe(checksummed)
    expect(lower).toContain(ADDRESS)
  })
})
