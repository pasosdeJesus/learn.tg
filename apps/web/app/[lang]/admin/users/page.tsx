'use client'

import { use, useEffect, useState, useCallback } from 'react'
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
import { UserEditModal, type UserItem } from '@/components/admin/AdminWidgets'
import { WalletPanel } from '@/components/WalletPanel'
import { openInAppWalletDialog } from '@/lib/in-app-wallet-dialog'
import { usdtSendAmountForPlatformScore } from '@/lib/admin-wallet-send'
import type { PaginationMeta } from '@pasosdejesus/m/pagination'
import Link from 'next/link'

type PageProps = { params: Promise<{ lang: string }> }
const VERIFIER_WALLETS = (process.env.NEXT_PUBLIC_VERIFIER_WALLET || '')
  .split(',')
  .map(w => w.trim().toLowerCase())
  .filter(Boolean)

const PAGE_SIZE = 50
const DEBOUNCE_MS = 300

interface CourseOption {
  id: number
  titulo?: string | null
  prefijoRuta?: string | null
  idioma?: string | null
  porPagar?: number | null
  students?: number
}

type AdminUserRow = UserItem & {
  religion_nombre?: string | null
  religion_name_english?: string | null
  platform_score?: number | null
  in_app_wallet?: boolean
  referrer_id?: number | null
  referrer_nusuario?: string | null
  referrer_nombre?: string | null
}

