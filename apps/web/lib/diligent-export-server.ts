import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import type { Kysely } from 'kysely'
import type { DB } from '@/db/db.d'
import { uploadRoot } from '@/lib/anexos'
import { buildBusinessExport, entriesToCsv } from '@/lib/diligent-export'
import type { Moneda } from '@/lib/diligent-store'

// Server side of the exports (R-#258 §3.7, §4.9): read one project from the
// database and produce the CSV of its entries or the JSON of the whole business.
// Shared by `POST /api/diligent/export` (which records the row) and
// `GET /api/diligent/export/[id]` (which regenerates the file from the recorded
// parameters, so nothing large is stored twice).

export interface ExportRequest {
  usuarioId: number
  planId: number
  format: 'csv' | 'json' | 'zip'
  entity: 'entries' | 'plan'
  dateFrom?: string | null
  dateTo?: string | null
}

export interface ExportFile {
  /** Text for CSV/JSON; bytes for the ZIP of A1b. */
  content: string | Uint8Array
  mime: string
  filename: string
}

/** `metadata.jrs` de un asiento, sin pelearse con el tipo JSON de Kysely. */
function jrsOf(transaction: { metadata?: unknown }): Record<string, unknown> {
  const metadata = transaction.metadata
  if (!metadata || typeof metadata !== 'object') return {}
  const jrs = (metadata as Record<string, unknown>).jrs
  return jrs && typeof jrs === 'object' ? (jrs as Record<string, unknown>) : {}
}

