#!/usr/bin/env node
// Siembra el segundo demo de Diligent Records (R-#308): dos libros de proyecto de
// JRS-Colombia con su marco lógico, sus rubros y sus asientos. No toca el demo de
// Mama Grace (`bin/diligent-demo.mjs`): son libros distintos del mismo motor.
//
// Uso (desde apps/web, con el .env de apps/):
//   node bin/jrs-demo.mjs --wallet 0x...            # crea (o dice que ya existe)
//   node bin/jrs-demo.mjs --wallet 0x... --reset    # lo borra y lo recrea
//   node bin/jrs-demo.mjs --wallet 0x... --dry-run  # sólo dice qué haría
//   node bin/jrs-demo.mjs --wallet 0x... --where    # proyectos del usuario
//
// El marco lógico vive en `diligent_plan.metadata.jrs` (sin tablas nuevas); el
// presupuesto por actividad está ahí y el de rubros en `diligent_budget_line`.
// `--dry-run` comprueba que las dos sumas coinciden y falla si no.
//
// No imprime secretos. No toca `transaction`: esto es el libro del proyecto, no el
// movimiento de la plataforma (R-#258 §9.1).

import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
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
  console.error('Uso: node bin/jrs-demo.mjs --wallet 0x... [--reset] [--dry-run] [--where]')
  process.exit(2)
}