export default function AdminUsersPage({ params }: PageProps) {
  const { lang } = use(params)
  const { address } = useAuthAddress()
  const [users, setUsers] = useState<AdminUserRow[]>([])
  const [total, setTotal] = useState(0)
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<UserItem | null>(null)
  // R-#315: filtros por curso, país y religión (se conservan en la URL).
  const [courses, setCourses] = useState<CourseOption[]>([])
  const [countries, setCountries] = useState<CountryOption[]>([])
  const [religions, setReligions] = useState<ReligionOption[]>([])
  const [courseId, setCourseId] = useState('')
  const [paisId, setPaisId] = useState('')
  const [religionId, setReligionId] = useState('')
  const [filtersReady, setFiltersReady] = useState(false)
  // Paginado del servidor (`@pasosdejesus/m/pagination`, R-#81 de `m`): antes se pedían
  // **todos** los usuarios y se cortaban en el navegador.
  const [pagination, setPagination] = useState<PaginationMeta | null>(null)
  const [page, setPage] = useState(1)
  const [sortKey, setSortKey] = useState('id')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const [sendDraft, setSendDraft] = useState<{ userId: number; to: string; amount: string } | null>(null)
  const [sendOpen, setSendOpen] = useState(false)

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [search])

  // Leer filtros iniciales de la URL (?courseId=&pais_id=&religion_id=&search=&sort=&dir=)
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    setCourseId(q.get('courseId') || '')
    setPaisId(q.get('pais_id') || '')
    setReligionId(q.get('religion_id') || '')
    setSearch(q.get('search') || '')
    setSortKey(q.get('sort') || 'id')
    setSortDir(q.get('dir') === 'asc' ? 'asc' : 'desc')
    setFiltersReady(true)
  }, [])

  // Catálogos de los filtros
  useEffect(() => {
    let cancelled = false
    adminFetch<{ courses?: CourseOption[] }>('/api/admin/courses')
      .then(d => { if (!cancelled) setCourses(d.courses || []) })
      .catch(() => {})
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

  const t = createComponentT(lang, {
    en: {
      title: 'All Users', accessDenied: 'Access denied. Verifier wallet required.',
      search: 'Search by name, wallet, email, WhatsApp...', loading: 'Loading...',
      id: 'ID', name: 'Name', whatsapp: 'WhatsApp', wallet: 'Wallet', country: 'Country',
      religion: 'Religion', church: 'Church', platformScore: 'Platform Score',
      profileScore: 'Profile Score', inAppWallet: 'In-App wallet', actions: 'Actions',
      referredBy: 'Referred by',
      courseFilter: 'Course', countryFilter: 'Country', religionFilter: 'Religion',
      allCourses: 'All courses', allCountries: 'All countries', allReligions: 'All religions',
      viewProfile: 'View Profile', edit: 'Edit', sendUsdt: 'Send USDT',
      noWallet: 'User has no wallet', noUsers: 'No users found.',
      previous: 'Previous', next: 'Next', pageInfo: 'Page {page}',
    },
    es: {
      title: 'Todos los Usuarios', accessDenied: 'Acceso denegado. Se requiere billetera verificadora.',
      search: 'Buscar por nombre, billetera, email, WhatsApp...', loading: 'Cargando...',
      id: 'ID', name: 'Nombre', whatsapp: 'WhatsApp', wallet: 'Billetera', country: 'País',
      religion: 'Religión', church: 'Iglesia', platformScore: 'Puntaje de Plataforma',
      profileScore: 'Puntaje de Perfil', inAppWallet: 'Billetera in-app', actions: 'Acciones',
      referredBy: 'Referido por',
      courseFilter: 'Curso', countryFilter: 'País', religionFilter: 'Religión',
      allCourses: 'Todos los cursos', allCountries: 'Todos los países', allReligions: 'Todas las religiones',
      viewProfile: 'Ver Perfil', edit: 'Editar', sendUsdt: 'Enviar USDT',
      noWallet: 'El usuario no tiene billetera', noUsers: 'No se encontraron usuarios.',
      previous: 'Anterior', next: 'Siguiente', pageInfo: 'Página {page}',
    },
  })

  const fetchUsers = useCallback(async () => {
    if (!filtersReady) return
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (debouncedSearch) params.set('search', debouncedSearch)
      if (courseId) params.set('courseId', courseId)
      if (paisId) params.set('pais_id', paisId)
      if (religionId) params.set('religion_id', religionId)
      params.set('sort', sortKey)
      params.set('dir', sortDir)
      params.set('lang', lang)
      params.set('limite', String(PAGE_SIZE))
      params.set('pagina', String(page))
      const data = await adminFetch<{ users: AdminUserRow[]; total: number; pagination?: PaginationMeta }>(`/api/admin/users?${params}`)
      setUsers(data.users || [])
      setTotal(data.total || 0)
      setPagination(data.pagination ?? null)
    } catch (err) {
      console.error('Failed to fetch users:', err)
    }
    setLoading(false)
  }, [debouncedSearch, page, courseId, paisId, religionId, sortKey, sortDir, lang, filtersReady])

  useEffect(() => { fetchUsers() }, [fetchUsers])

  // Un filtro o un orden nuevos vuelven a la primera página.
  useEffect(() => { setPage(1) }, [debouncedSearch, courseId, paisId, religionId, sortKey, sortDir])

  // Mantener los filtros y el orden en la URL para poder enlazar al listado.
  useEffect(() => {
    if (!filtersReady) return
    const params = new URLSearchParams()
    if (courseId) params.set('courseId', courseId)
    if (paisId) params.set('pais_id', paisId)
    if (religionId) params.set('religion_id', religionId)
    if (debouncedSearch) params.set('search', debouncedSearch)
    if (sortKey !== 'id' || sortDir !== 'desc') {
      params.set('sort', sortKey)
      params.set('dir', sortDir)
    }
    const qs = params.toString()
    window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`)
  }, [courseId, paisId, religionId, debouncedSearch, sortKey, sortDir, filtersReady])

  const isVerifier = address && VERIFIER_WALLETS.includes(address.toLowerCase())

  if (!isVerifier) {
    return <div className="max-w-4xl mx-auto p-6"><p className="text-red-600">{t('accessDenied')}</p></div>
  }

  const totalPages = pagination?.totalPages ?? 0
  const pageUsers = users
  const shownFrom = pagination?.from ?? 0
  const shownTo = pagination?.to ?? 0

  const countryName = (u: AdminUserRow) => {
    if (!u.pais_nombre) return '—'
    return u.pais_nombre
  }
  const religionName = (u: AdminUserRow) =>
    lang === 'en' && u.religion_name_english
      ? u.religion_name_english
      : (u.religion_nombre || '—')
  const whatsappHref = (raw?: string | null) => {
    if (!raw) return null
    const digits = raw.replace(/\D/g, '')
    return digits.length >= 7 ? `https://wa.me/${digits}` : null
  }

  const openSendUsdt = (u: AdminUserRow) => {
    if (!u.billetera) return
    setSendDraft({
      userId: u.id,
      to: u.billetera,
      amount: String(usdtSendAmountForPlatformScore(u.platform_score)),
    })
    setSendOpen(true)
  }

  const toggleSort = (key: string) => {
    if (sortKey === key) setSortDir(d => (d === 'asc' ? 'desc' : 'asc'))
    else {
      setSortKey(key)
      setSortDir('asc')
    }
  }

  const columns: Array<{
    key: string; label: string; align?: 'left' | 'right' | 'center'
    className?: string; sortable?: boolean
  }> = [
    { key: 'id', label: t('id') },
    { key: 'name', label: t('name') },
    { key: 'whatsapp', label: t('whatsapp') },
    { key: 'wallet', label: t('wallet'), className: 'hidden sm:table-cell' },
    { key: 'country', label: t('country'), className: 'hidden md:table-cell' },
    { key: 'religion', label: t('religion'), className: 'hidden md:table-cell' },
    { key: 'church', label: t('church'), className: 'hidden lg:table-cell' },
    { key: 'referred_by', label: t('referredBy'), className: 'hidden md:table-cell' },
    { key: 'platform_score', label: t('platformScore'), align: 'right' },
    { key: 'profile_score', label: t('profileScore'), align: 'right' },
    { key: 'in_app_wallet', label: t('inAppWallet'), align: 'center' },
    { key: 'actions', label: t('actions'), align: 'center', sortable: false },
  ]

  const referrerText = (u: AdminUserRow) => {
    if (!u.referrer_id) return '—'
    const handle = u.referrer_nusuario || u.referrer_nombre || ''
    return `#${u.referrer_id}${handle ? ` ${handle}` : ''}`
  }
  const referrerTitle = (u: AdminUserRow) => {
    if (!u.referrer_id) return ''
    const parts = [`#${u.referrer_id}`]
    if (u.referrer_nusuario) parts.push(u.referrer_nusuario)
    if (u.referrer_nombre) parts.push(`(${u.referrer_nombre})`)
    return parts.join(' ')
  }

  return (
    <div className="max-w-6xl mx-auto p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <h1 className="text-2xl font-bold">{t('title')} ({users.length} / {total})</h1>
        <Link href={`/${lang}/admin/referrals`} className="text-sm text-blue-600 hover:underline">
          {lang === 'es' ? 'Grafo de referidos →' : 'Referral graph →'}
        </Link>
      </div>

      <div className="mb-4 flex flex-wrap gap-3 items-end">
        <input
          type="text"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder={t('search')}
          className="w-full sm:w-80 border rounded px-3 py-2 text-sm"
        />
        <label className="text-xs text-gray-600">
          <span className="block mb-1">{t('courseFilter')}</span>
          <select
            data-testid="course-filter"
            value={courseId}
            onChange={e => setCourseId(e.target.value)}
            className="border rounded px-2 py-2 text-sm text-gray-900 bg-white min-w-[14rem]"
          >
            <option value="">{t('allCourses')}</option>
            {courses.map(c => (
              <option key={c.id} value={String(c.id)}>
                {c.titulo || c.prefijoRuta || `#${c.id}`} ({c.students ?? 0})
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-gray-600">
          <span className="block mb-1">{t('countryFilter')}</span>
          <select
            data-testid="country-filter"
            value={paisId}
            onChange={e => setPaisId(e.target.value)}
            className="border rounded px-2 py-2 text-sm text-gray-900 bg-white min-w-[10rem]"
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
            data-testid="religion-filter"
            value={religionId}
            onChange={e => setReligionId(e.target.value)}
            className="border rounded px-2 py-2 text-sm text-gray-900 bg-white min-w-[10rem]"
          >
            <option value="">{t('allReligions')}</option>
            {religions.map(r => (
              <option key={r.id} value={String(r.id)}>
                {religionDisplayName(r, lang)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {loading ? <p className="text-gray-500">{t('loading')}</p>
        : pageUsers.length === 0 ? <p className="text-gray-500">{t('noUsers')}</p>
        : <>
          <div className="overflow-x-auto bg-white rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b">
                <tr>
                  {columns.map(col => {
                    const alignClass = col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'
                    const active = sortKey === col.key
                    return (
                      <th
                        key={col.key}
                        className={`px-3 py-2 ${alignClass} ${col.className || ''}`}
                        aria-sort={col.sortable === false ? undefined : active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                      >
                        {col.sortable === false ? col.label : (
                          <button
                            type="button"
                            data-testid={`sort-${col.key}`}
                            onClick={() => toggleSort(col.key)}
                            className={`inline-flex items-center gap-1 hover:text-blue-600 ${active ? 'font-semibold text-gray-900' : ''}`}
                          >
                            {col.label}
                            <span aria-hidden="true">{active ? (sortDir === 'asc' ? '↑' : '↓') : '↕'}</span>
                          </button>
                        )}
                      </th>
                    )
                  })}
                </tr>
              </thead>
              <tbody>
                {pageUsers.map(u => {
                  const wa = whatsappHref(u.whatsapp)
                  const religionLabel = religionName(u)
                  return (
                    <tr key={u.id} className="border-b hover:bg-blue-50">
                      <td className="px-3 py-2 font-mono text-xs">{u.id}</td>
                      <td className="px-3 py-2">
                        <div className="font-medium">{u.nombre || u.nusuario || '—'}</div>
                        {u.email && <div className="text-xs text-gray-400" data-testid="user-email">{u.email}</div>}
                      </td>
                      <td className="px-3 py-2 text-xs" data-testid="user-whatsapp">
                        {u.whatsapp ? (
                          wa ? (
                            <a href={wa} target="_blank" rel="noopener noreferrer" className="text-green-700 hover:underline">
                              {u.whatsapp}
                            </a>
                          ) : u.whatsapp
                        ) : '—'}
                      </td>
                      <td className="px-3 py-2 hidden sm:table-cell">
                        <span className="font-mono text-xs text-gray-500">
                          {u.billetera ? `${u.billetera.slice(0, 6)}...${u.billetera.slice(-4)}` : '—'}
                        </span>
                      </td>
                      <td className="px-3 py-2 hidden md:table-cell text-xs">{countryName(u)}</td>
                      <td className="px-3 py-2 hidden md:table-cell text-xs" data-testid="user-religion">{religionLabel}</td>
                      <td className="px-3 py-2 hidden lg:table-cell text-xs max-w-[120px] truncate">
                        {(u as any).church_name || '—'}
                      </td>
                      <td className="px-3 py-2 hidden md:table-cell text-xs max-w-[160px] truncate" data-testid="user-referred-by" title={referrerTitle(u) || undefined}>
                        {referrerText(u)}
                      </td>
                      <td className="px-3 py-2 text-right text-xs" data-testid="user-platform-score">
                        {u.platform_score ?? '—'}
                      </td>
                      <td className="px-3 py-2 text-right text-xs" data-testid="user-profile-score">
                        <span className={((u.profilescore ?? 0) >= 50) ? 'text-green-600 font-medium' : 'text-gray-400'}>
                          {u.profilescore ?? '—'}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-center text-xs" data-testid="user-in-app-wallet">
                        {u.in_app_wallet
                          ? <span className="text-green-600 font-medium">{lang === 'es' ? 'Sí' : 'Yes'}</span>
                          : '—'}
                      </td>
                      <td className="px-3 py-2 text-center">
                        <div className="flex gap-1 justify-center">
                          <Link href={`/${lang}/user/${u.id}`}
                            target="_blank"
                            className="text-xs text-blue-600 hover:underline px-2 py-1 rounded hover:bg-blue-100">
                            {t('viewProfile')}
                          </Link>
                          <button
                            onClick={() => { adminFetch(`/api/admin/user/${u.id}`).then(setSelected).catch(() => {}) }}
                            className="text-xs text-gray-600 hover:text-blue-600 px-2 py-1 rounded hover:bg-gray-100">
                            {t('edit')}
                          </button>
                          <button
                            type="button"
                            data-testid={`send-usdt-${u.id}`}
                            disabled={!u.billetera}
                            title={!u.billetera ? t('noWallet') : undefined}
                            onClick={() => openSendUsdt(u)}
                            className="text-xs text-green-700 hover:text-green-800 px-2 py-1 rounded hover:bg-green-100 disabled:opacity-40 disabled:cursor-not-allowed">
                            {t('sendUsdt')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {totalPages > 0 && (
            <div className="flex justify-between items-center mt-3 text-sm">
              <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1}
                className="px-3 py-1 border rounded disabled:opacity-30">{t('previous')}</button>
              <span className="text-gray-500">
                {shownFrom}–{shownTo} / {total} · {t('pageInfo').replace('{page}', `${page}/${totalPages}`)}
              </span>
              <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page >= totalPages}
                className="px-3 py-1 border rounded disabled:opacity-30">{t('next')}</button>
            </div>
          )}
        </>}

      {selected && (
        <UserEditModal lang={lang} t={t as any} user={selected}
          onClose={() => setSelected(null)}
          onSaved={() => { setSelected(null); fetchUsers() }} />
      )}

      {sendDraft && address && (
        <WalletPanel
          key={sendDraft.userId}
          lang={lang}
          open={sendOpen}
          onOpenChange={setSendOpen}
          address={address}
          initialTab="send"
          initialSend={{ token: 'USDT', to: sendDraft.to, amount: sendDraft.amount }}
          onRequestUnlock={openInAppWalletDialog}
        />
      )}
    </div>
  )
}
