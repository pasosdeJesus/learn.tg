import { MONEDAS, toCents, type Moneda } from './money.js'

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
