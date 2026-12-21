'use client'

import { useEffect, useState } from 'react'
import { Modal, InputField } from './Modal'
import { CountrySelect, ReligionSelect, ChurchRoleSelect } from '@/components/shared/FormSelects'
import { TownAutocomplete } from '@/components/shared/TownAutocomplete'
import { ChurchSelector } from '@/components/shared/ChurchSelector'
import { PhotoUpload } from '@/components/shared/PhotoUpload'
import { adminFetch, adminAuthParams } from '@/lib/admin-fetch'
import { dbTimestampToLocalInput } from '@/lib/date-utils'
import { useToast } from '@pasosdejesus/m/shadcn-components/ui/use-toast'
import { IS_PRODUCTION } from '@learn-tg/rewards/lib/config'
import { CalendarWidget } from './CalendarWidget'
import { AdminCredentialsSection, type AdminCredentialItem, type AdminWalletItem } from './AdminCredentialsSection'
import { VERIFIED_FIELDS_CONFIG } from '@/lib/score-rules'

type TFunc = (k: string) => string

/* ── Shared types ── */

export interface UserItem {
  id: number; nombre?: string; nusuario?: string; billetera?: string
  pais_nombre?: string; pais_id?: number | string; profilescore?: number
  church_relationship?: string; religion_id?: number | string; church_id?: number | string
  position_israel_gaza?: string
  city_id?: number | string; city_name?: string; place_of_worship_location?: string
  proposed_date_of_interview?: string; conducted_date_of_interview?: string
  created_at?: string; email?: string; whatsapp?: string; telegram?: string
  passport_name?: string; passport_nationality?: number | string
  place_of_worship?: string
  pastor_name?: string; pastor_whatsapp?: string
  registration?: string; registration_photo?: string; denomination?: string
  verified_whatsapp?: string; verified_telegram?: string; verified_email?: string
  verified_city_id?: number | string; verified_place_of_worship?: string
  verified_church_relationship?: string
  // Referidos (R-#163): código propio del usuario y quién lo refirió.
  referral?: {
    code?: string | null
    referrer?: { id: number; nusuario?: string | null; nombre?: string | null } | null
    claimed_at?: string | null
    rewards_paid?: { count: number; usdt: number; slearn: number }
  }
  // R-#265: N billeteras por cuenta y credenciales (la credencial sigue a la billetera).
  wallets?: AdminWalletItem[]
  credentials?: AdminCredentialItem[]
}

export interface ChurchItem {
  id: number; name?: string; pastor_name?: string; pastor_whatsapp?: string
  pastor_telegram?: string; city_name?: string; city_db_name?: string; denomination?: string
  country_name?: string; registration?: string; registration_photo?: string; registration_verified?: boolean
  cluster_wallet?: string | null
  /** Fija desde que el clúster solicita la presentación a GD (R-#161 §9). */
  cluster_wallet_locked?: boolean
  cluster_gd_status?: string | null
  created_at?: string
}

const VERIFIED_FIELDS = VERIFIED_FIELDS_CONFIG

function fmtDate(s?: string, lang?: string) {
  if (!s) return '—'
  return new Date(s).toLocaleDateString(lang === 'es' ? 'es' : 'en')
}

function shortAddr(a?: string) {
  if (!a) return ''
  return `${a.slice(0, 6)}...${a.slice(-4)}`
}

function txExplorerUrl(hash?: string) {
  if (!hash) return ''
  return IS_PRODUCTION
    ? `https://celoscan.io/tx/${hash}`
    : `https://sepolia.celoscan.io/tx/${hash}`
}

/* ── Pending Verifications Widget ── */

export function PendingWidget({ lang, t, onUserModalClose }: { lang: string; t: TFunc; onUserModalClose?: () => void }) {
  const [items, setItems] = useState<UserItem[]>([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<UserItem | null>(null)
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    adminFetch('/api/admin/users?status=pending')
      .then(d => { setItems(d.users || []); setLoading(false) })
      .catch(() => setLoading(false))
  }, [refresh])

  return (
    <div className="bg-white rounded-lg border p-4">
      <h2 className="font-semibold text-lg mb-3">⏳ {t('pendingVerifications')} ({items.length})</h2>
      {loading ? <p className="text-gray-500 text-sm">{t('loading')}</p>
        : items.length === 0 ? <p className="text-gray-500 text-sm">{t('noPending')}</p>
        : <div className="space-y-1 max-h-64 overflow-y-auto">
          {items.map(u => (
            <div key={u.id} className="border-b border-gray-100 pb-2 text-sm cursor-pointer hover:bg-blue-50 rounded px-2 py-1 -mx-2"
              onClick={() => { adminFetch(`/api/admin/user/${u.id}`).then(setSelected).catch(() => {}) }}>
              <div className="flex justify-between items-start">
                <span className="font-medium">{u.nombre || u.nusuario || '—'}</span>
                <span className="text-xs text-blue-600">{t('proposed')}: {fmtDate(u.proposed_date_of_interview, lang)}</span>
              </div>
              <div className="text-xs text-gray-500 mt-0.5">
                {shortAddr(u.billetera)}
                {u.pais_nombre ? ` · ${u.pais_nombre}` : ''}
                {u.church_relationship ? ` · ${u.church_relationship}` : ''}
              </div>
            </div>
          ))}
        </div>}
      {selected && <UserEditModal lang={lang} t={t} user={selected} onClose={() => { setSelected(null); onUserModalClose?.() }} onSaved={() => { setSelected(null); setRefresh(r => r + 1); onUserModalClose?.() }} />}
    </div>
  )
}

/* ── Recent Users Widget ── */

