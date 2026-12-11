/**
 * The SIWE (EIP-4361) message learn.tg signs, in one place (R-#233).
 *
 * Three clients build it: the in-app wallet, the browser wallet button and the
 * second-wallet link (R-#288), and the server verifies all of them with
 * `verifySiwe` from `@pasosdejesus/m/auth/siwe`. The text comes from `m` on
 * purpose: it is byte-identical to `siwe` v3 `prepareMessage()` (pinned by a test
 * in `m` and by `lib/__tests__/siwe-message.test.ts` here), so signing with the
 * shared builder cannot drift from what the server accepts. The statement,
 * domain and URI belong to learn.tg and stay here.
 */
import { buildSiweMessage } from '@pasosdejesus/m/auth/siwe'
import { getAddress } from 'viem'

/** Statement learn.tg sends; the server does not validate it, but keep it one. */
export const SIWE_STATEMENT = 'Sign in to Learn through games.'

/**
 * Builds the message a wallet signs. `domain` is the host the page is served
 * from (`window.location.host`) and `uri` its origin: the server checks the
 * first against its allowlist and the nonce against the NextAuth CSRF token.
 */
export function buildLearnTgSiweMessage(args: {
  address: string
  nonce: string
  chainId: number
  domain: string
  uri: string
  /** Defaults to the sign-in statement; linking a second wallet says so. */
  statement?: string
  issuedAt?: string
}): string {
  return buildSiweMessage({
    domain: args.domain,
    address: getAddress(args.address),
    statement: args.statement ?? SIWE_STATEMENT,
    uri: args.uri,
    version: '1',
    chainId: args.chainId,
    nonce: args.nonce,
    issuedAt: args.issuedAt ?? new Date().toISOString(),
  })
}
