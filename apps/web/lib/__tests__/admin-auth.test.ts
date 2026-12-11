import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { authenticateUser } from '@/lib/authenticateUser'

// `vitest.setup.ts` mockea `@/lib/admin-auth` para que las rutas no necesiten sesión; aquí
// se prueba la implementación **real** (por eso `unmock`): sesión válida + billetera en
// `NEXT_PUBLIC_VERIFIER_WALLET` (doc/api-security.md). Al cliente los cuatro motivos le
// llegan igual (403), así que se comprueban por separado.
vi.unmock('@/lib/admin-auth')

const WALLET = '0x84272a6dd0d5fe9ea2ab28cf96e72f4f7da00c5c'
const mockedAuth = vi.mocked(authenticateUser)

/** El módulo lee la lista al cargarse: se reimporta con la variable ya puesta. */
async function loadModule(wallets: string) {
  vi.stubEnv('NEXT_PUBLIC_VERIFIER_WALLET', wallets)
  vi.resetModules()
  return import('../admin-auth')
}

describe('authenticateAdmin', () => {
  beforeEach(() => {
    mockedAuth.mockReset()
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('rechaza sin la pista `wallet` sin tocar la sesión', async () => {
    const { authenticateAdmin } = await loadModule(WALLET)

    expect(await authenticateAdmin({} as any, '')).toBeNull()
    expect(mockedAuth).not.toHaveBeenCalled()
  })

  it('rechaza cuando la sesión no corresponde a la billetera', async () => {
    mockedAuth.mockResolvedValue(null)
    const { authenticateAdmin } = await loadModule(WALLET)

    expect(await authenticateAdmin({} as any, WALLET)).toBeNull()
  })

  it('rechaza una billetera que no está en la lista', async () => {
    mockedAuth.mockResolvedValue({ usuario: { id: 7 } } as any)
    const { authenticateAdmin } = await loadModule('0xotra')

    expect(await authenticateAdmin({} as any, WALLET)).toBeNull()
  })

  it('rechaza cuando la lista está vacía', async () => {
    mockedAuth.mockResolvedValue({ usuario: { id: 7 } } as any)
    const { authenticateAdmin } = await loadModule('')

    expect(await authenticateAdmin({} as any, WALLET)).toBeNull()
  })

  it('acepta sesión válida y billetera de la lista, sin importar mayúsculas', async () => {
    mockedAuth.mockResolvedValue({ usuario: { id: 7 } } as any)
    const { authenticateAdmin } = await loadModule(`0xotra, ${WALLET.toUpperCase()}`)

    expect(await authenticateAdmin({} as any, WALLET)).toEqual({
      usuario_id: 7,
      billetera: WALLET,
    })
  })

  it('con DEBUG_AUTH=1 explica el motivo sin imprimir la lista de verificadores', async () => {
    mockedAuth.mockResolvedValue({ usuario: { id: 7 } } as any)
    vi.stubEnv('DEBUG_AUTH', '1')
    const { authenticateAdmin } = await loadModule(WALLET)

    await authenticateAdmin({} as any, WALLET)
    const logged = (console.log as any).mock.calls.flat().join(' ')
    expect(logged).toContain('OK: sesión válida')
    expect(logged).not.toContain(WALLET)
  })
})
