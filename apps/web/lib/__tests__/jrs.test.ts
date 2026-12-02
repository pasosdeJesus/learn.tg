import { describe, expect, it } from 'vitest'
import {
  jrsActivities,
  jrsActivityOf,
  jrsActivityOptions,
  jrsConsistency,
  jrsFrameOf,
  jrsReport,
  jrsSpendingByActivity,
} from '../jrs'
import type { StoredTransaction } from '../diligent-store'

// R-#308 P0: the frame lives in `plan.metadata.jrs`; the module parses it and
// aggregates the executed amount without new API calls.

const FRAME = {
  jrs: {
    proyecto_id: 329,
    nombre: 'Paz-cificos AECID',
    financiador: 'AECID (por confirmar)',
    periodo: { desde: '2026-02-16', hasta: '2027-04-15' },
    moneda: 'EUR',
    presupuesto_total: '1000.00',
    ilustrativo: false,
    objetivos: [{ codigo: 'OE', texto: 'Objetivo específico' }],
    resultados: [
      {
        codigo: 'R1',
        texto: 'Memoria histórica',
        actividades: [
          { codigo: 'A1.1', titulo: 'Formación', presupuesto: '400.00' },
          { codigo: 'A1.2', titulo: 'Encuentros', presupuesto: '100.00' },
        ],
      },
      {
        codigo: 'R2',
        texto: 'Bienestar emocional',
        actividades: [{ codigo: 'A2.1', titulo: 'Formación NNAJ', presupuesto: '500.00' }],
      },
    ],
  },
}

function expense(activity: string, amount: string, currency = 'EUR'): StoredTransaction {
  return {
    transaction_id: `tx-${activity}-${amount}`,
    plan_id: 1,
    fecha: '2026-03-01',
    tipo: 'expense',
    source: 'online',
    metadata: { jrs: { actividad: activity, resultado: activity.slice(0, 2) } },
    entries: [
      { account_id: 1, amount, currency: currency as never },
      { account_id: 2, amount: `-${amount}`, currency: currency as never },
    ],
  }
}

describe('jrsFrameOf', () => {
  it('lee el marco lógico del plan y normaliza los montos a texto', () => {
    const frame = jrsFrameOf(FRAME)
    expect(frame).not.toBeNull()
    expect(frame!.nombre).toBe('Paz-cificos AECID')
    expect(frame!.moneda).toBe('EUR')
    expect(frame!.presupuesto_total).toBe('1000.00')
    expect(frame!.resultados).toHaveLength(2)
    expect(frame!.resultados[0].actividades[0].presupuesto).toBe('400.00')
  })

  it('sin la clave (o con una forma inservible) devuelve null: la vista genérica sigue', () => {
    expect(jrsFrameOf(undefined)).toBeNull()
    expect(jrsFrameOf({})).toBeNull()
    expect(jrsFrameOf({ jrs: { nombre: 'x' } })).toBeNull()
    expect(jrsFrameOf({ jrs: { ...FRAME.jrs, resultados: [] } })).toBeNull()
  })

  it('acepta montos numéricos y descarta actividades sin código', () => {
    const frame = jrsFrameOf({
      jrs: {
        ...FRAME.jrs,
        resultados: [
          {
            codigo: 'R1',
            actividades: [
              { codigo: 'A1.1', presupuesto: 250.5 },
              { titulo: 'sin código' },
            ],
          },
        ],
      },
    })
    expect(frame!.resultados[0].actividades).toHaveLength(1)
    expect(frame!.resultados[0].actividades[0].presupuesto).toBe('250.50')
  })
})

describe('agregación por actividad y resultado', () => {
  const frame = jrsFrameOf(FRAME)!

  it('lista las actividades con su resultado y su presupuesto en centavos', () => {
    const activities = jrsActivities(frame)
    expect(activities.map((activity) => activity.codigo)).toEqual(['A1.1', 'A1.2', 'A2.1'])
    expect(activities[0].presupuesto).toBe(40000)
  })

  it('suma sólo los gastos en la moneda del marco y sólo las líneas positivas', () => {
    const spent = jrsSpendingByActivity(frame, [
      expense('A1.1', '120.00'),
      expense('A1.1', '30.00'),
      expense('A1.2', '50.00', 'COP'),
      { ...expense('A2.1', '99.00'), tipo: 'income' },
    ])
    expect(spent.get('A1.1')).toBe(15000)
    expect(spent.get('A1.2')).toBeUndefined()
    expect(spent.get('A2.1')).toBeUndefined()
  })

  it('el informe cuadra por actividad y por resultado', () => {
    const report = jrsReport(frame, [expense('A1.1', '120.00'), expense('A2.1', '100.00')])
    const r1 = report.resultados[0]
    expect(r1.presupuesto).toBe(50000)
    expect(r1.ejecutado).toBe(12000)
    expect(r1.diferencia).toBe(38000)
    expect(r1.porcentaje).toBe(24)
    expect(report.presupuesto).toBe(100000)
    expect(report.ejecutado).toBe(22000)
    expect(report.diferencia).toBe(78000)
  })

  it('sin presupuesto en la actividad el porcentaje es null, no una división por cero', () => {
    const sinPresupuesto = jrsFrameOf({
      jrs: { ...FRAME.jrs, resultados: [{ codigo: 'R1', actividades: [{ codigo: 'A1.1' }] }] },
    })!
    const report = jrsReport(sinPresupuesto, [expense('A1.1', '10.00')])
    expect(report.resultados[0].actividades[0].porcentaje).toBeNull()
    expect(report.resultados[0].ejecutado).toBe(1000)
  })
})

describe('consistencia y opciones', () => {
  const frame = jrsFrameOf(FRAME)!

  it('avisa cuando el presupuesto por actividad no coincide con el de rubros', () => {
    expect(jrsConsistency(frame, 100000)).toMatchObject({ ok: true, diferencia: 0 })
    expect(jrsConsistency(frame, 90000)).toMatchObject({ ok: false, diferencia: -10000 })
    expect(jrsConsistency(frame, null)).toMatchObject({ ok: true, rubros: null })
  })

  it('las opciones del selector llevan resultado y etiqueta legible', () => {
    expect(jrsActivityOptions(frame)[0]).toEqual({
      value: 'A1.1',
      label: 'R1 · A1.1 — Formación',
      resultado: 'R1',
    })
  })

  it('lee la actividad del asiento, y null si no la trae', () => {
    expect(jrsActivityOf({ metadata: { jrs: { actividad: 'A1.1' } } })).toBe('A1.1')
    expect(jrsActivityOf({ metadata: {} })).toBeNull()
    expect(jrsActivityOf({})).toBeNull()
  })
})