function passwordFromPgpass(host, port, database, user) {
  try {
    const content = readFileSync(join(homedir(), '.pgpass'), 'utf8')
    for (const raw of content.split(String.fromCharCode(10))) {
      if (!raw.trim() || raw.trim().startsWith('#')) continue
      const parts = raw.trim().split(':')
      if (parts.length < 5) continue
      const [fileHost, filePort, fileDb, fileUser] = parts
      const filePassword = parts.slice(4).join(':')
      const matches = (value, pattern) => pattern === '*' || String(value) === pattern
      if (matches(host, fileHost) && matches(port, filePort) && matches(database, fileDb) && matches(user, fileUser)) {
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

const client = new pg.Client({ host: pgHost, port: pgPort, database: pgDatabase, user: pgUser, password: pgPassword })
const q = (text, params) => client.query(text, params)

// Rubros del gasto: el mismo catálogo en los dos proyectos, en su moneda.
const RUBROS = [
  ['servicios', 'Servicios técnicos y consultoría'],
  ['materiales', 'Materiales y suministros'],
  ['alimentacion', 'Alimentación'],
  ['transporte', 'Transporte'],
  ['alojamiento', 'Alojamiento y hospedaje'],
  ['comunicaciones', 'Comunicaciones y difusión'],
  ['administracion', 'Administración del proyecto'],
  ['ayudas', 'Ayudas a participantes'],
]
// Pesos del presupuesto por rubro (se normalizan al total del proyecto).
const RUBRO_WEIGHTS = [25, 18, 12, 10, 8, 7, 12, 8]

const PROJECTS = [
  {
    proyectoId: 329,
    nombre: 'Paz-cificos AECID (JRS)',
    financiador: 'AECID (por confirmar)',
    periodo: { desde: '2026-02-16', hasta: '2027-04-15' },
    moneda: 'EUR',
    total: '244078.34',
    ilustrativo: false,
    equipo: [
      { id: 'jdoe', nombre: 'J. Doe', rol: 'coordinador' },
      { id: 'mlopez', nombre: 'M. López', rol: 'financiero' },
    ],
    objetivos: [
      { codigo: 'OG', texto: 'Contribuir a la construcción de paz, la memoria histórica y la cohesión social.' },
      { codigo: 'OE', texto: 'Personas, colectivos y comunidades educativas de Buenaventura y Pasto fortalecidas en sus apuestas locales por la paz y la memoria.' },
    ],
    resultados: [
      {
        codigo: 'R1',
        texto: 'Procesos de memoria histórica y colectiva intergeneracional.',
        actividades: [
          ['A1.1', 'Formación sobre memoria histórica y colectiva'],
          ['A1.2', 'Encuentros intergeneracionales de prácticas culturales'],
          ['A1.3', 'Apoyo a iniciativas comunitarias'],
          ['A1.4', 'Conmemoración de fechas emblemáticas'],
        ],
      },
      {
        codigo: 'R2',
        texto: 'Bienestar emocional en comunidades educativas.',
        actividades: [
          ['A2.1', 'Procesos formativos con enfoque de género a NNAJ'],
          ['A2.2', 'Formación con agentes educativos certificados'],
          ['A2.3', 'Fortalecimiento de iniciativas de bienestar emocional'],
          ['A2.4', 'Intercambio de experiencias entre entornos seguros'],
        ],
      },
      {
        codigo: 'R3',
        texto: 'Planes de incidencia en los territorios.',
        actividades: [
          ['A3.1', 'Formación sobre incidencia social y política'],
          ['A3.2', 'Diagnóstico y formulación de planes de incidencia'],
          ['A3.3', 'Apoyo al despliegue de acciones'],
          ['A3.4', 'Intercambio de experiencias Buenaventura–Pasto'],
        ],
      },
    ],
    // [días atrás, actividad, rubro, monto]
    gastos: [
      [38, 'A1.1', 'servicios', '4200.00'],
      [34, 'A1.2', 'alimentacion', '1850.50'],
      [29, 'A1.3', 'ayudas', '3200.00'],
      [24, 'A1.4', 'comunicaciones', '980.00'],
      [19, 'A2.1', 'servicios', '2750.00'],
      [14, 'A2.2', 'materiales', '1420.75'],
      [9, 'A2.3', 'transporte', '610.00'],
      [5, 'A3.1', 'alojamiento', '1560.00'],
      [2, 'A3.2', 'administracion', '2240.40'],
    ],
    desembolsos: [
      [90, 'Primer desembolso AECID', '60'],
      [45, 'Segundo desembolso AECID', '40'],
    ],
  },
  {
    proyectoId: 338,
    nombre: 'Caminos de esperanza (JRS)',
    financiador: 'Embajada Alemana',
    periodo: { desde: '2026-10-01', hasta: '2026-12-31' },
    moneda: 'COP',
    total: '180000000.00',
    ilustrativo: true,
    equipo: [
      { id: 'jdoe', nombre: 'J. Doe', rol: 'coordinador' },
      { id: 'mlopez', nombre: 'M. López', rol: 'financiero' },
    ],
    objetivos: [
      { codigo: 'OE', texto: 'Garantizar acceso a derechos y servicios básicos a la población en movilidad humana forzada afectada por el terremoto.' },
    ],
    resultados: [
      {
        codigo: 'R1',
        texto: 'Protección integral.',
        actividades: [
          ['A1.1', 'Gestión de casos y asistencia periódica'],
          ['A1.2', 'Asistencia puntual'],
          ['A1.3', 'Ollas comunitarias'],
        ],
      },
      {
        codigo: 'R2',
        texto: 'Protección de la niñez.',
        actividades: [
          ['A2.1', 'Talleres SMAPS con NNA'],
          ['A2.2', 'Recuperación de entornos comunitarios'],
        ],
      },
      {
        codigo: 'R3',
        texto: 'Educación en la emergencia.',
        actividades: [
          ['A3.1', 'Talleres SMAPS con docentes y orientadores'],
          ['A3.2', 'Apoyo para impresión de guías'],
          ['A3.3', 'Recuperación de infraestructura y dotación'],
        ],
      },
    ],
    gastos: [
      [40, 'A1.1', 'servicios', '12500000.00'],
      [34, 'A1.2', 'ayudas', '8000000.00'],
      [28, 'A1.3', 'alimentacion', '6200000.00'],
      [22, 'A2.1', 'servicios', '5400000.00'],
      [16, 'A2.2', 'materiales', '7300000.00'],
      [11, 'A3.1', 'alojamiento', '3100000.00'],
      [6, 'A3.2', 'materiales', '4900000.00'],
      [3, 'A3.3', 'materiales', '9800000.00'],
    ],
    desembolsos: [[60, 'Desembolso Embajada Alemana', '100']],
  },
]

function isoDate(daysAgo) {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() - daysAgo)
  return date.toISOString().slice(0, 10)
}

const cents = (value) => Math.round(Number(value) * 100)
const money = (value) => (value / 100).toFixed(2)

/** Reparte `total` (centavos) según `weights`, sin perder un centavo. */
function split(total, weights) {
  const sum = weights.reduce((acc, weight) => acc + weight, 0)
  const parts = weights.map((weight) => Math.floor((total * weight) / sum))
  const leftover = total - parts.reduce((acc, part) => acc + part, 0)
  parts[parts.length - 1] += leftover
  return parts
}

/** Marco lógico con el presupuesto de cada actividad; la suma da el total exacto. */
function frameOf(project) {
  const activities = project.resultados.flatMap((result) =>
    result.actividades.map(([codigo, titulo]) => ({ resultado: result.codigo, codigo, titulo })),
  )
  const amounts = split(cents(project.total), activities.map((_, index) => (index % 3) + 3))
  const byCode = new Map(activities.map((activity, index) => [activity.codigo, money(amounts[index])]))
  const resultados = project.resultados.map((result) => ({
    codigo: result.codigo,
    texto: result.texto,
    actividades: result.actividades.map(([codigo, titulo]) => ({
      codigo,
      titulo,
      presupuesto: byCode.get(codigo),
    })),
  }))

  // R-#309: el marco se publica como **versión 1** (append-only); `resultados` se
  // mantiene plano para los consumidores del demo de R-#308.
  return {
    proyecto_id: project.proyectoId,
    nombre: project.nombre,
    financiador: project.financiador,
    periodo: project.periodo,
    moneda: project.moneda,
    presupuesto_total: project.total,
    ilustrativo: project.ilustrativo,
    objetivos: project.objetivos,
    equipo: project.equipo,
    frame_versions: [
      {
        version: 1,
        vigente_desde: project.periodo.desde,
        motivo: 'Marco aprobado',
        presupuesto_total: project.total,
        resultados,
      },
    ],
    resultados,
  }
}

function frameProblems(frame) {
  const activities = frame.resultados.flatMap((result) => result.actividades)
  const total = activities.reduce((sum, activity) => sum + cents(activity.presupuesto), 0)
  const problems = []
  if (total !== cents(frame.presupuesto_total)) {
    problems.push(`actividades ${money(total)} ≠ total ${frame.presupuesto_total}`)
  }
  const codes = new Set()
  for (const activity of activities) {
    if (codes.has(activity.codigo)) problems.push(`actividad repetida ${activity.codigo}`)
    codes.add(activity.codigo)
    if (cents(activity.presupuesto) < 0) problems.push(`presupuesto negativo en ${activity.codigo}`)
  }
  return problems
}

/** PNG 1×1 válido: el recibo de ejemplo del demo (no es una foto de nadie). */
const SAMPLE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

/**
 * Adjunta un recibo de ejemplo al primer gasto del proyecto: mismo camino y misma
 * tabla que `POST /api/anexos` (R-#306), para que el demo muestre el recibo, el
 * respaldo ZIP y la limpieza de `--reset` sin subir nada por la UI.
 */
async function attachReceipt(usuarioId, planId, transactionId) {
  const sha256 = createHash('sha256').update(SAMPLE_PNG).digest('hex')
  const root = resolve(process.cwd(), process.env.NEXT_PUBLIC_UPLOAD_PATH || 'uploads')
  const relative = ['usuario', String(usuarioId), 'diligent', String(planId), String(new Date().getUTCFullYear()), `${sha256}.png`].join('/')
  mkdirSync(dirname(resolve(root, relative)), { recursive: true })
  writeFileSync(resolve(root, relative), SAMPLE_PNG)
  const { rows } = await q(
    `insert into anexo (usuario_id, scope, scope_id, file_path, file_name, mime, file_size, sha256, descripcion)
     values ($1, 'diligent', $2, $3, $4, 'image/png', $5, $6, $7)
     on conflict (usuario_id, scope, scope_id, sha256)
     do update set file_path = excluded.file_path, file_name = excluded.file_name
     returning id`,
    [usuarioId, planId, relative, 'recibo-ejemplo.png', SAMPLE_PNG.length, sha256, `Recibo de ejemplo del proyecto ${planId}`],
  )
  await q('update diligent_transaction set receipt_id = $1 where id = $2', [rows[0].id, transactionId])
  return rows[0].id
}

async function anexosOf(planIds) {
  if (planIds.length === 0) return []
  const { rows } = await q(
    `select id, file_path from anexo where scope = 'diligent' and scope_id = any($1::int[])`,
    [planIds],
  )
  return rows
}

/**
 * Borra un plan y lo que cuelga de él **en orden de dependencias**: el cascade de
 * `diligent_plan` intenta borrar las cuentas antes que los asientos y choca con
 * `diligent_transaction_entry.account_id` (`onDelete: restrict`).
 */
async function deletePlan(planId) {
  await q(
    `delete from diligent_transaction_entry using diligent_transaction t
     where diligent_transaction_entry.transaction_id = t.id and t.plan_id = $1`,
    [planId],
  )
  await q('delete from diligent_transaction where plan_id = $1', [planId])
  await q(
    `delete from diligent_budget_line using diligent_budget b
     where diligent_budget_line.budget_id = b.id and b.plan_id = $1`,
    [planId],
  )
  await q('delete from diligent_budget where plan_id = $1', [planId])
  await q('delete from diligent_account where plan_id = $1', [planId])
  await q('delete from diligent_plan where id = $1', [planId])
}

async function deleteAnexos(planIds) {
  const rows = await anexosOf(planIds)
  const root = resolve(process.cwd(), process.env.NEXT_PUBLIC_UPLOAD_PATH || 'uploads')
  for (const row of rows) {
    try {
      unlinkSync(resolve(root, row.file_path))
    } catch {
      // el archivo ya no estaba: la fila se va igual
    }
  }
  if (rows.length > 0) {
    await q(`delete from anexo where scope = 'diligent' and scope_id = any($1::int[])`, [planIds])
  }
  return rows.length
}

async function seedProject(usuarioId, project, frame) {
  const { rows: plans } = await q(
    `insert into diligent_plan
       (usuario_id, nombre, tipo, fecha_inicio, fecha_fin, pais, proposito, mision,
        moneda_principal, estado, metadata)
     values ($1, $2, 'ministry', $3, $4, 'CO', $5, $6, $7, 'en_curso', $8)
     returning id`,
    [
      usuarioId,
      project.nombre,
      project.periodo.desde,
      project.periodo.hasta,
      `Administrar el proyecto ${project.proyectoId} y su marco lógico.`,
      'Servir a las comunidades con transparencia y rendición de cuentas.',
      project.moneda,
      JSON.stringify({ jrs: frame }),
    ],
  )
  const planId = plans[0].id

  const accountId = {}
  const chart = [['cash', 'Caja del proyecto', 'asset'], ['aportes', 'Aportes del financiador', 'revenue'],
    ...RUBROS.map(([codigo, nombre]) => [codigo, nombre, 'expense'])]
  for (const [codigo, nombre, tipo] of chart) {
    const { rows } = await q(
      `insert into diligent_account (plan_id, usuario_id, codigo, nombre, tipo, moneda, es_personalizada, is_active)
       values ($1, $2, $3, $4, $5, $6, false, true) returning id`,
      [planId, usuarioId, codigo, nombre, tipo, project.moneda],
    )
    accountId[codigo] = rows[0].id
  }

  const { rows: budgets } = await q(
    `insert into diligent_budget (plan_id, usuario_id, nombre, periodo, fecha_inicio, fecha_fin, moneda)
     values ($1, $2, $3, 'unico', $4, $5, $6) returning id`,
    [planId, usuarioId, `Presupuesto ${project.proyectoId}`, project.periodo.desde, project.periodo.hasta, project.moneda],
  )
  const budgetId = budgets[0].id

  const rubroAmounts = split(cents(project.total), RUBRO_WEIGHTS)
  for (let index = 0; index < RUBROS.length; index += 1) {
    await q(
      `insert into diligent_budget_line (budget_id, account_id, monto_presupuestado, moneda)
       values ($1, $2, $3, $4)`,
      [budgetId, accountId[RUBROS[index][0]], money(rubroAmounts[index]), project.moneda],
    )
  }

  const insertTransaction = async (tipo, fecha, descripcion, sumAccount, subAccount, amount, metadata) => {
    const { rows } = await q(
      `insert into diligent_transaction
         (usuario_id, transaction_id, plan_id, budget_id, fecha, descripcion, tipo, source, metadata)
       values ($1, $2, $3, $4, $5, $6, $7, 'online', $8) returning id`,
      [usuarioId, randomUUID(), planId, budgetId, fecha, descripcion, tipo, JSON.stringify(metadata)],
    )
    await q(
      `insert into diligent_transaction_entry (transaction_id, account_id, amount, currency)
       values ($1, $2, $3, $4), ($1, $5, $6, $4)`,
      [rows[0].id, accountId[sumAccount], amount, project.moneda, accountId[subAccount], (-Number(amount)).toFixed(2)],
    )
    return rows[0].id
  }

  for (const [daysAgo, descripcion, percent] of project.desembolsos) {
    const amount = money(Math.round((cents(project.total) * Number(percent)) / 100))
    await insertTransaction('income', isoDate(daysAgo), descripcion, 'cash', 'aportes', amount, {
      jrs: { tipo: 'desembolso', porcentaje: Number(percent) },
    })
  }

  const resultByActivity = new Map(
    frame.resultados.flatMap((result) => result.actividades.map((activity) => [activity.codigo, result.codigo])),
  )
  let firstExpense = null
  for (const [index, move] of project.gastos.entries()) {
    const [daysAgo, actividad, rubro, amount] = move
    const responsable = project.equipo[index % project.equipo.length].id
    const id = await insertTransaction('expense', isoDate(daysAgo), `${rubro} · ${actividad}`, rubro, 'cash', amount, {
      jrs: {
        actividad,
        resultado: resultByActivity.get(actividad) ?? null,
        version_marco: 1,
        responsable,
        rubro,
        producto: rubro.toUpperCase(),
      },
    })
    if (firstExpense === null) firstExpense = id
  }

  const receiptId = firstExpense === null ? null : await attachReceipt(usuarioId, planId, firstExpense)

  return {
    planId,
    budgetId,
    receiptId,
    accounts: chart.length,
    entries: project.gastos.length + project.desembolsos.length,
  }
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
  console.log(`[jrs] base ${pgHost}:${pgPort}/${pgDatabase} (usuario ${pgUser})`)
  console.log(`[jrs] usuario ${usuarioId} para ${wallet.slice(0, 10)}…`)

  if (whereOnly) {
    const { rows: proyectos } = await q(
      `select p.id, p.nombre, p.estado, p.moneda_principal,
              (select count(*) from diligent_transaction t where t.plan_id = p.id) as asientos,
              (p.metadata->'jrs') is not null as jrs
       from diligent_plan p where p.usuario_id = $1 order by p.id`,
      [usuarioId],
    )
    if (proyectos.length === 0) console.log('[jrs] este usuario no tiene proyectos')
    for (const proyecto of proyectos) {
      console.log(
        `[jrs] plan ${proyecto.id} «${proyecto.nombre}» (${proyecto.estado}, ${proyecto.moneda_principal}) ` +
        `${proyecto.asientos} asientos${proyecto.jrs ? ' · marco lógico JRS' : ''}`,
      )
    }
    return
  }

  // Marcos y coherencia antes de tocar nada: si no cuadran, el demo no sirve.
  const frames = PROJECTS.map((project) => ({ project, frame: frameOf(project) }))
  let problems = 0
  for (const { project, frame } of frames) {
    const found = frameProblems(frame)
    if (found.length > 0) {
      problems += 1
      console.error(`[jrs] ${project.nombre}: ${found.join('; ')}`)
    }
  }
  if (problems > 0) {
    console.error('[jrs] los marcos lógicos no cuadran: no se siembra nada')
    process.exit(1)
  }

  const { rows: anteriores } = await q(
    `select id, nombre from diligent_plan
     where usuario_id = $1 and (metadata->'jrs') is not null
     order by id`,
    [usuarioId],
  )

  if (dryRun) {
    console.log(`[jrs] borraría ${anteriores.length} proyecto(s) JRS y crearía ${PROJECTS.length}`)
    for (const { project, frame } of frames) {
      const activities = frame.resultados.flatMap((result) => result.actividades)
      console.log(
        `[jrs] plan ${project.proyectoId} «${project.nombre}» ${project.moneda} ${project.total} · ` +
        `${frame.resultados.length} resultados, ${activities.length} actividades, ` +
        `${frame.frame_versions.length} versión(es) del marco, ${project.equipo.length} usuarios internos, ` +
        `${project.gastos.length} gastos, ${project.desembolsos.length} desembolso(s)` +
        `${project.ilustrativo ? ' · montos de ejemplo' : ''}`,
      )
    }
    return
  }

  if (anteriores.length > 0 && !reset) {
    console.log(`[jrs] ya existe: ${anteriores.map((plan) => `plan ${plan.id} «${plan.nombre}»`).join(', ')}`)
    console.log('[jrs] usa --reset para recrearlos')
    return
  }
  if (reset && anteriores.length > 0) {
    const planIds = anteriores.map((plan) => plan.id)
    const anexos = await deleteAnexos(planIds)
    for (const plan of anteriores) {
      await deletePlan(plan.id)
      console.log(`[jrs] borrado el plan ${plan.id} «${plan.nombre}»`)
    }
    if (anexos > 0) console.log(`[jrs] borrados ${anexos} recibo(s) y sus archivos`)
  }

  for (const { project, frame } of frames) {
    const created = await seedProject(usuarioId, project, frame)
    console.log(
      `[jrs] plan ${created.planId} «${project.nombre}»: ${created.entries} asientos, ` +
      `${created.accounts} cuentas, presupuesto ${created.budgetId}` +
      `${created.receiptId ? `, recibo ${created.receiptId}` : ''}` +
      `${project.ilustrativo ? ' (montos de ejemplo)' : ''}`,
    )
  }
  console.log('[jrs] abre /en/diligent-records (o /es/diligent-records) con esa billetera')
}

main()
  .catch((error) => {
    console.error('[jrs] falló:', error.message)
    process.exit(1)
  })
  .finally(() => client.end().catch(() => {}))
