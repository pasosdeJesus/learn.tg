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

export interface JrsTeamMember {
  id: string
  nombre?: string
  rol?: string
}

/** Una versión publicada del marco (append-only, R-#309 §1.1). */
export interface JrsFrameVersion {
  version: number
  /** `YYYY-MM-DD` desde el que rige. */
  vigente_desde: string
  motivo: string
  resultados: JrsResult[]
  presupuesto_total: string | null
}

export interface JrsClosedPeriod {
  desde: string
  hasta: string
  cerradoPor?: string
  fecha?: string
}

export interface JrsFrame {
  /** De dónde sale el marco: `metadata` (learn.tg y arranque del piloto) o `cor1440`. */
  provider: 'metadata' | 'cor1440'
  proyecto_id: number
  nombre: string
  financiador: string | null
  periodo: { desde?: string; hasta?: string } | null
  moneda: Moneda
  presupuesto_total: string | null
  ilustrativo: boolean
  objetivos: JrsObjective[]
  /** Personal interno de `si_jrscol` que puede figurar como responsable (R-#309 §1). */
  equipo: JrsTeamMember[]
  /** Versiones publicadas, de la más vieja a la más nueva. Siempre hay al menos una. */
  versions: JrsFrameVersion[]
  /** Periodos cerrados (append-only): sus fechas ya no admiten asientos nuevos. */
  closedPeriods: JrsClosedPeriod[]
  /** La versión vigente hoy (comodidad para la UI y los informes). */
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

/** Identificador tal como llega: `usuario.id` numérico en si-jrscol2 o texto en el demo. */
function identifier(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'string') return value.trim()
  return ''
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
  // R-#309 §5: el plan declara de dónde sale su marco. Esta build sólo lee
  // `metadata`; cuando el host inyecta el provider `cor1440` (si-jrscol2) el marco
  // lo aporta ese adaptador, no este módulo.
  const provider = text(frame.provider) || 'metadata'
  if (provider !== 'metadata') return null
  // El marco puede venir plano (`resultados`) o versionado (`frame_versions`);
  // `resultados` sólo se exige cuando no hay versiones.
  const resultados = parseResults(frame.resultados)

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

  const equipo = parseTeam(frame.equipo)
  const versions = parseVersions(frame.frame_versions, resultados, total === null ? null : (total / 100).toFixed(2), periodo?.desde)
  const latest = versions[versions.length - 1]
  if (!latest || latest.resultados.length === 0) return null
  const closedPeriods = parseClosedPeriods(frame.periodos_cerrados)

  return {
    provider: 'metadata',
    proyecto_id: proyectoId,
    nombre,
    financiador: text(frame.financiador) || null,
    periodo,
    moneda: moneda as Moneda,
    presupuesto_total: latest.presupuesto_total ?? (total === null ? null : (total / 100).toFixed(2)),
    ilustrativo: frame.ilustrativo === true,
    objetivos,
    equipo,
    versions,
    closedPeriods,
    resultados: latest.resultados,
  }
}

function parseTeam(raw: unknown): JrsTeamMember[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const team: JrsTeamMember[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const entry = item as Record<string, unknown>
    const id = identifier(entry.id)
    if (!id || seen.has(id)) continue
    seen.add(id)
    team.push({ id, nombre: text(entry.nombre) || undefined, rol: text(entry.rol) || undefined })
  }
  return team
}

function parseVersions(
  raw: unknown,
  flat: JrsResult[],
  flatTotal: string | null,
  periodStart?: string,
): JrsFrameVersion[] {
  const versions: JrsFrameVersion[] = []
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue
      const entry = item as Record<string, unknown>
      const version = Number(entry.version)
      const desde = text(entry.vigente_desde)
      if (!Number.isInteger(version) || version <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(desde)) continue
      if (versions.some((candidate) => candidate.version === version)) continue
      const resultados = parseResults(entry.resultados)
      if (resultados.length === 0) continue
      const versionTotal = money(entry.presupuesto_total)
      versions.push({
        version,
        vigente_desde: desde,
        motivo: text(entry.motivo),
        resultados,
        presupuesto_total: versionTotal === null ? null : (versionTotal / 100).toFixed(2),
      })
    }
    versions.sort((a, b) => (a.vigente_desde < b.vigente_desde ? -1 : a.vigente_desde > b.vigente_desde ? 1 : a.version - b.version))
  }
  if (versions.length === 0) {
    // Compatibilidad con el demo de R-#308: un marco plano es la versión 1.
    versions.push({
      version: 1,
      vigente_desde: periodStart && /^\d{4}-\d{2}-\d{2}$/.test(periodStart) ? periodStart : '1970-01-01',
      motivo: 'Marco inicial',
      resultados: flat,
      presupuesto_total: flatTotal,
    })
  }
  return versions
}

