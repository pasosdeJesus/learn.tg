import type { Kysely } from 'kysely'
// GET    /api/diligent/budgets/[id] — budget with its lines.
// PATCH  /api/diligent/budgets/[id] — edit the header and/or replace the lines.
// DELETE /api/diligent/budgets/[id] — remove the budget (lines cascade).

import { NextRequest, NextResponse } from 'next/server'
import { PERIODOS } from '../../validate.js'
import { MONEDAS } from '../../money.js'
import { accountBelongsToPlan, requirePlan } from '../../server/repo.js'
import { diligentDeps, walletHintOf } from '../config.js'


const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const AMOUNT_RE = /^-?\d{1,12}(\.\d{1,2})?$/

async function ownedBudget(
  db: Kysely<any>,
  usuarioId: number,
  id: number,
) {
  const budget = await db
    .selectFrom('diligent_budget')
    .selectAll()
    .where('id', '=', id)
    .where('usuario_id', '=', usuarioId)
    .executeTakeFirst()
  return budget
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const budgetId = Number.parseInt(id, 10)
    if (!Number.isInteger(budgetId) || budgetId <= 0) {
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

    const budget = await ownedBudget(db, auth.usuario.id, budgetId)
    if (!budget) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const lines = await db
      .selectFrom('diligent_budget_line')
      .selectAll()
      .where('budget_id', '=', budgetId)
      .execute()

    return NextResponse.json({ budget: { ...budget, lines } })
  } catch (error) {
    console.error('[diligent/budgets/:id] GET failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const budgetId = Number.parseInt(id, 10)
    if (!Number.isInteger(budgetId) || budgetId <= 0) {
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

    const budget = await ownedBudget(db, auth.usuario.id, budgetId)
    if (!budget) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const plan = await requirePlan(db, auth.usuario.id, budget.plan_id)
    if (!plan || plan.estado === 'cerrado') {
      return NextResponse.json({ error: 'Project not editable' }, { status: 409 })
    }

    const updates: Record<string, unknown> = {}
    if (input.nombre !== undefined) {
      const nombre = String(input.nombre).trim()
      if (!nombre) return NextResponse.json({ error: 'nombre cannot be empty' }, { status: 400 })
      updates.nombre = nombre
    }
    if (input.periodo !== undefined) {
      if (!PERIODOS.includes(input.periodo as never)) {
        return NextResponse.json({ error: 'Invalid periodo' }, { status: 400 })
      }
      updates.periodo = input.periodo
    }
    for (const key of ['fecha_inicio', 'fecha_fin'] as const) {
      if (input[key] !== undefined) {
        if (!DATE_RE.test(String(input[key]))) {
          return NextResponse.json({ error: `${key} must be YYYY-MM-DD` }, { status: 400 })
        }
        updates[key] = input[key]
      }
    }
    if (input.moneda !== undefined) {
      if (!MONEDAS.includes(input.moneda as never)) {
        return NextResponse.json({ error: 'Invalid moneda' }, { status: 400 })
      }
      updates.moneda = input.moneda
    }

    const rawLines = Array.isArray(input.lineas) ? input.lineas : null
    const lines: Array<{ account_id: number; monto_presupuestado: string }> = []
    if (rawLines) {
      for (const item of rawLines) {
        const line = (item ?? {}) as Record<string, unknown>
        const accountId = Number(line.account_id)
        const monto = String(line.monto_presupuestado ?? '')
        if (!Number.isInteger(accountId) || accountId <= 0) {
          return NextResponse.json({ error: 'Each line needs account_id' }, { status: 400 })
        }
        if (!AMOUNT_RE.test(monto)) {
          return NextResponse.json({ error: `Amount "${monto}" is not valid` }, { status: 400 })
        }
        lines.push({ account_id: accountId, monto_presupuestado: monto })
      }
      if (lines.length > 0) {
        const ids = [...new Set(lines.map((line) => line.account_id))]
        if (!(await accountBelongsToPlan(db, budget.plan_id, ids))) {
          return NextResponse.json(
            { error: 'Every account must belong to this project', code: 'wrong-plan-account' },
            { status: 400 },
          )
        }
      }
    }

    if (Object.keys(updates).length === 0 && !rawLines) {
      return NextResponse.json({ error: 'Nothing to update' }, { status: 400 })
    }

    const updated = await db.transaction().execute(async (trx) => {
      if (Object.keys(updates).length > 0) {
        await trx
          .updateTable('diligent_budget')
          .set({ ...updates, updated_at: new Date() } as never)
          .where('id', '=', budgetId)
          .execute()
      }
      if (rawLines) {
        await trx.deleteFrom('diligent_budget_line').where('budget_id', '=', budgetId).execute()
        if (lines.length > 0) {
          await trx
            .insertInto('diligent_budget_line')
            .values(
              lines.map((line) => ({
                budget_id: budgetId,
                account_id: line.account_id,
                monto_presupuestado: line.monto_presupuestado,
                moneda: String(updates.moneda ?? budget.moneda),
              })),
            )
            .execute()
        }
      }
      return trx
        .selectFrom('diligent_budget')
        .selectAll()
        .where('id', '=', budgetId)
        .executeTakeFirstOrThrow()
    })

    return NextResponse.json({ budget: updated })
  } catch (error) {
    console.error('[diligent/budgets/:id] PATCH failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const budgetId = Number.parseInt(id, 10)
    if (!Number.isInteger(budgetId) || budgetId <= 0) {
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

    const budget = await ownedBudget(db, auth.usuario.id, budgetId)
    if (!budget) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    // Transactions keep their link (`onDelete('set null')`), so deleting a
    // budget never removes books.
    await db.deleteFrom('diligent_budget').where('id', '=', budgetId).execute()
    return NextResponse.json({ deleted: budgetId })
  } catch (error) {
    console.error('[diligent/budgets/:id] DELETE failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
