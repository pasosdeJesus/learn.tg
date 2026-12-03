// GET  /api/diligent/entries?plan_id=N — paged operations of one project.
// POST /api/diligent/entries — record one operation or a batch from the offline
//      queue, answering per item: accepted | duplicate | rejected (R-#258 §4.2).

import { NextRequest, NextResponse } from 'next/server'
import { sql } from 'kysely'
import { validateTransaction } from '../../validate.js'
import { accountBelongsToPlan, budgetBelongsToPlan, requirePlan } from '../../server/repo.js'

import { jrsFrameOf, validateJrsEntry, type JrsEntryMeta } from '../../jrs.js'
import { writeAudit } from '../../audit.js'
import { diligentDeps, walletHintOf } from '../config.js'

export async function GET(req: NextRequest) {
  try {
    const db = diligentDeps().db()
    const auth = await diligentDeps().authenticate(req, walletHintOf(req))
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!diligentDeps().allowed!(auth.billetera?.billetera ?? null)) {
      return NextResponse.json(
        { error: 'Diligent Records is not available for this account', code: 'not-allowlisted' },
        { status: 403 },
      )
    }

    const params = req.nextUrl.searchParams
    const planId = Number.parseInt(params.get('plan_id') || '', 10)
    if (!Number.isInteger(planId) || planId <= 0) {
      return NextResponse.json(
        { error: 'plan_id is required', code: 'missing-plan' },
        { status: 400 },
      )
    }
    const plan = await requirePlan(db, auth.usuario.id, planId)
    if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const limit = Math.min(Math.max(Number.parseInt(params.get('limit') || '100', 10) || 100, 1), 500)
    const offset = Math.max(Number.parseInt(params.get('offset') || '0', 10) || 0, 0)
    const from = params.get('from')
    const to = params.get('to')
    const budgetId = Number.parseInt(params.get('budget_id') || '', 10)

    let query = db
      .selectFrom('diligent_transaction')
      .selectAll()
      .where('plan_id', '=', planId)

    if (from) query = query.where(sql<boolean>`diligent_transaction.fecha >= ${from}::date`)
    if (to) query = query.where(sql<boolean>`diligent_transaction.fecha <= ${to}::date`)
    if (Number.isInteger(budgetId) && budgetId > 0) query = query.where('budget_id', '=', budgetId)

    query = query.orderBy('fecha', 'desc').orderBy('id', 'desc').limit(limit).offset(offset)

    const transactions = await query.execute()
    const ids = transactions.map((tx) => tx.id)
    const entries = ids.length
      ? await db
          .selectFrom('diligent_transaction_entry')
          .selectAll()
          .where('transaction_id', 'in', ids)
          .execute()
      : []

    return NextResponse.json({
      transactions: transactions.map((tx) => ({
        ...tx,
        entries: entries.filter((entry) => entry.transaction_id === tx.id),
      })),
      limit,
      offset,
    })
  } catch (error) {
    console.error('[diligent/entries] GET failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

interface BatchResult {
  transaction_id: string | null
  status: 'accepted' | 'duplicate' | 'rejected'
  code?: string
  message?: string
  id?: number
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid body' }, { status: 400 })
    }
    const payload = body as Record<string, unknown>

    const db = diligentDeps().db()
    const auth = await diligentDeps().authenticate(req, String(payload.walletAddress || walletHintOf(req)))
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!diligentDeps().allowed!(auth.billetera?.billetera ?? null)) {
      return NextResponse.json(
        { error: 'Diligent Records is not available for this account', code: 'not-allowlisted' },
        { status: 403 },
      )
    }

    // The offline queue sends `items: [...]`; a single form sends the object or
    // `{ item: {...} }`. All three shapes answer the same way.
    const items: unknown[] = Array.isArray(payload.items)
      ? payload.items
      : payload.item
        ? [payload.item]
        : [payload]

    const results: BatchResult[] = []
    for (const raw of items) {
      const candidate = raw as Record<string, unknown> | null
      const parsed = validateTransaction(raw)
      if (!parsed.ok) {
        results.push({
          transaction_id: typeof candidate?.transaction_id === 'string' ? candidate.transaction_id : null,
          status: 'rejected',
          code: parsed.code,
          message: parsed.message,
        })
        continue
      }
      const tx = parsed.value

      const plan = await requirePlan(db, auth.usuario.id, tx.plan_id)
      if (!plan) {
        results.push({
          transaction_id: tx.transaction_id,
          status: 'rejected',
          code: 'plan-not-found',
          message: 'The project does not exist or belongs to another account.',
        })
        continue
      }
      if (plan.estado === 'cerrado') {
        results.push({
          transaction_id: tx.transaction_id,
          status: 'rejected',
          code: 'plan-closed',
          message: 'This project is closed; reopen it before recording entries.',
        })
        continue
      }

      // R-#309 §1.1: en un proyecto con marco lógico, el asiento se valida contra su
      // versión y su equipo (actividad obligatoria en egresos, responsable conocido).
      const jrsFrame = jrsFrameOf(plan.metadata ?? null)
      let jrsValue: JrsEntryMeta | null = null
      if (jrsFrame) {
        const check = validateJrsEntry(jrsFrame, tx.metadata ?? {}, tx.fecha, tx.tipo)
        if (!check.ok) {
          results.push({
            transaction_id: tx.transaction_id,
            status: 'rejected',
            code: check.code,
            message: check.message,
          })
          continue
        }
        jrsValue = check.value
      }
      if (tx.budget_id != null && !(await budgetBelongsToPlan(db, tx.plan_id, tx.budget_id))) {
        results.push({
          transaction_id: tx.transaction_id,
          status: 'rejected',
          code: 'wrong-plan-budget',
          message: 'The budget belongs to another project.',
        })
        continue
      }
      const accountIds = tx.entries.map((entry) => entry.account_id)
      if (!(await accountBelongsToPlan(db, tx.plan_id, accountIds))) {
        results.push({
          transaction_id: tx.transaction_id,
          status: 'rejected',
          code: 'wrong-plan-account',
          message: 'Every line must use an account of this project.',
        })
        continue
      }

      try {
        const id = await db.transaction().execute(async (trx) => {
          const created = await trx
            .insertInto('diligent_transaction')
            .values({
              usuario_id: auth.usuario.id,
              transaction_id: tx.transaction_id,
              plan_id: tx.plan_id,
              budget_id: tx.budget_id ?? null,
              fecha: tx.fecha,
              descripcion: tx.descripcion ?? null,
              tipo: tx.tipo,
              source: tx.source ?? 'online',
              receipt_id: tx.receipt_id ?? null,
              metadata: (jrsFrame
                ? {
                    ...(tx.metadata ?? {}),
                    jrs: {
                      ...((tx.metadata ?? {}).jrs as Record<string, unknown> | undefined ?? {}),
                      actividad: jrsValue?.actividad ?? '',
                      resultado: jrsValue?.resultado ?? null,
                      version_marco: jrsValue?.version ?? null,
                      responsable: jrsValue?.responsable ?? null,
                    },
                  }
                : (tx.metadata ?? {})) as never,
            })
            .returning(['id'])
            .executeTakeFirstOrThrow()

          await trx
            .insertInto('diligent_transaction_entry')
            .values(
              tx.entries.map((entry) => ({
                transaction_id: created.id,
                account_id: entry.account_id,
                amount: entry.amount,
                currency: entry.currency,
              })),
            )
            .execute()

          // R-#309 §3.1: misma transacción que el asiento; sin bitácora no hay
          // asiento (auditoría externa de JRS).
          await writeAudit(trx, {
            usuarioId: auth.usuario.id,
            planId: tx.plan_id,
            accion: 'created',
            entidad: 'transaction',
            entidadId: created.id,
            datos: {
              transaction_id: tx.transaction_id,
              fecha: tx.fecha,
              tipo: tx.tipo,
              lineas: tx.entries.length,
              version_marco: jrsValue?.version ?? null,
              responsable: jrsValue?.responsable ?? null,
            },
          })

          return created.id
        })
        results.push({ transaction_id: tx.transaction_id, status: 'accepted', id })
      } catch (error) {
        const code = (error as { code?: string }).code
        if (code === '23505') {
          // §4.2: an existing transaction_id is answered as duplicate and the
          // stored transaction is not touched.
          results.push({ transaction_id: tx.transaction_id, status: 'duplicate' })
          continue
        }
        console.error('[diligent/entries] insert failed:', error)
        results.push({
          transaction_id: tx.transaction_id,
          status: 'rejected',
          code: 'server-error',
          message: 'The entry could not be stored.',
        })
      }
    }

    const summary = {
      accepted: results.filter((result) => result.status === 'accepted').length,
      duplicate: results.filter((result) => result.status === 'duplicate').length,
      rejected: results.filter((result) => result.status === 'rejected').length,
    }

    return NextResponse.json({ results, summary })
  } catch (error) {
    console.error('[diligent/entries] POST failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
