/**
 * Server-side verification of a leanSPHINCS SIWE login (R-#97 refactor from learn.tg):
 * the SIWE address must be `pqAccountAddress(pqPublicKey)` and the signature is verified
 * over `sessionPayload40(message)` with the same 40-byte key.
 */
import {
  parseSiweMessage,
  verifySiwe,
  type SiweFailure,
  type SiwePolicy,
  type SiweResult,
} from '@pasosdejesus/m/auth/siwe'

import { pqAccountAddress } from './address.js'
import { normalizePqPublicKey } from './link.js'
import { sessionPayload40, verifyLeanSphincs } from './verify.js'

export type PqSiweFailure = SiweFailure | 'pq-key' | 'pq-address'
export type PqSiweResult =
  | Extract<SiweResult, { ok: true }>
  | { ok: false; reason: PqSiweFailure }

/**
 * Verifies a PQ SIWE message: valid 40-byte key, SIWE address equal to
 * `pqAccountAddress(key)`, then `verifySiwe` with the leanSPHINCS verifier hook.
 */
export async function verifyPqSiwe(input: {
  message: string
  signature: string
  pqPublicKey: string
  policy: SiwePolicy
}): Promise<PqSiweResult> {
  const key = normalizePqPublicKey(input.pqPublicKey)
  if (!key) return { ok: false, reason: 'pq-key' }
  const parsed = parseSiweMessage(input.message)
  if (!parsed) return { ok: false, reason: 'malformed' }
  if (parsed.address.toLowerCase() !== pqAccountAddress(key).toLowerCase()) {
    return { ok: false, reason: 'pq-address' }
  }
  return verifySiwe({
    message: input.message,
    signature: input.signature,
    policy: input.policy,
    scheme: 'leansphincs',
    verify: async ({ message, signature }) =>
      verifyLeanSphincs(key, sessionPayload40(message), signature as `0x${string}`),
  })
}
