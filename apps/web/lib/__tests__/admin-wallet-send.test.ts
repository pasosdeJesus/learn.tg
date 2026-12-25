import { describe, expect, it } from 'vitest'
import { usdtSendAmountForPlatformScore } from '../admin-wallet-send'

describe('usdtSendAmountForPlatformScore', () => {
  it('rounds 10% of the Platform Score to whole USDT', () => {
    expect(usdtSendAmountForPlatformScore(73.5)).toBe(7)
    expect(usdtSendAmountForPlatformScore(37.51)).toBe(4)
    expect(usdtSendAmountForPlatformScore(100)).toBe(10)
    expect(usdtSendAmountForPlatformScore(5)).toBe(1)
  })

  it('returns 0 for empty or invalid values', () => {
    expect(usdtSendAmountForPlatformScore(null)).toBe(0)
    expect(usdtSendAmountForPlatformScore(undefined)).toBe(0)
    expect(usdtSendAmountForPlatformScore(0)).toBe(0)
    expect(usdtSendAmountForPlatformScore(-10)).toBe(0)
    expect(usdtSendAmountForPlatformScore('not-a-number')).toBe(0)
  })
})
