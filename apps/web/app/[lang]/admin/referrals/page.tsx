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
  CATEGORY_LABELS,
  ReferralGraph,
  STAGE_LABELS,
  type GraphNodeLike,
  type ReferralGraphLike,
} from '@/components/ReferralGraph'

type PageProps = { params: Promise<{ lang: string }> }
const STAGES = ['pray', 'care', 'share', 'disciple'] as const
const CATEGORIES = ['family', 'friends', 'work', 'school', 'neighbors'] as const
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
      addRelation: 'Add referral relationship', addRelationship: 'Add relationship',
      relationshipType: 'Relationship type', relationshipReferral: 'Referral',
      relationshipOikos: 'Oikos map',
      referrerNode: 'Refers', referredNode: 'Referred user',
      addRelationSubmit: 'Add relationship', relationAdded: 'Referral relationship saved.',
      relationRemoved: 'Referral relationship removed.', oikosRelationRemoved: 'Oikos relationship removed.',
      remove: 'Remove',
      relationUnchanged: 'That referral relationship already existed.',
      needBoth: 'Choose two different users.',
      profileScore: 'Profile score', verified: 'Verified', unverified: 'Unverified',
      editUser: 'Edit user',
      name: 'Name', whatsapp: 'WhatsApp', religion: 'Religion',
      countryFilter: 'Country', religionFilter: 'Religion',
      allCountries: 'All countries', allReligions: 'All religions',
      globalView: 'Global referral graph', oikosView: 'My Oikos map',
      addOikosRelation: 'Add Oikos relationship', oikosFrom: 'From user', oikosTo: 'To user',
      oikosRelationSubmit: 'Add Oikos relationship', oikosRelationAdded: 'Oikos relationship saved. See My Oikos map.',
      oikosLabelSaved: 'Oikos label saved.', noOikosData: 'Your Oikos map is empty.',
      oikosEmptyHint: 'Associate an existing user to start your Oikos map.',
      category: 'Relationship', alias: 'Alias', selectCategory: 'Select relationship',
      selectStage: 'Select stage', save: 'Save', self: 'Me', referred: 'Referred by me',
      oikos: 'Oikos connection',
      addContact: 'Add contact', addContactSubmit: 'Add contact', cancel: 'Cancel', delete: 'Delete',
      addContactTitle: 'Add person as a contact of',
      addContactSelfHint: 'This person will be added to your Oikos map connected to you.',
      addContactBranchHint: 'This person will be added as a contact of the focused person.',
      contactSaved: 'Contact added.', contactUpdated: 'Contact updated.', contactDeleted: 'Contact removed.',
    },
    es: {
      title: 'Grafo de referidos', accessDenied: 'Acceso denegado. Se requiere billetera verificadora.',
      userId: 'Id de usuario', rootId: 'Id de raíz', search: 'Buscar por usuario o nombre',
      filter: 'Filtrar', clear: 'Limpiar', loading: 'Cargando...', noData: 'No hay usuarios en el grafo.',
      graphError: 'No se pudo cargar el grafo.', labels: 'Etiquetas', relationship: 'Relación',
      stage: 'Etapa', notes: 'Notas', viewUser: 'Ver en usuarios', back: 'Volver al panel',
      owner: 'Dueño', noLabels: 'Sin etiquetas', contact: 'Persona agregada', user: 'Usuario',
      addRelation: 'Agregar relación de referido', addRelationship: 'Agregar relación',
      relationshipType: 'Tipo de relación', relationshipReferral: 'Referido',
      relationshipOikos: 'Mapa Oikos',
      referrerNode: 'Refiere a', referredNode: 'Referido',
      addRelationSubmit: 'Agregar relación', relationAdded: 'Relación de referido guardada.',
      relationRemoved: 'Relación de referido eliminada.', oikosRelationRemoved: 'Relación Oikos eliminada.',
      remove: 'Quitar',
      relationUnchanged: 'Esa relación de referido ya existía.',
      needBoth: 'Elige dos usuarios distintos.',
      profileScore: 'Puntaje de perfil', verified: 'Verificado', unverified: 'No verificado',
      editUser: 'Editar usuario',
      name: 'Nombre', whatsapp: 'WhatsApp', religion: 'Religión',
      countryFilter: 'País', religionFilter: 'Religión',
      allCountries: 'Todos los países', allReligions: 'Todas las religiones',
      globalView: 'Grafo global de referidos', oikosView: 'Mi Mapa Oikos',
      addOikosRelation: 'Agregar relación Oikos', oikosFrom: 'Desde usuario', oikosTo: 'Hacia usuario',
      oikosRelationSubmit: 'Agregar relación Oikos', oikosRelationAdded: 'Relación Oikos guardada. Ver Mi Mapa Oikos.',
      oikosLabelSaved: 'Etiqueta Oikos guardada.', noOikosData: 'Tu Mapa Oikos está vacío.',
      oikosEmptyHint: 'Asocia un usuario existente para empezar tu Mapa Oikos.',
      category: 'Relación', alias: 'Alias', selectCategory: 'Selecciona relación',
      selectStage: 'Selecciona etapa', save: 'Guardar', self: 'Yo', referred: 'Mis referidos',
      oikos: 'Conexión Oikos',
      addContact: 'Agregar contacto', addContactSubmit: 'Agregar contacto', cancel: 'Cancelar', delete: 'Eliminar',
      addContactTitle: 'Agregar persona como contacto de',
      addContactSelfHint: 'Esta persona se agregará a tu Mapa Oikos conectada contigo.',
      addContactBranchHint: 'Esta persona se agregará como contacto de la persona enfocada.',
      contactSaved: 'Contacto agregado.', contactUpdated: 'Contacto actualizado.', contactDeleted: 'Contacto eliminado.',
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
  const [view, setView] = useState<'global' | 'oikos'>('global')
  const [oikosGraph, setOikosGraph] = useState<ReferralGraphLike | null>(null)
  const [oikosLoading, setOikosLoading] = useState(false)
  const [oikosSelected, setOikosSelected] = useState<GraphNodeLike | null>(null)
  const [oikosStage, setOikosStage] = useState('')
  const [oikosCategory, setOikosCategory] = useState('')
  const [oikosAlias, setOikosAlias] = useState('')
  const [oikosNotas, setOikosNotas] = useState('')
  const [oikosFromId, setOikosFromId] = useState('')
  const [oikosToId, setOikosToId] = useState('')
  const [oikosNewStage, setOikosNewStage] = useState('pray')
  const [oikosNewCategory, setOikosNewCategory] = useState('')
  const [oikosNewAlias, setOikosNewAlias] = useState('')
  const [oikosNewNotas, setOikosNewNotas] = useState('')
  const [addRelationType, setAddRelationType] = useState<'referral' | 'oikos'>('referral')
  const [oikosRelationType, setOikosRelationType] = useState<'referral' | 'oikos'>('oikos')
  const [oikosContactModalOpen, setOikosContactModalOpen] = useState(false)
  const [newOikosContactName, setNewOikosContactName] = useState('')
  const [newOikosContactCategory, setNewOikosContactCategory] = useState('friends')
  const [newOikosContactStage, setNewOikosContactStage] = useState('pray')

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

  const loadOikos = useCallback(async () => {
    setOikosLoading(true)
    try {
      const data = await adminFetch<ReferralGraphLike>('/api/admin/referrals/oikos')
      setOikosGraph(data)
      setOikosSelected(prev => {
        const keep = prev ? data.nodes.find(n => n.id === prev.id) : null
        return keep || data.nodes.find(n => n.role === 'self') || data.nodes[0] || null
      })
    } catch (e: any) {
      setError(e?.message || t('graphError'))
    } finally {
      setOikosLoading(false)
    }
  }, [])

  useEffect(() => {
    if (view === 'oikos') void loadOikos()
  }, [view, loadOikos])

  useEffect(() => {
    if (!oikosSelected) {
      setOikosStage('')
      setOikosCategory('')
      setOikosAlias('')
      setOikosNotas('')
      return
    }
    if (oikosSelected.kind === 'contact') {
      setOikosStage(oikosSelected.etapa || '')
      setOikosCategory(oikosSelected.categoria || '')
      setOikosAlias('')
      setOikosNotas(oikosSelected.notas || '')
    } else {
      const label = oikosSelected.labels?.[0]
      setOikosStage(label?.etapa || oikosSelected.etapa || '')
      setOikosCategory(label?.categoria || oikosSelected.categoria || '')
      setOikosAlias(label?.alias || oikosSelected.alias || '')
      setOikosNotas(label?.notas || oikosSelected.notas || '')
    }
  }, [oikosSelected])

  useEffect(() => {
    if (view === 'oikos' && oikosGraph && !oikosFromId) {
      const self = oikosGraph.nodes.find(n => n.role === 'self')
        || oikosGraph.nodes.find(n => n.usuario_id === oikosGraph.self?.id)
      if (self?.usuario_id) setOikosFromId(String(self.usuario_id))
    }
  }, [view, oikosGraph, oikosFromId])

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
    const fromId = Number(addReferrerId)
    const toId = Number(addReferredId)
    if (addRelationType === 'oikos') {
      await saveOikosRelationship(fromId, toId)
    } else {
      await saveRelationship(fromId, toId)
    }
  }

  const connectNodes = async (from: GraphNodeLike, to: GraphNodeLike) => {
    if (!from.usuario_id || !to.usuario_id) return
    await saveRelationship(Number(from.usuario_id), Number(to.usuario_id))
  }

  const saveOikosSelected = async () => {
    if (!oikosSelected) return
    setError('')
    setNotice('')
    setSavingRelation(true)
    try {
      if (oikosSelected.kind === 'contact' && oikosSelected.contact_id) {
        await adminFetch(`/api/admin/referrals/oikos-contact/${oikosSelected.contact_id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            categoria: oikosCategory || null,
            etapa: oikosStage || null,
            notas: oikosNotas.trim() || null,
          }),
        })
        setNotice(t('contactUpdated'))
      } else if (oikosSelected.usuario_id && oikosSelected.role !== 'self') {
        await adminFetch('/api/admin/referrals/oikos-label', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            target_usuario_id: oikosSelected.usuario_id,
            etapa: oikosStage || null,
            categoria: oikosCategory || null,
            alias: oikosAlias.trim() || null,
            notas: oikosNotas.trim() || null,
          }),
        })
        setNotice(t('oikosLabelSaved'))
      } else {
        return
      }
      await loadOikos()
    } catch (err: any) {
      setError(err?.message || String(err))
    } finally {
      setSavingRelation(false)
    }
  }

  const deleteOikosContact = async () => {
    if (oikosSelected?.kind !== 'contact' || !oikosSelected.contact_id) return
    setError('')
    setNotice('')
    setSavingRelation(true)
    try {
      await adminFetch(`/api/admin/referrals/oikos-contact/${oikosSelected.contact_id}`, { method: 'DELETE' })
      setNotice(t('contactDeleted'))
      setOikosSelected(null)
      await loadOikos()
    } catch (err: any) {
      setError(err?.message || String(err))
    } finally {
      setSavingRelation(false)
    }
  }

  const addOikosContact = async (e: FormEvent) => {
    e.preventDefault()
    if (!newOikosContactName.trim()) return
    setError('')
    setNotice('')
    setSavingRelation(true)
    try {
      const payload: Record<string, any> = {
        nombre: newOikosContactName.trim(),
        categoria: newOikosContactCategory,
        etapa: newOikosContactStage,
      }
      if (oikosSelected?.kind === 'contact' && oikosSelected.contact_id) {
        payload.parent_contact_id = oikosSelected.contact_id
      } else if (oikosSelected?.kind === 'user' && oikosSelected.role !== 'self' && oikosSelected.usuario_id) {
        payload.parent_usuario_id = oikosSelected.usuario_id
      }
      await adminFetch('/api/admin/referrals/oikos-contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      setNewOikosContactName('')
      setOikosContactModalOpen(false)
      setNotice(t('contactSaved'))
      await loadOikos()
    } catch (err: any) {
      setError(err?.message || String(err))
    } finally {
      setSavingRelation(false)
    }
  }

  const saveOikosRelationship = async (fromId: number, toId: number) => {
    setError('')
    setNotice('')
    if (!Number.isInteger(fromId) || !Number.isInteger(toId) || fromId <= 0 || toId <= 0 || fromId === toId) {
      setError(t('needBoth'))
      return
    }
    setSavingRelation(true)
    try {
      await adminFetch('/api/admin/referrals/oikos-relationship', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from_usuario_id: fromId,
          to_usuario_id: toId,
          etapa: oikosNewStage,
          categoria: oikosNewCategory || null,
          alias: oikosNewAlias.trim() || null,
          notas: oikosNewNotas.trim() || null,
        }),
      })
      setNotice(t('oikosRelationAdded'))
      setOikosNewAlias('')
      setOikosNewNotas('')
      await loadOikos()
    } catch (err: any) {
      setError(err?.message || String(err))
    } finally {
      setSavingRelation(false)
    }
  }

  const addOikosRelationship = async (e: FormEvent) => {
    e.preventDefault()
    if (oikosRelationType === 'referral') {
      await saveRelationship(Number(oikosFromId), Number(oikosToId))
    } else {
      await saveOikosRelationship(Number(oikosFromId), Number(oikosToId))
    }
  }

  const removeReferralRelationship = async (fromId: string, toId: string) => {
    const referrerId = Number(String(fromId).replace(/^user:/, ''))
    const referredId = Number(String(toId).replace(/^user:/, ''))
    if (!Number.isInteger(referrerId) || !Number.isInteger(referredId) || referrerId <= 0 || referredId <= 0) return
    setError('')
    setNotice('')
    setSavingRelation(true)
    try {
      await adminFetch('/api/admin/referrals/relationship', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ referrer_id: referrerId, referred_id: referredId }),
      })
      setNotice(t('relationRemoved'))
      setSelected(null)
      await load()
    } catch (err: any) {
      setError(err?.message || String(err))
    } finally {
      setSavingRelation(false)
    }
  }

  const removeOikosRelationship = async (id: number) => {
    setError('')
    setNotice('')
    setSavingRelation(true)
    try {
      await adminFetch(`/api/admin/referrals/oikos-relationship/${id}`, { method: 'DELETE' })
      setNotice(t('oikosRelationRemoved'))
      await loadOikos()
    } catch (err: any) {
      setError(err?.message || String(err))
    } finally {
      setSavingRelation(false)
    }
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
  const userOptionsMap = new Map<number, GraphNodeLike>()
  for (const n of [...graphData.nodes, ...(oikosGraph?.nodes || [])]) {
    if (n.kind === 'user' && n.usuario_id) userOptionsMap.set(n.usuario_id, n)
  }
  const userOptions = Array.from(userOptionsMap.values())
    .sort((a, b) => a.label.localeCompare(b.label))
  const labelOf = (nodes: Array<{ id: string; label: string }>, id: string) =>
    nodes.find(n => n.id === id)?.label || id
  const selectedReferralEdges = selected
    ? graphData.edges.filter(e => e.kind === 'referral' && (e.from === selected.id || e.to === selected.id))
    : []
  const selectedOikosEdges = oikosSelected && oikosGraph
    ? oikosGraph.edges.filter(e => e.kind === 'oikos' && (e.from === oikosSelected.id || e.to === oikosSelected.id))
    : []

  return (
    <div className="max-w-7xl mx-auto p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h1 className="text-2xl font-bold">{t('title')}</h1>
        <Link href={`/${lang}/admin`} className="text-sm text-blue-600 hover:underline">← {t('back')}</Link>
      </div>

      <div className="mb-4 flex flex-wrap gap-2" data-testid="admin-referral-view-switch">
        <button
          type="button"
          data-testid="admin-referral-view-global"
          onClick={() => setView('global')}
          className={`text-xs px-3 py-1.5 rounded border ${view === 'global' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-700'}`}
        >
          {t('globalView')}
        </button>
        <button
          type="button"
          data-testid="admin-referral-view-oikos"
          onClick={() => setView('oikos')}
          className={`text-xs px-3 py-1.5 rounded border ${view === 'oikos' ? 'bg-purple-700 text-white border-purple-700' : 'bg-white text-gray-700'}`}
        >
          {t('oikosView')}
        </button>
      </div>

      {view === 'global' && (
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
      )}

      {error && <p className="mb-3 text-sm text-red-600" role="alert">{error}</p>}
      {notice && <p className="mb-3 text-sm text-green-700" data-testid="admin-referral-notice">{notice}</p>}

      {view === 'global' ? (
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
            <h2 className="text-sm font-semibold">{t('addRelationship')}</h2>
            <form onSubmit={addRelationship} className="space-y-2 text-sm">
              <label className="block text-xs text-gray-600">
                <span className="block mb-1">{t('relationshipType')}</span>
                <select
                  data-testid="admin-relationship-type"
                  value={addRelationType}
                  onChange={e => setAddRelationType(e.target.value === 'oikos' ? 'oikos' : 'referral')}
                  className="border rounded px-2 py-1 w-full bg-white"
                >
                  <option value="referral">{t('relationshipReferral')}</option>
                  <option value="oikos">{t('relationshipOikos')}</option>
                </select>
              </label>
              <label className="block text-xs text-gray-600">
                <span className="block mb-1">
                  {addRelationType === 'oikos' ? t('oikosFrom') : t('referrerNode')}
                </span>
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
                <span className="block mb-1">
                  {addRelationType === 'oikos' ? t('oikosTo') : t('referredNode')}
                </span>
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
              {addRelationType === 'oikos' && (
                <>
                  <label className="block text-xs text-gray-600">
                    <span className="block mb-1">{t('stage')}</span>
                    <select
                      data-testid="admin-referral-add-stage"
                      value={oikosNewStage}
                      onChange={e => setOikosNewStage(e.target.value)}
                      className="border rounded px-2 py-1 w-full bg-white"
                    >
                      {STAGES.map(s => (
                        <option key={s} value={s}>
                          {STAGE_LABELS[s][lang === 'es' ? 'es' : 'en']}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-xs text-gray-600">
                    <span className="block mb-1">{t('category')}</span>
                    <select
                      data-testid="admin-referral-add-category"
                      value={oikosNewCategory}
                      onChange={e => setOikosNewCategory(e.target.value)}
                      className="border rounded px-2 py-1 w-full bg-white"
                    >
                      <option value="">{t('selectCategory')}</option>
                      {CATEGORIES.map(c => (
                        <option key={c} value={c}>
                          {CATEGORY_LABELS[c][lang === 'es' ? 'es' : 'en']}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-xs text-gray-600">
                    <span className="block mb-1">{t('alias')}</span>
                    <input
                      type="text"
                      data-testid="admin-referral-add-alias"
                      value={oikosNewAlias}
                      onChange={e => setOikosNewAlias(e.target.value)}
                      maxLength={100}
                      className="border rounded px-2 py-1 w-full"
                    />
                  </label>
                  <label className="block text-xs text-gray-600">
                    <span className="block mb-1">{t('notes')}</span>
                    <textarea
                      data-testid="admin-referral-add-notes"
                      value={oikosNewNotas}
                      onChange={e => setOikosNewNotas(e.target.value)}
                      rows={2}
                      className="border rounded px-2 py-1 w-full"
                    />
                  </label>
                </>
              )}
              <button
                type="submit"
                data-testid="admin-referral-add-submit"
                disabled={savingRelation}
                className="text-xs bg-blue-600 text-white px-3 py-1.5 rounded disabled:opacity-40"
              >
                {addRelationType === 'oikos' ? t('oikosRelationSubmit') : t('addRelationSubmit')}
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
              {selectedReferralEdges.length > 0 && (
                <div className="border-t pt-2 space-y-1" data-testid="admin-referral-relationships">
                  {selectedReferralEdges.map((e, i) => (
                    <div key={`${e.from}-${e.to}-${i}`} className="flex items-center justify-between gap-2 text-xs">
                      <span>{labelOf(graphData.nodes, e.from)} → {labelOf(graphData.nodes, e.to)}</span>
                      <button
                        type="button"
                        data-testid="admin-referral-remove-relationship"
                        data-from={e.from}
                        data-to={e.to}
                        disabled={savingRelation}
                        onClick={() => { void removeReferralRelationship(e.from, e.to) }}
                        className="text-red-600 hover:underline disabled:opacity-40"
                      >
                        {t('remove')}
                      </button>
                    </div>
                  ))}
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
      ) : (
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        <div className="lg:col-span-3">
          {oikosLoading && !oikosGraph ? <p className="text-sm text-gray-500">{t('loading')}</p> : (
            !oikosGraph || oikosGraph.nodes.length === 0 ? (
              <div className="text-sm text-gray-500" data-testid="admin-oikos-empty">
                <p>{t('noOikosData')}</p>
                <p className="text-xs mt-1">{t('oikosEmptyHint')}</p>
              </div>
            ) : (
              <ReferralGraph
                data={oikosGraph}
                lang={lang}
                selectedId={oikosSelected?.id || null}
                onNodeClick={setOikosSelected}
                colorBy="oikos"
                testId="admin-oikos-graph"
                nodeTestId="admin-oikos-node"
              />
            )
          )}
        </div>
        <aside className="border rounded-lg p-4 h-fit space-y-4">
          <section data-testid="admin-oikos-add" className="space-y-2">
            <h2 className="text-sm font-semibold">{t('addRelationship')}</h2>
            <form onSubmit={addOikosRelationship} className="space-y-2 text-sm">
              <label className="block text-xs text-gray-600">
                <span className="block mb-1">{t('relationshipType')}</span>
                <select
                  data-testid="admin-oikos-relationship-type"
                  value={oikosRelationType}
                  onChange={e => setOikosRelationType(e.target.value === 'referral' ? 'referral' : 'oikos')}
                  className="border rounded px-2 py-1 w-full bg-white"
                >
                  <option value="referral">{t('relationshipReferral')}</option>
                  <option value="oikos">{t('relationshipOikos')}</option>
                </select>
              </label>
              <label className="block text-xs text-gray-600">
                <span className="block mb-1">
                  {oikosRelationType === 'referral' ? t('referrerNode') : t('oikosFrom')}
                </span>
                <select
                  data-testid="admin-oikos-from"
                  value={oikosFromId}
                  onChange={e => setOikosFromId(e.target.value)}
                  className="border rounded px-2 py-1 w-full bg-white"
                >
                  <option value="">—</option>
                  {userOptions.map(n => (
                    <option key={n.id} value={String(n.usuario_id)}>
                      {n.label} (#{n.usuario_id})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs text-gray-600">
                <span className="block mb-1">
                  {oikosRelationType === 'referral' ? t('referredNode') : t('oikosTo')}
                </span>
                <select
                  data-testid="admin-oikos-to"
                  value={oikosToId}
                  onChange={e => setOikosToId(e.target.value)}
                  className="border rounded px-2 py-1 w-full bg-white"
                >
                  <option value="">—</option>
                  {userOptions.map(n => (
                    <option key={n.id} value={String(n.usuario_id)}>
                      {n.label} (#{n.usuario_id})
                    </option>
                  ))}
                </select>
              </label>
              {oikosRelationType === 'oikos' && (
                <>
              <label className="block text-xs text-gray-600">
                <span className="block mb-1">{t('stage')}</span>
                <select
                  data-testid="admin-oikos-new-stage"
                  value={oikosNewStage}
                  onChange={e => setOikosNewStage(e.target.value)}
                  className="border rounded px-2 py-1 w-full bg-white"
                >
                  {STAGES.map(s => (
                    <option key={s} value={s}>
                      {STAGE_LABELS[s][lang === 'es' ? 'es' : 'en']}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs text-gray-600">
                <span className="block mb-1">{t('category')}</span>
                <select
                  data-testid="admin-oikos-new-category"
                  value={oikosNewCategory}
                  onChange={e => setOikosNewCategory(e.target.value)}
                  className="border rounded px-2 py-1 w-full bg-white"
                >
                  <option value="">{t('selectCategory')}</option>
                  {CATEGORIES.map(c => (
                    <option key={c} value={c}>
                      {CATEGORY_LABELS[c][lang === 'es' ? 'es' : 'en']}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs text-gray-600">
                <span className="block mb-1">{t('alias')}</span>
                <input
                  type="text"
                  data-testid="admin-oikos-new-alias"
                  value={oikosNewAlias}
                  onChange={e => setOikosNewAlias(e.target.value)}
                  maxLength={100}
                  className="border rounded px-2 py-1 w-full"
                />
              </label>
              <label className="block text-xs text-gray-600">
                <span className="block mb-1">{t('notes')}</span>
                <textarea
                  data-testid="admin-oikos-new-notes"
                  value={oikosNewNotas}
                  onChange={e => setOikosNewNotas(e.target.value)}
                  rows={2}
                  className="border rounded px-2 py-1 w-full"
                />
              </label>
                </>
              )}
              <button
                type="submit"
                data-testid="admin-oikos-add-submit"
                disabled={savingRelation}
                className="text-xs bg-purple-700 text-white px-3 py-1.5 rounded disabled:opacity-40"
              >
                {oikosRelationType === 'referral' ? t('addRelationSubmit') : t('oikosRelationSubmit')}
              </button>
            </form>
          </section>
          <section data-testid="admin-oikos-contact-actions" className="border-t pt-3 space-y-2">
            <button
              type="button"
              data-testid="admin-oikos-add-contact"
              onClick={() => setOikosContactModalOpen(true)}
              className="text-xs bg-green-700 text-white px-3 py-1.5 rounded"
            >
              {t('addContact')}
            </button>
            <p className="text-xs text-gray-500">
              {oikosSelected && oikosSelected.role !== 'self'
                ? t('addContactBranchHint')
                : t('addContactSelfHint')}
            </p>
          </section>
          <div className="border-t pt-3" data-testid="admin-oikos-node-detail">
            {oikosSelected ? (
              <div className="space-y-2 text-sm">
                <div className="font-semibold">{oikosSelected.label}</div>
                <div className="text-xs text-gray-500">
                  {oikosSelected.role === 'self' ? t('self')
                    : oikosSelected.kind === 'contact' ? t('contact')
                    : oikosSelected.role === 'referrer' ? t('referrer')
                    : oikosSelected.role === 'referred' ? t('referred')
                    : t('oikos')}
                  {oikosSelected.usuario_id ? ` #${oikosSelected.usuario_id}` : ''}
                </div>
                {oikosSelected.kind === 'user' && oikosSelected.nombre && (
                  <div className="text-xs text-gray-700" data-testid="admin-oikos-node-name">
                    {t('name')}: {oikosSelected.nombre}
                  </div>
                )}
                {oikosSelected.kind === 'user' && oikosSelected.whatsapp && (
                  <div className="text-xs text-gray-700" data-testid="admin-oikos-node-whatsapp">
                    {t('whatsapp')}:{' '}
                    <a
                      href={`https://wa.me/${oikosSelected.whatsapp.replace(/\D/g, '')}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-green-700 hover:underline"
                    >
                      {oikosSelected.whatsapp}
                    </a>
                  </div>
                )}
                {oikosSelected.role !== 'self' && oikosSelected.kind === 'user' && (
                  <>
                    <label className="block text-xs text-gray-600">
                      <span>{t('category')}</span>
                      <select
                        data-testid="admin-oikos-category"
                        value={oikosCategory}
                        onChange={e => setOikosCategory(e.target.value)}
                        className="mt-1 w-full border rounded px-2 py-1 text-sm bg-white"
                      >
                        <option value="">{t('selectCategory')}</option>
                        {CATEGORIES.map(c => (
                          <option key={c} value={c}>
                            {CATEGORY_LABELS[c][lang === 'es' ? 'es' : 'en']}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-xs text-gray-600">
                      <span>{t('stage')}</span>
                      <select
                        data-testid="admin-oikos-stage"
                        value={oikosStage}
                        onChange={e => setOikosStage(e.target.value)}
                        className="mt-1 w-full border rounded px-2 py-1 text-sm bg-white"
                      >
                        <option value="">{t('selectStage')}</option>
                        {STAGES.map(s => (
                          <option key={s} value={s}>
                            {STAGE_LABELS[s][lang === 'es' ? 'es' : 'en']}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-xs text-gray-600">
                      <span>{t('alias')}</span>
                      <input
                        type="text"
                        data-testid="admin-oikos-alias"
                        value={oikosAlias}
                        onChange={e => setOikosAlias(e.target.value)}
                        maxLength={100}
                        className="mt-1 w-full border rounded px-2 py-1 text-sm"
                      />
                    </label>
                    <label className="block text-xs text-gray-600">
                      <span>{t('notes')}</span>
                      <textarea
                        data-testid="admin-oikos-notas"
                        value={oikosNotas}
                        onChange={e => setOikosNotas(e.target.value)}
                        rows={2}
                        className="mt-1 w-full border rounded px-2 py-1 text-sm"
                      />
                    </label>
                    <button
                      type="button"
                      data-testid="admin-oikos-label-save"
                      disabled={savingRelation}
                      onClick={() => { void saveOikosSelected() }}
                      className="text-xs bg-blue-600 text-white px-3 py-1 rounded disabled:opacity-40"
                    >
                      {t('save')}
                    </button>
                  </>
                )}
                {oikosSelected.kind === 'contact' && (
                  <div className="text-xs text-gray-700 space-y-2" data-testid="admin-oikos-contact-fields">
                    <label className="block text-xs text-gray-600">
                      <span>{t('category')}</span>
                      <select
                        data-testid="admin-oikos-contact-category"
                        value={oikosCategory}
                        onChange={e => setOikosCategory(e.target.value)}
                        className="mt-1 w-full border rounded px-2 py-1 text-sm bg-white"
                      >
                        <option value="">{t('selectCategory')}</option>
                        {CATEGORIES.map(c => (
                          <option key={c} value={c}>
                            {CATEGORY_LABELS[c][lang === 'es' ? 'es' : 'en']}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-xs text-gray-600">
                      <span>{t('stage')}</span>
                      <select
                        data-testid="admin-oikos-contact-stage"
                        value={oikosStage}
                        onChange={e => setOikosStage(e.target.value)}
                        className="mt-1 w-full border rounded px-2 py-1 text-sm bg-white"
                      >
                        <option value="">{t('selectStage')}</option>
                        {STAGES.map(s => (
                          <option key={s} value={s}>
                            {STAGE_LABELS[s][lang === 'es' ? 'es' : 'en']}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-xs text-gray-600">
                      <span>{t('notes')}</span>
                      <textarea
                        data-testid="admin-oikos-contact-notas"
                        value={oikosNotas}
                        onChange={e => setOikosNotas(e.target.value)}
                        rows={2}
                        className="mt-1 w-full border rounded px-2 py-1 text-sm"
                      />
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        data-testid="admin-oikos-contact-save"
                        disabled={savingRelation}
                        onClick={() => { void saveOikosSelected() }}
                        className="text-xs bg-blue-600 text-white px-3 py-1 rounded disabled:opacity-40"
                      >
                        {t('save')}
                      </button>
                      <button
                        type="button"
                        data-testid="admin-oikos-contact-delete"
                        disabled={savingRelation}
                        onClick={() => { void deleteOikosContact() }}
                        className="text-xs bg-red-600 text-white px-3 py-1 rounded disabled:opacity-40"
                      >
                        {t('delete')}
                      </button>
                    </div>
                  </div>
                )}
                {selectedOikosEdges.length > 0 && (
                  <div className="border-t pt-2 space-y-1" data-testid="admin-oikos-relationships">
                    {selectedOikosEdges.map((e, i) => (
                      <div key={`${e.from}-${e.to}-${i}`} className="flex items-center justify-between gap-2 text-xs">
                        <span>{labelOf(oikosGraph?.nodes || [], e.from)} → {labelOf(oikosGraph?.nodes || [], e.to)}</span>
                        {e.id != null && (
                          <button
                            type="button"
                            data-testid="admin-oikos-remove-relationship"
                            data-edge-id={e.id}
                            disabled={savingRelation}
                            onClick={() => { void removeOikosRelationship(e.id!) }}
                            className="text-red-600 hover:underline disabled:opacity-40"
                          >
                            {t('remove')}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {oikosSelected.usuario_id && (
                  <Link
                    href={`/${lang}/admin/user/${oikosSelected.usuario_id}`}
                    className="inline-block text-xs text-blue-600 hover:underline"
                  >
                    {t('editUser')} →
                  </Link>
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
      )}

      {oikosContactModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          data-testid="admin-oikos-add-contact-modal"
        >
          <div className="bg-white rounded-lg p-5 w-full max-w-md shadow-lg space-y-3">
            <h2 className="font-semibold text-base" data-testid="admin-oikos-add-contact-title">
              {t('addContactTitle')} {oikosSelected?.label || t('self')}
            </h2>
            <p className="text-xs text-gray-500">
              {oikosSelected && oikosSelected.role !== 'self'
                ? t('addContactBranchHint')
                : t('addContactSelfHint')}
            </p>
            <form onSubmit={addOikosContact} className="space-y-2" data-testid="admin-oikos-add-contact-form">
              <input
                type="text"
                data-testid="admin-oikos-new-contact-name"
                value={newOikosContactName}
                onChange={e => setNewOikosContactName(e.target.value)}
                placeholder={t('name')}
                maxLength={100}
                className="w-full border rounded px-2 py-1 text-sm"
              />
              <select
                data-testid="admin-oikos-new-contact-category"
                value={newOikosContactCategory}
                onChange={e => setNewOikosContactCategory(e.target.value)}
                className="w-full border rounded px-2 py-1 text-sm bg-white"
                aria-label={t('category')}
              >
                {CATEGORIES.map(c => (
                  <option key={c} value={c}>
                    {CATEGORY_LABELS[c][lang === 'es' ? 'es' : 'en']}
                  </option>
                ))}
              </select>
              <select
                data-testid="admin-oikos-new-contact-stage"
                value={newOikosContactStage}
                onChange={e => setNewOikosContactStage(e.target.value)}
                className="w-full border rounded px-2 py-1 text-sm bg-white"
                aria-label={t('stage')}
              >
                {STAGES.map(s => (
                  <option key={s} value={s}>
                    {STAGE_LABELS[s][lang === 'es' ? 'es' : 'en']}
                  </option>
                ))}
              </select>
              <div className="flex gap-2 justify-end">
                <button
                  type="button"
                  data-testid="admin-oikos-cancel-add-contact"
                  onClick={() => setOikosContactModalOpen(false)}
                  className="text-xs border px-3 py-1 rounded"
                >
                  {t('cancel')}
                </button>
                <button
                  type="submit"
                  data-testid="admin-oikos-add-contact-submit"
                  disabled={savingRelation || !newOikosContactName.trim()}
                  className="text-xs bg-green-700 text-white px-3 py-1 rounded disabled:opacity-50"
                >
                  {t('addContactSubmit')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
