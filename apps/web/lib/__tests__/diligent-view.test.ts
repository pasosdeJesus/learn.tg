import { describe, expect, it } from 'vitest'
import { plansErrorMessage, plansView } from '../diligent-view'

// R-#307 F3: cuatro estados del selector, y el mensaje depende del código.

describe('plansView', () => {
  it('cargando gana a todo', () => {
    expect(plansView({ loading: true, error: null, count: 0 })).toBe('loading')
    expect(plansView({ loading: true, error: 403, count: 3 })).toBe('loading')
  })

  it('un error nunca se confunde con una lista vacía', () => {
    expect(plansView({ loading: false, error: 403, count: 0 })).toBe('error')
    expect(plansView({ loading: false, error: 0, count: 0 })).toBe('error')
  })

  it('vacío de verdad y con proyectos', () => {
    expect(plansView({ loading: false, error: null, count: 0 })).toBe('empty')
    expect(plansView({ loading: false, error: null, count: 2 })).toBe('ready')
  })
})

describe('plansErrorMessage', () => {
  it('403 es el piloto, 401 la sesión, lo demás un fallo', () => {
    expect(plansErrorMessage(403)).toBe('notEnabled')
    expect(plansErrorMessage(401)).toBe('signInAgain')
    expect(plansErrorMessage(500)).toBe('loadFailed')
    expect(plansErrorMessage(0)).toBe('loadFailed')
    expect(plansErrorMessage(null)).toBe('loadFailed')
  })
})
