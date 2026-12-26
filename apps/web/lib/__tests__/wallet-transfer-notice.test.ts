import { describe, it, expect, vi } from 'vitest'
import {
  parseWalletTransferNotice,
  recordWalletTransferNotices,
} from '../wallet-transfer-notice'

type Row = Record<string, any>

function fakeDb(opts: {
  senderIdioma?: string | null
  recipient?: { usuario_id: number; idioma?: string | null } | null
  existing?: Row[]
}) {
  const inserts: Row[] = []
  const existing = opts.existing || []
  const q = (rows: Row[]) => {
    const self: any = {
      select: () => self,
      innerJoin: () => self,
      where: () => self,
      orderBy: () => self,
      executeTakeFirst: async () => rows[0],
      execute: async () => rows,
    }
    return self
  }
  const db: any = {
    selectFrom: vi.fn((table: string) => {
      if (table === 'usuario') return q([{ idioma: opts.senderIdioma ?? 'en' }])
      if (table === 'billetera_usuario as bw') return q(opts.recipient ? [opts.recipient] : [])
      return q([])
    }),
    insertInto: vi.fn((table: string) => {
      let pending: Row = {}
      const builder: any = {
        values: (v: Row) => { pending = v; return builder },
        onConflict: () => builder,
        returning: () => builder,
        executeTakeFirst: async () => {
          if (table !== 'notifications') return undefined
          if (existing.length > 0) return undefined
          inserts.push(pending)
          return { id: inserts.length, is_read: false, created_at: new Date(), ...pending }
        },
        execute: async () => [],
      }
      return builder
    }),
  }
  return { db, inserts }
}

const HASH = `0x${'ab'.repeat(32)}`
const TO = '0x2222222222222222222222222222222222222222'
const base = {
  txHash: HASH,
  token: 'usdt',
  amount: '2500000', // 2.5 USDT
  to: TO,
  gasCostWei: '210000000000000', // 0.00021 CELO
}
const parsedInput = {
  txHash: HASH,
  token: 'USDT',
  amount: '2500000',
  to: TO,
  gasCostWei: '210000000000000',
}

describe('parseWalletTransferNotice', () => {
  it('validates hash, token, amount, destination and gas', () => {
    expect(parseWalletTransferNotice(base)).toEqual({
      ok: true,
      value: {
        txHash: HASH, token: 'USDT', amount: '2500000', to: TO, gasCostWei: '210000000000000',
      },
    })
    expect(parseWalletTransferNotice({ ...base, txHash: '0x12' }).ok).toBe(false)
    expect(parseWalletTransferNotice({ ...base, token: 'NOPE' }).ok).toBe(false)
    expect(parseWalletTransferNotice({ ...base, amount: '0' }).ok).toBe(false)
    expect(parseWalletTransferNotice({ ...base, to: 'nope' }).ok).toBe(false)
    expect(parseWalletTransferNotice({ ...base, gasCostWei: 'abc' }).ok).toBe(false)
  })
})

describe('recordWalletTransferNotices', () => {
  it('notifies sender and recipient with amount, tx and gas cost (no transaction table)', async () => {
    const { db, inserts } = fakeDb({
      senderIdioma: 'en',
      recipient: { usuario_id: 20, idioma: 'en' },
    })
    const result = await recordWalletTransferNotices(db, 10, parsedInput)
    expect(result).toEqual({ senderNotified: true, recipientNotified: true, recipientUsuarioId: 20 })
    expect(inserts).toHaveLength(2)
    expect(inserts[0]).toMatchObject({
      recipient: 'user:10', type: 'wallet_transfer_sent', ref_key: `wallet_transfer:${HASH}`,
      link: expect.stringContaining(HASH),
    })
    expect(inserts[0].body).toContain('2.5 USDT')
    expect(inserts[0].body).toContain('0.00021 CELO')
    expect(inserts[0].body).toContain(HASH)
    expect(inserts[1]).toMatchObject({
      recipient: 'user:20', type: 'wallet_transfer_received', ref_key: `wallet_transfer:${HASH}`,
    })
    expect(inserts[1].body).toContain('2.5 USDT')
    expect(inserts[1].body).toContain(HASH)
    expect(db.insertInto).not.toHaveBeenCalledWith('transaction')
  })

  it('writes in Spanish when the user idioma is es', async () => {
    const { db, inserts } = fakeDb({
      senderIdioma: 'es',
      recipient: { usuario_id: 20, idioma: 'es' },
    })
    await recordWalletTransferNotices(db, 10, parsedInput)
    expect(inserts[0].title).toBe('Transferencia enviada')
    expect(inserts[0].body).toContain('Enviaste 2.5 USDT')
    expect(inserts[0].body).toContain('Comisión de red: 0.00021 CELO')
    expect(inserts[1].title).toBe('Transferencia recibida')
    expect(inserts[1].body).toContain('Recibiste 2.5 USDT')
  })

  it('only notifies the sender when the destination wallet has no account', async () => {
    const { db, inserts } = fakeDb({ senderIdioma: 'en', recipient: null })
    const result = await recordWalletTransferNotices(db, 10, parsedInput)
    expect(result).toMatchObject({ senderNotified: true, recipientNotified: false, recipientUsuarioId: null })
    expect(inserts).toHaveLength(1)
  })
})
