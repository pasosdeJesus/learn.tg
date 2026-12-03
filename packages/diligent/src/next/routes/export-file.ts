// GET /api/diligent/export/[id] — download an export of the authenticated user.
// The file is regenerated from the parameters recorded in `diligent_export`
// (entity, format, plan, dates), so nothing large is stored twice (R-#258 §3.7).

import { NextRequest, NextResponse } from 'next/server'
import { buildExportFile } from '../../server/export.js'
import { diligentDeps, walletHintOf } from '../config.js'

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const exportId = Number.parseInt(id, 10)
    if (!Number.isInteger(exportId) || exportId <= 0) {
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

    const record = await db
      .selectFrom('diligent_export')
      .selectAll()
      .where('id', '=', exportId)
      .where('usuario_id', '=', auth.usuario.id)
      .executeTakeFirst()
    if (!record || record.plan_id === null) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    const file = await buildExportFile(db, {
      usuarioId: auth.usuario.id,
      planId: record.plan_id,
      format: record.format as 'csv' | 'json',
      entity: record.entity as 'entries' | 'plan',
      dateFrom: record.date_from ? String(record.date_from) : null,
      dateTo: record.date_to ? String(record.date_to) : null,
    })
    if (!file) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const body = typeof file.content === 'string' ? file.content : new Uint8Array(file.content)
    return new NextResponse(body, {
      status: 200,
      headers: {
        'Content-Type': file.mime,
        'Content-Disposition': `attachment; filename="${file.filename}"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (error) {
    console.error('[diligent/export/:id] GET failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
