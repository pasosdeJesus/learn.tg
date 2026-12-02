'use client'

import { toCents } from '@/lib/diligent'
import type { Moneda, StoredTransaction } from '@/lib/diligent-store'

// R-#308 P0: the logical framework of a JRS project lives in `diligent_plan.metadata.jrs`
// (no schema change beyond the COP/EUR currencies). This module is the pure half:
// parse the frame, flatten its activities and aggregate the executed amount from the
// entries the app already fetches (`GET /entries?limit=500`). The UI and the seed
// script share it, so the demo's numbers and the screen cannot disagree.
//
// Money is compared in cents with `toCents`, like the rest of Diligent Records.

export interface JrsObjective {
  codigo: string
  texto?: string
}

export interface JrsActivity {
  codigo: string
  titulo?: string
  presupuesto?: string
}

export interface JrsResult {
  codigo: string
  texto?: string
  actividades: JrsActivity[]
}

export interface JrsFrame {
  proyecto_id: number
  nombre: string
  financiador: string | null
  periodo: { desde?: string; hasta?: string } | null
  moneda: Moneda
  presupuesto_total: string | null
  ilustrativo: boolean
  objetivos: JrsObjective[]
  resultados: JrsResult[]
}

export interface JrsActivityLine {
  codigo: string
  titulo: string
  resultado: string
  presupuesto: number
  ejecutado: number
  diferencia: number
  porcentaje: number | null
}

export interface JrsResultLine {
  codigo: string
  texto: string
  presupuesto: number
  ejecutado: number
  diferencia: number
  porcentaje: number | null
  actividades: JrsActivityLine[]
}

export interface JrsReport {
  moneda: Moneda
  presupuesto: number
  ejecutado: number
  diferencia: number
  resultados: JrsResultLine[]
}

function money(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value * 100)
  if (typeof value !== 'string') return null
  return toCents(value)
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * Reads `plan.metadata.jrs`. Returns `null` when the key is absent or the shape is
 * not usable, so the UI falls back to the generic book (the Mama Grace demo and any
 * other plan keep working unchanged).
 */
export function jrsFrameOf(metadata?: Record<string, unknown> | null): JrsFrame | null {
  const raw = metadata?.jrs
  if (!raw || typeof raw !== 'object') return null
  const frame = raw as Record<string, unknown>
  const proyectoId = Number(frame.proyecto_id)
  if (!Number.isInteger(proyectoId) || proyectoId <= 0) return null
  const nombre = text(frame.nombre)
  if (!nombre) return null
  const moneda = text(frame.moneda).toUpperCase()
  if (!moneda) return null
  if (!Array.isArray(frame.resultados)) return null

  const resultados: JrsResult[] = []
  for (const item of frame.resultados) {
    if (!item || typeof item !== 'object') continue
    const result = item as Record<string, unknown>
    const codigo = text(result.codigo)
    if (!codigo) continue
    const actividades: JrsActivity[] = []
    if (Array.isArray(result.actividades)) {
      for (const activity of result.actividades) {
        if (!activity || typeof activity !== 'object') continue
        const entry = activity as Record<string, unknown>
        const activityCode = text(entry.codigo)
        if (!activityCode) continue
        const budget = money(entry.presupuesto)
        actividades.push({
          codigo: activityCode,
          titulo: text(entry.titulo),
          presupuesto: budget === null ? undefined : (budget / 100).toFixed(2),
        })
      }
    }
    resultados.push({ codigo, texto: text(result.texto), actividades })
  }
  if (resultados.length === 0) return null

  const objetivos: JrsObjective[] = []
  if (Array.isArray(frame.objetivos)) {
    for (const item of frame.objetivos) {
      if (!item || typeof item !== 'object') continue
      const objective = item as Record<string, unknown>
      const codigo = text(objective.codigo)
      if (codigo) objetivos.push({ codigo, texto: text(objective.texto) })
    }
  }

  const periodo = frame.periodo && typeof frame.periodo === 'object'
    ? (frame.periodo as { desde?: string; hasta?: string })
    : null
  const total = money(frame.presupuesto_total)

  return {
    proyecto_id: proyectoId,
    nombre,
    financiador: text(frame.financiador) || null,
    periodo,
    moneda: moneda as Moneda,
    presupuesto_total: total === null ? null : (total / 100).toFixed(2),
    ilustrativo: frame.ilustrativo === true,
    objetivos,
    resultados,
  }
}

