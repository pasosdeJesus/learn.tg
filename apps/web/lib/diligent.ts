// Diligent Records light (R-#258). Shared server helpers: input validation and
// ownership scoping for the `/api/diligent/*` routes.
//
// The rules live here, once, so every route answers the same way:
// - the owner is the session's `usuario.id`, never a value from the body;
// - the scope is `plan_id`, and everything hanging from a plan must belong to
//   that same plan (an account of another project is a leak, not a 400);
// - amounts are text with two decimals and are compared in cents, never as
//   floats (REQ/258 §3.10, §3.9).

// R-#258 P6: el dominio puro vive en `@learn-tg/diligent` (paquete del workspace,
// consumible por learn.tg y si-jrscol2). Este módulo conserva lo que depende de la
// app (Kysely y el esquema de learn.tg) y reexporta el dominio para no cambiar los
// imports existentes.
import type { Kysely } from 'kysely'
import type { DB } from '@/db/db.d'
import type { Moneda } from '@learn-tg/diligent/money'
import { ACCOUNT_TIPOS } from '@learn-tg/diligent/validate'

export { MONEDAS, toCents, type Moneda } from '@learn-tg/diligent/money'
export {
  ACCOUNT_TIPOS,
  PERIODOS,
  PLAN_ESTADOS,
  PLAN_TIPOS,
  TX_SOURCES,
  TX_TIPOS,
  isUuid,
  validateTransaction,
  type EntryInput,
  type TransactionInput,
  type ValidationFailure,
  type ValidationResult,
} from '@learn-tg/diligent/validate'

/** The plan, only if it belongs to `usuarioId`. `null` otherwise (404). */
export async function requirePlan(
  db: Kysely<DB>,
  usuarioId: number,
  planId: number,
): Promise<{
  id: number
  usuario_id: number
  estado: string
  metadata: Record<string, unknown>
} | null> {
  const plan = await db
    .selectFrom('diligent_plan')
    .select(['id', 'usuario_id', 'estado', 'metadata'])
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

/** An account of the given plan (cross-plan accounts are rejected, §3.10). */
export async function accountBelongsToPlan(
  db: Kysely<DB>,
  planId: number,
  accountIds: number[],
): Promise<boolean> {
  if (accountIds.length === 0) return false
  const rows = await db
    .selectFrom('diligent_account')
    .select(['id'])
    .where('id', 'in', accountIds)
    .where('plan_id', '=', planId)
    .execute()
  return rows.length === new Set(accountIds).size
}

export async function budgetBelongsToPlan(
  db: Kysely<DB>,
  planId: number,
  budgetId: number,
): Promise<boolean> {
  const row = await db
    .selectFrom('diligent_budget')
    .select(['id'])
    .where('id', '=', budgetId)
    .where('plan_id', '=', planId)
    .executeTakeFirst()
  return !!row
}

/** Minimal chart seeded on the first use of a plan (§3.2). */
export const SEED_ACCOUNTS: Array<{
  codigo: string
  nombre: string
  tipo: (typeof ACCOUNT_TIPOS)[number]
}> = [
  { codigo: 'cash', nombre: 'Cash on hand', tipo: 'asset' },
  { codigo: 'bank', nombre: 'Bank / mobile money', tipo: 'asset' },
  { codigo: 'sales', nombre: 'Sales', tipo: 'revenue' },
  { codigo: 'purchases', nombre: 'Purchases', tipo: 'expense' },
  { codigo: 'transport', nombre: 'Transport', tipo: 'expense' },
  { codigo: 'rent', nombre: 'Rent', tipo: 'expense' },
  { codigo: 'withdrawal', nombre: 'Personal withdrawal', tipo: 'expense' },
  { codigo: 'savings', nombre: 'Savings', tipo: 'equity' },
]
