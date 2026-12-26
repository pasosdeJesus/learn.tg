// @vitest-environment jsdom
import * as React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))
vi.mock('@learn-tg/gdcluster/components/CountryFlag', () => ({
  CountryFlag: () => <span data-testid="flag" />,
}))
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
vi.mock('@/lib/hooks/useAuthAddress', () => ({
  useAuthAddress: () => ({ address: '0x1111111111111111111111111111111111111111' }),
}))
vi.mock('@/lib/in-app-wallet-dialog', () => ({ openInAppWalletDialog: vi.fn() }))

import { LeaderboardTable } from '../LeaderboardTable'

const ROW = {
  usuario_id: 7,
  username: 'ana',
  pais_alfa2: 'SL',
  pais_nombre: 'Sierra Leona',
  profilescore: 80,
  slearn_balance: 0,
  scholarship_usdt: 0,
  ubi_celo: 0,
  donations_usdt: 0,
  sbt_count: 0,
  referral_count: 0,
  guide_approved: 0,
  guide_usdt: 0,
  guide_slearn: 0,
  guide_score: 0,
  platform_score: 50,
}

describe('LeaderboardTable donate action', () => {
  const originalFetch = global.fetch
  beforeEach(() => {
    vi.clearAllMocks()
    global.fetch = vi.fn(async (url: any) => {
      if (String(url) === '/api/user/7') {
        return {
          ok: true,
          json: async () => ({
            id: 7,
            wallets: [{ address: '0x2222222222222222222222222222222222222222', addedAt: null }],
          }),
        } as any
      }
      return { ok: false, status: 404, json: async () => ({}) } as any
    }) as any
  })
  afterEach(() => { global.fetch = originalFetch })

  it('opens the wallet Send tab with the row user wallet prefilled (no amount)', async () => {
    render(
      <LeaderboardTable
        data={[ROW as any]}
        sortBy="platform_score"
        sortOrder="desc"
        onSortChange={vi.fn()}
        lang="en"
      />,
    )

    fireEvent.click(screen.getByTestId('leaderboard-donate-7'))
    const panel = await screen.findByTestId('wallet-panel-mock')
    expect(global.fetch).toHaveBeenCalledWith('/api/user/7')
    expect(panel).toHaveAttribute('data-tab', 'send')
    expect(panel).toHaveAttribute('data-token', 'USDT')
    expect(panel).toHaveAttribute('data-to', '0x2222222222222222222222222222222222222222')
    expect(panel).toHaveAttribute('data-amount', '')
    expect(panel).toHaveAttribute('data-address', '0x1111111111111111111111111111111111111111')
  })

  it('shows a message when the user has no public wallet', async () => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ id: 7, wallets: [] }) })) as any
    render(
      <LeaderboardTable
        data={[ROW as any]}
        sortBy="platform_score"
        sortOrder="desc"
        onSortChange={vi.fn()}
        lang="en"
      />,
    )
    fireEvent.click(screen.getByTestId('leaderboard-donate-7'))
    expect(await screen.findByTestId('leaderboard-donate-error'))
      .toHaveTextContent('no public wallet')
  })
})
