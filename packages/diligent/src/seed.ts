// R-#258: catálogo de cuentas con el que nace un proyecto nuevo (motor).
import type { Moneda } from './money.js'
import { ACCOUNT_TIPOS } from './validate.js'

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
