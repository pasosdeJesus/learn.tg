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

  it('shades admin nodes from gray (score 0) to vivid green (score 100) and hides the Oikos legend', () => {
    const { container } = render(
      <ReferralGraph
        data={{
          nodes: [
            { ...nodes[0], profilescore: 0 },
            { ...nodes[1], profilescore: 100 },
            { id: 'user:3', kind: 'user', label: 'maria', usuario_id: 3, profilescore: 50 },
          ],
          edges: [],
        }}
        lang="es"
        colorBy="verified"
      />,
    )
    const circle0 = container.querySelector('[data-node-id="user:1"] circle')!
    const circle100 = container.querySelector('[data-node-id="user:2"] circle')!
    const circle50 = container.querySelector('[data-node-id="user:3"] circle')!
    expect(circle0.getAttribute('fill')).toBe('rgb(156, 163, 175)')
    expect(circle100.getAttribute('fill')).toBe('rgb(22, 163, 74)')
    expect(circle50.getAttribute('fill')).not.toBe(circle0.getAttribute('fill'))
    expect(circle50.getAttribute('fill')).not.toBe(circle100.getAttribute('fill'))
    expect(screen.getByTestId('referral-graph-profile-gradient')).toBeInTheDocument()
    expect(screen.getByText('Puntaje de perfil (≥ 50 verificado)')).toBeInTheDocument()
    expect(screen.queryByText('Orar')).not.toBeInTheDocument()
    expect(screen.queryByText('Familia')).not.toBeInTheDocument()
  })

  it('lays out a second connected referrer branch outward from its own node', () => {
    const data = {
      nodes: [
        { id: 'user:1', kind: 'user' as const, label: 'root', usuario_id: 1, role: 'self' },
        { id: 'user:2', kind: 'user' as const, label: 'b', usuario_id: 2, role: 'referred' },
        { id: 'user:3', kind: 'user' as const, label: 'c', usuario_id: 3, role: 'referred' },
        { id: 'user:4', kind: 'user' as const, label: 'd', usuario_id: 4, role: 'referred' },
      ],
      edges: [
        { from: 'user:1', to: 'user:2', kind: 'referral' },
        { from: 'user:2', to: 'user:3', kind: 'referral' },
        { from: 'user:1', to: 'user:4', kind: 'referral' },
      ],
    }
    const { container } = render(<ReferralGraph data={data} lang="en" />)
    const position = (id: string) => {
      const g = container.querySelector(`[data-node-id="${id}"]`)!
      const match = /translate\(([-\d.]+),([-\d.]+)\)/.exec(g.getAttribute('transform') || '')
      return { x: Number(match?.[1]), y: Number(match?.[2]) }
    }
    const root = position('user:1')
    const b = position('user:2')
    const c = position('user:3')
    const d = position('user:4')
    // b and its referred c share a radial branch (same x, increasing distance);
    // d (the other child of root) is on the opposite side.
    expect(b.y).toBeLessThan(root.y)
    expect(c.y).toBeLessThan(b.y)
    expect(Math.abs(b.x - c.x)).toBeLessThan(1)
    expect(d.y).toBeGreaterThan(root.y)
  })
})
