import { Kysely, sql } from 'kysely'

// Diligent Records light (R-#258): ocho tablas para la contabilidad por
// partida doble de un negocio pequeño, varias por estudiante (una por
// `diligent_plan`, REQ/258 §3.10).
//
// - El dueño es `usuario_id`; el ámbito es `plan_id`.
// - Los importes son `numeric(14,2)` y llegan como texto desde la UI (§4.4).
// - Nada de totales guardados: resúmenes y presupuesto-vs-real se calculan
//   desde los asientos (§3.9).
// - `transaction_id` (uuid) es la clave de idempotencia de la cola offline y es
//   única global; el proyecto de un asiento es siempre su `plan_id`.
//
// Reversible.

const PLAN_TIPOS = ['business', 'ministry', 'personal']
const PLAN_ESTADOS = ['planificado', 'en_curso', 'cerrado']
const MONEDAS = ['SLE', 'USD']
const ACCOUNT_TIPOS = ['asset', 'liability', 'equity', 'revenue', 'expense']
const PERIODOS = ['mensual', 'trimestral', 'anual', 'unico']
const TX_TIPOS = ['income', 'expense', 'transfer', 'loan', 'repayment']
const TX_SOURCES = ['online', 'offline']
const EXPORT_ENTITIES = ['entries', 'budget', 'plan']
const EXPORT_FORMATS = ['csv', 'json', 'pdf']

/** `col IN ('a', 'b')` como expresión que Kysely acepta en un CHECK. */
function check(column: string, values: string[]) {
  const list = values.map((value) => `'${value}'`).join(', ')
  return sql.raw(`${column} IN (${list})`)
}

