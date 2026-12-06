import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'

// R-#307 D3: al firmar con la billetera desde la cabecera de la ruta la página no se
// recarga, así que el libro de cuentas tiene que volver a montarse cuando la sesión
// aparece. Sin esto se queda con el 401 de la primera consulta (la billetera está
// conectada, pero aún sin sesión) hasta que el alumno recargue a mano.

const state = vi.hoisted(() => ({
  session: { data: null as null | { address: string }, status: 'authenticated' },
  address: '0xabc' as string | null,
  mounts: 0,
}))

vi.mock('next-auth/react', () => ({ useSession: () => state.session }))
vi.mock('@/lib/hooks/useAuthAddress', () => ({ useAuthAddress: () => ({ address: state.address }) }))
vi.mock('@/lib/hooks/useOfflineStatus', () => ({ useOfflineStatus: () => ({ isOffline: false }) }))
vi.mock('@/lib/hooks/usePwaInstall', () => ({ usePwaInstall: () => ({ canInstall: false, install: vi.fn() }) }))
vi.mock('@/lib/hooks/useTranslation', () => ({
  createComponentT: (_lang: string, translations: Record<string, Record<string, string>>) =>
    (key: string) => translations.en?.[key] ?? key,
}))
vi.mock('@/components/diligent/DiligentRecords', () => ({
  DiligentRecords: ({ wallet }: { wallet: string }) => {
    state.mounts += 1
    return <div data-testid="book">{`mount ${state.mounts} ${wallet}`}</div>
  },
}))

import DiligentRecordsPage from '../page'

// La página lee `params` con `use()` (React 19): la promesa ya resuelta deja que
// `use` la lea sin suspender (mismo patrón que `church/[id]/page.light.test.tsx`).
function params() {
  return Object.assign(Promise.resolve({ lang: 'en' }), {
    status: 'fulfilled' as const,
    value: { lang: 'en' },
  })
}

function renderPage() {
  return render(<DiligentRecordsPage params={params()} />)
}

beforeEach(() => {
  localStorage.clear()
  state.session = { data: null, status: 'authenticated' }
  state.address = '0xabc'
  state.mounts = 0
  // Compuerta del piloto (R-#258 §4.2), cerrada por omisión: `0xabc` está en la lista.
  vi.stubEnv('NEXT_PUBLIC_DILIGENT_WALLETS', '0xabc')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('DiligentRecordsPage', () => {
  it('sin billetera explica los dos pasos de entrada', async () => {
    state.address = null
    renderPage()
    expect(await screen.findByText('Connect and sign to use Diligent Records')).toBeInTheDocument()
    expect(screen.queryByTestId('book')).toBeNull()
  })

  it('con la billetera conectada pero sin sesión monta el libro y avisa', async () => {
    renderPage()
    expect(await screen.findByTestId('book')).toHaveTextContent('mount 1 0xabc')
    expect(screen.getByText(/sign the session/i)).toBeInTheDocument()
  })

  it('una billetera fuera de la lista ve el aviso y no monta el libro', async () => {
    vi.stubEnv('NEXT_PUBLIC_DILIGENT_WALLETS', '0x9999999999999999999999999999999999999999')
    renderPage()
    expect(await screen.findByText(/in pilot/i)).toBeInTheDocument()
    expect(screen.queryByTestId('book')).toBeNull()
  })

  it('vuelve a montar el libro cuando la sesión aparece (no se queda con el 401)', async () => {
    const { rerender } = renderPage()
    expect(await screen.findByTestId('book')).toHaveTextContent('mount 1 0xabc')

    state.session = { data: { address: '0xabc' }, status: 'authenticated' }
    rerender(<DiligentRecordsPage params={params()} />)

    await waitFor(() => expect(screen.getByTestId('book')).toHaveTextContent('mount 2 0xabc'))
    expect(screen.queryByText(/sign the session/i)).toBeNull()
  })
})
