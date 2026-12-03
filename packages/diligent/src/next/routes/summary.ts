// GET /api/diligent/summary?plan_id=N&from=&to= — aggregates for ONE project.
// Computed from the entries, never stored (R-#258 §3.9, §3.10.4).

import { NextRequest, NextResponse } from 'next/server'
import { sql } from 'kysely'
import { requirePlan } from '../../server/repo.js'

import { jrsFrameOf, jrsReport } from '../../jrs.js'
import { diligentDeps, walletHintOf } from '../config.js'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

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

    const from = params.get('from')
    const to = params.get('to')
    if (from && !DATE_RE.test(from)) {
      return NextResponse.json({ error: 'from must be YYYY-MM-DD' }, { status: 400 })
    }
    if (to && !DATE_RE.test(to)) {
      return NextResponse.json({ error: 'to must be YYYY-MM-DD' }, { status: 400 })
    }

    // R-#309 §3: informe del marco lógico (presupuesto vs ejecutado por actividad y
    // resultado) calculado en el servidor, para no depender de la lista paginada.
    const by = params.get('by')
    if (by) {
      if (by !== 'activity') {
        return NextResponse.json({ error: 'by must be activity', code: 'invalid-by' }, { status: 400 })
      }
      const frame = jrsFrameOf(plan.metadata)
      if (!frame) {
        return NextResponse.json(
          { error: 'This project has no logical framework', code: 'no-frame' },
          { status: 400 },
        )
      }
      let transactions = db
        .selectFrom('diligent_transaction')
        .selectAll()
        .where('plan_id', '=', planId)
      if (from) transactions = transactions.where(sql<boolean>`fecha >= ${from}::date`)
      if (to) transactions = transactions.where(sql<boolean>`fecha <= ${to}::date`)
      const rows = await transactions.execute()
      const ids = rows.map((row) => row.id)
      const entries = ids.length
        ? await db
            .selectFrom('diligent_transaction_entry')
            .selectAll()
            .where('transaction_id', 'in', ids)
            .execute()
        : []
      const stored = rows.map((row) => ({
        ...row,
        entries: entries.filter((entry) => entry.transaction_id === row.id),
      }))
      const report = jrsReport(frame, stored as never)
      return NextResponse.json({ plan_id: planId, jrs: report })
    }

    const withDates = <T extends { where: (expr: unknown) => T }>(query: T): T => {
      let filtered = query
      if (from) filtered = filtered.where(sql<boolean>`t.fecha >= ${from}::date`)
      if (to) filtered = filtered.where(sql<boolean>`t.fecha <= ${to}::date`)
      return filtered
    }

    const base = db
      .selectFrom('diligent_transaction_entry as e')
      .innerJoin('diligent_transaction as t', 't.id', 'e.transaction_id')
      .innerJoin('diligent_account as a', 'a.id', 'e.account_id')
      .where('t.plan_id', '=', planId)

    const byType = await withDates(
      base
        .select([
          'e.currency as currency',
          'a.tipo as tipo',
          sql<string>`sum(e.amount)`.as('total'),
        ])
        .groupBy(['e.currency', 'a.tipo']),
    ).execute()

    const byAccount = await withDates(
      base
        .select([
          'a.id as account_id',
          'a.codigo as codigo',
          'a.nombre as nombre',
          'a.tipo as tipo',
          'e.currency as currency',
          sql<string>`sum(e.amount)`.as('balance'),
        ])
        .groupBy(['a.id', 'a.codigo', 'a.nombre', 'a.tipo', 'e.currency']),
    ).execute()

    const currencies = new Map<string, {
      currency: string
      income: number
      expenses: number
      assets: number
      liabilities: number
      equity: number
    }>()
    for (const row of byType) {
      const total = Number(row.total ?? 0)
      const entry = currencies.get(row.currency) ?? {
        currency: row.currency,
        income: 0,
        expenses: 0,
        assets: 0,
        liabilities: 0,
        equity: 0,
      }
      // Revenue is credit: it carries a negative amount. Expense is debit.
      if (row.tipo === 'revenue') entry.income += -total
      else if (row.tipo === 'expense') entry.expenses += total
      else if (row.tipo === 'asset') entry.assets += total
      else if (row.tipo === 'liability') entry.liabilities += -total
      else if (row.tipo === 'equity') entry.equity += -total
      currencies.set(row.currency, entry)
    }

    const round = (value: number) => Math.round(value * 100) / 100

    return NextResponse.json({
      plan_id: planId,
      from: from ?? null,
      to: to ?? null,
      currencies: [...currencies.values()]
        .map((entry) => ({
          ...entry,
          income: round(entry.income),
          expenses: round(entry.expenses),
          assets: round(entry.assets),
          liabilities: round(entry.liabilities),
          equity: round(entry.equity),
          result: round(entry.income - entry.expenses),
        }))
        .sort((a, b) => a.currency.localeCompare(b.currency)),
      accounts: byAccount.map((row) => ({
        account_id: row.account_id,
        codigo: row.codigo,
        nombre: row.nombre,
        tipo: row.tipo,
        currency: row.currency,
        balance: round(Number(row.balance ?? 0)),
      })),
    })
  } catch (error) {
    console.error('[diligent/summary] GET failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
