// @vitest-environment jsdom
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'
import { Suspense } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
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

const VERIFIER = '0x1111111111111111111111111111111111111111'

const GRAPH = {
  nodes: [
    { id: 'user:1', kind: 'user', label: 'ana', usuario_id: 1, role: 'self' },
    { id: 'user:2', kind: 'user', label: 'juan', usuario_id: 2, role: 'other' },
  ],
  edges: [],
}

describe('Admin referrals page — add relationship', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('NEXT_PUBLIC_VERIFIER_WALLET', VERIFIER)
    vi.mocked(useAuthAddress).mockReturnValue({ address: VERIFIER } as any)
    vi.mocked(adminFetch).mockImplementation(async (url: string) => {
      if (url.startsWith('/api/admin/referrals/graph')) return GRAPH as any
      if (url.startsWith('/api/admin/referrals/relationship')) return { ok: true, changed: true } as any
      return {} as any
    })
    window.history.replaceState(null, '', '/en/admin/referrals')
  })

  it('lets the verifier make one node refer to another', async () => {
    const { default: AdminReferralsPage } = await import('../page')
    render(
      <Suspense fallback={<div>loading</div>}>
        <AdminReferralsPage params={{ lang: 'en' } as any} />
      </Suspense>,
    )

    const referrer = await screen.findByTestId('admin-referral-add-referrer')
    const referred = screen.getByTestId('admin-referral-add-referred')
    expect(referrer).toHaveTextContent('ana (#1)')
    expect(referred).toHaveTextContent('juan (#2)')

    fireEvent.change(referrer, { target: { value: '1' } })
    fireEvent.change(referred, { target: { value: '2' } })
    fireEvent.click(screen.getByTestId('admin-referral-add-submit'))

    await waitFor(() => {
      const call = vi.mocked(adminFetch).mock.calls.find(
        c => String(c[0]).startsWith('/api/admin/referrals/relationship'),
      )
      expect(call).toBeTruthy()
      expect(call?.[1]).toMatchObject({
        method: 'POST',
        body: JSON.stringify({ referrer_id: 1, referred_id: 2 }),
      })
    })
    expect(await screen.findByTestId('admin-referral-notice')).toHaveTextContent('Referral relationship saved.')
  })

  it('rejects choosing the same node twice', async () => {
    const { default: AdminReferralsPage } = await import('../page')
    render(
      <Suspense fallback={<div>loading</div>}>
        <AdminReferralsPage params={{ lang: 'en' } as any} />
      </Suspense>,
    )

    const referrer = await screen.findByTestId('admin-referral-add-referrer')
    fireEvent.change(referrer, { target: { value: '1' } })
    fireEvent.change(screen.getByTestId('admin-referral-add-referred'), { target: { value: '1' } })
    fireEvent.click(screen.getByTestId('admin-referral-add-submit'))

    expect(await screen.findByRole('alert')).toHaveTextContent('Choose two different users.')
    expect(vi.mocked(adminFetch).mock.calls.some(
      c => String(c[0]).startsWith('/api/admin/referrals/relationship'),
    )).toBe(false)
  })

  it('creates the relation by dragging from the referrer node to the referred node', async () => {
    const { default: AdminReferralsPage } = await import('../page')
    const { container } = render(
      <Suspense fallback={<div>loading</div>}>
        <AdminReferralsPage params={{ lang: 'en' } as any} />
      </Suspense>,
    )

    const source = await waitFor(() => {
      const el = container.querySelector('[data-node-id="user:1"]')
      expect(el).not.toBeNull()
      return el!
    })
    const target = container.querySelector('[data-node-id="user:2"]')!
    expect(screen.getByTestId('referral-graph-drag-hint')).toBeInTheDocument()

    await act(async () => {
      fireEvent.pointerDown(source, { button: 0, clientX: 10, clientY: 10 })
    })
    await act(async () => {
      fireEvent.pointerMove(window, { clientX: 50, clientY: 50 })
      fireEvent.pointerUp(target, { clientX: 50, clientY: 50 })
    })

    await waitFor(() => {
      const call = vi.mocked(adminFetch).mock.calls.find(
        c => String(c[0]).startsWith('/api/admin/referrals/relationship'),
      )
      expect(call).toBeTruthy()
      expect(call?.[1]).toMatchObject({
        method: 'POST',
        body: JSON.stringify({ referrer_id: 1, referred_id: 2 }),
      })
    })
    expect(await screen.findByTestId('admin-referral-notice')).toHaveTextContent('Referral relationship saved.')
  })
})
