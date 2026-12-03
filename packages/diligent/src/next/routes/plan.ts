import type { Kysely } from 'kysely'
// GET    /api/diligent/plans/[id] — one project of the authenticated user.
// PATCH  /api/diligent/plans/[id] — edit it (name, purpose, state, metadata).
// DELETE /api/diligent/plans/[id] — only when it has no transactions (§3.10.6).

import { NextRequest, NextResponse } from 'next/server'
import { PLAN_ESTADOS, PLAN_TIPOS } from '../../validate.js'
import { MONEDAS } from '../../money.js'
import { diligentDeps, walletHintOf } from '../config.js'


const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const EDITABLE = [
  'nombre', 'tipo', 'fecha_inicio', 'fecha_fin', 'pais', 'proposito', 'mision',
  'metas', 'proyecciones', 'moneda_principal', 'estado', 'metadata',
] as const

async function ownedPlan(db: Kysely<any>, usuarioId: number, id: number) {
  return db
    .selectFrom('diligent_plan')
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
    const planId = Number.parseInt(id, 10)
    if (!Number.isInteger(planId) || planId <= 0) {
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

    const plan = await ownedPlan(db, auth.usuario.id, planId)
    if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    return NextResponse.json({ plan })
  } catch (error) {
    console.error('[diligent/plans/:id] GET failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const planId = Number.parseInt(id, 10)
    if (!Number.isInteger(planId) || planId <= 0) {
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

    const plan = await ownedPlan(db, auth.usuario.id, planId)
    if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const updates: Record<string, unknown> = {}
    for (const key of EDITABLE) {
      if (input[key] === undefined) continue
      updates[key] = input[key]
    }
    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'Nothing to update' }, { status: 400 })
    }
    if (updates.nombre !== undefined) {
      const nombre = String(updates.nombre).trim()
      if (!nombre) return NextResponse.json({ error: 'nombre cannot be empty' }, { status: 400 })
      updates.nombre = nombre
    }
    if (updates.tipo !== undefined && !PLAN_TIPOS.includes(updates.tipo as never)) {
      return NextResponse.json({ error: 'Invalid tipo' }, { status: 400 })
    }
    if (updates.estado !== undefined && !PLAN_ESTADOS.includes(updates.estado as never)) {
      return NextResponse.json({ error: 'Invalid estado' }, { status: 400 })
    }
    if (updates.moneda_principal !== undefined && !MONEDAS.includes(updates.moneda_principal as never)) {
      return NextResponse.json({ error: 'Invalid moneda_principal' }, { status: 400 })
    }
    for (const key of ['fecha_inicio', 'fecha_fin'] as const) {
      if (updates[key] != null && !DATE_RE.test(String(updates[key]))) {
        return NextResponse.json({ error: `${key} must be YYYY-MM-DD` }, { status: 400 })
      }
    }

    const updated = await db
      .updateTable('diligent_plan')
      .set({ ...updates, updated_at: new Date() } as never)
      .where('id', '=', planId)
      .where('usuario_id', '=', auth.usuario.id)
      .returningAll()
      .executeTakeFirst()

    return NextResponse.json({ plan: updated })
  } catch (error) {
    console.error('[diligent/plans/:id] PATCH failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const planId = Number.parseInt(id, 10)
    if (!Number.isInteger(planId) || planId <= 0) {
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

    const plan = await ownedPlan(db, auth.usuario.id, planId)
    if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const used = await db
      .selectFrom('diligent_transaction')
      .select(({ fn }) => [fn.countAll<number>().as('count')])
      .where('plan_id', '=', planId)
      .executeTakeFirst()

    if (Number(used?.count ?? 0) > 0) {
      // §3.10.6: closing is the supported way out; deleting books is refused.
      return NextResponse.json(
        {
          error: 'This project has entries; close it instead of deleting it',
          code: 'plan-has-transactions',
        },
        { status: 409 },
      )
    }

    await db
      .deleteFrom('diligent_plan')
      .where('id', '=', planId)
      .where('usuario_id', '=', auth.usuario.id)
      .execute()

    return NextResponse.json({ deleted: planId })
  } catch (error) {
    console.error('[diligent/plans/:id] DELETE failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
