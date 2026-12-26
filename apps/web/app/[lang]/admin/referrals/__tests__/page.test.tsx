// @vitest-environment jsdom
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'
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

const VERIFIER = '0x1111111111111111111111111111111111111111'

const OIKOS_GRAPH = {
  self: { id: 1, nusuario: 'ana' },
  nodes: [
    { id: 'user:1', kind: 'user', label: 'ana', usuario_id: 1, role: 'self', nombre: 'Ana Perez' },
    {
      id: 'user:2', kind: 'user', label: 'juan', usuario_id: 2, role: 'oikos', nombre: 'Juan',
      labels: [{ etapa: 'care', categoria: 'friends', notas: 'Orar', alias: 'Vecino' }],
    },
    {
      id: 'contact:9', kind: 'contact', label: 'Rosa', contact_id: 9, role: 'contact',
      etapa: 'pray', categoria: 'neighbors', notas: 'Familia',
    },
  ],
  edges: [
    { id: 11, from: 'user:1', to: 'user:2', kind: 'oikos' },
    { from: 'user:1', to: 'contact:9', kind: 'contact' },
  ],
  labels: [{ target_usuario_id: 2, etapa: 'care', categoria: 'friends', notas: 'Orar', alias: 'Vecino' }],
}

const GRAPH = {
  nodes: [
    {
      id: 'user:1', kind: 'user', label: 'ana', usuario_id: 1, role: 'self',
      profilescore: 80, verified: true, nombre: 'Ana Perez',
      whatsapp: '+232 76 111111', religion_nombre: 'Cristianismo', religion_name_english: 'Christianity',
    },
    {
      id: 'user:2', kind: 'user', label: 'juan', usuario_id: 2, role: 'other',
      profilescore: 20, verified: false, nombre: 'Juan',
      whatsapp: null, religion_nombre: null, religion_name_english: null,
    },
  ],
  edges: [{ from: 'user:1', to: 'user:2', kind: 'referral' }],
}

