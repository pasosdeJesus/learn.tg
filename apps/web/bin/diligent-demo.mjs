#!/usr/bin/env node
// Siembra un proyecto de demostración de Diligent Records (R-#258) para una
// billetera: cuentas, presupuesto del mes y ~22 asientos cuadrados repartidos en
// seis semanas. Idempotente: si ya existe un proyecto marcado como demo para ese
// usuario no duplica nada (--reset lo recrea).
//
// Uso (desde apps/web, con el .env de apps/):
//   node bin/diligent-demo.mjs --wallet 0x...            # crea el demo
//   node bin/diligent-demo.mjs --wallet 0x... --reset    # lo borra y lo recrea
//   node bin/diligent-demo.mjs --wallet 0x... --dry-run  # sólo dice qué haría
//
// No imprime secretos. No toca `transaction`: esto es el libro del negocio, no el
// movimiento de la plataforma (R-#258 §9.1).

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import pg from 'pg'

function loadEnv(path = '../../.env') {
  try {
    for (const line of readFileSync(new URL(path, import.meta.url), 'utf8').split('\n')) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
      if (!match) continue
      const value = match[2].replace(/^['"]|['"]$/g, '')
      if (process.env[match[1]] === undefined) process.env[match[1]] = value
    }
  } catch {
    // sin .env se usan las variables del entorno
  }
}

loadEnv()

const args = process.argv.slice(2)
const wallet = (args[args.indexOf('--wallet') + 1] || '').toLowerCase()
const reset = args.includes('--reset')
const dryRun = args.includes('--dry-run')
const whereOnly = args.includes('--where')

if (!wallet || !/^0x[0-9a-f]{40}$/.test(wallet)) {
  console.error('Uso: node bin/diligent-demo.mjs --wallet 0x... [--reset] [--dry-run]')
  process.exit(2)
}

/**
 * La contraseña puede no estar en el `.env` (psql la toma de `~/.pgpass`). Se
 * busca ahí también para que el script use la misma credencial que `bin/m db:*`.
 */
function passwordFromPgpass(host, port, database, user) {
  try {
    const content = readFileSync(join(homedir(), '.pgpass'), 'utf8')
    for (const raw of content.split(String.fromCharCode(10))) {
      if (!raw.trim() || raw.trim().startsWith('#')) continue
      // Formato: host:port:database:user:password (con `*` como comodín). Una
      // contraseña con `:` se pierde aquí, pero ninguna de las de este proyecto
      // lo lleva.
      const parts = raw.trim().split(':')
      if (parts.length < 5) continue
      const fileHost = parts[0]
      const filePort = parts[1]
      const fileDb = parts[2]
      const fileUser = parts[3]
      const filePassword = parts.slice(4).join(':')
      const matches = (value, pattern) => pattern === '*' || value === pattern
      if (
        matches(host, fileHost)
        && matches(String(port), filePort)
        && matches(database, fileDb)
        && matches(user, fileUser)
      ) {
        return filePassword
      }
    }
  } catch {
    // sin .pgpass: se intenta sin contraseña
  }
  return undefined
}

const pgHost = process.env.PGHOST || process.env.PGHOSTNAME || 'localhost'
const pgPort = Number(process.env.PGPORT || 5432)
const pgDatabase = process.env.PGDATABASE || 'learntg_des'
const pgUser = process.env.PGUSER || process.env.PGUSERNAME
const pgPassword = process.env.PGPASSWORD || passwordFromPgpass(pgHost, pgPort, pgDatabase, pgUser)

const client = new pg.Client({
  host: pgHost,
  port: pgPort,
  database: pgDatabase,
  user: pgUser,
  password: pgPassword,
})

const q = (text, params) => client.query(text, params)

function isoDate(daysAgo) {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() - daysAgo)
  return date.toISOString().slice(0, 10)
}

function monthStart(daysAgo) {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() - daysAgo)
  return `${date.toISOString().slice(0, 8)}01`
}

