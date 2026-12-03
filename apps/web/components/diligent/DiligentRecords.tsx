'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@pasosdejesus/m/shadcn-components/ui/button'
import { Input } from '@pasosdejesus/m/shadcn-components/ui/input'
import { useOfflineStatus } from '@/lib/hooks/useOfflineStatus'
import { useOfflineQueue } from '@/lib/hooks/useOfflineQueue'
import { createComponentT } from '@/lib/hooks/useTranslation'
import { queueDiligentTransaction } from '@/lib/diligent-queue'
import { plansErrorMessage, plansView } from '@/lib/diligent-view'
import { MONEDAS, type Moneda } from '@/lib/diligent'
import { jrsActivityOptions, jrsFrameOf, jrsVersionAt, type JrsReport } from '@/lib/jrs'
import { JrsView } from '@/components/diligent/JrsView'
import {
  addLocalTransaction,
  getAccounts,
  getBudgets,
  getTransactions,
  listLocalTransactions,
  listPlans,
  newTransactionId,
  removeLocalTransaction,
  saveAccounts,
  saveBudgets,
  savePlan,
  saveTransactions,
  summarizeTransactions,
  type LocalTransaction,
  type StoredAccount,
  type StoredBudget,
  type StoredPlan,
  type StoredTransaction,
} from '@/lib/diligent-store'
import {
  buildSimpleTransaction,
  cashAccountOf,
  categoryAccountsOf,
  type SimpleKind,
} from '@/lib/diligent-entry'

// Diligent Records light (R-#258, P3): the learner's book of accounts.
//
// Simple mode by default (§4.5): "record income" / "record expense" with the
// amount and a category; the two lines are built for them and the server still
// checks the double entry. Everything is written to IndexedDB first and replayed
// when the connection returns (§4.1); the figures come from the server when it
// answers and from the device when it does not.

interface DiligentRecordsProps {
  lang?: string
  wallet: string
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

async function request<T>(path: string, wallet: string, init?: RequestInit): Promise<{ status: number; data: T | null }> {
  try {
    const response = await fetch(path, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    })
    if (!response.ok) return { status: response.status, data: null }
    return { status: response.status, data: (await response.json()) as T }
  } catch {
    return { status: 0, data: null }
  }
}

async function api<T>(path: string, wallet: string, init?: RequestInit): Promise<T | null> {
  try {
    const response = await fetch(path, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    })
    if (!response.ok) return null
    return (await response.json()) as T
  } catch {
    return null
  }
}

