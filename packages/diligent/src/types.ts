// Tipos del dominio (estructurales): el motor no depende del almacén de la app ni
// de IndexedDB. Cualquier host que presente estas formas puede usarlo.

import type { Moneda } from './money.js'

export type { Moneda }

export interface StoredPlan {
  id: number
  usuario_id: number
  nombre: string
  tipo: string
  fecha_inicio: string
  fecha_fin?: string | null
  pais: string
  moneda_principal: Moneda
  estado: string
  metadata?: Record<string, unknown> | null
}

export interface StoredAccount {
  id: number
  plan_id: number
  codigo: string
  nombre: string
  tipo: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense'
  moneda: Moneda
  is_active: boolean
}

export interface StoredBudget {
  id: number
  plan_id: number
  nombre: string
  periodo: string
  fecha_inicio: string
  fecha_fin: string
  moneda: Moneda
}

export interface StoredEntry {
  account_id: number
  amount: string
  currency: Moneda
}

export interface StoredTransaction {
  transaction_id: string
  plan_id: number
  budget_id?: number | null
  fecha: string
  descripcion?: string | null
  tipo: 'income' | 'expense' | 'transfer' | 'loan' | 'repayment'
  source: 'online' | 'offline'
  receipt_id?: number | null
  metadata?: Record<string, unknown>
  entries: StoredEntry[]
}