describe('Admin referrals page — add relationship', () => {
  const originalFetch = global.fetch
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('NEXT_PUBLIC_VERIFIER_WALLET', VERIFIER)
    vi.mocked(useAuthAddress).mockReturnValue({ address: VERIFIER } as any)
    vi.mocked(adminFetch).mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/admin/referrals/graph')) return GRAPH as any
      if (url.startsWith('/api/admin/referrals/relationship')) return { ok: true, changed: true } as any
      if (url.startsWith('/api/admin/referrals/oikos-relationship')) return { ok: true } as any
      if (url.startsWith('/api/admin/referrals/oikos-label')) return { label: {} } as any
      if (url.startsWith('/api/admin/referrals/oikos-contact')) {
        return (init?.method === 'POST' ? { contact: { id: 10 } } : { ok: true, contact: {} }) as any
      }
      if (url === '/api/admin/referrals/oikos' || url.startsWith('/api/admin/referrals/oikos?')) return OIKOS_GRAPH as any
      return {} as any
    })
    global.fetch = vi.fn(async (url: any) => {
      const u = String(url)
      if (u.includes('/api/countries')) {
        return {
          json: async () => [
            { id: 840, nombre: 'Estados Unidos', nombreiso_ingles: 'United States of America (the)' },
            { id: 694, nombre: 'Sierra Leona', nombreiso_ingles: 'Sierra Leone' },
            { id: 170, nombre: 'Colombia', nombreiso_ingles: 'Colombia' },
          ],
        } as any
      }
      if (u.includes('/api/religions')) {
        return { json: async () => [{ id: 2, nombre: 'Cristianismo', name_english: 'Christianity' }] } as any
      }
      return { json: async () => [] } as any
    }) as any
    window.history.replaceState(null, '', '/en/admin/referrals')
  })

  afterEach(() => {
    global.fetch = originalFetch
    vi.unstubAllEnvs()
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

  it('titles the card Add relationship and lets the verifier choose Referral or Oikos map', async () => {
    const { default: AdminReferralsPage } = await import('../page')
    render(
      <Suspense fallback={<div>loading</div>}>
        <AdminReferralsPage params={{ lang: 'en' } as any} />
      </Suspense>,
    )

    await screen.findByTestId('admin-referral-add-referrer')
    expect(screen.getByTestId('admin-referral-add')).toHaveTextContent('Add relationship')
    const type = screen.getByTestId('admin-relationship-type') as HTMLSelectElement
    expect(Array.from(type.options).map(o => o.textContent)).toEqual(['Referral', 'Oikos map'])
    expect(screen.queryByTestId('admin-referral-add-stage')).not.toBeInTheDocument()

    fireEvent.change(type, { target: { value: 'oikos' } })
    expect(screen.getByTestId('admin-referral-add-stage')).toBeInTheDocument()
    expect(screen.getByTestId('admin-referral-add-category')).toBeInTheDocument()
    expect(screen.getByTestId('admin-referral-add-alias')).toBeInTheDocument()
    expect(screen.getByTestId('admin-referral-add-notes')).toBeInTheDocument()

    fireEvent.change(screen.getByTestId('admin-referral-add-referrer'), { target: { value: '1' } })
    fireEvent.change(screen.getByTestId('admin-referral-add-referred'), { target: { value: '2' } })
    fireEvent.change(screen.getByTestId('admin-referral-add-stage'), { target: { value: 'care' } })
    fireEvent.change(screen.getByTestId('admin-referral-add-category'), { target: { value: 'friends' } })
    fireEvent.change(screen.getByTestId('admin-referral-add-alias'), { target: { value: 'Vecino' } })
    fireEvent.change(screen.getByTestId('admin-referral-add-notes'), { target: { value: ' Orar ' } })
    fireEvent.click(screen.getByTestId('admin-referral-add-submit'))

    await waitFor(() => {
      const call = vi.mocked(adminFetch).mock.calls.find(
        c => String(c[0]).startsWith('/api/admin/referrals/oikos-relationship'),
      )
      expect(call).toBeTruthy()
      expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
        from_usuario_id: 1,
        to_usuario_id: 2,
        etapa: 'care',
        categoria: 'friends',
        alias: 'Vecino',
        notas: 'Orar',
      })
    })
  })

  it('shows name, WhatsApp and religion in the node detail and filters by country/religion', async () => {
    const { default: AdminReferralsPage } = await import('../page')
    const { container } = render(
      <Suspense fallback={<div>loading</div>}>
        <AdminReferralsPage params={{ lang: 'en' } as any} />
      </Suspense>,
    )

    const node = await waitFor(() => {
      const el = container.querySelector('[data-node-id="user:1"]')
      expect(el).not.toBeNull()
      return el!
    })
    fireEvent.click(node)

    expect(await screen.findByTestId('admin-referral-node-name')).toHaveTextContent('Name: Ana Perez')
    expect(screen.getByTestId('admin-referral-node-whatsapp')).toHaveTextContent('+232 76 111111')
    expect(screen.getByTestId('admin-referral-node-religion')).toHaveTextContent('Religion: Christianity')
    expect(screen.getByTestId('admin-referral-node-edit')).toHaveAttribute('href', '/en/admin/user/1')

    const country = screen.getByTestId('admin-referral-filter-country')
    const religion = screen.getByTestId('admin-referral-filter-religion')
    await waitFor(() => expect(country).toHaveTextContent('United States of America'))
    const countryLabels = Array.from((country as HTMLSelectElement).options).map(o => o.textContent)
    expect(countryLabels).toEqual(['All countries', 'Colombia', 'Sierra Leone', 'United States of America'])
    expect(countryLabels).not.toContain('United States of America (the)')
    await waitFor(() => expect(religion).toHaveTextContent('Christianity'))
    fireEvent.change(country, { target: { value: '694' } })
    fireEvent.change(religion, { target: { value: '2' } })
    await waitFor(() => {
      const calls = vi.mocked(adminFetch).mock.calls.map(c => String(c[0]))
      expect(calls.some(url => url.includes('/api/admin/referrals/graph') &&
        url.includes('pais_id=694') && url.includes('religion_id=2'))).toBe(true)
    })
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

  it('shows the admin own Oikos map and adds Oikos relations between existing users', async () => {
    const { default: AdminReferralsPage } = await import('../page')
    const { container } = render(
      <Suspense fallback={<div>loading</div>}>
        <AdminReferralsPage params={{ lang: 'en' } as any} />
      </Suspense>,
    )

    await waitFor(() => expect(screen.getByTestId('admin-referral-view-oikos')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('admin-referral-view-oikos'))

    expect(await screen.findByTestId('admin-oikos-graph')).toBeInTheDocument()
    await waitFor(() => {
      const calls = vi.mocked(adminFetch).mock.calls.map(c => String(c[0]))
      expect(calls).toContain('/api/admin/referrals/oikos')
    })
    const contact = container.querySelector('[data-node-id="contact:9"]')
    expect(contact).not.toBeNull()
    fireEvent.click(contact!)
    expect(screen.getByTestId('admin-oikos-contact-fields')).toBeInTheDocument()
    expect((screen.getByTestId('admin-oikos-contact-stage') as HTMLSelectElement).value).toBe('pray')
    expect((screen.getByTestId('admin-oikos-contact-category') as HTMLSelectElement).value).toBe('neighbors')
    expect((screen.getByTestId('admin-oikos-contact-notas') as HTMLTextAreaElement).value).toBe('Familia')

    await waitFor(() => expect((screen.getByTestId('admin-oikos-from') as HTMLSelectElement).value).toBe('1'))
    fireEvent.change(screen.getByTestId('admin-oikos-to'), { target: { value: '2' } })
    fireEvent.change(screen.getByTestId('admin-oikos-new-stage'), { target: { value: 'care' } })
    fireEvent.change(screen.getByTestId('admin-oikos-new-category'), { target: { value: 'friends' } })
    fireEvent.change(screen.getByTestId('admin-oikos-new-alias'), { target: { value: 'Vecino' } })
    fireEvent.click(screen.getByTestId('admin-oikos-add-submit'))

    await waitFor(() => {
      const call = vi.mocked(adminFetch).mock.calls.find(
        c => String(c[0]).startsWith('/api/admin/referrals/oikos-relationship'),
      )
      expect(call).toBeTruthy()
      expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
        from_usuario_id: 1,
        to_usuario_id: 2,
        etapa: 'care',
        categoria: 'friends',
        alias: 'Vecino',
      })
    })
    expect(await screen.findByTestId('admin-referral-notice')).toHaveTextContent('Oikos relationship saved.')
  })

  it('removes a wrong referral relationship from the selected node', async () => {
    const { default: AdminReferralsPage } = await import('../page')
    const { container } = render(
      <Suspense fallback={<div>loading</div>}>
        <AdminReferralsPage params={{ lang: 'en' } as any} />
      </Suspense>,
    )

    const node = await waitFor(() => {
      const el = container.querySelector('[data-node-id="user:2"]')
      expect(el).not.toBeNull()
      return el!
    })
    fireEvent.click(node)
    const removeBtn = await screen.findByTestId('admin-referral-remove-relationship')
    expect(removeBtn).toHaveAttribute('data-from', 'user:1')
    expect(removeBtn).toHaveAttribute('data-to', 'user:2')
    fireEvent.click(removeBtn)

    await waitFor(() => {
      const call = vi.mocked(adminFetch).mock.calls.find(
        c => String(c[0]).startsWith('/api/admin/referrals/relationship') && c[1]?.method === 'DELETE',
      )
      expect(call).toBeTruthy()
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({ referrer_id: 1, referred_id: 2 })
    })
    expect(await screen.findByTestId('admin-referral-notice')).toHaveTextContent('Referral relationship removed.')
  })

  it('removes a wrong Oikos relationship from the selected node', async () => {
    const { default: AdminReferralsPage } = await import('../page')
    const { container } = render(
      <Suspense fallback={<div>loading</div>}>
        <AdminReferralsPage params={{ lang: 'en' } as any} />
      </Suspense>,
    )

    await waitFor(() => expect(screen.getByTestId('admin-referral-view-oikos')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('admin-referral-view-oikos'))
    await screen.findByTestId('admin-oikos-graph')
    const node = container.querySelector('[data-node-id="user:2"]')
    expect(node).not.toBeNull()
    fireEvent.click(node!)
    const removeBtn = await screen.findByTestId('admin-oikos-remove-relationship')
    expect(removeBtn).toHaveAttribute('data-edge-id', '11')
    fireEvent.click(removeBtn)

    await waitFor(() => {
      const call = vi.mocked(adminFetch).mock.calls.find(
        c => String(c[0]) === '/api/admin/referrals/oikos-relationship/11' && c[1]?.method === 'DELETE',
      )
      expect(call).toBeTruthy()
    })
    expect(await screen.findByTestId('admin-referral-notice')).toHaveTextContent('Oikos relationship removed.')
  })

  it('opens the Add contact modal and creates a contact under the focused user', async () => {
    const { default: AdminReferralsPage } = await import('../page')
    const { container } = render(
      <Suspense fallback={<div>loading</div>}>
        <AdminReferralsPage params={{ lang: 'en' } as any} />
      </Suspense>,
    )

    await waitFor(() => expect(screen.getByTestId('admin-referral-view-oikos')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('admin-referral-view-oikos'))
    await screen.findByTestId('admin-oikos-graph')
    const node = container.querySelector('[data-node-id="user:2"]')
    expect(node).not.toBeNull()
    fireEvent.click(node!)
    fireEvent.click(screen.getByTestId('admin-oikos-add-contact'))
    const modal = await screen.findByTestId('admin-oikos-add-contact-modal')
    expect(modal).toHaveTextContent('Add person as a contact of juan')
    fireEvent.change(screen.getByTestId('admin-oikos-new-contact-name'), { target: { value: 'Vecina Rosa' } })
    fireEvent.change(screen.getByTestId('admin-oikos-new-contact-category'), { target: { value: 'neighbors' } })
    fireEvent.change(screen.getByTestId('admin-oikos-new-contact-stage'), { target: { value: 'care' } })
    fireEvent.click(screen.getByTestId('admin-oikos-add-contact-submit'))

    await waitFor(() => {
      const call = vi.mocked(adminFetch).mock.calls.find(
        c => String(c[0]).startsWith('/api/admin/referrals/oikos-contact') && c[1]?.method === 'POST',
      )
      expect(call).toBeTruthy()
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({
        nombre: 'Vecina Rosa', categoria: 'neighbors', etapa: 'care', parent_usuario_id: 2,
      })
    })
    expect(await screen.findByTestId('admin-referral-notice')).toHaveTextContent('Contact added.')
  })

  it('edits and deletes an external contact in the admin Oikos map', async () => {
    const { default: AdminReferralsPage } = await import('../page')
    const { container } = render(
      <Suspense fallback={<div>loading</div>}>
        <AdminReferralsPage params={{ lang: 'en' } as any} />
      </Suspense>,
    )

    await waitFor(() => expect(screen.getByTestId('admin-referral-view-oikos')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('admin-referral-view-oikos'))
    await screen.findByTestId('admin-oikos-graph')
    const contact = container.querySelector('[data-node-id="contact:9"]')
    fireEvent.click(contact!)
    fireEvent.change(screen.getByTestId('admin-oikos-contact-stage'), { target: { value: 'care' } })
    fireEvent.click(screen.getByTestId('admin-oikos-contact-save'))
    await waitFor(() => {
      const call = vi.mocked(adminFetch).mock.calls.find(
        c => String(c[0]) === '/api/admin/referrals/oikos-contact/9' && c[1]?.method === 'PATCH',
      )
      expect(call).toBeTruthy()
      expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({ etapa: 'care', categoria: 'neighbors' })
    })
    fireEvent.click(screen.getByTestId('admin-oikos-contact-delete'))
    await waitFor(() => {
      const call = vi.mocked(adminFetch).mock.calls.find(
        c => String(c[0]) === '/api/admin/referrals/oikos-contact/9' && c[1]?.method === 'DELETE',
      )
      expect(call).toBeTruthy()
    })
  })

  it('allows adding a referral from the My Oikos map view too', async () => {
    const { default: AdminReferralsPage } = await import('../page')
    render(
      <Suspense fallback={<div>loading</div>}>
        <AdminReferralsPage params={{ lang: 'en' } as any} />
      </Suspense>,
    )

    await waitFor(() => expect(screen.getByTestId('admin-referral-view-oikos')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('admin-referral-view-oikos'))
    await screen.findByTestId('admin-oikos-graph')
    const type = screen.getByTestId('admin-oikos-relationship-type') as HTMLSelectElement
    expect(Array.from(type.options).map(o => o.value)).toEqual(['referral', 'oikos'])
    fireEvent.change(type, { target: { value: 'referral' } })
    expect(screen.queryByTestId('admin-oikos-new-stage')).not.toBeInTheDocument()
    fireEvent.change(screen.getByTestId('admin-oikos-from'), { target: { value: '1' } })
    fireEvent.change(screen.getByTestId('admin-oikos-to'), { target: { value: '2' } })
    fireEvent.click(screen.getByTestId('admin-oikos-add-submit'))

    await waitFor(() => {
      const call = vi.mocked(adminFetch).mock.calls.find(
        c => String(c[0]).startsWith('/api/admin/referrals/relationship') && c[1]?.method === 'POST',
      )
      expect(call).toBeTruthy()
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({ referrer_id: 1, referred_id: 2 })
    })
  })

  it('edits the stage and alias of a user node in the admin Oikos map', async () => {
    const { default: AdminReferralsPage } = await import('../page')
    const { container } = render(
      <Suspense fallback={<div>loading</div>}>
        <AdminReferralsPage params={{ lang: 'en' } as any} />
      </Suspense>,
    )

    await waitFor(() => expect(screen.getByTestId('admin-referral-view-oikos')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('admin-referral-view-oikos'))
    await screen.findByTestId('admin-oikos-graph')
    const node = container.querySelector('[data-node-id="user:2"]')
    expect(node).not.toBeNull()
    fireEvent.click(node!)
    await waitFor(() => expect((screen.getByTestId('admin-oikos-stage') as HTMLSelectElement).value).toBe('care'))
    fireEvent.change(screen.getByTestId('admin-oikos-stage'), { target: { value: 'pray' } })
    fireEvent.change(screen.getByTestId('admin-oikos-alias'), { target: { value: '  Nuevo alias  ' } })
    fireEvent.click(screen.getByTestId('admin-oikos-label-save'))

    await waitFor(() => {
      const call = vi.mocked(adminFetch).mock.calls.find(
        c => String(c[0]).startsWith('/api/admin/referrals/oikos-label'),
      )
      expect(call).toBeTruthy()
      expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
        target_usuario_id: 2,
        etapa: 'pray',
        alias: 'Nuevo alias',
      })
    })
  })
})
