/**
 * Off-chain leanSPHINCS verification (`sphincs-160`: 40 B key, 40 B message, 6,772 B
 * signature) and the 40-byte session payload, for the consumer's server to verify a PQ
 * login/session (https://gitlab.com/pasosdeJesus/m/-/work_items/94, R-#95 E5).
 *
 * Uses `ox` (`ox/wasm`, the same library the wallet signs with) and `viem`'s keccak256.
 * `ox` is an optional peer: only the consumer that verifies PQ logins installs it.
 */
import { keccak256, concat, toHex } from 'viem'
import { Engine } from 'ox'
import { LeanSphincs } from 'ox/wasm'

let installed: Promise<void> | undefined

async function engine(): Promise<void> {
  installed ??= Engine.install({ LeanSphincs: LeanSphincs.engine() }).then(() => undefined)
  await installed
}

/** The 40-byte payload signed for a SIWE/session text (documented REQ/92 §3.2 envelope). */
export function sessionPayload40(text: string): `0x${string}` {
  const first = keccak256(toHex(text))
  const second = keccak256(concat([toHex(text), toHex('leanSPHINCS')]))
  return concat([first, `0x${second.slice(2, 18)}`])
}

/** True when `signature` (6,772 B) verifies `message` (40 B) under `publicKey` (40 B). */
export async function verifyLeanSphincs(
  publicKey: `0x${string}`,
  message: `0x${string}`,
  signature: `0x${string}`,
): Promise<boolean> {
  await engine()
  try {
    return await LeanSphincs.verify({ publicKey, payload: message, signature })
  } catch {
    return false
  }
}
