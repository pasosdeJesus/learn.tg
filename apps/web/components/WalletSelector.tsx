'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { signOut } from 'next-auth/react'
import { useInAppWallet } from '@pasosdejesus/m/wallet/next'
import { clearCachedPqSeed } from '@pasosdejesus/m/wallet'
import { Button } from '@pasosdejesus/m/shadcn-components/ui/button'
import { WalletConnect, type WalletConnectBodyContext } from 'generated-wallet/next'
import { ConnectWalletButton } from '@/components/ConnectWalletButton'
import { WalletDialog } from '@/components/WalletDialog'
import { WalletPanel } from '@/components/WalletPanel'
import { useAuthAddress } from '@/lib/hooks/useAuthAddress'
import { clearRestrictedCourseCopies } from '@/lib/offline-course-db'
import { useExternalProvider } from '@/lib/external-provider'
import { isWalletBrowser } from '@/lib/wallet-browser'
import { OPEN_IN_APP_WALLET_DIALOG } from '@/lib/in-app-wallet-dialog'
import { createComponentT } from '@/lib/hooks/useTranslation'
import { getStoredPqLink, hasPqSeed } from '@/lib/in-app-pq'
import { displayWalletAddress } from '@/lib/wallet-display'
import { signInWithInAppWallet } from '@/lib/in-app-siwe'
import { getRpcUrl } from '@/lib/rpc-url'

interface WalletSelectorProps {
  lang?: string
}

/**
 * Entrada de la cabecera para la billetera (R-#238/R-#244/R-#265 §3.9).
 *
 * Sin sesión muestra **un solo** botón "Conectar": `WalletConnect` del motor `wallet`
 * (`generated-wallet/next`) abre el modal de elección (in-app o externa), con el cuerpo
 * sobrecargado para learn.tg (`WalletDialog`, el diálogo compartido de `m` con el glue
 * local, y `ConnectWalletButton` para la red + SIWE externas). Con sesión muestra la dirección
 * corta, "Desconectar" y la píldora que abre el panel o el diálogo; vincular e invitar
 * viven en la pestaña "Cuentas" del panel y en el perfil. En el navegador de una
 * billetera la externa va primero dentro del modal (`?iappwallet=1` invierte la prioridad).
 */
