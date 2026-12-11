import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts'
import { hashMessage, keccak256, encodePacked } from 'viem'
import { resetRateLimits } from '@pasosdejesus/m/ratelimit'
import {
  getAuthorizedVerifiers,
  verifyPartnerRequest,
  verifyPartnerSignature,
} from '@/lib/partner-request'

// `IS_PRODUCTION` decide si el comodín vale (doc/claims-emitter.md §4).
const config = vi.hoisted(() => ({ production: false }))
vi.mock('@learn-tg/rewards/lib/config', () => ({
  get IS_PRODUCTION() {
    return config.production
  },
}))

const PARTNER_KEY = generatePrivateKey()
const PARTNER = privateKeyToAccount(PARTNER_KEY)
const WALLET = '0x1234567890abcdef1234567890abcdef12345678'

function request(ip = '203.0.113.7'): Request {
  return new Request('http://localhost/api/claims', { headers: { 'x-forwarded-for': ip } })
}

async function signed(wallet = WALLET, timestamp = Math.floor(Date.now() / 1000)) {
  const packed = keccak256(encodePacked(['address', 'uint256'], [wallet as `0x${string}`, BigInt(timestamp)]))
  return { wallet, timestamp, signature: await PARTNER.sign({ hash: hashMessage(packed) }) }
}

describe('partner requests', () => {
  beforeEach(() => {
    vi.stubEnv('AUTHORIZED_VERIFIERS', PARTNER.address)
  })
  afterEach(() => {
    config.production = false
    vi.unstubAllEnvs()
    resetRateLimits()
  })

  it('accepts a fresh signature from an authorized partner', async () => {
    const { wallet, timestamp, signature } = await signed()
    const result = await verifyPartnerRequest({
      request: request(),
      wallet,
      timestamp: String(timestamp),
      signature,
    })
    expect(result).toEqual({ ok: true, signer: PARTNER.address.toLowerCase() })
  })

  it('rejects a missing parameter, an expired window and a tampered wallet', async () => {
    expect(await verifyPartnerRequest({ request: request(), wallet: null, timestamp: null, signature: null }))
      .toEqual({ ok: false, reason: 'missing' })

    const old = await signed(WALLET, Math.floor(Date.now() / 1000) - 400)
    expect(
      await verifyPartnerRequest({ request: request(), wallet: old.wallet, timestamp: String(old.timestamp), signature: old.signature }),
    ).toEqual({ ok: false, reason: 'expired' })

    const fresh = await signed()
    // A valid signature over another wallet recovers an unrelated signer: the
    // request is rejected as unauthorized (same 403 as a bad signature).
    expect(
      await verifyPartnerRequest({
        request: request(),
        wallet: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        timestamp: String(fresh.timestamp),
        signature: fresh.signature,
      }),
    ).toEqual({ ok: false, reason: 'unauthorized' })
  })

  it('rejects a signer that is not authorized', async () => {
    const stranger = privateKeyToAccount(generatePrivateKey())
    const timestamp = Math.floor(Date.now() / 1000)
    const packed = keccak256(encodePacked(['address', 'uint256'], [WALLET as `0x${string}`, BigInt(timestamp)]))
    const signature = await stranger.sign({ hash: hashMessage(packed) })

    expect(
      await verifyPartnerSignature({ wallet: WALLET, timestamp, signature }),
    ).toEqual({ ok: false, reason: 'unauthorized' })
  })

  it('keeps the wildcard outside production but ignores it in production', async () => {
    vi.stubEnv('AUTHORIZED_VERIFIERS', '*')
    config.production = false
    expect(getAuthorizedVerifiers()).toEqual(['*'])

    const stranger = privateKeyToAccount(generatePrivateKey())
    const timestamp = Math.floor(Date.now() / 1000)
    const packed = keccak256(encodePacked(['address', 'uint256'], [WALLET as `0x${string}`, BigInt(timestamp)]))
    const signature = await stranger.sign({ hash: hashMessage(packed) })
    expect(await verifyPartnerSignature({ wallet: WALLET, timestamp, signature })).toMatchObject({ ok: true })

    config.production = true
    expect(getAuthorizedVerifiers()).toEqual([])
    expect(
      await verifyPartnerSignature({ wallet: WALLET, timestamp, signature }),
    ).toEqual({ ok: false, reason: 'unauthorized' })
  })

  it('rate limits per IP', async () => {
    const { wallet, timestamp, signature } = await signed()
    const args = {
      request: request('198.51.100.9'),
      wallet,
      timestamp: String(timestamp),
      signature,
      rateLimit: { scope: 'test-claims', limit: 2, windowMs: 60_000 },
    }
    expect(await verifyPartnerRequest(args)).toMatchObject({ ok: true })
    expect(await verifyPartnerRequest(args)).toMatchObject({ ok: true })
    const limited = await verifyPartnerRequest(args)
    expect(limited.ok).toBe(false)
    if (!limited.ok) {
      expect(limited.reason).toBe('rate-limited')
      expect(limited.retryAfter).toBeGreaterThan(0)
    }
  })
})
