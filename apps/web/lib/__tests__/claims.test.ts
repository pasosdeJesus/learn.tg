import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  CLAIMS_GRACE_SECONDS,
  CLAIMS_TTL_SECONDS,
  FORBIDDEN_CLAIM_KEYS,
  claimsAudiences,
  claimsIssuer,
  claimsSecret,
  decodeClaimsUnsafe,
  deriveClaims,
  issueClaimsToken,
  pairwiseSubject,
  secretEnvName,
  signClaimsToken,
  verifyClaimsToken,
  type ClaimPayload,
} from '@/lib/claims'

const AUD = 'sivel3'
const OTHER_AUD = 'stable-sl'
const SECRET = 'x'.repeat(48)
const OTHER_SECRET = 'y'.repeat(48)

function payload(overrides: Partial<ClaimPayload> = {}): ClaimPayload {
  return {
    iss: 'https://learn.tg',
    aud: AUD,
    sub: 'u_abc',
    wallet: '0x1234567890abcdef1234567890abcdef12345678',
    epoch: 3,
    claims: { passport_consistent: true, id_verified: true, profile_complete: false, donor: true },
    gni_band: 2,
    band_cuts_version: 1,
    iat: 1_800_000_000,
    exp: 1_800_000_000 + CLAIMS_TTL_SECONDS,
    jti: 'jti-1',
    ...overrides,
  }
}

describe('claims secrets and audiences', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('maps a site to its secret variable', () => {
    expect(secretEnvName('sivel3')).toBe('CLAIMS_SECRET_SIVEL3')
    expect(secretEnvName('stable-sl')).toBe('CLAIMS_SECRET_STABLE_SL')
  })

  it('only signs audiences in the allowlist with a long secret', () => {
    vi.stubEnv('CLAIMS_AUDIENCES', 'sivel3, stable-sl')
    vi.stubEnv('CLAIMS_SECRET_SIVEL3', SECRET)
    vi.stubEnv('CLAIMS_SECRET_STABLE_SL', 'short')

    expect(claimsAudiences()).toEqual(['sivel3', 'stable-sl'])
    expect(claimsSecret(AUD)).toBe(SECRET)
    expect(claimsSecret(OTHER_AUD)).toBeNull() // secret too short
    expect(claimsSecret('unknown')).toBeNull() // not in the allowlist
  })

  // El emisor identifica la instancia: producción y desarrollo no comparten `iss`.
  // Se lee en cada llamada (runtimeEnv), así que cambiarlo solo pide reiniciar.
  it('takes the issuer from the environment per call', () => {
    vi.stubEnv('CLAIMS_ISSUER', '')
    expect(claimsIssuer()).toBe('https://learn.tg')
    vi.stubEnv('CLAIMS_ISSUER', 'https://learn.tg:9001')
    expect(claimsIssuer()).toBe('https://learn.tg:9001')
    vi.stubEnv('CLAIMS_ISSUER', 'https://learn.tg')
    expect(claimsIssuer()).toBe('https://learn.tg')
  })

  it('rereads the audience allowlist per call', () => {
    vi.stubEnv('CLAIMS_AUDIENCES', 'sivel3')
    expect(claimsAudiences()).toEqual(['sivel3'])
    vi.stubEnv('CLAIMS_AUDIENCES', 'sivel3,stable-sl')
    expect(claimsAudiences()).toEqual(['sivel3', 'stable-sl'])
  })
})

describe('signClaimsToken and verifyClaimsToken', () => {
  beforeEach(() => {
    vi.stubEnv('CLAIMS_AUDIENCES', 'sivel3,stable-sl')
    vi.stubEnv('CLAIMS_SECRET_SIVEL3', SECRET)
    vi.stubEnv('CLAIMS_SECRET_STABLE_SL', OTHER_SECRET)
  })
  afterEach(() => vi.unstubAllEnvs())

  const now = new Date(1_800_000_100_000)

  it('signs an HS256 token that verifies with the site secret', async () => {
    const token = await signClaimsToken(payload(), SECRET)
    expect(token.split('.')).toHaveLength(3)

    const result = await verifyClaimsToken({ token, aud: AUD, now })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.expired).toBe(false)
      expect(result.payload.aud).toBe(AUD)
      expect(result.payload.claims).toEqual(payload().claims)
      expect(result.payload.gni_band).toBe(2)
    }
  })

  it('rejects a token signed for another site', async () => {
    const foreign = await signClaimsToken(payload({ aud: OTHER_AUD }), OTHER_SECRET)
    const result = await verifyClaimsToken({ token: foreign, aud: AUD, now })
    expect(result).toEqual({ ok: false, reason: 'bad-signature' })
  })

  it('rejects a tampered payload and a wrong secret', async () => {
    const token = await signClaimsToken(payload(), SECRET)
    const [header, , signature] = token.split('.')
    const tampered = `${header}.${Buffer.from(JSON.stringify(payload({ epoch: 99 }))).toString('base64url')}.${signature}`
    expect(await verifyClaimsToken({ token: tampered, aud: AUD, now })).toEqual({ ok: false, reason: 'bad-signature' })
  })

  it('rejects alg other than HS256 and malformed tokens', async () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')
    const fake = `${header}.${Buffer.from(JSON.stringify(payload())).toString('base64url')}.x`
    expect(await verifyClaimsToken({ token: fake, aud: AUD, now })).toEqual({ ok: false, reason: 'malformed' })
    expect(await verifyClaimsToken({ token: 'not-a-token', aud: AUD, now })).toEqual({ ok: false, reason: 'malformed' })
  })

  it('rejects an audience that is not registered', async () => {
    const token = await signClaimsToken(payload(), SECRET)
    expect(await verifyClaimsToken({ token, aud: 'unknown', now })).toEqual({ ok: false, reason: 'bad-audience' })
  })

  it('expires, with a grace window for the exchange', async () => {
    const token = await signClaimsToken(payload(), SECRET)
    const expSeconds = payload().exp

    // 1 s after exp: still refreshable, but flagged as expired.
    const inGrace = await verifyClaimsToken({
      token,
      aud: AUD,
      now: new Date((expSeconds + 1) * 1000),
      graceSeconds: CLAIMS_GRACE_SECONDS,
    })
    expect(inGrace.ok).toBe(true)
    if (inGrace.ok) expect(inGrace.expired).toBe(true)

    // Past the grace window: no.
    expect(
      await verifyClaimsToken({
        token,
        aud: AUD,
        now: new Date((expSeconds + CLAIMS_GRACE_SECONDS + 1) * 1000),
        graceSeconds: CLAIMS_GRACE_SECONDS,
      }),
    ).toEqual({ ok: false, reason: 'expired' })

    // Without grace (any other route) a token one second past exp is expired.
    expect(
      await verifyClaimsToken({ token, aud: AUD, now: new Date((expSeconds + 1) * 1000) }),
    ).toEqual({ ok: false, reason: 'expired' })
  })

  it('rejects a token issued in the future', async () => {
    const token = await signClaimsToken(payload({ iat: 1_800_001_000 }), SECRET)
    expect(await verifyClaimsToken({ token, aud: AUD, now })).toEqual({ ok: false, reason: 'not-yet-valid' })
  })
})