/** Activity code of a transaction, e.g. `A1.1` (`metadata.jrs.actividad`). */
export function jrsActivityOf(transaction: { metadata?: Record<string, unknown> | null }): string | null {
  const jrs = transaction.metadata?.jrs
  if (!jrs || typeof jrs !== 'object') return null
  const code = text((jrs as Record<string, unknown>).actividad)
  return code || null
}

/** Every activity of the frame, flat, with its result code. */
export function jrsActivities(frame: JrsFrame): Array<{ resultado: string; codigo: string; titulo: string; presupuesto: number }> {
  return frame.resultados.flatMap((result) =>
    result.actividades.map((activity) => ({
      resultado: result.codigo,
      codigo: activity.codigo,
      titulo: activity.titulo || activity.codigo,
      presupuesto: money(activity.presupuesto) ?? -1,
    })),
  )
}

/**
 * Spent amount per activity, in cents, from the project's movements: only expenses
 * of the frame's currency count, and only the positive lines (an expense is
 * `category +value`, `cash −value`).
 */
export function jrsSpendingByActivity(
  frame: JrsFrame,
  transactions: StoredTransaction[],
): Map<string, number> {
  const spent = new Map<string, number>()
  for (const transaction of transactions) {
    if (transaction.tipo !== 'expense') continue
    const activity = jrsActivityOf(transaction)
    if (!activity) continue
    let total = 0
    for (const entry of transaction.entries) {
      if (entry.currency !== frame.moneda) continue
      const cents = money(entry.amount)
      if (cents !== null && cents > 0) total += cents
    }
    if (total === 0) continue
    spent.set(activity, (spent.get(activity) ?? 0) + total)
  }
  return spent
}

function percent(executed: number, budget: number): number | null {
  if (budget <= 0) return null
  return Math.round((executed / budget) * 1000) / 10
}

/** Budget vs executed per activity and per result, from the plan's movements. */
export function jrsReport(frame: JrsFrame, transactions: StoredTransaction[]): JrsReport {
  const spent = jrsSpendingByActivity(frame, transactions)
  const resultados: JrsResultLine[] = frame.resultados.map((result) => {
    const actividades: JrsActivityLine[] = result.actividades.map((activity) => {
      const budget = money(activity.presupuesto) ?? 0
      const executed = spent.get(activity.codigo) ?? 0
      return {
        codigo: activity.codigo,
        titulo: activity.titulo || activity.codigo,
        resultado: result.codigo,
        presupuesto: budget,
        ejecutado: executed,
        diferencia: budget - executed,
        porcentaje: percent(executed, budget),
      }
    })
    const presupuesto = actividades.reduce((sum, line) => sum + line.presupuesto, 0)
    const ejecutado = actividades.reduce((sum, line) => sum + line.ejecutado, 0)
    return {
      codigo: result.codigo,
      texto: result.texto || '',
      presupuesto,
      ejecutado,
      diferencia: presupuesto - ejecutado,
      porcentaje: percent(ejecutado, presupuesto),
      actividades,
    }
  })
  const presupuesto = resultados.reduce((sum, line) => sum + line.presupuesto, 0)
  const ejecutado = resultados.reduce((sum, line) => sum + line.ejecutado, 0)
  return {
    moneda: frame.moneda,
    presupuesto,
    ejecutado,
    diferencia: presupuesto - ejecutado,
    resultados,
  }
}

/**
 * The frame keeps the activity budgets in `metadata` and the rubro budgets in
 * `diligent_budget_line`: two sources for the same total. This says whether they
 * agree, in cents (`null` when either side has no figure).
 */
export function jrsConsistency(
  frame: JrsFrame,
  rubroBudgetTotal: number | null,
): { ok: boolean; actividades: number; rubros: number | null; diferencia: number | null } {
  const actividades = jrsActivities(frame)
    .map((activity) => activity.presupuesto)
    .filter((cents) => cents >= 0)
    .reduce((sum, cents) => sum + cents, 0)
  if (rubroBudgetTotal === null) {
    return { ok: true, actividades, rubros: null, diferencia: null }
  }
  return {
    ok: actividades === rubroBudgetTotal,
    actividades,
    rubros: rubroBudgetTotal,
    diferencia: rubroBudgetTotal - actividades,
  }
}

/** Activity codes with their result, for the entry form's selector. */
export function jrsActivityOptions(frame: JrsFrame): Array<{ value: string; label: string; resultado: string }> {
  return jrsActivities(frame).map((activity) => ({
    value: activity.codigo,
    label: `${activity.resultado} · ${activity.codigo} — ${activity.titulo}`,
    resultado: activity.resultado,
  }))
}
