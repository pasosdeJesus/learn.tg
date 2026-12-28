'use client'

/**
 * leanSPHINCS sign-in for learn.tg (m REQ/95 E5, R-#327).
 *
 * The SIWE message address is the PQ address (`pqAccountAddress(pqPublicKey)`), and the
 * signature is a leanSPHINCS `sphincs-160` signature over the 40-byte session payload of
 * the message (`sessionPayload40`). The server recomputes the PQ address from the public
 * key and verifies the signature; see `authorize()` in `app/api/auth/auth-options.ts`.
 */
import { signIn } from 'next-auth/react'
import { Engine } from 'ox'
import { LeanSphincs } from 'ox/wasm'
import { signInWithInAppWallet as submitInAppSignIn } from '@pasosdejesus/m/wallet/next'
import { leanSphincsSeed } from '@pasosdejesus/m/wallet'
import { pqAccountAddress, sessionPayload40 } from 'generated-pq-connect'
import { getAppChain } from '@/lib/app-chain'
import { buildLearnTgSiweMessage } from '@/lib/siwe-message'

export type PqSignInError = 'no-nonce' | 'no-accounts' | 'invalid-message' | 'auth-failed'

let engineInstalled: Promise<void> | undefined

async function installEngine(): Promise<void> {
  engineInstalled ??= Engine.install({ LeanSphincs: LeanSphincs.engine() }).then(() => undefined)
  await engineInstalled
}

/** SIWE message + leanSPHINCS signature over its 40-byte payload, submitted as credentials. */
export async function signInWithLeanSphincs(
  mnemonic: string,
  options: { account?: number } = {},
): Promise<string> {
  const seed = await leanSphincsSeed(mnemonic, { account: options.account ?? 0 })
  await installEngine()
  let seedHex = '0x'
  for (const byte of seed) seedHex += byte.toString(16).padStart(2, '0')
  const privateKey = seedHex as `0x${string}`
  const publicKey = LeanSphincs.getPublicKey({ privateKey })
  const address = pqAccountAddress(publicKey)

  const response = await fetch('/api/auth/csrf')
  const { csrfToken } = (await response.json().catch(() => ({}))) as { csrfToken?: string }
  if (!csrfToken) throw new Error('no-nonce' satisfies PqSignInError)

  const message = buildLearnTgSiweMessage({
    address,
    nonce: csrfToken,
    chainId: getAppChain().id,
    domain: window.location.host,
    uri: window.location.origin,
  })
  const signingKey = LeanSphincs.getSigningKey({ privateKey })
  const signature = await LeanSphincs.sign({ signingKey, payload: sessionPayload40(message) })

  const result = await signIn('credentials', {
    redirect: false,
    message,
    signature,
    scheme: 'leansphincs',
    pqPublicKey: publicKey,
  })
  if (!result?.ok || result.error) throw new Error('auth-failed' satisfies PqSignInError)
  const normalized = address.toLowerCase()
  localStorage.setItem('learn.tg.sessionAddress', normalized)
  return normalized
}

/** Re-export so the page's old helper keeps a single import path to `m`'s sign-in. */
export { submitInAppSignIn }
