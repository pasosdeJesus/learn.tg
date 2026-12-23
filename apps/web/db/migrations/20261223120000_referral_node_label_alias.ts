import { Kysely, sql } from 'kysely'

// Private alias an owner gives to a real account in their Oikos Map.
export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE referral_node_label ADD COLUMN IF NOT EXISTS alias varchar(100)`.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE referral_node_label DROP COLUMN IF EXISTS alias`.execute(db)
}
