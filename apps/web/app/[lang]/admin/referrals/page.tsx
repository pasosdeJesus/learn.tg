'use client'

import { use, useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useAuthAddress } from '@/lib/hooks/useAuthAddress'
import { createComponentT } from '@/lib/hooks/useTranslation'
import { adminFetch } from '@/lib/admin-fetch'
import {
  CATEGORY_LABELS,
  ReferralGraph,
  STAGE_LABELS,
  type GraphNodeLike,
  type ReferralGraphLike,
} from '@/components/ReferralGraph'

type PageProps = { params: Promise<{ lang: string }> }
const VERIFIER_WALLETS = (process.env.NEXT_PUBLIC_VERIFIER_WALLET || '')
  .split(',')
  .map(w => w.trim().toLowerCase())
  .filter(Boolean)

export default function AdminReferralsPage({ params }: PageProps) {
  const { lang } = use(params)
  const { address } = useAuthAddress()
  const t = createComponentT(lang, {
    en: {
      title: 'Referral graph', accessDenied: 'Access denied. Verifier wallet required.',
      userId: 'User id', rootId: 'Root id', search: 'Search by username or name',
      filter: 'Filter', clear: 'Clear', loading: 'Loading...', noData: 'No users in the graph.',
      graphError: 'Could not load the graph.', labels: 'Labels', relationship: 'Relationship',
      stage: 'Stage', notes: 'Notes', viewUser: 'View in users', back: 'Back to dashboard',
      owner: 'Owner', noLabels: 'No labels', contact: 'Added person', user: 'User',
    },
    es: {
      title: 'Grafo de referidos', accessDenied: 'Acceso denegado. Se requiere billetera verificadora.',
      userId: 'Id de usuario', rootId: 'Id de raíz', search: 'Buscar por usuario o nombre',
      filter: 'Filtrar', clear: 'Limpiar', loading: 'Cargando...', noData: 'No hay usuarios en el grafo.',
      graphError: 'No se pudo cargar el grafo.', labels: 'Etiquetas', relationship: 'Relación',
      stage: 'Etapa', notes: 'Notas', viewUser: 'Ver en usuarios', back: 'Volver al panel',
      owner: 'Dueño', noLabels: 'Sin etiquetas', contact: 'Persona agregada', user: 'Usuario',
    },
  })

  const [graph, setGraph] = useState<ReferralGraphLike | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<GraphNodeLike | null>(null)
  const [userId, setUserId] = useState('')
  const [rootId, setRootId] = useState('')
  const [search, setSearch] = useState('')
  const [filtersReady, setFiltersReady] = useState(false)

  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    setUserId(q.get('usuario_id') || '')
    setRootId(q.get('root_id') || '')
    setSearch(q.get('search') || '')
    setFiltersReady(true)
  }, [])

  const load = useCallback(async () => {
    if (!filtersReady) return
    setLoading(true)
    setError('')
    try {
      const params = new URLSearchParams()
      if (userId) params.set('usuario_id', userId)
      if (rootId) params.set('root_id', rootId)
      if (search) params.set('search', search)
      const qs = params.toString()
      const data = await adminFetch<ReferralGraphLike>(`/api/admin/referrals/graph${qs ? `?${qs}` : ''}`)
      setGraph(data)
      setSelected(null)
      setLoading(false)
    } catch (e: any) {
      setError(e?.message || t('graphError'))
      setLoading(false)
    }
  }, [filtersReady, userId, rootId, search])

  useEffect(() => { load() }, [load])

  const isVerifier = address && VERIFIER_WALLETS.includes(address.toLowerCase())
  if (!isVerifier) {
    return <div className="max-w-4xl mx-auto p-6"><p className="text-red-600">{t('accessDenied')}</p></div>
  }

  const graphData = graph || { nodes: [], edges: [] }
  const selectedLabels = selected?.labels || []

  return (
    <div className="max-w-7xl mx-auto p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h1 className="text-2xl font-bold">{t('title')}</h1>
        <Link href={`/${lang}/admin`} className="text-sm text-blue-600 hover:underline">← {t('back')}</Link>
      </div>

      <div className="mb-4 flex flex-wrap gap-3 items-end">
        <label className="text-xs text-gray-600">
          <span className="block mb-1">{t('userId')}</span>
          <input
            data-testid="admin-referral-filter-user"
            type="text"
            value={userId}
            onChange={e => setUserId(e.target.value)}
            className="border rounded px-2 py-1 text-sm w-28"
          />
        </label>
        <label className="text-xs text-gray-600">
          <span className="block mb-1">{t('rootId')}</span>
          <input
            type="text"
            value={rootId}
            onChange={e => setRootId(e.target.value)}
            className="border rounded px-2 py-1 text-sm w-28"
          />
        </label>
        <label className="text-xs text-gray-600">
          <span className="block mb-1">{t('search')}</span>
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="border rounded px-2 py-1 text-sm w-56"
          />
        </label>
        <button
          type="button"
          onClick={load}
          className="text-xs bg-blue-600 text-white px-3 py-1.5 rounded"
        >
          {t('filter')}
        </button>
        <button
          type="button"
          onClick={() => { setUserId(''); setRootId(''); setSearch('') }}
          className="text-xs border px-3 py-1.5 rounded"
        >
          {t('clear')}
        </button>
      </div>

      {error && <p className="mb-3 text-sm text-red-600" role="alert">{error}</p>}

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        <div className="lg:col-span-3">
          {loading ? <p className="text-sm text-gray-500">{t('loading')}</p> : (
            graphData.nodes.length === 0 ? <p className="text-sm text-gray-500">{t('noData')}</p> : (
              <ReferralGraph
                data={graphData}
                lang={lang}
                readOnly
                selectedId={selected?.id || null}
                onNodeClick={setSelected}
                testId="admin-referral-graph"
                nodeTestId="admin-referral-node"
              />
            )
          )}
        </div>
        <aside className="border rounded-lg p-4 h-fit">
          {selected ? (
            <div className="space-y-2 text-sm">
              <div className="font-semibold">{selected.label}</div>
              <div className="text-xs text-gray-500">
                {selected.kind === 'user' ? t('user') : t('contact')}
                {selected.usuario_id ? ` #${selected.usuario_id}` : ''}
                {selected.owner_usuario_id ? ` · ${t('owner')} #${selected.owner_usuario_id}` : ''}
              </div>
              {selected.kind === 'contact' && (
                <div className="text-xs text-gray-600">
                  <div>{t('relationship')}: {selected.categoria ? CATEGORY_LABELS[selected.categoria]?.[lang === 'es' ? 'es' : 'en'] : '—'}</div>
                  <div>{t('stage')}: {selected.etapa ? STAGE_LABELS[selected.etapa]?.[lang === 'es' ? 'es' : 'en'] : '—'}</div>
                  {selected.notas && <div>{t('notes')}: {selected.notas}</div>}
                </div>
              )}
              <div>
                <div className="text-xs font-medium text-gray-600">{t('labels')}</div>
                {selectedLabels.length === 0 ? (
                  <p className="text-xs text-gray-500">{t('noLabels')}</p>
                ) : (
                  <ul className="space-y-1 text-xs">
                    {selectedLabels.map((l, i) => (
                      <li key={i}>
                        {l.owner_usuario_id ? `[#${l.owner_usuario_id}] ` : ''}
                        {l.etapa ? STAGE_LABELS[l.etapa]?.[lang === 'es' ? 'es' : 'en'] : ''}
                        {l.etapa && l.categoria ? ' · ' : ''}
                        {l.categoria ? CATEGORY_LABELS[l.categoria]?.[lang === 'es' ? 'es' : 'en'] : ''}
                        {l.notas ? ` — ${l.notas}` : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {selected.usuario_id && (
                <Link
                  href={`/${lang}/admin/users?search=${encodeURIComponent(selected.label)}`}
                  className="inline-block text-xs text-blue-600 hover:underline"
                >
                  {t('viewUser')} →
                </Link>
              )}
            </div>
          ) : (
            <p className="text-xs text-gray-500">
              {lang === 'es' ? 'Pulsa un nodo para ver sus datos.' : 'Click a node to see its details.'}
            </p>
          )}
        </aside>
      </div>
    </div>
  )
}
