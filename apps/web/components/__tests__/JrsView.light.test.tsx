import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { JrsView } from '../diligent/JrsView'
import { jrsFrameOf } from '@/lib/jrs'
import type { StoredTransaction } from '@/lib/diligent-store'

// R-#308 P0: the JRS panel shows the frame, the budget vs executed per result and
// activity, and flags the illustrative amounts and a budget mismatch.

const FRAME = jrsFrameOf({
  jrs: {
    proyecto_id: 329,
    nombre: 'Paz-cificos AECID (JRS)',
    financiador: 'AECID (por confirmar)',
    periodo: { desde: '2026-02-16', hasta: '2027-04-15' },
    moneda: 'EUR',
    presupuesto_total: '1000.00',
    ilustrativo: true,
    objetivos: [{ codigo: 'OE', texto: 'Objetivo específico' }],
    resultados: [
      {
        codigo: 'R1',
        texto: 'Memoria histórica',
        actividades: [
          { codigo: 'A1.1', titulo: 'Formación', presupuesto: '600.00' },
          { codigo: 'A1.2', titulo: 'Encuentros', presupuesto: '400.00' },
        ],
      },
    ],
  },
})!

const GASTO: StoredTransaction = {
  transaction_id: 'tx-1',
  plan_id: 5,
  fecha: '2026-03-01',
  tipo: 'expense',
  source: 'online',
  metadata: { jrs: { actividad: 'A1.1', resultado: 'R1' } },
  entries: [
    { account_id: 1, amount: '150.00', currency: 'EUR' },
    { account_id: 2, amount: '-150.00', currency: 'EUR' },
  ],
}

describe('JrsView', () => {
  it('muestra la ficha, los resultados y la ejecución por actividad', () => {
    render(<JrsView frame={FRAME} transactions={[GASTO]} rubroBudgetTotal={100000} />)

    expect(screen.getByText('Paz-cificos AECID (JRS)')).toBeInTheDocument()
    expect(screen.getByText('AECID (por confirmar)')).toBeInTheDocument()
    expect(screen.getByText(/2026-02-16/)).toBeInTheDocument()
    expect(screen.getByText('R1')).toBeInTheDocument()
    expect(screen.getByText(/A1\.1 · Formación/)).toBeInTheDocument()
    // 150 de 600 ejecutado en A1.1
    expect(screen.getByText('25%')).toBeInTheDocument()
  })

  it('avisa que los montos son de ejemplo', () => {
    render(<JrsView frame={FRAME} transactions={[]} rubroBudgetTotal={100000} />)
    expect(screen.getByText(/Example amounts/i)).toBeInTheDocument()
  })

  it('avisa cuando el presupuesto de rubros no cuadra con las actividades', () => {
    render(<JrsView frame={FRAME} transactions={[]} rubroBudgetTotal={90000} />)
    expect(screen.getByRole('status')).toHaveTextContent(/differ by EUR -100\.00/i)
  })

  it('no avisa nada cuando cuadra', () => {
    render(<JrsView frame={FRAME} transactions={[]} rubroBudgetTotal={100000} />)
    expect(screen.queryByRole('status')).toBeNull()
  })
})

// R-#309: el informe del servidor tiene precedencia; el cálculo local es el respaldo.
describe('JrsView con informe del servidor', () => {
  it('usa el informe recibido aunque los asientos digan otra cosa', () => {
    const serverReport = {
      moneda: 'EUR' as const,
      presupuesto: 100000,
      ejecutado: 90000,
      diferencia: 10000,
      resultados: [
        {
          codigo: 'R1',
          texto: 'Memoria histórica',
          presupuesto: 100000,
          ejecutado: 90000,
          diferencia: 10000,
          porcentaje: 90,
          actividades: [
            {
              codigo: 'A1.1',
              titulo: 'Formación',
              resultado: 'R1',
              presupuesto: 100000,
              ejecutado: 90000,
              diferencia: 10000,
              porcentaje: 90,
            },
          ],
        },
      ],
    }
    render(<JrsView frame={FRAME} transactions={[]} rubroBudgetTotal={100000} report={serverReport} />)
    expect(screen.getAllByText('90%').length).toBeGreaterThan(0)
    expect(screen.queryByText('0%')).toBeNull()
  })
})
