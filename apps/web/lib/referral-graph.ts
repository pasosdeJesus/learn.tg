import { sql } from 'kysely'
import { courseStudentExistsSql } from './admin-students'

export const REFERRAL_STAGES = ['pray', 'care', 'share', 'disciple'] as const
export const REFERRAL_CATEGORIES = ['family', 'friends', 'work', 'school', 'neighbors'] as const

/** `religion.id` de Cristianismo en el catálogo `religion` (ver R-#324). */
export const CHRISTIAN_RELIGION_ID = 2

export function isChristianUser(user: any): boolean {
  return Number(user?.religion_id) === CHRISTIAN_RELIGION_ID
}

export type ReferralStage = (typeof REFERRAL_STAGES)[number]
export type ReferralCategory = (typeof REFERRAL_CATEGORIES)[number]

export interface ReferralGraphNode {
  id: string
  kind: 'user' | 'contact'
  label: string
  usuario_id?: number
  contact_id?: number
  owner_usuario_id?: number
  parent_contact_id?: number | null
  parent_usuario_id?: number | null
  role?: 'self' | 'referrer' | 'referred' | 'contact' | 'other' | 'oikos'
  depth?: number
  alias?: string | null
  username?: string | null
  profilescore?: number | null
  verified?: boolean
  nombre?: string | null
  whatsapp?: string | null
  religion_nombre?: string | null
  religion_name_english?: string | null
  categoria?: ReferralCategory | null
  etapa?: ReferralStage | null
  notas?: string | null
  labels?: Array<{
    owner_usuario_id?: number
    alias?: string | null
    categoria: ReferralCategory | null
    etapa: ReferralStage | null
    notas: string | null
  }>
}

export interface ReferralGraphEdge {
  id?: number
  from: string
  to: string
  kind: 'referral' | 'contact' | 'oikos'
}

export interface ReferralGraphLabel {
  owner_usuario_id?: number
  target_usuario_id: number
  alias: string | null
  categoria: ReferralCategory | null
  etapa: ReferralStage | null
  notas: string | null
}

export interface ReferralGraph {
  self?: { id: number; nusuario: string; nombre?: string | null }
  nodes: ReferralGraphNode[]
  edges: ReferralGraphEdge[]
  labels: ReferralGraphLabel[]
  truncated?: boolean
}

function isOneOf<T extends readonly string[]>(values: T, value: unknown): value is T[number] {
  return typeof value === 'string' && (values as readonly string[]).includes(value)
}

export function isReferralStage(value: unknown): value is ReferralStage {
  return isOneOf(REFERRAL_STAGES, value)
}

export function isReferralCategory(value: unknown): value is ReferralCategory {
  return isOneOf(REFERRAL_CATEGORIES, value)
}

function userNodeId(id: number): string {
  return `user:${id}`
}

function contactNodeId(id: number): string {
  return `contact:${id}`
}

const MAX_DEPTH = 10

/**
 * Grafo del usuario autenticado: él mismo, su referidor directo, sus referidos
 * (hasta 5 niveles, con protección de ciclos), sus personas externas y sus
 * etiquetas privadas.
 */