describe('pairwise subject', () => {
  beforeEach(() => {
    vi.stubEnv('CLAIMS_AUDIENCES', 'sivel3,stable-sl')
    vi.stubEnv('CLAIMS_SECRET_SIVEL3', SECRET)
    vi.stubEnv('CLAIMS_SECRET_STABLE_SL', OTHER_SECRET)
  })
  afterEach(() => vi.unstubAllEnvs())

  it('is stable per site and different between sites', async () => {
    const first = await pairwiseSubject(AUD, 42)
    const again = await pairwiseSubject(AUD, 42)
    const other = await pairwiseSubject(OTHER_AUD, 42)

    expect(first).toBe(again)
    expect(first).not.toBe(other)
    expect(first).toMatch(/^u_[A-Za-z0-9_-]+$/)
    // The account id never travels.
    expect(first).not.toContain('42')
  })

  it('refuses an audience without a secret', async () => {
    await expect(pairwiseSubject('unknown', 1)).rejects.toThrow('unknown_audience')
  })
})

describe('deriveClaims', () => {
  const base = {
    nombre: 'Ana Perez',
    passportName: 'Ana Perez',
    passportNationality: 170,
    paisId: 170,
    profilescore: 50,
    hasDonation: false,
  }

  it('reads passport consistency as the conjunction of the two fields', () => {
    expect(deriveClaims(base).passport_consistent).toBe(true)
    expect(deriveClaims({ ...base, passportName: 'Ana P.' }).passport_consistent).toBe(false)
    expect(deriveClaims({ ...base, passportNationality: 694 }).passport_consistent).toBe(false)
    expect(deriveClaims({ ...base, passportName: null }).passport_consistent).toBe(false)
  })

  // `m` 0.46.0 conoce `id_verified` y descarta lo que no conoce: se emiten los dos
  // nombres con el mismo valor hasta que el verificador acepte `passport_consistent`.
  it('publishes the legacy name with the same value', () => {
    expect(deriveClaims(base).id_verified).toBe(true)
    expect(deriveClaims({ ...base, passportName: 'Ana P.' }).id_verified).toBe(false)
  })

  it('marks the profile complete from 50 points', () => {
    expect(deriveClaims(base).profile_complete).toBe(true)
    expect(deriveClaims({ ...base, profilescore: 49 }).profile_complete).toBe(false)
    expect(deriveClaims({ ...base, profilescore: null }).profile_complete).toBe(false)
  })

  it('reports the donor flag it is given', () => {
    expect(deriveClaims({ ...base, hasDonation: true }).donor).toBe(true)
    expect(deriveClaims(base).donor).toBe(false)
  })
})

describe('the token carries no personal data', () => {
  beforeEach(() => {
    vi.stubEnv('CLAIMS_AUDIENCES', 'sivel3')
    vi.stubEnv('CLAIMS_SECRET_SIVEL3', SECRET)
  })
  afterEach(() => vi.unstubAllEnvs())

  it('has only the contract keys and no forbidden key', async () => {
    const token = await issueClaimsToken({
      aud: AUD,
      issuer: 'https://learn.tg',
      account: {
        usuarioId: 42,
        wallet: '0x1234567890abcdef1234567890abcdef12345678',
        epoch: 3,
        claims: { passport_consistent: true, id_verified: true, profile_complete: true, donor: false },
        gniBand: 4,
        bandCutsVersion: 1,
      },
      now: new Date(1_800_000_000_000),
    })
    const decoded = decodeClaimsUnsafe(token.token)
    expect(decoded.payload).not.toBeNull()
    const body = JSON.parse(Buffer.from(token.token.split('.')[1], 'base64url').toString('utf8'))
    expect(Object.keys(body).sort()).toEqual(
      ['aud', 'band_cuts_version', 'claims', 'epoch', 'exp', 'gni_band', 'iat', 'iss', 'jti', 'sub', 'wallet'].sort(),
    )
    for (const key of FORBIDDEN_CLAIM_KEYS) expect(body).not.toHaveProperty(key)
    expect(Object.keys(body.claims).sort()).toEqual(['donor', 'id_verified', 'passport_consistent', 'profile_complete'])
    expect(token.exp).toBe(1_800_000_000 + CLAIMS_TTL_SECONDS)
  })
})
