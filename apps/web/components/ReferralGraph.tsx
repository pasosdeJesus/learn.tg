'use client'

import React, { useId, useEffect, useMemo, useRef, useState } from 'react'

export interface GraphNodeLike {
  id: string
  kind: 'user' | 'contact'
  label: string
  usuario_id?: number
  contact_id?: number
  owner_usuario_id?: number
  role?: string
  depth?: number
  alias?: string | null
  username?: string | null
  categoria?: string | null
  etapa?: string | null
  notas?: string | null
  verified?: boolean
  profilescore?: number | null
  nombre?: string | null
  whatsapp?: string | null
  religion_nombre?: string | null
  religion_name_english?: string | null
  labels?: Array<{ owner_usuario_id?: number; alias?: string | null; categoria?: string | null; etapa?: string | null; notas?: string | null }>
}

export interface GraphEdgeLike {
  id?: number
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
  onConnect?: (from: GraphNodeLike, to: GraphNodeLike) => void
  colorBy?: 'oikos' | 'verified'
  testId?: string
  nodeTestId?: string
}

interface DragState {
  from: GraphNodeLike
  x: number
  y: number
  targetId: string | null
}

function clientToSvg(svg: SVGSVGElement | null, clientX: number, clientY: number) {
  if (!svg) return { x: clientX, y: clientY }
  const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null
  if (ctm && typeof ctm.inverse === 'function' && typeof DOMPoint !== 'undefined') {
    const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse())
    return { x: p.x, y: p.y }
  }
  const rect = typeof svg.getBoundingClientRect === 'function' ? svg.getBoundingClientRect() : null
  const vb = svg.viewBox?.baseVal
  if (rect && vb && rect.width > 0 && rect.height > 0) {
    return {
      x: vb.x + ((clientX - rect.left) / rect.width) * vb.width,
      y: vb.y + ((clientY - rect.top) / rect.height) * vb.height,
    }
  }
  return { x: clientX, y: clientY }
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

function profileScoreColor(profilescore: number | null | undefined): string {
  const score = Number(profilescore ?? 0)
  const t = Math.min(100, Math.max(0, Number.isFinite(score) ? score : 0)) / 100
  const gray = [156, 163, 175]
  const green = [22, 163, 74]
  const rgb = gray.map((value, i) => Math.round(value + (green[i] - value) * t))
  return `rgb(${rgb.join(', ')})`
}

