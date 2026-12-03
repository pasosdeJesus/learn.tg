// POST /api/diligent/export — build the CSV of the entries or the JSON of one
// business and record it in `diligent_export` (R-#258 §3.7, §4.9).

import { NextRequest, NextResponse } from 'next/server'
import { requirePlan } from '../../server/repo.js'

import { buildExportFile } from '../../server/export.js'
import { diligentDeps, walletHintOf } from '../config.js'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const FORMATS = ['csv', 'json', 'zip'] as const
const ENTITIES = ['entries', 'plan'] as const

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

    const format = String(input.format ?? 'csv')
    if (!FORMATS.includes(format as (typeof FORMATS)[number])) {
      return NextResponse.json({ error: 'format must be csv, json or zip' }, { status: 400 })
    }
    const entity = String(input.entity ?? (format === 'json' ? 'plan' : 'entries'))
    if (!ENTITIES.includes(entity as (typeof ENTITIES)[number])) {
      return NextResponse.json({ error: 'entity must be entries or plan' }, { status: 400 })
    }
    const dateFrom = input.date_from == null ? null : String(input.date_from)
    const dateTo = input.date_to == null ? null : String(input.date_to)
    for (const value of [dateFrom, dateTo]) {
      if (value !== null && !DATE_RE.test(value)) {
        return NextResponse.json({ error: 'date_from/date_to must be YYYY-MM-DD' }, { status: 400 })
      }
    }

    const file = await buildExportFile(db, {
      usuarioId: auth.usuario.id,
      planId,
      format: format as 'csv' | 'json' | 'zip',
      entity: entity as 'entries' | 'plan',
      dateFrom,
      dateTo,
    })
    if (!file) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const record = await db
      .insertInto('diligent_export')
      .values({
        usuario_id: auth.usuario.id,
        plan_id: planId,
        entity,
        entity_id: planId,
        format,
        date_from: dateFrom,
        date_to: dateTo,
      })
      .returningAll()
      .executeTakeFirstOrThrow()

    // El ZIP se entrega como binario; CSV y JSON viajan en el JSON para que la UI
    // los descargue sin una segunda petición.
    if (typeof file.content !== 'string') {
      return new NextResponse(new Uint8Array(file.content), {
        status: 201,
        headers: {
          'Content-Type': file.mime,
          'Content-Disposition': `attachment; filename="${file.filename}"`,
          'Cache-Control': 'no-store',
        },
      })
    }

    return NextResponse.json(
      { export: record, content: file.content, filename: file.filename },
      { status: 201 },
    )
  } catch (error) {
    console.error('[diligent/export] POST failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
