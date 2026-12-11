import { verifySiwe } from '@pasosdejesus/m/auth/siwe'
import { IS_PRODUCTION } from '@learn-tg/rewards/lib/config'

/**
 * Verificación SIWE del lado del servidor (R-#233 / doc/siwe-auth-flow.md).
 *
 * `auth-options.ts` verifica el mensaje de **inicio de sesión**; este módulo
 * extrae la misma política (dominio, red y nonce) para las rutas que verifican una
 * **segunda** billetera. El contrato del motor `wallet` exige que el consumidor
 * afirme que verificó la firma antes de enlazar (`siweVerified`), así que esta
 * función es la que sostiene esa afirmación.
 *
 * La verificación en sí viene de `@pasosdejesus/m/auth/siwe` (`verifySiwe`), que
 * sabe la forma del mensaje y no la política; aquí se queda lo que es de learn.tg:
 * los dominios aceptados y la red esperada. El mensaje lo construye
 * `lib/siwe-message.ts` en el cliente.
 */

/** Red que la app espera al firmar (Celo mainnet en producción, Sepolia en el resto). */
export function expectedChainId(): number {
  return IS_PRODUCTION ? 42220 : 11142220
}

/**
 * Hostnames aceptados como dominio del SIWE: los publicados en producción y, fuera
 * de ella, `localhost` (el sandbox corre en `:4000`).
 */
export function allowedAuthHostnames(): string[] {
  const hosts = [
    'learn.tg',
    'learntg.pdj.app',
    'learn.tg:9001',
    'learntg.pdj.app:9001',
  ]
  if (!IS_PRODUCTION) {
    hosts.push('localhost', 'localhost:4300', 'localhost:4000')
  }
  return hosts
}

export type SiweVerifyFailure =
  | 'wrong-network'
  | 'wrong-domain'
  | 'invalid-signature'
  | 'error'

export type SiweVerifyResult =
  | { ok: true; address: string }
  | { ok: false; reason: SiweVerifyFailure }

/**
 * Verifica un mensaje SIWE ya firmado: dominio esperado, red esperada y `nonce`
 * (el `csrfToken` de NextAuth). Devuelve la dirección del firmante tal como viene
 * en el mensaje, o el motivo del rechazo (sin distinguir al usuario del error de
 * firma). Un mensaje mal formado no lanza: se informa como `error`.
 */
export async function verifySiweMessage(args: {
  message: unknown
  signature: unknown
  nonce: string
  hostname: string
}): Promise<SiweVerifyResult> {
  if (!args.hostname || !allowedAuthHostnames().includes(args.hostname)) {
    return { ok: false, reason: 'wrong-domain' }
  }
  try {
    const result = await verifySiwe({
      message: String(args.message ?? ''),
      signature: String(args.signature ?? '0x0'),
      policy: {
        // The message must come from this very host, not from any allowed one.
        domains: [args.hostname],
        chainIds: [expectedChainId()],
        nonce: args.nonce,
      },
    })
    if (result.ok) return { ok: true, address: result.address }
    switch (result.reason) {
      case 'chain':
        return { ok: false, reason: 'wrong-network' }
      case 'domain':
      case 'nonce':
        return { ok: false, reason: 'wrong-domain' }
      case 'malformed':
        return { ok: false, reason: 'error' }
      default:
        // 'signature' | 'expired' | 'not_before'
        return { ok: false, reason: 'invalid-signature' }
    }
  } catch {
    return { ok: false, reason: 'error' }
  }
}
