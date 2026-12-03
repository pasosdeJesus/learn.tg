// POST /api/diligent/import — load a business JSON into the light edition
// (R-#258 §4.9). It always creates a **new** project, so importing twice never
// mixes books; account ids are remapped by code+currency and every transaction
// gets a fresh `transaction_id` (the idempotency key is global, §3.10.3).

import { NextRequest, NextResponse } from 'next/server'
import { validateTransaction } from '../../validate.js'

import { parseBusinessExport } from '../../export.js'
import { diligentDeps, walletHintOf } from '../config.js'

export async function POST(req: NextRequest) {
  try {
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

    const parsed = parseBusinessExport(input.business ?? input)
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.message, code: parsed.code }, { status: 400 })
    }
    const business = parsed.value

    const result = await db.transaction().execute(async (trx) => {
      const plan = await trx
        .insertInto('diligent_plan')
        .values({
          usuario_id: auth.usuario.id,
          nombre: `${business.plan.nombre} (imported)`.slice(0, 255),
          tipo: business.plan.tipo ?? 'business',
          fecha_inicio: business.plan.fecha_inicio,
          fecha_fin: business.plan.fecha_fin ?? null,
          pais: business.plan.pais,
          moneda_principal: business.plan.moneda_principal ?? 'SLE',
          estado: 'en_curso',
          metadata: { simple_mode: true, imported_from: business.exportedAt },
        })
        .returning(['id'])
        .executeTakeFirstOrThrow()

      // old account id → new account id
      const accountMap = new Map<number, number>()
      for (const account of business.accounts) {
        const created = await trx
          .insertInto('diligent_account')
          .values({
            plan_id: plan.id,
            usuario_id: auth.usuario.id,
            codigo: account.codigo,
            nombre: account.nombre,
            tipo: account.tipo,
            moneda: account.moneda,
            es_personalizada: true,
            is_active: account.is_active ?? true,
          })
          .returning(['id'])
          .executeTakeFirstOrThrow()
        accountMap.set(account.id, created.id)
      }

      for (const budget of business.budgets ?? []) {
        await trx
          .insertInto('diligent_budget')
          .values({
            plan_id: plan.id,
            usuario_id: auth.usuario.id,
            nombre: budget.nombre.slice(0, 255),
            periodo: budget.periodo,
            fecha_inicio: budget.fecha_inicio,
            fecha_fin: budget.fecha_fin,
            moneda: budget.moneda,
          })
          .execute()
      }

      let imported = 0
      let skipped = 0
      for (const transaction of business.transactions) {
        const entries = transaction.entries.map((entry) => ({
          account_id: accountMap.get(entry.account_id) ?? 0,
          amount: entry.amount,
          currency: entry.currency,
        }))
        const checked = validateTransaction({
          transaction_id: crypto.randomUUID(),
          plan_id: plan.id,
          fecha: transaction.fecha,
          descripcion: transaction.descripcion ?? null,
          tipo: transaction.tipo,
          source: 'online',
          metadata: { imported: true },
          entries,
        })
        if (!checked.ok) {
          skipped += 1
          continue
        }
        const created = await trx
          .insertInto('diligent_transaction')
          .values({
            usuario_id: auth.usuario.id,
            transaction_id: checked.value.transaction_id,
            plan_id: plan.id,
            fecha: checked.value.fecha,
            descripcion: checked.value.descripcion ?? null,
            tipo: checked.value.tipo,
            source: 'online',
            metadata: checked.value.metadata as never,
          })
          .returning(['id'])
          .executeTakeFirstOrThrow()
        await trx
          .insertInto('diligent_transaction_entry')
          .values(
            checked.value.entries.map((entry) => ({
              transaction_id: created.id,
              account_id: entry.account_id,
              amount: entry.amount,
              currency: entry.currency,
            })),
          )
          .execute()
        imported += 1
      }

      return {
        plan_id: plan.id,
        accounts: accountMap.size,
        budgets: (business.budgets ?? []).length,
        transactions: imported,
        skipped,
      }
    })

    return NextResponse.json({ imported: result }, { status: 201 })
  } catch (error) {
    console.error('[diligent/import] POST failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