function nodeColor(node: GraphNodeLike, colorBy: 'oikos' | 'verified' = 'oikos'): string {
  if (colorBy === 'verified') {
    if (node.kind === 'contact') return '#9ca3af'
    return profileScoreColor(node.profilescore)
  }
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

  // Oikos Map: cada componente se dibuja en anillos concéntricos alrededor de
  // su nodo central (el usuario si está, o el de mayor grado), pero cada rama
  // ocupa su propio sector angular según sus hojas: los referidos de un
  // referido se despliegan alrededor de su rama y no alrededor del centro.
  // Los usuarios aislados van en una rejilla compacta.
  if (nodes.length <= 2000) {
    const adj = new Map<string, string[]>()
    for (const n of nodes) adj.set(n.id, [])
    for (const e of edges) {
      if (!byId.has(e.from) || !byId.has(e.to)) continue
      adj.get(e.from)!.push(e.to)
      adj.get(e.to)!.push(e.from)
    }
    const visited = new Set<string>()
    const components: string[][] = []
    for (const n of nodes) {
      if (visited.has(n.id)) continue
      const comp: string[] = []
      const queue = [n.id]
      visited.add(n.id)
      let head = 0
      while (head < queue.length) {
        const id = queue[head++]
        comp.push(id)
        for (const nb of adj.get(id) || []) {
          if (visited.has(nb)) continue
          visited.add(nb)
          queue.push(nb)
        }
      }
      components.push(comp)
    }
    const groups = components.filter(c => c.length > 1).sort((a, b) => b.length - a.length)
    const singles = components.filter(c => c.length === 1).map(c => c[0])
      .sort((a, b) => (byId.get(a)?.label || '').localeCompare(byId.get(b)?.label || ''))
    const layoutComponent = (comp: string[]) => {
      const centerId = comp.find(id => byId.get(id)?.role === 'self')
        || comp.slice().sort((a, b) => (adj.get(b)?.length || 0) - (adj.get(a)?.length || 0))[0]
      const rank = (id: string) => {
        const n = byId.get(id)
        return n?.role === 'referrer' ? 0 : n?.kind === 'contact' ? 2 : 1
      }
      const sortIds = (ids: string[]) => ids.slice().sort((a, b) =>
        rank(a) - rank(b) || (byId.get(a)?.label || '').localeCompare(byId.get(b)?.label || ''))

      // Árbol de expansión BFS desde el centro (los ciclos quedan como aristas
      // no-árbol, pero ningún nodo se pierde).
      const level = new Map<string, number>([[centerId, 0]])
      const childrenOf = new Map<string, string[]>()
      for (const id of comp) childrenOf.set(id, [])
      const queue = [centerId]
      let head = 0
      while (head < queue.length) {
        const id = queue[head++]
        const lv = level.get(id) || 0
        const neighbors = sortIds(Array.from(new Set(adj.get(id) || [])).filter(nb => byId.has(nb)))
        for (const nb of neighbors) {
          if (level.has(nb)) continue
          level.set(nb, lv + 1)
          childrenOf.get(id)!.push(nb)
          queue.push(nb)
        }
      }

      const rings = new Map<number, string[]>()
      for (const id of comp) {
        const lv = level.get(id) || 0
        if (lv === 0) continue
        if (!rings.has(lv)) rings.set(lv, [])
        rings.get(lv)!.push(id)
      }
      const sortedLevels = Array.from(rings.keys()).sort((a, b) => a - b)
      let prevRadius = 0
      const radiusByLevel = new Map<number, number>()
      for (const lv of sortedLevels) {
        const count = rings.get(lv)!.length
        const minRadius = Math.max(prevRadius + 120, 150, (count * 54) / (2 * Math.PI))
        radiusByLevel.set(lv, minRadius)
        prevRadius = minRadius
      }
      const maxRadius = Math.max(150, prevRadius)
      const cx = maxRadius + 60
      const cy = maxRadius + 60

      // Cada subárbol recibe un sector angular proporcional a sus hojas; el
      // nodo se ubica en el punto medio de su sector y a la distancia de su nivel.
      const leafCount = new Map<string, number>()
      const byDepthDesc = comp.slice().sort((a, b) =>
        (level.get(b) || 0) - (level.get(a) || 0)
        || (byId.get(a)?.label || '').localeCompare(byId.get(b)?.label || ''))
      for (const id of byDepthDesc) {
        const kids = childrenOf.get(id) || []
        leafCount.set(id, kids.length === 0
          ? 1
          : kids.reduce((sum, kid) => sum + (leafCount.get(kid) || 1), 0))
      }
      const totalLeaves = leafCount.get(centerId) || 1
      const angleOf = new Map<string, number>()
      let leafIndex = 0
      const assignAngles = (id: string): { min: number; max: number } => {
        const kids = childrenOf.get(id) || []
        if (kids.length === 0) {
          const angle = totalLeaves === 1
            ? -Math.PI / 2
            : -Math.PI / 2 + (2 * Math.PI * leafIndex) / totalLeaves
          leafIndex++
          angleOf.set(id, angle)
          return { min: angle, max: angle }
        }
        let min = Infinity
        let max = -Infinity
        for (const kid of kids) {
          const range = assignAngles(kid)
          if (range.min < min) min = range.min
          if (range.max > max) max = range.max
        }
        angleOf.set(id, (min + max) / 2)
        return { min, max }
      }
      assignAngles(centerId)

      const positions = new Map<string, { x: number; y: number }>()
      positions.set(centerId, { x: cx, y: cy })
      for (const id of comp) {
        if (id === centerId) continue
        const lv = level.get(id) || 1
        const radius = radiusByLevel.get(lv) || 150
        const angle = angleOf.get(id) ?? -Math.PI / 2
        positions.set(id, { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) })
      }
      return { positions, width: 2 * cx, height: 2 * cy }
    }
    const positions = new Map<string, { x: number; y: number }>()
    const PACK_WIDTH = 1600
    const GAP = 40
    let x = GAP
    let y = GAP
    let rowHeight = 0
    let maxWidth = 0
    let maxHeight = 0
    for (const comp of groups) {
      const l = layoutComponent(comp)
      if (x > GAP && x + l.width > PACK_WIDTH) {
        x = GAP
        y += rowHeight + GAP
        rowHeight = 0
      }
      for (const [id, p] of l.positions.entries()) {
        positions.set(id, { x: x + p.x, y: y + p.y })
      }
      x += l.width + GAP
      rowHeight = Math.max(rowHeight, l.height)
      maxWidth = Math.max(maxWidth, x)
      maxHeight = Math.max(maxHeight, y + rowHeight)
    }
    if (singles.length > 0) {
      y = groups.length > 0 ? y + rowHeight + GAP : GAP
      const COLS = 20
      const DX = 96
      const DY = 68
      singles.forEach((id, i) => {
        positions.set(id, { x: GAP + 30 + (i % COLS) * DX, y: y + 30 + Math.floor(i / COLS) * DY })
      })
      const rows = Math.ceil(singles.length / COLS)
      maxWidth = Math.max(maxWidth, GAP + 30 + Math.min(singles.length, COLS) * DX)
      maxHeight = Math.max(maxHeight, y + 30 + rows * DY)
    }
    return {
      positions,
      width: Math.max(520, maxWidth + GAP),
      height: Math.max(420, maxHeight + GAP),
    }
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
  onConnect,
  colorBy = 'oikos',
  testId = 'referral-graph',
  nodeTestId = 'referral-graph-node',
}: Props) {
  const nodes = data.nodes || []
  const edges = data.edges || []
  const { positions, width, height } = useMemo(() => layoutNodes(nodes, edges), [nodes, edges])
  const [zoom, setZoom] = useState(1)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const [drag, setDrag] = useState<DragState | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const suppressClickRef = useRef(false)
  const markerBase = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const referralMarkerId = `${markerBase}-referral-arrow`
  const contactMarkerId = `${markerBase}-contact-arrow`
  const oikosMarkerId = `${markerBase}-oikos-arrow`
  const dragMarkerId = `${markerBase}-drag-arrow`
  const isEs = lang === 'es'
  const changeZoom = (delta: number) => {
    setZoom(z => Math.min(3, Math.max(0.5, Math.round((z + delta) * 100) / 100)))
  }

  const updateDrag = (next: DragState | null) => {
    dragRef.current = next
    setDrag(next)
  }

  function nodeIdFromTarget(target: EventTarget | null): string | null {
    const el = target as Element | null
    const g = el?.closest?.('[data-node-id]') as Element | null
    return g?.getAttribute('data-node-id') || null
  }

  function startConnect(event: React.PointerEvent, node: GraphNodeLike) {
    if (!onConnect || node.kind !== 'user') return
    if (event.button !== undefined && event.button !== 0) return
    const p = clientToSvg(svgRef.current, event.clientX, event.clientY)
    updateDrag({ from: node, x: p.x, y: p.y, targetId: null })
  }

  useEffect(() => {
    if (!drag || !onConnect) return
    const onMove = (event: PointerEvent) => {
      const current = dragRef.current
      if (!current) return
      const p = clientToSvg(svgRef.current, event.clientX, event.clientY)
      updateDrag({ ...current, x: p.x, y: p.y, targetId: nodeIdFromTarget(event.target) })
    }
    const onUp = (event: PointerEvent) => {
      const current = dragRef.current
      updateDrag(null)
      if (!current) return
      const targetId = nodeIdFromTarget(event.target)
      if (!targetId || targetId === current.from.id) return
      const target = nodes.find(n => n.id === targetId)
      if (!target || target.kind !== 'user') return
      suppressClickRef.current = true
      setTimeout(() => { suppressClickRef.current = false }, 0)
      onConnect(current.from, target)
    }
    const onCancel = () => updateDrag(null)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
    }
  }, [drag !== null, onConnect, nodes])

  const dragFromPos = drag ? positions.get(drag.from.id) : null
  const dragTargetNode = drag?.targetId ? nodes.find(n => n.id === drag.targetId) : null
  const dragEndPos = dragTargetNode
    ? positions.get(dragTargetNode.id)
    : (drag ? { x: drag.x, y: drag.y } : null)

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
        {onConnect && (
          <span className="text-blue-600" data-testid="referral-graph-drag-hint">
            {isEs
              ? 'Arrastra de un nodo a otro para crear la relación (el primero refiere al segundo).'
              : 'Drag from one node to another to add who refers to whom (the first refers to the second).'}
          </span>
        )}
      </div>
      <div className="border rounded-lg bg-white overflow-auto" style={{ maxHeight: 620 }}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${width} ${height}`}
          style={{ display: 'block', width: width * zoom, minWidth: '100%', height: height * zoom }}
          role="img"
          aria-label={isEs ? 'Mapa Oikos de referidos' : 'Oikos Map of referrals'}
        >
          <defs>
            <marker
              id={referralMarkerId}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="10"
              markerHeight="10"
              markerUnits="userSpaceOnUse"
              orient="auto"
            >
              <path d="M 0 0 L 10 5 L 0 10 z" fill="#94a3b8" />
            </marker>
            <marker
              id={contactMarkerId}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="10"
              markerHeight="10"
              markerUnits="userSpaceOnUse"
              orient="auto"
            >
              <path d="M 0 0 L 10 5 L 0 10 z" fill="#cbd5e1" />
            </marker>
            <marker
              id={oikosMarkerId}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="10"
              markerHeight="10"
              markerUnits="userSpaceOnUse"
              orient="auto"
            >
              <path d="M 0 0 L 10 5 L 0 10 z" fill="#7c3aed" />
            </marker>
            <marker
              id={dragMarkerId}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="10"
              markerHeight="10"
              markerUnits="userSpaceOnUse"
              orient="auto"
            >
              <path d="M 0 0 L 10 5 L 0 10 z" fill="#2563eb" />
            </marker>
          </defs>
          {edges.map((e, i) => {
            const a = positions.get(e.from)
            const b = positions.get(e.to)
            if (!a || !b) return null
            const dx = b.x - a.x
            const dy = b.y - a.y
            const len = Math.hypot(dx, dy) || 1
            const ux = dx / len
            const uy = dy / len
            const reverse = edges.some(other => other.from === e.to && other.to === e.from)
            // En relaciones recíprocas separa las dos flechas para distinguirlas.
            const offset = reverse ? 5 : 0
            const px = -uy * offset
            const py = ux * offset
            const NODE_R = 22
            const x1 = a.x + px + ux * (NODE_R + 2)
            const y1 = a.y + py + uy * (NODE_R + 2)
            const x2 = b.x + px - ux * (NODE_R + 4)
            const y2 = b.y + py - uy * (NODE_R + 4)
            const isContact = e.kind === 'contact'
            const isOikos = e.kind === 'oikos'
            return (
              <line
                key={`${e.from}-${e.to}-${i}`}
                x1={x1} y1={y1} x2={x2} y2={y2}
                stroke={isContact ? '#cbd5e1' : isOikos ? '#7c3aed' : '#94a3b8'}
                strokeWidth={isContact ? 1.5 : isOikos ? 1.75 : 2}
                strokeDasharray={isContact ? '4 4' : isOikos ? '6 3' : undefined}
                markerEnd={`url(#${isOikos ? oikosMarkerId : isContact ? contactMarkerId : referralMarkerId})`}
                data-testid="referral-graph-edge"
                data-from={e.from}
                data-to={e.to}
                data-kind={e.kind}
              />
            )
          })}
          {drag && dragFromPos && dragEndPos && (() => {
            const dx = dragEndPos.x - dragFromPos.x
            const dy = dragEndPos.y - dragFromPos.y
            const len = Math.hypot(dx, dy) || 1
            const ux = dx / len
            const uy = dy / len
            const NODE_R = 22
            return (
              <line
                data-testid="referral-graph-drag-arrow"
                x1={dragFromPos.x + ux * (NODE_R + 2)}
                y1={dragFromPos.y + uy * (NODE_R + 2)}
                x2={dragEndPos.x - ux * (NODE_R + 4)}
                y2={dragEndPos.y - uy * (NODE_R + 4)}
                stroke="#2563eb"
                strokeWidth={2}
                strokeDasharray="5 4"
                markerEnd={`url(#${dragMarkerId})`}
                pointerEvents="none"
              />
            )
          })()}
          {nodes.map(node => {
            const p = positions.get(node.id)
            if (!p) return null
            const selected = selectedId === node.id
            const isDragSource = drag?.from.id === node.id
            const isDragTarget = drag?.targetId === node.id
            const label = node.label.length > 18 ? `${node.label.slice(0, 17)}…` : node.label
            const stage = nodeStage(node)
            const category = nodeCategory(node)
            const verified = node.verified ?? Number(node.profilescore ?? 0) >= 50
            return (
              <g
                key={node.id}
                transform={`translate(${p.x},${p.y})`}
                data-testid={nodeTestId}
                data-node-id={node.id}
                onPointerDown={(event) => startConnect(event, node)}
                onClick={() => {
                  if (suppressClickRef.current) return
                  if (!readOnly || onNodeClick) onNodeClick?.(node)
                }}
                style={{
                  cursor: onConnect
                    ? (isDragSource ? 'grabbing' : 'grab')
                    : onNodeClick ? 'pointer' : 'default',
                }}
              >
                <circle
                  r={22}
                  fill={nodeColor(node, colorBy)}
                  stroke={selected ? '#111827' : isDragTarget ? '#2563eb' : isDragSource ? '#93c5fd' : '#ffffff'}
                  strokeWidth={selected || isDragTarget ? 3 : 2}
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
                  {colorBy === 'verified'
                    ? ` — ${verified ? (isEs ? 'Verificado' : 'Verified') : (isEs ? 'No verificado' : 'Unverified')}${node.profilescore != null ? ` (${isEs ? 'puntaje' : 'profile score'} ${node.profilescore})` : ''}`
                    : ''}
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
      <div className="flex flex-wrap gap-3 text-xs text-gray-600" aria-label={isEs ? 'Leyenda' : 'Legend'} data-testid="referral-graph-legend">
        {colorBy === 'verified' ? (
          <>
            <span className="inline-flex items-center gap-2">
              <span>0</span>
              <span
                className="inline-block h-3 w-28 rounded"
                style={{ background: 'linear-gradient(to right, rgb(156, 163, 175), rgb(22, 163, 74))' }}
                data-testid="referral-graph-profile-gradient"
              />
              <span>100</span>
            </span>
            <span className="inline-flex items-center gap-1">
              {isEs ? 'Puntaje de perfil (≥ 50 verificado)' : 'Profile score (≥ 50 verified)'}
            </span>
          </>
        ) : (
          <>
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
          </>
        )}
      </div>
    </div>
  )
}

export { STAGE_LABELS, CATEGORY_LABELS }
