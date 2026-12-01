'use client'

import {
  markRejected,
  markSynced,
  pendingDiligent,
  type LocalTransaction,
  type StoredTransaction,
} from '@/lib/diligent-store'

// Diligent Records light (R-#258 §4.1/§4.2): replay of the operations recorded on
// the device.
//
// It does **not** reuse `useOfflineQueue` on purpose: that queue drops an item on
// any 2xx, and `POST /api/diligent/entries` answers **200 even when an item was
// rejected** (per-item `accepted`/`duplicate`/`rejected`, so a batch of ten does
// not fail as a whole). Here the response body decides: `accepted`/`duplicate`
// mark the operation as synced (the duplicate is the idempotency rule working),
// and `rejected` keeps it with the reason for the "Rejected entries" panel.

export const DILIGENT_ENTRIES_URL = '/api/diligent/entries'

export interface DiligentFlushResult {
  accepted: number
  duplicate: number
  rejected: number
  failed: number
}

let activeFlush: Promise<DiligentFlushResult> | null = null

/** Drops the local bookkeeping so the route gets exactly the contract fields. */
function toInput(tx: LocalTransaction): StoredTransaction {
  return {
    transaction_id: tx.transaction_id,
    plan_id: tx.plan_id,
    budget_id: tx.budget_id ?? null,
    fecha: tx.fecha,
    descripcion: tx.descripcion ?? null,
    tipo: tx.tipo,
    source: tx.source,
    receipt_url: tx.receipt_url ?? null,
    metadata: tx.metadata ?? {},
    entries: tx.entries,
  }
}

/**
 * Sends every pending operation in one batch and records the outcome of each.
 * One drain at a time per tab (another call awaits the same promise), so a
 * double click cannot send the same entries twice; the server would answer
 * `duplicate` anyway, but the counts stay honest.
 */
export async function flushDiligent(fetchImpl: typeof fetch = fetch): Promise<DiligentFlushResult> {
  if (activeFlush) return activeFlush
  const run = (async (): Promise<DiligentFlushResult> => {
    const pending = await pendingDiligent()
    const result: DiligentFlushResult = { accepted: 0, duplicate: 0, rejected: 0, failed: 0 }
    if (pending.length === 0) return result

    let response: Response
    try {
      response = await fetchImpl(DILIGENT_ENTRIES_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: pending.map(toInput) }),
      })
    } catch {
      // Still offline: nothing is lost, the operations stay `pending`.
      result.failed = pending.length
      return result
    }

    if (!response.ok) {
      result.failed = pending.length
      return result
    }

    let body: {
      results?: Array<{
        transaction_id?: string | null
        status?: string
        code?: string
        message?: string
      }>
    }
    try {
      body = await response.json()
    } catch {
      result.failed = pending.length
      return result
    }

    const byId = new Map<string, NonNullable<typeof body.results>[number]>()
    for (const item of body.results ?? []) {
      if (item?.transaction_id) byId.set(item.transaction_id, item)
    }

    for (const transaction of pending) {
      const outcome = byId.get(transaction.transaction_id)
      if (!outcome) {
        result.failed += 1
        continue
      }
      if (outcome.status === 'accepted' || outcome.status === 'duplicate') {
        await markSynced(transaction.plan_id, transaction.transaction_id)
        if (outcome.status === 'accepted') result.accepted += 1
        else result.duplicate += 1
        continue
      }
      await markRejected(transaction.plan_id, transaction.transaction_id, {
        code: outcome.code,
        message: outcome.message,
      })
      result.rejected += 1
    }

    return result
  })()

  activeFlush = run
  try {
    return await run
  } finally {
    activeFlush = null
  }
}

/** Test hook: forget the in-flight drain. */
export function resetDiligentQueueForTests(): void {
  activeFlush = null
}
