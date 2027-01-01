// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { displayWalletAddress, stripPqPrefix } from '@/lib/wallet-display'

const EOA = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266'

describe('wallet-display (R-#327)', () => {
  it('prefixes PQ addresses with PQ- and leaves EOA untouched', () => {
    expect(displayWalletAddress(EOA, { scheme: 'eoa' })).toBe(EOA)
    expect(displayWalletAddress(EOA, { tipo: 'eoa' })).toBe(EOA)
    expect(displayWalletAddress(EOA, { scheme: 'pq' })).toBe(`PQ-${EOA}`)
    expect(displayWalletAddress(EOA, { tipo: 'pq' })).toBe(`PQ-${EOA}`)
  })

  it('shortens keeping the PQ- prefix', () => {
    expect(displayWalletAddress(EOA, { short: true })).toBe('0xf39f…2266')
    expect(displayWalletAddress(EOA, { scheme: 'pq', short: true })).toBe('PQ-0xf39f…2266')
  })

  it('does not double-prefix and can strip the display prefix', () => {
    expect(displayWalletAddress(`PQ-${EOA}`, { tipo: 'pq' })).toBe(`PQ-${EOA}`)
    expect(stripPqPrefix(`PQ-${EOA}`)).toBe(EOA)
    expect(stripPqPrefix(EOA)).toBe(EOA)
    expect(displayWalletAddress('', { scheme: 'pq' })).toBe('')
    expect(displayWalletAddress(null, { scheme: 'pq' })).toBe('')
  })
})
