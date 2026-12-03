// GET    /api/anexos/[id] — download an attachment of the authenticated account.
// DELETE /api/anexos/[id] — remove it (the module cleans the file if orphaned).
//
// R-#306: there is no public path for an attachment (`public/` is never used) and
// another account gets **404**, not 403, so ids cannot be probed.

import { NextRequest, NextResponse } from 'next/server'
import { deleteAnexo, readAnexo } from '../../server/anexos.js'
import { diligentDeps, walletHintOf } from '../config.js'

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const anexoId = Number.parseInt(id, 10)
    if (!Number.isInteger(anexoId) || anexoId <= 0) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }

    const db = diligentDeps().db()
    const auth = await diligentDeps().authenticate(req, walletHintOf(req))
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const anexo = await readAnexo(db, auth.usuario.id, anexoId)
    if (!anexo) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    return new NextResponse(new Uint8Array(anexo.bytes), {
      status: 200,
      headers: {
        'Content-Type': anexo.mime,
        'Content-Disposition': `inline; filename="${anexo.name.replace(/"/g, '')}"`,
        'Cache-Control': 'private, no-store',
      },
    })
  } catch (error) {
    console.error('[anexos/:id] GET failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const anexoId = Number.parseInt(id, 10)
    if (!Number.isInteger(anexoId) || anexoId <= 0) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }

    const db = diligentDeps().db()
    const auth = await diligentDeps().authenticate(req, walletHintOf(req))
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const deleted = await deleteAnexo(db, auth.usuario.id, anexoId)
    if (!deleted) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ deleted: anexoId })
  } catch (error) {
    console.error('[anexos/:id] DELETE failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
