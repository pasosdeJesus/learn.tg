import { beforeEach, describe, expect, it } from 'vitest'
import {
  addLocalTransaction,
  listLocalTransactions,
  resetDiligentStoreForTests,
  type StoredTransaction,
} from '../diligent-store'
import { DILIGENT_ENTRIES_URL, diligentReplayPolicy, queueDiligentTransaction } from '../diligent-queue'
import { listPending, resetOfflineQueueForTests } from '../offline-queue-db'
import {
  registerReplayPolicy,
  replayPolicyFor,
  resetReplayPoliciesForTests,
} from '../offline-replay-policy'

// R-#258 §4.1/§4.2: the queue is learn.tg's; what Diligent adds is a replay policy
// because `POST /api/diligent/entries` answers 200 with a per-item verdict.

const SALE: StoredTransaction = {
  transaction_id: '2f1c9f3a-6b1d-4a2e-9f4c-1a2b3c4d5e6f',
  plan_id: 7,
  fecha: '2026-02-01',
  tipo: 'income',
  source: 'offline',
  entries: [
    { account_id: 1, amount: '10.00', currency: 'SLE' },
    { account_id: 2, amount: '-10.00', currency: 'SLE' },
  ],
}

const WALLET = '0x84272a6dd0D5fE9ea2Ab28Cf96e72f4F7da00C5C'

const results = (result: Record<string, unknown>) => ({ results: [result] })

beforeEach(() => {
  resetDiligentStoreForTests()
  resetOfflineQueueForTests()
  resetReplayPoliciesForTests()
})

describe('registro de políticas', () => {
  it('encuentra la política por prefijo y deja sin política lo demás', () => {
    const policy = () => ({ action: 'done' as const })
    registerReplayPolicy('/api/diligent/entries', policy)
    expect(replayPolicyFor('/api/diligent/entries')).toBe(policy)
    expect(replayPolicyFor('/api/crossword')).toBeUndefined()
  })
})

describe('diligentReplayPolicy', () => {
  it('aceptado: marca la operación como sincronizada y cierra el ítem', async () => {
    await addLocalTransaction(SALE)
    const outcome = await diligentReplayPolicy(
      results({ transaction_id: SALE.transaction_id, status: 'accepted', id: 99 }),
    )

    expect(outcome).toEqual({ action: 'done' })
    expect((await listLocalTransactions(7))[0].state).toBe('synced')
  })

  it('duplicado: también está hecha (la idempotencia hizo su trabajo)', async () => {
    await addLocalTransaction(SALE)
    const outcome = await diligentReplayPolicy(
      results({ transaction_id: SALE.transaction_id, status: 'duplicate' }),
    )

    expect(outcome).toEqual({ action: 'done' })
    expect((await listLocalTransactions(7))[0].state).toBe('synced')
  })

  it('rechazado: guarda el motivo para el panel y suelta la cola', async () => {
    await addLocalTransaction(SALE)
    const outcome = await diligentReplayPolicy(
      results({
        transaction_id: SALE.transaction_id,
        status: 'rejected',
        code: 'unbalanced',
        message: 'The lines in SLE must sum to zero',
      }),
    )

    expect(outcome).toEqual({ action: 'reject', reason: 'The lines in SLE must sum to zero' })
    const [record] = await listLocalTransactions(7)
    expect(record.state).toBe('rejected')
    expect(record.rejection).toEqual({
      code: 'unbalanced',
      message: 'The lines in SLE must sum to zero',
    })
  })

  it('sin resultado por asiento: conserva la operación en vez de perderla', async () => {
    await addLocalTransaction(SALE)
    const outcome = await diligentReplayPolicy({})
    expect(outcome).toMatchObject({ action: 'keep' })
    expect((await listLocalTransactions(7))[0].state).toBe('pending')
  })
})

describe('queueDiligentTransaction', () => {
  it('encola en la cola global con la URL, la pista de billetera y el lote del contrato', async () => {
    await queueDiligentTransaction(WALLET, SALE)

    const pending = await listPending()
    expect(pending).toHaveLength(1)
    expect(pending[0].url).toBe(DILIGENT_ENTRIES_URL)
    // R-#307 F8: sin `walletAddress` en el cuerpo, `authenticateUser` no puede
    // empatar la sesión y el reintento contesta 401.
    expect(pending[0].body).toEqual({ walletAddress: WALLET, items: [SALE] })
    // Importar el módulo deja la política registrada para el drenado global.
    expect(replayPolicyFor(DILIGENT_ENTRIES_URL)).toBeTypeOf('function')
  })
})
