'use client'

// Offline replay policies (R-#258 §4.1; doc/pwa-developer-guide.md).
//
// The offline queue is **global** for learn.tg: every tool enqueues its mutations
// there and the app drains it once (R-#241/R-#242). The rule "a 2xx means the
// item is done" holds for a POST that either works or fails — but not for a route
// that answers 200 with a per-item verdict, like `POST /api/diligent/entries`
// (accepted / duplicate / rejected, so a batch of ten is not all-or-nothing).
//
// A tool with that semantics registers a policy for its URL and the drain asks it
// what to do with the body. Everything else keeps the historical behaviour, so
// the crossword and the guide submissions are untouched.

export type ReplayOutcome =
  | { action: 'done' }
  /** Keep it in the queue without spending an attempt; stop this drain. */
  | { action: 'keep'; reason?: string }
  /** Give up on it (the tool has already stored the reason); it counts as an attempt. */
  | { action: 'reject'; reason?: string }

export type ReplayPolicy = (
  body: unknown,
  status: number,
) => ReplayOutcome | Promise<ReplayOutcome>

const policies = new Map<string, ReplayPolicy>()

/** Registers the policy for every queued URL that starts with `prefix`. */
export function registerReplayPolicy(prefix: string, policy: ReplayPolicy): void {
  policies.set(prefix, policy)
}

export function replayPolicyFor(url: string): ReplayPolicy | undefined {
  for (const [prefix, policy] of policies) {
    if (url.startsWith(prefix)) return policy
  }
  return undefined
}

/** Test hook. */
export function resetReplayPoliciesForTests(): void {
  policies.clear()
}
