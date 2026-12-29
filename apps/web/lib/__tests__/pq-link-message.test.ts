import { describe, expect, it } from 'vitest'
import { buildPqLinkMessage, normalizePqPublicKey } from '@/lib/pq-link-message'

const KEY = `0x${'AB'.repeat(40)}`

describe('pq-link-message (R-#327)', () => {
  it('normaliza una clave pública PQ de 40 bytes en hex', () => {
    expect(normalizePqPublicKey(KEY)).toBe(KEY.toLowerCase())
    expect(normalizePqPublicKey(`  ${KEY}  `)).toBe(KEY.toLowerCase())
  })

  it('rechaza claves que no son 40 bytes en hex', () => {
    expect(normalizePqPublicKey('')).toBeNull()
    expect(normalizePqPublicKey('0x1234')).toBeNull()
    expect(normalizePqPublicKey(`0x${'ab'.repeat(41)}`)).toBeNull()
    expect(normalizePqPublicKey(`zz${'ab'.repeat(39)}`)).toBeNull()
    expect(normalizePqPublicKey(undefined)).toBeNull()
  })

  it('arma el mensaje canónico en minúsculas e igual en cliente y servidor', () => {
    const address = `0x${'CD'.repeat(20)}`
    const message = buildPqLinkMessage({
      host: 'Learn.TG:9001',
      pqPublicKey: KEY,
      pqAddress: address,
    })
    expect(message).toBe([
      'Learn.tg: link post-quantum wallet',
      'Host: learn.tg:9001',
      `PQ public key: ${KEY.toLowerCase()}`,
      `PQ address: ${address.toLowerCase()}`,
    ].join('\n'))
  })
})