export function RecentUsersWidget({ lang, t, onUserModalClose }: { lang: string; t: TFunc; onUserModalClose?: () => void }) {
  const [items, setItems] = useState<UserItem[]>([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<UserItem | null>(null)
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    adminFetch('/api/admin/users/recent')
      .then(d => { setItems(d.users || []); setLoading(false) })
      .catch(() => setLoading(false))
  }, [refresh])

  return (
    <div className="bg-white rounded-lg border p-4">
      <h2 className="font-semibold text-lg mb-3">👤 {t('recentUsers')}</h2>
      {loading ? <p className="text-gray-500 text-sm">{t('loading')}</p>
        : items.length === 0 ? <p className="text-gray-500 text-sm">{t('noUsers')}</p>
        : <div className="space-y-1 max-h-64 overflow-y-auto">
          {items.map(u => (
            <div key={u.id} className="border-b border-gray-100 pb-2 text-sm cursor-pointer hover:bg-blue-50 rounded px-2 py-1 -mx-2"
              onClick={() => { adminFetch(`/api/admin/user/${u.id}`).then(setSelected).catch(() => {}) }}>
              <div className="flex justify-between items-start">
                <span className="font-medium">{u.nombre || u.nusuario || '—'}</span>
                <span className="text-xs text-gray-400">{fmtDate(u.created_at, lang)}</span>
              </div>
              <div className="text-xs text-gray-500 mt-0.5">
                {shortAddr(u.billetera)}
                {u.pais_nombre ? ` · ${u.pais_nombre}` : ''}
                {u.profilescore != null ? ` · ${t('score')}: ${u.profilescore}` : ''}
                {u.church_relationship ? ` · ${u.church_relationship}` : ''}
              </div>
            </div>
          ))}
        </div>}
      {selected && <UserEditModal lang={lang} t={t} user={selected} onClose={() => { setSelected(null); onUserModalClose?.() }} onSaved={() => { setSelected(null); setRefresh(r => r + 1); onUserModalClose?.() }} />}
    </div>
  )
}

/* ── Recent Churches Widget ── */

export function RecentChurchesWidget({ lang, t }: { lang: string; t: TFunc }) {
  const [items, setItems] = useState<ChurchItem[]>([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<ChurchItem | null>(null)
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    adminFetch('/api/admin/churches/recent')
      .then(d => { setItems(d.churches || []); setLoading(false) })
      .catch(() => setLoading(false))
  }, [refresh])

  return (
    <div className="bg-white rounded-lg border p-4">
      <h2 className="font-semibold text-lg mb-3">🏛️ {t('recentChurches')}</h2>
      {loading ? <p className="text-gray-500 text-sm">{t('loading')}</p>
        : items.length === 0 ? <p className="text-gray-500 text-sm">{t('noChurches')}</p>
        : <div className="space-y-1 max-h-64 overflow-y-auto">
          {items.map(ch => (
            <div key={ch.id} className="border-b border-gray-100 pb-2 text-sm cursor-pointer hover:bg-blue-50 rounded px-2 py-1 -mx-2"
              onClick={() => { adminFetch(`/api/admin/church/${ch.id}`).then(setSelected).catch(() => {}) }}>
              <div className="flex justify-between items-start">
                <span className="font-medium">{ch.name || '—'}</span>
                <span className="text-xs text-gray-400">{fmtDate(ch.created_at, lang)}</span>
              </div>
              <div className="text-xs text-gray-500 mt-0.5">
                {ch.pastor_name ? `${t('pastor')}: ${ch.pastor_name}` : ''}
                {ch.city_name ? ` · ${ch.city_name}` : ''}
                {ch.country_name ? ` · ${ch.country_name}` : ''}
                {ch.denomination ? ` · ${ch.denomination}` : ''}
              </div>
            </div>
          ))}
        </div>}
      {selected && <ChurchEditModal lang={lang} t={t} church={selected} onClose={() => setSelected(null)} onSaved={() => { setSelected(null); setRefresh(r => r + 1) }} />}
    </div>
  )
}

/* ── User Edit Modal ── */

