// GET  /api/diligent/accounts?plan_id=N — chart of accounts of one project.
// POST /api/diligent/accounts — add a custom account to a project (§3.2).

import { NextRequest, NextResponse } from 'next/server'
import { ACCOUNT_TIPOS } from '../../validate.js'
import { MONEDAS } from '../../money.js'
import { requirePlan } from '../../server/repo.js'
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

    // §3.10.4: no cross-project reads — plan_id is required.
    const planId = Number.parseInt(req.nextUrl.searchParams.get('plan_id') || '', 10)
    if (!Number.isInteger(planId) || planId <= 0) {
      return NextResponse.json(
        { error: 'plan_id is required', code: 'missing-plan' },
        { status: 400 },
      )
    }
    const plan = await requirePlan(db, auth.usuario.id, planId)
    if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const accounts = await db
      .selectFrom('diligent_account')
      .selectAll()
      .where('plan_id', '=', planId)
      .orderBy('codigo', 'asc')
      .execute()

    return NextResponse.json({ accounts })
  } catch (error) {
    console.error('[diligent/accounts] GET failed:', error)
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
      return NextResponse.json(
        { error: 'This project is closed', code: 'plan-closed' },
        { status: 409 },
      )
    }

    const codigo = typeof input.codigo === 'string' ? input.codigo.trim().toLowerCase() : ''
    if (!codigo || codigo.length > 100 || !/^[a-z0-9:_-]+$/.test(codigo)) {
      return NextResponse.json(
        { error: 'codigo is required (lowercase letters, digits, : _ -)', code: 'invalid-code' },
        { status: 400 },
      )
    }
    const nombre = typeof input.nombre === 'string' ? input.nombre.trim() : ''
    if (!nombre || nombre.length > 255) {
      return NextResponse.json({ error: 'nombre is required' }, { status: 400 })
    }
    const tipo = String(input.tipo ?? '')
    if (!ACCOUNT_TIPOS.includes(tipo as (typeof ACCOUNT_TIPOS)[number])) {
      return NextResponse.json(
        { error: `tipo must be one of ${ACCOUNT_TIPOS.join(', ')}`, code: 'invalid-type' },
        { status: 400 },
      )
    }
    const moneda = String(input.moneda ?? 'SLE')
    if (!MONEDAS.includes(moneda as (typeof MONEDAS)[number])) {
      return NextResponse.json({ error: 'moneda must be SLE or USD' }, { status: 400 })
    }

    try {
      const account = await db
        .insertInto('diligent_account')
        .values({
          plan_id: planId,
          usuario_id: auth.usuario.id,
          codigo,
          nombre,
          tipo,
          moneda,
          es_personalizada: true,
          is_active: true,
        })
        .returningAll()
        .executeTakeFirstOrThrow()
      return NextResponse.json({ account }, { status: 201 })
    } catch (error) {
      const code = (error as { code?: string }).code
      if (code === '23505') {
        return NextResponse.json(
          { error: 'That code already exists in this project', code: 'duplicate-code' },
          { status: 409 },
        )
      }
      throw error
    }
  } catch (error) {
    console.error('[diligent/accounts] POST failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
