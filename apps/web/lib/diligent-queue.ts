'use client'

import { enqueueSubmission } from '@/lib/offline-queue-db'
import { registerReplayPolicy, type ReplayOutcome } from '@/lib/offline-replay-policy'
import { markRejected, markSynced, type StoredTransaction } from '@/lib/diligent-store'

// Diligent Records light (R-#258 §4.1/§4.2): the tool's **particular case** inside
// the global offline capability.
//
// The queue is learn.tg's (`lib/offline-queue-db.ts` + `useOfflineQueue`): one
// drain for the whole app, one counter, one toast. What Diligent adds is the data
// store (`lib/diligent-store.ts`) and this **replay policy**, because
// `POST /api/diligent/entries` answers 200 with a per-item verdict. The policy
// reads that body and marks the operation in the store: `accepted`/`duplicate`
// are synced (the idempotency key did its job), `rejected` keeps the reason for
// the "Rejected entries" panel and leaves the queue.

export const DILIGENT_ENTRIES_URL = '/api/diligent/entries'

interface EntryResult {
  transaction_id?: string | null
  status?: string
  code?: string
  message?: string
}

/** The body of one queued submission: a batch of one operation. */
function firstResult(body: unknown): EntryResult | null {
  const results = (body as { results?: EntryResult[] } | null)?.results
  if (!Array.isArray(results) || results.length === 0) return null
  return results[0] ?? null
}

/**
 * Decides what the drain should do with a 2xx of `/api/diligent/entries` and
 * records the outcome in the store. Exported for the tests.
 */
export async function diligentReplayPolicy(body: unknown): Promise<ReplayOutcome> {
  const result = firstResult(body)
  if (!result) {
    // Without a per-item verdict there is nothing to record: keep the operation
    // rather than dropping the learner's work.
    return { action: 'keep', reason: 'no-result' }
  }
  if (result.status === 'accepted' || result.status === 'duplicate') {
    if (result.transaction_id) await markSynced(result.transaction_id)
    return { action: 'done' }
  }
  if (result.transaction_id) {
    await markRejected(result.transaction_id, { code: result.code, message: result.message })
  }
  return { action: 'reject', reason: result.message ?? result.code ?? 'rejected' }
}

/** Registers the policy once per tab (idempotent: same prefix, same function). */
export function registerDiligentReplay(): void {
  registerReplayPolicy(DILIGENT_ENTRIES_URL, diligentReplayPolicy)
}

/** Queues one operation for the next drain of the shared queue. */
export async function queueDiligentTransaction(
  wallet: string,
  transaction: StoredTransaction,
): Promise<void> {
  registerDiligentReplay()
  // La billetera viaja **en el cuerpo** (`walletAddress`): `authenticateUser` la
  // necesita como pista para empatarla con la sesión (R-#233 Fase 2) y un ítem
  // encolado sólo guarda URL y cuerpo, no el estado del componente. Sin ella cada
  // reintento contestaba 401 y la operación nunca llegaba al servidor (R-#307 F8).
  await enqueueSubmission(DILIGENT_ENTRIES_URL, { walletAddress: wallet, items: [transaction] })
}

// Importing this module is enough: the component does not have to remember it.
registerDiligentReplay()
