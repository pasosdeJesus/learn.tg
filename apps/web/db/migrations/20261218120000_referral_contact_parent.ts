import { Kysely, sql } from 'kysely'

/**
 * R-#324: ramas del Oikos Map ("Add branch").
 *
 * Una persona externa puede colgar de otra persona externa
 * (`parent_contact_id`) o de una cuenta real del grafo (`parent_usuario_id`).
 * Si ambas son NULL, cuelga del dueño (comportamiento anterior).
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    ALTER TABLE referral_contact
      ADD COLUMN IF NOT EXISTS parent_contact_id INTEGER
        REFERENCES referral_contact(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS parent_usuario_id INTEGER
        REFERENCES usuario(id) ON DELETE SET NULL
  `.execute(db)

  await sql`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'referral_contact_parent_not_both'
      ) THEN
        ALTER TABLE referral_contact
          ADD CONSTRAINT referral_contact_parent_not_both
          CHECK (parent_contact_id IS NULL OR parent_usuario_id IS NULL);
      END IF;
    END $$;
  `.execute(db)

  await sql`
    CREATE INDEX IF NOT EXISTS idx_referral_contact_parent_contact
      ON referral_contact(parent_contact_id)
  `.execute(db)
  await sql`
    CREATE INDEX IF NOT EXISTS idx_referral_contact_parent_usuario
      ON referral_contact(parent_usuario_id)
  `.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`
    ALTER TABLE referral_contact
      DROP CONSTRAINT IF EXISTS referral_contact_parent_not_both,
      DROP COLUMN IF EXISTS parent_usuario_id,
      DROP COLUMN IF EXISTS parent_contact_id
  `.execute(db)
}