export async function buildExportFile(
  db: Kysely<DB>,
  request: ExportRequest,
): Promise<ExportFile | null> {
  const plan = await db
    .selectFrom('diligent_plan')
    .selectAll()
    .where('id', '=', request.planId)
    .where('usuario_id', '=', request.usuarioId)
    .executeTakeFirst()
  if (!plan) return null

  const accounts = await db
    .selectFrom('diligent_account')
    .selectAll()
    .where('plan_id', '=', request.planId)
    .orderBy('codigo', 'asc')
    .execute()

  let transactionsQuery = db
    .selectFrom('diligent_transaction')
    .selectAll()
    .where('plan_id', '=', request.planId)
    .orderBy('fecha', 'asc')
    .orderBy('id', 'asc')
  if (request.dateFrom) transactionsQuery = transactionsQuery.where('fecha', '>=', request.dateFrom as never)
  if (request.dateTo) transactionsQuery = transactionsQuery.where('fecha', '<=', request.dateTo as never)
  const transactions = await transactionsQuery.execute()

  const ids = transactions.map((transaction) => transaction.id)
  const entries = ids.length
    ? await db
        .selectFrom('diligent_transaction_entry')
        .selectAll()
        .where('transaction_id', 'in', ids)
        .execute()
    : []

  const slug = plan.nombre.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `plan-${plan.id}`

  if (request.format === 'csv') {
    const accountById = new Map(accounts.map((account) => [account.id, account]))
    const content = entriesToCsv(
      transactions.flatMap((transaction) =>
        entries
          .filter((entry) => entry.transaction_id === transaction.id)
          .map((entry) => {
            const account = accountById.get(entry.account_id)
            return {
              fecha: String(transaction.fecha),
              tipo: transaction.tipo,
              descripcion: transaction.descripcion,
              codigo: account?.codigo ?? '',
              nombre: account?.nombre ?? '',
              amount: String(entry.amount),
              currency: entry.currency,
              transaction_id: transaction.transaction_id,
              // R-#309: la imputación al marco viaja también en el CSV.
              actividad: jrsOf(transaction).actividad as string | undefined,
              version_marco: jrsOf(transaction).version_marco as number | undefined,
              responsable: jrsOf(transaction).responsable as string | undefined,
            }
          }),
      ),
    )
    return { content, mime: 'text/csv; charset=utf-8', filename: `${slug}-entries.csv` }
  }

  const budgets = await db
    .selectFrom('diligent_budget')
    .selectAll()
    .where('plan_id', '=', request.planId)
    .execute()

  const business = buildBusinessExport({
      plan: {
        id: plan.id,
        usuario_id: plan.usuario_id,
        nombre: plan.nombre,
        tipo: plan.tipo,
        fecha_inicio: String(plan.fecha_inicio),
        fecha_fin: plan.fecha_fin ? String(plan.fecha_fin) : null,
        pais: plan.pais,
        moneda_principal: plan.moneda_principal as Moneda,
        estado: plan.estado,
        metadata: (plan.metadata ?? {}) as Record<string, unknown>,
      },
      accounts: accounts.map((account) => ({
        id: account.id,
        plan_id: account.plan_id,
        codigo: account.codigo,
        nombre: account.nombre,
        tipo: account.tipo as 'asset' | 'liability' | 'equity' | 'revenue' | 'expense',
        moneda: account.moneda as Moneda,
        is_active: account.is_active,
      })),
      budgets: budgets.map((budget) => ({
        id: budget.id,
        plan_id: budget.plan_id,
        nombre: budget.nombre,
        periodo: budget.periodo,
        fecha_inicio: String(budget.fecha_inicio),
        fecha_fin: String(budget.fecha_fin),
        moneda: budget.moneda as Moneda,
      })),
      transactions: transactions.map((transaction) => ({
        transaction_id: transaction.transaction_id,
        plan_id: transaction.plan_id,
        budget_id: transaction.budget_id,
        fecha: String(transaction.fecha),
        descripcion: transaction.descripcion,
        tipo: transaction.tipo as 'income' | 'expense' | 'transfer' | 'loan' | 'repayment',
        source: transaction.source as 'online' | 'offline',
        receipt_id: transaction.receipt_id,
        metadata: (transaction.metadata ?? {}) as Record<string, unknown>,
        entries: entries
          .filter((entry) => entry.transaction_id === transaction.id)
          .map((entry) => ({
            account_id: entry.account_id,
            amount: String(entry.amount),
            currency: entry.currency as Moneda,
          })),
      })),
    })

  const json = JSON.stringify(business, null, 2)

  if (request.format === 'json') {
    return { content: json, mime: 'application/json; charset=utf-8', filename: `${slug}-business.json` }
  }

  // ZIP (A1b): the JSON, the receipts referenced by the operations and a
  // manifest of hashes so a backup can be verified.
  const receiptIds = [
    ...new Set(transactions.map((transaction) => transaction.receipt_id).filter((id): id is number => id != null)),
  ]
  const receipts = receiptIds.length
    ? await db
        .selectFrom('anexo')
        .selectAll()
        .where('id', 'in', receiptIds)
        .where('usuario_id', '=', request.usuarioId)
        .execute()
    : []

  const files: Record<string, Uint8Array> = { 'business.json': strToU8(json) }
  const manifest: Array<{ anexo_id: number; sha256: string; mime: string; file_size: number; file: string }> = []
  for (const receipt of receipts) {
    const ext = receipt.mime.split('/')[1] ?? 'bin'
    const name = `receipts/${receipt.sha256}.${ext}`
    try {
      files[name] = new Uint8Array(await readFile(join(uploadRoot(), receipt.file_path)))
      manifest.push({
        anexo_id: receipt.id,
        sha256: receipt.sha256,
        mime: receipt.mime,
        file_size: Number(receipt.file_size),
        file: name,
      })
    } catch {
      // Un recibo cuyo archivo ya no está no rompe el respaldo: se informa en el
      // manifiesto con `missing`.
      manifest.push({
        anexo_id: receipt.id,
        sha256: receipt.sha256,
        mime: receipt.mime,
        file_size: Number(receipt.file_size),
        file: `missing:${receipt.sha256}`,
      })
    }
  }
  // R-#309 §3.1: el paquete de auditoría lleva la bitácora del proyecto; es lo que
  // un auditor externo revisa junto con los hashes de los recibos.
  const audit = await db
    .selectFrom('diligent_audit')
    .selectAll()
    .where('plan_id', '=', plan.id)
    .orderBy('created_at', 'asc')
    .orderBy('id', 'asc')
    .execute()
  files['auditoria.json'] = strToU8(
    JSON.stringify({ version: 1, plan_id: plan.id, exportedAt: business.exportedAt, audit }, null, 2),
  )

  files['MANIFEST.json'] = strToU8(
    JSON.stringify({ version: 1, exportedAt: business.exportedAt, plan_id: plan.id, receipts: manifest }, null, 2),
  )

  return {
    content: zipSync(files, { level: 6 }),
    mime: 'application/zip',
    filename: `${slug}-business.zip`,
  }
}
