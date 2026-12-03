// GET /api/diligent/plans — the authenticated user's projects (R-#258 §3.10).
// POST /api/diligent/plans — create a project and seed its minimal chart.

import { NextRequest, NextResponse } from 'next/server'
import { PLAN_TIPOS } from '../../validate.js'
import { SEED_ACCOUNTS } from '../../seed.js'
import { MONEDAS } from '../../money.js'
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

    const plans = await db
      .selectFrom('diligent_plan')
      .selectAll()
      .where('usuario_id', '=', auth.usuario.id)
      .orderBy('id', 'desc')
      .execute()

    return NextResponse.json({ plans })
  } catch (error) {
    console.error('[diligent/plans] GET failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid body', code: 'invalid-body' }, { status: 400 })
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

    const nombre = typeof input.nombre === 'string' ? input.nombre.trim() : ''
    if (!nombre || nombre.length > 255) {
      return NextResponse.json(
        { error: 'nombre is required (max 255 chars)', code: 'invalid-name' },
        { status: 400 },
      )
    }
    const fechaInicio = String(input.fecha_inicio ?? '')
    if (!DATE_RE.test(fechaInicio)) {
      return NextResponse.json(
        { error: 'fecha_inicio must be YYYY-MM-DD', code: 'invalid-date' },
        { status: 400 },
      )
    }
    const fechaFin = input.fecha_fin == null ? null : String(input.fecha_fin)
    if (fechaFin !== null && !DATE_RE.test(fechaFin)) {
      return NextResponse.json(
        { error: 'fecha_fin must be YYYY-MM-DD', code: 'invalid-date' },
        { status: 400 },
      )
    }
    const pais = String(input.pais ?? '').toUpperCase()
    if (!/^[A-Z]{2}$/.test(pais)) {
      return NextResponse.json(
        { error: 'pais must be a 2-letter ISO code', code: 'invalid-country' },
        { status: 400 },
      )
    }
    const tipo = String(input.tipo ?? 'business')
    if (!PLAN_TIPOS.includes(tipo as (typeof PLAN_TIPOS)[number])) {
      return NextResponse.json(
        { error: `tipo must be one of ${PLAN_TIPOS.join(', ')}`, code: 'invalid-type' },
        { status: 400 },
      )
    }
    const moneda = String(input.moneda_principal ?? 'SLE')
    if (!MONEDAS.includes(moneda as (typeof MONEDAS)[number])) {
      return NextResponse.json(
        { error: 'moneda_principal must be SLE or USD', code: 'invalid-currency' },
        { status: 400 },
      )
    }

    const plan = await db.transaction().execute(async (trx) => {
      const created = await trx
        .insertInto('diligent_plan')
        .values({
          usuario_id: auth.usuario.id,
          nombre,
          tipo,
          fecha_inicio: fechaInicio,
          fecha_fin: fechaFin,
          pais,
          proposito: (input.proposito as string | undefined) ?? null,
          mision: (input.mision as string | undefined) ?? null,
          metas: (input.metas as never) ?? null,
          proyecciones: (input.proyecciones as never) ?? null,
          moneda_principal: moneda,
          estado: 'planificado',
          metadata: { simple_mode: true },
        })
        .returningAll()
        .executeTakeFirstOrThrow()

      // §3.2: the minimal chart is seeded per plan, on its first use.
      await trx
        .insertInto('diligent_account')
        .values(
          SEED_ACCOUNTS.map((account) => ({
            plan_id: created.id,
            usuario_id: auth.usuario.id,
            codigo: account.codigo,
            nombre: account.nombre,
            tipo: account.tipo,
            moneda,
            es_personalizada: false,
            is_active: true,
          })),
        )
        .execute()

      return created
    })

    return NextResponse.json({ plan }, { status: 201 })
  } catch (error) {
    console.error('[diligent/plans] POST failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
