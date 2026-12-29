import { Kysely, sql } from 'kysely'

/**
 * R-#327 / m REQ/93 §3.4.1: una billetera PQ es otra fila de `billetera_usuario`
 * de la misma cuenta. `tipo` y `clave_pq` distinguen la identidad PQ de una EOA
 * sin tabla aparte; las filas existentes quedan como EOA.
 */
export async function up(db: Kysely<any>): Promise<void> {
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
}

export async function down(db: Kysely<any>): Promise<void> {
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
