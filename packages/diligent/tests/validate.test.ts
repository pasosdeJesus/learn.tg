import { describe, expect, it } from 'vitest'
import { toCents, validateTransaction } from '../src/validate.js'
import { toCents } from '../src/money.js'

// R-#258 §4.2: the double-entry rule and the shape of a transaction. These are
// the rules the offline queue and the routes share, so they are tested without
// a database.

const UUID = '2f1c9f3a-6b1d-4a2e-9f4c-1a2b3c4d5e6f'
const CASH = 1
const SALES = 2

function tx(overrides: Record<string, unknown> = {}) {
  return {
    transaction_id: UUID,
    plan_id: 7,
    fecha: '2026-02-01',
    tipo: 'income',
    entries: [
      { account_id: CASH, amount: '10.00', currency: 'SLE' },
      { account_id: SALES, amount: '-10.00', currency: 'SLE' },
    ],
    ...overrides,
  }
}

describe('toCents', () => {
  it('convierte a centavos enteros y acepta negativos', () => {
    expect(toCents('10')).toBe(1000)
    expect(toCents('10.5')).toBe(1050)
    expect(toCents('-0.07')).toBe(-7)
    expect(toCents('1234.56')).toBe(123456)
  })

  it('rechaza más de dos decimales, texto y vacío', () => {
    expect(toCents('1.234')).toBeNull()
    expect(toCents('abc')).toBeNull()
    expect(toCents('')).toBeNull()
  })
})

describe('validateTransaction (partida doble, R-#258 §4.2)', () => {
  it('acepta un ingreso cuadrado y normaliza los importes', () => {
    const result = validateTransaction(tx())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.entries).toEqual([
      { account_id: CASH, amount: '10.00', currency: 'SLE' },
      { account_id: SALES, amount: '-10.00', currency: 'SLE' },
    ])
    expect(result.value.source).toBe('online')
  })

  it('rechaza un asiento descuadrado con el nombre de la moneda', () => {
    const result = validateTransaction(
      tx({
        entries: [
          { account_id: CASH, amount: '10.00', currency: 'SLE' },
          { account_id: SALES, amount: '-9.50', currency: 'SLE' },
        ],
      }),
    )
    expect(result).toMatchObject({ ok: false, code: 'unbalanced' })
    if (!result.ok) expect(result.message).toContain('SLE')
  })

  it('exige al menos dos líneas', () => {
    const result = validateTransaction(
      tx({ entries: [{ account_id: CASH, amount: '0.00', currency: 'SLE' }] }),
    )
    expect(result).toMatchObject({ ok: false, code: 'too-few-entries' })
  })

  it('no deja mezclar monedas para cuadrar: cada una suma cero', () => {
    const result = validateTransaction(
      tx({
        entries: [
          { account_id: CASH, amount: '10.00', currency: 'SLE' },
          { account_id: SALES, amount: '-10.00', currency: 'SLE' },
          { account_id: CASH, amount: '5.00', currency: 'USD' },
          { account_id: SALES, amount: '-4.00', currency: 'USD' },
        ],
      }),
    )
    expect(result).toMatchObject({ ok: false, code: 'unbalanced' })
  })

  it('valida idempotencia, fecha, tipo, moneda e importe', () => {
    expect(validateTransaction(tx({ transaction_id: 'abc' }))).toMatchObject({
      ok: false,
      code: 'invalid-transaction-id',
    })
    expect(validateTransaction(tx({ fecha: '01/02/2026' }))).toMatchObject({
      ok: false,
      code: 'invalid-date',
    })
    expect(validateTransaction(tx({ tipo: 'gift' }))).toMatchObject({
      ok: false,
      code: 'invalid-type',
    })
    expect(
      validateTransaction(
        tx({
          entries: [
            { account_id: CASH, amount: '10.00', currency: 'GBP' },
            { account_id: SALES, amount: '-10.00', currency: 'GBP' },
          ],
        }),
      ),
    ).toMatchObject({ ok: false, code: 'invalid-currency' })
    // R-#308: EUR y COP son monedas válidas (proyectos de JRS-Colombia).
    for (const currency of ['EUR', 'COP']) {
      expect(
        validateTransaction(
          tx({
            entries: [
              { account_id: CASH, amount: '10.00', currency },
              { account_id: SALES, amount: '-10.00', currency },
            ],
          }),
        ),
      ).toMatchObject({ ok: true })
    }
    expect(
      validateTransaction(
        tx({
          entries: [
            { account_id: CASH, amount: '10.001', currency: 'SLE' },
            { account_id: SALES, amount: '-10.001', currency: 'SLE' },
          ],
        }),
      ),
    ).toMatchObject({ ok: false, code: 'invalid-amount' })
  })

  it('una operación de dos líneas no puede usar la misma cuenta en ambas', () => {
    const result = validateTransaction(
      tx({
        entries: [
          { account_id: CASH, amount: '10.00', currency: 'SLE' },
          { account_id: CASH, amount: '-10.00', currency: 'SLE' },
        ],
      }),
    )
    expect(result).toMatchObject({ ok: false, code: 'duplicate-account' })
  })
})
