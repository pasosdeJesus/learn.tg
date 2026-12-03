import type { StoredAccount, StoredBudget, StoredEntry, StoredPlan, StoredTransaction } from '@/lib/diligent-store'

// R-#258 §4.9/§5: exportación. Dos formatos y un contrato:
//
// - **CSV** de asientos, con una línea de aviso de privacidad arriba (`# ...`), que
//   es lo que un contador o una hoja de cálculo abren sin pensar.
// - **JSON** de un negocio completo (plan, cuentas, presupuestos, asientos con sus
//   líneas), que es también el formato de importación de la edición completa y el
//   que usa el round-trip de `POST /api/diligent/import`.
//
// Nada de totales guardados: el JSON lleva los asientos y quien lo lea calcula.
// Las funciones son puras; las rutas sólo añaden la base y el registro de la
// exportación (`diligent_export`).

export const EXPORT_VERSION = 1

export const PRIVACY_WARNING =
  'Private: these are the accounts of one business. Do not share this file with people outside the business or its accountant.'

export interface EntryRow {
  fecha: string
  tipo: string
  descripcion: string | null
  codigo: string
  nombre: string
  amount: string
  currency: string
  transaction_id: string
  /** R-#309: imputación al marco lógico (vacío en los libros sin marco). */
  actividad?: string | null
  version_marco?: number | null
  responsable?: string | null
}

export interface BusinessExport {
  version: number
  exportedAt: string
  plan: StoredPlan
  accounts: StoredAccount[]
  budgets: StoredBudget[]
  transactions: Array<StoredTransaction & { entries: StoredEntry[] }>
}

/** RFC 4180: quotes doubled, fields with `,` `"` or a newline quoted. */
export function csvField(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value)
  if (/[",\n\r]/.test(text)) return `"${text.replaceAll('"', '""')}"`
  return text
}

export function entriesToCsv(rows: EntryRow[]): string {
  const header = [
    'date', 'type', 'description', 'account_code', 'account_name', 'amount', 'currency',
    'transaction_id', 'activity', 'framework_version', 'responsible',
  ]
  const lines = [
    `# ${PRIVACY_WARNING}`,
    header.join(','),
    ...rows.map((row) =>
      [
        row.fecha,
        row.tipo,
        row.descripcion,
        row.codigo,
        row.nombre,
        row.amount,
        row.currency,
        row.transaction_id,
        row.actividad ?? '',
        row.version_marco ?? '',
        row.responsable ?? '',
      ]
        .map(csvField)
        .join(','),
    ),
  ]
  return `${lines.join('\n')}\n`
}

export function buildBusinessExport(input: {
  plan: StoredPlan
  accounts: StoredAccount[]
  budgets: StoredBudget[]
  transactions: Array<StoredTransaction & { entries: StoredEntry[] }>
  exportedAt?: string
}): BusinessExport {
  return {
    version: EXPORT_VERSION,
    exportedAt: input.exportedAt ?? new Date().toISOString(),
    plan: input.plan,
    accounts: input.accounts,
    budgets: input.budgets,
    transactions: input.transactions.map((transaction) => ({
      transaction_id: transaction.transaction_id,
      plan_id: transaction.plan_id,
      budget_id: transaction.budget_id ?? null,
      fecha: transaction.fecha,
      descripcion: transaction.descripcion ?? null,
      tipo: transaction.tipo,
      source: transaction.source,
      receipt_id: transaction.receipt_id ?? null,
      metadata: transaction.metadata ?? {},
      entries: transaction.entries.map((entry) => ({
        account_id: entry.account_id,
        amount: entry.amount,
        currency: entry.currency,
      })),
    })),
  }
}

export type ParsedBusiness =
  | { ok: true; value: BusinessExport }
  | { ok: false; code: string; message: string }

/**
 * Validates a business JSON before importing it. It is deliberately strict about
 * the shape (it is our own contract) and lenient about extra fields, so a newer
 * exporter does not break an older importer.
 */
export function parseBusinessExport(raw: unknown): ParsedBusiness {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, code: 'invalid-body', message: 'Expected a business JSON object.' }
  }
  const value = raw as Partial<BusinessExport>
  if (value.version !== EXPORT_VERSION) {
    return { ok: false, code: 'unsupported-version', message: `Only version ${EXPORT_VERSION} is accepted.` }
  }
  if (!value.plan || typeof value.plan !== 'object' || !Array.isArray(value.accounts)) {
    return { ok: false, code: 'invalid-shape', message: 'plan and accounts are required.' }
  }
  if (!Array.isArray(value.transactions)) {
    return { ok: false, code: 'invalid-shape', message: 'transactions must be an array.' }
  }
  const accounts = value.accounts as StoredAccount[]
  const accountIds = new Set(accounts.map((account) => account.id))
  for (const transaction of value.transactions) {
    if (!Array.isArray(transaction?.entries) || transaction.entries.length < 2) {
      return {
        ok: false,
        code: 'invalid-transaction',
        message: `Transaction ${transaction?.transaction_id ?? '(?)'} needs at least two lines.`,
      }
    }
    for (const entry of transaction.entries) {
      if (!accountIds.has(entry.account_id)) {
        return {
          ok: false,
          code: 'unknown-account',
          message: `Transaction ${transaction.transaction_id} uses account ${entry.account_id}, absent from the file.`,
        }
      }
    }
  }
  return { ok: true, value: value as BusinessExport }
}
