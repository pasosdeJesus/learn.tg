// @vitest-environment jsdom
import * as React from 'react'
import { render, fireEvent, act, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { describe, it, expect, vi } from 'vitest'
import { ReferralGraph } from '../ReferralGraph'

const nodes = [
  { id: 'user:1', kind: 'user' as const, label: 'ana', usuario_id: 1, role: 'self' as const },
  { id: 'user:2', kind: 'user' as const, label: 'juan', usuario_id: 2, role: 'referred' as const },
]

describe('ReferralGraph edges', () => {
  it('draws referral edges as arrows pointing from referrer to referred', () => {
    const { container } = render(
      <ReferralGraph
        data={{ nodes, edges: [{ from: 'user:1', to: 'user:2', kind: 'referral' }] }}
        lang="en"
      />,
    )
    const edge = container.querySelector('[data-testid="referral-graph-edge"]') as SVGLineElement
    expect(edge).not.toBeNull()
    expect(edge.getAttribute('data-from')).toBe('user:1')
    expect(edge.getAttribute('data-to')).toBe('user:2')
    const markerEnd = edge.getAttribute('marker-end') || ''
    expect(markerEnd).toMatch(/^url\(#.+\)$/)
    const markerId = markerEnd.slice(5, -1)
    const marker = container.querySelector(`marker[id="${markerId}"]`)
    expect(marker).not.toBeNull()
    expect(marker?.querySelector('path')).not.toBeNull()
  })

  it('offsets reciprocal edges so both arrows are distinguishable', () => {
    const { container } = render(
      <ReferralGraph
        data={{
          nodes,
          edges: [
            { from: 'user:1', to: 'user:2', kind: 'referral' },
            { from: 'user:2', to: 'user:1', kind: 'referral' },
          ],
        }}
        lang="en"
      />,
    )
    const edges = Array.from(container.querySelectorAll('[data-testid="referral-graph-edge"]')) as SVGLineElement[]
    expect(edges).toHaveLength(2)
    const mid = (edge: SVGLineElement) => [
      (Number(edge.getAttribute('x1')) + Number(edge.getAttribute('x2'))) / 2,
      (Number(edge.getAttribute('y1')) + Number(edge.getAttribute('y2'))) / 2,
    ]
    const [mx0, my0] = mid(edges[0])
    const [mx1, my1] = mid(edges[1])
    expect(Math.hypot(mx0 - mx1, my0 - my1)).toBeGreaterThan(1)
  })

  it('drags from a node to another and reports the pair to onConnect', async () => {
    const onConnect = vi.fn()
    const { container } = render(
      <ReferralGraph
        data={{ nodes, edges: [] }}
        lang="en"
        onConnect={onConnect}
      />,
    )
    const source = container.querySelector('[data-node-id="user:1"]')!
    const target = container.querySelector('[data-node-id="user:2"]')!

    await act(async () => {
      fireEvent.pointerDown(source, { button: 0, clientX: 10, clientY: 10 })
    })
    expect(container.querySelector('[data-testid="referral-graph-drag-arrow"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="referral-graph-drag-hint"]')).not.toBeNull()

    await act(async () => {
      fireEvent.pointerMove(window, { clientX: 60, clientY: 60 })
      fireEvent.pointerUp(target, { clientX: 60, clientY: 60 })
    })
    expect(onConnect).toHaveBeenCalledTimes(1)
    expect(onConnect).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user:1' }),
      expect.objectContaining({ id: 'user:2' }),
    )
    expect(container.querySelector('[data-testid="referral-graph-drag-arrow"]')).toBeNull()
  })

  it('colors admin nodes by verification and hides the Oikos legend', () => {
    const { container } = render(
      <ReferralGraph
        data={{
          nodes: [
            { ...nodes[0], verified: true, profilescore: 80 },
            { ...nodes[1], verified: false, profilescore: 20 },
          ],
          edges: [],
        }}
        lang="es"
        colorBy="verified"
      />,
    )
    const circle1 = container.querySelector('[data-node-id="user:1"] circle')!
    const circle2 = container.querySelector('[data-node-id="user:2"] circle')!
    expect(circle1.getAttribute('fill')).toBe('#16a34a')
    expect(circle2.getAttribute('fill')).toBe('#9ca3af')
    expect(screen.getByText('Verificado (puntaje de perfil > 50)')).toBeInTheDocument()
    expect(screen.getByText('No verificado (puntaje de perfil ≤ 50)')).toBeInTheDocument()
    expect(screen.queryByText('Orar')).not.toBeInTheDocument()
    expect(screen.queryByText('Familia')).not.toBeInTheDocument()
  })
})
