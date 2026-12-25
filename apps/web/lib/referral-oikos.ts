import { sql } from 'kysely'
import {
  isReferralCategory,
  isReferralStage,
  type ReferralCategory,
  type ReferralStage,
} from './referral-graph'

export interface OikosLabelValues {
  etapa: ReferralStage | null
  categoria: ReferralCategory | null
  notas: string | null
  alias: string | null
}

export type OikosLabelParseResult =
  | { ok: true; values: OikosLabelValues }
  | { ok: false; error: string }

/**
 * Parses and validates the label fields shared by the admin Oikos map routes
 * (`oikos-relationship` and `oikos-label`).
 */
export function parseOikosLabelBody(
  body: any,
  opts: { requireStage?: boolean } = {},
): OikosLabelParseResult {
  const etapa = body?.etapa ?? null
  if (opts.requireStage && !isReferralStage(etapa)) {
    return { ok: false, error: 'Invalid etapa' }
  }
  if (etapa !== null && !isReferralStage(etapa)) {
    return { ok: false, error: 'Invalid etapa' }
  }
  const categoria = body?.categoria ?? null
  if (categoria !== null && !isReferralCategory(categoria)) {
    return { ok: false, error: 'Invalid categoria' }
  }
  if (body?.notas != null && typeof body.notas !== 'string') {
    return { ok: false, error: 'Invalid notas' }
  }
  const notas = typeof body?.notas === 'string' ? body.notas.trim().slice(0, 1000) : null
  if (body?.alias != null && typeof body.alias !== 'string') {
    return { ok: false, error: 'Invalid alias' }
  }
  const aliasRaw = typeof body?.alias === 'string' ? body.alias.trim() : ''
  if (aliasRaw.length > 100) {
    return { ok: false, error: 'Invalid alias' }
  }
  return {
    ok: true,
    values: {
      etapa: etapa as ReferralStage | null,
      categoria: categoria as ReferralCategory | null,
      notas,
      alias: aliasRaw === '' ? null : aliasRaw,
    },
  }
}

export async function existingUserIds(db: any, ids: number[]): Promise<Set<number>> {
  const unique = Array.from(new Set(ids.filter(id => Number.isInteger(id) && id > 0)))
  if (unique.length === 0) return new Set()
  const rows = await db.selectFrom('usuario')
    .select(['id'])
    .where('id', 'in', unique)
    .execute()
  return new Set(rows.map((row: any) => Number(row.id)))
}

export async function upsertOikosRelationship(db: any, args: {
  ownerId: number
  fromId: number
  toId: number
}) {
  return db.insertInto('referral_oikos_relationship')
    .values({
      owner_usuario_id: args.ownerId,
      from_usuario_id: args.fromId,
      to_usuario_id: args.toId,
      created_at: sql`now()`,
      updated_at: sql`now()`,
    } as any)
    .onConflict((oc: any) => oc
      .columns(['owner_usuario_id', 'from_usuario_id', 'to_usuario_id'])
      .doUpdateSet({ updated_at: sql`now()` }))
    .returning(['id', 'from_usuario_id', 'to_usuario_id'])
    .executeTakeFirstOrThrow()
}

export async function upsertOikosLabel(db: any, args: {
  ownerId: number
  targetId: number
  values: OikosLabelValues
}) {
  const { etapa, categoria, notas, alias } = args.values
  const set = { etapa, categoria, notas, alias, updated_at: sql`now()` }
  return db.insertInto('referral_node_label')
    .values({
      owner_usuario_id: args.ownerId,
      target_usuario_id: args.targetId,
      etapa,
      categoria,
      notas,
      alias,
      created_at: sql`now()`,
      updated_at: sql`now()`,
    } as any)
    .onConflict((oc: any) => oc
      .columns(['owner_usuario_id', 'target_usuario_id'])
      .doUpdateSet(set))
    .returning(['target_usuario_id', 'alias', 'categoria', 'etapa', 'notas'])
    .executeTakeFirstOrThrow()
}