export async function buildUserGraph(db: any, userId: number, maxDepth = 5): Promise<ReferralGraph | null> {
  const self = await db
    .selectFrom('usuario as u')
    .select(['u.id', 'u.nusuario', 'u.nombre'])
    .where('u.id', '=', userId)
    .executeTakeFirst()
  if (!self) return null

  const nodes = new Map<string, ReferralGraphNode>()
  const edges: ReferralGraphEdge[] = []
  const labels: ReferralGraphLabel[] = []
  const selfId = userNodeId(Number(self.id))
  nodes.set(selfId, {
    id: selfId,
    kind: 'user',
    label: self.nusuario || `#${self.id}`,
    usuario_id: Number(self.id),
    role: 'self',
  })

  const referrer = await db
    .selectFrom('referralrelationship as rr')
    .innerJoin('usuario as u', 'u.id', 'rr.referrer_id')
    .select(['u.id', 'u.nusuario'])
    .where('rr.referred_id', '=', userId)
    .orderBy('rr.id', 'asc')
    .limit(1)
    .executeTakeFirst()
  if (referrer) {
    const rid = Number(referrer.id)
    const nodeId = userNodeId(rid)
    if (!nodes.has(nodeId)) {
      nodes.set(nodeId, {
        id: nodeId,
        kind: 'user',
        label: referrer.nusuario || `#${rid}`,
        usuario_id: rid,
        role: 'referrer',
      })
    }
    edges.push({ from: nodeId, to: selfId, kind: 'referral' })
  }

  const visited = new Set<number>([userId])
  let frontier: number[] = [userId]
  const depthLimit = Math.min(Math.max(maxDepth, 0), MAX_DEPTH)
  for (let depth = 1; depth <= depthLimit && frontier.length > 0; depth++) {
    const rows = await db
      .selectFrom('referralrelationship as rr')
      .innerJoin('usuario as u', 'u.id', 'rr.referred_id')
      .select(['rr.referrer_id', 'rr.referred_id', 'u.nusuario'])
      .where('rr.referrer_id', 'in', frontier)
      .orderBy('rr.id', 'asc')
      .execute()
    const next: number[] = []
    for (const row of rows) {
      const from = Number(row.referrer_id)
      const to = Number(row.referred_id)
      const fromId = userNodeId(from)
      const toId = userNodeId(to)
      if (!nodes.has(fromId)) {
        nodes.set(fromId, {
          id: fromId,
          kind: 'user',
          label: `#${from}`,
          usuario_id: from,
          role: from === userId ? 'self' : 'referred',
          depth: from === userId ? 0 : depth - 1,
        })
      }
      if (!nodes.has(toId)) {
        nodes.set(toId, {
          id: toId,
          kind: 'user',
          label: row.nusuario || `#${to}`,
          usuario_id: to,
          role: 'referred',
          depth,
        })
      }
      edges.push({ from: fromId, to: toId, kind: 'referral' })
      if (!visited.has(to)) {
        visited.add(to)
        next.push(to)
      }
    }
    frontier = next
  }

  const contacts = await db
    .selectFrom('referral_contact')
    .select(['id', 'nombre', 'categoria', 'etapa', 'notas', 'parent_contact_id', 'parent_usuario_id'])
    .where('owner_usuario_id', '=', userId)
    .orderBy('id', 'asc')
    .execute()
  for (const contact of contacts) {
    const cid = contactNodeId(Number(contact.id))
    const parentContactId = contact.parent_contact_id == null ? null : Number(contact.parent_contact_id)
    const parentUsuarioId = contact.parent_usuario_id == null ? null : Number(contact.parent_usuario_id)
    const node: ReferralGraphNode = {
      id: cid,
      kind: 'contact',
      label: contact.nombre,
      contact_id: Number(contact.id),
      owner_usuario_id: userId,
      parent_contact_id: parentContactId,
      parent_usuario_id: parentUsuarioId,
      role: 'contact',
      categoria: contact.categoria as ReferralCategory,
      etapa: contact.etapa as ReferralStage,
      notas: contact.notas,
    }
    nodes.set(cid, node)
    let parentId = selfId
    if (parentContactId != null) {
      const parentCid = contactNodeId(parentContactId)
      if (nodes.has(parentCid)) parentId = parentCid
    } else if (parentUsuarioId != null) {
      const parentUid = userNodeId(parentUsuarioId)
      if (nodes.has(parentUid)) parentId = parentUid
    }
    edges.push({ from: parentId, to: cid, kind: 'contact' })
  }

  const oikosRows = await db
    .selectFrom('referral_oikos_relationship as or')
    .innerJoin('usuario as uf', 'uf.id', 'or.from_usuario_id')
    .innerJoin('usuario as ut', 'ut.id', 'or.to_usuario_id')
    .select([
      'or.id', 'or.from_usuario_id', 'or.to_usuario_id',
      'uf.nusuario as from_nusuario', 'ut.nusuario as to_nusuario',
    ])
    .where('or.owner_usuario_id', '=', userId)
    .orderBy('or.id', 'asc')
    .execute()
  const existingEdges = new Set(edges.map(e => `${e.from}->${e.to}`))
  for (const row of oikosRows) {
    const from = Number(row.from_usuario_id)
    const to = Number(row.to_usuario_id)
    const fromId = userNodeId(from)
    const toId = userNodeId(to)
    if (!nodes.has(fromId)) {
      nodes.set(fromId, {
        id: fromId,
        kind: 'user',
        label: row.from_nusuario || `#${from}`,
        usuario_id: from,
        role: from === userId ? 'self' : 'oikos',
      })
    }
    if (!nodes.has(toId)) {
      nodes.set(toId, {
        id: toId,
        kind: 'user',
        label: row.to_nusuario || `#${to}`,
        usuario_id: to,
        role: to === userId ? 'self' : 'oikos',
      })
    }
    const key = `${fromId}->${toId}`
    if (!existingEdges.has(key)) {
      edges.push({
        ...(row.id != null ? { id: Number(row.id) } : {}),
        from: fromId, to: toId, kind: 'oikos',
      })
      existingEdges.add(key)
    }
  }

  const labelRows = await db
    .selectFrom('referral_node_label')
    .select(['target_usuario_id', 'alias', 'categoria', 'etapa', 'notas'])
    .where('owner_usuario_id', '=', userId)
    .execute()
  for (const row of labelRows) {
    const alias = typeof row.alias === 'string' && row.alias.trim() !== '' ? row.alias.trim() : null
    const label: ReferralGraphLabel = {
      target_usuario_id: Number(row.target_usuario_id),
      alias,
      categoria: row.categoria as ReferralCategory | null,
      etapa: row.etapa as ReferralStage | null,
      notas: row.notas,
    }
    labels.push(label)
    const nodeId = userNodeId(label.target_usuario_id)
    const node = nodes.get(nodeId)
    if (node) {
      if (alias) {
        node.label = alias
        node.alias = alias
      }
      node.labels = [...(node.labels || []), {
        alias: label.alias,
        categoria: label.categoria,
        etapa: label.etapa,
        notas: label.notas,
      }]
    }
  }

  return {
    self: { id: Number(self.id), nusuario: self.nusuario, nombre: self.nombre },
    nodes: Array.from(nodes.values()),
    edges,
    labels,
  }
}

