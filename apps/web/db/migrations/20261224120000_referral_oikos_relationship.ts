import { Kysely, sql } from 'kysely'

/**
 * R-#324: relaciones Oikos propias del admin (o de cualquier dueño) entre
 * cuentas existentes. No son `referralrelationship`: son aristas del mapa
 * Oikos que el dueño agrega para acompañar a personas con cuenta, con su
 * etapa (`pray/care/share/disciple`) en `referral_node_label`.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS referral_oikos_relationship (
      id SERIAL PRIMARY KEY,
      owner_usuario_id INTEGER NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
      from_usuario_id INTEGER NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
      to_usuario_id INTEGER NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT referral_oikos_relationship_not_self
        CHECK (from_usuario_id <> to_usuario_id),
      UNIQUE (owner_usuario_id, from_usuario_id, to_usuario_id)
    )
  `.execute(db)

  await sql`
    CREATE INDEX IF NOT EXISTS idx_referral_oikos_relationship_owner
      ON referral_oikos_relationship(owner_usuario_id)
  `.execute(db)
  await sql`
    CREATE INDEX IF NOT EXISTS idx_referral_oikos_relationship_from
      ON referral_oikos_relationship(from_usuario_id)
  `.execute(db)
  await sql`
    CREATE INDEX IF NOT EXISTS idx_referral_oikos_relationship_to
      ON referral_oikos_relationship(to_usuario_id)
  `.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE IF EXISTS referral_oikos_relationship`.execute(db)
}
