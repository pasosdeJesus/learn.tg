// GET  /api/diligent/budgets?plan_id=N — budgets of one project.
// POST /api/diligent/budgets — create a budget (header + optional lines).

import { NextRequest, NextResponse } from 'next/server'
import { PERIODOS } from '../../validate.js'
import { MONEDAS } from '../../money.js'
import { accountBelongsToPlan, requirePlan } from '../../server/repo.js'
import { diligentDeps, walletHintOf } from '../config.js'


const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const AMOUNT_RE = /^-?\d{1,12}(\.\d{1,2})?$/

// Next's generated route types reject extra named exports from a `route.ts`.
interface BudgetLineInput {
  account_id: number
  monto_presupuestado: string
}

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

    const planId = Number.parseInt(req.nextUrl.searchParams.get('plan_id') || '', 10)
    if (!Number.isInteger(planId) || planId <= 0) {
      return NextResponse.json(
        { error: 'plan_id is required', code: 'missing-plan' },
        { status: 400 },
      )
    }
    const plan = await requirePlan(db, auth.usuario.id, planId)
    if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const budgets = await db
      .selectFrom('diligent_budget')
      .selectAll()
      .where('plan_id', '=', planId)
      .orderBy('fecha_inicio', 'desc')
      .execute()

    return NextResponse.json({ budgets })
  } catch (error) {
    console.error('[diligent/budgets] GET failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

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

    const planId = Number(input.plan_id)
    if (!Number.isInteger(planId) || planId <= 0) {
      return NextResponse.json({ error: 'plan_id is required' }, { status: 400 })
    }
    const plan = await requirePlan(db, auth.usuario.id, planId)
    if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (plan.estado === 'cerrado') {
      return NextResponse.json({ error: 'This project is closed' }, { status: 409 })
    }

    const nombre = typeof input.nombre === 'string' ? input.nombre.trim() : ''
    if (!nombre || nombre.length > 255) {
      return NextResponse.json({ error: 'nombre is required' }, { status: 400 })
    }
    const periodo = String(input.periodo ?? '')
    if (!PERIODOS.includes(periodo as (typeof PERIODOS)[number])) {
      return NextResponse.json(
        { error: `periodo must be one of ${PERIODOS.join(', ')}` },
        { status: 400 },
      )
    }
    const fechaInicio = String(input.fecha_inicio ?? '')
    const fechaFin = String(input.fecha_fin ?? '')
    if (!DATE_RE.test(fechaInicio) || !DATE_RE.test(fechaFin)) {
      return NextResponse.json({ error: 'fecha_inicio/fecha_fin must be YYYY-MM-DD' }, { status: 400 })
    }
    const moneda = String(input.moneda ?? 'SLE')
    if (!MONEDAS.includes(moneda as (typeof MONEDAS)[number])) {
      return NextResponse.json({ error: 'moneda must be SLE or USD' }, { status: 400 })
    }

    const rawLines = Array.isArray(input.lineas) ? input.lineas : []
    const lines: BudgetLineInput[] = []
    for (const item of rawLines) {
      const line = (item ?? {}) as Record<string, unknown>
      const accountId = Number(line.account_id)
      const monto = String(line.monto_presupuestado ?? '')
      if (!Number.isInteger(accountId) || accountId <= 0) {
        return NextResponse.json({ error: 'Each line needs account_id' }, { status: 400 })
      }
      if (!AMOUNT_RE.test(monto)) {
        return NextResponse.json(
          { error: `Amount "${monto}" must have at most two decimals` },
          { status: 400 },
        )
      }
      lines.push({ account_id: accountId, monto_presupuestado: monto })
    }
    if (lines.length > 0) {
      const ids = [...new Set(lines.map((line) => line.account_id))]
      if (!(await accountBelongsToPlan(db, planId, ids))) {
        return NextResponse.json(
          { error: 'Every account must belong to this project', code: 'wrong-plan-account' },
          { status: 400 },
        )
      }
    }

    const budget = await db.transaction().execute(async (trx) => {
      const created = await trx
        .insertInto('diligent_budget')
        .values({
          plan_id: planId,
          usuario_id: auth.usuario.id,
          nombre,
          periodo,
          fecha_inicio: fechaInicio,
          fecha_fin: fechaFin,
          moneda,
        })
        .returningAll()
        .executeTakeFirstOrThrow()

      if (lines.length > 0) {
        await trx
          .insertInto('diligent_budget_line')
          .values(
            lines.map((line) => ({
              budget_id: created.id,
              account_id: line.account_id,
              monto_presupuestado: line.monto_presupuestado,
              moneda,
            })),
          )
          .execute()
      }
      return created
    })

    return NextResponse.json({ budget }, { status: 201 })
  } catch (error) {
    console.error('[diligent/budgets] POST failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
