import { describe, expect, it } from 'vitest'
import { buildSimpleTransaction, cashAccountOf, categoryAccountsOf } from '../diligent-entry'
import type { StoredAccount } from '../diligent-store'

// R-#258 §4.5/§4.2: the simple mode builds the counter-entry for the learner; the
// server still checks the double entry, so the two lines must sum to zero in the
// same currency and use the chosen accounts.

const ACCOUNTS: StoredAccount[] = [
  { id: 1, plan_id: 7, codigo: 'cash', nombre: 'Caja', tipo: 'asset', moneda: 'SLE', is_active: true },
  { id: 2, plan_id: 7, codigo: 'sales', nombre: 'Ventas', tipo: 'revenue', moneda: 'SLE', is_active: true },
  { id: 3, plan_id: 7, codigo: 'purchases', nombre: 'Compras', tipo: 'expense', moneda: 'SLE', is_active: true },
  {
    id: 4,
    plan_id: 7,
    codigo: 'old',
    nombre: 'Vieja',
    tipo: 'expense',
    moneda: 'SLE',
    is_active: false,
  },
]

const base = {
  planId: 7,
  currency: 'SLE' as const,
  cashAccountId: 1,
  fecha: '2026-02-01',
  transactionId: '2f1c9f3a-6b1d-4a2e-9f4c-1a2b3c4d5e6f',
}

describe('buildSimpleTransaction', () => {
  it('un ingreso carga la caja y acredita la cuenta de ingresos', () => {
    const result = buildSimpleTransaction({ ...base, kind: 'income', amount: '10.5', accountId: 2 })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.transaction.tipo).toBe('income')
    expect(result.transaction.source).toBe('offline')
    expect(result.transaction.entries).toEqual([
      { account_id: 1, amount: '10.50', currency: 'SLE' },
      { account_id: 2, amount: '-10.50', currency: 'SLE' },
    ])
    expect(result.transaction.entries.reduce((sum, entry) => sum + Number(entry.amount), 0)).toBe(0)
  })

  it('un gasto carga la cuenta de gasto y descarga la caja', () => {
    const result = buildSimpleTransaction({ ...base, kind: 'expense', amount: '4', accountId: 3 })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.transaction.entries).toEqual([
      { account_id: 3, amount: '4.00', currency: 'SLE' },
      { account_id: 1, amount: '-4.00', currency: 'SLE' },
    ])
  })

  it('acepta el importe con coma decimal escrita como texto y lo normaliza', () => {
    const result = buildSimpleTransaction({ ...base, kind: 'income', amount: ' 7.1 ', accountId: 2 })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.transaction.entries[0].amount).toBe('7.10')
  })

  it('rechaza importe cero, con más de dos decimales o vacío', () => {
    for (const amount of ['0', '0.00', '1.234', '', 'abc']) {
      const result = buildSimpleTransaction({ ...base, kind: 'income', amount, accountId: 2 })
      expect(result).toMatchObject({ ok: false, code: 'invalid-amount' })
    }
  })

  it('rechaza una fecha que no es YYYY-MM-DD', () => {
    const result = buildSimpleTransaction({
      ...base,
      kind: 'income',
      amount: '5',
      accountId: 2,
      fecha: '01/02/2026',
    })
    expect(result).toMatchObject({ ok: false, code: 'invalid-date' })
  })

  it('no deja usar la misma cuenta como categoría y como caja', () => {
    const result = buildSimpleTransaction({ ...base, kind: 'expense', amount: '5', accountId: 1 })
    expect(result).toMatchObject({ ok: false, code: 'same-account' })
  })
})

describe('cuentas del modo simple', () => {
  it('cashAccountOf prefiere la cuenta `cash` y si falta, el primer activo', () => {
    expect(cashAccountOf(ACCOUNTS)?.id).toBe(1)
    // Sin `cash` ni ningún activo, el modo simple no puede armar el asiento.
    expect(cashAccountOf(ACCOUNTS.filter((account) => account.tipo !== 'asset'))).toBeUndefined()
    const bank: StoredAccount = {
      id: 9,
      plan_id: 7,
      codigo: 'bank',
      nombre: 'Banco',
      tipo: 'asset',
      moneda: 'SLE',
      is_active: true,
    }
    expect(cashAccountOf([...ACCOUNTS.filter((account) => account.codigo !== 'cash'), bank])?.id).toBe(9)
  })

  it('categoryAccountsOf filtra por tipo y sólo activas', () => {
    expect(categoryAccountsOf(ACCOUNTS, 'income').map((account) => account.id)).toEqual([2])
    expect(categoryAccountsOf(ACCOUNTS, 'expense').map((account) => account.id)).toEqual([3])
  })
})
