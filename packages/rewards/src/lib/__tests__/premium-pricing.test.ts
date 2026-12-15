import { describe, it, expect } from 'vitest'
import {
  BAND_CUTS_VERSION,
  BAND_PRICES_USDT,
  calculatePremiumPriceUsdt,
  calculatePremiumPriceSlearn,
  gniBand,
  gniBandAverage,
  gniBandStats,
  isGniTooOld,
} from '../premium-pricing.js'

// Band cuts and prices (operator decision, 2026-12-15,
// https://github.com/pasosdeJesus/learn.tg/issues/312). Five prices, one factor
// anchored at Colombia, floor at band 1: the price reveals the band, never
// the country.
describe('gniBand', () => {
  it('puts the low edge of each band in that band', () => {
    expect(gniBand(1010)).toBe(1)
    expect(gniBand(2000)).toBe(2)
    expect(gniBand(5000)).toBe(3)
    expect(gniBand(15000)).toBe(4)
    expect(gniBand(40000)).toBe(5)
  })

  it('puts the high edge of each band in that band', () => {
    expect(gniBand(1999.99)).toBe(1)
    expect(gniBand(4999)).toBe(2)
    expect(gniBand(14999)).toBe(3)
    expect(gniBand(39999)).toBe(4)
    expect(gniBand(135750)).toBe(5)
  })

  it('uses the real countries of the 2026-11 World Bank file', () => {
    expect(gniBand(1010)).toBe(1) // South Sudan (2015, stale)
    expect(gniBand(1250)).toBe(1) // Burundi
    expect(gniBand(3690)).toBe(2) // Sierra Leone, the anchor
    expect(gniBand(3620)).toBe(2) // Ethiopia
    expect(gniBand(22250)).toBe(4) // Colombia
    expect(gniBand(83250)).toBe(5) // Iceland
    expect(gniBand(135750)).toBe(5) // Singapore
  })

  it('has no band without a usable value', () => {
    expect(gniBand(null)).toBeNull()
    expect(gniBand(undefined)).toBeNull()
    expect(gniBand(0)).toBeNull()
    expect(gniBand(-100)).toBeNull()
    expect(gniBand(Number.NaN)).toBeNull()
  })
})

describe('calculatePremiumPriceUsdt', () => {
  it('maps each band to its price', () => {
    expect([1, 2, 3, 4, 5].map(calculatePremiumPriceUsdt)).toEqual([0.3, 0.35, 0.85, 2.15, 5.85])
  })

  it('never returns a value outside the five prices', () => {
    for (let band = 1; band <= 5; band++) {
      expect(BAND_PRICES_USDT).toContain(calculatePremiumPriceUsdt(band))
    }
    expect(new Set([1, 2, 3, 4, 5].map(calculatePremiumPriceUsdt)).size).toBe(5)
  })

  it('refuses an unknown band instead of defaulting a price', () => {
    expect(calculatePremiumPriceUsdt(0)).toBeNull()
    expect(calculatePremiumPriceUsdt(6)).toBeNull()
    expect(calculatePremiumPriceUsdt(2.5)).toBeNull()
    expect(calculatePremiumPriceUsdt(null)).toBeNull()
    expect(calculatePremiumPriceUsdt(undefined)).toBeNull()
  })

  it('charges the same in Iceland and Singapore (band 5)', () => {
    expect(calculatePremiumPriceUsdt(gniBand(83250)!)).toBe(calculatePremiumPriceUsdt(gniBand(135750)!))
  })

  it('publishes version 1 of the cuts', () => {
    expect(BAND_CUTS_VERSION).toBe(1)
  })
})

describe('isGniTooOld', () => {
  const now = new Date('2026-12-11T12:00:00Z')

  it('accepts data up to three years old', () => {
    expect(isGniTooOld(2026, now)).toBe(false)
    expect(isGniTooOld(2023, now)).toBe(false)
  })

  it('rejects older data', () => {
    expect(isGniTooOld(2022, now)).toBe(true)
    expect(isGniTooOld(2015, now)).toBe(true) // South Sudan
    expect(isGniTooOld(2011, now)).toBe(true) // Eritrea, Venezuela
  })

  it('rejects a missing year', () => {
    expect(isGniTooOld(Number.NaN, now)).toBe(true)
    expect(isGniTooOld(0, now)).toBe(true)
  })
})

describe('gniBandStats and gniBandAverage', () => {
  const now = new Date('2026-12-11T12:00:00Z')
  const rows = [
    { gni: 1010, year: 2015 }, // South Sudan, stale: no band, not counted
    { gni: 1250, year: 2025 }, // Burundi, band 1
    { gni: 3620, year: 2025 }, // Ethiopia, band 2
    { gni: 3690, year: 2025 }, // Sierra Leone, band 2
    { gni: 22250, year: 2025 }, // Colombia, band 4
  ]

  it('counts only countries with current data', () => {
    const stats = gniBandStats(rows, now)
    expect(stats[1].count).toBe(1)
    expect(stats[2].count).toBe(2)
    expect(stats[3].count).toBe(0)
    expect(stats[4].count).toBe(1)
    expect(stats[5].count).toBe(0)
  })

  it('averages the GNI of each band and rounds to 2 decimals', () => {
    const stats = gniBandStats(rows, now)
    expect(stats[1].average).toBe(1250)
    expect(stats[2].average).toBe(3655)
    expect(stats[4].average).toBe(22250)
    expect(gniBandStats([{ gni: 2001, year: 2025 }, { gni: 2002, year: 2025 }], now)[2].average).toBe(2001.5)
  })

  it('has no average in an empty band', () => {
    const stats = gniBandStats(rows, now)
    expect(stats[3].average).toBeNull()
    expect(stats[5].average).toBeNull()
  })

  it('ignores unusable values', () => {
    const stats = gniBandStats(
      [...rows, { gni: Number.NaN, year: 2025 }, { gni: 0, year: 2025 }, { gni: -5, year: 2025 }],
      now,
    )
    expect(stats[2].count).toBe(2)
    expect(stats[2].average).toBe(3655)
  })

  it('returns the average of one band through gniBandAverage', () => {
    expect(gniBandAverage(rows, 2, now)).toBe(3655)
    expect(gniBandAverage(rows, 3, now)).toBeNull()
    expect(gniBandAverage(rows, null, now)).toBeNull()
    expect(gniBandAverage(rows, 7, now)).toBeNull()
  })
})

describe('calculatePremiumPriceSlearn', () => {
  it('applies the 10% SLEARN discount', () => {
    expect(calculatePremiumPriceSlearn(0.35, 22)).toBe(6.93)
    expect(calculatePremiumPriceSlearn(0.85, 22)).toBe(16.83)
    expect(calculatePremiumPriceSlearn(2.15, 22)).toBe(42.57)
  })

  it('rounds to 2 decimals', () => {
    expect(calculatePremiumPriceSlearn(0.3, 22)).toBe(5.94)
    expect(calculatePremiumPriceSlearn(5.85, 22)).toBe(115.83)
  })
})
