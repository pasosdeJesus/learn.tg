import { Kysely, sql } from 'kysely'

// R-#309 §3.1: bitácora mínima para auditoría mientras no existe la edición completa.
// Append-only de verdad: un trigger rechaza UPDATE y DELETE, así que ni la app ni una
// consulta manual pueden reescribir el pasado.
//
// Reversible.

export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('diligent_audit')
    .addColumn('id', 'serial', (col) => col.primaryKey())
    .addColumn('usuario_id', 'integer', (col) =>
      col.references('usuario.id').onDelete('cascade').notNull(),
    )
    .addColumn('plan_id', 'integer', (col) =>
      col.references('diligent_plan.id').onDelete('set null'),
    )
    .addColumn('accion', 'varchar(20)', (col) => col.notNull())
    .addColumn('entidad', 'varchar(20)', (col) => col.notNull())
    .addColumn('entidad_id', 'integer')
    .addColumn('datos', 'jsonb', (col) => col.defaultTo('{}').notNull())
    .addColumn('created_at', 'timestamp', (col) => col.defaultTo('now()').notNull())
    .addCheckConstraint(
      'diligent_audit_accion_check',
      sql.raw(`accion IN ('created', 'updated', 'deleted', 'frame')`),
    )
    .addCheckConstraint(
      'diligent_audit_entidad_check',
      sql.raw(`entidad IN ('transaction', 'plan', 'account', 'budget', 'frame')`),
    )
    .execute()

  await db.schema
    .createIndex('diligent_audit_plan_fecha_idx')
    .on('diligent_audit')
    .columns(['plan_id', 'created_at'])
    .execute()

  await db.schema
    .createIndex('diligent_audit_usuario_fecha_idx')
    .on('diligent_audit')
    .columns(['usuario_id', 'created_at'])
    .execute()

  await sql`
    create function diligent_audit_inmutable() returns trigger as $$
    begin
      raise exception 'diligent_audit es append-only (R-#309)';
    end;
    $$ language plpgsql
  `.execute(db)

  await sql`
    create trigger diligent_audit_no_update_delete
    before update or delete on diligent_audit
    for each row execute function diligent_audit_inmutable()
  `.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`drop trigger if exists diligent_audit_no_update_delete on diligent_audit`.execute(db)
  await sql`drop function if exists diligent_audit_inmutable()`.execute(db)
  await db.schema.dropTable('diligent_audit').execute()
}