export function WalletSelector({ lang = 'en' }: WalletSelectorProps) {
  const { status, lock, walletInfo, getProvider } = useInAppWallet()
  const { address, sessionAddress, storedAddress, inAppAddress, walletScheme, isSessionLoading } = useAuthAddress()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const [switchBusy, setSwitchBusy] = useState(false)
  // R-#327 / m REQ/97: PQ is never the default sign-in. `preferredScheme` is set
  // only for an explicit PQ choice or an explicit switch to EOA.
  const [preferredScheme, setPreferredScheme] = useState<'pq' | 'eoa' | undefined>(undefined)
  const inAppPqLink = getStoredPqLink(walletInfo?.address)
  const canSignInPq = !!inAppPqLink && hasPqSeed(walletInfo?.address)

  // The decrypted PQ seed must not survive the lock/removal of the wallet.
  useEffect(() => {
    if (status === 'locked' || status === 'no-wallet') clearCachedPqSeed()
  }, [status])
  // R-#246: la billetera inyectada se detecta por EIP-6963 (Rabby, MetaMask y
  // OneKey móviles no definen `window.ethereum`), así que ya no se decide durante
  // el render ni con un solo evento `ethereum#initialized`.
  const { available: externalAvailable } = useExternalProvider()

  // Donation/purchase modals can ask for the wallet to be unlocked
  // (`lib/in-app-wallet-dialog.ts`).
  useEffect(() => {
    const openFromOutside = (event: Event) => {
      const detail = (event as CustomEvent<{ scheme?: 'pq' | 'eoa' }>).detail
      setPreferredScheme(detail?.scheme === 'pq' ? 'pq' : detail?.scheme === 'eoa' ? 'eoa' : undefined)
      setDialogOpen(true)
    }
    window.addEventListener(OPEN_IN_APP_WALLET_DIALOG, openFromOutside)
    return () => window.removeEventListener(OPEN_IN_APP_WALLET_DIALOG, openFromOutside)
  }, [])

  const t = useMemo(() => createComponentT(lang, {
    en: {
      useInApp: 'Use in-app wallet',
      loadingInApp: 'In-app wallet',
      unlockInApp: 'Unlock your in-app wallet',
      signInInApp: 'Sign in with in-app wallet',
      useExternal: 'Use external wallet',
      connect: 'Connect Wallet',
      signInAgain: 'Sign in again',
      walletTitle: 'Wallet',
      inAppHint: 'Create a wallet inside the app — no installation needed.',
      externalHint: 'Or connect a wallet you already have (Rabby, MetaMask…).',
      externalUnavailable: 'No external wallet detected. To use an existing account, open this page in your wallet app\u2019s built-in browser (Rabby, MetaMask, OKX) or install the extension.',
      signInHint: 'The wallet is unlocked: sign in to use your account.',
      disconnect: 'Disconnect',
      openWallet: 'In-app wallet options',
      walletBrowserNote: 'In this browser the in-app wallet has no fingerprint or Face ID: you would unlock it with the password.',
      signInPq: 'Sign in with PQ (experimental)',
      signInPqUnlocked: 'Sign in with PQ (experimental)',
      pqSignInHint: 'This device has an experimental post-quantum (PQ) identity linked. It is for authentication only, holds no funds and its address may change; do not send tokens to it. Your EOA wallet is the main account.',
      useEoa: 'Use EOA wallet instead',
      useEoaShort: 'Use EOA',
    },
    es: {
      useInApp: 'Usar billetera de la aplicación',
      loadingInApp: 'Billetera de la aplicación',
      unlockInApp: 'Desbloquear tu billetera',
      signInInApp: 'Ingresar con la billetera de la aplicación',
      useExternal: 'Usar billetera externa',
      connect: 'Conectar Billetera',
      signInAgain: 'Volver a ingresar',
      walletTitle: 'Billetera',
      inAppHint: 'Crea una billetera dentro de la aplicación, sin instalar nada.',
      externalHint: 'O conecta una billetera que ya tengas (Rabby, MetaMask…).',
      externalUnavailable: 'No se detectó billetera externa. Para usar una cuenta existente, abre esta página en el navegador integrado de tu app de billetera (Rabby, MetaMask, OKX) o instala la extensión.',
      signInHint: 'La billetera está desbloqueada: ingresa para usar tu cuenta.',
      disconnect: 'Desconectar',
      openWallet: 'Opciones de la billetera de la aplicación',
      walletBrowserNote: 'En este navegador la billetera de la aplicación no tiene huella ni Face ID: la desbloquearías con la clave.',
      signInPq: 'Ingresar con PQ (experimental)',
      signInPqUnlocked: 'Ingresar con PQ (experimental)',
      pqSignInHint: 'Este dispositivo tiene vinculada una identidad post-cuántica (PQ) experimental. Es sólo para autenticación, no tiene fondos y su dirección puede cambiar; no envíes tokens a ella. Tu billetera EOA es la cuenta principal.',
      useEoa: 'Usar billetera EOA',
      useEoaShort: 'Usar EOA',
    },
  }), [lang])

  // La credencial es la cookie de sesión (R-#233 Fase 2), así que el estado
  // "conectado" se decide por la sesión y NO por que la billetera esté
  // desbloqueada: tras el SIWE la página recarga para que NextAuth lea la cookie
  // y la billetera queda bloqueada (solo se desbloquea cuando hay que firmar).
  // Mirar `isInAppUnlocked` aquí hacía que la cabecera volviera a pedir
  // "Unlock your in-app wallet" después de cada ingreso.
  const signedIn = !!sessionAddress
  // Hay una billetera conocida (localStorage) pero la cookie de sesión ya no vale:
  // no mostrarla como conectada; ofrecer volver a firmar (rotación, cookie caducada,
  // etc.). Reporte del operador desde OneKey móvil, 2026-10-23.
  const staleSession = !sessionAddress && !!storedAddress
  const shownAddress = sessionAddress || address || undefined
  const shortAddress = shownAddress
    ? displayWalletAddress(shownAddress, { scheme: walletScheme, short: true })
    : ''

  // R-#327: una sesión PQ puede cambiarse a la EOA de la billetera in-app para
  // operaciones que aún necesitan la cuenta secp256k1 (p. ej. transferir fondos).
  const switchToEoa = useCallback(async () => {
    if (walletScheme !== 'pq' || switchBusy) return
    if (status === 'unlocked') {
      const provider = getProvider(getRpcUrl())
      if (provider) {
        setSwitchBusy(true)
        try {
          await signInWithInAppWallet(provider, { lang: lang === 'es' ? 'es' : 'en' })
          return
        } catch {
          // Si la firma EOA falla, se ofrece el diálogo para reintentar.
        } finally {
          setSwitchBusy(false)
        }
      }
    }
    setPreferredScheme('eoa')
    setDialogOpen(true)
  }, [getProvider, lang, status, switchBusy, walletScheme])

  const disconnect = useCallback(async () => {
    localStorage.removeItem('learn.tg.sessionAddress')
    localStorage.removeItem('learn.tg.sessionWalletScheme')
    clearCachedPqSeed()
    // R-#256 §3.5/§3.6b: al desconectar no deben quedar en el dispositivo los
    // cursos de pago (el derecho no se puede comprobar) ni los de contenido
    // sensible (el interruptor vive en la sesión).
    await clearRestrictedCourseCopies().catch(() => {})
    await lock()
    await signOut({ redirect: true, callbackUrl: `/${lang}` })
  }, [lang, lock])

  // R-#246 §3 (2026-09-19): en un navegador que ya trae billetera inyectada (OKX,
  // Rabby, MetaMask, OneKey…) mandan las reglas de esa billetera y la de la
  // aplicación solo se ofrece si el URL la pide (`?iappwallet=1`). En un navegador
  // sin billetera sigue siendo el único camino, y si este dispositivo ya tiene una
  // billetera de la aplicación se conserva su interfaz para no dejarla inaccesible.
  // El estado va aquí arriba (antes de los `return` de abajo) para que el número de
  // hooks no cambie entre renders.
  // R-#270 §3.1: la billetera de la aplicación es la opción por defecto; la externa
  // manda sólo dentro del navegador propio de una billetera (R-#246 §3), donde el
  // usuario ya vive con esa billetera. El contacto del navegador se lee al montar
  // para no romper la hidratación, y el usuario puede pedir la in-app con
  // `?iappwallet=1` o con el botón secundario.
  const [inAppRequested, setInAppRequested] = useState(false)
  const [walletBrowser, setWalletBrowser] = useState(false)
  useEffect(() => {
    if (typeof window === 'undefined') return
    setInAppRequested(new URLSearchParams(window.location.search).get('iappwallet') === '1')
    setWalletBrowser(isWalletBrowser())
  }, [])
  const hasInAppWallet = status === 'locked' || status === 'unlocked'
  // El navegador de una billetera conserva la del dispositivo como principal, salvo
  // que el URL pida la in-app o ya tenga una en este equipo. `externalPrimary` ahora
  // sólo ordena las opciones dentro del modal (externa primero), no cambia la cabecera.
  const externalPrimary = externalAvailable && walletBrowser && !inAppRequested && !hasInAppWallet

  if (signedIn) {
    // R-#249/R-#265 (2026-10-17): con sesión la píldora abre **siempre** el panel
    // (saldos, recibir, enviar, coleccionables y la pestaña Cuentas). Antes, con la
    // billetera bloqueada abría el diálogo de desbloqueo: tras el SIWE la recarga deja
    // la clave fuera de memoria, así que el usuario desbloqueaba dos veces. Ahora el
    // panel ofrece "Desbloquear" cuando hace falta firmar.
    const openWalletUi = () => setPanelOpen(true)
    return (
      <>
        <div data-testid="wallet-selector-in-app" className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            data-testid="wallet-open-dialog"
            title={t('openWallet')}
            aria-label={t('openWallet')}
            onClick={openWalletUi}
            className="text-xs text-gray-700 bg-gray-100 px-3 py-1.5 rounded-full font-mono hover:bg-gray-200"
          >
            {shortAddress}
          </Button>
          {walletScheme === 'pq' && (
            <Button
              variant="ghost"
              size="sm"
              className="text-xs text-gray-600 hover:text-gray-900"
              data-testid="wallet-switch-eoa"
              title={t('useEoa')}
              aria-label={t('useEoa')}
              disabled={switchBusy}
              onClick={() => { void switchToEoa() }}
            >
              {t('useEoaShort')}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="text-xs text-gray-500 hover:text-red-600"
            data-testid="wallet-disconnect"
            title={t('disconnect')}
            aria-label={t('disconnect')}
            onClick={() => { void disconnect() }}
          >
            ✕
          </Button>
        </div>
        {/* El diálogo se monta sólo al abrirse. Montado en cerrado, su gesto
            automático de desbloqueo se disparaba al cargar la página: con la
            billetera bloqueada y la huella activada, el teléfono pedía huella en
            cada navegación (y dos veces cuando el árbol se re-montaba al resolver
            la sesión), sin que el usuario hiciera nada. El evento
            OPEN_IN_APP_WALLET_DIALOG lo atiende este componente (más arriba), así
            que no hace falta tenerlo montado: lo abren el botón del panel, el
            diálogo de donación y el de compra (2026-12-13). */}
        {dialogOpen && (
          <WalletDialog
            lang={lang}
            open
            preferredScheme={preferredScheme}
            onOpenChange={(next) => { setDialogOpen(next); if (!next) setPreferredScheme(undefined) }}
            sessionAddress={sessionAddress}
          />
        )}
        <WalletPanel
          lang={lang}
          open={panelOpen}
          onOpenChange={setPanelOpen}
          address={shownAddress || inAppAddress || ''}
          onLock={() => { void disconnect() }}
          onRequestUnlock={() => setDialogOpen(true)}
        />
      </>
    )
  }

  // Mientras se consulta IndexedDB (`loading`) o NextAuth resuelve la cookie
  // todavía no se sabe si hay billetera o sesión: decir "Use in-app wallet" o
  // "Unlock your in-app wallet" confunde (reportado el 2026-09-15).
  const booting = status === 'loading' || isSessionLoading

  // R-#265 §3.9 y preferencia del operador (2026-10-17): **un solo** botón "Conectar"
  // en la cabecera y **un modal** de elección (in-app o externa) del motor `wallet`
  // (`generated-wallet/next`), en vez de varios botones. El cuerpo se sobrecarga
  // (`renderBody`) para conservar el flujo de learn.tg: `WalletDialog` (el diálogo
  // compartido de `m`, https://gitlab.com/pasosdeJesus/m/-/work_items/75) y
  // `ConnectWalletButton` (red + SIWE externos).
  // En el navegador propio de una billetera la externa va primero; en el resto, la
  // in-app (R-#270 §3.1). La cabecera con sesión (panel, desvincular, invitar) sigue
  // aparte porque es específica de la app.
  const renderConnectBody = (ctx: WalletConnectBodyContext) => {
    if (booting) {
      return <p className="text-sm text-gray-600">{t('loadingInApp')}</p>
    }
    const openInApp = (scheme?: 'pq' | 'eoa') => {
      setPreferredScheme(scheme)
      ctx.close()
      setDialogOpen(true)
    }
    const inAppAction = hasInAppWallet && canSignInPq ? (
      <div className="space-y-2">
        <p className="text-sm text-gray-600">
          {status === 'locked' ? t('unlockInApp') : t('signInHint')}
        </p>
        <Button
          className="w-full"
          data-testid="wallet-open-dialog"
          onClick={() => openInApp('eoa')}
        >
          {status === 'locked' ? t('unlockInApp') : t('signInInApp')}
        </Button>
        <div className="space-y-1 rounded border border-amber-300 p-2" data-testid="wallet-pq-choice">
          <p className="text-xs text-gray-600">{t('pqSignInHint')}</p>
          <Button
            className="w-full"
            variant="outline"
            data-testid="wallet-sign-in-pq"
            onClick={() => openInApp('pq')}
          >
            {t('signInPq')}
          </Button>
        </div>
      </div>
    ) : (
      <div className="space-y-2">
        <p className="text-sm text-gray-600">
          {hasInAppWallet
            ? (status === 'locked' ? t('unlockInApp') : t('signInHint'))
            : t('inAppHint')}
        </p>
        <Button
          className="w-full"
          data-testid="wallet-open-dialog"
          onClick={() => openInApp(undefined)}
        >
          {hasInAppWallet
            ? (status === 'locked' ? t('unlockInApp') : t('signInInApp'))
            : t('useInApp')}
        </Button>
      </div>
    )
    const externalAction = externalAvailable ? (
      <div className="space-y-2" data-testid="wallet-use-external">
        <p className="text-xs text-gray-500">{t('externalHint')}</p>
        <ConnectWalletButton lang={lang} />
      </div>
    ) : (
      <p className="text-xs text-gray-500" data-testid="wallet-external-unavailable">
        {t('externalUnavailable')}
      </p>
    )
    return (
      <div className="space-y-4">
        {externalPrimary ? (
          <>{externalAction}{inAppAction}</>
        ) : (
          <>{inAppAction}{externalAction}</>
        )}
        {walletBrowser && (
          <p className="text-[11px] text-gray-500" data-testid="wallet-browser-note">
            {t('walletBrowserNote')}
          </p>
        )}
      </div>
    )
  }

  return (
    <div
      data-testid="wallet-selector"
      data-external-primary={externalPrimary ? 'true' : 'false'}
      className="flex items-center gap-2"
    >
      <WalletConnect
        lang={lang === 'es' ? 'es' : 'en'}
        messages={{
          connect: staleSession ? t('signInAgain') : t('connect'),
          title: t('walletTitle'),
          inAppBtn: t('useInApp'),
          external: t('useExternal'),
          inAppHint: t('inAppHint'),
          externalHint: t('externalHint'),
          signIn: t('signInInApp'),
          signInHint: t('signInHint'),
          loading: t('loadingInApp'),
        }}
        isConnected={false}
        externalAvailable={externalAvailable}
        onSignIn={() => setDialogOpen(true)}
        renderBody={renderConnectBody}
      />
      {/* Igual que en la cabecera con sesión: sólo montado cuando se abre, para
          que el gesto automático no pida huella al cargar (2026-12-13). */}
      {dialogOpen && (
        <WalletDialog
          lang={lang}
          open
          preferredScheme={preferredScheme}
          onOpenChange={(next) => { setDialogOpen(next); if (!next) setPreferredScheme(undefined) }}
          sessionAddress={sessionAddress}
        />
      )}
    </div>
  )
}
