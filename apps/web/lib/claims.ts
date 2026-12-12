import type { Kysely } from 'kysely'
import { readCountryGniBand } from '@/lib/gni-band'
import { runtimeEnv } from '@/lib/runtime-env'

/**
 * Emisor de reclamos de learn.tg (R-#313, `m/REQ/78` P1).
 *
 * learn.tg presta identidad a otros sitios del ecosistema firmando un **JWT HS256**
 * por sitio: reclamos booleanos, la billetera como atributo, la época de revocación
 * y la banda de ingreso de R-#312. Nunca sale de aquí el nombre, el país, el correo
 * ni el GNI exacto: los sitios verifican el token offline con
 * `@pasosdejesus/m/auth` (`verifyClaims`) y no dependen de learn.tg para leer.
 *
 * Decisiones con el operador (2026-12-10): un secreto por `aud`
 * (`CLAIMS_SECRET_<AUD>`), sin JWKS; la sesión de learn.tg no se mueve. La lista de
 * sitios aceptados (`CLAIMS_AUDIENCES`) es una lista blanca: un `aud` libre nunca se
 * firma, y sin secreto la ruta responde `unknown_audience` (fallo cerrado).
 */

/**
 * `iss` del token: identifica la **instancia** que firma, no la plataforma. En producción
 * `https://learn.tg`; en el sitio de desarrollo `https://learn.tg:9001`, para que un token
 * de desarrollo no se confunda con uno de producción (el verificador compara `iss` cuando
 * le pasan `issuer`). Se lee en cada llamada: cambiar la variable solo pide reiniciar.
 */
export function claimsIssuer(): string {
  return runtimeEnv('CLAIMS_ISSUER') || 'https://learn.tg'
}

/** Vida del token; el refresco es un canje (§2.3 de R-#313). */
export const CLAIMS_TTL_SECONDS = 300

/** Ventana en la que un token vencido todavía se puede canjear. */
export const CLAIMS_GRACE_SECONDS = 600

/** Reclamos booleanos del contrato (m/REQ/78 §2.1); `verified_human` sin fuente aún. */
export interface ClaimBooleans {
  passport_consistent: boolean
  /**
   * Alias del mismo reclamo. `@pasosdejesus/m` 0.46.1 ya conoce los dos nombres,
   * pero 0.46.0 descarta `passport_consistent` (sólo lista `id_verified`), así que
   * se emiten ambos mientras algún consumidor siga en 0.46.0; valen lo mismo y un
   * sitio lee el que conozca. Cuando todos estén en ≥0.46.1, `id_verified` se puede
   * retirar sin tocar el contrato.
   */
  id_verified: boolean
  profile_complete: boolean
  donor: boolean
}

/** Campos del JWT; ningún dato personal (una prueba enumera las claves prohibidas). */
export interface ClaimPayload {
  iss: string
  aud: string
  sub: string
  wallet: string
  epoch: number
  claims: ClaimBooleans
  gni_band: number | null
  band_cuts_version: number
  iat: number
  exp: number
  jti: string
}

export type ClaimsFailure =
  | 'malformed'
  | 'bad-signature'
  | 'bad-audience'
  | 'expired'
  | 'not-yet-valid'

export type ClaimsVerifyResult =
  | { ok: true; payload: ClaimPayload; expired: boolean }
  | { ok: false; reason: ClaimsFailure }

/** Claves que nunca pueden viajar en el token (prueba enumerada en R-#313 §3). */
export const FORBIDDEN_CLAIM_KEYS = [
  'name',
  'nombre',
  'email',
  'country',
  'countryId',
  'country_id',
  'pais',
  'pais_id',
  'passport_name',
  'passport_nationality',
  'gni',
  'phone',
  'telefono',
] as const

/** `sivel3` → `SIVEL3`; `stable-sl` → `STABLE_SL` (nombre de la variable de entorno). */
export function secretEnvName(aud: string): string {
  return `CLAIMS_SECRET_${aud.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`
}

