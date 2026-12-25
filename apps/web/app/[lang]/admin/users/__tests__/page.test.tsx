// @vitest-environment jsdom
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { Suspense } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useAuthAddress } from '@/lib/hooks/useAuthAddress'
import { adminFetch } from '@/lib/admin-fetch'

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return { ...actual, use: (value: any) => value }
})
vi.mock('@/lib/hooks/useAuthAddress', () => ({ useAuthAddress: vi.fn() }))
vi.mock('@/lib/admin-fetch', () => ({ adminFetch: vi.fn() }))
vi.mock('@/components/admin/AdminWidgets', () => ({ UserEditModal: () => null }))
vi.mock('@/components/WalletPanel', () => ({
  WalletPanel: (props: any) => props.open ? (
    <div
      data-testid="wallet-panel-mock"
      data-tab={props.initialTab}
      data-token={props.initialSend?.token}
      data-to={props.initialSend?.to}
      data-amount={props.initialSend?.amount}
      data-address={props.address}
    />
  ) : null,
}))

const VERIFIER = '0x1111111111111111111111111111111111111111'

describe('Admin users page (R-#315)', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_VERIFIER_WALLET', VERIFIER)
    vi.mocked(useAuthAddress).mockReturnValue({
      address: VERIFIER, sessionAddress: VERIFIER, storedAddress: VERIFIER,
      inAppAddress: undefined, isInAppUnlocked: false, isSessionLoading: false,
      isWalletAvailable: false, isWalletCheckComplete: true,
    } as any)
    vi.mocked(adminFetch).mockImplementation(async (url: string) => {
      if (url.startsWith('/api/admin/courses')) {
        return { courses: [{ id: 10, titulo: 'Global Disciples', students: 3 }] } as any
      }
      if (url.startsWith('/api/admin/users')) {
        return {
          users: [{
            id: 1, nombre: 'Test Student', email: 'student@example.com',
            whatsapp: '+232 76 000000', religion_nombre: 'Cristianismo',
            religion_name_english: 'Christianity', pais_nombre: 'Sierra Leona',
            profilescore: 80, platform_score: 42.5, in_app_wallet: true,
            billetera: '0x2222222222222222222222222222222222222222',
            referrer_id: 7, referrer_nusuario: 'juan', referrer_nombre: 'Juan Perez',
          }],
          total: 1,
          pagination: { page: 1, limit: 50, total: 1, totalPages: 1, from: 1, to: 1 },
        } as any
      }
      return {} as any
    })
    global.fetch = vi.fn(async (url: any) => {
      const u = String(url)
      if (u.includes('/api/countries')) {
        return { json: async () => [{ id: 694, nombre: 'Sierra Leona', nombreiso_ingles: 'Sierra Leone' }] } as any
      }
      if (u.includes('/api/religions')) {
        return { json: async () => [{ id: 2, nombre: 'Cristianismo', name_english: 'Christianity' }] } as any
      }
      return { json: async () => [] } as any
    }) as any
    window.history.replaceState(null, '', '/en/admin/users?courseId=10&pais_id=694&religion_id=2')
  })

  afterEach(() => {
    global.fetch = originalFetch
    vi.unstubAllEnvs()
    vi.clearAllMocks()
  })

  it('shows course/country/religion filters and WhatsApp and email columns', async () => {
    const { default: AdminUsersPage } = await import('../page')
    render(
      <Suspense fallback={<div>loading</div>}>
        <AdminUsersPage params={{ lang: 'en' } as any} />
      </Suspense>,
    )

    expect(await screen.findByTestId('user-whatsapp')).toHaveTextContent('+232 76 000000')
    expect(screen.getByTestId('user-email')).toHaveTextContent('student@example.com')
    expect(screen.getByTestId('user-religion')).toHaveTextContent('Christianity')
    expect(screen.getByTestId('user-platform-score')).toHaveTextContent('42.5')
    expect(screen.getByTestId('user-profile-score')).toHaveTextContent('80')
    expect(screen.getByTestId('user-in-app-wallet')).toHaveTextContent('Yes')
    expect(screen.getByTestId('user-referred-by')).toHaveTextContent('#7 juan')
    expect(screen.getByTestId('user-referred-by')).toHaveAttribute('title', '#7 juan (Juan Perez)')
    expect(screen.getByTestId('course-filter')).toHaveValue('10')
    expect(screen.getByTestId('country-filter')).toHaveValue('694')
    expect(screen.getByTestId('religion-filter')).toHaveValue('2')
    await waitFor(() => {
      const calls = vi.mocked(adminFetch).mock.calls.map(c => String(c[0]))
      expect(calls.some(url => url.includes('/api/admin/users') &&
        url.includes('courseId=10') && url.includes('pais_id=694') && url.includes('religion_id=2'))).toBe(true)
    })
  })

  it('makes every data column sortable and sends the order to the API', async () => {
    const { default: AdminUsersPage } = await import('../page')
    render(
      <Suspense fallback={<div>loading</div>}>
        <AdminUsersPage params={{ lang: 'en' } as any} />
      </Suspense>,
    )

    await screen.findByTestId('user-whatsapp')
    for (const key of [
      'id', 'name', 'whatsapp', 'wallet', 'country', 'religion', 'church',
      'referred_by', 'platform_score', 'profile_score', 'in_app_wallet',
    ]) {
      expect(screen.getByTestId(`sort-${key}`)).toBeInTheDocument()
    }
    expect(screen.queryByTestId('sort-actions')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId('sort-referred_by'))
    await waitFor(() => {
      const calls = vi.mocked(adminFetch).mock.calls.map(c => String(c[0]))
      expect(calls.some(url => url.includes('/api/admin/users') &&
        url.includes('sort=referred_by') && url.includes('dir=asc') && url.includes('lang=en'))).toBe(true)
    })
  })

  it('opens the wallet panel on the Send tab prefilled with 10% of Platform Score', async () => {
    const { default: AdminUsersPage } = await import('../page')
    render(
      <Suspense fallback={<div>loading</div>}>
        <AdminUsersPage params={{ lang: 'en' } as any} />
      </Suspense>,
    )

    await screen.findByTestId('user-whatsapp')
    expect(screen.queryByTestId('wallet-panel-mock')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('send-usdt-1'))
    const panel = await screen.findByTestId('wallet-panel-mock')
    expect(panel).toHaveAttribute('data-tab', 'send')
    expect(panel).toHaveAttribute('data-token', 'USDT')
    expect(panel).toHaveAttribute('data-to', '0x2222222222222222222222222222222222222222')
    expect(panel).toHaveAttribute('data-amount', '4')
    expect(panel).toHaveAttribute('data-address', VERIFIER)
  })
})
