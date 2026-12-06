import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  diligentApiAllowed,
  diligentWallets,
  isDiligentAllowlisted,
  showDiligentEntry,
  showDiligentPage,
} from '../src/access.js'

// R-#258 §4.2: the pilot gate. One variable decides whether the menu entry, the
// page and the routes are available. It fails closed: an unconfigured deploy
// stays dark for everybody (operator decision, 2026-12-04).

const A = '0xAbC0000000000000000000000000000000000001'
const B = '0xabc0000000000000000000000000000000000002'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('diligent-access', () => {
  it('sin lista: nadie entra (menú, página y API cerrados)', () => {
    vi.stubEnv('NEXT_PUBLIC_DILIGENT_WALLETS', '')
    expect(diligentWallets()).toEqual([])
    expect(showDiligentEntry(A)).toBe(false)
    expect(showDiligentPage(A)).toBe(false)
    expect(isDiligentAllowlisted(A)).toBe(false)
    expect(diligentApiAllowed(A)).toBe(false)
    expect(diligentApiAllowed(null)).toBe(false)
  })

  it('parsea la lista separada por comas, sin espacios y en minúsculas', () => {
    vi.stubEnv('NEXT_PUBLIC_DILIGENT_WALLETS', ` ${A} , ${B} ,,`)
    expect(diligentWallets()).toEqual([A.toLowerCase(), B.toLowerCase()])
  })

  it('con lista: la entrada y la API quedan limitadas a esas billeteras', () => {
    vi.stubEnv('NEXT_PUBLIC_DILIGENT_WALLETS', A)
    expect(showDiligentEntry(A)).toBe(true)
    expect(showDiligentEntry(A.toLowerCase())).toBe(true)
    expect(showDiligentEntry(B)).toBe(false)
    expect(showDiligentEntry(null)).toBe(false)
    expect(showDiligentPage(A)).toBe(true)
    expect(showDiligentPage(B)).toBe(false)
    expect(diligentApiAllowed(A)).toBe(true)
    expect(diligentApiAllowed(B)).toBe(false)
    expect(diligentApiAllowed(null)).toBe(false)
  })

})
