import { Kysely, sql } from 'kysely'

// R-#306 A1b: la exportación de un proyecto puede ser un ZIP con el JSON del
// negocio, sus recibos y un manifiesto de hashes. `diligent_export.format` tenía
// el CHECK `csv|json|pdf`; se amplía a `zip` (antes de esto no había filas con
// `pdf`, así que el cambio no invalida datos).
//
// Reversible.

export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .alterTable('diligent_export')
    .dropConstraint('diligent_export_format_check')
    .execute()

  await db.schema
    .alterTable('diligent_export')
    .addCheckConstraint(
      'diligent_export_format_check',
      sql.raw(`format IN ('csv', 'json', 'pdf', 'zip')`),
    )
    .execute()
}

export async function down(db: Kysely<any>): Promise<void> {
  // Si quedara alguna fila `zip`, volver atrás la deja fuera del CHECK; el
  // operador debe exportarla antes de revertir.
  await db.updateTable('diligent_export').set({ format: 'json' } as never).where('format', '=', 'zip').execute()

  await db.schema
    .alterTable('diligent_export')
    .dropConstraint('diligent_export_format_check')
    .execute()

  await db.schema
    .alterTable('diligent_export')
    .addCheckConstraint(
      'diligent_export_format_check',
      sql.raw(`format IN ('csv', 'json', 'pdf')`),
    )
    .execute()
}
