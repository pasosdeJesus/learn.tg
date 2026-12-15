// Premium course pricing by income band
// (https://github.com/pasosdeJesus/learn.tg/issues/312).
// Pure functions so they are unit-testable without DB or on-chain access.

export const DEFAULT_SLEARN_RATE = 22
export const SLEARN_DISCOUNT = 0.1 // 10% discount for paying in SLEARN

/**
 * Version of the band cuts. It travels with every published band so another
 * site cannot keep charging with stale cuts in silence (R-#312 §1.8).
 */
export const BAND_CUTS_VERSION = 1

/** Upper bounds of bands 1-4, in GNI per capita PPP (current international $). */
export const GNI_BAND_CUTS = [2000, 5000, 15000, 40000] as const

/**
 * USDT price per band (operator decision, 2026-12-15: 0.30 / 0.35 / 0.85 /
 * 2.15 / 5.85, factor 2.00 / 22 250 anchored at Colombia). Band 1 is the
 * floor: below 0.30 the transaction gas can cost more than the course. Band 5
 * is the ceiling, so the price reveals the band and never the country.
 */
export const BAND_PRICES_USDT = [0.3, 0.35, 0.85, 2.15, 5.85] as const

/** A GNI older than this (years) yields no band and no price: no sale. */
export const GNI_MAX_AGE_YEARS = 3

export type GniBand = 1 | 2 | 3 | 4 | 5

/**
 * Income band of a GNI per capita PPP. A missing, non-positive or unusable
 * value has no band: the caller refuses the sale instead of defaulting a price.
 */
export function gniBand(gni: number | null | undefined): GniBand | null {
  if (gni == null || !Number.isFinite(gni) || gni <= 0) return null
  for (let index = 0; index < GNI_BAND_CUTS.length; index++) {
    if (gni < GNI_BAND_CUTS[index]) return (index + 1) as GniBand
  }
  return 5
}

/** USDT price of an income band; null when the band is unknown. */
export function calculatePremiumPriceUsdt(band: number | null | undefined): number | null {
  if (band == null || !Number.isInteger(band)) return null
  if (band < 1 || band > BAND_PRICES_USDT.length) return null
  return BAND_PRICES_USDT[band - 1]
}

/**
 * True when the newest GNI datum is older than `GNI_MAX_AGE_YEARS`. The rule is
 * shared by the price path and `scripts/sync-gni.ts` so both agree on what
 * "stale" means (South Sudan 2015, Eritrea 2011).
 */
export function isGniTooOld(year: number, now: Date = new Date()): boolean {
  if (!Number.isFinite(year) || year <= 0) return true
  return year < now.getFullYear() - GNI_MAX_AGE_YEARS
}

/** One country's newest GNI per capita PPP, as stored in `m_gni`. */
export interface GniDatum {
  gni: number
  year: number
}

/** Countries and average GNI per capita PPP of one income band. */
export interface GniBandStat {
  count: number
  /** Mean GNI of the band, 2 decimals; null when no country qualifies. */
  average: number | null
}

/**
 * Countries and mean GNI per capita PPP per band, over each country's newest
 * datum. Stale countries (`isGniTooOld`) have no band, so they are not counted:
 * the average describes exactly the countries that can be priced
 * (R-#312 §1.9).
 */
export function gniBandStats(
  rows: Iterable<GniDatum>,
  now: Date = new Date(),
): Record<GniBand, GniBandStat> {
  const sums = new Map<GniBand, { total: number; count: number }>()
  for (const row of rows) {
    const gni = Number(row.gni)
    const year = Number(row.year)
    if (!Number.isFinite(gni) || gni <= 0) continue
    if (!Number.isFinite(year) || isGniTooOld(year, now)) continue
    const band = gniBand(gni)
    if (!band) continue
    const entry = sums.get(band) ?? { total: 0, count: 0 }
    entry.total += gni
    entry.count++
    sums.set(band, entry)
  }
  const stats = {} as Record<GniBand, GniBandStat>
  for (const band of [1, 2, 3, 4, 5] as const) {
    const entry = sums.get(band)
    stats[band] = {
      count: entry?.count ?? 0,
      average: entry && entry.count > 0 ? Math.round((entry.total / entry.count) * 100) / 100 : null,
    }
  }
  return stats
}

/** Mean GNI per capita PPP of one band; null when the band has no country. */
export function gniBandAverage(
  rows: Iterable<GniDatum>,
  band: number | null | undefined,
  now: Date = new Date(),
): number | null {
  if (band == null || !Number.isInteger(band) || band < 1 || band > 5) return null
  return gniBandStats(rows, now)[band as GniBand].average
}

/**
 * Convert a USDT price to SLEARN, applying the SLEARN payment discount.
 * priceSLEARN = priceUSDT * rate * (1 - SLEARN_DISCOUNT).
 */
export function calculatePremiumPriceSlearn(
  priceUsdt: number,
  rate: number,
): number {
  return Math.round(priceUsdt * rate * (1 - SLEARN_DISCOUNT) * 100) / 100
}
