'use client'

import React, { useMemo, useState } from 'react'

export interface GraphNodeLike {
  id: string
  kind: 'user' | 'contact'
  label: string
  usuario_id?: number
  contact_id?: number
  owner_usuario_id?: number
  role?: string
  depth?: number
  categoria?: string | null
  etapa?: string | null
  notas?: string | null
  labels?: Array<{ owner_usuario_id?: number; categoria?: string | null; etapa?: string | null; notas?: string | null }>
}

export interface GraphEdgeLike {
  from: string
  to: string
  kind: string
}

export interface ReferralGraphLike {
  self?: { id: number; nusuario: string }
  nodes: GraphNodeLike[]
  edges: GraphEdgeLike[]
  truncated?: boolean
}

interface Props {
  data: ReferralGraphLike
  lang: string
  readOnly?: boolean
  selectedId?: string | null
  onNodeClick?: (node: GraphNodeLike) => void
  testId?: string
  nodeTestId?: string
}

const STAGE_COLORS: Record<string, string> = {
  pray: '#0284c7',
  care: '#16a34a',
  share: '#d97706',
  disciple: '#7c3aed',
}

const CATEGORY_COLORS: Record<string, string> = {
  family: '#db2777',
  friends: '#0891b2',
  work: '#4f46e5',
  school: '#65a30d',
  neighbors: '#b45309',
}

const STAGE_LABELS: Record<string, { en: string; es: string }> = {
  pray: { en: 'Pray', es: 'Orar' },
  care: { en: 'Care', es: 'Cuidar' },
  share: { en: 'Share', es: 'Compartir' },
  disciple: { en: 'Disciple', es: 'Discipular' },
}

const CATEGORY_LABELS: Record<string, { en: string; es: string }> = {
  family: { en: 'Family', es: 'Familia' },
  friends: { en: 'Friends', es: 'Amigos' },
  work: { en: 'Work', es: 'Trabajo' },
  school: { en: 'School', es: 'Colegio' },
  neighbors: { en: 'Neighbors', es: 'Vecinos' },
}

function nodeStage(node: GraphNodeLike): string | null | undefined {
  if (node.etapa) return node.etapa
  return node.labels?.[0]?.etapa
}

function nodeCategory(node: GraphNodeLike): string | null | undefined {
  if (node.categoria) return node.categoria
  return node.labels?.[0]?.categoria
}

function nodeColor(node: GraphNodeLike): string {
  const stage = nodeStage(node)
  if (stage && STAGE_COLORS[stage]) return STAGE_COLORS[stage]
  const cat = nodeCategory(node)
  if (cat && CATEGORY_COLORS[cat]) return CATEGORY_COLORS[cat]
  if (node.role === 'self') return '#1d4ed8'
  if (node.role === 'referrer') return '#374151'
  if (node.kind === 'contact') return '#9ca3af'
  return '#059669'
}

