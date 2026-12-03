// R-#258 P6: las migraciones del motor, con sus nombres originales para que una base
// que ya las aplicó las reconozca y no las repita. Cada app las compone en su
// `kysely.config.ts` (provider) junto con las suyas.
import type { Migration } from 'kysely'

import * as create_diligent_records from './create_diligent_records.js'
import * as anexos from './anexos.js'
import * as diligent_export_zip from './diligent_export_zip.js'
import * as diligent_monedas_cop_eur from './diligent_monedas_cop_eur.js'
import * as diligent_audit from './diligent_audit.js'

export const diligentMigrations: Record<string, Migration> = {
  '20261129120000_create_diligent_records': create_diligent_records,
  '20261201120000_anexos': anexos,
  '20261201150000_diligent_export_zip': diligent_export_zip,
  '20261202160000_diligent_monedas_cop_eur': diligent_monedas_cop_eur,
  '20261202190000_diligent_audit': diligent_audit,
}
