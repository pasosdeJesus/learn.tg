'use client'

import { use, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { adminFetch } from '@/lib/admin-fetch'
import { createComponentT } from '@/lib/hooks/useTranslation'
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

export default function ReferralGraphPage({ params }: PageProps) {
  const { lang } = use(params)
  const t = createComponentT(lang, {
    en: {
      title: 'Oikos Map', back: 'Back to referrals', loading: 'Loading...', oikos: 'Oikos connection',
      graphError: 'Could not load your graph.',
      addPerson: 'Add person',
      saveAdd: 'Add contact',
      addContactTitle: 'Add person as a contact of',
      addContactSelfHint: 'This person will be added to your Oikos Map connected to you.',
      addContactBranchHint: 'This person will be added as a contact of the focused person.',
      cancel: 'Cancel',
      name: 'Name', alias: 'Alias', category: 'Relationship', stage: 'Stage',
      notes: 'Notes', save: 'Save', delete: 'Delete', close: 'Close',
      add: 'Add', saved: 'Saved', noSelection: 'Select a person in the graph to add their stage and relationship.',
      self: 'Me', referrer: 'Who referred me', referred: 'Referred by me', contact: 'Added person',
      empty: 'No referrals yet. Share your referral link or add someone you are accompanying.',
      selectCategory: 'Select relationship', selectStage: 'Select stage',
      christianOnly: 'The Oikos Map is only available to Christian users. You can declare your religion in your profile.',
      goProfile: 'Go to my profile →',
    },
    es: {
      title: 'Mapa Oikos', back: 'Volver a referidos', loading: 'Cargando...', oikos: 'Conexión Oikos',
      graphError: 'No se pudo cargar tu grafo.',
      addPerson: 'Agregar persona',
      saveAdd: 'Agregar contacto',
      addContactTitle: 'Agregar persona como contacto de',
      addContactSelfHint: 'Esta persona se agregará a tu Mapa Oikos conectada contigo.',
      addContactBranchHint: 'Esta persona se agregará como contacto de la persona enfocada.',
      cancel: 'Cancelar',
      name: 'Nombre', alias: 'Alias', category: 'Relación', stage: 'Etapa',
      notes: 'Notas', save: 'Guardar', delete: 'Eliminar', close: 'Cerrar',
      add: 'Agregar', saved: 'Guardado', noSelection: 'Pulsa una persona del grafo para asignar su etapa y relación.',
      self: 'Yo', referrer: 'Quien me refirió', referred: 'Mis referidos', contact: 'Persona agregada',
      empty: 'Aún no tienes referidos. Comparte tu enlace o agrega a alguien a quien acompañas.',
      selectCategory: 'Selecciona relación', selectStage: 'Selecciona etapa',
      christianOnly: 'El Mapa Oikos está disponible sólo para usuarios cristianos. Puedes declarar tu religión en tu perfil.',
      goProfile: 'Ir a mi perfil →',
    },
  })

  const [graph, setGraph] = useState<ReferralGraphLike | null>(null)
  const [loading, setLoading] = useState(true)
  const [restricted, setRestricted] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<GraphNodeLike | null>(null)
  const [category, setCategory] = useState('')
  const [stage, setStage] = useState('')
  const [notas, setNotas] = useState('')
  const [alias, setAlias] = useState('')
  const [newName, setNewName] = useState('')
  const [newCategory, setNewCategory] = useState<string>('friends')
  const [newStage, setNewStage] = useState<string>('pray')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [addModalOpen, setAddModalOpen] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await adminFetch<ReferralGraphLike>('/api/referral/graph')
      setRestricted(false)
      setGraph(data)
      const selfNode = data.nodes.find(n => n.role === 'self')
        || data.nodes.find(n => data.self && n.id === `user:${data.self.id}`)
        || data.nodes[0]
        || null
      setSelected(prev => {
        const keep = prev ? data.nodes.find(n => n.id === prev.id) : null
        return keep || selfNode
      })
      setLoading(false)
    } catch (e: any) {
      const message = String(e?.message || e || '')
      if (message.includes('403')) {
        setRestricted(true)
        setError('')
      } else {
        setError(message || t('graphError'))
      }
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (!selected) return
    if (selected.kind === 'contact') {
      setCategory(selected.categoria || '')
      setStage(selected.etapa || '')
      setNotas(selected.notas || '')
      setAlias('')
    } else {
      const label = selected.labels?.[0]
      setCategory(label?.categoria || '')
      setStage(label?.etapa || '')
      setNotas(label?.notas || '')
      setAlias(label?.alias || selected.alias || '')
    }
  }, [selected])

  const selectNode = (node: GraphNodeLike) => {
    setSelected(node)
    setNotice('')
  }

  const saveSelected = async (openAdd = false) => {
    if (!selected) return
    if (selected.role === 'self') {
      if (openAdd) setAddModalOpen(true)
      return
    }
    setSaving(true)
    setError('')
    try {
      if (selected.kind === 'contact' && selected.contact_id) {
        await adminFetch(`/api/referral/graph/contacts/${selected.contact_id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            categoria: category || null,
            etapa: stage || null,
            notas: notas || null,
          }),
        })
      } else if (selected.kind === 'user' && selected.usuario_id) {
        await adminFetch('/api/referral/graph/labels', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            target_usuario_id: selected.usuario_id,
            alias: alias.trim() || null,
            categoria: category || null,
            etapa: stage || null,
            notas: notas || null,
          }),
        })
      }
      setNotice(t('saved'))
      await load()
      if (openAdd) setAddModalOpen(true)
    } catch (e: any) {
      setError(e?.message || String(e))
    } finally {
      setSaving(false)
    }
  }

  const deleteSelectedContact = async () => {
    if (!selected?.contact_id) return
    setSaving(true)
    setError('')
    try {
      await adminFetch(`/api/referral/graph/contacts/${selected.contact_id}`, { method: 'DELETE' })
      setSelected(null)
      await load()
    } catch (e: any) {
      setError(e?.message || String(e))
    } finally {
      setSaving(false)
    }
  }

  const addContact = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newName.trim()) return
    setSaving(true)
    setError('')
    try {
      const payload: Record<string, any> = {
        nombre: newName.trim(),
        categoria: newCategory,
        etapa: newStage,
      }
      if (selected && selected.role !== 'self') {
        if (selected.kind === 'contact' && selected.contact_id) {
          payload.parent_contact_id = selected.contact_id
        } else if (selected.kind === 'user' && selected.usuario_id) {
          payload.parent_usuario_id = selected.usuario_id
        }
      }
      await adminFetch('/api/referral/graph/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      setNewName('')
      setAddModalOpen(false)
      await load()
    } catch (err: any) {
      setError(err?.message || String(err))
    } finally {
      setSaving(false)
    }
  }

  const graphData = useMemo(() => graph || { nodes: [], edges: [] }, [graph])
  const hasPeople = graphData.nodes.length > 1 || (graphData.nodes[0]?.labels?.length || 0) > 0
  const selectedIsContact = selected?.kind === 'contact'

  return (
    <div className="max-w-6xl mx-auto p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h1 className="text-2xl font-bold">{t('title')}</h1>
        <Link href={`/${lang}/referrals`} className="text-sm text-blue-600 hover:underline">
          ← {t('back')}
        </Link>
      </div>

      {error && <p className="mb-3 text-sm text-red-600" role="alert">{error}</p>}
      {notice && <p className="mb-3 text-sm text-green-700">{notice}</p>}

      {restricted ? (
        <div className="border rounded-lg p-4 max-w-xl text-sm" data-testid="referral-graph-restricted">
          <p>{t('christianOnly')}</p>
          <Link href={`/${lang}/profile`} className="inline-block mt-2 text-blue-600 hover:underline">
            {t('goProfile')}
          </Link>
        </div>
      ) : loading && !graph ? (
        <p className="text-gray-500">{t('loading')}</p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-3">
            {!hasPeople && !loading && (
              <p className="text-sm text-gray-600" data-testid="referral-graph-empty">{t('empty')}</p>
            )}
            <ReferralGraph
              data={graphData}
              lang={lang}
              selectedId={selected?.id || null}
              onNodeClick={selectNode}
              testId="referral-graph"
              nodeTestId="referral-graph-node"
            />
          </div>

          <aside className="space-y-4">
            <section className="border rounded-lg p-4" data-testid="referral-node-panel">
              {selected ? (
                <div className="space-y-3">
                  <div>
                    <div className="font-semibold text-sm">{selected.label}</div>
                    <div className="text-xs text-gray-500">
                      {selected.role === 'self' ? t('self')
                        : selected.role === 'referrer' ? t('referrer')
                        : selected.role === 'oikos' ? t('oikos')
                        : selected.kind === 'contact' ? t('contact') : t('referred')}
                    </div>
                  </div>
                  {selected.kind === 'user' && selected.role === 'referrer' && (
                    <p className="text-xs text-gray-500">
                      {lang === 'es' ? 'Tu referidor se muestra en tu grafo.' : 'Your referrer is shown in your graph.'}
                    </p>
                  )}
                  {selected.role !== 'self' && (
                    <>
                      <label className="block text-xs text-gray-600">
                        <span>{t('category')}</span>
                        <select
                          data-testid="referral-category-select"
                          value={category}
                          onChange={e => setCategory(e.target.value)}
                          className="mt-1 w-full border rounded px-2 py-1 text-sm"
                        >
                          <option value="">{t('selectCategory')}</option>
                          {CATEGORIES.map(c => (
                            <option key={c} value={c}>{CATEGORY_LABELS[c][lang === 'es' ? 'es' : 'en']}</option>
                          ))}
                        </select>
                      </label>
                      <label className="block text-xs text-gray-600">
                        <span>{t('stage')}</span>
                        <select
                          data-testid="referral-stage-select"
                          value={stage}
                          onChange={e => setStage(e.target.value)}
                          className="mt-1 w-full border rounded px-2 py-1 text-sm"
                        >
                          <option value="">{t('selectStage')}</option>
                          {STAGES.map(s => (
                            <option key={s} value={s}>{STAGE_LABELS[s][lang === 'es' ? 'es' : 'en']}</option>
                          ))}
                        </select>
                      </label>
                      {selected.kind === 'user' && (
                        <label className="block text-xs text-gray-600">
                          <span>{t('alias')}</span>
                          <input
                            type="text"
                            data-testid="referral-alias-input"
                            value={alias}
                            onChange={e => setAlias(e.target.value)}
                            maxLength={100}
                            className="mt-1 w-full border rounded px-2 py-1 text-sm"
                          />
                        </label>
                      )}
                      <label className="block text-xs text-gray-600">
                        <span>{t('notes')}</span>
                        <textarea
                          value={notas}
                          onChange={e => setNotas(e.target.value)}
                          rows={2}
                          className="mt-1 w-full border rounded px-2 py-1 text-sm"
                        />
                      </label>
                    </>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {selected.role !== 'self' && (
                      <button
                        type="button"
                        data-testid="referral-save"
                        disabled={saving}
                        onClick={() => saveSelected(false)}
                        className="text-xs bg-blue-600 text-white px-3 py-1 rounded disabled:opacity-50"
                      >
                        {t('save')}
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="referral-save-and-add"
                      disabled={saving}
                      onClick={() => saveSelected(true)}
                      className="text-xs bg-indigo-600 text-white px-3 py-1 rounded disabled:opacity-50"
                    >
                      {t('saveAdd')}
                    </button>
                    {selectedIsContact && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={deleteSelectedContact}
                        className="text-xs bg-red-600 text-white px-3 py-1 rounded disabled:opacity-50"
                      >
                        {t('delete')}
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-sm text-gray-500">{t('noSelection')}</p>
              )}
            </section>

            {addModalOpen && (
              <div
                className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
                role="dialog"
                aria-modal="true"
                data-testid="referral-add-contact-modal"
              >
                <div className="bg-white rounded-lg p-5 w-full max-w-md shadow-lg space-y-3">
                  <h2 className="font-semibold text-base" data-testid="referral-add-contact-title">
                    {t('addContactTitle')} {selected?.label || t('self')}
                  </h2>
                  <p className="text-xs text-gray-500">
                    {selected?.role === 'self' || !selected ? t('addContactSelfHint') : t('addContactBranchHint')}
                  </p>
                  <form onSubmit={addContact} className="space-y-2" data-testid="referral-add-contact">
                    <input
                      type="text"
                      data-testid="referral-new-name"
                      value={newName}
                      onChange={e => setNewName(e.target.value)}
                      placeholder={t('name')}
                      className="w-full border rounded px-2 py-1 text-sm"
                      maxLength={100}
                    />
                    <select
                      data-testid="referral-new-category"
                      value={newCategory}
                      onChange={e => setNewCategory(e.target.value)}
                      className="w-full border rounded px-2 py-1 text-sm"
                      aria-label={t('category')}
                    >
                      {CATEGORIES.map(c => (
                        <option key={c} value={c}>{CATEGORY_LABELS[c][lang === 'es' ? 'es' : 'en']}</option>
                      ))}
                    </select>
                    <select
                      data-testid="referral-new-stage"
                      value={newStage}
                      onChange={e => setNewStage(e.target.value)}
                      className="w-full border rounded px-2 py-1 text-sm"
                      aria-label={t('stage')}
                    >
                      {STAGES.map(s => (
                        <option key={s} value={s}>{STAGE_LABELS[s][lang === 'es' ? 'es' : 'en']}</option>
                      ))}
                    </select>
                    <div className="flex gap-2 justify-end">
                      <button
                        type="button"
                        data-testid="referral-cancel-add"
                        onClick={() => setAddModalOpen(false)}
                        className="text-xs border px-3 py-1 rounded"
                      >
                        {t('cancel')}
                      </button>
                      <button
                        type="submit"
                        disabled={saving || !newName.trim()}
                        className="text-xs bg-green-700 text-white px-3 py-1 rounded disabled:opacity-50"
                      >
                        {t('add')}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  )
}