function parseClosedPeriods(raw: unknown): JrsClosedPeriod[] {
  if (!Array.isArray(raw)) return []
  const periods: JrsClosedPeriod[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const entry = item as Record<string, unknown>
    const desde = text(entry.desde)
    const hasta = text(entry.hasta)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta)) continue
    if (hasta < desde) continue
    periods.push({
      desde,
      hasta,
      cerradoPor: identifier(entry.cerrado_por) || undefined,
      fecha: text(entry.fecha) || undefined,
    })
  }
  periods.sort((a, b) => (a.desde < b.desde ? -1 : a.desde > b.desde ? 1 : 0))
  return periods
}

function parseResults(raw: unknown): JrsResult[] {
  if (!Array.isArray(raw)) return []
  const resultados: JrsResult[] = []
  for (const item of raw) {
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
  return resultados
}

/** Activity code of a transaction, e.g. `A1.1` (`metadata.jrs.actividad`). */
export function jrsActivityOf(transaction: { metadata?: Record<string, unknown> | null }): string | null {
  const jrs = transaction.metadata?.jrs
  if (!jrs || typeof jrs !== 'object') return null
  const code = text((jrs as Record<string, unknown>).actividad)
  return code || null
}

/** Every activity of the frame, flat, with its result code. */
export function jrsActivities(
  frame: JrsFrame,
  version?: JrsFrameVersion,
): Array<{ resultado: string; codigo: string; titulo: string; presupuesto: number }> {
  return (version?.resultados ?? frame.resultados).flatMap((result) =>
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
export function jrsReport(
  frame: JrsFrame,
  transactions: StoredTransaction[],
  version?: JrsFrameVersion,
): JrsReport {
  const spent = jrsSpendingByActivity(frame, transactions)
  const resultados: JrsResultLine[] = (version?.resultados ?? frame.resultados).map((result) => {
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
export function jrsActivityOptions(
  frame: JrsFrame,
  version?: JrsFrameVersion,
): Array<{ value: string; label: string; resultado: string }> {
  return jrsActivities(frame, version).map((activity) => ({
    value: activity.codigo,
    label: `${activity.resultado} · ${activity.codigo} — ${activity.titulo}`,
    resultado: activity.resultado,
  }))
}


// R-#309 §1.1/§3: versiones del marco, equipo interno y validación del asiento.
// Estas funciones son puras: la ruta carga el plan, arma el marco y decide.

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** La versión que rige en `fecha` (o la más nueva si la fecha es anterior a todas). */
export function jrsVersionAt(frame: JrsFrame, fecha?: string | null): JrsFrameVersion {
  const day = typeof fecha === 'string' && ISO_DATE_RE.test(fecha) ? fecha : null
  if (!day) return frame.versions[frame.versions.length - 1]
  let chosen = frame.versions[0]
  for (const version of frame.versions) {
    if (version.vigente_desde <= day) chosen = version
  }
  return chosen
}

/** La versión con ese número, o `null` si no existe. */
export function jrsVersionByNumber(frame: JrsFrame, version?: number | null): JrsFrameVersion | null {
  if (version == null) return null
  return frame.versions.find((candidate) => candidate.version === version) ?? null
}

export interface FrameProblems {
  ok: boolean
  problems: string[]
}

/**
 * Comprobaciones estructurales del marco versionado: versiones únicas y en orden,
 * códigos de actividad únicos por versión, presupuestos no negativos y suma de
 * actividades igual al total de la versión (cuando el total está declarado).
 */
export function validateFrameVersions(frame: JrsFrame): FrameProblems {
  const problems: string[] = []
  if (frame.versions.length === 0) problems.push('el marco no tiene versiones')

  const seenVersions = new Set<number>()
  let previousDate = ''
  let previousVersion: number | null = null
  for (const version of frame.versions) {
    if (seenVersions.has(version.version)) problems.push(`versión repetida ${version.version}`)
    seenVersions.add(version.version)
    if (previousVersion !== null && version.version <= previousVersion) {
      problems.push(`versión ${version.version}: el número no crece con la fecha`)
    }
    previousVersion = version.version
    if (!ISO_DATE_RE.test(version.vigente_desde)) {
      problems.push(`versión ${version.version}: vigente_desde inválida`)
    } else {
      if (previousDate && version.vigente_desde <= previousDate) {
        problems.push(`versión ${version.version}: vigente_desde no es posterior a la anterior`)
      }
      previousDate = version.vigente_desde
    }
    if (!version.motivo.trim()) problems.push(`versión ${version.version}: falta el motivo`)

    const codes = new Set<string>()
    let sum = 0
    let missing = false
    for (const result of version.resultados) {
      for (const activity of result.actividades) {
        if (codes.has(activity.codigo)) problems.push(`versión ${version.version}: actividad repetida ${activity.codigo}`)
        codes.add(activity.codigo)
        const cents = money(activity.presupuesto)
        if (cents === null) {
          missing = true
        } else if (cents < 0) {
          problems.push(`versión ${version.version}: presupuesto negativo en ${activity.codigo}`)
        } else {
          sum += cents
        }
      }
    }
    const total = money(version.presupuesto_total)
    if (total !== null && !missing && sum !== total) {
      problems.push(
        `versión ${version.version}: actividades ${(sum / 100).toFixed(2)} ≠ total ${(total / 100).toFixed(2)}`,
      )
    }
  }
  return { ok: problems.length === 0, problems }
}

export interface JrsEntryMeta {
  actividad: string
  resultado: string | null
  version: number
  responsable: string | null
}

export type JrsEntryCheck =
  | { ok: true; value: JrsEntryMeta }
  | { ok: false; code: string; message: string }

/**
 * Valida la parte JRS de un asiento contra el marco del plan:
 * `unknown-frame-version`, `unknown-activity`, `missing-activity` (egresos) y
 * `unknown-responsable`. Completa `resultado` y `version` para que la ruta los
 * guarde normalizados en `metadata.jrs`.
 */
export function validateJrsEntry(
  frame: JrsFrame,
  metadata: Record<string, unknown> | null | undefined,
  fecha: string,
  tipo: string,
): JrsEntryCheck {
  const raw = metadata?.jrs
  const jrs = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const actividad = text(jrs.actividad)
  const responsable = identifier(jrs.responsable)
  const versionNumber = jrs.version_marco == null ? null : Number(jrs.version_marco)

  const version = versionNumber === null
    ? jrsVersionAt(frame, fecha)
    : jrsVersionByNumber(frame, versionNumber)
  if (!version) {
    return {
      ok: false,
      code: 'unknown-frame-version',
      message: `The logical framework has no version ${versionNumber} for this project.`,
    }
  }

  if (jrsPeriodClosed(frame, fecha)) {
    return {
      ok: false,
      code: 'period-closed',
      message: `The period that contains ${fecha} is closed; corrections go as a reassignment in the open period.`,
    }
  }

  if (!actividad && tipo === 'expense') {
    return {
      ok: false,
      code: 'missing-activity',
      message: 'An expense must be assigned to an activity of the logical framework.',
    }
  }

  let resultado: string | null = null
  if (actividad) {
    const found = version.resultados.find((result) =>
      result.actividades.some((activity) => activity.codigo === actividad),
    )
    if (!found) {
      return {
        ok: false,
        code: 'unknown-activity',
        message: `Activity ${actividad} does not exist in version ${version.version} of the framework.`,
      }
    }
    resultado = found.codigo
  }

  if (responsable && !frame.equipo.some((member) => member.id === responsable)) {
    return {
      ok: false,
      code: 'unknown-responsable',
      message: `The responsible ${responsable} is not part of the project team.`,
    }
  }

  return {
    ok: true,
    value: {
      actividad,
      resultado: text(jrs.resultado) || resultado,
      version: version.version,
      responsable: responsable || null,
    },
  }
}

/** El periodo cerrado que contiene `fecha`, si lo hay. */
export function jrsPeriodClosed(frame: JrsFrame, fecha: string): JrsClosedPeriod | null {
  if (!ISO_DATE_RE.test(fecha)) return null
  return frame.closedPeriods.find((period) => fecha >= period.desde && fecha <= period.hasta) ?? null
}
