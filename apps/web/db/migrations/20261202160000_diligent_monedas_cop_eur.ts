import { Kysely, sql } from 'kysely'

// R-#308 P0: los proyectos de JRS-Colombia se llevan en EUR (329, AECID) y COP
// (338/335/326). `MONEDAS` era `['SLE','USD']` con CHECK en cinco columnas, así
// que la siembra del demo fallaba en el primer INSERT.
//
// Sólo se amplían los CHECK; ninguna columna, índice ni dato cambia.
//
// Reversible: `down` se niega si ya hay filas en COP/EUR, porque convertir moneda
// en silencio corrompería los montos (el operador debe borrarlas o exportarlas).

const MONEDAS = `'SLE', 'USD', 'EUR', 'COP'`
const ANTERIORES = `'SLE', 'USD'`

interface Constraint {
  table: string
  name: string
  column: string
}

const CONSTRAINTS: Constraint[] = [
  { table: 'diligent_plan', name: 'diligent_plan_moneda_check', column: 'moneda_principal' },
  { table: 'diligent_account', name: 'diligent_account_moneda_check', column: 'moneda' },
  { table: 'diligent_budget', name: 'diligent_budget_moneda_check', column: 'moneda' },
  { table: 'diligent_budget_line', name: 'diligent_budget_line_moneda_check', column: 'moneda' },
  { table: 'diligent_transaction_entry', name: 'diligent_transaction_entry_currency_check', column: 'currency' },
]

async function recreate(db: Kysely<any>, values: string): Promise<void> {
  for (const { table, name, column } of CONSTRAINTS) {
    await db.schema.alterTable(table).dropConstraint(name).execute()
    await db.schema
      .alterTable(table)
      .addCheckConstraint(name, sql.raw(`${column} IN (${values})`))
      .execute()
  }
}

async function rowsInNewCurrencies(db: Kysely<any>) {
  const plan = await sql<{ n: string }>`select count(*)::text as n from diligent_plan where moneda_principal in ('EUR','COP')`.execute(db)
  const account = await sql<{ n: string }>`select count(*)::text as n from diligent_account where moneda in ('EUR','COP')`.execute(db)
  const entry = await sql<{ n: string }>`select count(*)::text as n from diligent_transaction_entry where currency in ('EUR','COP')`.execute(db)
  return Number(plan.rows[0]?.n ?? 0) + Number(account.rows[0]?.n ?? 0) + Number(entry.rows[0]?.n ?? 0)
}

export async function up(db: Kysely<any>): Promise<void> {
  await recreate(db, MONEDAS)
}

export async function down(db: Kysely<any>): Promise<void> {
  const rows = await rowsInNewCurrencies(db)
  if (rows > 0) {
    throw new Error(
      `No se puede revertir: hay ${rows} fila(s) en EUR/COP. Expórtalas o bórralas antes de volver a 'SLE'/'USD'.`,
    )
  }
  await recreate(db, ANTERIORES)
}