/**
 * Mapa Oikos propio del admin: reutiliza `buildUserGraph` (self, referidor,
 * referidos, contactos, etiquetas y relaciones Oikos propias) y completa los
 * nodos de usuario con los datos que el admin ya puede ver en su panel.
 */
export async function buildAdminOikosGraph(db: any, userId: number): Promise<ReferralGraph | null> {
  const graph = await buildUserGraph(db, userId)
  if (!graph) return null
  const ids = graph.nodes
    .map(node => node.usuario_id)
    .filter((id): id is number => typeof id === 'number' && id > 0)
  if (ids.length > 0) {
    const rows = await db
      .selectFrom('usuario as u')
      .leftJoin('religion as r', 'r.id', 'u.religion_id')
      .select([
        'u.id', 'u.nombre', 'u.profilescore', 'u.whatsapp',
        'r.nombre as religion_nombre', 'r.name_english as religion_name_english',
      ])
      .where('u.id', 'in', ids)
      .execute()
    const byId = new Map<number, any>()
    for (const row of rows) byId.set(Number(row.id), row)
    for (const node of graph.nodes) {
      if (!node.usuario_id) continue
      const row = byId.get(node.usuario_id)
      if (!row) continue
      node.nombre = row.nombre ?? null
      node.profilescore = row.profilescore == null ? null : Number(row.profilescore)
      node.verified = Number(row.profilescore ?? 0) >= 50
      node.whatsapp = row.whatsapp ?? null
      node.religion_nombre = row.religion_nombre ?? null
      node.religion_name_english = row.religion_name_english ?? null
    }
  }
  return graph
}

export interface AdminGraphFilters {
  usuario_id?: number | null
  root_id?: number | null
  pais_id?: number | null
  religion_id?: number | null
  courseId?: number | null
  search?: string | null
  depth?: number | null
  limit?: number | null
}

/**
 * Grafo completo para el admin. Sin filtros devuelve todos los usuarios y sus
 * aristas de referido; con `usuario_id`/`root_id` devuelve solo el componente
 * de ese usuario (incluye referidor si es `usuario_id`).
 */
