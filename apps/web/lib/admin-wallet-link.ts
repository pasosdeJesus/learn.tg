/**
 * R-#325 (https://github.com/pasosdeJesus/learn.tg/issues/325): admin link of a new
 * in-app wallet to an existing user's account.
 *
 * The existing account is the survivor: its profile, scores, church relationship,
 * progress, transactions and credentials are never modified. The new wallet is
 * either inserted into `billetera_usuario` for that account, or, when it created a
 * temporary in-app account, that safe duplicate is absorbed with the R-#288 guard
 * (no value, not verified, not a verifier) and deleted.
 */
import { sql, type Kysely } from 'kysely'
import {
  HandoverError,
  handoverWalletInTransaction,
  loadAccount,
  type HandoverCode,
  type HandoverResult,
} from './wallet-handover'
import {
  isValidAddress,
  kyselySqlExecutor,
  linkWallet,
  listWallets,
  WalletOwnedByOtherError,
  type WalletLink,
} from './wallet-engine'

export type AdminWalletLinkCode =
  | HandoverCode
  | 'invalid-address'
  | 'user-not-found'
  | 'wallet-owned-by-other'

export class AdminWalletLinkError extends Error {
  code: AdminWalletLinkCode
  detail?: string

  constructor(code: AdminWalletLinkCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'AdminWalletLinkError'
    this.code = code
    this.detail = detail
  }
}

export type AdminWalletLinkAction = 'linked' | 'already-linked' | 'absorbed-duplicate'

export interface AdminWalletLinkResult {
  action: AdminWalletLinkAction
  linked: string
  wallets: WalletLink[]
  duplicateId?: number
  moved?: number
  deleted?: Record<string, number>
}

function adminLinkedBy(adminWallet: string): string {
  return `admin:${adminWallet.toLowerCase()}`.slice(0, 60)
}

/**
 * Links `address` to the account `userId`. The caller must already have
 * authenticated the admin. Runs in one transaction: either the wallet is linked
 * (free address or same account) or the safe temporary account is absorbed and
 * deleted; any refusal leaves the database untouched.
 */
export async function adminLinkWallet(
  db: Kysely<any>,
  args: { userId: number; address: string; adminWallet: string },
): Promise<AdminWalletLinkResult> {
  const raw = (args.address || '').trim()
  if (!isValidAddress(raw)) throw new AdminWalletLinkError('invalid-address')
  const address = raw.toLowerCase()
  const linkedBy = adminLinkedBy(args.adminWallet)

  return db.transaction().execute(async (trx) => {
    const survivor = await loadAccount(trx, args.userId)
    if (!survivor) throw new AdminWalletLinkError('user-not-found')
    if (survivor.fechadeshabilitacion) throw new AdminWalletLinkError('survivor-disabled')

    const owner = await sql<{ usuario_id: number }>`
      SELECT usuario_id FROM billetera_usuario WHERE billetera = ${address} LIMIT 1
    `.execute(trx)
    const ownerId = owner.rows[0]?.usuario_id
    const executor = kyselySqlExecutor(trx)

    if (ownerId === args.userId) {
      return {
        action: 'already-linked' as const,
        linked: address,
        wallets: await listWallets(executor, args.userId),
      }
    }

    if (ownerId == null) {
      try {
        await linkWallet(executor, args.userId, address, { linkedBy })
      } catch (error) {
        if (error instanceof WalletOwnedByOtherError) {
          throw new AdminWalletLinkError('wallet-owned-by-other')
        }
        throw error
      }
      return {
        action: 'linked' as const,
        linked: address,
        wallets: await listWallets(executor, args.userId),
      }
    }

    let result: HandoverResult
    try {
      // The admin is explicitly choosing the survivor, so that account does not need
      // to be verified; the duplicate itself must still be valueless and unverified.
      result = await handoverWalletInTransaction(trx, {
        duplicateId: ownerId,
        survivorId: args.userId,
        linkedBy,
        allowUnverifiedSurvivor: true,
      })
    } catch (error) {
      if (error instanceof HandoverError) {
        throw new AdminWalletLinkError(error.code, error.detail)
      }
      throw error
    }

    return {
      action: 'absorbed-duplicate' as const,
      linked: address,
      duplicateId: ownerId,
      moved: result.moved,
      deleted: result.deleted,
      wallets: result.wallets as WalletLink[],
    }
  })
}
