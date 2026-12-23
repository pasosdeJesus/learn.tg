// @vitest-environment jsdom
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { Suspense } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { adminFetch } from '@/lib/admin-fetch'

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return { ...actual, use: (value: any) => value }
})
vi.mock('@/lib/admin-fetch', () => ({ adminFetch: vi.fn() }))

const GRAPH = {
  self: { id: 1, nusuario: 'ana' },
  nodes: [
    { id: 'user:1', kind: 'user', label: 'ana', usuario_id: 1, role: 'self' },
    { id: 'user:2', kind: 'user', label: 'juan', usuario_id: 2, role: 'referred' },
  ],
  edges: [{ from: 'user:1', to: 'user:2', kind: 'referral' }],
  labels: [],
}

describe('Personal Oikos map alias', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(adminFetch).mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/referral/graph/labels') && init?.method === 'PUT') {
        return { label: { target_usuario_id: 2, alias: 'Vecino apreciado' } } as any
      }
      if (url.startsWith('/api/referral/graph')) return GRAPH as any
      return {} as any
    })
  })

  it('lets the owner set a private alias on another user node', async () => {
    const { default: ReferralGraphPage } = await import('../page')
    const { container } = render(
      <Suspense fallback={<div>loading</div>}>
        <ReferralGraphPage params={{ lang: 'en' } as any} />
      </Suspense>,
    )

    const node = await waitFor(() => {
      const el = container.querySelector('[data-node-id="user:2"]')
      expect(el).not.toBeNull()
      return el!
    })
    fireEvent.click(node)

    const aliasInput = await screen.findByTestId('referral-alias-input')
    fireEvent.change(aliasInput, { target: { value: '  Vecino apreciado  ' } })
    fireEvent.click(screen.getByTestId('referral-save'))

    await waitFor(() => {
      const call = vi.mocked(adminFetch).mock.calls.find(
        c => String(c[0]).startsWith('/api/referral/graph/labels'),
      )
      expect(call).toBeTruthy()
      expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
        target_usuario_id: 2,
        alias: 'Vecino apreciado',
      })
    })
  })
})
