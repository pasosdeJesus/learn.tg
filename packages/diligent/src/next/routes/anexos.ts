// POST /api/anexos — upload one attachment (R-#306 A1).
//
// One door for every attachment of learn.tg: multipart with `formData()` (the
// standard API, no upload library), validation by **magic bytes** (`file-type`,
// not the browser-declared type), storage through `lib/anexos.ts` (dedupe by
// sha256, subfolder per scope and project) and the per-user quota.
//
// Scopes are opened as their consumers migrate (A2/A3). Today `diligent` is the
// only one, and it also respects the pilot whitelist of R-#258.

import { NextRequest, NextResponse } from 'next/server'
import { fileTypeFromBuffer } from 'file-type'
import { requirePlan } from '../../server/repo.js'

import {
  ANEXO_MAX_BYTES,
  ANEXO_TYPES,
  type AnexoScope,
  quotaUsed,
  saveAnexo,
  validateAnexo,
} from '../../server/anexos.js'
import { diligentDeps, walletHintOf } from '../config.js'

/** 500 MB per user: the light edition limit of R-#258 §1.1/§4.8. */
// Next's generated route types reject extra named exports from a `route.ts`.
const USER_QUOTA_BYTES = 500 * 1024 * 1024

const OPEN_SCOPES: AnexoScope[] = ['diligent']

export async function POST(req: NextRequest) {
  try {
    let form: FormData
    try {
      form = await req.formData()
    } catch {
      return NextResponse.json(
        { error: 'The file could not be read. Try a smaller file or take the photo again.' },
        { status: 400 },
      )
    }

    const file = form.get('file') as File | null
    const scope = String(form.get('scope') ?? '') as AnexoScope
    const scopeId = Number(form.get('scope_id'))
    const walletAddress = String(form.get('walletAddress') ?? '')

    const db = diligentDeps().db()
    const auth = await diligentDeps().authenticate(req, walletAddress)
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const wallet = auth.billetera?.billetera ?? null
    if (scope === 'diligent' && !diligentDeps().allowed!(wallet)) {
      return NextResponse.json(
        { error: 'Diligent Records is not available for this account', code: 'not-allowlisted' },
        { status: 403 },
      )
    }
    if (!OPEN_SCOPES.includes(scope)) {
      return NextResponse.json(
        { error: `scope must be one of ${OPEN_SCOPES.join(', ')}`, code: 'invalid-scope' },
        { status: 400 },
      )
    }
    if (!Number.isInteger(scopeId) || scopeId <= 0) {
      return NextResponse.json({ error: 'scope_id is required', code: 'invalid-scope-id' }, { status: 400 })
    }
    if (!file || file.size === 0) {
      return NextResponse.json({ error: 'A file is required', code: 'missing-file' }, { status: 400 })
    }

    // For Diligent the scope is the project: it must be the caller's.
    if (scope === 'diligent') {
      const plan = await requirePlan(db, auth.usuario.id, scopeId)
      if (!plan) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    const base = validateAnexo({ size: file.size, mime: file.type })
    if (!base.ok) {
      return NextResponse.json(
        { error: base.message, code: base.code },
        { status: base.code === 'file-too-large' ? 413 : 400 },
      )
    }

    // Quota before writing a single byte.
    const used = await quotaUsed(db, auth.usuario.id)
    if (used + file.size > USER_QUOTA_BYTES) {
      return NextResponse.json(
        {
          error: 'You have used all your storage. Export old receipts or move to the full edition.',
          code: 'quota-exceeded',
          quota: { used, limit: USER_QUOTA_BYTES },
        },
        { status: 413 },
      )
    }

    const bytes = new Uint8Array(await file.arrayBuffer())
    const sniffed = await fileTypeFromBuffer(bytes)
    if (!sniffed || !ANEXO_TYPES[sniffed.mime]) {
      return NextResponse.json(
        {
          error: `The file is not a supported photo or PDF (detected ${sniffed?.mime ?? 'unknown'}).`,
          code: 'unsupported-type',
        },
        { status: 415 },
      )
    }

    const saved = await saveAnexo(db, {
      usuarioId: auth.usuario.id,
      scope,
      scopeId,
      name: file.name || 'anexo',
      size: file.size,
      mime: sniffed.mime,
      bytes,
      descripcion: (form.get('descripcion') as string | null) ?? null,
    })

    const totalUsed = await quotaUsed(db, auth.usuario.id)
    const percent = Math.round((totalUsed / USER_QUOTA_BYTES) * 100)
    return NextResponse.json(
      {
        anexo: { id: saved.id, sha256: saved.sha256, duplicate: saved.duplicate },
        quota: { used: totalUsed, limit: USER_QUOTA_BYTES, percent, warning: percent >= 80 },
      },
      { status: saved.duplicate ? 200 : 201 },
    )
  } catch (error) {
    console.error('[anexos] POST failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
