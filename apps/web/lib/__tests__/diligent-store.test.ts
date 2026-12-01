import { beforeEach, describe, expect, it } from 'vitest'
import {
  addLocalTransaction,
  getAccounts,
  getPlan,
  listLocalTransactions,
  listPlans,
  markRejected,
  markSynced,
  newTransactionId,
  pendingDiligent,
  removePlan,
  resetDiligentStoreForTests,
  saveAccounts,
  savePlan,
  saveTransactions,
  summarizeTransactions,
  type StoredAccount,
  type StoredPlan,
  type StoredTransaction,
} from '../diligent-store'

// R-#258 P2: the device-side book. The store keeps the server snapshot and the
// operations recorded here with their sync state; the cache summary must match
// what the route computes.

const PLAN: StoredPlan = {
  id: 7,
  usuario_id: 42,
  nombre: 'Tienda',
  tipo: 'business',
  fecha_inicio: '2026-01-01',
  pais: 'SL',
  moneda_principal: 'SLE',
  estado: 'en_curso',
}

const ACCOUNTS: StoredAccount[] = [
  { id: 1, plan_id: 7, codigo: 'cash', nombre: 'Caja', tipo: 'asset', moneda: 'SLE', is_active: true },
  { id: 2, plan_id: 7, codigo: 'sales', nombre: 'Ventas', tipo: 'revenue', moneda: 'SLE', is_active: true },
  { id: 3, plan_id: 7, codigo: 'rent', nombre: 'Alquiler', tipo: 'expense', moneda: 'SLE', is_active: true },
]

const SALE: StoredTransaction = {
  transaction_id: '2f1c9f3a-6b1d-4a2e-9f4c-1a2b3c4d5e6f',
  plan_id: 7,
  fecha: '2026-02-01',
  tipo: 'income',
  source: 'offline',
  entries: [
    { account_id: 1, amount: '10.00', currency: 'SLE' },
    { account_id: 2, amount: '-10.00', currency: 'SLE' },
  ],
}

const RENT: StoredTransaction = {
  transaction_id: 'b7d0f8c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f',
  plan_id: 7,
  fecha: '2026-02-02',
  tipo: 'expense',
  source: 'offline',
  entries: [
    { account_id: 3, amount: '4.00', currency: 'SLE' },
    { account_id: 1, amount: '-4.00', currency: 'SLE' },
  ],
}

beforeEach(() => {
  resetDiligentStoreForTests()
})

describe('diligent-store — proyecto y sus tablas', () => {
  it('guarda y recupera el plan, las cuentas y los asientos del servidor', async () => {
    await savePlan(PLAN)
    await saveAccounts(7, ACCOUNTS)
    await saveTransactions(7, [SALE])

    expect(await getPlan(7)).toMatchObject({ id: 7, nombre: 'Tienda' })
    expect(await getAccounts(7)).toHaveLength(3)
    expect((await listPlans()).map((plan) => plan.id)).toEqual([7])
  })

  it('removePlan borra el proyecto y todo lo que cuelga de él', async () => {
    await savePlan(PLAN)
    await saveAccounts(7, ACCOUNTS)
    await addLocalTransaction(SALE)

    await removePlan(7)

    expect(await getPlan(7)).toBeNull()
    expect(await getAccounts(7)).toEqual([])
    expect(await listLocalTransactions(7)).toEqual([])
  })
})

describe('diligent-store — operaciones del dispositivo', () => {
  it('guarda una operación como pendiente y no la duplica al añadirla otra vez', async () => {
    const first = await addLocalTransaction(SALE)
    const second = await addLocalTransaction(SALE)

    expect(first.state).toBe('pending')
    expect(second.transaction_id).toBe(first.transaction_id)
    expect(await listLocalTransactions(7)).toHaveLength(1)
    expect(await pendingDiligent()).toHaveLength(1)
  })

  it('marca sincronizada y la saca de la cola sin perder el registro', async () => {
    await addLocalTransaction(SALE)
    await markSynced(7, SALE.transaction_id)

    expect(await pendingDiligent()).toHaveLength(0)
    expect((await listLocalTransactions(7))[0].state).toBe('synced')
  })

  it('conserva el motivo del rechazo para el panel de rechazadas', async () => {
    await addLocalTransaction(SALE)
    await markRejected(7, SALE.transaction_id, { code: 'unbalanced', message: 'No cuadra' })

    const [record] = await listLocalTransactions(7)
    expect(record.state).toBe('rejected')
    expect(record.rejection).toEqual({ code: 'unbalanced', message: 'No cuadra' })
    expect(await pendingDiligent()).toHaveLength(0)
  })

  it('filtra por proyecto cuando hay dos', async () => {
    await addLocalTransaction(SALE)
    await addLocalTransaction({ ...RENT, plan_id: 8 })
    expect(await listLocalTransactions(7)).toHaveLength(1)
    expect(await listLocalTransactions(8)).toHaveLength(1)
  })
})

describe('diligent-store — resumen en el dispositivo', () => {
  it('calcula ingresos, gastos y saldos como la ruta (§3.9)', () => {
    const totals = summarizeTransactions([SALE, RENT], ACCOUNTS)

    expect(totals.currencies).toEqual([
      { currency: 'SLE', income: 10, expenses: 4, result: 6 },
    ])
    // Ordenado por código: cash, rent, sales.
    expect(totals.accounts).toEqual([
      { account_id: 1, codigo: 'cash', nombre: 'Caja', currency: 'SLE', balance: 6 },
      { account_id: 3, codigo: 'rent', nombre: 'Alquiler', currency: 'SLE', balance: 4 },
      { account_id: 2, codigo: 'sales', nombre: 'Ventas', currency: 'SLE', balance: -10 },
    ])
  })

  it('ignora las líneas de cuentas que ya no están en el catálogo', () => {
    const totals = summarizeTransactions([SALE], [])
    expect(totals.currencies).toEqual([])
    expect(totals.accounts).toEqual([])
  })
})

describe('newTransactionId', () => {
  it('genera uuid v4 únicos', () => {
    const first = newTransactionId()
    const second = newTransactionId()
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(second).not.toBe(first)
  })
})
