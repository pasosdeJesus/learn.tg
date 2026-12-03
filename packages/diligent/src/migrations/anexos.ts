import { Kysely } from 'kysely'

// Anexos genéricos (R-#306 A0): una tabla `anexo` para todos los adjuntos de
// learn.tg y los recibos de Diligent Records apuntados por `receipt_id` en vez de
// una URL de texto (R-#258 §3.5/§3.8).
//
// - La ruta del archivo es explícita (`file_path`, subcarpeta por ámbito), no
//   derivada del id: así el respaldo de un proyecto es su carpeta.
// - `sha256` permite deduplicar por (usuario, ámbito, contenido) y verificar un
//   respaldo.
// - Reemplaza la tabla provisional `diligent_upload`, que no llegó a tener datos.
//
// Reversible.

export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('anexo')
    .addColumn('id', 'serial', (col) => col.primaryKey())
    .addColumn('usuario_id', 'integer', (col) =>
      col.references('usuario.id').onDelete('cascade').notNull(),
    )
    .addColumn('scope', 'varchar(20)', (col) => col.notNull())
    .addColumn('scope_id', 'integer', (col) => col.notNull())
    .addColumn('file_path', 'varchar(500)', (col) => col.notNull())
    .addColumn('file_name', 'varchar(255)', (col) => col.notNull())
    .addColumn('mime', 'varchar(255)', (col) => col.notNull())
    .addColumn('file_size', 'bigint', (col) => col.notNull())
    .addColumn('sha256', 'char(64)', (col) => col.notNull())
    .addColumn('descripcion', 'varchar(1500)')
    .addColumn('created_at', 'timestamp', (col) => col.defaultTo('now()').notNull())
    .addUniqueConstraint('anexo_usuario_scope_sha256_key', [
      'usuario_id',
      'scope',
      'scope_id',
      'sha256',
    ])
    .execute()

  await db.schema
    .createIndex('anexo_usuario_idx')
    .on('anexo')
    .columns(['usuario_id'])
    .execute()

  await db.schema
    .createIndex('anexo_scope_idx')
    .on('anexo')
    .columns(['scope', 'scope_id'])
    .execute()

  // El recibo de un asiento pasa a ser una referencia: se descarga por
  // `/api/anexos/[id]`, nunca por una URL guardada en la fila.
  await db.schema
    .alterTable('diligent_transaction')
    .addColumn('receipt_id', 'integer', (col) => col.references('anexo.id').onDelete('set null'))
    .execute()

  await db.schema.alterTable('diligent_transaction').dropColumn('receipt_url').execute()

  // La tabla provisional de R-#258 no llegó a usarse.
  await db.schema.dropTable('diligent_upload').execute()
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('diligent_upload')
    .addColumn('id', 'serial', (col) => col.primaryKey())
    .addColumn('usuario_id', 'integer', (col) =>
      col.references('usuario.id').onDelete('cascade').notNull(),
    )
    .addColumn('file_path', 'varchar(255)', (col) => col.notNull())
    .addColumn('file_size', 'bigint', (col) => col.notNull())
    .addColumn('created_at', 'timestamp', (col) => col.defaultTo('now()').notNull())
    .execute()

  await db.schema
    .createIndex('diligent_upload_usuario_idx')
    .on('diligent_upload')
    .columns(['usuario_id'])
    .execute()

  await db.schema
    .alterTable('diligent_transaction')
    .addColumn('receipt_url', 'text')
    .execute()

  await db.schema.alterTable('diligent_transaction').dropColumn('receipt_id').execute()

  await db.schema.dropTable('anexo').execute()
}
