// R-#258 P6: configuración del motor Diligent en learn.tg. Se importa una vez por
// cada ruta del motor (efecto de módulo) y le inyecta la base, la sesión con la pista
// de billetera y la compuerta del piloto. No lee la sesión el motor por su cuenta.
import { configureDiligent } from '@learn-tg/diligent/next'
import { newKyselyPostgresql } from '@/.config/kysely-db'
import { authenticateUser } from '@/lib/authenticateUser'
import { diligentApiAllowed } from '@/lib/diligent-access'

configureDiligent({
  db: () => newKyselyPostgresql(),
  authenticate: async (req, walletHint) => {
    const db = newKyselyPostgresql()
    const auth = await authenticateUser(db, walletHint || '')
    if (!auth) return null
    return {
      usuario: { id: auth.usuario.id },
      billetera: auth.billetera ? { billetera: auth.billetera.billetera } : null,
    }
  },
  allowed: (wallet) => diligentApiAllowed(wallet ?? null),
})