function layoutNodes(nodes: GraphNodeLike[], edges: GraphEdgeLike[]) {
  const byId = new Map<string, GraphNodeLike>()
  for (const n of nodes) byId.set(n.id, n)

  // Oikos Map: si hay un nodo central (el usuario), sus asociados se reparten
  // en anillos concéntricos alrededor de él.
  const center = nodes.find(n => n.role === 'self') || (nodes.length === 1 ? nodes[0] : null)
  if (center) {
    const adj = new Map<string, string[]>()
    for (const n of nodes) adj.set(n.id, [])
    for (const e of edges) {
      if (!byId.has(e.from) || !byId.has(e.to)) continue
      adj.get(e.from)!.push(e.to)
      adj.get(e.to)!.push(e.from)
    }
    const level = new Map<string, number>([[center.id, 0]])
    const order = [center.id]
    const queue = [center.id]
    let head = 0
    while (head < queue.length) {
      const id = queue[head++]
      const lv = level.get(id) || 0
      for (const nb of adj.get(id) || []) {
        if (level.has(nb)) continue
        level.set(nb, lv + 1)
        queue.push(nb)
        order.push(nb)
      }
    }
    let maxLevel = Math.max(0, ...Array.from(level.values()))
    const rest = nodes.filter(n => !level.has(n.id)).sort((a, b) => a.label.localeCompare(b.label))
    for (const n of rest) {
      level.set(n.id, maxLevel + 1)
      order.push(n.id)
    }
    const rings = new Map<number, string[]>()
    for (const id of order) {
      const lv = level.get(id) || 0
      if (!rings.has(lv)) rings.set(lv, [])
      rings.get(lv)!.push(id)
    }
    const sortedLevels = Array.from(rings.keys()).sort((a, b) => a - b).filter(lv => lv > 0)
    let prevRadius = 0
    const radiusByLevel = new Map<number, number>()
    for (const lv of sortedLevels) {
      const count = rings.get(lv)!.length
      const minRadius = Math.max(prevRadius + 120, 150, (count * 54) / (2 * Math.PI))
      radiusByLevel.set(lv, minRadius)
      prevRadius = minRadius
    }
    const maxRadius = Math.max(150, prevRadius)
    const cx = maxRadius + 140
    const cy = maxRadius + 140
    const width = Math.max(520, 2 * cx)
    const height = Math.max(420, 2 * cy)
    const positions = new Map<string, { x: number; y: number }>()
    positions.set(center.id, { x: cx, y: cy })
    for (const lv of sortedLevels) {
      const ids = rings.get(lv)!.slice().sort((a, b) => {
        if (lv === 1) {
          const rank = (id: string) => {
            const n = byId.get(id)
            return n?.role === 'referrer' ? 0 : n?.kind === 'contact' ? 2 : 1
          }
          return rank(a) - rank(b) || (byId.get(a)?.label || '').localeCompare(byId.get(b)?.label || '')
        }
        return (byId.get(a)?.label || '').localeCompare(byId.get(b)?.label || '')
      })
      const radius = radiusByLevel.get(lv) || 150
      ids.forEach((id, i) => {
        const angle = -Math.PI / 2 + (2 * Math.PI * i) / ids.length
        positions.set(id, { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) })
      })
    }
    return { positions, width, height }
  }

  const children = new Map<string, string[]>()
  const indegree = new Map<string, number>()
  for (const n of nodes) {
    children.set(n.id, [])
    indegree.set(n.id, 0)
  }
  for (const e of edges) {
    if (!byId.has(e.from) || !byId.has(e.to)) continue
    children.get(e.from)!.push(e.to)
    indegree.set(e.to, (indegree.get(e.to) || 0) + 1)
  }

  const level = new Map<string, number>()
  const order: string[] = []
  const roots = nodes
    .filter(n => (indegree.get(n.id) || 0) === 0)
    .sort((a, b) => {
      const rank = (x: GraphNodeLike) => x.role === 'referrer' ? 0 : x.role === 'self' ? 1 : x.kind === 'contact' ? 3 : 2
      return rank(a) - rank(b) || a.label.localeCompare(b.label)
    })
  const queue: string[] = []
  for (const r of roots) {
    level.set(r.id, 0)
    queue.push(r.id)
  }
  let head = 0
  while (head < queue.length) {
    const id = queue[head++]
    const lv = level.get(id) || 0
    for (const ch of children.get(id) || []) {
      if (level.has(ch)) continue
      level.set(ch, lv + 1)
      queue.push(ch)
    }
  }
  // Cualquier nodo en un ciclo queda en el nivel 0 para no perderlo.
  const rest = nodes
    .filter(n => !level.has(n.id))
    .sort((a, b) => a.label.localeCompare(b.label))
  for (const n of rest) {
    level.set(n.id, 0)
    order.push(n.id)
  }
  order.push(...queue)

  const rows = new Map<number, string[]>()
  for (const id of order) {
    const lv = level.get(id) || 0
    if (!rows.has(lv)) rows.set(lv, [])
    rows.get(lv)!.push(id)
  }
  const maxPerRow = Math.max(1, ...Array.from(rows.values()).map(r => r.length))
  const maxLevel = Math.max(0, ...Array.from(rows.keys()))
  const width = Math.max(860, maxPerRow * 140 + 160)
  const height = Math.max(460, (maxLevel + 1) * 100 + 120)
  const pos = new Map<string, { x: number; y: number }>()
  for (const [lv, ids] of rows.entries()) {
    const y = 70 + lv * 100
    const startX = (width - (ids.length - 1) * 140) / 2
    ids.forEach((id, i) => pos.set(id, { x: startX + i * 140, y }))
  }
  return { positions: pos, width, height }
}