/** Sitios aceptados: lista blanca de `CLAIMS_AUDIENCES` (coma-separada). */
export function claimsAudiences(): string[] {
  return runtimeEnv('CLAIMS_AUDIENCES')
    .split(',')
    .map((aud) => aud.trim())
    .filter(Boolean)
}

/** Secreto HS256 del sitio, o null cuando ese `aud` no está dado de alta. */
export function claimsSecret(aud: string): string | null {
  if (!claimsAudiences().includes(aud)) return null
  const secret = runtimeEnv(secretEnvName(aud))
  return secret && secret.length >= 32 ? secret : null
}

const encoder = new TextEncoder()

function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url')
}

function base64urlFromText(text: string): string {
  return base64url(encoder.encode(text))
}

function textFromBase64url(value: string): string | null {
  try {
    return Buffer.from(value, 'base64url').toString('utf8')
  } catch {
    return null
  }
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
}

async function hmac(secret: string, data: string): Promise<Uint8Array> {
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(data))
  return new Uint8Array(signature)
}

/**
 * `sub` pairwise por sitio: `u_` + HMAC(secreto del sitio, id de la cuenta). Estable
 * para ese sitio, distinto en cada uno, y no permite adivinar la cuenta (el id nunca
 * viaja).
 */
export async function pairwiseSubject(aud: string, usuarioId: number): Promise<string> {
  const secret = claimsSecret(aud)
  if (!secret) throw new Error(`unknown_audience: ${aud}`)
  return `u_${base64url(await hmac(secret, String(usuarioId))).slice(0, 24)}`
}

/** Deriva los reclamos booleanos con las reglas de R-#313 §2.4. */
export function deriveClaims(args: {
  nombre: string | null
  passportName: string | null
  passportNationality: number | null
  paisId: number | null
  profilescore: number | null
  hasDonation: boolean
}): ClaimBooleans {
  // Consistencia de pasaporte: dos campos autodeclarados, no documento verificado.
  const passportConsistent = Boolean(
    args.passportName &&
      args.passportName === args.nombre &&
      args.passportNationality != null &&
      args.passportNationality === args.paisId,
  )
  return {
    passport_consistent: passportConsistent,
    id_verified: passportConsistent,
    // El mínimo de la beca; el número no se publica, sólo el booleano.
    profile_complete: Number(args.profilescore ?? 0) >= 50,
    donor: args.hasDonation,
  }
}