async function main() {
  await client.connect()

  const { rows: billeteras } = await q(
    'select usuario_id from billetera_usuario where lower(billetera) = $1 limit 1',
    [wallet],
  )
  if (billeteras.length === 0) {
    console.error('Esa billetera no pertenece a ninguna cuenta. Conéctala y firma una vez en learn.tg.')
    process.exit(1)
  }
  const usuarioId = billeteras[0].usuario_id
  console.log(`[demo] base ${pgHost}:${pgPort}/${pgDatabase} (usuario ${pgUser})`)
  console.log(`[demo] usuario ${usuarioId} para ${wallet.slice(0, 10)}…`)

  if (whereOnly) {
    const { rows: proyectos } = await q(
      `select p.id, p.nombre, p.estado,
              (select count(*) from diligent_transaction t where t.plan_id = p.id) as asientos
       from diligent_plan p where p.usuario_id = $1 order by p.id`,
      [usuarioId],
    )
    if (proyectos.length === 0) console.log('[demo] este usuario no tiene proyectos')
    for (const proyecto of proyectos) {
      console.log(`[demo] plan ${proyecto.id} «${proyecto.nombre}» (${proyecto.estado}), ${proyecto.asientos} asientos`)
    }
    return
  }

  const { rows: anteriores } = await q(
    `select id, nombre from diligent_plan
     where usuario_id = $1 and (metadata->>'demo') = 'true'
     order by id`,
    [usuarioId],
  )
  if (anteriores.length > 0 && !reset) {
    console.log(`[demo] ya existe: plan ${anteriores[0].id} «${anteriores[0].nombre}»`)
    console.log('[demo] usa --reset para recrearlo')
    return
  }
  if (dryRun) {
    console.log(`[demo] borraría ${anteriores.length} proyecto(s) y crearía uno nuevo`)
    return
  }
  for (const plan of anteriores) {
    await q('delete from diligent_plan where id = $1', [plan.id])
    console.log(`[demo] borrado el plan ${plan.id}`)
  }

  const { rows: plans } = await q(
    `insert into diligent_plan
       (usuario_id, nombre, tipo, fecha_inicio, pais, proposito, mision,
        moneda_principal, estado, metadata)
     values ($1, $2, 'business', $3, 'SL', $4, $5, 'SLE', 'en_curso', $6)
     returning id`,
    [
      usuarioId,
      'Tienda de Mama Grace',
      monthStart(45),
      'Vender comida preparada en el mercado y sostener la casa.',
      'Un negocio honesto que sirve a la comunidad y sostiene a la familia.',
      JSON.stringify({ demo: true, simple_mode: true }),
    ],
  )
  const planId = plans[0].id
  console.log(`[demo] plan ${planId}`)

  const chart = [
    ['cash', 'Caja', 'asset'],
    ['bank', 'Banco / dinero móvil', 'asset'],
    ['sales', 'Ventas', 'revenue'],
    ['purchases', 'Compras de mercancía', 'expense'],
    ['transport', 'Transporte', 'expense'],
    ['rent', 'Alquiler del puesto', 'expense'],
    ['withdrawal', 'Retiro personal', 'expense'],
    ['savings', 'Ahorro', 'equity'],
  ]
  const accountId = {}
  for (const [codigo, nombre, tipo] of chart) {
    const { rows } = await q(
      `insert into diligent_account
         (plan_id, usuario_id, codigo, nombre, tipo, moneda, es_personalizada, is_active)
       values ($1, $2, $3, $4, $5, 'SLE', false, true) returning id`,
      [planId, usuarioId, codigo, nombre, tipo],
    )
    accountId[codigo] = rows[0].id
  }

  const { rows: budgets } = await q(
    `insert into diligent_budget
       (plan_id, usuario_id, nombre, periodo, fecha_inicio, fecha_fin, moneda)
     values ($1, $2, 'Presupuesto del mes', 'mensual', $3, $4, 'SLE') returning id`,
    [planId, usuarioId, monthStart(0), isoDate(-30)],
  )
  const budgetId = budgets[0].id

  const lineas = [
    ['sales', '1800.00'],
    ['purchases', '900.00'],
    ['transport', '120.00'],
    ['rent', '250.00'],
    ['withdrawal', '300.00'],
  ]
  for (const [codigo, monto] of lineas) {
    await q(
      `insert into diligent_budget_line (budget_id, account_id, monto_presupuestado, moneda)
       values ($1, $2, $3, 'SLE')`,
      [budgetId, accountId[codigo], monto],
    )
  }

  // [días atrás, tipo, descripción, cuenta que suma, cuenta que resta, monto]
  const movimientos = [
    [42, 'income', 'Venta del sábado', 'cash', 'sales', '120.00'],
    [40, 'expense', 'Compra de arroz y aceite', 'purchases', 'cash', '85.00'],
    [38, 'income', 'Venta a la escuela', 'cash', 'sales', '95.00'],
    [36, 'expense', 'Transporte de la mercancía', 'transport', 'cash', '12.00'],
    [35, 'income', 'Venta del domingo', 'cash', 'sales', '140.00'],
    [33, 'expense', 'Alquiler del puesto', 'rent', 'cash', '250.00'],
    [31, 'income', 'Venta entre semana', 'cash', 'sales', '60.00'],
    [29, 'expense', 'Compra de verduras', 'purchases', 'cash', '45.00'],
    [27, 'expense', 'Retiro para la casa', 'withdrawal', 'cash', '100.00'],
    [25, 'income', 'Pedido de una vecina', 'cash', 'sales', '75.00'],
    [23, 'expense', 'Compra de harina', 'purchases', 'cash', '60.00'],
    [21, 'income', 'Venta del sábado', 'cash', 'sales', '150.00'],
    [19, 'expense', 'Transporte', 'transport', 'cash', '10.00'],
    [17, 'income', 'Venta a la iglesia', 'bank', 'sales', '180.00'],
    [15, 'expense', 'Compra de mercancía (banco)', 'purchases', 'bank', '120.00'],
    [13, 'income', 'Venta del domingo', 'cash', 'sales', '130.00'],
    [11, 'expense', 'Retiro para útiles', 'withdrawal', 'cash', '80.00'],
    [9, 'income', 'Venta entre semana', 'cash', 'sales', '70.00'],
    [7, 'expense', 'Compra de aceite', 'purchases', 'cash', '40.00'],
    [5, 'income', 'Venta del sábado', 'cash', 'sales', '160.00'],
    [3, 'expense', 'Transporte', 'transport', 'cash', '12.00'],
    [1, 'income', 'Venta del domingo', 'cash', 'sales', '145.00'],
  ]
  for (const [daysAgo, tipo, descripcion, suma, resta, monto] of movimientos) {
    const { rows } = await q(
      `insert into diligent_transaction
         (usuario_id, transaction_id, plan_id, budget_id, fecha, descripcion, tipo, source, metadata)
       values ($1, $2, $3, null, $4, $5, $6, 'online', $7) returning id`,
      [usuarioId, randomUUID(), planId, isoDate(daysAgo), descripcion, tipo, JSON.stringify({ demo: true })],
    )
    await q(
      `insert into diligent_transaction_entry (transaction_id, account_id, amount, currency)
       values ($1, $2, $3, 'SLE'), ($1, $4, $5, 'SLE')`,
      [rows[0].id, accountId[suma], monto, accountId[resta], (-Number(monto)).toFixed(2)],
    )
  }

  const { rows: total } = await q(
    'select count(*)::int as total from diligent_transaction where plan_id = $1',
    [planId],
  )
  console.log(`[demo] listo: ${total[0].total} asientos, presupuesto ${budgetId}, cuentas ${Object.keys(accountId).length}`)
  console.log('[demo] abre /en/diligent-records (o /es/diligent-records) con esa billetera')
}

main()
  .catch((error) => {
    console.error('[demo] falló:', error.message)
    process.exit(1)
  })
  .finally(() => client.end().catch(() => {}))
