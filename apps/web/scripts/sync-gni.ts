#!/usr/bin/env node
/**
 * sync-gni.ts: carga el GNI per cápita del Banco Mundial en `m_gni`
 * (https://github.com/pasosdeJesus/learn.tg/issues/312).
 *
 * Dos indicadores, una fila por país, año e indicador:
 *   - `ppp`:   NY.GNP.PCAP.PP.CD  (paridad de poder adquisitivo, US$ internacionales
 *              corrientes), es el que fija la banda de ingreso y el precio premium.
 *   - `atlas`: NY.GNP.PCAP.CD     (método Atlas, US$ corrientes), comprobación.
 *
 * Los zip del Banco Mundial viven en `apps/web/ref/` (ignorados por git) con el
 * nombre con el que se descargan:
 *   ref/NY.GNP.PCAP.PP.CD.csv.zip   ref/NY.GNP.PCAP.CD.csv.zip
 * Cada zip trae tres CSV (datos, metadatos de indicador y de país). El de país es
 * el que distingue un país de un agregado: los agregados ("África al sur del
 * Sahara", "América Latina y el Caribe", …) no tienen región.
 *
 * Toma el **último año con dato** por país, así que es idempotente:
 * `ON CONFLICT (pais_id, year, indicator) DO UPDATE`. La banda no se guarda: se
 * calcula al leer con `gniBand` de `@learn-tg/rewards`, así un cambio de cortes
 * no necesita migración (viaja con `BAND_CUTS_VERSION`).
 *
 * Uso:
 *   cd apps/web
 *   node scripts/sync-gni.ts                 # carga y resume (países, años, antigüedad)
 *   node scripts/sync-gni.ts --csv           # además vuelca ref/precios-gni-ppp.csv
 *   node scripts/sync-gni.ts --fallback-region SSD:SSF   # país sin dato → agregado
 *   node scripts/sync-gni.ts --zip-dir ../../tmp/gni     # zip en otro directorio
 *
 * Antigüedad: un dato anterior al año en curso menos `GNI_MAX_AGE_YEARS` se avisa y
 * deja al país **sin banda ni precio** (el camino de cobro lo rechaza con 400). El
 * valor queda en la tabla para que se vea que existe y está viejo.
 *
 * Se corre con `node` simple (Node ≥ 22.18 quita los tipos solo), como
 * `scripts/reconcile-scholarships.ts`.
 */

import * as fs from 'node:fs'
import * as path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import { Kysely, PostgresDialect, sql } from 'kysely'
import pg from 'pg'
import {
  BAND_CUTS_VERSION,
  BAND_PRICES_USDT,
  calculatePremiumPriceUsdt,
  gniBand,
  gniBandStats,
  isGniTooOld,
} from '@learn-tg/rewards/lib/premium-pricing'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const APP_DIR = path.join(HERE, '..')
const DEFAULT_ZIP_DIR = path.join(APP_DIR, 'ref')
const CSV_NAME = 'precios-gni-ppp.csv'

dotenv.config({ path: path.join(APP_DIR, '..', '.env') })

const INDICATORS = [
  { indicator: 'ppp' as const, zip: 'NY.GNP.PCAP.PP.CD.csv.zip', label: 'PPP (US$ internacionales)' },
  { indicator: 'atlas' as const, zip: 'NY.GNP.PCAP.CD.csv.zip', label: 'Atlas (US$ corrientes)' },
]

