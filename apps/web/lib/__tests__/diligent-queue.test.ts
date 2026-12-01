import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addLocalTransaction,
  listLocalTransactions,
  pendingDiligent,
  resetDiligentStoreForTests,
  type StoredTransaction,
} from '../diligent-store'
import { DILIGENT_ENTRIES_URL, flushDiligent, resetDiligentQueueForTests } from '../diligent-queue'

// R-#258 P2: the replay of the offline queue. The route answers 200 even when an
// item was rejected, so what matters here is that the **body** decides: only
// accepted/duplicate leave the queue, and a rejection keeps the reason.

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

const OTHER: StoredTransaction = {
  ...SALE,
  transaction_id: 'b7d0f8c2-1a2b-4c3d-9e8f-0a1b2c3d4e5f',
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    clone() { return this },
  } as unknown as Response
}

beforeEach(() => {
  resetDiligentStoreForTests()
  resetDiligentQueueForTests()
})

describe('flushDiligent — replay con resultado por ítem', () => {
  it('deja sincronizadas las aceptadas y vacía la cola', async () => {
    await addLocalTransaction(SALE)
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse({
      results: [{ transaction_id: SALE.transaction_id, status: 'accepted', id: 99 }],
      summary: { accepted: 1, duplicate: 0, rejected: 0 },
    }))

    const result = await flushDiligent(fetchMock as unknown as typeof fetch)

    expect(result).toEqual({ accepted: 1, duplicate: 0, rejected: 0, failed: 0 })
    expect(await pendingDiligent()).toHaveLength(0)
    expect((await listLocalTransactions(7))[0].state).toBe('synced')
    // El lote va al contrato del §4.2 y sin los campos locales.
    expect(fetchMock.mock.calls[0][0]).toBe(DILIGENT_ENTRIES_URL)
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body))
    expect(body.items[0]).not.toHaveProperty('state')
    expect(body.items[0]).not.toHaveProperty('createdAt')
  })

  it('trata duplicate como sincronizada (la idempotencia hizo su trabajo)', async () => {
    await addLocalTransaction(SALE)
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse({
      results: [{ transaction_id: SALE.transaction_id, status: 'duplicate' }],
    }))

    const result = await flushDiligent(fetchMock as unknown as typeof fetch)

    expect(result.duplicate).toBe(1)
    expect(await pendingDiligent()).toHaveLength(0)
  })

  it('conserva las rechazadas con su motivo y no las reintenta sola', async () => {
    await addLocalTransaction(SALE)
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse({
      results: [{
        transaction_id: SALE.transaction_id,
        status: 'rejected',
        code: 'unbalanced',
        message: 'The lines in SLE must sum to zero',
      }],
    }))

    const result = await flushDiligent(fetchMock as unknown as typeof fetch)

    expect(result.rejected).toBe(1)
    expect(await pendingDiligent()).toHaveLength(0)
    const [record] = await listLocalTransactions(7)
    expect(record.state).toBe('rejected')
    expect(record.rejection?.code).toBe('unbalanced')

    // Un segundo drenado no vuelve a llamar al servidor: la rechazada espera
    // corrección y ya no está pendiente.
    const again = await flushDiligent(fetchMock as unknown as typeof fetch)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(again).toEqual({ accepted: 0, duplicate: 0, rejected: 0, failed: 0 })
  })

  it('si la red falla no pierde nada: todo sigue pendiente', async () => {
    await addLocalTransaction(SALE)
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => { throw new Error('offline') })

    const result = await flushDiligent(fetchMock as unknown as typeof fetch)

    expect(result.failed).toBe(1)
    expect(await pendingDiligent()).toHaveLength(1)
  })

  it('un 500 tampoco descarta la operación', async () => {
    await addLocalTransaction(SALE)
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse({ error: 'boom' }, 500))

    const result = await flushDiligent(fetchMock as unknown as typeof fetch)

    expect(result.failed).toBe(1)
    expect(await pendingDiligent()).toHaveLength(1)
  })

  it('dos drenados simultáneos comparten una sola petición', async () => {
    await addLocalTransaction(SALE)
    let resolve: (value: Response) => void = () => {}
    const fetchMock = vi.fn((_url: string, _init?: RequestInit) => new Promise<Response>((done) => { resolve = done }))

    const first = flushDiligent(fetchMock as unknown as typeof fetch)
    const second = flushDiligent(fetchMock as unknown as typeof fetch)
    // El drenado empieza con `await pendingDiligent()`: se le deja llegar al fetch.
    await new Promise((done) => setTimeout(done, 0))
    resolve(jsonResponse({ results: [{ transaction_id: SALE.transaction_id, status: 'accepted' }] }))

    const [a, b] = await Promise.all([first, second])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(a).toEqual(b)
  })

  it('con la cola vacía no llama al servidor', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse({}))
    const result = await flushDiligent(fetchMock as unknown as typeof fetch)
    expect(result).toEqual({ accepted: 0, duplicate: 0, rejected: 0, failed: 0 })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
