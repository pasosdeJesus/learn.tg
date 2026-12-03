import type { Kysely } from 'kysely'
import type { DB } from '@/db/db.d'

// Diligent Records light (R-#258). Shared server helpers: input validation and
// ownership scoping for the `/api/diligent/*` routes.
//
// The rules live here, once, so every route answers the same way:
// - the owner is the session's `usuario.id`, never a value from the body;
// - the scope is `plan_id`, and everything hanging from a plan must belong to
//   that same plan (an account of another project is a leak, not a 400);
// - amounts are text with two decimals and are compared in cents, never as
//   floats (REQ/258 §3.10, §3.9).

export const MONEDAS = ['SLE', 'USD', 'EUR', 'COP'] as const
export type Moneda = (typeof MONEDAS)[number]

export const PLAN_TIPOS = ['business', 'ministry', 'personal'] as const
export const PLAN_ESTADOS = ['planificado', 'en_curso', 'cerrado'] as const
export const ACCOUNT_TIPOS = ['asset', 'liability', 'equity', 'revenue', 'expense'] as const
export const PERIODOS = ['mensual', 'trimestral', 'anual', 'unico'] as const
export const TX_TIPOS = ['income', 'expense', 'transfer', 'loan', 'repayment'] as const
export const TX_SOURCES = ['online', 'offline'] as const

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const AMOUNT_RE = /^-?\d{1,12}(\.\d{1,2})?$/

export interface EntryInput {
  account_id: number
  amount: string
  currency: Moneda
}

export interface TransactionInput {
  transaction_id: string
  plan_id: number
  budget_id?: number | null
  fecha: string
  descripcion?: string | null
  tipo: (typeof TX_TIPOS)[number]
  source?: (typeof TX_SOURCES)[number]
  receipt_id?: number | null
  metadata?: Record<string, unknown>
  entries: EntryInput[]
}

export type ValidationFailure = { ok: false; code: string; message: string }
export type ValidationResult<T> = { ok: true; value: T } | ValidationFailure

/** `"10"`, `"10.5"` → cents (integer). Rejects more than two decimals. */
export function toCents(amount: string): number | null {
  if (!AMOUNT_RE.test(amount.trim())) return null
  const [whole, fraction = ''] = amount.trim().split('.')
  const negative = whole.startsWith('-')
  const digits = `${negative ? '' : ''}${whole.replace('-', '')}${fraction.padEnd(2, '0')}`
  const cents = Number.parseInt(digits, 10)
  if (!Number.isFinite(cents)) return null
  return negative ? -cents : cents
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value)
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

/**
 * The double-entry rule of REQ/258 §4.2: at least two lines and the sum per
 * currency equal to zero. Pure, so the route and the client share one answer.
 */
export function validateTransaction(input: unknown): ValidationResult<TransactionInput> {
  if (!input || typeof input !== 'object') {
    return { ok: false, code: 'invalid-body', message: 'Expected a transaction object.' }
  }
  const raw = input as Record<string, unknown>
  if (!isUuid(raw.transaction_id)) {
    return {
      ok: false,
      code: 'invalid-transaction-id',
      message: 'transaction_id must be a UUID (idempotency key).',
    }
  }
  if (!isPositiveInt(raw.plan_id)) {
    return { ok: false, code: 'invalid-plan', message: 'plan_id is required.' }
  }
  if (raw.budget_id != null && !isPositiveInt(raw.budget_id)) {
    return { ok: false, code: 'invalid-budget', message: 'budget_id must be a positive integer.' }
  }
  if (typeof raw.fecha !== 'string' || !DATE_RE.test(raw.fecha)) {
    return { ok: false, code: 'invalid-date', message: 'fecha must be YYYY-MM-DD.' }
  }
  if (!TX_TIPOS.includes(raw.tipo as (typeof TX_TIPOS)[number])) {
    return { ok: false, code: 'invalid-type', message: `tipo must be one of ${TX_TIPOS.join(', ')}.` }
  }
  if (raw.source != null && !TX_SOURCES.includes(raw.source as (typeof TX_SOURCES)[number])) {
    return { ok: false, code: 'invalid-source', message: 'source must be online or offline.' }
  }
  if (raw.descripcion != null && typeof raw.descripcion !== 'string') {
    return { ok: false, code: 'invalid-description', message: 'descripcion must be text.' }
  }
  if (raw.receipt_id != null && !isPositiveInt(raw.receipt_id)) {
    return { ok: false, code: 'invalid-receipt', message: 'receipt_id must be the id of an anexo.' }
  }
  const entries = raw.entries
  if (!Array.isArray(entries) || entries.length < 2) {
    return {
      ok: false,
      code: 'too-few-entries',
      message: 'An operation needs at least two lines (double entry).',
    }
  }
  const seen = new Set<number>()
  const sums = new Map<Moneda, number>()
  const normalized: EntryInput[] = []
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') {
      return { ok: false, code: 'invalid-entry', message: 'Each line must be an object.' }
    }
    const line = entry as Record<string, unknown>
    if (!isPositiveInt(line.account_id)) {
      return { ok: false, code: 'invalid-account', message: 'Each line needs account_id.' }
    }
    if (!MONEDAS.includes(line.currency as Moneda)) {
      return { ok: false, code: 'invalid-currency', message: `currency must be one of ${MONEDAS.join(', ')}.` }
    }
    const cents = toCents(String(line.amount ?? ''))
    if (cents === null) {
      return {
        ok: false,
        code: 'invalid-amount',
        message: `Line amount "${String(line.amount ?? '')}" must be a number with at most two decimals.`,
      }
    }
    const currency = line.currency as Moneda
    sums.set(currency, (sums.get(currency) ?? 0) + cents)
    // The same account may appear twice (e.g. a transfer with a fee), so the
    // duplicate check is per account+currency+amount and not a hard block.
    const key = line.account_id
    if (seen.has(key) && entries.length === 2) {
      return {
        ok: false,
        code: 'duplicate-account',
        message: 'A two-line operation cannot use the same account on both lines.',
      }
    }
    seen.add(key)
    normalized.push({
      account_id: line.account_id,
      amount: (cents / 100).toFixed(2),
      currency,
    })
  }
  for (const [currency, cents] of sums) {
    if (cents !== 0) {
      return {
        ok: false,
        code: 'unbalanced',
        message: `The lines in ${currency} must sum to zero (they sum ${(cents / 100).toFixed(2)}).`,
      }
    }
  }
  return {
    ok: true,
    value: {
      transaction_id: raw.transaction_id,
      plan_id: raw.plan_id,
      budget_id: (raw.budget_id as number | null | undefined) ?? null,
      fecha: raw.fecha,
      descripcion: (raw.descripcion as string | null | undefined) ?? null,
      tipo: raw.tipo as TransactionInput['tipo'],
      source: (raw.source as TransactionInput['source'] | undefined) ?? 'online',
      receipt_id: (raw.receipt_id as number | null | undefined) ?? null,
      metadata: (raw.metadata as Record<string, unknown> | undefined) ?? {},
      entries: normalized,
    },
  }
}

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
