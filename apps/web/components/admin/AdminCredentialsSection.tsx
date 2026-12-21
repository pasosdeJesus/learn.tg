'use client'

import { useEffect, useState } from 'react'
import { adminFetch } from '@/lib/admin-fetch'
import { Button } from '@/components/ui/button'

export interface AdminWalletItem {
  id: number
  billetera: string
  linked_at?: string | null
}

export interface AdminCredentialItem {
  token_id: number
  course_id: number
  course_name?: string | null
  billetera?: string | null
  revoked_at?: string | null
  emitted_at?: string | null
}

interface AdminCredentialsSectionProps {
  lang: string
  userId: number
  userLabel?: string
  wallets: AdminWalletItem[]
  credentials: AdminCredentialItem[]
}

function short(address?: string | null): string {
  if (!address) return '—'
  return `${address.slice(0, 6)}…${address.slice(-4)}`
}

const LINK_ERROR_TEXT: Record<string, { en: string; es: string }> = {
  'invalid-address': {
    en: 'Enter a valid 0x wallet address.',
    es: 'Ingresa una dirección 0x válida.',
  },
  'wallet-owned-by-other': {
    en: 'That wallet already belongs to another account.',
    es: 'Esa billetera ya pertenece a otra cuenta.',
  },
  'duplicate-has-value': {
    en: 'The temporary account already holds value and cannot be absorbed automatically.',
    es: 'La cuenta temporal ya tiene valor y no se puede absorber automáticamente.',
  },
  'duplicate-verified': {
    en: 'The wallet belongs to a verified account; it was not linked.',
    es: 'La billetera pertenece a una cuenta verificada; no se enlazó.',
  },
  'duplicate-is-verifier': {
    en: 'The wallet belongs to a verifier account; it was not linked.',
    es: 'La billetera pertenece a una cuenta verificadora; no se enlazó.',
  },
  'duplicate-disabled': {
    en: 'The temporary account is disabled.',
    es: 'La cuenta temporal está deshabilitada.',
  },
  'survivor-disabled': {
    en: 'The target account is disabled.',
    es: 'La cuenta destino está deshabilitada.',
  },
  'survivor-not-verified': {
    en: 'The target account is not verified.',
    es: 'La cuenta destino no está verificada.',
  },
  'user-not-found': {
    en: 'User not found.',
    es: 'Usuario no encontrado.',
  },
  'no-wallets': {
    en: 'The temporary account has no wallet to move.',
    es: 'La cuenta temporal no tiene billetera que mover.',
  },
}

function linkErrorText(code: string, es: boolean): string {
  const entry = LINK_ERROR_TEXT[code]
  if (entry) return es ? entry.es : entry.en
  return es
    ? `No se pudo enlazar la billetera: ${code || 'error desconocido'}`
    : `Could not link the wallet: ${code || 'unknown error'}`
}

/**
 * Billeteras y credenciales de una cuenta (R-#265 §3.5/§3.7).
 *
 * La credencial sigue a la **billetera** que completó el curso. Si esa billetera se
 * pierde o se compromete, el verificador revoca el SBT y lo re-acuña a otra billetera
 * **de la misma cuenta**; ambas acciones quedan en `userevent`
 * (`/api/admin/credentials/revoke|re-mint`). Un SBT es soulbound: quien roba la llave
 * no puede moverlo, pero sí quedarse como su titular.
 */
