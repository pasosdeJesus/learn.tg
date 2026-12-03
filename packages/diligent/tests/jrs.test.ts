import { describe, expect, it } from 'vitest'
import {
  jrsActivities,
  jrsActivityOf,
  jrsActivityOptions,
  jrsConsistency,
  jrsFrameOf,
  jrsReport,
  jrsSpendingByActivity,
  jrsPeriodClosed,
  jrsVersionAt,
  jrsVersionByNumber,
  validateFrameVersions,
  validateJrsEntry,
} from '../src/jrs.js'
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

// R-#309: marco versionado, equipo interno y validación del asiento.

const VERSIONED = {
  jrs: {
    proyecto_id: 329,
    nombre: 'Paz-cificos AECID (JRS)',
    moneda: 'EUR',
    periodo: { desde: '2026-01-01', hasta: '2027-12-31' },
    presupuesto_total: '1000.00',
    equipo: [
      { id: 'mlopez', nombre: 'M. López', rol: 'financiero' },
      { id: 'jdoe', nombre: 'J. Doe' },
      { id: 'mlopez', nombre: 'repetido' },
    ],
    frame_versions: [
      {
        version: 1,
        vigente_desde: '2026-01-01',
        motivo: 'Marco aprobado',
        presupuesto_total: '1000.00',
        resultados: [
          { codigo: 'R1', actividades: [{ codigo: 'A1.1', presupuesto: '600.00' }, { codigo: 'A1.2', presupuesto: '400.00' }] },
        ],
      },
      {
        version: 2,
        vigente_desde: '2026-06-01',
        motivo: 'Prórroga',
        presupuesto_total: '1500.00',
        resultados: [
          { codigo: 'R1', actividades: [{ codigo: 'A1.1', presupuesto: '900.00' }] },
          { codigo: 'R2', actividades: [{ codigo: 'A2.1', presupuesto: '600.00' }] },
        ],
      },
    ],
    resultados: [{ codigo: 'IGNORADA', actividades: [] }],
  },
}

describe('marco versionado (R-#309)', () => {
  const frame = jrsFrameOf(VERSIONED)!

  it('lee las versiones, la vigente y el equipo sin duplicados', () => {
    expect(frame.versions.map((version) => version.version)).toEqual([1, 2])
    expect(frame.resultados.map((result) => result.codigo)).toEqual(['R1', 'R2'])
    expect(frame.presupuesto_total).toBe('1500.00')
    expect(frame.equipo.map((member) => member.id)).toEqual(['mlopez', 'jdoe'])
  })

  it('elige la versión por la fecha del asiento', () => {
    expect(jrsVersionAt(frame, '2026-03-01').version).toBe(1)
    expect(jrsVersionAt(frame, '2026-06-01').version).toBe(2)
    expect(jrsVersionAt(frame, '2026-07-15').version).toBe(2)
    expect(jrsVersionAt(frame, '2025-12-31').version).toBe(1)
    expect(jrsVersionAt(frame, null).version).toBe(2)
  })

  it('busca por número', () => {
    expect(jrsVersionByNumber(frame, 1)?.vigente_desde).toBe('2026-01-01')
    expect(jrsVersionByNumber(frame, 9)).toBeNull()
    expect(jrsVersionByNumber(frame, null)).toBeNull()
  })

  it('un marco plano (demo de R-#308) es la versión 1', () => {
    const flat = jrsFrameOf(FRAME)!
    expect(flat.versions).toHaveLength(1)
    expect(flat.versions[0].version).toBe(1)
    expect(flat.versions[0].vigente_desde).toBe('2026-02-16')
    expect(flat.versions[0].motivo).toBe('Marco inicial')
  })

  it('las opciones del formulario salen de la versión pedida', () => {
    expect(jrsActivityOptions(frame, jrsVersionByNumber(frame, 1)!).map((option) => option.value)).toEqual(['A1.1', 'A1.2'])
    expect(jrsActivityOptions(frame, jrsVersionByNumber(frame, 2)!).map((option) => option.value)).toEqual(['A1.1', 'A2.1'])
  })

  it('el informe usa los presupuestos de la versión que se le pase', () => {
    const report = jrsReport(frame, [], jrsVersionByNumber(frame, 1)!)
    expect(report.presupuesto).toBe(100000)
    expect(report.resultados).toHaveLength(1)
  })
})