export async function buildAdminGraph(db: any, filters: AdminGraphFilters = {}): Promise<ReferralGraph> {
  const limit = Math.min(Math.max(filters.limit ?? 800, 1), 2000)
  const allUsers = await db
    .selectFrom('usuario as u')
    .leftJoin('religion as r', 'r.id', 'u.religion_id')
    .select([
      'u.id', 'u.nusuario', 'u.nombre', 'u.profilescore', 'u.whatsapp',
      'r.nombre as religion_nombre', 'r.name_english as religion_name_english',
    ])
    .orderBy('u.id', 'asc')
    .execute()
  const userById = new Map<number, any>()
  for (const u of allUsers) userById.set(Number(u.id), u)

  const allEdges = await db
    .selectFrom('referralrelationship as rr')
    .select(['rr.referrer_id', 'rr.referred_id'])
    .orderBy('rr.id', 'asc')
    .execute()
  const relations: Array<{ from: number; to: number }> = allEdges.map((r: any) => ({
    from: Number(r.referrer_id),
    to: Number(r.referred_id),
  }))

  const selected = new Set<number>()
  const targetUserId = filters.usuario_id ?? filters.root_id ?? null
  if (targetUserId != null) {
    selected.add(targetUserId)
    if (filters.usuario_id != null && !filters.root_id) {
      for (const r of relations) {
        if (r.to === targetUserId) selected.add(r.from)
      }
    }
    const visited = new Set<number>([targetUserId])
    let frontier = [targetUserId]
    const depthLimit = Math.min(Math.max(filters.depth ?? 5, 0), MAX_DEPTH)
    for (let depth = 1; depth <= depthLimit && frontier.length > 0; depth++) {
      const next: number[] = []
      for (const r of relations) {
        if (frontier.includes(r.from)) {
          selected.add(r.to)
          if (!visited.has(r.to)) {
            visited.add(r.to)
            next.push(r.to)
          }
        }
      }
      frontier = next
    }
  } else {
    let filtered = allUsers.slice()
    let q = db.selectFrom('usuario as u').select(['u.id'])
    if (filters.pais_id != null) q = q.where('u.pais_id', '=', filters.pais_id)
    if (filters.religion_id != null) q = q.where('u.religion_id', '=', filters.religion_id)
    if (filters.courseId != null) q = q.where(courseStudentExistsSql(filters.courseId))
    if (filters.search) {
      const term = `%${String(filters.search).toLowerCase()}%`
      q = q.where(sql<boolean>`(u.nusuario ILIKE ${term} OR u.nombre ILIKE ${term})`)
    }
    const filteredRows = await q.execute()
    const allowed = new Set(filteredRows.map((r: any) => Number(r.id)))
    filtered = allUsers.filter((u: any) => allowed.has(Number(u.id)))
    for (const u of filtered) selected.add(Number(u.id))
  }

  const orderedSelected = Array.from(selected).filter(id => userById.has(id)).sort((a, b) => a - b)
  const truncated = orderedSelected.length > limit
  const finalIds = new Set(orderedSelected.slice(0, limit))

  const nodes = new Map<string, ReferralGraphNode>()
  for (const id of Array.from(finalIds).sort((a, b) => a - b)) {
    const u = userById.get(id)
    const nodeId = userNodeId(id)
    nodes.set(nodeId, {
      id: nodeId,
      kind: 'user',
      label: u.nombre || u.nusuario || `#${id}`,
      username: u.nusuario ?? null,
      usuario_id: id,
      role: targetUserId != null && id === targetUserId ? 'self' : 'other',
      profilescore: u.profilescore == null ? null : Number(u.profilescore),
      verified: Number(u.profilescore ?? 0) >= 50,
      nombre: u.nombre ?? null,
      whatsapp: u.whatsapp ?? null,
      religion_nombre: u.religion_nombre ?? null,
      religion_name_english: u.religion_name_english ?? null,
    })
  }

  const edges: ReferralGraphEdge[] = []
  for (const r of relations) {
    if (!finalIds.has(r.from) || !finalIds.has(r.to)) continue
    edges.push({ from: userNodeId(r.from), to: userNodeId(r.to), kind: 'referral' })
  }

  // El admin ve sólo cuentas y aristas de referido: las personas externas y
  // las etiquetas privadas de cada usuario NO se exponen por este endpoint
  // (R-#324, privacidad pedida por el operador 2026-12-18).
  return {
    self: targetUserId != null && userById.has(targetUserId)
      ? {
          id: targetUserId,
          nusuario: userById.get(targetUserId).nusuario,
          nombre: userById.get(targetUserId).nombre,
        }
      : undefined,
    nodes: Array.from(nodes.values()),
    edges,
    labels: [],
    truncated,
  }
}
