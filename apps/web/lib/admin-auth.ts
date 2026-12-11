// Admin API authentication
// All admin endpoints must verify: (1) valid SIWE session, (2) wallet is a verifier.

import { authenticateUser } from './authenticateUser'
import type { Kysely } from 'kysely'
import type { DB } from '@/db/db.d.ts'

const VERIFIER_WALLETS = (process.env.NEXT_PUBLIC_VERIFIER_WALLET || '')
  .split(',').map(w => w.trim().toLowerCase()).filter(Boolean)

/**
 * Diagnóstico gated (R-#233: nunca en logs normales): `DEBUG_AUTH=1` dice **por qué** un
 * `401/403` del panel, sin imprimir la lista de verificadores ni datos personales. Un
 * `403 Access denied` puede ser (1) falta el parámetro `wallet` —el cliente lo manda como
 * pista de identidad—, (2) la sesión no corresponde a esa billetera, o (3) la billetera no
 * está en `NEXT_PUBLIC_VERIFIER_WALLET`.
 */
function dbg(...args: any[]) {
  if (process.env.DEBUG_AUTH !== '1') return
  const [hint, ...rest] = args
  const value = typeof hint === 'string' && hint ? `${hint.slice(0, 10)}…` : '(vacío)'
  console.log('[admin-auth]', value, ...rest)
}

export interface AdminAuth {
  usuario_id: number
  billetera: string
}

export async function authenticateAdmin(
  db: Kysely<DB>,
  walletAddress: string,
): Promise<AdminAuth | null> {
  if (!walletAddress) {
    dbg(walletAddress, 'sin pista `wallet` en la petición: el cliente debe enviar ?wallet=')
    return null
  }

  const auth = await authenticateUser(db, walletAddress)
  if (!auth) {
    dbg(walletAddress, 'la sesión (cookie) no corresponde a esa billetera o no existe')
    return null
  }

  const wallet = walletAddress.toLowerCase()
  if (VERIFIER_WALLETS.length === 0) {
    dbg(wallet, 'NEXT_PUBLIC_VERIFIER_WALLET está vacío en este build')
    return null
  }
  if (!VERIFIER_WALLETS.includes(wallet)) {
    dbg(wallet, `no está en NEXT_PUBLIC_VERIFIER_WALLET (${VERIFIER_WALLETS.length} billetera(s))`)
    return null
  }

  dbg(wallet, 'OK: sesión válida y billetera verificadora')
  return { usuario_id: auth.usuario.id, billetera: wallet }
}
