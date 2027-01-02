/**
 * Post-quantum account address (https://gitlab.com/pasosdeJesus/m/-/work_items/93 §3.1,
 * https://gitlab.com/pasosdeJesus/m/-/work_items/94).
 *
 * EIP-8141 derives a keyed account address as the counterfactual CREATE2 address of the
 * determinist EIP-7997 factory over a minimal `initcode` that embeds
 * `verifier(20 B) ‖ len(key)(1 B) ‖ key(40 B)` and writes those words to `KEY_SLOT`
 * (ERC-7201, namespace `eip8141.key`), then `SETSELFDELEGATE(DEFAULT_ACCOUNT)`:
 *
 *   address = keccak256(0xff ++ EIP7997_FACTORY ++ salt ++ keccak256(initcode))[12:]
 *
 * `salt` is fixed (`bytes32(0)`): the `initcode` is what identifies the account. The same
 * formula gives the same address across chains and before deployment.
 */
import { keccak256, concat, toHex, hexToBytes } from 'viem'

/** EIP-7997 deterministic CREATE2 factory (stateless). */
export const EIP7997_FACTORY = '0x4e59b44847b379578588920cA78FbF26c0B4956C' as const

/** Provisional EIP-8141 verifier/account addresses (devnet). */
export const LEANSPHINCS_VERIFIER = '0x00000000000000000000000000000000000081a3' as const
export const DEFAULT_ACCOUNT = '0x0000000000000000000000000000000000008141' as const

/** The leanSPHINCS key is 40 B: `PK.seed (20 B) ‖ PK.root (20 B)`. */
export const PQ_PUBLIC_KEY_BYTES = 40

/** Fixed salt used by EIP-8141 (`bytes32(0)`). */
export function pqAccountSalt(): `0x${string}` {
  return `0x${'00'.repeat(32)}`
}

/** ERC-7201 slot of the `eip8141.key` namespace (EIP-8141 Constants table). */
export const KEY_SLOT = '0x4cf110af0614b7abfdf5bfd60516d2af6541bc1d8bea938b4179b8d8c495c500' as const

/** EIP-7851 SETSELFDELEGATE opcode (0xA7): takes `delegate_address`, ends the frame. */
export const SETSELFDELEGATE_OPCODE = 0xa7

function paddedKeyWords(verifier: `0x${string}`, key: `0x${string}`): `0x${string}`[] {
  const raw = hexToBytes(key)
  if (raw.length !== PQ_PUBLIC_KEY_BYTES) {
    throw new RangeError(`leanSPHINCS key must be ${PQ_PUBLIC_KEY_BYTES} bytes`)
  }
  const packed = hexToBytes(concat([verifier, toHex(new Uint8Array([raw.length])), key]))
  const words: `0x${string}`[] = []
  for (let at = 0; at < packed.length; at += 32) {
    const word = new Uint8Array(32)
    word.set(packed.subarray(at, at + 32))
    words.push(toHex(word))
  }
  return words
}

/** The minimal EIP-8141 initcode that writes the key words and self-delegates. */
export function pqAccountInitcode(
  key: `0x${string}`,
  verifier: `0x${string}` = LEANSPHINCS_VERIFIER,
): `0x${string}` {
  const words = paddedKeyWords(verifier, key)
  // SSTORE(KEY_SLOT + i, word)  →  PUSH32 word PUSH32 slot SSTORE
  // then SETSELFDELEGATE(DEFAULT_ACCOUNT) — the EIP-8141 deploy frame executes the
  // initcode inside the account, so the exact opcode encoding is frozen by the EIP.
  const stores = words.map((word, i) => {
    const slot = toHex(BigInt(KEY_SLOT) + BigInt(i), { size: 32 })
    // PUSH32 word, PUSH32 slot, SSTORE
    return concat(['0x7f', word, '0x7f', slot, '0x55'])
  })
  // PUSH20 DEFAULT_ACCOUNT, SETSELFDELEGATE (EIP-7851, 0xA7)
  const delegate = concat(['0x73', DEFAULT_ACCOUNT, `0x${SETSELFDELEGATE_OPCODE.toString(16).padStart(2, '0')}`])
  return concat(stores.concat(delegate))
}

/** The counterfactual account address (EIP-7997 factory, salt 0, EIP-8141 initcode). */
export function pqAccountAddress(
  key: `0x${string}`,
  options: { verifier?: `0x${string}` } = {},
): `0x${string}` {
  const initcode = pqAccountInitcode(key, options.verifier)
  const hash = keccak256(
    concat(['0xff', EIP7997_FACTORY, pqAccountSalt(), keccak256(initcode)]),
  )
  return `0x${hash.slice(-40)}` as `0x${string}`
}

/**
 * Contract helper for the wallet invariant `pqAccountAddress(clave_pq) = billetera`
 * (R-#97): true only when `address` is exactly the counterfactual address of the
 * normalized 40-byte public key. Malformed inputs return `false` instead of throwing.
 */
export function pqAddressMatchesKey(address: string, key: string): boolean {
  const addr = typeof address === 'string' ? address.trim().toLowerCase() : ''
  const normalizedKey = typeof key === 'string' ? key.trim().toLowerCase() : ''
  if (!/^0x[0-9a-f]{40}$/.test(addr) || !/^0x[0-9a-f]{80}$/.test(normalizedKey)) return false
  try {
    return pqAccountAddress(normalizedKey as `0x${string}`).toLowerCase() === addr
  } catch {
    return false
  }
}
