import type { Kysely } from 'kysely'
import { sql } from 'kysely'
import { createNotification, userRecipient } from '@pasosdejesus/m/notifications'
import { IS_PRODUCTION } from '@learn-tg/rewards/lib/config'
import { formatTokenAmount } from './wallet-amounts'

export const TRANSFER_TOKEN_DECIMALS: Record<string, number> = {
  CELO: 18,
  USDT: 6,
  SLEARN: 2,
}

export interface WalletTransferNoticeInput {
  txHash: string
  token: string
  /** Monto en unidades base del token, como string decimal. */
  amount: string
  /** Billetera destino (la que recibió). */
  to: string
  /** Costo final del gas en wei (CELO), como string decimal. */
  gasCostWei: string | null
}

export type WalletTransferNoticeParse =
  | { ok: true; value: WalletTransferNoticeInput }
  | { ok: false; error: string }

export function parseWalletTransferNotice(body: any): WalletTransferNoticeParse {
  const txHash = typeof body?.txHash === 'string' ? body.txHash.trim() : ''
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) return { ok: false, error: 'Invalid txHash' }
  const token = typeof body?.token === 'string' ? body.token.trim().toUpperCase() : ''
  if (!Object.prototype.hasOwnProperty.call(TRANSFER_TOKEN_DECIMALS, token)) {
    return { ok: false, error: 'Invalid token' }
  }
  const amountRaw = typeof body?.amount === 'string' ? body.amount.trim() : String(body?.amount ?? '')
  if (!/^\d+$/.test(amountRaw)) return { ok: false, error: 'Invalid amount' }
  let amount: bigint
  try { amount = BigInt(amountRaw) } catch { return { ok: false, error: 'Invalid amount' } }
  if (amount <= 0n) return { ok: false, error: 'Invalid amount' }

  const to = typeof body?.to === 'string' ? body.to.trim() : ''
  if (!/^0x[0-9a-fA-F]{40}$/.test(to)) return { ok: false, error: 'Invalid destination' }

  let gasCostWei: string | null = null
  if (body?.gasCostWei != null) {
    const gasRaw = typeof body.gasCostWei === 'string' ? body.gasCostWei.trim() : String(body.gasCostWei)
    if (!/^\d+$/.test(gasRaw)) return { ok: false, error: 'Invalid gasCostWei' }
    gasCostWei = gasRaw
  }
  return { ok: true, value: { txHash, token, amount: amountRaw, to, gasCostWei } }
}

function isSpanish(idioma: unknown): boolean {
  return String(idioma || '').toLowerCase().startsWith('es')
}

export interface WalletTransferNotifyResult {
  senderNotified: boolean
  recipientNotified: boolean
  recipientUsuarioId: number | null
}

/**
 * Creates the sender and recipient in-app notifications for a direct wallet
 * transfer. This does NOT touch the `transaction` table (learn.tg accounting):
 * it is only the in-app notice with amount, transaction and gas cost.
 */
export async function recordWalletTransferNotices(
  db: Kysely<any>,
  senderId: number,
  input: WalletTransferNoticeInput,
): Promise<WalletTransferNotifyResult> {
  const decimals = TRANSFER_TOKEN_DECIMALS[input.token]
  const amountText = `${formatTokenAmount(BigInt(input.amount), decimals, 6)} ${input.token}`
  const gasText = input.gasCostWei != null
    ? `${formatTokenAmount(BigInt(input.gasCostWei), 18, 6)} CELO`
    : null

  const senderRow = await db
    .selectFrom('usuario')
    .select('idioma')
    .where('id', '=', senderId)
    .executeTakeFirst() as { idioma?: string | null } | undefined

  const recipient = await db
    .selectFrom('billetera_usuario as bw')
    .innerJoin('usuario as u', 'u.id', 'bw.usuario_id')
    .select(['bw.usuario_id', 'u.idioma'])
    .where(sql<boolean>`lower(bw.billetera) = ${input.to.toLowerCase()}`)
    .orderBy('bw.id', 'asc')
    .executeTakeFirst() as { usuario_id: number; idioma?: string | null } | undefined

  const recipientId = recipient?.usuario_id != null ? Number(recipient.usuario_id) : null
  const refKey = `wallet_transfer:${input.txHash}`
  const link = `${IS_PRODUCTION ? 'https://celoscan.io/tx/' : 'https://sepolia.celoscan.io/tx/'}${input.txHash}`

  const senderEs = isSpanish(senderRow?.idioma)
  const senderTitle = senderEs ? 'Transferencia enviada' : 'Transfer sent'
  const senderBody = senderEs
    ? `Enviaste ${amountText} a ${input.to}. Transacción: ${input.txHash}.${gasText ? ` Comisión de red: ${gasText}.` : ''}`
    : `You sent ${amountText} to ${input.to}. Transaction: ${input.txHash}.${gasText ? ` Network fee: ${gasText}.` : ''}`
  const sender = await createNotification(db, {
    recipient: userRecipient(senderId),
    type: 'wallet_transfer_sent',
    title: senderTitle,
    body: senderBody.slice(0, 500),
    link,
    refKey,
  })

  let recipientCreated = false
  if (recipientId && recipientId !== senderId) {
    const recipientEs = isSpanish(recipient?.idioma)
    const recipientTitle = recipientEs ? 'Transferencia recibida' : 'Transfer received'
    const recipientBody = recipientEs
      ? `Recibiste ${amountText}. Transacción: ${input.txHash}.${gasText ? ` Comisión de red (pagada por quien envía): ${gasText}.` : ''}`
      : `You received ${amountText}. Transaction: ${input.txHash}.${gasText ? ` Network fee (paid by sender): ${gasText}.` : ''}`
    const notice = await createNotification(db, {
      recipient: userRecipient(recipientId),
      type: 'wallet_transfer_received',
      title: recipientTitle,
      body: recipientBody.slice(0, 500),
      link,
      refKey,
    })
    recipientCreated = notice.created
  }

  return {
    senderNotified: sender.created,
    recipientNotified: recipientCreated,
    recipientUsuarioId: recipientId,
  }
}
