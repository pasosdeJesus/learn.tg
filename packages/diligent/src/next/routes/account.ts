import type { Kysely } from 'kysely'
// PATCH  /api/diligent/accounts/[id] — rename or deactivate an account.
// DELETE /api/diligent/accounts/[id] — only when nothing points at it; an
//        account with entries is deactivated instead (409 `account-in-use`).

import { NextRequest, NextResponse } from 'next/server'
import { ACCOUNT_TIPOS } from '../../validate.js'
import { diligentDeps, walletHintOf } from '../config.js'


async function ownedAccount(db: Kysely<any>, usuarioId: number, id: number) {
  return db
    .selectFrom('diligent_account')
    .selectAll()
    .where('id', '=', id)
    .where('usuario_id', '=', usuarioId)
    .executeTakeFirst()
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const accountId = Number.parseInt(id, 10)
    if (!Number.isInteger(accountId) || accountId <= 0) {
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

    const account = await ownedAccount(db, auth.usuario.id, accountId)
    if (!account) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const updates: Record<string, unknown> = {}
    if (input.nombre !== undefined) {
      const nombre = String(input.nombre).trim()
      if (!nombre) return NextResponse.json({ error: 'nombre cannot be empty' }, { status: 400 })
      updates.nombre = nombre
    }
    if (input.is_active !== undefined) updates.is_active = Boolean(input.is_active)
    if (input.tipo !== undefined) {
      if (!ACCOUNT_TIPOS.includes(input.tipo as never)) {
        return NextResponse.json({ error: 'Invalid tipo' }, { status: 400 })
      }
      updates.tipo = input.tipo
    }
    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'Nothing to update' }, { status: 400 })
    }

    const updated = await db
      .updateTable('diligent_account')
      .set({ ...updates, updated_at: new Date() } as never)
      .where('id', '=', accountId)
      .where('usuario_id', '=', auth.usuario.id)
      .returningAll()
      .executeTakeFirst()

    return NextResponse.json({ account: updated })
  } catch (error) {
    console.error('[diligent/accounts/:id] PATCH failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const accountId = Number.parseInt(id, 10)
    if (!Number.isInteger(accountId) || accountId <= 0) {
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

    const account = await ownedAccount(db, auth.usuario.id, accountId)
    if (!account) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const used = await db
      .selectFrom('diligent_transaction_entry')
      .select(({ fn }) => [fn.countAll<number>().as('count')])
      .where('account_id', '=', accountId)
      .executeTakeFirst()

    if (Number(used?.count ?? 0) > 0) {
      return NextResponse.json(
        {
          error: 'This account has entries; deactivate it instead of deleting it',
          code: 'account-in-use',
        },
        { status: 409 },
      )
    }

    await db.deleteFrom('diligent_account').where('id', '=', accountId).execute()
    return NextResponse.json({ deleted: accountId })
  } catch (error) {
    console.error('[diligent/accounts/:id] DELETE failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
