import { NextResponse } from 'next/server'
import { keccak256, encodePacked, hashMessage, recoverAddress, type Address } from 'viem'
import { checkRateLimit } from '@pasosdejesus/m/ratelimit'
import { IS_PRODUCTION } from '@learn-tg/rewards/lib/config'
import { runtimeEnv } from '@/lib/runtime-env'

/**
 * Firma de socio de las rutas servidor-a-servidor (R-#313, `m/REQ/78` §2.7).
 *
 * El socio firma `keccak256(encodePacked(wallet, timestamp))` con `personal_sign`
 * (EIP-191) y manda `wallet`, `timestamp` y `signature`; aquí se recupera el
 * firmante, se comprueba la ventana de 5 minutos y que esté en
 * `AUTHORIZED_VERIFIERS` (direcciones o nombres de variables de entorno).
 *
 * `AUTHORIZED_VERIFIERS=*` (modo de prueba) se ignora en el **sitio de producción**
 * (`IS_PRODUCTION`, es decir `NEXT_PUBLIC_AUTH_URL=https://learn.tg`): el sitio de
 * desarrollo `learn.tg:9001` también compila con `NODE_ENV=production` pero sigue
 * siendo desarrollo, así que ahí el comodín vale.
 */

export const PARTNER_TIMESTAMP_WINDOW = 300

/**
 * Lista de firmantes autorizados. `*` sólo vale fuera del sitio de producción (el
 * de desarrollo sí lo admite); en producción se descarta y se registra, para que
 * una variable mal puesta no anule la llave.
 */
export function getAuthorizedVerifiers(): string[] {
  const raw = runtimeEnv('AUTHORIZED_VERIFIERS')
  if (!raw) return []
  if (raw.trim() === '*') {
    if (IS_PRODUCTION) {
      console.error('[PartnerAPI] AUTHORIZED_VERIFIERS=* is ignored in production')
      return []
    }
    return ['*']
  }
  return raw
    .split(',')
    .map((name) => {
      const trimmed = name.trim()
      if (trimmed.startsWith('0x')) return trimmed
      return runtimeEnv(trimmed)
    })
    .map((address) => address.toLowerCase())
    .filter(Boolean)
}

export type PartnerFailure =
  | 'missing'
  | 'expired'
  | 'bad-signature'
  | 'unauthorized'
  | 'rate-limited'

export type PartnerResult =
  | { ok: true; signer: string }
  | { ok: false; reason: PartnerFailure; retryAfter?: number }

/**
 * Verifica la firma del socio para la billetera de la petición, con la ventana de
 * 5 minutos y, si se pide, el limitador por IP de `@pasosdejesus/m/ratelimit`.
 */
export async function verifyPartnerRequest(args: {
  request: Request
  wallet: string | null | undefined
  timestamp: string | null | undefined
  signature: string | null | undefined
  rateLimit?: { scope: string; limit: number; windowMs: number }
}): Promise<PartnerResult> {
  if (args.rateLimit) {
    const limited = checkRateLimit(args.request, {
      scope: args.rateLimit.scope,
      limit: args.rateLimit.limit,
      windowMs: args.rateLimit.windowMs,
    })
    if (!limited.ok) {
      return { ok: false, reason: 'rate-limited', retryAfter: limited.retryAfter }
    }
  }

  const { wallet, timestamp, signature } = args
  if (!wallet || !timestamp || !signature) return { ok: false, reason: 'missing' }
  if (!wallet.startsWith('0x') || wallet.length !== 42) return { ok: false, reason: 'missing' }

  const ts = Number.parseInt(timestamp, 10)
  if (!Number.isFinite(ts) || ts <= 0) return { ok: false, reason: 'missing' }
  const now = Math.floor(Date.now() / 1000)
  if (Math.abs(now - ts) > PARTNER_TIMESTAMP_WINDOW) return { ok: false, reason: 'expired' }

  return verifyPartnerSignature({ wallet, timestamp: ts, signature })
}

/**
 * Sólo la firma, sin ventana ni límite: para el canje de un token, que ya trae su
 * propia vigencia y su `aud`. El llamador decide qué más comprobar.
 */
export async function verifyPartnerSignature(args: {
  wallet: string
  timestamp: number | string
  signature: string
}): Promise<PartnerResult> {
  const ts = typeof args.timestamp === 'number' ? args.timestamp : Number.parseInt(args.timestamp, 10)
  if (!Number.isFinite(ts) || ts <= 0) return { ok: false, reason: 'missing' }
  const messageHash = hashMessage(
    keccak256(encodePacked(['address', 'uint256'], [args.wallet as Address, BigInt(ts)])),
  )
  let signer: string
  try {
    signer = await recoverAddress({ hash: messageHash, signature: args.signature as `0x${string}` })
  } catch {
    return { ok: false, reason: 'bad-signature' }
  }
  const authorized = getAuthorizedVerifiers()
  if (!authorized.includes('*') && !authorized.includes(signer.toLowerCase())) {
    return { ok: false, reason: 'unauthorized' }
  }
  return { ok: true, signer: signer.toLowerCase() }
}

const PARTNER_ERROR_STATUS: Record<PartnerFailure, number> = {
  missing: 422,
  expired: 410,
  'bad-signature': 403,
  unauthorized: 403,
  'rate-limited': 429,
}

/**
 * Respuesta HTTP de un rechazo de socio, con los códigos que ya usa
 * `/api/verify`: 422 sin parámetros, 410 ventana vencida, 403 firma/firmante,
 * 429 límite por IP (`Retry-After`).
 */
export function partnerFailureResponse(partner: Extract<PartnerResult, { ok: false }>) {
  if (partner.reason === 'rate-limited') {
    return NextResponse.json(
      { error: 'Too many requests' },
      { status: 429, headers: { 'Retry-After': String(partner.retryAfter ?? 60) } },
    )
  }
  if (partner.reason === 'missing') {
    return NextResponse.json({ error: 'Invalid parameters' }, { status: PARTNER_ERROR_STATUS.missing })
  }
  if (partner.reason === 'expired') {
    return NextResponse.json({ error: 'Request expired' }, { status: PARTNER_ERROR_STATUS.expired })
  }
  return NextResponse.json(
    { error: 'Unauthorized partner' },
    { status: PARTNER_ERROR_STATUS[partner.reason] },
  )
}
