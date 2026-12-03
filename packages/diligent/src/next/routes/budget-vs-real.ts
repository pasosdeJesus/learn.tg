// GET /api/diligent/budget-vs-real?plan_id=N&budget_id=M — budget per account
// against what the entries say, for ONE project (R-#258 §5, §3.10.4).

import { NextRequest, NextResponse } from 'next/server'
import { sql } from 'kysely'
import { requirePlan } from '../../server/repo.js'
import { diligentDeps, walletHintOf } from '../config.js'


const round = (value: number) => Math.round(value * 100) / 100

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
    const budgetId = Number.parseInt(params.get('budget_id') || '', 10)
    if (!Number.isInteger(planId) || planId <= 0) {
      return NextResponse.json(
        { error: 'plan_id is required', code: 'missing-plan' },
        { status: 400 },
      )
    }
    if (!Number.isInteger(budgetId) || budgetId <= 0) {
      return NextResponse.json(
        { error: 'budget_id is required', code: 'missing-budget' },
        { status: 400 },
      )
    }
    const plan = await requirePlan(db, auth.usuario.id, planId)
    if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const budget = await db
      .selectFrom('diligent_budget')
      .selectAll()
      .where('id', '=', budgetId)
      .where('plan_id', '=', planId)
      .executeTakeFirst()
    if (!budget) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const lines = await db
      .selectFrom('diligent_budget_line as l')
      .innerJoin('diligent_account as a', 'a.id', 'l.account_id')
      .select([
        'l.id as id',
        'l.account_id as account_id',
        'a.codigo as codigo',
        'a.nombre as nombre',
        'a.tipo as tipo',
        'l.monto_presupuestado as budgeted',
        'l.moneda as currency',
        sql<string>`coalesce((
          select sum(e.amount)
          from diligent_transaction_entry e
          join diligent_transaction t on t.id = e.transaction_id
          where e.account_id = l.account_id
            and t.plan_id = ${planId}
            and t.fecha >= ${budget.fecha_inicio}
            and t.fecha <= ${budget.fecha_fin}
            and e.currency = l.moneda
        ), 0)`.as('actual'),
      ])
      .where('l.budget_id', '=', budgetId)
      .orderBy('a.codigo', 'asc')
      .execute()

    return NextResponse.json({
      budget,
      lines: lines.map((line) => {
        const budgeted = Number(line.budgeted ?? 0)
        const actual = Number(line.actual ?? 0)
        return {
          id: line.id,
          account_id: line.account_id,
          codigo: line.codigo,
          nombre: line.nombre,
          tipo: line.tipo,
          currency: line.currency,
          budgeted: round(budgeted),
          actual: round(actual),
          difference: round(budgeted - actual),
        }
      }),
    })
  } catch (error) {
    console.error('[diligent/budget-vs-real] GET failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