describe('validateFrameVersions', () => {
  it('acepta el marco bien formado', () => {
    expect(validateFrameVersions(jrsFrameOf(VERSIONED)!)).toEqual({ ok: true, problems: [] })
  })

  it('acumula los problemas: repetida, fecha, motivo, suma y negativos', () => {
    const frame = jrsFrameOf({
      jrs: {
        ...VERSIONED.jrs,
        frame_versions: [
          { version: 1, vigente_desde: '2026-06-01', motivo: '', presupuesto_total: '100.00',
            resultados: [{ codigo: 'R1', actividades: [{ codigo: 'A1.1', presupuesto: '60.00' }, { codigo: 'A1.1', presupuesto: '50.00' }] }] },
          { version: 2, vigente_desde: '2026-01-01', motivo: '', presupuesto_total: '10.00',
            resultados: [{ codigo: 'R1', actividades: [{ codigo: 'A1.1', presupuesto: '-1.00' }] }] },
        ],
      },
    })!
    const result = validateFrameVersions(frame)
    expect(result.ok).toBe(false)
    const text = result.problems.join(' | ')
    expect(text).toContain('actividad repetida A1.1')
    expect(text).toContain('el número no crece con la fecha')
    expect(text).toContain('falta el motivo')
    expect(text).toContain('presupuesto negativo en A1.1')
  })
})

describe('validateJrsEntry', () => {
  const frame = jrsFrameOf(VERSIONED)!

  it('un egreso exige actividad', () => {
    expect(validateJrsEntry(frame, {}, '2026-07-01', 'expense')).toMatchObject({
      ok: false, code: 'missing-activity',
    })
  })

  it('un ingreso puede no llevar actividad', () => {
    expect(validateJrsEntry(frame, {}, '2026-07-01', 'income')).toMatchObject({
      ok: true,
      value: { actividad: '', version: 2, responsable: null },
    })
  })

  it('la actividad debe existir en la versión del asiento', () => {
    expect(validateJrsEntry(frame, { jrs: { actividad: 'A2.1' } }, '2026-03-01', 'expense')).toMatchObject({
      ok: false, code: 'unknown-activity',
    })
    expect(validateJrsEntry(frame, { jrs: { actividad: 'A2.1' } }, '2026-07-01', 'expense')).toMatchObject({
      ok: true,
      value: { actividad: 'A2.1', resultado: 'R2', version: 2 },
    })
  })

  it('rechaza una versión que no existe y acepta la indicada', () => {
    expect(validateJrsEntry(frame, { jrs: { actividad: 'A1.1', version_marco: 9 } }, '2026-07-01', 'expense')).toMatchObject({
      ok: false, code: 'unknown-frame-version',
    })
    expect(validateJrsEntry(frame, { jrs: { actividad: 'A1.1', version_marco: 1 } }, '2026-07-01', 'expense')).toMatchObject({
      ok: true,
      value: { version: 1 },
    })
  })

  it('el responsable debe estar en el equipo', () => {
    expect(validateJrsEntry(frame, { jrs: { actividad: 'A1.1', responsable: 'nadie' } }, '2026-07-01', 'expense')).toMatchObject({
      ok: false, code: 'unknown-responsable',
    })
    expect(validateJrsEntry(frame, { jrs: { actividad: 'A1.1', responsable: 'mlopez' } }, '2026-07-01', 'expense')).toMatchObject({
      ok: true,
      value: { responsable: 'mlopez', resultado: 'R1', version: 2 },
    })
  })

  it('respeta un resultado explícito del asiento', () => {
    expect(
      validateJrsEntry(frame, { jrs: { actividad: 'A1.1', resultado: 'R2' } }, '2026-07-01', 'expense'),
    ).toMatchObject({ ok: true, value: { resultado: 'R2' } })
  })
})