export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('diligent_plan')
    .addColumn('id', 'serial', (col) => col.primaryKey())
    .addColumn('usuario_id', 'integer', (col) =>
      col.references('usuario.id').onDelete('cascade').notNull(),
    )
    .addColumn('nombre', 'varchar(255)', (col) => col.notNull())
    .addColumn('tipo', 'varchar(20)', (col) => col.defaultTo('business').notNull())
    .addColumn('fecha_inicio', 'date', (col) => col.notNull())
    .addColumn('fecha_fin', 'date')
    .addColumn('pais', 'char(2)', (col) => col.notNull())
    .addColumn('proposito', 'text')
    .addColumn('mision', 'text')
    .addColumn('metas', 'jsonb')
    .addColumn('proyecciones', 'jsonb')
    .addColumn('moneda_principal', 'varchar(3)', (col) => col.defaultTo('SLE').notNull())
    .addColumn('estado', 'varchar(20)', (col) => col.defaultTo('planificado').notNull())
    .addColumn('metadata', 'jsonb', (col) => col.defaultTo('{}').notNull())
    .addColumn('created_at', 'timestamp', (col) => col.defaultTo('now()').notNull())
    .addColumn('updated_at', 'timestamp', (col) => col.defaultTo('now()').notNull())
    .addCheckConstraint('diligent_plan_tipo_check', check('tipo', PLAN_TIPOS))
    .addCheckConstraint('diligent_plan_estado_check', check('estado', PLAN_ESTADOS))
    .addCheckConstraint('diligent_plan_moneda_check', check('moneda_principal', MONEDAS))
    .execute()

  await db.schema
    .createIndex('diligent_plan_usuario_idx')
    .on('diligent_plan')
    .columns(['usuario_id'])
    .execute()

  await db.schema
    .createTable('diligent_account')
    .addColumn('id', 'serial', (col) => col.primaryKey())
    .addColumn('plan_id', 'integer', (col) =>
      col.references('diligent_plan.id').onDelete('cascade').notNull(),
    )
    .addColumn('usuario_id', 'integer', (col) =>
      col.references('usuario.id').onDelete('cascade').notNull(),
    )
    .addColumn('codigo', 'varchar(100)', (col) => col.notNull())
    .addColumn('nombre', 'varchar(255)', (col) => col.notNull())
    .addColumn('tipo', 'varchar(20)', (col) => col.notNull())
    .addColumn('moneda', 'varchar(3)', (col) => col.notNull())
    .addColumn('es_personalizada', 'boolean', (col) => col.defaultTo(true).notNull())
    .addColumn('is_active', 'boolean', (col) => col.defaultTo(true).notNull())
    .addColumn('created_at', 'timestamp', (col) => col.defaultTo('now()').notNull())
    .addColumn('updated_at', 'timestamp', (col) => col.defaultTo('now()').notNull())
    .addUniqueConstraint('diligent_account_plan_codigo_moneda_key', [
      'plan_id',
      'codigo',
      'moneda',
    ])
    .addCheckConstraint('diligent_account_tipo_check', check('tipo', ACCOUNT_TIPOS))
    .addCheckConstraint('diligent_account_moneda_check', check('moneda', MONEDAS))
    .execute()

  await db.schema
    .createIndex('diligent_account_plan_idx')
    .on('diligent_account')
    .columns(['plan_id'])
    .execute()

  await db.schema
    .createTable('diligent_budget')
    .addColumn('id', 'serial', (col) => col.primaryKey())
    .addColumn('plan_id', 'integer', (col) =>
      col.references('diligent_plan.id').onDelete('cascade').notNull(),
    )
    .addColumn('usuario_id', 'integer', (col) =>
      col.references('usuario.id').onDelete('cascade').notNull(),
    )
    .addColumn('nombre', 'varchar(255)', (col) => col.notNull())
    .addColumn('periodo', 'varchar(20)', (col) => col.notNull())
    .addColumn('fecha_inicio', 'date', (col) => col.notNull())
    .addColumn('fecha_fin', 'date', (col) => col.notNull())
    .addColumn('moneda', 'varchar(3)', (col) => col.notNull())
    .addColumn('created_at', 'timestamp', (col) => col.defaultTo('now()').notNull())
    .addColumn('updated_at', 'timestamp', (col) => col.defaultTo('now()').notNull())
    .addCheckConstraint('diligent_budget_periodo_check', check('periodo', PERIODOS))
    .addCheckConstraint('diligent_budget_moneda_check', check('moneda', MONEDAS))
    .execute()

  await db.schema
    .createIndex('diligent_budget_plan_idx')
    .on('diligent_budget')
    .columns(['plan_id'])
    .execute()

  await db.schema
    .createTable('diligent_budget_line')
    .addColumn('id', 'serial', (col) => col.primaryKey())
    .addColumn('budget_id', 'integer', (col) =>
      col.references('diligent_budget.id').onDelete('cascade').notNull(),
    )
    .addColumn('account_id', 'integer', (col) =>
      col.references('diligent_account.id').onDelete('cascade').notNull(),
    )
    .addColumn('monto_presupuestado', 'decimal(14, 2)', (col) => col.notNull())
    .addColumn('moneda', 'varchar(3)', (col) => col.notNull())
    .addUniqueConstraint('diligent_budget_line_budget_account_key', ['budget_id', 'account_id'])
    .addCheckConstraint('diligent_budget_line_moneda_check', check('moneda', MONEDAS))
    .execute()

  await db.schema
    .createTable('diligent_transaction')
    .addColumn('id', 'serial', (col) => col.primaryKey())
    .addColumn('usuario_id', 'integer', (col) =>
      col.references('usuario.id').onDelete('cascade').notNull(),
    )
    .addColumn('transaction_id', 'uuid', (col) => col.notNull().unique())
    .addColumn('plan_id', 'integer', (col) =>
      col.references('diligent_plan.id').onDelete('cascade').notNull(),
    )
    .addColumn('budget_id', 'integer', (col) =>
      col.references('diligent_budget.id').onDelete('set null'),
    )
    .addColumn('fecha', 'date', (col) => col.notNull())
    .addColumn('descripcion', 'varchar(255)')
    .addColumn('tipo', 'varchar(20)', (col) => col.notNull())
    .addColumn('source', 'varchar(10)', (col) => col.defaultTo('online').notNull())
    .addColumn('receipt_url', 'text')
    .addColumn('metadata', 'jsonb', (col) => col.defaultTo('{}').notNull())
    .addColumn('created_at', 'timestamp', (col) => col.defaultTo('now()').notNull())
    .addColumn('updated_at', 'timestamp', (col) => col.defaultTo('now()').notNull())
    .addCheckConstraint('diligent_transaction_tipo_check', check('tipo', TX_TIPOS))
    .addCheckConstraint('diligent_transaction_source_check', check('source', TX_SOURCES))
    .execute()

  await db.schema
    .createIndex('diligent_transaction_plan_fecha_idx')
    .on('diligent_transaction')
    .columns(['plan_id', 'fecha'])
    .execute()

  await db.schema
    .createIndex('diligent_transaction_usuario_idx')
    .on('diligent_transaction')
    .columns(['usuario_id'])
    .execute()

  await db.schema
    .createTable('diligent_transaction_entry')
    .addColumn('id', 'serial', (col) => col.primaryKey())
    .addColumn('transaction_id', 'integer', (col) =>
      col.references('diligent_transaction.id').onDelete('cascade').notNull(),
    )
    .addColumn('account_id', 'integer', (col) =>
      col.references('diligent_account.id').onDelete('restrict').notNull(),
    )
    .addColumn('amount', 'decimal(14, 2)', (col) => col.notNull())
    .addColumn('currency', 'varchar(3)', (col) => col.notNull())
    .addColumn('created_at', 'timestamp', (col) => col.defaultTo('now()').notNull())
    .addCheckConstraint(
      'diligent_transaction_entry_currency_check',
      check('currency', MONEDAS),
    )
    .execute()

  await db.schema
    .createIndex('diligent_transaction_entry_transaction_idx')
    .on('diligent_transaction_entry')
    .columns(['transaction_id'])
    .execute()

  await db.schema
    .createIndex('diligent_transaction_entry_account_idx')
    .on('diligent_transaction_entry')
    .columns(['account_id'])
    .execute()

  await db.schema
    .createTable('diligent_export')
    .addColumn('id', 'serial', (col) => col.primaryKey())
    .addColumn('usuario_id', 'integer', (col) =>
      col.references('usuario.id').onDelete('cascade').notNull(),
    )
    .addColumn('plan_id', 'integer', (col) =>
      col.references('diligent_plan.id').onDelete('set null'),
    )
    .addColumn('entity', 'varchar(20)', (col) => col.notNull())
    .addColumn('entity_id', 'integer')
    .addColumn('format', 'varchar(10)', (col) => col.notNull())
    // `date_from`/`date_to` y no `from`/`to`: son palabras reservadas de SQL y
    // obligarían a comillas en cada consulta cruda (REQ/258 §3.7).
    .addColumn('date_from', 'date')
    .addColumn('date_to', 'date')
    .addColumn('created_at', 'timestamp', (col) => col.defaultTo('now()').notNull())
    .addCheckConstraint('diligent_export_entity_check', check('entity', EXPORT_ENTITIES))
    .addCheckConstraint('diligent_export_format_check', check('format', EXPORT_FORMATS))
    .execute()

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
}

export async function down(db: Kysely<any>): Promise<void> {
  // Orden inverso por las claves foráneas.
  await db.schema.dropTable('diligent_upload').execute()
  await db.schema.dropTable('diligent_export').execute()
  await db.schema.dropTable('diligent_transaction_entry').execute()
  await db.schema.dropTable('diligent_transaction').execute()
  await db.schema.dropTable('diligent_budget_line').execute()
  await db.schema.dropTable('diligent_budget').execute()
  await db.schema.dropTable('diligent_account').execute()
  await db.schema.dropTable('diligent_plan').execute()
}
