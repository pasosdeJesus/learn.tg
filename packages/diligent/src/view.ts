// R-#307 F3: el selector de proyectos tiene cuatro estados distintos y la UI debe
// decir cuál es. Antes cualquier fallo se veía como «crea tu primer proyecto».

export type PlansView = 'loading' | 'error' | 'empty' | 'ready'

export interface PlansViewInput {
  loading: boolean
  /** HTTP status of the failed call, or 0 for a network error; null when there was no error. */
  error: number | null
  count: number
}

export function plansView({ loading, error, count }: PlansViewInput): PlansView {
  if (loading) return 'loading'
  if (error !== null) return 'error'
  if (count === 0) return 'empty'
  return 'ready'
}

export type PlansErrorMessage = 'notEnabled' | 'signInAgain' | 'loadFailed'

/** 403 is the pilot whitelist; 401 is a missing session; anything else is a failure. */
export function plansErrorMessage(status: number | null): PlansErrorMessage {
  if (status === 403) return 'notEnabled'
  if (status === 401) return 'signInAgain'
  return 'loadFailed'
}
