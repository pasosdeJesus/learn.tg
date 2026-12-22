import { Kysely, sql } from 'kysely'

// Unifies learn.tg's local notifications table with the canonical schema of
// @pasosdejesus/m/notifications: opaque recipient, body, payload, read_at and
// idempotence by (recipient, type, ref_key).
//
// `usuario_id` stays as a compatibility extension synchronized from
// `recipient = 'user:<id>'`; wallet-handover uses it to delete a duplicate
// account's notifications and the existing FK keeps referential integrity.
export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE notifications ADD COLUMN IF NOT EXISTS recipient varchar(120)`.execute(db)
  await sql`ALTER TABLE notifications ADD COLUMN IF NOT EXISTS payload jsonb`.execute(db)
  await sql`ALTER TABLE notifications ADD COLUMN IF NOT EXISTS read_at timestamp without time zone`.execute(db)
  await sql`ALTER TABLE notifications RENAME COLUMN content TO body`.execute(db)

  await sql`
    UPDATE notifications
       SET recipient = CASE
         WHEN usuario_id IS NOT NULL THEN 'user:' || usuario_id::text
         ELSE 'legacy:' || id::text
       END
     WHERE recipient IS NULL OR btrim(recipient) = ''
  `.execute(db)

  await sql`
    UPDATE notifications
       SET type = COALESCE(type, ''), title = COALESCE(title, '')
     WHERE type IS NULL OR title IS NULL
  `.execute(db)

  await sql`ALTER TABLE notifications ALTER COLUMN recipient SET NOT NULL`.execute(db)
  await sql`ALTER TABLE notifications ALTER COLUMN type TYPE varchar(60), ALTER COLUMN type SET NOT NULL`.execute(db)
  await sql`ALTER TABLE notifications ALTER COLUMN title TYPE text, ALTER COLUMN title SET NOT NULL`.execute(db)
  await sql`ALTER TABLE notifications ALTER COLUMN ref_key TYPE varchar(150)`.execute(db)

  // Keep one row per idempotence key before creating the unique index. NULL
  // ref_key rows are not deduplicated (PostgreSQL treats NULLs as distinct).
  await sql`
    DELETE FROM notifications a
     USING notifications b
     WHERE a.id > b.id
       AND a.recipient = b.recipient
       AND a.type = b.type
       AND a.ref_key IS NOT NULL
       AND a.ref_key = b.ref_key
  `.execute(db)

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS notifications_recipient_type_ref_key_unique
      ON notifications (recipient, type, ref_key)
  `.execute(db)
  await sql`
    CREATE INDEX IF NOT EXISTS idx_notifications_recipient_unread
      ON notifications (recipient, is_read)
  `.execute(db)

  await sql`
    CREATE OR REPLACE FUNCTION notifications_sync_usuario_id()
    RETURNS trigger AS $$
    BEGIN
      IF NEW.recipient ~ '^user:[0-9]+$' THEN
        NEW.usuario_id := substring(NEW.recipient FROM 6)::integer;
      ELSE
        NEW.usuario_id := NULL;
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql
  `.execute(db)
  await sql`DROP TRIGGER IF EXISTS notifications_sync_usuario_id ON notifications`.execute(db)
  await sql`
    CREATE TRIGGER notifications_sync_usuario_id
    BEFORE INSERT OR UPDATE OF recipient ON notifications
    FOR EACH ROW EXECUTE FUNCTION notifications_sync_usuario_id()
  `.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TRIGGER IF EXISTS notifications_sync_usuario_id ON notifications`.execute(db)
  await sql`DROP FUNCTION IF EXISTS notifications_sync_usuario_id()`.execute(db)
  await sql`DROP INDEX IF EXISTS idx_notifications_recipient_unread`.execute(db)
  await sql`DROP INDEX IF EXISTS notifications_recipient_type_ref_key_unique`.execute(db)
  await sql`ALTER TABLE notifications DROP COLUMN IF EXISTS payload`.execute(db)
  await sql`ALTER TABLE notifications DROP COLUMN IF EXISTS read_at`.execute(db)
  await sql`ALTER TABLE notifications DROP COLUMN IF EXISTS recipient`.execute(db)
  await sql`ALTER TABLE notifications RENAME COLUMN body TO content`.execute(db)
  await sql`ALTER TABLE notifications ALTER COLUMN ref_key TYPE varchar(100) USING left(ref_key, 100)`.execute(db)
  await sql`ALTER TABLE notifications ALTER COLUMN title TYPE varchar(200) USING left(title, 200), ALTER COLUMN title DROP NOT NULL`.execute(db)
  await sql`ALTER TABLE notifications ALTER COLUMN type TYPE varchar(50) USING left(type, 50), ALTER COLUMN type DROP NOT NULL`.execute(db)
}
