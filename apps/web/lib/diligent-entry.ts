'use client'

import type { Moneda, StoredAccount, StoredTransaction } from '@/lib/diligent-store'
import { toCents } from '@/lib/diligent'

// R-#258 §4.5: "simple mode" is a UI affordance, never a bypass. The learner says
// "income" or "expense" and the app builds the two balanced lines; the server
// still validates the double entry (§4.2). The pure builder lives here so the
// component stays thin and the rule is testable without rendering anything.

export type SimpleKind = 'income' | 'expense'

export interface SimpleEntryInput {
  planId: number
  kind: SimpleKind
  /** Amount as the learner typed it ("10", "10.5", "10.50"). */
  amount: string
  currency: Moneda
  /** Expense or revenue account chosen by the learner (the category). */
  accountId: number
  /** Cash/bank account that receives or pays. */
  cashAccountId: number
  fecha: string
  descripcion?: string | null
  transactionId: string
  budgetId?: number | null
  /** Where it was recorded (§4.2). Defaults to `offline`. */
  source?: 'online' | 'offline'
  /** The attachment (receipt) of this operation (R-#306), if any. */
  receiptId?: number | null
  /** Free-form data for the operation (R-#308: `{ jrs: { actividad, resultado } }`). */
  metadata?: Record<string, unknown> | null
}

export type SimpleEntryResult =
  | { ok: true; transaction: StoredTransaction }
  | { ok: false; code: string; message: string }

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function buildSimpleTransaction(input: SimpleEntryInput): SimpleEntryResult {
  const cents = toCents(input.amount)
  if (cents === null || cents === 0) {
    return {
      ok: false,
      code: 'invalid-amount',
      message: 'Type an amount greater than zero, with at most two decimals.',
    }
  }
  if (!DATE_RE.test(input.fecha)) {
    return { ok: false, code: 'invalid-date', message: 'The date must be YYYY-MM-DD.' }
  }
  if (input.accountId === input.cashAccountId) {
    return {
      ok: false,
      code: 'same-account',
      message: 'Choose a category different from the cash account.',
    }
  }
  const magnitude = Math.abs(cents) / 100
  const value = magnitude.toFixed(2)
  const negative = (-magnitude).toFixed(2)

  // income:  cash +(value), category -(value)
  // expense: category +(value), cash -(value)
  const entries = input.kind === 'income'
    ? [
        { account_id: input.cashAccountId, amount: value, currency: input.currency },
        { account_id: input.accountId, amount: negative, currency: input.currency },
      ]
    : [
        { account_id: input.accountId, amount: value, currency: input.currency },
        { account_id: input.cashAccountId, amount: negative, currency: input.currency },
      ]

  return {
    ok: true,
    transaction: {
      transaction_id: input.transactionId,
      plan_id: input.planId,
      budget_id: input.budgetId ?? null,
      fecha: input.fecha,
      descripcion: input.descripcion ?? null,
      tipo: input.kind,
      source: input.source ?? 'offline',
      receipt_id: input.receiptId ?? null,
      metadata: input.metadata ?? undefined,
      entries,
    },
  }
}

/** The cash account of a project: `cash` from the seeded chart, else the first asset. */
export function cashAccountOf(accounts: StoredAccount[]): StoredAccount | undefined {
  return accounts.find((account) => account.codigo === 'cash' && account.is_active)
    ?? accounts.find((account) => account.tipo === 'asset' && account.is_active)
}

/** Accounts a learner picks from as the category of an income or an expense. */
export function categoryAccountsOf(
  accounts: StoredAccount[],
  kind: SimpleKind,
): StoredAccount[] {
  const tipo = kind === 'income' ? 'revenue' : 'expense'
  return accounts.filter((account) => account.is_active && account.tipo === tipo)
}
