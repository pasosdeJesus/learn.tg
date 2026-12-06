// R-#258 P6: las rutas del motor no conocen la sesión, la base ni la compuerta del
// piloto; el host las inyecta una vez. `authenticate` recibe la **pista de billetera**
// (la autenticación sigue siendo con billetera) y devuelve el usuario del host.

import type { Kysely } from 'kysely'

export interface DiligentUser {
  usuario: { id: number }
  billetera?: { billetera: string } | null
}

export interface DiligentServerDeps {
  /** Conexión del host (Kysely sobre su esquema). */
  db: () => Kysely<any>
  /** Sesión + pista de billetera; `null` → 401. */
  authenticate: (req: Request, walletHint?: string) => Promise<DiligentUser | null>
  /** Compuerta del piloto. Si el host no la inyecta, **nadie pasa** (cerrada por
   * omisión): una herramienta en piloto no se abre por olvido de configuración. */
  allowed?: (wallet?: string | null) => boolean
}

let deps: DiligentServerDeps | null = null

export function configureDiligent(input: DiligentServerDeps): void {
  deps = input
}

export function diligentDeps(): DiligentServerDeps {
  if (!deps) {
    throw new Error('Diligent engine not configured: call configureDiligent() from the host')
  }
  return {
    ...deps,
    allowed: deps.allowed ?? (() => false),
  }
}

/** Sólo para pruebas: olvida la configuración. */
export function resetDiligentForTests(): void {
  deps = null
}

/** Pista de billetera de una petición: query primero (GET y también POST del cliente). */
export function walletHintOf(req: Request): string {
  const url = new URL(req.url)
  return url.searchParams.get('walletAddress') || url.searchParams.get('wallet') || ''
}
