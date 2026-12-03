import { describe, expect, it } from 'vitest'
import { auditValues } from '../diligent-audit'

// R-#309 §3.1: la fila de bitácora es pura y no valida reglas de negocio.

describe('auditValues', () => {
  it('arma la fila con los datos del asiento', () => {
    expect(
      auditValues({
        usuarioId: 596,
        planId: 9,
        accion: 'created',
        entidad: 'transaction',
        entidadId: 101,
        datos: { transaction_id: 'x', tipo: 'expense' },
      }),
    ).toEqual({
      usuario_id: 596,
      plan_id: 9,
      accion: 'created',
      entidad: 'transaction',
      entidad_id: 101,
      datos: { transaction_id: 'x', tipo: 'expense' },
    })
  })

  it('admite plan y entidad nulos y datos vacíos', () => {
    expect(
      auditValues({ usuarioId: 1, planId: null, accion: 'deleted', entidad: 'plan' }),
    ).toMatchObject({ plan_id: null, entidad_id: null, datos: {} })
  })

  it('copia los datos sin compartir la referencia original', () => {
    const datos = { a: 1 }
    const row = auditValues({ usuarioId: 1, planId: 2, accion: 'updated', entidad: 'account', datos })
    expect(row.datos).toEqual(datos)
  })
})
