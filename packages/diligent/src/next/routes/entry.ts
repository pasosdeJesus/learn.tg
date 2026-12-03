import type { Kysely } from 'kysely'
// GET    /api/diligent/entries/[id] — one operation with its lines.
// PATCH  /api/diligent/entries/[id] — replace its lines (double entry rechecked).
// DELETE /api/diligent/entries/[id] — remove the operation and its lines.

import { NextRequest, NextResponse } from 'next/server'
import { TX_TIPOS, validateTransaction } from '../../validate.js'
import { accountBelongsToPlan, requirePlan } from '../../server/repo.js'

import { writeAudit } from '../../audit.js'
import { diligentDeps, walletHintOf } from '../config.js'

async function ownedTransaction(
  db: Kysely<any>,
  usuarioId: number,
  id: number,
) {
  return db
    .selectFrom('diligent_transaction')
    .selectAll()
    .where('id', '=', id)
    .where('usuario_id', '=', usuarioId)
    .executeTakeFirst()
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const txId = Number.parseInt(id, 10)
    if (!Number.isInteger(txId) || txId <= 0) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }
    const db = diligentDeps().db()
    const auth = await diligentDeps().authenticate(req, walletHintOf(req))
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!diligentDeps().allowed!(auth.billetera?.billetera ?? null)) {
      return NextResponse.json(
        { error: 'Diligent Records is not available for this account', code: 'not-allowlisted' },
        { status: 403 },
      )
    }

    const transaction = await ownedTransaction(db, auth.usuario.id, txId)
    if (!transaction) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const entries = await db
      .selectFrom('diligent_transaction_entry')
      .selectAll()
      .where('transaction_id', '=', txId)
      .execute()

    return NextResponse.json({ transaction: { ...transaction, entries } })
  } catch (error) {
    console.error('[diligent/entries/:id] GET failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const txId = Number.parseInt(id, 10)
    if (!Number.isInteger(txId) || txId <= 0) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid body' }, { status: 400 })
    }
    const input = body as Record<string, unknown>

    const db = diligentDeps().db()
    const auth = await diligentDeps().authenticate(req, String(input.walletAddress || walletHintOf(req)))
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!diligentDeps().allowed!(auth.billetera?.billetera ?? null)) {
      return NextResponse.json(
        { error: 'Diligent Records is not available for this account', code: 'not-allowlisted' },
        { status: 403 },
      )
    }

    const transaction = await ownedTransaction(db, auth.usuario.id, txId)
    if (!transaction) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (transaction.source === 'offline') {
      return NextResponse.json(
        { error: 'An entry still in the offline queue cannot be edited here' },
        { status: 409 },
      )
    }

    // The lines are replaced as a whole, so the same double-entry validation
    // runs again (the client cannot smuggle an unbalanced edit).
    const candidate = {
      transaction_id: transaction.transaction_id,
      plan_id: transaction.plan_id,
      budget_id: input.budget_id !== undefined ? input.budget_id : transaction.budget_id,
      fecha: input.fecha ?? transaction.fecha,
      descripcion: input.descripcion !== undefined ? input.descripcion : transaction.descripcion,
      tipo: input.tipo ?? transaction.tipo,
      source: transaction.source,
      receipt_id: input.receipt_id !== undefined ? input.receipt_id : transaction.receipt_id,
      metadata: input.metadata ?? transaction.metadata,
      entries: input.entries,
    }
    const parsed = validateTransaction(candidate)
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.message, code: parsed.code }, { status: 400 })
    }
    const tx = parsed.value
    if (!TX_TIPOS.includes(tx.tipo)) {
      return NextResponse.json({ error: 'Invalid tipo' }, { status: 400 })
    }
    const plan = await requirePlan(db, auth.usuario.id, tx.plan_id)
    if (!plan || plan.estado === 'cerrado') {
      return NextResponse.json({ error: 'Project not editable' }, { status: 409 })
    }
    if (!(await accountBelongsToPlan(db, tx.plan_id, tx.entries.map((entry) => entry.account_id)))) {
      return NextResponse.json({ error: 'Wrong project account' }, { status: 400 })
    }

    const updated = await db.transaction().execute(async (trx) => {
      await trx
        .updateTable('diligent_transaction')
        .set({
          fecha: tx.fecha,
          descripcion: tx.descripcion ?? null,
          tipo: tx.tipo,
          budget_id: tx.budget_id ?? null,
          receipt_id: tx.receipt_id ?? null,
          metadata: (tx.metadata ?? {}) as never,
          updated_at: new Date(),
        } as never)
        .where('id', '=', txId)
        .execute()

      await trx
        .deleteFrom('diligent_transaction_entry')
        .where('transaction_id', '=', txId)
        .execute()

      await trx
        .insertInto('diligent_transaction_entry')
        .values(
          tx.entries.map((entry) => ({
            transaction_id: txId,
            account_id: entry.account_id,
            amount: entry.amount,
            currency: entry.currency,
          })),
        )
        .execute()

      // R-#309 §3.1: la edición y su rastro se confirman juntos.
      await writeAudit(trx, {
        usuarioId: auth.usuario.id,
        planId: tx.plan_id,
        accion: 'updated',
        entidad: 'transaction',
        entidadId: txId,
        datos: {
          transaction_id: transaction.transaction_id,
          fecha: tx.fecha,
          tipo: tx.tipo,
          lineas: tx.entries.length,
          version_marco: ((tx.metadata ?? {}).jrs as Record<string, unknown> | undefined)?.version_marco ?? null,
        },
      })

      const entries = await trx
        .selectFrom('diligent_transaction_entry')
        .selectAll()
        .where('transaction_id', '=', txId)
        .execute()
      return entries
    })

    return NextResponse.json({ updated: txId, entries: updated })
  } catch (error) {
    console.error('[diligent/entries/:id] PATCH failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const txId = Number.parseInt(id, 10)
    if (!Number.isInteger(txId) || txId <= 0) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }
    const db = diligentDeps().db()
    const auth = await diligentDeps().authenticate(req, walletHintOf(req))
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!diligentDeps().allowed!(auth.billetera?.billetera ?? null)) {
      return NextResponse.json(
        { error: 'Diligent Records is not available for this account', code: 'not-allowlisted' },
        { status: 403 },
      )
    }

    const transaction = await ownedTransaction(db, auth.usuario.id, txId)
    if (!transaction) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    // R-#309 §3.1: el borrado deja rastro; si la bitácora falla, no se borra.
    await db.transaction().execute(async (trx) => {
      await trx.deleteFrom('diligent_transaction').where('id', '=', txId).execute()
      await writeAudit(trx, {
        usuarioId: auth.usuario.id,
        planId: transaction.plan_id,
        accion: 'deleted',
        entidad: 'transaction',
        entidadId: txId,
        datos: {
          transaction_id: transaction.transaction_id,
          fecha: transaction.fecha,
          tipo: transaction.tipo,
        },
      })
    })
    return NextResponse.json({ deleted: txId })
  } catch (error) {
    console.error('[diligent/entries/:id] DELETE failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
