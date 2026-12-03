// R-#258 P6: la UI del libro no conoce IndexedDB, ni la cola offline, ni la sesión.
// El host inyecta estas dependencias: learn.tg pone el almacén del dispositivo y la
// cola global; una instancia en línea (si-jrscol2) puede poner un almacén mínimo.

import { summarizeTransactions } from '../summary.js'
import type { StoredAccount, StoredBudget, StoredPlan, StoredTransaction } from '../types.js'

export interface LocalTransaction extends StoredTransaction {
  state: 'pending' | 'rejected' | 'synced'
  rejection?: { code?: string; message?: string } | null
}

export interface Summary {
  currencies: Array<{ currency: string; income: number; expenses: number; result: number }>
  accounts?: Array<{ account_id: number; currency: string; balance: number }>
}

export interface DiligentStore {
  listPlans(): Promise<StoredPlan[]>
  savePlan(plan: StoredPlan): Promise<unknown>
  listLocalTransactions(): Promise<LocalTransaction[]>
  addLocalTransaction(transaction: StoredTransaction): Promise<unknown>
  removeLocalTransaction(transactionId: string): Promise<unknown>
  getAccounts(planId: number): Promise<StoredAccount[]>
  saveAccounts(planId: number, accounts: StoredAccount[]): Promise<unknown>
  getBudgets(planId: number): Promise<StoredBudget[]>
  saveBudgets(planId: number, budgets: StoredBudget[]): Promise<unknown>
  getTransactions(planId: number): Promise<StoredTransaction[]>
  saveTransactions(planId: number, transactions: StoredTransaction[]): Promise<unknown>
  summarizeTransactions(transactions: StoredTransaction[], accounts: StoredAccount[]): Summary
  newTransactionId(): string
}

export interface DiligentDeps {
  store: DiligentStore
  /** `true` cuando el dispositivo está sin conexión; la UI lo usa para avisar. */
  isOffline: boolean
  /** Drena la cola cuando vuelve la conexión; devuelve cuántos envíos salieron. */
  flush: () => Promise<number>
  /** Encola un asiento para el drenado (el host decide el mecanismo). */
  queue: (wallet: string, transaction: StoredTransaction) => Promise<void>
}

/** Almacén en memoria: para hosts en línea que no necesitan IndexedDB. */
export function createMemoryStore(): DiligentStore {
  const plans = new Map<string, StoredPlan>()
  const accounts = new Map<number, StoredAccount[]>()
  const budgets = new Map<number, StoredBudget[]>()
  const transactions = new Map<number, StoredTransaction[]>()
  const local = new Map<string, LocalTransaction>()

  return {
    async listPlans() {
      return [...plans.values()]
    },
    async savePlan(plan) {
      plans.set(String(plan.id), plan)
      return undefined
    },
    async listLocalTransactions() {
      return [...local.values()]
    },
    async addLocalTransaction(transaction) {
      local.set(transaction.transaction_id, { ...transaction, state: 'pending' })
    },
    async removeLocalTransaction(transactionId) {
      local.delete(transactionId)
    },
    async getAccounts(planId) {
      return accounts.get(planId) ?? []
    },
    async saveAccounts(planId, rows) {
      accounts.set(planId, rows)
    },
    async getBudgets(planId) {
      return budgets.get(planId) ?? []
    },
    async saveBudgets(planId, rows) {
      budgets.set(planId, rows)
    },
    async getTransactions(planId) {
      return transactions.get(planId) ?? []
    },
    async saveTransactions(planId, rows) {
      transactions.set(planId, rows)
    },
    summarizeTransactions(rows, accounts) {
      return summarizeTransactions(rows, accounts)
    },
    newTransactionId() {
      return globalThis.crypto?.randomUUID?.() ?? `tx-${Date.now()}-${Math.random().toString(16).slice(2)}`
    },
  }
}
