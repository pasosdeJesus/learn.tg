/**
 * Canonical deployments of the `pq-connect` contracts (https://gitlab.com/pasosdeJesus/m/-/work_items/94).
 *
 * Every verifier contract is the official Geas bytecode from
 * `ethereum/lean-sphincs-specs` (`evm/bytecode/leansphincs_initcode.hex`, `sphincs-160`
 * set). Its runtime codehash must equal `LEANSPHINCS_RUNTIME_CODEHASH`.
 */
export const LEANSPHINCS_PUBLIC_KEY_BYTES = 40
export const LEANSPHINCS_MESSAGE_BYTES = 40
export const LEANSPHINCS_SIGNATURE_BYTES = 6772

/** Runtime codehash of the pinned `sphincs-160` verifier (from `LeanSphincs.sol`). */
export const LEANSPHINCS_RUNTIME_CODEHASH =
  '0x7f4f01064748f915da5d2761162d0899c90e50e4071630be24cde7e2200375ba' as const

/** Deployed leanSPHINCS verifier contracts by chain id. */
export const VERIFIER_DEPLOYMENTS: Record<number, `0x${string}`> = {
  /** Celo Sepolia (11142220) — deploy tx 0xf1341810…4644. */
  11142220: '0xbe662ebd2d57b6b78b59d52e7e30acd133eca7f0',
}

/** Deployed PqAccountFactory (CREATE2 accounts) by chain id. */
export const ACCOUNT_FACTORY_DEPLOYMENTS: Record<number, `0x${string}`> = {
  /** Celo Sepolia (11142220) — factory of the R-#95 E3 test account. */
  11142220: '0xd0620cd93a9e56eccd3cc0a34959c6fa487f865a',
}

/** ERC-4337 EntryPoint v0.7 (same address on every chain). */
export const ENTRY_POINT_V07 = '0x0000000071727De22E5E9d8BAf0edAc6f37da032' as const

/** The verifier address for a chain, if deployed. */
export function verifierFor(chainId: number): `0x${string}` | undefined {
  return VERIFIER_DEPLOYMENTS[chainId]
}
