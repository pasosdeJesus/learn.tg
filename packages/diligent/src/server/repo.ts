// R-#258 P6: consultas de propiedad del plan/cuentas/presupuestos. Reciben cualquier
// `Kysely` (cada host trae su tipo de esquema); el filtro por `usuario_id` es la regla.

import type { Kysely } from 'kysely'

export interface PlanRow {
  id: number
  usuario_id: number
  estado: string
  metadata: Record<string, unknown>
}

/** El plan, sólo si pertenece a `usuarioId`. `null` de lo contrario (404). */
export async function requirePlan(
  db: Kysely<any>,
  usuarioId: number,
  planId: number,
): Promise<PlanRow | null> {
  const plan = await (db as any)
    .selectFrom('diligent_plan')
    .selectAll()
    .where('id', '=', planId)
    .where('usuario_id', '=', usuarioId)
    .executeTakeFirst()
  if (!plan) return null
  return {
    id: plan.id,
    usuario_id: plan.usuario_id,
    estado: plan.estado,
    metadata: (plan.metadata ?? {}) as Record<string, unknown>,
  }
}

/** Todas las cuentas pertenecen al plan (una cuenta de otro proyecto es fuga). */
export async function accountBelongsToPlan(
  db: Kysely<any>,
  planId: number,
  accountIds: number[],
): Promise<boolean> {
  if (accountIds.length === 0) return false
  const rows = await (db as any)
    .selectFrom('diligent_account')
    .select(['id'])
    .where('plan_id', '=', planId)
    .where('id', 'in', accountIds)
    .execute()
  return rows.length === new Set(accountIds).size
}

/** El presupuesto pertenece al plan. */
export async function budgetBelongsToPlan(
  db: Kysely<any>,
  planId: number,
  budgetId: number,
): Promise<boolean> {
  const row = await (db as any)
    .selectFrom('diligent_budget')
    .select(['id'])
    .where('id', '=', budgetId)
    .where('plan_id', '=', planId)
    .executeTakeFirst()
  return !!row
}