export function ReferralGraph({
  data,
  lang,
  readOnly = false,
  selectedId = null,
  onNodeClick,
  testId = 'referral-graph',
  nodeTestId = 'referral-graph-node',
}: Props) {
  const nodes = data.nodes || []
  const edges = data.edges || []
  const { positions, width, height } = useMemo(() => layoutNodes(nodes, edges), [nodes, edges])
  const [zoom, setZoom] = useState(1)
  const isEs = lang === 'es'
  const changeZoom = (delta: number) => {
    setZoom(z => Math.min(3, Math.max(0.5, Math.round((z + delta) * 100) / 100)))
  }

  return (
    <div data-testid={testId} className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="referral-graph-controls">
        <button
          type="button"
          data-testid="referral-graph-zoom-out"
          onClick={() => changeZoom(-0.25)}
          className="border rounded px-2 py-0.5"
          aria-label={isEs ? 'Alejar' : 'Zoom out'}
        >−</button>
        <span data-testid="referral-graph-zoom-level" className="w-10 text-center">{Math.round(zoom * 100)}%</span>
        <button
          type="button"
          data-testid="referral-graph-zoom-in"
          onClick={() => changeZoom(0.25)}
          className="border rounded px-2 py-0.5"
          aria-label={isEs ? 'Acercar' : 'Zoom in'}
        >+</button>
        <button
          type="button"
          data-testid="referral-graph-zoom-reset"
          onClick={() => setZoom(1)}
          className="border rounded px-2 py-0.5"
        >{isEs ? 'Restablecer' : 'Reset'}</button>
        <span className="text-gray-500">
          {isEs ? 'Acerca para ver el detalle; desplázate con las barras.' : 'Zoom in for detail; scroll with the scrollbars.'}
        </span>
      </div>
      <div className="border rounded-lg bg-white overflow-auto" style={{ maxHeight: 620 }}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          style={{ display: 'block', width: width * zoom, minWidth: '100%', height: height * zoom }}
          role="img"
          aria-label={isEs ? 'Mapa Oikos de referidos' : 'Oikos Map of referrals'}
        >
          {edges.map((e, i) => {
            const a = positions.get(e.from)
            const b = positions.get(e.to)
            if (!a || !b) return null
            return (
              <line
                key={`${e.from}-${e.to}-${i}`}
                x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                stroke={e.kind === 'contact' ? '#cbd5e1' : '#94a3b8'}
                strokeWidth={e.kind === 'contact' ? 1.5 : 2}
                strokeDasharray={e.kind === 'contact' ? '4 4' : undefined}
              />
            )
          })}
          {nodes.map(node => {
            const p = positions.get(node.id)
            if (!p) return null
            const selected = selectedId === node.id
            const label = node.label.length > 18 ? `${node.label.slice(0, 17)}…` : node.label
            const stage = nodeStage(node)
            const category = nodeCategory(node)
            return (
              <g
                key={node.id}
                transform={`translate(${p.x},${p.y})`}
                data-testid={nodeTestId}
                data-node-id={node.id}
                onClick={() => !readOnly || onNodeClick ? onNodeClick?.(node) : undefined}
                style={{ cursor: onNodeClick ? 'pointer' : 'default' }}
              >
                <circle
                  r={22}
                  fill={nodeColor(node)}
                  stroke={selected ? '#111827' : '#ffffff'}
                  strokeWidth={selected ? 3 : 2}
                />
                <text y={38} textAnchor="middle" fontSize={11} fill="#111827">
                  {label}
                </text>
                {stage && (
                  <text y={-28} textAnchor="middle" fontSize={9} fill="#475569">
                    {STAGE_LABELS[stage]?.[isEs ? 'es' : 'en'] || stage}
                  </text>
                )}
                <title>
                  {node.label}{stage ? ` — ${STAGE_LABELS[stage]?.[isEs ? 'es' : 'en'] || stage}` : ''}
                  {category ? ` (${CATEGORY_LABELS[category]?.[isEs ? 'es' : 'en'] || category})` : ''}
                </title>
              </g>
            )
          })}
        </svg>
      </div>
      <p className="text-xs text-gray-500" data-testid="referral-graph-scroll-hint">
        {isEs ? 'Usa las barras de desplazamiento para recorrer el mapa.' : 'Use the scrollbars to move around the map.'}
      </p>
      {data.truncated && (
        <p className="text-xs text-amber-700">
          {isEs ? 'Grafo truncado: usa un filtro para ver menos usuarios.' : 'Graph truncated: use a filter to see fewer users.'}
        </p>
      )}
      <div className="flex flex-wrap gap-3 text-xs text-gray-600" aria-label={isEs ? 'Leyenda' : 'Legend'}>
        {Object.entries(STAGE_LABELS).map(([key, labels]) => (
          <span key={key} className="inline-flex items-center gap-1">
            <span className="inline-block w-3 h-3 rounded-full" style={{ backgroundColor: STAGE_COLORS[key] }} />
            {labels[isEs ? 'es' : 'en']}
          </span>
        ))}
        {Object.entries(CATEGORY_LABELS).map(([key, labels]) => (
          <span key={key} className="inline-flex items-center gap-1">
            <span className="inline-block w-3 h-3 rounded-sm" style={{ backgroundColor: CATEGORY_COLORS[key] }} />
            {labels[isEs ? 'es' : 'en']}
          </span>
        ))}
      </div>
    </div>
  )
}

export { STAGE_LABELS, CATEGORY_LABELS }