export function AdminCredentialsSection({
  lang,
  userId,
  userLabel,
  wallets,
  credentials,
}: AdminCredentialsSectionProps) {
  const [rows, setRows] = useState<AdminCredentialItem[]>(credentials)
  const [walletList, setWalletList] = useState<AdminWalletItem[]>(wallets)
  const [busy, setBusy] = useState<number | null>(null)
  const [message, setMessage] = useState('')
  const [targets, setTargets] = useState<Record<number, string>>({})
  const [newWallet, setNewWallet] = useState('')
  const [linkConfirming, setLinkConfirming] = useState(false)
  const [linking, setLinking] = useState(false)
  const [linkError, setLinkError] = useState('')
  const [linkMessage, setLinkMessage] = useState('')

  const es = lang === 'es'

  // El modal pide las billeteras/credenciales al abrirse: cuando llegan, la sección
  // debe reflejarlas (el estado local solo guarda las acciones hechas aquí).
  useEffect(() => { setRows(credentials) }, [credentials])
  useEffect(() => { setWalletList(wallets) }, [wallets])

  function startLink() {
    const value = newWallet.trim()
    setLinkError('')
    setLinkMessage('')
    if (!/^0x[0-9a-fA-F]{40}$/.test(value)) {
      setLinkError(linkErrorText('invalid-address', es))
      return
    }
    setLinkConfirming(true)
  }

  async function confirmLink() {
    setLinking(true)
    setLinkError('')
    setLinkMessage('')
    try {
      const result = await adminFetch<{
        wallets?: AdminWalletItem[]
        action?: string
      }>(`/api/admin/user/${userId}/wallets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: newWallet.trim() }),
      })
      if (Array.isArray(result.wallets)) setWalletList(result.wallets)
      setNewWallet('')
      setLinkConfirming(false)
      setLinkMessage(
        result.action === 'absorbed-duplicate'
          ? (es ? 'Billetera enlazada y cuenta temporal absorbida.' : 'Wallet linked and temporary account absorbed.')
          : result.action === 'already-linked'
            ? (es ? 'Esa billetera ya estaba enlazada a esta cuenta.' : 'That wallet was already linked to this account.')
            : (es ? 'Billetera enlazada.' : 'Wallet linked.'),
      )
    } catch (error) {
      setLinkError(linkErrorText(error instanceof Error ? error.message : '', es))
    } finally {
      setLinking(false)
    }
  }

  async function revoke(row: AdminCredentialItem) {
    setBusy(row.token_id)
    setMessage('')
    try {
      await adminFetch('/api/admin/credentials/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          tokenId: row.token_id,
          wallet: row.billetera || undefined,
        }),
      })
      setRows((current) =>
        current.map((entry) =>
          entry.token_id === row.token_id
            ? { ...entry, revoked_at: new Date().toISOString() }
            : entry,
        ),
      )
      setMessage(es ? 'Credencial revocada.' : 'Credential revoked.')
    } catch (error) {
      setMessage(
        `${es ? 'No se pudo revocar' : 'Could not revoke'}: ${error instanceof Error ? error.message : String(error)}`,
      )
    } finally {
      setBusy(null)
    }
  }

  async function remint(row: AdminCredentialItem) {
    const target = targets[row.token_id]
    if (!target) return
    setBusy(row.token_id)
    setMessage('')
    try {
      const result = await adminFetch<{ txHash?: string | null; alreadyHeld?: boolean }>(
        '/api/admin/credentials/re-mint',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, courseId: row.course_id, wallet: target }),
        },
      )
      setRows((current) =>
        current.map((entry) =>
          entry.token_id === row.token_id
            ? { ...entry, billetera: target.toLowerCase(), revoked_at: null }
            : entry,
        ),
      )
      setMessage(
        result?.alreadyHeld
          ? (es ? 'Esa billetera ya tenía la credencial en cadena.' : 'That wallet already held the credential on-chain.')
          : (es ? 'Credencial re-acuñada.' : 'Credential re-minted.'),
      )
    } catch (error) {
      setMessage(
        `${es ? 'No se pudo re-acuñar' : 'Could not re-mint'}: ${error instanceof Error ? error.message : String(error)}`,
      )
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="mt-6 border-t pt-4" data-testid="admin-credentials">
      <h4 className="text-sm font-semibold text-gray-700 mb-2">
        {es ? 'Billeteras y credenciales' : 'Wallets and credentials'}
      </h4>

      {walletList.length > 0 && (
        <ul className="mb-3 flex flex-wrap gap-2" data-testid="admin-wallets">
          {walletList.map((wallet) => (
            <li
              key={wallet.id}
              className="rounded bg-gray-100 px-2 py-1 font-mono text-xs text-gray-700"
              title={wallet.billetera}
            >
              {short(wallet.billetera)}
            </li>
          ))}
        </ul>
      )}

      <div className="mb-4 rounded border border-gray-200 p-2" data-testid="admin-wallet-link">
        <p className="mb-1 text-xs font-medium text-gray-700">
          {es ? 'Enlazar billetera in-app' : 'Link in-app wallet'}
        </p>
        <div className="flex gap-2">
          <input
            data-testid="admin-wallet-link-input"
            type="text"
            value={newWallet}
            onChange={(event) => {
              setNewWallet(event.target.value)
              setLinkConfirming(false)
              setLinkError('')
              setLinkMessage('')
            }}
            placeholder="0x..."
            className="min-w-0 flex-1 rounded border border-gray-300 px-2 py-1 font-mono text-xs"
          />
          <Button
            variant="default"
            size="sm"
            data-testid="admin-wallet-link-submit"
            disabled={linking || !newWallet.trim()}
            onClick={startLink}
            className="text-[11px]"
          >
            {es ? 'Enlazar' : 'Link'}
          </Button>
        </div>
        {linkConfirming && (
          <div
            data-testid="admin-wallet-link-confirm"
            className="mt-2 rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900"
          >
            <p>
              {es
                ? `¿Enlazar ${short(newWallet.trim())} a ${userLabel || `#${userId}`}? Se conservan todos los datos de perfil de la cuenta existente. La billetera podrá acceder a esta cuenta.`
                : `Link ${short(newWallet.trim())} to ${userLabel || `#${userId}`}? All profile data of the existing account is kept. The wallet will access this account.`}
            </p>
            <div className="mt-2 flex gap-2">
              <Button
                variant="default"
                size="sm"
                data-testid="admin-wallet-link-confirm-button"
                disabled={linking}
                onClick={() => { void confirmLink() }}
                className="text-[11px]"
              >
                {linking
                  ? (es ? 'Enlazando...' : 'Linking...')
                  : (es ? 'Confirmar enlace' : 'Confirm link')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                data-testid="admin-wallet-link-cancel"
                disabled={linking}
                onClick={() => setLinkConfirming(false)}
                className="text-[11px]"
              >
                {es ? 'Cancelar' : 'Cancel'}
              </Button>
            </div>
          </div>
        )}
        {linkError && (
          <p className="mt-2 text-[11px] text-red-600" data-testid="admin-wallet-link-error">
            {linkError}
          </p>
        )}
        {linkMessage && (
          <p className="mt-2 text-[11px] text-green-700" data-testid="admin-wallet-link-message">
            {linkMessage}
          </p>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="text-xs text-gray-500">
          {es ? 'Sin credenciales emitidas.' : 'No credentials minted.'}
        </p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {rows.map((row) => (
            <li key={row.token_id} className="py-2 text-xs" data-testid="admin-credential">
              <div className="flex items-center justify-between gap-2">
                <span className="text-gray-700">
                  {row.course_name || (es ? 'Curso' : 'Course')} #{row.course_id} ·{' '}
                  <span className="font-mono">{short(row.billetera)}</span>
                </span>
                {row.revoked_at ? (
                  <span className="rounded bg-red-50 px-2 py-0.5 text-red-600">
                    {es ? 'Revocada' : 'Revoked'}
                  </span>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    data-testid={`admin-credential-revoke-${row.token_id}`}
                    disabled={busy === row.token_id}
                    onClick={() => { void revoke(row) }}
                    className="text-[11px] text-gray-500 hover:text-red-600"
                  >
                    {es ? 'Revocar' : 'Revoke'}
                  </Button>
                )}
              </div>
              {row.revoked_at && walletList.length > 0 && (
                <div className="mt-1 flex items-center gap-2">
                  <select
                    data-testid={`admin-credential-target-${row.token_id}`}
                    value={targets[row.token_id] || ''}
                    onChange={(event) =>
                      setTargets((current) => ({ ...current, [row.token_id]: event.target.value }))
                    }
                    className="rounded border border-gray-300 px-1 py-0.5 font-mono text-[11px]"
                  >
                    <option value="">{es ? 'Billetera destino…' : 'Target wallet…'}</option>
                    {walletList.map((wallet) => (
                      <option key={wallet.id} value={wallet.billetera}>
                        {short(wallet.billetera)}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="default"
                    size="sm"
                    data-testid={`admin-credential-remint-${row.token_id}`}
                    disabled={busy === row.token_id || !targets[row.token_id]}
                    onClick={() => { void remint(row) }}
                    className="text-[11px]"
                  >
                    {es ? 'Re-acuñar' : 'Re-mint'}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {message && (
        <p className="mt-2 text-[11px] text-gray-600" data-testid="admin-credentials-message">
          {message}
        </p>
      )}
    </div>
  )
}
