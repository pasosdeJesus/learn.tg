// R-#258 P6: los totales del dispositivo se calculan con la misma función que usa
// el host; vive en el motor para no duplicar la aritmética.

import type { Moneda, StoredAccount, StoredTransaction } from './types.js'

// ── Offline totals ────────────────────────────────────────────────────────

export interface CurrencyTotals {
  currency: Moneda
  income: number
  expenses: number
  result: number
}

export interface AccountBalance {
  account_id: number
  codigo: string
  nombre: string
  currency: Moneda
  balance: number
}

const round = (value: number) => Math.round(value * 100) / 100

/**
 * The same numbers as `GET /api/diligent/summary`, computed on the device so
 * the learner sees them before the replay finishes. Pure and optimistic: it
 * counts `pending` transactions too (they are the user's work), never
 * `rejected` ones.
 */
export function summarizeTransactions(
  transactions: Array<Pick<StoredTransaction, 'entries'>>,
  accounts: StoredAccount[],
): { currencies: CurrencyTotals[]; accounts: AccountBalance[] } {
  const tipoByAccount = new Map(accounts.map((account) => [account.id, account]))
  const currencies = new Map<Moneda, CurrencyTotals>()
  const balances = new Map<string, AccountBalance>()

  for (const transaction of transactions) {
    for (const entry of transaction.entries) {
      const account = tipoByAccount.get(entry.account_id)
      const amount = Number(entry.amount)
      if (!account || !Number.isFinite(amount)) continue

      const totals = currencies.get(entry.currency) ?? {
        currency: entry.currency,
        income: 0,
        expenses: 0,
        result: 0,
      }
      if (account.tipo === 'revenue') totals.income += -amount
      else if (account.tipo === 'expense') totals.expenses += amount
      currencies.set(entry.currency, totals)

      const balanceKey = `${entry.account_id}:${entry.currency}`
      const balance = balances.get(balanceKey) ?? {
        account_id: account.id,
        codigo: account.codigo,
        nombre: account.nombre,
        currency: entry.currency,
        balance: 0,
      }
      balance.balance += amount
      balances.set(balanceKey, balance)
    }
  }

  return {
    currencies: [...currencies.values()]
      .map((totals) => ({
        ...totals,
        income: round(totals.income),
        expenses: round(totals.expenses),
        result: round(totals.income - totals.expenses),
      }))
      .sort((a, b) => a.currency.localeCompare(b.currency)),
    accounts: [...balances.values()]
      .map((balance) => ({ ...balance, balance: round(balance.balance) }))
      .sort((a, b) => a.codigo.localeCompare(b.codigo)),
  }
}
