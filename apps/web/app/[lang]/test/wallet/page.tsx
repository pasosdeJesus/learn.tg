'use client'

import { useMemo, useState } from 'react'
import { useParams } from 'next/navigation'
import { isValidPassword, useInAppWallet } from '@pasosdejesus/m/wallet/next'
import { clearCachedPqSeed, getCachedPqSeed } from '@pasosdejesus/m/wallet'
import { createPqIdentity, linkPqWithProvider } from 'generated-pq-connect'
import { createComponentT } from '@/lib/hooks/useTranslation'
import { signInWithInAppWallet } from '@/lib/in-app-siwe'
import { signInWithPqIdentity } from '@/lib/pq-sign-in'
import { getRpcUrl } from '@/lib/rpc-url'
import {
  clearPqIdentity,
  getStoredPqLink,
  loadPqSeed,
  savePqSeed,
} from '@/lib/in-app-pq'
import { displayWalletAddress } from '@/lib/wallet-display'

export default function WalletTestPage() {
  const params = useParams<{ lang?: string }>()
  const lang = params?.lang === 'es' ? 'es' : 'en'
  const { status, walletInfo, create, importExisting, unlock, lock, remove, getProvider } = useInAppWallet()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [mnemonic, setMnemonic] = useState('')
  const [recovery, setRecovery] = useState<string | null>(null)
  const [pqRecovery, setPqRecovery] = useState<string | null>(null)
  const [pqPassword, setPqPassword] = useState('')
  const [lines, setLines] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  const t = useMemo(() => createComponentT(lang, {
    en: {
      title: 'In-app wallet test page',
      warning: 'Development only. Do not enable in production.',
      status: 'Status',
      password: 'password (8+ characters)',
      passwordConfirm: 'Confirm password',
      create: 'Create wallet',
      import: 'Import wallet',
      mnemonic: 'Mnemonic (import only)',
      unlock: 'Unlock',
      lock: 'Lock',
      signIn: 'Sign in with SIWE',
      signInPq: 'Create and sign in with experimental PQ identity',
      signInPqExisting: 'Sign in with existing PQ identity (experimental)',
      pqPassword: 'Wallet password (encrypts the PQ phrase)',
      remove: 'Delete wallet',
      recovery: 'Wallet recovery phrase (12 words, write it down)',
      pqRecovery: 'Experimental PQ recovery phrase (24 words, write it down)',
      log: 'Log',
      unavailable: 'This page is disabled on the production network.',
    },
    es: {
      title: 'Página de prueba de la billetera de la aplicación',
      warning: 'Solo desarrollo. No habilitar en producción.',
      status: 'Estado',
      password: 'clave (8+ caracteres)',
      passwordConfirm: 'Confirmar password',
      create: 'Crear billetera',
      import: 'Importar billetera',
      mnemonic: 'Mnemónico (solo para importar)',
      unlock: 'Desbloquear',
      lock: 'Bloquear',
      signIn: 'Ingresar con SIWE',
      signInPq: 'Crear e ingresar con identidad PQ experimental',
      signInPqExisting: 'Ingresar con identidad PQ existente (experimental)',
      pqPassword: 'Clave de la billetera (cifra la frase PQ)',
      remove: 'Borrar billetera',
      recovery: 'Frase de recuperación de la billetera (12 palabras, anótala)',
      pqRecovery: 'Frase de recuperación PQ experimental (24 palabras, anótala)',
      log: 'Bitácora',
      unavailable: 'Esta página está deshabilitada en la red de producción.',
    },
  }), [lang])

  const network = process.env.NEXT_PUBLIC_NETWORK || 'celoSepolia'
  const isProductionNetwork = network === 'celo'

  const append = (line: string) => setLines((previous) => [...previous, line])

  async function guarded(action: () => Promise<void>) {
    setBusy(true)
    try {
      await action()
    } catch (error) {
      append(`ERROR ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setBusy(false)
    }
  }

  const onCreate = () => guarded(async () => {
    const result = await create(password)
    setRecovery(result.mnemonic)
    setPassword('')
    setConfirm('')
    append(`OK wallet created ${result.walletInfo.address}`)
  })

  const onImport = () => guarded(async () => {
    const info = await importExisting({ password, mnemonic: mnemonic.trim() })
    setPassword('')
    append(`OK wallet imported ${info.address}`)
  })

  const onUnlock = () => guarded(async () => {
    const info = await unlock(password)
    setPassword('')
    append(`OK wallet unlocked ${info.address}`)
  })

  const onLock = () => guarded(async () => {
    await lock()
    clearCachedPqSeed()
    append('OK wallet locked')
  })

  const onRemove = () => guarded(async () => {
    await remove()
    localStorage.removeItem('learn.tg.sessionAddress')
    clearPqIdentity(walletInfo?.address?.toLowerCase())
    setRecovery(null)
    setPqRecovery(null)
    append('OK wallet deleted')
  })

  const onSignIn = () => guarded(async () => {
    const provider = getProvider(getRpcUrl())
    if (!provider) throw new Error('wallet is not unlocked')
    const address = await signInWithInAppWallet(provider)
    append(`OK signed in as ${address}`)
  })

  const ensureEoaSession = async (provider: ReturnType<typeof getProvider>) => {
    if (!provider) throw new Error('wallet is not unlocked')
    const current = await fetch('/api/auth/session').then((r) => r.json()).catch(() => null)
    if (!current?.address) {
      const eoa = await signInWithInAppWallet(provider)
      append(`OK signed in with EOA as ${eoa}`)
    }
  }

  const onSignInPqCreate = () => guarded(async () => {
    const eoa = walletInfo?.address?.toLowerCase()
    if (!eoa) throw new Error('wallet address is not available')
    if (!isValidPassword(pqPassword)) throw new Error('PQ password must be 8+ characters')
    const provider = getProvider(getRpcUrl())
    if (!provider) throw new Error('wallet is not unlocked')
    await ensureEoaSession(provider)
    const created = await createPqIdentity()
    setPqRecovery(created.mnemonic)
    await savePqSeed(eoa, created.mnemonic, pqPassword)
    const link = await linkPqWithProvider({
      provider,
      walletAddress: eoa,
      identity: created.identity,
      appName: 'Learn.tg',
    })
    if (!link.ok) throw new Error(`pq link failed: ${link.reason}`)
    append(`OK linked PQ ${displayWalletAddress(link.pqAddress, { tipo: 'pq' })}`)
    const address = await signInWithPqIdentity(created.mnemonic)
    append(`OK signed in with leanSPHINCS as ${displayWalletAddress(address, { scheme: 'pq' })}`)
  })

  const onSignInPq = () => guarded(async () => {
    const eoa = walletInfo?.address?.toLowerCase()
    if (!eoa) throw new Error('wallet address is not available')
    const stored = getStoredPqLink(eoa)
    if (!stored) throw new Error('create the experimental PQ identity first')
    let seed = getCachedPqSeed(eoa)
    if (!seed) {
      if (!isValidPassword(pqPassword)) throw new Error('PQ password must be 8+ characters')
      seed = await loadPqSeed(eoa, pqPassword)
    }
    if (!seed) throw new Error('PQ phrase is not stored on this device')
    const address = await signInWithPqIdentity(seed)
    append(`OK signed in with leanSPHINCS as ${displayWalletAddress(address, { scheme: 'pq' })}`)
  })

  if (isProductionNetwork) {
    return (
      <main className="max-w-xl mx-auto px-4 py-16">
        <h1 className="text-2xl font-bold mb-4">{t('title')}</h1>
        <p>{t('unavailable')}</p>
      </main>
    )
  }

  return (
    <main className="max-w-xl mx-auto px-4 py-16" data-testid="wallet-test-page">
      <h1 className="text-2xl font-bold mb-2">{t('title')}</h1>
      <p className="text-sm text-amber-800 bg-amber-100 px-3 py-2 rounded mb-6">
        {t('warning')}
      </p>

      <p className="mb-4">
        {t('status')}: <code data-testid="wallet-status">{status}</code>
        {walletInfo?.address ? (
          <>
            {' '}
            <code data-testid="wallet-address">{walletInfo.address}</code>
          </>
        ) : null}
      </p>

      <div className="flex flex-col gap-3 mb-6">
        {status !== 'unlocked' && (
          <>
            <label className="flex flex-col gap-1">
              {t('password')}
              <input
                type="password"
                inputMode="numeric"
                data-testid="wallet-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="border px-2 py-1"
              />
            </label>
            {status === 'no-wallet' && (
              <>
                <label className="flex flex-col gap-1">
                  {t('passwordConfirm')}
                  <input
                    type="password"
                    inputMode="numeric"
                    data-testid="wallet-password-confirm"
                    value={confirm}
                    onChange={(event) => setConfirm(event.target.value)}
                    className="border px-2 py-1"
                  />
                </label>
                <button
                  type="button"
                  data-testid="wallet-create"
                  onClick={onCreate}
                  disabled={busy || !isValidPassword(password) || password !== confirm}
                  className="px-4 py-2 rounded bg-emerald-700 text-white disabled:opacity-50"
                >
                  {t('create')}
                </button>
                <label className="flex flex-col gap-1">
                  {t('mnemonic')}
                  <textarea
                    data-testid="wallet-mnemonic"
                    value={mnemonic}
                    onChange={(event) => setMnemonic(event.target.value)}
                    className="border px-2 py-1"
                    rows={2}
                  />
                </label>
                <button
                  type="button"
                  data-testid="wallet-import"
                  onClick={onImport}
                  disabled={busy || !isValidPassword(password) || !mnemonic.trim()}
                  className="px-4 py-2 rounded border border-emerald-700 disabled:opacity-50"
                >
                  {t('import')}
                </button>
              </>
            )}
            {status === 'locked' && (
              <button
                type="button"
                data-testid="wallet-unlock"
                onClick={onUnlock}
                disabled={busy || password.length < 6}
                className="px-4 py-2 rounded bg-emerald-700 text-white disabled:opacity-50"
              >
                {t('unlock')}
              </button>
            )}
          </>
        )}

        {status === 'unlocked' && (
          <>
            <label className="flex flex-col gap-1">
              {t('pqPassword')}
              <input
                type="password"
                data-testid="wallet-pq-password"
                value={pqPassword}
                onChange={(event) => setPqPassword(event.target.value)}
                className="border px-2 py-1"
              />
            </label>
            <button
              type="button"
              data-testid="wallet-signin"
              onClick={onSignIn}
              disabled={busy}
              className="px-4 py-2 rounded bg-emerald-700 text-white disabled:opacity-50"
            >
              {t('signIn')}
            </button>
            <button
              type="button"
              data-testid="wallet-create-pq"
              onClick={onSignInPqCreate}
              disabled={busy || !isValidPassword(pqPassword)}
              className="px-4 py-2 rounded bg-amber-700 text-white disabled:opacity-50"
            >
              {t('signInPq')}
            </button>
            <button
              type="button"
              data-testid="wallet-sign-in-pq"
              onClick={onSignInPq}
              disabled={busy}
              className="px-4 py-2 rounded border border-amber-700 disabled:opacity-50"
            >
              {t('signInPqExisting')}
            </button>
            <button
              type="button"
              data-testid="wallet-lock"
              onClick={onLock}
              disabled={busy}
              className="px-4 py-2 rounded border border-emerald-700 disabled:opacity-50"
            >
              {t('lock')}
            </button>
            <button
              type="button"
              data-testid="wallet-remove"
              onClick={onRemove}
              disabled={busy}
              className="px-4 py-2 rounded border border-red-700 text-red-700 disabled:opacity-50"
            >
              {t('remove')}
            </button>
          </>
        )}
      </div>

      {recovery && (
        <div data-testid="wallet-recovery" className="mb-6 text-sm">
          <p className="font-semibold">{t('recovery')}</p>
          <code>{recovery}</code>
        </div>
      )}

      {pqRecovery && (
        <div data-testid="wallet-pq-recovery" className="mb-6 text-sm">
          <p className="font-semibold">{t('pqRecovery')}</p>
          <code>{pqRecovery}</code>
        </div>
      )}

      <h2 className="font-semibold mb-2">{t('log')}</h2>
      <pre
        data-testid="wallet-log"
        className="bg-black text-emerald-200 text-xs p-3 rounded min-h-16 whitespace-pre-wrap"
      >
        {lines.join('\n')}
      </pre>
    </main>
  )
}
