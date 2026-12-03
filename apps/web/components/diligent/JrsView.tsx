'use client'

import { Fragment, useMemo } from 'react'
import { jrsConsistency, jrsReport, type JrsFrame, type JrsReport } from '@/lib/jrs'
import type { StoredTransaction } from '@/lib/diligent-store'

// R-#308 P0: the JRS view of a project. It appears only when the plan carries
// `metadata.jrs` (see `jrsFrameOf`), so the Mama Grace demo and any other book keep
// the generic screen untouched. Everything here is read-only except the activity
// selector of the entry form (in `DiligentRecords`); the report is computed from
// the movements the route already serves.

interface JrsViewProps {
  frame: JrsFrame
  transactions: StoredTransaction[]
  /** Rubro budget total in cents, or null when the project has no budget yet. */
  rubroBudgetTotal: number | null
  /** Informe calculado en el servidor (`summary?by=activity`); si falta, se calcula aquí. */
  report?: JrsReport | null
  lang?: string
}

const copy = {
  en: {
    project: 'Project',
    funder: 'Funder',
    period: 'Period',
    budget: 'Budget',
    currency: 'Currency',
    illustrative: 'Example amounts (not the project’s real figures)',
    mismatch: 'The activity budgets and the rubro budget differ by',
    frame: 'Logical framework',
    result: 'Result',
    budgeted: 'Budgeted',
    spent: 'Spent',
    difference: 'Difference',
    executed: 'Executed',
    activity: 'Activity',
    noActivities: 'This result has no activities yet.',
  },
  es: {
    project: 'Proyecto',
    funder: 'Financiador',
    period: 'Periodo',
    budget: 'Presupuesto',
    currency: 'Moneda',
    illustrative: 'Montos de ejemplo (no son las cifras reales del proyecto)',
    mismatch: 'El presupuesto por actividad y el de rubros difieren en',
    frame: 'Marco lógico',
    result: 'Resultado',
    budgeted: 'Presupuestado',
    spent: 'Ejecutado',
    difference: 'Diferencia',
    executed: 'Ejecución',
    activity: 'Actividad',
    noActivities: 'Este resultado aún no tiene actividades.',
  },
}

function money(cents: number, currency: string): string {
  const value = (Math.abs(cents) / 100).toFixed(2)
  return `${currency} ${cents < 0 ? '-' : ''}${value}`
}

export function JrsView({ frame, transactions, rubroBudgetTotal, report: serverReport, lang = 'en' }: JrsViewProps) {
  const t = lang === 'es' ? copy.es : copy.en
  const computed = useMemo(() => jrsReport(frame, transactions), [frame, transactions])
  const report = serverReport ?? computed
  const consistency = useMemo(() => jrsConsistency(frame, rubroBudgetTotal), [frame, rubroBudgetTotal])
  const currency = frame.moneda

  return (
    <section className="rounded-xl border bg-card p-4" aria-label={`${t.frame} — ${frame.nombre}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">{frame.nombre}</h2>
        <span className="text-xs text-muted-foreground">
          {t.project} {frame.proyecto_id} · {currency}
        </span>
      </div>

      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs text-muted-foreground">{t.funder}</dt>
          <dd>{frame.financiador || '—'}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t.period}</dt>
          <dd>
            {frame.periodo?.desde || '—'} → {frame.periodo?.hasta || '—'}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t.budget}</dt>
          <dd>{frame.presupuesto_total ? money(Math.round(Number(frame.presupuesto_total) * 100), currency) : '—'}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t.spent}</dt>
          <dd>{money(report.ejecutado, currency)}</dd>
        </div>
      </dl>

      {frame.ilustrativo && (
        <p className="mt-2 text-xs text-amber-700">{t.illustrative}</p>
      )}
      {!consistency.ok && consistency.diferencia !== null && (
        <p className="mt-2 text-xs text-red-700" role="status">
          {t.mismatch} {money(consistency.diferencia, currency)}
        </p>
      )}

      <h3 className="mt-4 text-sm font-semibold">{t.frame}</h3>
      {frame.objetivos.length > 0 && (
        <ul className="mt-1 list-disc pl-5 text-xs text-muted-foreground">
          {frame.objetivos.map((objective) => (
            <li key={objective.codigo}>
              <span className="font-medium text-foreground">{objective.codigo}</span>
              {objective.texto ? `: ${objective.texto}` : ''}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="py-1 pr-2">{t.result}</th>
              <th className="py-1 pr-2 text-right">{t.budgeted}</th>
              <th className="py-1 pr-2 text-right">{t.spent}</th>
              <th className="py-1 pr-2 text-right">{t.difference}</th>
              <th className="py-1 text-right">{t.executed}</th>
            </tr>
          </thead>
          <tbody>
            {report.resultados.map((result) => (
              <Fragment key={result.codigo}>
                <tr className="border-b font-medium">
                  <td className="py-1 pr-2">{result.codigo}</td>
                  <td className="py-1 pr-2 text-right">{money(result.presupuesto, currency)}</td>
                  <td className="py-1 pr-2 text-right">{money(result.ejecutado, currency)}</td>
                  <td className="py-1 pr-2 text-right">{money(result.diferencia, currency)}</td>
                  <td className="py-1 text-right">{result.porcentaje === null ? '—' : `${result.porcentaje}%`}</td>
                </tr>
                {result.actividades.length === 0 ? (
                  <tr key={`${result.codigo}-empty`}>
                    <td colSpan={5} className="py-1 pl-4 text-xs text-muted-foreground">
                      {t.noActivities}
                    </td>
                  </tr>
                ) : (
                  result.actividades.map((activity) => (
                    <tr key={`${result.codigo}-${activity.codigo}`} className="text-xs text-muted-foreground">
                      <td className="py-1 pl-4 pr-2">
                        {activity.codigo}
                        {activity.titulo && activity.titulo !== activity.codigo ? ` · ${activity.titulo}` : ''}
                      </td>
                      <td className="py-1 pr-2 text-right">{money(activity.presupuesto, currency)}</td>
                      <td className="py-1 pr-2 text-right">{money(activity.ejecutado, currency)}</td>
                      <td className="py-1 pr-2 text-right">{money(activity.diferencia, currency)}</td>
                      <td className="py-1 text-right">
                        {activity.porcentaje === null ? '—' : `${activity.porcentaje}%`}
                      </td>
                    </tr>
                  ))
                )}
              </Fragment>
            ))}
            <tr className="border-t font-semibold">
              <td className="py-1 pr-2">
                {t.frame} ({report.resultados.length})
              </td>
              <td className="py-1 pr-2 text-right">{money(report.presupuesto, currency)}</td>
              <td className="py-1 pr-2 text-right">{money(report.ejecutado, currency)}</td>
              <td className="py-1 pr-2 text-right">{money(report.diferencia, currency)}</td>
              <td className="py-1 text-right">
                {report.presupuesto > 0 ? `${Math.round((report.ejecutado / report.presupuesto) * 1000) / 10}%` : '—'}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  )
}
