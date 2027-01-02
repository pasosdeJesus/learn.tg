'use client'

/**
 * leanSPHINCS sign-in for learn.tg (m REQ/95 E5, R-#327, m REQ/97 §2.4).
 *
 * learn.tg supplies its SIWE text (`buildLearnTgSiweMessage`) and the NextAuth
 * credentials submission; the derivation, signature and nonce sequence come from
 * `@pasosdejesus/m/wallet/next` (`signInWithLeanSphincs`) and `generated-pq-connect`
 * (`derivePqIdentity`, `signPqSessionPayload`). The SIWE message address is the PQ
 * address (`pqAccountAddress(pqPublicKey)`); the server recomputes it and verifies
 * the signature (see `authorize()` in `app/api/auth/auth-options.ts`).
 */
import { signIn } from 'next-auth/react'
import { signInWithLeanSphincs } from '@pasosdejesus/m/wallet/next'
import { derivePqIdentity, signPqSessionPayload } from 'generated-pq-connect'
import { getAppChain } from '@/lib/app-chain'
import { buildLearnTgSiweMessage } from '@/lib/siwe-message'

/** Signs the SIWE message with the PQ key and submits it as NextAuth credentials. */
export async function signInWithPqIdentity(
  mnemonic: string,
  options: { account?: number } = {},
): Promise<string> {
  const { privateKey, publicKey, address } = await derivePqIdentity(mnemonic, options)
  return await signInWithLeanSphincs({
    address,
    publicKey,
    getNonce: async () => {
      const response = await fetch('/api/auth/csrf')
      const data = (await response.json().catch(() => ({}))) as { csrfToken?: string }
      return data.csrfToken ?? null
    },
    buildMessage: ({ address: pqAddress, nonce }) => buildLearnTgSiweMessage({
      address: pqAddress,
      nonce,
      chainId: getAppChain().id,
      domain: window.location.host,
      uri: window.location.origin,
    }),
    sign: ({ message }) => signPqSessionPayload(privateKey, message),
    submit: async ({ message, signature, publicKey: pqPublicKey }) => {
      const result = await signIn('credentials', {
        redirect: false,
        message,
        signature,
        scheme: 'leansphincs',
        pqPublicKey,
      })
      if (!result?.ok || result.error) return { ok: false, error: result?.error ?? 'auth-failed' }
      const normalized = address.toLowerCase()
      localStorage.setItem('learn.tg.sessionAddress', normalized)
      localStorage.setItem('learn.tg.sessionWalletScheme', 'pq')
      return { ok: true }
    },
  })
}
