/**
 * Registro de peticiones abusivas o inválidas (sondeos automáticos).
 *
 * Por qué: el sitio recibe POST con `Next-Action: x` (y valores parecidos) de
 * escáneres que buscan Server Actions vulnerables. Next intenta resolver ese id,
 * falla y escribe un stack completo en el log del servidor
 * (`The Server Reference ID did not match the expected format`) sin decir de
 * dónde vino. En el log de nginx no se distinguen, así que se registra en la
 * aplicación: una línea JSON por petición con IP, método, ruta, agente y el
 * valor del header.
 *
 * El archivo se configura con `ABUSE_LOG` (por defecto
 * `/tmp/learn-tg-abuse.log`), igual que `SERVER_ERROR_LOG` en
 * `lib/server-errors.ts`.
 *
 * Solo se usa en el servidor. Igual que `server-errors.ts`, **no** se importa
 * `fs` con `import`: el proxy puede compilarse para edge y ahí `fs` no existe.
 */

/** `fs` de Node sin `import`, para no romper la compilación del runtime edge. */
function nodeFs(): typeof import('fs') | null {
  const getBuiltinModule = (process as unknown as {
    getBuiltinModule?: (id: string) => unknown
  }).getBuiltinModule
  if (typeof getBuiltinModule !== 'function') return null
  try {
    return getBuiltinModule('fs') as typeof import('fs')
  } catch {
    return null
  }
}

const DEFAULT_LOG = '/tmp/learn-tg-abuse.log'

/** Archivo del registro (configurable con `ABUSE_LOG`). */
export function abuseLogPath(): string {
  return process.env.ABUSE_LOG || DEFAULT_LOG
}

/**
 * IP del cliente. Prioriza `x-real-ip` (nginx lo pone con la conexión real) y
 * cae a la primera entrada de `x-forwarded-for`, luego a `cf-connecting-ip`.
 * Devuelve '' si no hay ninguna cabecera de proxy.
 */
export function clientIp(headers: Headers): string {
  const real = headers.get('x-real-ip')
  if (real && real.trim()) return real.trim()
  const forwarded = headers.get('x-forwarded-for')
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim()
    if (first) return first
  }
  const cf = headers.get('cf-connecting-ip')
  if (cf && cf.trim()) return cf.trim()
  return ''
}

/**
 * Id de Server Action de Next: sha1 (40 hex) o sha256 (64 hex) en versiones
 * nuevas. Cualquier otra cosa (p. ej. `x`) es un sondeo, no una acción real.
 */
export function isValidServerActionId(value: string | null): boolean {
  if (!value) return false
  return /^[0-9a-f]{40}$/i.test(value) || /^[0-9a-f]{64}$/i.test(value)
}

/**
 * ¿La petición es un sondeo de Server Actions? Sólo cuando trae el header
 * `Next-Action` con un valor que no puede ser un id válido.
 */
export function isServerActionProbe(headers: Headers): boolean {
  const action = headers.get('next-action')
  if (action === null) return false
  return !isValidServerActionId(action)
}

export interface AbuseEntry {
  /** Qué se detectó, por ejemplo `invalid-server-action`. */
  reason: string
  headers: Headers
  method: string
  /** Ruta con la query, tal como llegó. */
  url: string
}

/**
 * Escribe una línea JSON con la petición. Nunca lanza: el registro no debe
 * romper la respuesta.
 */
export function logAbuse(entry: AbuseEntry): void {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    reason: entry.reason,
    ip: clientIp(entry.headers),
    method: entry.method,
    url: entry.url.slice(0, 300),
    nextAction: (entry.headers.get('next-action') || '').slice(0, 80),
    userAgent: (entry.headers.get('user-agent') || '').slice(0, 200),
    referer: (entry.headers.get('referer') || '').slice(0, 200),
    forwardedFor: (entry.headers.get('x-forwarded-for') || '').slice(0, 200),
    host: entry.headers.get('x-forwarded-host') || entry.headers.get('host') || '',
  })
  console.warn(`[abuse] ${line}`)
  try {
    nodeFs()?.appendFileSync(abuseLogPath(), `${line}\n`)
  } catch {
    // Best-effort: si no se puede escribir, el aviso en stderr ya quedó.
  }
}