export function UserEditModal({ lang, t, user, onClose, onSaved }: { lang: string; t: TFunc; user: UserItem; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<Record<string, any>>({})
  const [saving, setSaving] = useState(false)
  const [creatingChurch, setCreatingChurch] = useState(false)
  const [registeredChurch, setRegisteredChurch] = useState<ChurchItem | null>(null)
  // El documento de registro se puede reemplazar/borrar desde aquí (R-#152): el
  // verificador ayuda al pastor que no logró subirlo o corrige el archivo.
  const [registrationPhoto, setRegistrationPhoto] = useState<string | null>(null)
  const [churchRefresh, setChurchRefresh] = useState(0)
  const [msg, setMsg] = useState('')
  // R-#265: las listas del panel no traen las billeteras ni las credenciales; se
  // piden al abrir el modal para poder revocar/re-acuñar la de una billetera perdida.
  const [accountWallets, setAccountWallets] = useState<AdminWalletItem[]>(user.wallets || [])
  const [accountCredentials, setAccountCredentials] = useState<AdminCredentialItem[]>(user.credentials || [])
  const { toast } = useToast()

  useEffect(() => {
    let cancelled = false
    adminFetch<{ wallets?: AdminWalletItem[]; credentials?: AdminCredentialItem[] }>(
      `/api/admin/user/${user.id}`,
    )
      .then((data) => {
        if (cancelled) return
        setAccountWallets(data.wallets || [])
        setAccountCredentials(data.credentials || [])
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [user.id])

  useEffect(() => {
    const initial: Record<string, any> = {}
    // Verified fields: store the actual DB value (number or string)
    for (const f of VERIFIED_FIELDS) {
      if (f.source) {
        const dbVal = (user as any)[f.key]
        if (typeof dbVal === 'number') {
          initial[f.key] = dbVal === 0 ? '' : String(dbVal)
        } else if (typeof dbVal === 'string' && dbVal !== 'true' && dbVal !== 'false') {
          initial[f.key] = dbVal
        } else {
          initial[f.key] = ''
        }
      } else {
        initial[f.key] = (user as any)[f.key] || ''
      }
    }
    initial.nombre = user.nombre || ''
    initial.email = user.email || ''
    initial.whatsapp = user.whatsapp || ''
    initial.telegram = user.telegram || ''
    initial.pais_id = user.pais_id || ''
    initial.religion_id = user.religion_id || ''
    initial.position_israel_gaza = user.position_israel_gaza || ''
    initial.passport_name = user.passport_name || ''
    initial.passport_nationality = user.passport_nationality || ''
    initial.place_of_worship = user.place_of_worship || ''
    initial.place_of_worship_location = user.place_of_worship_location || user.city_name || ''
    initial.city_id = user.city_id || ''
    initial.pastor_name = user.pastor_name || ''
    initial.pastor_whatsapp = user.pastor_whatsapp || ''
    initial.church_relationship = user.church_relationship || ''
    initial.registration = user.registration || ''
    initial.denomination = user.denomination || ''
    initial.church_id = user.church_id || ''
    initial.proposed_date_of_interview = dbTimestampToLocalInput(user.proposed_date_of_interview)
    initial.conducted_date_of_interview = dbTimestampToLocalInput(user.conducted_date_of_interview)
    // Referidor actual (R-#163), como id para el campo editable.
    initial.referrer = user.referral?.referrer ? String(user.referral.referrer.id) : ''
    setForm(initial)
    setRegistrationPhoto(user.registration_photo || null)
  }, [user])

  // Con iglesia registrada el verificador ve los datos canónicos de esa iglesia
  // (nombre y ubicación) en vez de la declaración del usuario, y no ve el contacto
  // del pastor: ese contacto solo se necesita mientras la iglesia no exista.
  useEffect(() => {
    const id = form.church_id ? Number(form.church_id) : null
    if (!id) { setRegisteredChurch(null); return }
    if (registeredChurch?.id === id) return
    let cancelled = false
    adminFetch(`/api/admin/church/${id}`)
      .then((ch: ChurchItem) => { if (!cancelled) setRegisteredChurch(ch) })
      .catch(() => { if (!cancelled) setRegisteredChurch(null) })
    return () => { cancelled = true }
  }, [form.church_id, registeredChurch?.id])

  // Checkbox checked = verified value is a non-empty, non-boolean string
  const isChecked = (key: string) => {
    const v = form[key]
    if (v == null || v === '') return false
    if (typeof v === 'number') return v !== 0
    const s = String(v)
    return s.length > 0 && s !== 'true' && s !== 'false' && s !== '0'
  }

  const toggle = (key: string, source?: string) => setForm(f => {
    const currentlyChecked = isChecked(key)
    if (!source) return { ...f, [key]: currentlyChecked ? '' : 'checked' }

    let sourceVal = (f as any)[source]
    // If city_id is null (non-centro-poblado country), city checkbox toggles place_of_worship_location instead
    if (key === 'verified_city_id' && (sourceVal == null || sourceVal === '')) {
      // No centro poblado: delegate to place_of_worship_location verification
      const placeLoc = f.place_of_worship_location
      const newVal = currentlyChecked ? '' : String(placeLoc || '')
      return {
        ...f,
        verified_city_id: '',
        verified_place_of_worship_location: newVal,
      }
    }

    const newVal = currentlyChecked ? '' : String(sourceVal ?? '')
    const next: Record<string, any> = { ...f, [key]: newVal }

    return next
  })
  const setF = (key: string, val: string) => setForm(f => ({ ...f, [key]: val }))

  // El verificador puede borrar el documento de registro (R-#152): por ejemplo si el
  // pastor subió el archivo equivocado. Se autentica con la sesión y `userId`.
  const handleDeleteRegistration = async () => {
    try {
      const caller = typeof window === 'undefined' ? '' : localStorage.getItem('learn.tg.sessionAddress') || ''
      const res = await fetch('/api/user/id-photo', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ walletAddress: caller, side: 'registration', userId: user.id }),
      })
      if (!res.ok) throw new Error(String(res.status))
      setRegistrationPhoto(null)
      setMsg(lang === 'es' ? 'Documento eliminado' : 'Document deleted')
    } catch {
      setMsg(lang === 'es' ? 'No se pudo eliminar el documento' : 'The document could not be deleted')
    }
  }

  const handleSave = async () => {
    setSaving(true)
    const body: Record<string, any> = {}
    for (const k of ['nombre', 'email', 'whatsapp', 'telegram', 'pais_id', 'religion_id',
      'position_israel_gaza',
      'passport_name', 'passport_nationality',
      'place_of_worship', 'place_of_worship_location', 'church_id', 'church_relationship',
      'pastor_name', 'pastor_whatsapp',
      'registration', 'denomination',
      'city_id',
      'proposed_date_of_interview', 'conducted_date_of_interview']) {
      if (form[k] !== undefined) body[k] = form[k] || null
    }
    // datetime-local values are local wall-clock; store the exact instant (ISO UTC)
    for (const k of ['proposed_date_of_interview', 'conducted_date_of_interview']) {
      if (body[k]) body[k] = new Date(body[k]).toISOString()
    }
    // Verified fields: send the value (string) or null
    for (const f of VERIFIED_FIELDS) {
      const v = form[f.key]
      if (f.source) {
        // Convert numeric IDs from string to number for DB compatibility.
        // If the value is text (non-SL country fallback), send as-is.
        const isNumericId = f.key === 'verified_city_id'
        body[f.key] = (typeof v === 'string' && v.length > 0 && v !== 'true' && v !== 'false')
          ? (isNumericId ? Number(v) : v)
          : null
      } else {
        body[f.key] = v || null
      }
    }
    // El referidor solo se envía si el verificador lo cambió; el resto se guarda como
    // está (R-#163). El valor vacío equivale a "sin referidor".
    const currentReferrer = user.referral?.referrer ? String(user.referral.referrer.id) : ''
    if ((form.referrer || '') !== currentReferrer) body.referrer = form.referrer || null
    try {
      const bodyJson = JSON.stringify(body)
      console.log('[UserEditModal] Saving:', { city_id: body.city_id, verified_city_id: body.verified_city_id, fullBody: bodyJson.slice(0, 200) })
      const data = await adminFetch(`/api/admin/user/${user.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: bodyJson })
      if (data?.bonus?.awarded) {
        toast({
          title: lang === 'es' ? '✅ Bono de 22 SLEARN enviado al pastor' : '✅ 22 SLEARN bonus sent to pastor',
          description: (
            <a href={txExplorerUrl(data.bonus.hash)} target="_blank" rel="noopener noreferrer" className="underline">
              {lang === 'es' ? 'Ver transacción' : 'View transaction'} ↗
            </a>
          ),
        })
      } else if (data?.bonus && data.bonus.reason) {
        toast({ title: lang === 'es' ? `Bono no enviado: ${data.bonus.reason}` : `Bonus not sent: ${data.bonus.reason}`, variant: 'destructive' })
      }
      onSaved()
    } catch (e: any) {
      setMsg(e.message || 'Error')
    }
    setSaving(false)
  }

  // R-#281: los controles de iglesia (asignarla, su rol y crearla a partir de lo
  // declarado) solo aplican a cristianos (usuario.religion_id = 2, ver
  // doc/church-registration.md). El lugar de culto declarado se conserva para todos.
  const isChristian = Number(form.religion_id) === 2

  return (
    <Modal title={`${t('editUser')}: ${user.nombre || user.nusuario || user.id}`} onClose={onClose}>
      <div className="space-y-4">
        {user.profilescore != null && (
          <p className="text-sm text-gray-600">{t('score')}: <span className="font-bold">{user.profilescore}</span></p>
        )}
        <p className="text-sm">
          <a href={`/${lang}/user/${user.id}`} target="_blank" rel="noopener noreferrer"
            className="text-blue-600 hover:underline">
            {lang === 'es' ? 'Ver perfil público' : 'View public profile'} →
          </a>
        </p>
        <div>
          <h4 className="text-sm font-semibold text-gray-700 mb-2">{t('profileFields')}</h4>
          <div className="grid grid-cols-2 gap-2">
            <InputField label={t('name')} value={form.nombre} onChange={v => setF('nombre', v)} />
            <div>
              <label className="block text-xs text-gray-500 mb-0.5">{lang === 'es' ? 'Nombre público' : 'Display name'}</label>
              <div data-testid="user-display-name"
                className="w-full border rounded px-2 py-1 text-sm text-gray-500 bg-gray-50">
                {user.nusuario || '—'}
              </div>
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-0.5">{lang === 'es' ? 'País' : 'Country'}</label>
              <CountrySelect value={form.pais_id || null} onChange={v => setF('pais_id', String(v || ''))} lang={lang} />
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-0.5">{lang === 'es' ? 'Religión' : 'Religion'}</label>
              <ReligionSelect value={form.religion_id ? Number(form.religion_id) : null} onChange={v => setF('religion_id', String(v || ''))} lang={lang} />
            </div>
            {isChristian && (
            <div data-testid="position-gaza">
              <label className="block text-xs text-gray-500 mb-0.5">
                {lang === 'es' ? 'Posición sobre Israel y Gaza (sionismo)' : 'Position on Israel and Gaza (Zionism)'}
              </label>
              <div className="flex gap-3">
                <label className="flex items-center gap-1 text-sm cursor-pointer">
                  <input type="radio" name="position_israel_gaza" checked={form.position_israel_gaza === 'yes'}
                    onChange={() => setF('position_israel_gaza', 'yes')} className="rounded" />
                  {lang === 'es' ? 'Sí' : 'Yes'}
                </label>
                <label className="flex items-center gap-1 text-sm cursor-pointer">
                  <input type="radio" name="position_israel_gaza" checked={form.position_israel_gaza === 'no'}
                    onChange={() => setF('position_israel_gaza', 'no')} className="rounded" />
                  No
                </label>
                <label className="flex items-center gap-1 text-sm cursor-pointer">
                  <input type="radio" name="position_israel_gaza" checked={form.position_israel_gaza !== 'yes' && form.position_israel_gaza !== 'no'}
                    onChange={() => setF('position_israel_gaza', '')} className="rounded" />
                  <span className="text-gray-400">{lang === 'es' ? 'Sin responder' : 'Unanswered'}</span>
                </label>
              </div>
            </div>
            )}
            <InputField label="Email" value={form.email} onChange={v => setF('email', v)} />
            <InputField label="WhatsApp" value={form.whatsapp} onChange={v => setF('whatsapp', v)} />
            <InputField label="Telegram" value={form.telegram} onChange={v => setF('telegram', v)} />
            <div>
              <label className="block text-xs text-gray-500 mb-0.5">{lang === 'es' ? 'Nombre Pasaporte' : 'Passport Name'}</label>
              <div className="flex items-center gap-2">
                <InputField label="" value={form.passport_name} onChange={v => setF('passport_name', v)} />
                <label className="flex items-center gap-1 text-xs cursor-pointer shrink-0" title={lang === 'es' ? 'Copiar de Nombre' : 'Copy from Name'}>
                  <input type="checkbox" checked={form.passport_name === form.nombre && !!form.nombre}
                    onChange={() => setF('passport_name', form.passport_name === form.nombre ? '' : (form.nombre || ''))} className="rounded" />
                  <span className="text-gray-400">= {t('name')}</span>
                </label>
              </div>
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-0.5">{lang === 'es' ? 'Nacionalidad Pasaporte' : 'Passport Nationality'}</label>
              <div className="flex items-center gap-2">
                <CountrySelect value={form.passport_nationality || null} onChange={v => setF('passport_nationality', String(v || ''))} lang={lang} />
                <label className="flex items-center gap-1 text-xs cursor-pointer shrink-0" title={lang === 'es' ? 'Copiar de País' : 'Copy from Country'}>
                  <input type="checkbox" checked={String(form.passport_nationality || '') === String(form.pais_id || '') && !!form.pais_id}
                    onChange={() => setF('passport_nationality', String(form.passport_nationality || '') === String(form.pais_id || '') ? '' : String(form.pais_id || ''))} className="rounded" />
                  <span className="text-gray-400">= {lang === 'es' ? 'País' : 'Country'}</span>
                </label>
              </div>
            </div>
          </div>
        </div>
        {form.church_id ? (
          // Iglesia ya registrada: solo los datos canónicos (nombre y ubicación).
          <div className="bg-gray-50 border rounded p-3 text-sm" data-testid="user-church-registered">
            <p className="text-xs text-gray-500 mb-1">{lang === 'es' ? 'Iglesia registrada' : 'Registered church'}</p>
            <p><strong>{lang === 'es' ? 'Nombre' : 'Name'}:</strong> {registeredChurch?.name || '…'}</p>
            <p><strong>{lang === 'es' ? 'Ciudad' : 'City'}:</strong> {registeredChurch?.city_name || registeredChurch?.city_db_name || '…'}</p>
            {registeredChurch?.country_name ? <p><strong>{lang === 'es' ? 'País' : 'Country'}:</strong> {registeredChurch.country_name}</p> : null}
            {registeredChurch?.pastor_name ? <p><strong>{t('pastor')}:</strong> {registeredChurch.pastor_name}</p> : null}
            {registeredChurch?.pastor_whatsapp ? <p><strong>WhatsApp:</strong> {registeredChurch.pastor_whatsapp}</p> : null}
          </div>
        ) : (
          // Iglesia aún no registrada: la declaración del usuario, más el contacto
          // del pastor para poder crearla.
          <>
            <div>
              <label className="block text-xs text-gray-500 mb-0.5">{lang === 'es' ? 'Ciudad del Lugar de Culto' : 'City of Place of Worship'}</label>
              <TownAutocomplete
                value={form.place_of_worship_location || ''}
                cityId={form.city_id ? Number(form.city_id) : null}
                countryId={form.pais_id ? Number(form.pais_id) : null}
                lang={lang}
                placeholder={lang === 'es'
                  ? 'Escribe al menos 2 letras y elige de la lista (ej: Free… → Freetown)'
                  : 'Type at least 2 letters and pick from the list (e.g. Free… → Freetown)'}
                onChange={(cityId, cityName) => {
                  setF('place_of_worship_location', cityName)
                  setF('city_id', cityId != null ? String(cityId) : '')
                  if (isChecked('verified_place_of_worship')) setF('verified_place_of_worship', '')
                }}
              />
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-0.5">{lang === 'es' ? 'Lugar de Culto' : 'Place of Worship'}</label>
              <input type="text" value={form.place_of_worship || ''} onChange={e => setF('place_of_worship', e.target.value)}
                className="w-full border rounded px-2 py-1 text-sm text-gray-900 bg-white"
                placeholder={lang === 'es' ? 'Nombre de iglesia/mezquita...' : 'Church/mosque name...'} />
            </div>
            <div className="bg-blue-50 border border-blue-200 rounded p-3 text-sm space-y-2" data-testid="user-pastor-info">
              <p className="text-xs text-gray-500">{lang === 'es' ? 'Pastor (iglesia aún no registrada)' : 'Pastor (church not registered yet)'}</p>
              <div>
                <label className="block text-xs text-gray-500 mb-0.5">{lang === 'es' ? 'Nombre del pastor' : 'Pastor name'}</label>
                <input
                  type="text"
                  data-testid="user-pastor-name"
                  value={form.pastor_name || ''}
                  onChange={e => setF('pastor_name', e.target.value)}
                  className="w-full border rounded px-2 py-1 text-sm text-gray-900 bg-white"
                />
              </div>
              <div>
                <label className="block text-xs text-gray-500 mb-0.5">{lang === 'es' ? 'WhatsApp del pastor' : 'Pastor WhatsApp'}</label>
                <input
                  type="text"
                  data-testid="user-pastor-whatsapp"
                  value={form.pastor_whatsapp || ''}
                  onChange={e => setF('pastor_whatsapp', e.target.value)}
                  className="w-full border rounded px-2 py-1 text-sm text-gray-900 bg-white"
                />
              </div>
            </div>
          </>
        )}
        {isChristian && (
          <div data-testid="church-assign">
            <label className="block text-xs text-gray-500 mb-0.5">{lang === 'es' ? 'Asignar Iglesia' : 'Assign Church'}</label>
            <ChurchSelector
              value={form.church_id ? Number(form.church_id) : null}
              countryId={form.pais_id ? Number(form.pais_id) : null}
              cityId={null}
              lang={lang}
              refreshKey={churchRefresh}
              onChange={(id, name) => {
                setF('church_id', String(id || ''))
                if (name) setF('place_of_worship', name)
              }}
            />
          </div>
        )}
        {(() => {
          const hasChurchName = form.place_of_worship
          const countryId = form.pais_id ? Number(form.pais_id) : null
          // El contacto del pastor ya no es requisito para ofrecer crearla: el pastor
          // puede no haberlo declarado (y ahora se muestra en su propio bloque).
          // Lo que la iglesia necesita es nombre y país.
          // R-#281: crear la iglesia a partir de lo declarado solo aplica a cristianos.
          if (!isChristian || !hasChurchName || !countryId || form.church_id) return null
          return (
            <div className="bg-yellow-50 border border-yellow-200 rounded p-3" data-testid="church-create">
              <p className="text-xs text-gray-700 mb-2">
                {lang === 'es'
                  ? 'El usuario suministró esta información de iglesia. ¿Crearla?'
                  : 'User supplied this church info. Create it?'}
              </p>
              <div className="text-xs text-gray-600 space-y-0.5 mb-2">
                <p><strong>{lang === 'es' ? 'Iglesia' : 'Church'}:</strong> {form.place_of_worship}</p>
                {form.place_of_worship_location && <p><strong>{lang === 'es' ? 'Ciudad' : 'City'}:</strong> {form.place_of_worship_location}</p>}
                {form.pastor_name && <p><strong>{t('pastor')}:</strong> {form.pastor_name}</p>}
                {form.pastor_whatsapp && <p><strong>WhatsApp:</strong> {form.pastor_whatsapp}</p>}
              </div>
              <button
                type="button"
                disabled={creatingChurch}
                onClick={async () => {
                  setCreatingChurch(true)
                  try {
                    const data = await adminFetch('/api/admin/churches', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        name: form.place_of_worship,
                        pastor_name: form.pastor_name,
                        pastor_whatsapp: form.pastor_whatsapp,
                        denomination: form.denomination || null,
                        country_id: countryId,
                        city_name: form.place_of_worship_location || null,
                      }),
                    })
                    const church = data.church
                    setF('church_id', String(church.id))
                    setF('place_of_worship', church.name)
                    setChurchRefresh(r => r + 1)
                    setMsg(lang === 'es' ? 'Iglesia creada y asignada' : 'Church created & assigned')
                  } catch (e: any) {
                    const msg = e.message || String(e)
                    if (msg.includes('401') || msg.includes('403')) {
                      setMsg(lang === 'es'
                        ? 'Error de autenticación. Intenta desconectar y reconectar tu billetera.'
                        : 'Auth error. Try disconnecting and reconnecting your wallet.')
                    } else {
                      setMsg(msg || 'Error')
                    }
                  }
                  setCreatingChurch(false)
                }}
                className="px-3 py-1.5 text-xs bg-green-600 text-white rounded hover:bg-green-700 disabled:opacity-50"
              >
                {creatingChurch
                  ? (lang === 'es' ? 'Creando...' : 'Creating...')
                  : (lang === 'es' ? 'Crear Iglesia' : 'Create Church')}
              </button>
            </div>
          )
        })()}
        <div className="grid grid-cols-2 gap-2">
          <InputField label={lang === 'es' ? 'Entrevista Propuesta' : 'Proposed Interview'} value={form.proposed_date_of_interview || ''} onChange={v => setF('proposed_date_of_interview', v)} type="datetime-local" />
          <InputField label={lang === 'es' ? 'Entrevista Realizada' : 'Conducted Interview'} value={form.conducted_date_of_interview || ''} onChange={v => setF('conducted_date_of_interview', v)} type="datetime-local" />
        </div>
        {isChristian && (
          <div data-testid="church-role">
            <label className="block text-xs text-gray-500 mb-0.5">{lang === 'es' ? 'Rol en Iglesia' : 'Church Role'}</label>
            <ChurchRoleSelect value={form.church_relationship || null} onChange={v => setF('church_relationship', v || '')} lang={lang} />
          </div>
        )}
        {(form.church_relationship === 'pastor' || form.church_relationship === 'co_pastor') && (
          // R-#152/R-#192: el registro de la iglesia lo declara el pastor (o co-pastor)
          // desde su perfil; aquí el verificador lo revisa (y se copia a la iglesia al
          // asignarla). El pastor lo declara, el verificador no lo reemplaza.
          <div className="bg-gray-50 border rounded p-3 space-y-2" data-testid="user-pastor-registration">
            <p className="text-xs text-gray-500">{lang === 'es' ? 'Registro de la iglesia (lo declara el pastor; el verificador puede corregirlo)' : 'Church registration (declared by the pastor; the verifier can correct it)'}</p>
            <label className="block text-xs text-gray-500">{lang === 'es' ? 'Número de registro' : 'Registration number'}
              <input type="text" data-testid="user-registration" value={form.registration || ''}
                onChange={e => setF('registration', e.target.value)}
                className="mt-0.5 w-full border rounded px-2 py-1 text-sm text-gray-900 bg-white" />
            </label>
            <label className="block text-xs text-gray-500">{lang === 'es' ? 'Denominación' : 'Denomination'}
              <input type="text" data-testid="user-denomination" value={form.denomination || ''}
                onChange={e => setF('denomination', e.target.value)}
                className="mt-0.5 w-full border rounded px-2 py-1 text-sm text-gray-900 bg-white" />
            </label>
            <PhotoUpload
              label={lang === 'es' ? 'Documento de registro' : 'Registration document'}
              existingPath={registrationPhoto}
              userId={user.id}
              side="registration"
              lang={lang}
              onUploaded={(path) => setRegistrationPhoto(path || null)}
            />
            {registrationPhoto ? (
              <button type="button" data-testid="user-registration-delete"
                onClick={() => { void handleDeleteRegistration() }}
                className="text-xs text-red-600 hover:underline">
                {lang === 'es' ? 'Eliminar documento' : 'Delete document'}
              </button>
            ) : null}
          </div>
        )}
        <div>
          <h4 className="text-sm font-semibold text-gray-700 mb-2">{t('verifiedFields')}</h4>
          <div className="space-y-1.5 max-h-48 overflow-y-auto">
            {VERIFIED_FIELDS.map(f => {
              // Location fields: show only the relevant set per country type
              const isLocationField = f.key === 'verified_city_id'
              const isWorshipLoc = f.key === 'verified_place_of_worship_location'
              const hasCentroPoblado = form.city_id && String(form.city_id) !== ''
              if (isLocationField && !hasCentroPoblado) return null
              if (isWorshipLoc && hasCentroPoblado) return null
              if (!f.source) return null

              return (
                <label key={f.key} className="flex items-center gap-2 text-sm cursor-pointer hover:bg-gray-50 rounded px-2 py-1">
                  <input type="checkbox" checked={isChecked(f.key)} onChange={() => toggle(f.key, f.source || undefined)} className="rounded" />
                  <span>{lang === 'es' ? f.labelEs : f.labelEn}</span>
                  {isChecked(f.key) ? <span className="text-xs text-green-600 ml-auto">{String(form[f.key] || '').slice(0, 20)}</span> : null}
                </label>
              )
            })}
          </div>
        </div>
        <div className="border-t pt-3">
          <h4 className="text-sm font-semibold text-gray-700 mb-2">{lang === 'es' ? 'Documentos de Identidad' : 'ID Documents'}</h4>
          <div className="space-y-2">
            <PhotoUpload
              label={lang === 'es' ? 'Foto Frontal' : 'Front Photo'}
              existingPath={(user as any).id_photo_front || null}
              userId={user.id}
              side="front"
              lang={lang}
            />
            <PhotoUpload
              label={lang === 'es' ? 'Foto Reverso' : 'Back Photo'}
              existingPath={(user as any).id_photo_back || null}
              userId={user.id}
              side="back"
              lang={lang}
            />
          </div>
        </div>
        {/* Referidos (R-#163): el código propio (como referidor), quién lo refirió y la
            corrección del referidor. El código no se edita: ya viaja en enlaces enviados. */}
        <div className="border-t pt-3" data-testid="user-referral">
          <h4 className="text-sm font-semibold text-gray-700 mb-2">{lang === 'es' ? 'Referidos' : 'Referrals'}</h4>
          <p className="text-xs text-gray-600 mb-1">
            {lang === 'es' ? 'Código como referidor: ' : 'Code as referrer: '}
            <span className="font-mono">{user.referral?.code || '-'}</span>
            <span className="ml-1 text-gray-400">{lang === 'es' ? '(no editable)' : '(read-only)'}</span>
          </p>
          <p className="text-xs text-gray-600 mb-2" data-testid="user-referred-by">
            {lang === 'es' ? 'Referido por: ' : 'Referred by: '}
            {user.referral?.referrer
              ? `#${user.referral.referrer.id} ${user.referral.referrer.nusuario || ''}${user.referral.referrer.nombre ? ` (${user.referral.referrer.nombre})` : ''}`
              : (lang === 'es' ? 'sin referidor' : 'none')}
          </p>
          {((user.referral?.rewards_paid?.count) ?? 0) > 0 && (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1 mb-2" data-testid="user-referral-paid">
              {lang === 'es'
                ? `Ese referidor ya recibió ${(user.referral?.rewards_paid?.count) ?? 0} recompensa(s): cambiar el referidor no las mueve, solo cambia a quién se le pagará lo futuro.`
                : `That referrer already received ${(user.referral?.rewards_paid?.count) ?? 0} reward(s): changing the referrer does not move them, it only changes who gets the future ones.`}
            </p>
          )}
          <label className="block text-xs text-gray-600 mb-1">
            {lang === 'es'
              ? 'Cambiar referidor (id, usuario o código; vacío = sin referidor)'
              : 'Change referrer (id, username or code; empty = none)'}
          </label>
          <input
            type="text"
            data-testid="user-referrer"
            value={form.referrer || ''}
            onChange={(e) => setF('referrer', e.target.value)}
            className="w-full border rounded px-2 py-1 text-sm font-mono"
          />
        </div>
        {/* R-#265: billeteras de la cuenta y credenciales; el verificador puede revocar
            el SBT de una billetera perdida o comprometida y re-acuñarlo a otra de la
            misma cuenta. R-#325: también puede enlazar una nueva billetera in-app. */}
        <AdminCredentialsSection
          lang={lang}
          userId={user.id}
          userLabel={user.nombre || user.nusuario || `#${user.id}`}
          wallets={accountWallets}
          credentials={accountCredentials}
        />
        {msg && <p className={`text-sm text-center ${msg === t('saveSuccess') ? 'text-green-600' : 'text-red-600'}`}>{msg}</p>}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="px-3 py-1.5 text-sm border rounded hover:bg-gray-50">{t('cancel')}</button>
          <button onClick={handleSave} disabled={saving} className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50">
            {saving ? (lang === 'es' ? 'Guardando...' : 'Saving...') : t('save')}
          </button>
        </div>
      </div>
    </Modal>
  )
}

/* ── Church Edit Modal ── */

export function ChurchEditModal({ lang, t, church, onClose, onSaved }: { lang: string; t: TFunc; church: ChurchItem; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<Record<string, any>>({})
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [msg, setMsg] = useState('')
  const { toast } = useToast()
  const [memberCount, setMemberCount] = useState<number | null>(null)
  const [members, setMembers] = useState<{ id: number; nombre: string }[]>([])

  useEffect(() => {
    setForm({
      name: church.name || '', pastor_name: church.pastor_name || '', pastor_whatsapp: church.pastor_whatsapp || '',
      pastor_telegram: church.pastor_telegram || '', city_name: church.city_name || '', denomination: church.denomination || '',
      registration: church.registration || '', registration_photo: church.registration_photo || '', registration_verified: !!church.registration_verified,
      cluster_wallet: church.cluster_wallet || '',
    })
    // Fetch church members
    adminFetch(`/api/admin/users?church_id=${church.id}`)
      .then(d => {
        const list = d.users || []
        setMembers(list.slice(0, 10))
        setMemberCount(list.length)
      })
      .catch(() => { setMemberCount(null); setMembers([]) })
  }, [church])

  const setF = (key: string, val: any) => setForm(f => ({ ...f, [key]: val }))

  // Cambiar `cluster_wallet` con saldo en el fondo deja los fondos viejos en la
  // billetera anterior: la API responde 409 y aquí se pide confirmación explícita antes
  // de reintentar con `confirmMigrate` (R-#161 §riesgos, R-#220 §4).
  const handleSave = async (extra: Record<string, unknown> = {}) => {
    setSaving(true)
    try {
      const data = await adminFetch(`/api/admin/church/${church.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, ...extra }) })
      if (data?.bonus?.awarded) {
        toast({
          title: lang === 'es' ? '✅ Bono de 22 SLEARN enviado al pastor' : '✅ 22 SLEARN bonus sent to pastor',
          description: (
            <a href={txExplorerUrl(data.bonus.hash)} target="_blank" rel="noopener noreferrer" className="underline">
              {lang === 'es' ? 'Ver transacción' : 'View transaction'} ↗
            </a>
          ),
        })
      } else if (data?.bonus && data.bonus.reason) {
        toast({ title: lang === 'es' ? `Bono no enviado: ${data.bonus.reason}` : `Bonus not sent: ${data.bonus.reason}`, variant: 'destructive' })
      }
      setMsg(t('saveSuccess'))
      setTimeout(onSaved, 800)
    } catch (e: any) {
      const text = e?.message || 'Error'
      if (text === 'gd_fields_locked' || String(extra?.code || '') === 'gd_fields_locked') {
        toast({
          title: lang === 'es'
            ? 'La billetera está fija mientras la presentación esté con pdJ o con Global Disciples'
            : 'The wallet is fixed while the presentation is with pdJ or with Global Disciples',
          variant: 'destructive',
        })
      } else if (!extra.confirmMigrate && text === 'cluster_wallet_has_funds') {
        const ok = window.confirm(lang === 'es'
          ? 'Esta billetera de clúster ya tiene fondos. Cambiarla NO los mueve: quedarán en la billetera anterior. ¿Cambiarla de todos modos?'
          : 'This cluster wallet already holds funds. Changing it does NOT move them: they stay in the previous wallet. Change it anyway?')
        setSaving(false)
        if (ok) await handleSave({ confirmMigrate: true })
        return
      }
      setMsg(text)
    }
    setSaving(false)
  }

  const handleDelete = async () => {
    if (!confirm(t('deleteConfirm'))) return
    setDeleting(true)
    try {
      await adminFetch(`/api/admin/church/${church.id}`, { method: 'DELETE' })
      onSaved()
    } catch (e: any) {
      setMsg(e.message || 'Error')
    }
    setDeleting(false)
  }

  const handleDeletePhoto = async () => {
    try {
      await adminFetch(`/api/admin/church/${church.id}/registration-photo`, { method: 'DELETE' })
      setF('registration_photo', '')
      setMsg(t('saveSuccess'))
    } catch (e: any) {
      setMsg(e.message || 'Error')
    }
  }

  return (
    <Modal title={`${t('editChurch')}: ${church.name || church.id}`} onClose={onClose}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <InputField label={t('name')} value={form.name} onChange={v => setF('name', v)} />
          <InputField label={t('city')} value={form.city_name} onChange={v => setF('city_name', v)} />
          <InputField label={t('pastor')} value={form.pastor_name} onChange={v => setF('pastor_name', v)} />
          <InputField label="WhatsApp" value={form.pastor_whatsapp} onChange={v => setF('pastor_whatsapp', v)} />
          <InputField label="Telegram" value={form.pastor_telegram} onChange={v => setF('pastor_telegram', v)} />
          <InputField label={t('denomination')} value={form.denomination} onChange={v => setF('denomination', v)} />
          <InputField label={lang === 'es' ? 'Registro' : 'Registration'} value={form.registration} onChange={v => setF('registration', v)} />
          <InputField
            label={lang === 'es' ? 'Billetera del clúster' : 'Cluster wallet'}
            value={form.cluster_wallet}
            onChange={v => setF('cluster_wallet', v)}
            disabled={!!church.cluster_wallet_locked}
          />
          {church.cluster_wallet_locked && (
            <p className="text-xs text-amber-700 -mt-1">
              {lang === 'es'
                ? `Fija: el clúster está en presentación a Global Disciples (${church.cluster_gd_status}). Un caso extremo se resuelve con soporte, tocando la base de datos.`
                : `Fixed: the cluster presentation is with Global Disciples (${church.cluster_gd_status}). An extreme case is handled by support, editing the database.`}
            </p>
          )}
        </div>
        <p className="text-[11px] text-amber-700">
          {lang === 'es'
            ? 'Usa un multisig. Cambiar la billetera después de recibir fondos no mueve el fondo ya acreditado a la dirección anterior.'
            : 'Use a multisig. Changing the wallet after funds arrive does not move the fund already credited to the old address.'}
        </p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={!!form.registration_verified} onChange={e => setF('registration_verified', e.target.checked)} className="rounded" />
          <span>{lang === 'es' ? 'Registro Verificado' : 'Registration Verified'}</span>
        </label>
        <div>
          <label className="block text-xs text-gray-500 mb-1">{lang === 'es' ? 'Documento de Registro' : 'Registration Document'}</label>
          {form.registration_photo ? (
            <div className="flex items-center gap-2 mb-1">
              <span className="text-xs text-green-600">✅ {lang === 'es' ? 'Documento subido' : 'Document uploaded'}</span>
              <a
                href={`/api/admin/church/${church.id}/registration-photo?${adminAuthParams()}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-blue-600 hover:underline"
              >
                {lang === 'es' ? 'Ver' : 'View'}
              </a>
              <button type="button" onClick={handleDeletePhoto} className="text-xs text-red-600 hover:underline">
                {lang === 'es' ? 'Eliminar' : 'Delete'}
              </button>
            </div>
          ) : (
            <p className="text-xs text-gray-400 mb-1">{lang === 'es' ? 'Sin documento' : 'No document'}</p>
          )}
          <input type="file" accept="image/*,.pdf" onChange={async (e) => {
            const file = e.target.files?.[0]
            if (!file) return
            const fd = new FormData()
            fd.append('photo', file)
            const res = await adminFetch(`/api/admin/church/${church.id}/registration-photo`, { method: 'POST', body: fd })
            if (res.ok) { setF('registration_photo', res.path || 'church/' + church.id + '/registration.' + (file.name.split('.').pop() || 'jpg')); setMsg(t('saveSuccess')) }
            else setMsg('Error uploading document')
          }} className="text-xs" />
        </div>
        {memberCount !== null && memberCount > 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded p-2 text-xs">
            <p className="font-medium text-amber-800 mb-1">
              {lang === 'es'
                ? `${memberCount} miembro(s) en esta iglesia:`
                : `${memberCount} member(s) in this church:`}
            </p>
            <div className="max-h-24 overflow-y-auto space-y-0.5">
              {members.map(m => (
                <span key={m.id} className="block">
                  {m.nombre || `User #${m.id}`}
                </span>
              ))}
            </div>
          </div>
        )}
        {msg && <p className={`text-sm text-center ${msg === t('saveSuccess') ? 'text-green-600' : 'text-red-600'}`}>{msg}</p>}
        <div className="flex justify-between">
          <button onClick={handleDelete} disabled={deleting} className="px-3 py-1.5 text-sm border border-red-300 text-red-600 rounded hover:bg-red-50 disabled:opacity-50">
            {deleting ? (lang === 'es' ? 'Eliminando...' : 'Deleting...') : t('delete')}
          </button>
          <div className="flex gap-2">
            <button onClick={onClose} className="px-3 py-1.5 text-sm border rounded hover:bg-gray-50">{t('cancel')}</button>
            <button onClick={() => handleSave()} disabled={saving} className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50">
              {saving ? (lang === 'es' ? 'Guardando...' : 'Saving...') : t('save')}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
