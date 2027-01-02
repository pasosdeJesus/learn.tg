/**
 * leanSPHINCS identity derivation and signing (https://gitlab.com/pasosdeJesus/m/-/work_items/92,
 * R-#97 refactor from learn.tg): from the 24-word BIP39 phrase derive the PQ key pair
 * and its `pqAccountAddress`; sign the 40-byte session payload with `ox/wasm`.
 *
 * The phrase and the PQ key stay on the device; this module is the shared browser
 * helper so consumers do not duplicate `ox` setup or the seed/address derivation.
 */
import { leanSphincsSeed, leanSphincsToHex, newMnemonic } from '@pasosdejesus/m/wallet'
import { Engine } from 'ox'
import { LeanSphincs } from 'ox/wasm'

import { pqAccountAddress } from './address.js'
import { sessionPayload40 } from './verify.js'

export interface PqIdentity {
  publicKey: `0x${string}`
  address: `0x${string}`
  privateKey: `0x${string}`
}

export interface DerivePqIdentityOptions {
  account?: number
  index?: number
  passphrase?: string
}

export interface NewPqIdentity {
  mnemonic: string
  identity: PqIdentity
}

let engineInstalled: Promise<void> | undefined

/** Installs the leanSPHINCS WebAssembly engine once per page/process. */
export async function ensurePqEngine(): Promise<void> {
  engineInstalled ??= Engine.install({ LeanSphincs: LeanSphincs.engine() }).then(() => undefined)
  await engineInstalled
}

/** Derives the leanSPHINCS key pair and its counterfactual PQ address from a 24-word phrase. */
export async function derivePqIdentity(
  mnemonic: string,
  options: DerivePqIdentityOptions = {},
): Promise<PqIdentity> {
  const seed = await leanSphincsSeed(mnemonic, options)
  await ensurePqEngine()
  const privateKey = leanSphincsToHex(seed)
  const publicKey = LeanSphincs.getPublicKey({ privateKey }).toLowerCase() as `0x${string}`
  const address = pqAccountAddress(publicKey).toLowerCase() as `0x${string}`
  return { publicKey, address, privateKey }
}

/** Generates a new 24-word PQ seed and derives its identity (explicit opt-in). */
export async function createPqIdentity(
  options: DerivePqIdentityOptions = {},
): Promise<NewPqIdentity> {
  const mnemonic = newMnemonic(24)
  return { mnemonic, identity: await derivePqIdentity(mnemonic, options) }
}

/** Signs a 40-byte leanSPHINCS payload with the PQ private key. */
export async function signPqPayload(
  privateKey: `0x${string}`,
  payload: `0x${string}`,
): Promise<`0x${string}`> {
  await ensurePqEngine()
  const signingKey = LeanSphincs.getSigningKey({ privateKey })
  return await LeanSphincs.sign({ signingKey, payload })
}

/** Signs the 40-byte session payload of a SIWE/session message. */
export async function signPqSessionPayload(
  privateKey: `0x${string}`,
  text: string,
): Promise<`0x${string}`> {
  return signPqPayload(privateKey, sessionPayload40(text))
}