export function DiligentRecords({ lang = 'en', wallet }: DiligentRecordsProps) {
  const { isOffline } = useOfflineStatus()
  // La cola es la global de learn.tg; Diligent sólo aporta su política de replay.
  const { flush } = useOfflineQueue()
  const [plans, setPlans] = useState<StoredPlan[]>([])
  const [plansLoading, setPlansLoading] = useState(true)
  const [plansError, setPlansError] = useState<number | null>(null)
  const [plansNonce, setPlansNonce] = useState(0)
  const [planId, setPlanId] = useState<number | null>(null)
  const [accounts, setAccounts] = useState<StoredAccount[]>([])
  const [budgets, setBudgets] = useState<StoredBudget[]>([])
  const [cached, setCached] = useState<StoredTransaction[]>([])
  const [local, setLocal] = useState<LocalTransaction[]>([])
  const [serverTotals, setServerTotals] = useState<Array<{ currency: string; income: number; expenses: number; result: number }> | null>(null)
  // R-#309: informe por actividad calculado en el servidor (no la lista paginada).
  const [jrsServerReport, setJrsServerReport] = useState<JrsReport | null>(null)
  // Los planes llegan en otra petición: el ref evita recrear `loadProject` por cada
  // cambio del selector (y el bucle de recarga que eso provocaría).
  const plansRef = useRef<StoredPlan[]>([])
  useEffect(() => { plansRef.current = plans }, [plans])
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // simple-entry form
  const [kind, setKind] = useState<SimpleKind>('expense')
  const [amount, setAmount] = useState('')
  const [categoryId, setCategoryId] = useState<number | null>(null)
  const [fecha, setFecha] = useState(today())
  const [descripcion, setDescripcion] = useState('')
  const [receiptId, setReceiptId] = useState<number | null>(null)
  const [receiptName, setReceiptName] = useState<string | null>(null)
  // R-#308/R-#309: actividad y responsable del marco lógico (sólo si el plan trae `metadata.jrs`).
  const [jrsActividad, setJrsActividad] = useState('')
  const [jrsResponsable, setJrsResponsable] = useState('')

  // new project / account / budget forms
  const [showNewProject, setShowNewProject] = useState(false)
  const [planNombre, setPlanNombre] = useState('')
  const [planMoneda, setPlanMoneda] = useState<Moneda>('SLE')
  const [planInicio, setPlanInicio] = useState(today())
  const [showAccounts, setShowAccounts] = useState(false)
  const [accountCode, setAccountCode] = useState('')
  const [accountName, setAccountName] = useState('')
  const [accountType, setAccountType] = useState<'revenue' | 'expense'>('expense')
  const [showBudgets, setShowBudgets] = useState(false)
  const [comparison, setComparison] = useState<{
    budgetId: number
    lines: Array<{
      id: number
      codigo: string
      nombre: string
      currency: string
      budgeted: number
      actual: number
      difference: number
    }>
  } | null>(null)
  const [budgetName, setBudgetName] = useState('')
  const [budgetFrom, setBudgetFrom] = useState(today())
  const [budgetTo, setBudgetTo] = useState(today())

  const t = useMemo(() => createComponentT(lang, {
    en: {
      title: 'Diligent Records',
      project: 'Project',
      newProject: 'New project',
      projectName: 'Business name',
      start: 'Start',
      currency: 'Currency',
      create: 'Create',
      income: 'Record income',
      expense: 'Record expense',
      amount: 'Amount',
      category: 'Category',
      date: 'Date',
      description: 'Description (no names of people)',
      jrsActivity: 'Logical framework activity',
      jrsResponsable: 'Responsible (internal user)',
      jrsActivityRequired: 'Choose the activity of the logical framework for the expense.',
      jrsVersion: 'Framework version',
      save: 'Save',
      noProjects: 'Create your first project to start keeping the accounts of the business.',
      loadingProjects: 'Loading your projects…',
      notEnabled: 'Diligent Records is not enabled for this wallet (pilot list).',
      signInAgain: 'Your session expired. Sign in again with your wallet.',
      loadFailed: 'Your projects could not be loaded.',
      retry: 'Retry',
      summary: 'Summary',
      totals: 'From the server',
      totalsOffline: 'Computed on this device (offline)',
      incomes: 'Income',
      expenses: 'Expenses',
      result: 'Result',
      offline: 'Offline: what you record is saved on this device and sent when the connection returns.',
      pending: 'Waiting to be sent',
      rejected: 'Rejected entries',
      discard: 'Discard',
      reuse: 'Use these data',
      accounts: 'Accounts',
      addAccount: 'Add account',
      code: 'Code',
      name: 'Name',
      type: 'Type',
      revenue: 'Income',
      accountExpense: 'Expense',
      deactivate: 'Deactivate',
      activate: 'Activate',
      budgets: 'Budgets',
      addBudget: 'Add budget',
      budgetName: 'Budget name',
      from: 'From',
      to: 'To',
      recent: 'Recent entries',
      exportCsv: 'Export CSV',
      exportJson: 'Export JSON',
      exportZip: 'Backup (ZIP)',
      receipt: 'Attach receipt',
      receiptAttached: 'Receipt attached',
      receiptRemove: 'Remove',
      compare: 'Compare',
      budgeted: 'Budgeted',
      actual: 'Actual',
      difference: 'Difference',
      savedOffline: 'Saved on this device; it will be sent when you are online.',
      saved: 'Saved.',
    },
    es: {
      title: 'Registros Diligentes',
      project: 'Proyecto',
      newProject: 'Nuevo proyecto',
      projectName: 'Nombre del negocio',
      start: 'Inicio',
      currency: 'Moneda',
      create: 'Crear',
      income: 'Registrar ingreso',
      expense: 'Registrar gasto',
      amount: 'Monto',
      category: 'Categoría',
      date: 'Fecha',
      description: 'Descripción (sin nombres de personas)',
      jrsActivity: 'Actividad del marco lógico',
      jrsResponsable: 'Responsable (usuario interno)',
      jrsActivityRequired: 'Elige la actividad del marco lógico para el gasto.',
      jrsVersion: 'Versión del marco',
      save: 'Guardar',
      noProjects: 'Crea tu primer proyecto para empezar a llevar las cuentas del negocio.',
      loadingProjects: 'Cargando tus proyectos…',
      notEnabled: 'Diligent Records no está habilitado para esta billetera (lista del piloto).',
      signInAgain: 'Tu sesión venció. Vuelve a firmar con tu billetera.',
      loadFailed: 'No se pudieron cargar tus proyectos.',
      retry: 'Reintentar',
      summary: 'Resumen',
      totals: 'Del servidor',
      totalsOffline: 'Calculado en este dispositivo (sin conexión)',
      incomes: 'Ingresos',
      expenses: 'Gastos',
      result: 'Resultado',
      offline: 'Sin conexión: lo que registres se guarda en este dispositivo y se envía al volver la conexión.',
      pending: 'Pendientes de enviar',
      rejected: 'Asientos rechazados',
      discard: 'Descartar',
      reuse: 'Usar estos datos',
      accounts: 'Cuentas',
      addAccount: 'Agregar cuenta',
      code: 'Código',
      name: 'Nombre',
      type: 'Tipo',
      revenue: 'Ingreso',
      accountExpense: 'Gasto',
      deactivate: 'Desactivar',
      activate: 'Activar',
      budgets: 'Presupuestos',
      addBudget: 'Agregar presupuesto',
      budgetName: 'Nombre del presupuesto',
      from: 'Desde',
      to: 'Hasta',
      recent: 'Asientos recientes',
      exportCsv: 'Exportar CSV',
      exportJson: 'Exportar JSON',
      exportZip: 'Respaldo (ZIP)',
      receipt: 'Adjuntar recibo',
      receiptAttached: 'Recibo adjunto',
      receiptRemove: 'Quitar',
      compare: 'Comparar',
      budgeted: 'Presupuestado',
      actual: 'Real',
      difference: 'Diferencia',
      savedOffline: 'Guardado en este dispositivo; se enviará cuando vuelvas a estar en línea.',
      saved: 'Guardado.',
    },
  }), [lang])

  const cash = useMemo(() => cashAccountOf(accounts), [accounts])
  // R-#308: la vista de proyecto aparece sólo si el plan trae el marco lógico; los
  // demás libros (el demo de Mama Grace) siguen con la pantalla genérica.
  const selectedPlan = plans.find((plan) => plan.id === planId) ?? null
  const jrsFrame = jrsFrameOf(selectedPlan?.metadata ?? null)
  // La versión que rige en la fecha del asiento decide las actividades ofrecidas.
  const jrsVersion = useMemo(
    () => (jrsFrame ? jrsVersionAt(jrsFrame, fecha) : null),
    [jrsFrame, fecha],
  )
  const jrsOptions = useMemo(
    () => (jrsFrame ? jrsActivityOptions(jrsFrame, jrsVersion ?? undefined) : []),
    [jrsFrame, jrsVersion],
  )
  const jrsReferenceTotal = jrsFrame?.presupuesto_total
    ? Math.round(Number(jrsFrame.presupuesto_total) * 100)
    : null
  const reportEntries = useMemo(
    () => [...cached, ...local.filter((item) => item.state !== 'synced')],
    [cached, local],
  )
  const categories = useMemo(() => categoryAccountsOf(accounts, kind), [accounts, kind])

  const loadLocal = useCallback(async () => {
    const all = await listLocalTransactions()
    setLocal(all)
  }, [])

  const loadPlans = useCallback(async () => {
    setPlansLoading(true)
    const { status, data } = await request<{ plans: StoredPlan[] }>(
      `/api/diligent/plans?walletAddress=${encodeURIComponent(wallet)}`,
      wallet,
    )
    // Con la API caída, la caché del dispositivo sigue sirviendo el proyecto.
    const list = data?.plans ?? (await listPlans())
    setPlans(list)
    setPlansError(data ? null : status)
    setPlansLoading(false)
    if (planId === null && list.length > 0) {
      const stored = typeof window !== 'undefined' ? Number(localStorage.getItem('learn.tg.diligent.plan')) : 0
      const preferred = list.find((plan) => plan.id === stored)
      setPlanId(preferred?.id ?? list[0].id)
    }
  }, [planId, wallet])

  const loadProject = useCallback(async (id: number) => {
    const query = `?plan_id=${id}&walletAddress=${encodeURIComponent(wallet)}`
    const [accountsReply, budgetsReply, summaryReply, entriesReply] = await Promise.all([
      api<{ accounts: StoredAccount[] }>(`/api/diligent/accounts${query}`, wallet),
      api<{ budgets: StoredBudget[] }>(`/api/diligent/budgets${query}`, wallet),
      api<{ currencies: Array<{ currency: string; income: number; expenses: number; result: number }> }>(
        `/api/diligent/summary${query}`,
        wallet,
      ),
      // R-#308: el informe por actividad necesita todos los asientos del proyecto.
      api<{ transactions: StoredTransaction[] }>(`/api/diligent/entries${query}&limit=500`, wallet),
    ])

    if (accountsReply?.accounts) {
      setAccounts(accountsReply.accounts)
      await saveAccounts(id, accountsReply.accounts)
    } else {
      setAccounts(await getAccounts(id))
    }
    if (budgetsReply?.budgets) {
      setBudgets(budgetsReply.budgets)
      await saveBudgets(id, budgetsReply.budgets)
    } else {
      setBudgets(await getBudgets(id))
    }
    if (summaryReply?.currencies) setServerTotals(summaryReply.currencies)
    else setServerTotals(null)
    if (entriesReply?.transactions) {
      setCached(entriesReply.transactions)
      await saveTransactions(id, entriesReply.transactions)
    } else {
      setCached(await getTransactions(id))
    }

    // R-#309 §3: si el plan tiene marco lógico, el informe por actividad lo calcula
    // el servidor; la vista cae al cálculo local sólo si esa llamada falla.
    const frame = jrsFrameOf(plansRef.current.find((plan) => plan.id === id)?.metadata ?? null)
    if (!frame) {
      setJrsServerReport(null)
      return
    }
    const reportReply = await api<{ jrs: JrsReport }>(
      `/api/diligent/summary${query}&by=activity`,
      wallet,
    )
    setJrsServerReport(reportReply?.jrs ?? null)
  }, [wallet])

  useEffect(() => { void loadPlans() }, [loadPlans, plansNonce])
  useEffect(() => { void loadLocal() }, [loadLocal])
  useEffect(() => {
    if (planId === null) return
    if (typeof window !== 'undefined') localStorage.setItem('learn.tg.diligent.plan', String(planId))
    void loadProject(planId)
  }, [planId, loadProject])

  useEffect(() => {
    const plan = plans.find((candidate) => candidate.id === planId)
    if (plan) void savePlan(plan)
  }, [plans, planId])

  useEffect(() => {
    const first = categories[0]
    if (first && (categoryId === null || !categories.some((account) => account.id === categoryId))) {
      setCategoryId(first.id)
    }
  }, [categories, categoryId])

  const refreshAfterWrite = useCallback(async () => {
    await loadLocal()
    if (!isOffline) {
      await flush()
      await loadLocal()
      if (planId !== null) await loadProject(planId)
    }
  }, [flush, isOffline, loadLocal, loadProject, planId])

  const createProject = useCallback(async () => {
    if (!planNombre.trim()) return
    setBusy(true)
    try {
      const reply = await api<{ plan: StoredPlan }>('/api/diligent/plans', wallet, {
        method: 'POST',
        body: JSON.stringify({
          walletAddress: wallet,
          nombre: planNombre.trim(),
          fecha_inicio: planInicio,
          pais: 'SL',
          moneda_principal: planMoneda,
        }),
      })
      if (reply?.plan) {
        await savePlan(reply.plan)
        setPlans((current) => [reply.plan, ...current])
        setPlanId(reply.plan.id)
        setShowNewProject(false)
        setPlanNombre('')
        setMessage(t('saved'))
      }
    } finally {
      setBusy(false)
    }
  }, [planInicio, planMoneda, planNombre, t, wallet])

  const attachReceipt = useCallback(async (file: File) => {
    if (planId === null) return
    const form = new FormData()
    form.set('file', file)
    form.set('scope', 'diligent')
    form.set('scope_id', String(planId))
    form.set('walletAddress', wallet)
    try {
      const response = await fetch('/api/anexos', { method: 'POST', body: form })
      const body = await response.json().catch(() => null)
      if (!response.ok) {
        setMessage(body?.error ?? 'The receipt could not be uploaded.')
        return
      }
      setReceiptId(Number(body?.anexo?.id ?? 0) || null)
      setReceiptName(file.name)
      if (body?.quota?.warning) setMessage(`${t('receiptAttached')} · ${body.quota.percent}%`)
    } catch {
      setMessage('The receipt could not be uploaded.')
    }
  }, [planId, t, wallet])

  const exportAs = useCallback(async (format: 'csv' | 'json' | 'zip') => {
    if (planId === null) return
    try {
      const response = await fetch('/api/diligent/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ walletAddress: wallet, plan_id: planId, format }),
      })
      if (!response.ok) {
        setMessage('The export could not be generated.')
        return
      }
      let blob: Blob
      let filename = `diligent-${planId}.${format}`
      if (format === 'zip') {
        blob = await response.blob()
      } else {
        const body = await response.json()
        blob = new Blob([body.content], { type: format === 'csv' ? 'text/csv' : 'application/json' })
        filename = body.filename ?? filename
      }
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      anchor.click()
      URL.revokeObjectURL(url)
    } catch {
      setMessage('The export could not be generated.')
    }
  }, [planId, wallet])

  const record = useCallback(async () => {
    if (planId === null || !cash || categoryId === null) return
    // R-#309: en un proyecto con marco lógico, el egreso se imputa a una actividad.
    if (jrsFrame && kind === 'expense' && !jrsActividad) {
      setMessage(t('jrsActivityRequired'))
      return
    }
    const built = buildSimpleTransaction({
      planId,
      kind,
      amount,
      currency: cash.moneda,
      accountId: categoryId,
      cashAccountId: cash.id,
      fecha,
      descripcion: descripcion.trim() || null,
      transactionId: newTransactionId(),
      source: isOffline ? 'offline' : 'online',
      receiptId,
      metadata: jrsFrame
        ? {
            jrs: {
              actividad: jrsActividad,
              resultado: jrsOptions.find((option) => option.value === jrsActividad)?.resultado,
              version_marco: jrsVersion?.version,
              responsable: jrsResponsable || null,
            },
          }
        : undefined,
    })
    if (!built.ok) {
      setMessage(built.message)
      return
    }
    await addLocalTransaction(built.transaction)
    await queueDiligentTransaction(wallet, built.transaction)
    setAmount('')
    setReceiptId(null)
    setReceiptName(null)
    setDescripcion('')
    setJrsActividad('')
    setJrsResponsable('')
    await refreshAfterWrite()
    setMessage(isOffline ? t('savedOffline') : t('saved'))
  }, [amount, cash, categoryId, descripcion, fecha, isOffline, jrsActividad, jrsFrame, jrsOptions, jrsResponsable, jrsVersion, kind, planId, receiptId, refreshAfterWrite, t])

  const addAccount = useCallback(async () => {
    if (planId === null || !accountCode.trim() || !accountName.trim()) return
    setBusy(true)
    try {
      await api(`/api/diligent/accounts`, wallet, {
        method: 'POST',
        body: JSON.stringify({
          walletAddress: wallet,
          plan_id: planId,
          codigo: accountCode.trim(),
          nombre: accountName.trim(),
          tipo: accountType,
          moneda: cash?.moneda ?? 'SLE',
        }),
      })
      setAccountCode('')
      setAccountName('')
      await loadProject(planId)
    } finally {
      setBusy(false)
    }
  }, [accountCode, accountName, accountType, cash?.moneda, loadProject, planId, wallet])

  const toggleAccount = useCallback(async (account: StoredAccount) => {
    await api(`/api/diligent/accounts/${account.id}`, wallet, {
      method: 'PATCH',
      body: JSON.stringify({ walletAddress: wallet, is_active: !account.is_active }),
    })
    if (planId !== null) await loadProject(planId)
  }, [loadProject, planId, wallet])

  const createBudget = useCallback(async () => {
    if (planId === null || !budgetName.trim()) return
    setBusy(true)
    try {
      await api('/api/diligent/budgets', wallet, {
        method: 'POST',
        body: JSON.stringify({
          walletAddress: wallet,
          plan_id: planId,
          nombre: budgetName.trim(),
          periodo: 'mensual',
          fecha_inicio: budgetFrom,
          fecha_fin: budgetTo,
          moneda: cash?.moneda ?? 'SLE',
        }),
      })
      setBudgetName('')
      if (planId !== null) await loadProject(planId)
    } finally {
      setBusy(false)
    }
  }, [budgetFrom, budgetName, budgetTo, cash?.moneda, loadProject, planId, wallet])

  const loadComparison = useCallback(async (budgetId: number) => {
    if (planId === null) return
    const reply = await api<{
      lines: Array<{
        id: number
        codigo: string
        nombre: string
        currency: string
        budgeted: number
        actual: number
        difference: number
      }>
    }>(`/api/diligent/budget-vs-real?plan_id=${planId}&budget_id=${budgetId}&walletAddress=${encodeURIComponent(wallet)}`, wallet)
    if (reply?.lines) setComparison({ budgetId, lines: reply.lines })
  }, [planId, wallet])

  const totals = useMemo(() => {
    if (!isOffline && serverTotals) {
      return { source: t('totals'), rows: serverTotals }
    }
    const usable = [
      ...cached,
      ...local.filter((transaction) => transaction.state !== 'rejected'),
    ]
    return { source: t('totalsOffline'), rows: summarizeTransactions(usable, accounts).currencies }
  }, [accounts, cached, isOffline, local, serverTotals, t])

  const pendingCount = local.filter((transaction) => transaction.state === 'pending').length
  const rejected = local.filter((transaction) => transaction.state === 'rejected')
  const recent = useMemo(() => {
    const merged: Array<StoredTransaction & { state?: string }> = [
      ...local,
      ...cached.filter((transaction) => !local.some((item) => item.transaction_id === transaction.transaction_id)),
    ]
    return merged
      .sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0))
      .slice(0, 12)
  }, [cached, local])

  return (
    <div className="space-y-6 text-left">
      <h1 className="text-2xl font-bold">{t('title')}</h1>

      {isOffline && (
        <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">{t('offline')}</p>
      )}
      {message && (
        <p className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm" role="status">
          {message}
        </p>
      )}

      <section className="rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm font-medium" htmlFor="diligent-plan">
            {t('project')}
          </label>
          <select
            id="diligent-plan"
            className="rounded border px-2 py-1 text-base"
            value={planId ?? ''}
            onChange={(event) => setPlanId(Number(event.target.value))}
          >
            {plans.length === 0 && <option value="">—</option>}
            {plans.map((plan) => (
              <option key={plan.id} value={plan.id}>{plan.nombre}</option>
            ))}
          </select>
          <Button variant="outline" size="sm" onClick={() => setShowNewProject((open) => !open)}>
            {t('newProject')}
          </Button>
        </div>

        {showNewProject && (
          <div className="mt-4 flex flex-wrap items-end gap-2">
            <Input
              aria-label={t('projectName')}
              placeholder={t('projectName')}
              value={planNombre}
              onChange={(event) => setPlanNombre(event.target.value)}
            />
            <Input
              aria-label={t('start')}
              type="date"
              value={planInicio}
              onChange={(event) => setPlanInicio(event.target.value)}
            />
            <select
              aria-label={t('currency')}
              className="rounded border px-2 py-1 text-base"
              value={planMoneda}
              onChange={(event) => setPlanMoneda(event.target.value as Moneda)}
            >
              {MONEDAS.map((moneda) => (
                <option key={moneda} value={moneda}>{moneda}</option>
              ))}
            </select>
            <Button size="sm" onClick={() => void createProject()} disabled={busy}>
              {t('create')}
            </Button>
          </div>
        )}

        {(() => {
          const view = plansView({ loading: plansLoading, error: plansError, count: plans.length })
          if (view === 'loading' && plans.length === 0) {
            return <p className="mt-3 text-sm text-muted-foreground">{t('loadingProjects')}</p>
          }
          if (view === 'error' && plans.length === 0) {
            return (
              <div className="mt-3 text-sm">
                <p className="text-red-700">{t(plansErrorMessage(plansError))}</p>
                <button
                  type="button"
                  className="mt-1 text-xs underline"
                  onClick={() => setPlansNonce((value) => value + 1)}
                >
                  {t('retry')}
                </button>
              </div>
            )
          }
          if (view === 'empty') {
            return <p className="mt-3 text-sm text-muted-foreground">{t('noProjects')}</p>
          }
          return null
        })()}
      </section>

      {planId !== null && (
        <>
          <section className="flex flex-wrap gap-2" aria-label={t('summary')}>
            <Button variant="outline" size="sm" onClick={() => void exportAs('csv')}>{t('exportCsv')}</Button>
            <Button variant="outline" size="sm" onClick={() => void exportAs('json')}>{t('exportJson')}</Button>
            <Button variant="outline" size="sm" onClick={() => void exportAs('zip')}>{t('exportZip')}</Button>
          </section>

          <section className="rounded-xl border bg-card p-4" aria-label={t('summary')}>
            <h2 className="mb-1 text-lg font-semibold">{t('summary')}</h2>
            <p className="mb-3 text-xs text-muted-foreground">{totals.source}</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {totals.rows.map((row) => (
                <div key={row.currency} className="rounded-md border bg-muted/30 p-3">
                  <div className="text-xs uppercase tracking-wider text-muted-foreground">{row.currency}</div>
                  <div className="text-sm">{t('incomes')}: <span className="font-semibold">{row.income.toFixed(2)}</span></div>
                  <div className="text-sm">{t('expenses')}: <span className="font-semibold">{row.expenses.toFixed(2)}</span></div>
                  <div className="text-base">{t('result')}: <span className="font-bold">{row.result.toFixed(2)}</span></div>
                </div>
              ))}
            </div>
            {pendingCount > 0 && (
              <p className="mt-2 text-xs text-amber-700">{t('pending')}: {pendingCount}</p>
            )}
          </section>

          {jrsFrame && (
            <JrsView
              frame={jrsFrame}
              transactions={reportEntries}
              rubroBudgetTotal={jrsReferenceTotal}
              report={jrsServerReport}
              lang={lang}
            />
          )}

          <section className="rounded-xl border bg-card p-4">
            <div className="mb-3 flex flex-wrap gap-2">
              <Button
                variant={kind === 'income' ? 'default' : 'outline'}
                onClick={() => setKind('income')}
              >
                {t('income')}
              </Button>
              <Button
                variant={kind === 'expense' ? 'default' : 'outline'}
                onClick={() => setKind('expense')}
              >
                {t('expense')}
              </Button>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <Input
                aria-label={t('amount')}
                inputMode="decimal"
                placeholder={t('amount')}
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                className="w-32 text-base"
              />
              <select
                aria-label={t('category')}
                className="rounded border px-2 py-1 text-base"
                value={categoryId ?? ''}
                onChange={(event) => setCategoryId(Number(event.target.value))}
              >
                {categories.map((account) => (
                  <option key={account.id} value={account.id}>{account.nombre}</option>
                ))}
              </select>
              {jrsFrame && (
                <select
                  aria-label={t('jrsActivity')}
                  className="max-w-[16rem] rounded border px-2 py-1 text-base"
                  value={jrsActividad}
                  onChange={(event) => setJrsActividad(event.target.value)}
                >
                  <option value="">{kind === 'expense' ? t('jrsActivity') : `${t('jrsActivity')} (—)`}</option>
                  {jrsOptions.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              )}
              {jrsFrame && jrsFrame.equipo.length > 0 && (
                <select
                  aria-label={t('jrsResponsable')}
                  className="max-w-[14rem] rounded border px-2 py-1 text-base"
                  value={jrsResponsable}
                  onChange={(event) => setJrsResponsable(event.target.value)}
                >
                  <option value="">{t('jrsResponsable')}</option>
                  {jrsFrame.equipo.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.nombre ? `${member.nombre} (${member.id})` : member.id}
                    </option>
                  ))}
                </select>
              )}
              <Input
                aria-label={t('date')}
                type="date"
                value={fecha}
                onChange={(event) => setFecha(event.target.value)}
              />
              <Input
                aria-label={t('description')}
                placeholder={t('description')}
                value={descripcion}
                onChange={(event) => setDescripcion(event.target.value)}
              />
              <label className="text-xs underline">
                {receiptName ? t('receiptAttached') : t('receipt')}
                <input
                  type="file"
                  className="hidden"
                  accept="image/*,application/pdf"
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    if (file) void attachReceipt(file)
                  }}
                />
              </label>
              {receiptName && (
                <button
                  type="button"
                  className="text-xs underline"
                  onClick={() => { setReceiptId(null); setReceiptName(null) }}
                >
                  {t('receiptRemove')}
                </button>
              )}
              <Button onClick={() => void record()} disabled={!cash || categoryId === null}>
                {t('save')}
              </Button>
            </div>
          </section>

          {rejected.length > 0 && (
            <section className="rounded-xl border border-red-200 bg-red-50 p-4">
              <h2 className="mb-2 text-base font-semibold">{t('rejected')}</h2>
              <ul className="space-y-2">
                {rejected.map((transaction) => (
                  <li key={transaction.transaction_id} className="text-sm">
                    <span className="font-medium">{transaction.fecha} · {transaction.entries[0]?.amount}</span>
                    <span className="block text-xs text-red-700">
                      {transaction.rejection?.message ?? transaction.rejection?.code}
                    </span>
                    <span className="mt-1 flex gap-3">
                      <button
                        type="button"
                        className="text-xs underline"
                        onClick={() => {
                          setKind(transaction.tipo === 'income' ? 'income' : 'expense')
                          setAmount(String(Math.abs(Number(transaction.entries[0]?.amount ?? 0))))
                          setFecha(transaction.fecha)
                          setDescripcion(transaction.descripcion ?? '')
                        }}
                      >
                        {t('reuse')}
                      </button>
                      <button
                        type="button"
                        className="text-xs underline"
                        onClick={() => {
                          void removeLocalTransaction(transaction.transaction_id)
                            .then(loadLocal)
                        }}
                      >
                        {t('discard')}
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="rounded-xl border bg-card p-4">
            <h2 className="mb-2 text-base font-semibold">{t('recent')}</h2>
            <ul className="divide-y text-sm">
              {recent.map((transaction) => (
                <li key={transaction.transaction_id} className="flex items-center justify-between gap-2 py-2">
                  <span>
                    {transaction.fecha} · {transaction.descripcion || transaction.tipo}
                  </span>
                  <span className="font-mono">
                    {transaction.entries?.[0]?.amount} {transaction.entries?.[0]?.currency}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className="rounded-xl border bg-card p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">{t('accounts')}</h2>
              <Button variant="outline" size="sm" onClick={() => setShowAccounts((open) => !open)}>
                {t('addAccount')}
              </Button>
            </div>
            {showAccounts && (
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <Input
                  aria-label={t('code')}
                  placeholder={t('code')}
                  value={accountCode}
                  onChange={(event) => setAccountCode(event.target.value)}
                />
                <Input
                  aria-label={t('name')}
                  placeholder={t('name')}
                  value={accountName}
                  onChange={(event) => setAccountName(event.target.value)}
                />
                <select
                  aria-label={t('type')}
                  className="rounded border px-2 py-1 text-base"
                  value={accountType}
                  onChange={(event) => setAccountType(event.target.value as 'revenue' | 'expense')}
                >
                  <option value="revenue">{t('revenue')}</option>
                  <option value="expense">{t('accountExpense')}</option>
                </select>
                <Button size="sm" onClick={() => void addAccount()} disabled={busy}>
                  {t('addAccount')}
                </Button>
              </div>
            )}
            <ul className="mt-3 divide-y text-sm">
              {accounts.map((account) => (
                <li key={account.id} className="flex items-center justify-between gap-2 py-2">
                  <span>
                    <span className="font-mono text-xs">{account.codigo}</span> · {account.nombre}
                    {!account.is_active && <span className="ml-2 text-xs text-muted-foreground">({t('deactivate')})</span>}
                  </span>
                  <button
                    type="button"
                    className="text-xs underline"
                    onClick={() => void toggleAccount(account)}
                  >
                    {account.is_active ? t('deactivate') : t('activate')}
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <section className="rounded-xl border bg-card p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">{t('budgets')}</h2>
              <Button variant="outline" size="sm" onClick={() => setShowBudgets((open) => !open)}>
                {t('addBudget')}
              </Button>
            </div>
            {showBudgets && (
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <Input
                  aria-label={t('budgetName')}
                  placeholder={t('budgetName')}
                  value={budgetName}
                  onChange={(event) => setBudgetName(event.target.value)}
                />
                <Input aria-label={t('from')} type="date" value={budgetFrom} onChange={(event) => setBudgetFrom(event.target.value)} />
                <Input aria-label={t('to')} type="date" value={budgetTo} onChange={(event) => setBudgetTo(event.target.value)} />
                <Button size="sm" onClick={() => void createBudget()} disabled={busy}>
                  {t('create')}
                </Button>
              </div>
            )}
            <ul className="mt-3 divide-y text-sm">
              {budgets.map((budget) => (
                <li key={budget.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    {budget.nombre} · {budget.fecha_inicio} → {budget.fecha_fin} ({budget.moneda})
                  </span>
                  <button
                    type="button"
                    className="text-xs underline"
                    onClick={() => void loadComparison(budget.id)}
                  >
                    {t('compare')}
                  </button>
                </li>
              ))}
            </ul>
            {comparison && (
              <table className="mt-3 w-full text-left text-xs">
                <thead>
                  <tr className="text-muted-foreground">
                    <th className="py-1">{t('accounts')}</th>
                    <th className="py-1">{t('budgeted')}</th>
                    <th className="py-1">{t('actual')}</th>
                    <th className="py-1">{t('difference')}</th>
                  </tr>
                </thead>
                <tbody>
                  {comparison.lines.map((line) => (
                    <tr key={line.id} className="border-t">
                      <td className="py-1">{line.nombre}</td>
                      <td className="py-1 font-mono">{line.budgeted.toFixed(2)} {line.currency}</td>
                      <td className="py-1 font-mono">{line.actual.toFixed(2)}</td>
                      <td className="py-1 font-mono">{line.difference.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </div>
  )
}

export default DiligentRecords
