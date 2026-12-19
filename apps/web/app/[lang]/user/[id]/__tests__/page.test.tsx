// @vitest-environment jsdom
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useAuthAddress } from '@/lib/hooks/useAuthAddress'
import { adminFetch } from '@/lib/admin-fetch'

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))
vi.mock('@/lib/hooks/useAuthAddress', () => ({ useAuthAddress: vi.fn() }))
vi.mock('@/lib/admin-fetch', () => ({ adminFetch: vi.fn() }))
vi.mock('@/components/admin/AdminWidgets', () => ({
  UserEditModal: ({ user, onSaved }: any) => (
    <div data-testid="user-edit-modal">
      <span>{user.id}</span>
      <button type="button" onClick={onSaved}>save</button>
    </div>
  ),
}))

const VERIFIER = '0x2222222222222222222222222222222222222222'
const OTHER = '0x3333333333333333333333333333333333333333'

const PROFILE = {
  id: 42,
  name: 'Ana Pérez',
  guide_score: 3,
  platform_score: 5,
  referral_count: 1,
  profilescore: 70,
  memberSince: '2025-01-01T00:00:00Z',
  wallets: [{ address: '0xabc', addedAt: '2025-01-01T00:00:00Z' }],
  credentials: [],
  transactions: { totalCount: 0, totalEarned: '0', recent: [] },
  leaderboardRank: null,
}

describe('Public profile page — admin edit button', () => {
  const originalFetch = global.fetch
  let profileFetches = 0

  beforeEach(() => {
    profileFetches = 0
    vi.stubEnv('NEXT_PUBLIC_VERIFIER_WALLET', VERIFIER)
    vi.mocked(useAuthAddress).mockReturnValue({
      address: OTHER, sessionAddress: OTHER, storedAddress: OTHER,
      inAppAddress: undefined, isInAppUnlocked: false, isSessionLoading: false,
      isWalletAvailable: false, isWalletCheckComplete: true,
    } as any)
    vi.mocked(adminFetch).mockResolvedValue({ id: 42, nombre: 'Ana Pérez' } as any)
    global.fetch = vi.fn(async (url: any) => {
      if (String(url).includes('/api/user/42')) profileFetches++
      return { json: async () => PROFILE } as any
    }) as any
  })

  afterEach(() => {
    global.fetch = originalFetch
    vi.unstubAllEnvs()
    vi.clearAllMocks()
    vi.resetModules()
  })

  async function renderPage() {
    const { default: PublicProfilePage } = await import('../page')
    render(<PublicProfilePage params={Promise.resolve({ lang: 'en', id: '42' })} />)
    await screen.findByText('Ana Pérez')
  }

  it('hides the edit button for non-verifier wallets', async () => {
    await renderPage()
    expect(screen.queryByTestId('admin-edit-user')).toBeNull()
  })

  it('shows the admin modal when a verifier clicks edit and refreshes after save', async () => {
    vi.mocked(useAuthAddress).mockReturnValue({
      address: VERIFIER, sessionAddress: VERIFIER, storedAddress: VERIFIER,
      inAppAddress: undefined, isInAppUnlocked: false, isSessionLoading: false,
      isWalletAvailable: false, isWalletCheckComplete: true,
    } as any)
    await renderPage()

    const button = screen.getByTestId('admin-edit-user')
    fireEvent.click(button)
    await waitFor(() => expect(adminFetch).toHaveBeenCalledWith('/api/admin/user/42'))
    expect(await screen.findByTestId('user-edit-modal')).toHaveTextContent('42')

    fireEvent.click(screen.getByText('save'))
    await waitFor(() => expect(profileFetches).toBe(2))
    expect(screen.queryByTestId('user-edit-modal')).toBeNull()
  })
})
