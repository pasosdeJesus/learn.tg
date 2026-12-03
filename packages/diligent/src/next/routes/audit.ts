// GET /api/diligent/audit?plan_id=N&limit=200 — bitácora del proyecto (R-#309 §3.1).
// Sólo lectura: la tabla es append-only por trigger, así que no hay POST/PATCH/DELETE.

import { NextRequest, NextResponse } from 'next/server'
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

    const params = req.nextUrl.searchParams
    const planId = Number.parseInt(params.get('plan_id') || '', 10)
    if (!Number.isInteger(planId) || planId <= 0) {
      return NextResponse.json({ error: 'plan_id is required', code: 'missing-plan' }, { status: 400 })
    }
    const plan = await requirePlan(db, auth.usuario.id, planId)
    if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const limit = Math.min(Math.max(Number.parseInt(params.get('limit') || '200', 10) || 200, 1), 1000)
    const rows = await db
      .selectFrom('diligent_audit')
      .selectAll()
      .where('plan_id', '=', planId)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(limit)
      .execute()

    return NextResponse.json({ audit: rows, limit })
  } catch (error) {
    console.error('[diligent/audit] GET failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
