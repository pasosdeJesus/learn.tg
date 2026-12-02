import { describe, expect, it } from 'vitest'
import {
  PRIVACY_WARNING,
  buildBusinessExport,
  csvField,
  entriesToCsv,
  parseBusinessExport,
} from '../diligent-export'
import type { StoredAccount, StoredPlan } from '../diligent-store'

// R-#258 §4.9/§5: CSV with the privacy line and JSON of one business, plus the
// strictness of the importer (it is our own contract).

const PLAN: StoredPlan = {
  id: 7,
  usuario_id: 42,
  nombre: 'Tienda',
  tipo: 'business',
  fecha_inicio: '2026-01-01',
  pais: 'SL',
  moneda_principal: 'SLE',
  estado: 'en_curso',
}

const ACCOUNTS: StoredAccount[] = [
  { id: 1, plan_id: 7, codigo: 'cash', nombre: 'Caja', tipo: 'asset', moneda: 'SLE', is_active: true },
  { id: 2, plan_id: 7, codigo: 'sales', nombre: 'Ventas', tipo: 'revenue', moneda: 'SLE', is_active: true },
]

const TX = {
  transaction_id: '2f1c9f3a-6b1d-4a2e-9f4c-1a2b3c4d5e6f',
  plan_id: 7,
  fecha: '2026-02-01',
  tipo: 'income' as const,
  source: 'offline' as const,
  entries: [
    { account_id: 1, amount: '10.00', currency: 'SLE' as const },
    { account_id: 2, amount: '-10.00', currency: 'SLE' as const },
  ],
}

describe('csvField', () => {
  it('cita sólo lo que necesita y dobla las comillas', () => {
    expect(csvField('simple')).toBe('simple')
    expect(csvField('con,coma')).toBe('"con,coma"')
    expect(csvField('con "comillas"')).toBe('"con ""comillas"""')
    expect(csvField('dos\nlíneas')).toBe('"dos\nlíneas"')
    expect(csvField(null)).toBe('')
  })
})

describe('entriesToCsv', () => {
  it('empieza por el aviso de privacidad y escribe la cabecera y las líneas', () => {
    const csv = entriesToCsv([
      {
        fecha: '2026-02-01',
        tipo: 'income',
        descripcion: 'Venta, mercado',
        codigo: 'sales',
        nombre: 'Ventas',
        amount: '-10.00',
        currency: 'SLE',
        transaction_id: TX.transaction_id,
      },
    ])
    const lines = csv.trimEnd().split('\n')
    expect(lines[0]).toBe(`# ${PRIVACY_WARNING}`)
    expect(lines[1]).toContain('date,type,description')
    // La coma de la descripción va citada, no rompe las columnas.
    expect(lines[2]).toContain('"Venta, mercado"')
    expect(lines[2].split('","')).toHaveLength(1) // el campo citado sigue siendo uno
    expect(csv.endsWith('\n')).toBe(true)
  })
})

describe('buildBusinessExport / parseBusinessExport', () => {
  it('el JSON de un negocio va y vuelve (round-trip)', () => {
    const exported = buildBusinessExport({
      plan: PLAN,
      accounts: ACCOUNTS,
      budgets: [],
      transactions: [TX],
      exportedAt: '2026-02-02T00:00:00.000Z',
    })
    expect(exported.version).toBe(1)
    expect(exported.transactions[0].entries).toHaveLength(2)

    const parsed = parseBusinessExport(JSON.parse(JSON.stringify(exported)))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.value.plan.nombre).toBe('Tienda')
    expect(parsed.value.transactions[0].transaction_id).toBe(TX.transaction_id)
  })

  it('rechaza versión ajena, forma inválida y cuentas que no están en el archivo', () => {
    const base = buildBusinessExport({ plan: PLAN, accounts: ACCOUNTS, budgets: [], transactions: [TX] })

    expect(parseBusinessExport({ ...base, version: 2 })).toMatchObject({ ok: false, code: 'unsupported-version' })
    expect(parseBusinessExport({ ...base, accounts: undefined })).toMatchObject({ ok: false, code: 'invalid-shape' })
    expect(parseBusinessExport({ ...base, transactions: [{ ...TX, entries: [] }] })).toMatchObject({
      ok: false,
      code: 'invalid-transaction',
    })
    expect(
      parseBusinessExport({
        ...base,
        transactions: [{
          ...TX,
          entries: [
            { account_id: 99, amount: '1.00', currency: 'SLE' as const },
            { account_id: 1, amount: '-1.00', currency: 'SLE' as const },
          ],
        }],
      }),
    ).toMatchObject({ ok: false, code: 'unknown-account' })
  })
})