// R-#309 §1.1 (revisión de si-jrscol2): los ids son `usuario.id` numéricos y el
// marco puede traer periodos cerrados.

describe('ids de usuario de si-jrscol2 y periodos cerrados', () => {
  const NUMERIC = {
    jrs: {
      proyecto_id: 329,
      nombre: 'Paz-cificos',
      moneda: 'EUR',
      periodo: { desde: '2026-01-01', hasta: '2027-12-31' },
      equipo: [
        { id: 615, nombre: 'J. Doe', rol: 'coordinador' },
        { id: 616, nombre: 'M. López', rol: 'financiero' },
      ],
      periodos_cerrados: [
        { desde: '2026-02-01', hasta: '2026-02-28', cerrado_por: 615, fecha: '2026-03-01' },
        { desde: '2026-04-01', hasta: '2026-03-31' },
      ],
      frame_versions: [
        {
          version: 1,
          vigente_desde: '2026-01-01',
          motivo: 'Marco aprobado',
          presupuesto_total: '100.00',
          resultados: [{ codigo: 'R1', actividades: [{ codigo: 'A1.1', presupuesto: '100.00' }] }],
        },
      ],
    },
  }

  const frame = jrsFrameOf(NUMERIC)!

  it('normaliza el equipo a texto y descarta el periodo inválido', () => {
    expect(frame.equipo.map((member) => member.id)).toEqual(['615', '616'])
    expect(frame.closedPeriods).toHaveLength(1)
    expect(frame.closedPeriods[0]).toMatchObject({ desde: '2026-02-01', hasta: '2026-02-28', cerradoPor: '615' })
  })

  it('acepta un responsable numérico que está en el equipo', () => {
    expect(
      validateJrsEntry(frame, { jrs: { actividad: 'A1.1', responsable: 616 } }, '2026-03-15', 'expense'),
    ).toMatchObject({ ok: true, value: { responsable: '616' } })
  })

  it('rechaza asientos con fecha dentro de un periodo cerrado', () => {
    expect(
      validateJrsEntry(frame, { jrs: { actividad: 'A1.1' } }, '2026-02-15', 'expense'),
    ).toMatchObject({ ok: false, code: 'period-closed' })
    expect(
      validateJrsEntry(frame, { jrs: { actividad: 'A1.1' } }, '2026-03-15', 'expense'),
    ).toMatchObject({ ok: true })
  })

  it('jrsPeriodClosed devuelve el periodo que contiene la fecha', () => {
    expect(jrsPeriodClosed(frame, '2026-02-01')?.desde).toBe('2026-02-01')
    expect(jrsPeriodClosed(frame, '2026-02-28')?.hasta).toBe('2026-02-28')
    expect(jrsPeriodClosed(frame, '2026-03-01')).toBeNull()
    expect(jrsPeriodClosed(frame, 'no-es-fecha')).toBeNull()
  })
})

// R-#309 §5: el plan declara de dónde sale su marco; esta build sólo lee `metadata`.
describe('provider del marco', () => {
  it('sin provider se asume metadata', () => {
    expect(jrsFrameOf({ jrs: { ...VERSIONED.jrs, provider: undefined } })!.provider).toBe('metadata')
  })

  it('con provider cor1440 este módulo no lee el marco (lo aporta el host)', () => {
    expect(jrsFrameOf({ jrs: { ...VERSIONED.jrs, provider: 'cor1440' } })).toBeNull()
  })

  it('un provider desconocido no se interpreta', () => {
    expect(jrsFrameOf({ jrs: { ...VERSIONED.jrs, provider: 'otro' } })).toBeNull()
  })
})
