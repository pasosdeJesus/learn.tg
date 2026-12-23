'use client'

import { use, useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import Link from 'next/link'
import { useAuthAddress } from '@/lib/hooks/useAuthAddress'
import { createComponentT } from '@/lib/hooks/useTranslation'
import { adminFetch } from '@/lib/admin-fetch'
import {
  countryDisplayName,
  religionDisplayName,
  sortByDisplayName,
  type CountryOption,
  type ReligionOption,
} from '@/lib/geo-labels'
import {
  ReferralGraph,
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
      addRelation: 'Add referral relationship', referrerNode: 'Refers', referredNode: 'Referred user',
      addRelationSubmit: 'Add relationship', relationAdded: 'Referral relationship saved.',
      relationUnchanged: 'That referral relationship already existed.',
      needBoth: 'Choose two different users.',
      profileScore: 'Profile score', verified: 'Verified', unverified: 'Unverified',
      editUser: 'Edit user',
      name: 'Name', whatsapp: 'WhatsApp', religion: 'Religion',
      countryFilter: 'Country', religionFilter: 'Religion',
      allCountries: 'All countries', allReligions: 'All religions',
    },
    es: {
      title: 'Grafo de referidos', accessDenied: 'Acceso denegado. Se requiere billetera verificadora.',
      userId: 'Id de usuario', rootId: 'Id de raíz', search: 'Buscar por usuario o nombre',
      filter: 'Filtrar', clear: 'Limpiar', loading: 'Cargando...', noData: 'No hay usuarios en el grafo.',
      graphError: 'No se pudo cargar el grafo.', labels: 'Etiquetas', relationship: 'Relación',
      stage: 'Etapa', notes: 'Notas', viewUser: 'Ver en usuarios', back: 'Volver al panel',
      owner: 'Dueño', noLabels: 'Sin etiquetas', contact: 'Persona agregada', user: 'Usuario',
      addRelation: 'Agregar relación de referido', referrerNode: 'Refiere a', referredNode: 'Referido',
      addRelationSubmit: 'Agregar relación', relationAdded: 'Relación de referido guardada.',
      relationUnchanged: 'Esa relación de referido ya existía.',
      needBoth: 'Elige dos usuarios distintos.',
      profileScore: 'Puntaje de perfil', verified: 'Verificado', unverified: 'No verificado',
      editUser: 'Editar usuario',
      name: 'Nombre', whatsapp: 'WhatsApp', religion: 'Religión',
      countryFilter: 'País', religionFilter: 'Religión',
      allCountries: 'Todos los países', allReligions: 'Todas las religiones',
    },
  })

  const [graph, setGraph] = useState<ReferralGraphLike | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<GraphNodeLike | null>(null)
  const [userId, setUserId] = useState('')
  const [rootId, setRootId] = useState('')
  const [search, setSearch] = useState('')
  const [paisId, setPaisId] = useState('')
  const [religionId, setReligionId] = useState('')
  const [countries, setCountries] = useState<CountryOption[]>([])
  const [religions, setReligions] = useState<ReligionOption[]>([])
  const [filtersReady, setFiltersReady] = useState(false)
  const [addReferrerId, setAddReferrerId] = useState('')
  const [addReferredId, setAddReferredId] = useState('')
  const [savingRelation, setSavingRelation] = useState(false)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    setUserId(q.get('usuario_id') || '')
    setRootId(q.get('root_id') || '')
    setSearch(q.get('search') || '')
    setPaisId(q.get('pais_id') || '')
    setReligionId(q.get('religion_id') || '')
    setFiltersReady(true)
  }, [])

  useEffect(() => {
    let cancelled = false
    fetch('/api/countries')
      .then(r => r.json())
      .then(d => {
        if (!cancelled) {
          const rows = Array.isArray(d) ? d as CountryOption[] : []
          setCountries(sortByDisplayName(rows, c => countryDisplayName(c, lang), lang))
        }
      })
      .catch(() => {})
    fetch('/api/religions')
      .then(r => r.json())
      .then(d => {
        if (!cancelled) {
          const rows = Array.isArray(d) ? d as ReligionOption[] : []
          setReligions(sortByDisplayName(rows, r => religionDisplayName(r, lang), lang))
        }
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [lang])

  const load = useCallback(async () => {
    if (!filtersReady) return
    setLoading(true)
    setError('')
    try {
      const params = new URLSearchParams()
      if (userId) params.set('usuario_id', userId)
      if (rootId) params.set('root_id', rootId)
      if (search) params.set('search', search)
      if (paisId) params.set('pais_id', paisId)
      if (religionId) params.set('religion_id', religionId)
      const qs = params.toString()
      const data = await adminFetch<ReferralGraphLike>(`/api/admin/referrals/graph${qs ? `?${qs}` : ''}`)
      setGraph(data)
      setSelected(null)
      setLoading(false)
    } catch (e: any) {
      setError(e?.message || t('graphError'))
      setLoading(false)
    }
  }, [filtersReady, userId, rootId, search, paisId, religionId])

  useEffect(() => { load() }, [load])

  const saveRelationship = async (referrerId: number, referredId: number) => {
    setError('')
    setNotice('')
    if (!Number.isInteger(referrerId) || !Number.isInteger(referredId) || referrerId <= 0 || referredId <= 0 || referrerId === referredId) {
      setError(t('needBoth'))
      return false
    }
    setSavingRelation(true)
    try {
      const res = await adminFetch<{ changed?: boolean }>('/api/admin/referrals/relationship', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ referrer_id: referrerId, referred_id: referredId }),
      })
      setNotice(res.changed === false ? t('relationUnchanged') : t('relationAdded'))
      await load()
      return true
    } catch (err: any) {
      setError(err?.message || String(err))
      return false
    } finally {
      setSavingRelation(false)
    }
  }

  const addRelationship = async (e: FormEvent) => {
    e.preventDefault()
    await saveRelationship(Number(addReferrerId), Number(addReferredId))
  }

  const connectNodes = async (from: GraphNodeLike, to: GraphNodeLike) => {
    if (!from.usuario_id || !to.usuario_id) return
    await saveRelationship(Number(from.usuario_id), Number(to.usuario_id))
  }

  const isVerifier = address && VERIFIER_WALLETS.includes(address.toLowerCase())
  if (!isVerifier) {
    return <div className="max-w-4xl mx-auto p-6"><p className="text-red-600">{t('accessDenied')}</p></div>
  }

  const graphData = graph || { nodes: [], edges: [] }
  const userNodes = graphData.nodes
    .filter(n => n.kind === 'user' && n.usuario_id)
    .slice()
    .sort((a, b) => a.label.localeCompare(b.label))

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
        <label className="text-xs text-gray-600">
          <span className="block mb-1">{t('countryFilter')}</span>
          <select
            data-testid="admin-referral-filter-country"
            value={paisId}
            onChange={e => setPaisId(e.target.value)}
            className="border rounded px-2 py-1 text-sm text-gray-900 bg-white min-w-[10rem]"
          >
            <option value="">{t('allCountries')}</option>
            {countries.map(c => (
              <option key={c.id} value={String(c.id)}>
                {countryDisplayName(c, lang)}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-gray-600">
          <span className="block mb-1">{t('religionFilter')}</span>
          <select
            data-testid="admin-referral-filter-religion"
            value={religionId}
            onChange={e => setReligionId(e.target.value)}
            className="border rounded px-2 py-1 text-sm text-gray-900 bg-white min-w-[10rem]"
          >
            <option value="">{t('allReligions')}</option>
            {religions.map(r => (
              <option key={r.id} value={String(r.id)}>
                {religionDisplayName(r, lang)}
              </option>
            ))}
          </select>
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
          onClick={() => { setUserId(''); setRootId(''); setSearch(''); setPaisId(''); setReligionId('') }}
          className="text-xs border px-3 py-1.5 rounded"
        >
          {t('clear')}
        </button>
      </div>

      {error && <p className="mb-3 text-sm text-red-600" role="alert">{error}</p>}
      {notice && <p className="mb-3 text-sm text-green-700" data-testid="admin-referral-notice">{notice}</p>}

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
                onConnect={connectNodes}
                colorBy="verified"
                testId="admin-referral-graph"
                nodeTestId="admin-referral-node"
              />
            )
          )}
        </div>
        <aside className="border rounded-lg p-4 h-fit space-y-4">
          <section data-testid="admin-referral-add" className="space-y-2">
            <h2 className="text-sm font-semibold">{t('addRelation')}</h2>
            <form onSubmit={addRelationship} className="space-y-2 text-sm">
              <label className="block text-xs text-gray-600">
                <span className="block mb-1">{t('referrerNode')}</span>
                <select
                  data-testid="admin-referral-add-referrer"
                  value={addReferrerId}
                  onChange={e => setAddReferrerId(e.target.value)}
                  className="border rounded px-2 py-1 w-full bg-white"
                >
                  <option value="">—</option>
                  {userNodes.map(n => (
                    <option key={n.id} value={String(n.usuario_id)}>
                      {n.label} (#{n.usuario_id})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs text-gray-600">
                <span className="block mb-1">{t('referredNode')}</span>
                <select
                  data-testid="admin-referral-add-referred"
                  value={addReferredId}
                  onChange={e => setAddReferredId(e.target.value)}
                  className="border rounded px-2 py-1 w-full bg-white"
                >
                  <option value="">—</option>
                  {userNodes.map(n => (
                    <option key={n.id} value={String(n.usuario_id)}>
                      {n.label} (#{n.usuario_id})
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="submit"
                data-testid="admin-referral-add-submit"
                disabled={savingRelation}
                className="text-xs bg-blue-600 text-white px-3 py-1.5 rounded disabled:opacity-40"
              >
                {t('addRelationSubmit')}
              </button>
            </form>
          </section>
          <div className="border-t pt-3" data-testid="admin-referral-node-detail">
          {selected ? (
            <div className="space-y-2 text-sm">
              <div className="font-semibold">{selected.label}</div>
              <div className="text-xs text-gray-500">
                {t('user')}
                {selected.usuario_id ? ` #${selected.usuario_id}` : ''}
              </div>
              {selected.kind === 'user' && (
                <>
                  <div className="text-xs text-gray-700" data-testid="admin-referral-node-name">
                    {t('name')}: {selected.nombre || '—'}
                  </div>
                  <div className="text-xs text-gray-700" data-testid="admin-referral-node-whatsapp">
                    {t('whatsapp')}:{' '}
                    {selected.whatsapp ? (
                      <a
                        href={`https://wa.me/${selected.whatsapp.replace(/\D/g, '')}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-green-700 hover:underline"
                      >
                        {selected.whatsapp}
                      </a>
                    ) : '—'}
                  </div>
                  <div className="text-xs text-gray-700" data-testid="admin-referral-node-religion">
                    {t('religion')}:{' '}
                    {(lang === 'en' && selected.religion_name_english)
                      ? selected.religion_name_english
                      : (selected.religion_nombre || '—')}
                  </div>
                </>
              )}
              {(selected.profilescore != null || selected.verified != null) && (
                <div className="text-xs text-gray-600" data-testid="admin-referral-node-verified">
                  {t('profileScore')}: {selected.profilescore ?? '—'} ·{' '}
                  {(selected.verified ?? (Number(selected.profilescore ?? 0) >= 50))
                    ? t('verified')
                    : t('unverified')}
                </div>
              )}
              {selected.usuario_id && (
                <div className="flex flex-wrap gap-3">
                  <Link
                    href={`/${lang}/admin/users?search=${encodeURIComponent(selected.label)}`}
                    className="inline-block text-xs text-blue-600 hover:underline"
                  >
                    {t('viewUser')} →
                  </Link>
                  <Link
                    href={`/${lang}/admin/user/${selected.usuario_id}`}
                    data-testid="admin-referral-node-edit"
                    className="inline-block text-xs text-blue-600 hover:underline"
                  >
                    {t('editUser')} →
                  </Link>
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-gray-500">
              {lang === 'es' ? 'Pulsa un nodo para ver sus datos.' : 'Click a node to see its details.'}
            </p>
          )}
          </div>
        </aside>
      </div>
    </div>
  )
}