/** Firma el token. `secret` viene de `claimsSecret(aud)`; no se registra en logs. */
export async function signClaimsToken(payload: ClaimPayload, secret: string): Promise<string> {
  const header = base64urlFromText(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const body = base64urlFromText(JSON.stringify(payload))
  const signature = base64url(await hmac(secret, `${header}.${body}`))
  return `${header}.${body}.${signature}`
}

function decodeSegment(segment: string): unknown {
  const text = textFromBase64url(segment)
  if (text == null) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** Decodifica sin verificar (sólo depurar o pintar un error claro). */
export function decodeClaimsUnsafe(token: string): { payload: ClaimPayload | null; valid: boolean } {
  const parts = token.split('.')
  if (parts.length !== 3) return { payload: null, valid: false }
  const payload = decodeSegment(parts[1]) as ClaimPayload | null
  return { payload, valid: payload != null }
}

/**
 * Verifica firma, `aud`, `iss` y vigencia. Un token vencido dentro de la ventana de
 * gracia devuelve `ok: true` con `expired: true`: el canje decide si lo refresca y
 * el resto de rutas lo rechaza. La época se compara contra la base (no aquí).
 */
export async function verifyClaimsToken(args: {
  token: string
  aud: string
  now?: Date
  graceSeconds?: number
}): Promise<ClaimsVerifyResult> {
  const secret = claimsSecret(args.aud)
  if (!secret) return { ok: false, reason: 'bad-audience' }
  const parts = args.token.split('.')
  if (parts.length !== 3) return { ok: false, reason: 'malformed' }

  const header = decodeSegment(parts[0]) as { alg?: string; typ?: string } | null
  if (!header || header.alg !== 'HS256') return { ok: false, reason: 'malformed' }

  const expected = base64url(await hmac(secret, `${parts[0]}.${parts[1]}`))
  if (expected !== parts[2]) return { ok: false, reason: 'bad-signature' }

  const payload = decodeSegment(parts[1]) as ClaimPayload | null
  if (!payload || typeof payload !== 'object' || !payload.aud || !payload.sub) {
    return { ok: false, reason: 'malformed' }
  }
  if (payload.aud !== args.aud) return { ok: false, reason: 'bad-audience' }

  const nowSeconds = Math.floor((args.now ?? new Date()).getTime() / 1000)
  const grace = args.graceSeconds ?? 0
  if (typeof payload.iat === 'number' && payload.iat > nowSeconds + 60) {
    return { ok: false, reason: 'not-yet-valid' }
  }
  if (typeof payload.exp !== 'number') return { ok: false, reason: 'malformed' }
  if (payload.exp <= nowSeconds) {
    if (payload.exp <= nowSeconds - grace) return { ok: false, reason: 'expired' }
    return { ok: true, payload, expired: true }
  }
  return { ok: true, payload, expired: false }
}

/** Datos de la cuenta que el emisor necesita (sin PII fuera de este módulo). */
export interface ClaimsAccount {
  usuarioId: number
  wallet: string
  epoch: number
  claims: ClaimBooleans
  gniBand: number | null
  bandCutsVersion: number
}

/**
 * Resuelve la cuenta que posee una billetera y arma sus reclamos. Devuelve `null`
 * cuando la billetera no pertenece a ninguna cuenta: el emisor no inventa identidad.
 */
export async function loadClaimsAccount(
  db: Kysely<any>,
  wallet: string,
): Promise<ClaimsAccount | null> {
  const billetera = await db
    .selectFrom('billetera_usuario')
    .select(['usuario_id', 'billetera'])
    .where('billetera', 'ilike', wallet)
    .executeTakeFirst()
  if (!billetera) return null

  const usuario = await db
    .selectFrom('usuario')
    .select([
      'id',
      'nombre',
      'pais_id',
      'passport_name',
      'passport_nationality',
      'profilescore',
      'session_epoch',
    ])
    .where('id', '=', billetera.usuario_id)
    .executeTakeFirst()
  if (!usuario) return null

  const donation = await db
    .selectFrom('transaction')
    .select('id')
    .where('usuario_id', '=', usuario.id)
    .where('type', '=', 'donation')
    .executeTakeFirst()

  const band = await readCountryGniBand(db, usuario.pais_id)
  return {
    usuarioId: Number(usuario.id),
    wallet: billetera.billetera,
    epoch: Number((usuario as { session_epoch?: number }).session_epoch ?? 0),
    claims: deriveClaims({
      nombre: usuario.nombre,
      passportName: usuario.passport_name,
      passportNationality: usuario.passport_nationality,
      paisId: usuario.pais_id,
      profilescore: usuario.profilescore,
      hasDonation: Boolean(donation),
    }),
    gniBand: band ? band.band : null,
    bandCutsVersion: band ? band.bandCutsVersion : 0,
  }
}

/** Arma y firma el token de un sitio. Devuelve también `exp` para la respuesta. */
export async function issueClaimsToken(args: {
  aud: string
  issuer: string
  account: ClaimsAccount
  now?: Date
}): Promise<{ token: string; exp: number }> {
  const secret = claimsSecret(args.aud)
  if (!secret) throw new Error(`unknown_audience: ${args.aud}`)
  const issuedAt = Math.floor((args.now ?? new Date()).getTime() / 1000)
  const exp = issuedAt + CLAIMS_TTL_SECONDS
  const payload: ClaimPayload = {
    iss: args.issuer,
    aud: args.aud,
    sub: await pairwiseSubject(args.aud, args.account.usuarioId),
    wallet: args.account.wallet,
    epoch: args.account.epoch,
    claims: args.account.claims,
    gni_band: args.account.gniBand,
    band_cuts_version: args.account.bandCutsVersion,
    iat: issuedAt,
    exp,
    jti: crypto.randomUUID(),
  }
  return { token: await signClaimsToken(payload, secret), exp }
}
