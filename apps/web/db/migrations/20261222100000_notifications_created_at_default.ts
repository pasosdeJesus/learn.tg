import { Kysely, sql } from 'kysely'

// The original table migration set `defaultTo(new Date())`, which froze the
// default at 2026-08-16. Writers now let the database stamp `created_at`
// (the canonical schema of @pasosdejesus/m/notifications uses now()), so new
// rows were dated 2026-08-16 and sank below the newest 50 legacy rows.
export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE notifications ALTER COLUMN created_at SET DEFAULT now()`.execute(db)
  await sql`
    UPDATE notifications
       SET created_at = now()
     WHERE created_at = '2026-08-16 18:21:31.035-05'::timestamptz
  `.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`
    ALTER TABLE notifications
    ALTER COLUMN created_at SET DEFAULT '2026-08-16 18:21:31.035-05'::timestamptz
  `.execute(db)
}
