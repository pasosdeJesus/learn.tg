import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  diligentApiAllowed,
  diligentWallets,
  isDiligentAllowlisted,
  showDiligentEntry,
} from '../diligent-access'

// R-#258 §4.2: the pilot gate. One variable decides whether the menu entry shows
// (client) and whether the routes answer (server). Empty list: the entry is
// hidden for everybody but the API stays open, so an unconfigured deploy does not
// break the tests or a later open rollout.

const A = '0xAbC0000000000000000000000000000000000001'
const B = '0xabc0000000000000000000000000000000000002'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('diligent-access', () => {
  it('sin lista: nadie ve la entrada y la API queda abierta', () => {
    vi.stubEnv('NEXT_PUBLIC_DILIGENT_WALLET', '')
    expect(diligentWallets()).toEqual([])
    expect(showDiligentEntry(A)).toBe(false)
    expect(isDiligentAllowlisted(A)).toBe(false)
    expect(diligentApiAllowed(A)).toBe(true)
    expect(diligentApiAllowed(null)).toBe(true)
  })

  it('parsea la lista separada por comas, sin espacios y en minúsculas', () => {
    vi.stubEnv('NEXT_PUBLIC_DILIGENT_WALLET', ` ${A} , ${B} ,,`)
    expect(diligentWallets()).toEqual([A.toLowerCase(), B.toLowerCase()])
  })

  it('con lista: la entrada y la API quedan limitadas a esas billeteras', () => {
    vi.stubEnv('NEXT_PUBLIC_DILIGENT_WALLET', A)
    expect(showDiligentEntry(A)).toBe(true)
    expect(showDiligentEntry(A.toLowerCase())).toBe(true)
    expect(showDiligentEntry(B)).toBe(false)
    expect(showDiligentEntry(null)).toBe(false)
    expect(diligentApiAllowed(A)).toBe(true)
    expect(diligentApiAllowed(B)).toBe(false)
    expect(diligentApiAllowed(null)).toBe(false)
  })

  it('acepta DILIGENT_WALLETS como alternativa del lado servidor', () => {
    vi.stubEnv('NEXT_PUBLIC_DILIGENT_WALLET', '')
    vi.stubEnv('DILIGENT_WALLETS', B)
    expect(diligentWallets()).toEqual([B.toLowerCase()])
    expect(diligentApiAllowed(B)).toBe(true)
  })
})