/** Fila mínima de CSV con comillas y saltos de línea dentro de un campo. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"'
          index++
        } else quoted = false
      } else field += char
    } else if (char === '"') quoted = true
    else if (char === ',') {
      row.push(field)
      field = ''
    } else if (char === '\n') {
      row.push(field)
      field = ''
      rows.push(row)
      row = []
    } else if (char !== '\r') field += char
  }
  if (field.length || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

/** Lee un miembro del zip por su patrón de nombre (`unzip -Z1` + `unzip -p`). */
function readZipMember(zipPath: string, pattern: RegExp): string {
  const listing = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' })
  const name = listing
    .split('\n')
    .map((line) => line.trim())
    .find((line) => pattern.test(line))
  if (!name) throw new Error(`El zip ${path.basename(zipPath)} no trae un CSV que cumpla ${pattern}`)
  return execFileSync('unzip', ['-p', zipPath, name], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
}

interface CountrySeries {
  name: string
  latest: { year: number; value: number } | null
}

interface ZipData {
  /** Países (región no vacía en los metadatos): alfa3 → serie. */
  countries: Map<string, CountrySeries>
  /** Agregados del Banco Mundial (sin región): alfa3 → serie, sólo para `--fallback-region`. */
  aggregates: Map<string, CountrySeries>
  /** Por qué se descartó cada código, para poder explicar el resultado. */
  lastUpdated: string
}

/** Serie por país y agregado del CSV de datos, usando los metadatos de país. */
function readWorldBankZip(zipPath: string): ZipData {
  const metaRows = parseCsv(readZipMember(zipPath, /^Metadata_Country_.*\.csv$/))
  const regions = new Map<string, string>()
  for (const row of metaRows) {
    const code = (row[0] ?? '').trim()
    if (!code || code === 'Country Code') continue
    regions.set(code, (row[1] ?? '').trim())
  }

  const dataRows = parseCsv(readZipMember(zipPath, /^API_.*\.csv$/))
  const headerIndex = dataRows.findIndex((row) => (row[0] ?? '').trim() === 'Country Name')
  if (headerIndex < 0) throw new Error(`El CSV de datos de ${path.basename(zipPath)} no tiene encabezado`)
  const yearColumns = dataRows[headerIndex]
    .map((cell, index) => ({ year: Number(cell.trim()), index }))
    .filter(({ year }) => Number.isInteger(year) && year > 1900)

  const lastUpdatedRow = dataRows.find((row) => (row[0] ?? '').trim() === 'Last Updated Date')
  const lastUpdated = (lastUpdatedRow?.[1] ?? '').trim()

  const countries = new Map<string, CountrySeries>()
  const aggregates = new Map<string, CountrySeries>()
  for (const row of dataRows.slice(headerIndex + 1)) {
    const name = (row[0] ?? '').trim()
    const code = (row[1] ?? '').trim()
    if (!name || !/^[A-Z]{3}$/.test(code)) continue
    const target = regions.get(code) ? countries : aggregates
    const series = target.get(code) ?? { name, latest: null }
    for (const { year, index } of yearColumns) {
      const raw = (row[index] ?? '').trim()
      if (!raw) continue
      const value = Number(raw)
      if (!Number.isFinite(value)) continue
      if (!series.latest || year > series.latest.year) series.latest = { year, value }
    }
    target.set(code, series)
  }
  return { countries, aggregates, lastUpdated }
}

/** Kysely sobre PG* del `.env` (igual que `../.config/kysely-db.ts`). */
function newKyselyPostgresql(): Kysely<any> {
  const isTest = process.env.NODE_ENV === 'test' || process.env.VITEST === 'true'
  return new Kysely({
    dialect: new PostgresDialect({
      pool: new pg.Pool({
        host: process.env.PGHOST,
        database: isTest ? (process.env.PGDATABASE_TEST || process.env.PGDATABASE) : process.env.PGDATABASE,
        user: isTest ? (process.env.PGUSER_TEST || process.env.PGUSER) : process.env.PGUSER,
        password: isTest ? (process.env.PGPASSWORD_TEST || process.env.PGPASSWORD) : process.env.PGPASSWORD,
        port: 5432,
      }),
    }),
  })
}

function parseFallback(raw: string | undefined): { code: string; aggregate: string } | null {
  if (!raw) return null
  const [code, aggregate] = raw.split(':')
  if (!code || !aggregate) throw new Error('--fallback-region espera <alfa3>:<alfa3 agregado>, p. ej. SSD:SSF')
  return { code: code.trim().toUpperCase(), aggregate: aggregate.trim().toUpperCase() }
}

async function main() {
  const args = process.argv.slice(2)
  if (args.includes('--help') || args.includes('-h')) {
    console.log(`
Uso: node scripts/sync-gni.ts [OPCIONES]

  --csv [ruta]              Vuelca la tabla a ref/${CSV_NAME} (o a la ruta dada)
  --zip-dir <dir>           Directorio de los zip (por defecto apps/web/ref)
  --fallback-region A:B     País sin dato (A) toma el último valor del agregado B
                            (p. ej. SSD:SSF = África al sur del Sahara)
  --help                    Esta ayuda

Sin argumentos carga los dos indicadores y resume países, años, antigüedad y la
tabla banda → precio. Es idempotente (ON CONFLICT DO UPDATE).
`)
    process.exit(0)
  }

  const zipDir = args.includes('--zip-dir') ? String(args[args.indexOf('--zip-dir') + 1]) : DEFAULT_ZIP_DIR
  const csvIndex = args.indexOf('--csv')
  const csvPath = csvIndex >= 0 && args[csvIndex + 1] && !args[csvIndex + 1].startsWith('--')
    ? path.resolve(String(args[csvIndex + 1]))
    : path.join(DEFAULT_ZIP_DIR, CSV_NAME)
  const fallback = parseFallback(args.includes('--fallback-region') ? String(args[args.indexOf('--fallback-region') + 1]) : undefined)

  const db = newKyselyPostgresql()
  try {
    const paisRows = await db.selectFrom('msip_pais').select(['id', 'alfa3']).execute()
    const paisByAlfa3 = new Map<string, number>(paisRows.map((row: any) => [String(row.alfa3).toUpperCase(), Number(row.id)]))

    const now = new Date()
    const staleBelow = now.getFullYear() - 3
    const missingInMsip: string[] = []
    const stale: { code: string; name: string; year: number }[] = []
    const rows: { pais_id: number; year: number; indicator: string; gni: number; source: string }[] = []
    const pppData: { gni: number; year: number }[] = []

    for (const { indicator, zip, label } of INDICATORS) {
      const zipPath = path.join(zipDir, zip)
      if (!fs.existsSync(zipPath)) {
        console.log(`[WARN] falta ${zipPath}: se omite ${indicator} (descarga el zip del Banco Mundial en ref/)`)
        continue
      }
      const zipData = readWorldBankZip(zipPath)
      let loaded = 0
      for (const [code, series] of zipData.countries) {
        let latest = series.latest
        if (!latest && fallback && code === fallback.code) {
          latest = zipData.aggregates.get(fallback.aggregate)?.latest ?? null
          if (latest) console.log(`[INFO] ${code}: sin dato propio, se usa el agregado ${fallback.aggregate} (${latest.year})`)
        }
        if (!latest) continue
        const paisId = paisByAlfa3.get(code)
        if (!paisId) {
          if (indicator === 'ppp') missingInMsip.push(code)
          continue
        }
        rows.push({ pais_id: paisId, year: latest.year, indicator, gni: latest.value, source: 'World Bank' })
        loaded++
        if (indicator === 'ppp') {
          pppData.push({ gni: latest.value, year: latest.year })
          if (isGniTooOld(latest.year, now)) {
            // Stale rows stay in the table but never reach a band: no sale.
            stale.push({ code, name: series.name, year: latest.year })
          }
        }
      }
      console.log(`[OK] ${indicator} (${label}): ${loaded} países, archivo del Banco Mundial actualizado al ${zipData.lastUpdated || '?'}`)
    }

    if (!rows.length) throw new Error('no hay filas que cargar: revisa los zip en ref/')

    for (let start = 0; start < rows.length; start += 200) {
      await db
        .insertInto('m_gni')
        .values(rows.slice(start, start + 200))
        .onConflict((oc) =>
          oc.columns(['pais_id', 'year', 'indicator']).doUpdateSet({
            gni: sql`excluded.gni`,
            source: sql`excluded.source`,
            updated_at: sql`now()`,
          }),
        )
        .execute()
    }
    console.log(`[OK] ${rows.length} filas cargadas o actualizadas en m_gni`)

    if (missingInMsip.length) {
      console.log(`[WARN] ${missingInMsip.length} país(es) del Banco Mundial sin fila en msip_pais (no se cargan): ${missingInMsip.join(' ')}`)
    }
    const years = await db
      .selectFrom('m_gni')
      .select(({ fn }) => ['year', fn.countAll().as('count')])
      .where('indicator', '=', 'ppp')
      .groupBy('year')
      .orderBy('year', 'desc')
      .execute()
    console.log(`[INFO] años en ppp: ${years.map((row: any) => `${row.year}(${row.count})`).join(' ')}`)

    console.log(`\nBandas (cortes v${BAND_CUTS_VERSION}), sólo países con dato vigente:`)
    const stats = gniBandStats(pppData, now)
    let sellable = 0
    for (const band of [1, 2, 3, 4, 5] as const) {
      const entry = stats[band]
      sellable += entry.count
      const average = entry.average == null ? '-' : entry.average.toFixed(2)
      console.log(
        `  banda ${band}: ${String(entry.count).padStart(3)} países  promedio ${average.padStart(9)}  ${(calculatePremiumPriceUsdt(band) ?? BAND_PRICES_USDT[band - 1]).toFixed(2)} USDT`,
      )
    }
    console.log(`  total con banda y precio: ${sellable} países`)

    if (stale.length) {
      console.log(`\n[WARN] ${stale.length} país(es) con el último dato anterior a ${staleBelow} (sin banda y sin venta):`)
      for (const item of stale.sort((a, b) => a.year - b.year)) {
        console.log(`  ${item.code} ${item.name}: ${item.year}`)
      }
    } else {
      console.log(`\n[OK] ningún país con dato anterior a ${staleBelow}`)
    }

    if (csvIndex >= 0) {
      const full = await db
        .selectFrom('m_gni as g')
        .innerJoin('msip_pais as p', 'p.id', 'g.pais_id')
        .select(['p.alfa3', 'p.nombre', 'g.pais_id', 'g.indicator', 'g.year', 'g.gni'])
        .orderBy('p.alfa3')
        .orderBy('g.indicator')
        .execute()
      // Only the newest `ppp` row of each country is the one that prices, so only
      // that row shows the band, the price and the average of its band.
      const latestPppYear = new Map<number, number>()
      for (const row of full as any[]) {
        if (row.indicator !== 'ppp') continue
        const paisId = Number(row.pais_id)
        const year = Number(row.year)
        const current = latestPppYear.get(paisId)
        if (current == null || year > current) latestPppYear.set(paisId, year)
      }
      const csvStats = gniBandStats(
        (full as any[])
          .filter((row) => row.indicator === 'ppp' && Number(row.year) === latestPppYear.get(Number(row.pais_id)))
          .map((row) => ({ gni: Number(row.gni), year: Number(row.year) })),
        now,
      )
      const lines = ['iso,pais,indicator,year,gni,banda,promedio_banda_gni,precio_usdt']
      for (const row of full as any[]) {
        const isPricingRow = row.indicator === 'ppp'
          && Number(row.year) === latestPppYear.get(Number(row.pais_id))
          && !isGniTooOld(Number(row.year), now)
        const band = isPricingRow ? gniBand(Number(row.gni)) : null
        const price = band ? calculatePremiumPriceUsdt(band) : null
        const average = band ? csvStats[band].average : null
        lines.push([
          row.alfa3,
          `"${String(row.nombre).replace(/"/g, '""')}"`,
          row.indicator,
          row.year,
          Number(row.gni).toFixed(2),
          band ?? '',
          average ?? '',
          price ?? '',
        ].join(','))
      }
      fs.writeFileSync(csvPath, lines.join('\n') + '\n')
      console.log(`\n[OK] tabla volcada a ${csvPath} (${lines.length - 1} filas)`)
    }
  } finally {
    await db.destroy()
  }
}

await main()
