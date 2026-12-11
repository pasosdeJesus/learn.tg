import type { Kysely } from 'kysely'
import {
  BAND_CUTS_VERSION,
  calculatePremiumPriceUsdt,
  gniBand,
  gniBandAverage,
  isGniTooOld,
  type GniBand,
} from '@learn-tg/rewards/lib/premium-pricing'

/**
 * Lectura de la banda de ingreso en `m_gni` (R-#312), compartida por las rutas que
 * publican o cobran el precio: `/api/courses/premium/price`, `/api/verify` y el
 * emisor de reclamos (`lib/claims.ts`). Así la banda, su promedio y la antigüedad
 * se calculan con la misma regla en los tres caminos.
 */

export interface CountryGniBand {
  band: GniBand
  /** GNI per cápita PPP del país (no se publica: se usa para la banda). */
  gni: number
  year: number
  /** Precio USDT del curso en esa banda (`BAND_PRICES_USDT`). */
  priceUsdt: number
  /** Promedio de GNI de la banda (lo único agregado que se publica). */
  averageGni: number | null
  bandCutsVersion: number
}

/** Último GNI PPP de cada país (una fila por país), como lo lee el promedio. */
export async function readLatestPppRows(
  db: Kysely<any>,
): Promise<{ gni: number; year: number }[]> {
  const rows = await db
    .selectFrom('m_gni')
    .select(['gni', 'year'])
    .where('indicator', '=', 'ppp')
    .distinctOn('pais_id')
    .orderBy('pais_id')
    .orderBy('year', 'desc')
    .execute()
  return rows.map((row: { gni: unknown; year: unknown }) => ({
    gni: Number(row.gni),
    year: Number(row.year),
  }))
}

/** Promedio de GNI PPP de una banda; null si la banda no tiene países vigentes. */
export async function readBandAverage(
  db: Kysely<any>,
  band: number | null | undefined,
): Promise<number | null> {
  if (band == null) return null
  return gniBandAverage(await readLatestPppRows(db), band)
}

/**
 * Banda, precio y promedio del país. Sin país, sin fila `ppp` o con un dato de más
 * de 3 años devuelve `null`: no hay banda ni precio (el llamador responde 400/`null`).
 */
export async function readCountryGniBand(
  db: Kysely<any>,
  paisId: number | null | undefined,
): Promise<CountryGniBand | null> {
  if (!paisId) return null
  const row = await db
    .selectFrom('m_gni')
    .select(['gni', 'year'])
    .where('pais_id', '=', paisId)
    .where('indicator', '=', 'ppp')
    .orderBy('year', 'desc')
    .executeTakeFirst()
  if (!row || isGniTooOld(Number(row.year))) return null
  const band = gniBand(Number(row.gni))
  const priceUsdt = calculatePremiumPriceUsdt(band)
  if (band == null || priceUsdt == null) return null
  return {
    band,
    gni: Number(row.gni),
    year: Number(row.year),
    priceUsdt,
    averageGni: await readBandAverage(db, band),
    bandCutsVersion: BAND_CUTS_VERSION,
  }
}
