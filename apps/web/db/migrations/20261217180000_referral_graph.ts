import { Kysely, sql } from 'kysely'

/**
 * R-#324: grafo de referidos y Oikos personal.
 *
 * `referral_contact` guarda personas externas añadidas por un usuario (privadas
 * del dueño) y `referral_node_label` sus etiquetas privadas sobre cuentas reales
 * de su grafo. Las aristas de cuentas siguen viniendo de `referralrelationship`.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS referral_contact (
      id SERIAL PRIMARY KEY,
      owner_usuario_id INTEGER NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
      nombre VARCHAR(100) NOT NULL,
      categoria VARCHAR(20) NOT NULL
        CHECK (categoria IN ('family','friends','work','school','neighbors')),
      etapa VARCHAR(20) NOT NULL
        CHECK (etapa IN ('pray','care','share','disciple')),
      notas TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `.execute(db)

  await sql`
    CREATE INDEX IF NOT EXISTS idx_referral_contact_owner
      ON referral_contact(owner_usuario_id)
  `.execute(db)

  await sql`
    CREATE TABLE IF NOT EXISTS referral_node_label (
      id SERIAL PRIMARY KEY,
      owner_usuario_id INTEGER NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
      target_usuario_id INTEGER NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
      categoria VARCHAR(20)
        CHECK (categoria IN ('family','friends','work','school','neighbors')),
      etapa VARCHAR(20)
        CHECK (etapa IN ('pray','care','share','disciple')),
      notas TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (owner_usuario_id, target_usuario_id)
    )
  `.execute(db)

  await sql`
    CREATE INDEX IF NOT EXISTS idx_referral_node_label_owner
      ON referral_node_label(owner_usuario_id)
  `.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE IF EXISTS referral_node_label`.execute(db)
  await sql`DROP TABLE IF EXISTS referral_contact`.execute(db)
}
