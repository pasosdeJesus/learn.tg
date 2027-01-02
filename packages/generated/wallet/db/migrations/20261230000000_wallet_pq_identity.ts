// Migración del motor `wallet` (R-#97, refactorizado desde learn.tg R-#327): una
// billetera PQ es otra fila de `billetera_usuario` de la misma cuenta. `tipo` y
// `clave_pq` distinguen la identidad PQ de una EOA sin tabla aparte; las filas
// existentes quedan como EOA. La invariante
// `pqAccountAddress(clave_pq) = billetera` se valida en el servidor/transacción
// del consumidor (requiere keccak/initcode); aquí se fijan formato, coherencia y
// unicidad de la clave PQ.
import { Kysely, sql } from 'kysely'

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE public.billetera_usuario
      ADD COLUMN IF NOT EXISTS tipo character varying(4) NOT NULL DEFAULT 'eoa',
      ADD COLUMN IF NOT EXISTS clave_pq character varying(100)
  `.execute(db)

  await sql`
    ALTER TABLE public.billetera_usuario
      DROP CONSTRAINT IF EXISTS billetera_usuario_tipo_check
  `.execute(db)
  await sql`
    ALTER TABLE public.billetera_usuario
      ADD CONSTRAINT billetera_usuario_tipo_check
      CHECK (tipo IN ('eoa', 'pq'))
  `.execute(db)

  await sql`
    ALTER TABLE public.billetera_usuario
      DROP CONSTRAINT IF EXISTS billetera_usuario_pq_key_check
  `.execute(db)
  await sql`
    ALTER TABLE public.billetera_usuario
      ADD CONSTRAINT billetera_usuario_pq_key_check
      CHECK ((tipo = 'pq') = (clave_pq IS NOT NULL))
  `.execute(db)

  await sql`
    ALTER TABLE public.billetera_usuario
      DROP CONSTRAINT IF EXISTS billetera_usuario_pq_key_format_check
  `.execute(db)
  await sql`
    ALTER TABLE public.billetera_usuario
      ADD CONSTRAINT billetera_usuario_pq_key_format_check
      CHECK (clave_pq IS NULL OR clave_pq ~* '^0x[0-9a-f]{80}$')
  `.execute(db)

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS billetera_usuario_clave_pq_key
      ON public.billetera_usuario (LOWER(clave_pq))
      WHERE clave_pq IS NOT NULL
  `.execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX IF EXISTS public.billetera_usuario_clave_pq_key`.execute(db)
  await sql`
    ALTER TABLE public.billetera_usuario
      DROP CONSTRAINT IF EXISTS billetera_usuario_pq_key_format_check
  `.execute(db)
  await sql`
    ALTER TABLE public.billetera_usuario
      DROP CONSTRAINT IF EXISTS billetera_usuario_pq_key_check
  `.execute(db)
  await sql`
    ALTER TABLE public.billetera_usuario
      DROP CONSTRAINT IF EXISTS billetera_usuario_tipo_check
  `.execute(db)
  await sql`
    ALTER TABLE public.billetera_usuario
      DROP COLUMN IF EXISTS clave_pq,
      DROP COLUMN IF EXISTS tipo
  `.execute(db)
}
