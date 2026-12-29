'use client'

import { signIn } from 'next-auth/react'
import type { Eip1193Provider } from '@pasosdejesus/m/wallet'
import { signInWithInAppWallet as submitInAppSignIn } from '@pasosdejesus/m/wallet/next'
import { getAppChain } from '@/lib/app-chain'
import { buildLearnTgSiweMessage } from '@/lib/siwe-message'
import { invitationPrompt, resolveInvitationAfterAuthFailure } from '@/lib/wallet-invitations'
import { logger } from '@pasosdejesus/m/debug'

const TAG = 'in-app-siwe'

export type InAppSignInError = 'no-accounts' | 'no-csrf' | 'auth-failed'

export interface InAppSignInOptions {
  lang?: 'en' | 'es'
  /**
   * Decide si la billetera se une a la cuenta que la invitó (R-#265 §3.2).
   * Por defecto se pregunta con `window.confirm` (el consentimiento es explícito).
   */
  confirmInvitation?: (invitedBy: string | null) => boolean | Promise<boolean>
}

/** `m` calls the missing nonce `no-nonce`; learn.tg has always called it `no-csrf`. */
function translateError(error: unknown): unknown {
  const code = (error as Error)?.message
  if (code === 'no-nonce') return new Error('no-csrf' satisfies InAppSignInError)
  return error
}

/**
 * Signs in with the in-app wallet (SIWE) using the same endpoints as
 * `ConnectWalletButton`: the NextAuth session cookie is the credential, so this
 * only has to POST the signed message and remember the address for the cold
 * session fallback (#5719).
 *
 * The account → nonce → message → signature → submit → retry sequence is
 * `signInWithInAppWallet` from `@pasosdejesus/m/wallet/next` (m/REQ/74); learn.tg
 * only injects what is its own: the CSRF nonce, the SIWE text
 * (`lib/siwe-message.ts`), the NextAuth call and the invitation consent.
 *
 * When the callback rejects the wallet because it has a pending **invitation**
 * (R-#265 §3.2: an invited wallet must not create its own account on a plain
 * sign-in), it probes the invitation, asks for explicit confirmation, links the
 * wallet and retries the callback with the **same** signature.
 *
 * Throws `InAppSignInError` codes so callers can translate them.
 */
export async function signInWithInAppWallet(
  provider: Eip1193Provider,
  options: InAppSignInOptions = {},
): Promise<string> {
  const lang = options.lang === 'es' ? 'es' : 'en'
  let lastMessage = ''
  let lastSignature = ''

  let address: string
  try {
    address = await submitInAppSignIn(provider, {
      getNonce: async () => {
        const response = await fetch('/api/auth/csrf')
        const { csrfToken } = (await response.json().catch(() => ({}))) as { csrfToken?: string }
        return csrfToken ?? null
      },
      buildMessage: ({ account, nonce }) => buildLearnTgSiweMessage({
        address: account,
        nonce,
        // La red del mensaje es la de la app (`getAppChain()`), no la que declara
        // la billetera: es la que el servidor espera (`auth-options.ts` compara con
        // `IS_PRODUCTION ? 42220 : 11142220`) y la de los pagos. Firmar no depende
        // de la red, así que una billetera creada en Celo Sepolia puede entrar aquí.
        chainId: getAppChain().id,
        domain: window.location.host,
        uri: window.location.origin,
      }),
      submit: async ({ message, signature }) => {
        lastMessage = message
        lastSignature = signature
        // `signIn()` de next-auth/react refresca el SessionProvider después de un
        // callback exitoso con `redirect: false`; postear a mano obligaba a recargar
        // y la recarga saca la clave de la memoria (R-#265, doble desbloqueo).
        const result = await signIn('credentials', {
          redirect: false,
          message,
          signature,
          // R-#246 §8: `userevent` registra con qué billetera se inició sesión.
          walletSource: 'in-app',
        })
        logger.info(`signIn: status=${result?.status ?? 'none'} ok=${String(result?.ok)} error=${result?.error ?? 'none'}`, TAG)
        return { ok: Boolean(result?.ok) && !result?.error, error: result?.error ?? undefined }
      },
      onAuthFailure: async () => {
        const outcome = await resolveInvitationAfterAuthFailure({
          message: lastMessage,
          signature: lastSignature,
          confirm:
            options.confirmInvitation ??
            ((invitedBy) => window.confirm(invitationPrompt(lang, invitedBy))),
        })
        if (outcome === 'accepted') return 'accepted'
        logger.error(`sign-in rejected and invitation not accepted (${outcome})`, TAG)
        return 'rejected'
      },
    })
  } catch (error) {
    throw translateError(error)
  }

  // R-#256: el fallback se guarda en **minúsculas**, como `session.address` y todo
  // el resto de la app (doc/siwe-auth-flow.md §3). Guardarlo con checksum EIP-55
  // hacía que, sin sesión (por ejemplo sin conexión), la identidad cambiara de
  // forma: la clave `crossword-state-${address}` y las llamadas autenticadas
  // dejaban de coincidir y el estado guardado no se encontraba.
  const normalized = address.toLowerCase()
  localStorage.setItem('learn.tg.sessionAddress', normalized)
  localStorage.removeItem('learn.tg.sessionWalletScheme')
  return normalized
}
