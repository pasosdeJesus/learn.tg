'use client'

import { use, useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useAuthAddress } from '@/lib/hooks/useAuthAddress'
import { useOfflineStatus } from '@/lib/hooks/useOfflineStatus'
import { usePwaInstall } from '@/lib/hooks/usePwaInstall'
import { DiligentRecords } from '@/components/diligent/DiligentRecords'
import { createComponentT } from '@/lib/hooks/useTranslation'
import { showDiligentPage } from '@/lib/diligent-access'

// /[lang]/diligent-records — the shell of the tool (R-#258).
//
// It keeps what the demo already did well: the signed-session check (the session
// cookie is the only credential, R-#233), the wallet remembered in
// localStorage so the page opens offline, the install prompt and learn.tg's
// manifest. The three placeholder buttons are replaced by the real book of
// accounts (`components/diligent/DiligentRecords.tsx`). There is no separate
// PWA manifest: the route lives inside learn.tg (§2).

export default function DiligentRecordsPage({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = use(params)
  const t = createComponentT(lang, {
    en: {
      loading: 'Loading session…',
      noWallet: 'Connect and sign to use Diligent Records',
      needWallet: 'To use Diligent Records you need to:',
      step1: 'Connect your wallet',
      step2: 'Sign the authentication message',
      where: 'Use the Connect Wallet button in the top right corner',
      installed: 'Installed as an app',
      browser: 'Browser view',
      wallet: 'Wallet',
      signed: '(signed)',
      onlyConnected: '(only connected)',
      security: 'For better security, sign the session using the Connect Wallet button',
      install: 'Install app',
      offline: 'Offline: you can keep recording entries',
      notAvailable: 'Diligent Records is in pilot. This wallet is not on the list yet.',
      back: 'Back to the courses',
      verse: 'The plans of the diligent lead to abundance',
      source: 'Proverbs 21:5',
    },
    es: {
      loading: 'Cargando sesión…',
      noWallet: 'Conecta y firma para usar Registros Diligentes',
      needWallet: 'Para usar Registros Diligentes necesitas:',
      step1: 'Conectar tu billetera',
      step2: 'Firmar el mensaje de autenticación',
      where: 'Usa el botón Connect Wallet en la esquina superior derecha',
      installed: 'Instalada como aplicación',
      browser: 'Vista del navegador',
      wallet: 'Billetera',
      signed: '(firmada)',
      onlyConnected: '(sólo conectada)',
      security: 'Por más seguridad, firma la sesión con el botón Connect Wallet',
      install: 'Instalar aplicación',
      offline: 'Sin conexión: puedes seguir registrando asientos',
      notAvailable: 'Diligent Records está en piloto. Esta billetera todavía no está en la lista.',
      back: 'Volver a los cursos',
      verse: 'Los planes del diligente llevan a la abundancia',
      source: 'Proverbios 21:5',
    },
  })

  const [wallet, setWallet] = useState<string | null>(null)
  // PWA e instalación son de toda la app (R-#258 §2): la ruta sólo usa el hook.
  const { canInstall, install } = usePwaInstall()
  const { isOffline } = useOfflineStatus()
  const { data: session, status } = useSession()
  const { address } = useAuthAddress()

  useEffect(() => {
    if (session?.address) {
      localStorage.setItem('wallet_address', session.address)
      setWallet(session.address)
    } else if (address) {
      localStorage.setItem('wallet_address', address)
      setWallet(address)
    } else {
      const saved = localStorage.getItem('wallet_address')
      if (saved) setWallet(saved)
    }
  }, [session, address])

  if (status === 'loading') {
    return <p className="p-8 text-center text-sm text-muted-foreground">{t('loading')}</p>
  }

  if (!wallet) {
    return (
      <div className="mx-auto max-w-xl p-6 text-center">
        <h2 className="text-xl font-semibold">{t('noWallet')}</h2>
        <p className="mt-3 text-sm">{t('needWallet')}</p>
        <ol className="mx-auto mt-3 inline-block list-decimal space-y-1 text-left text-sm">
          <li>{t('step1')}</li>
          <li>{t('step2')}</li>
        </ol>
        <p className="mt-3 text-sm text-muted-foreground">{t('where')}</p>
      </div>
    )
  }

  // Compuerta del piloto (R-#258 §4.2): la misma lista que el menú y las rutas, y
  // **cerrada por omisión**. Sin la billetera en `NEXT_PUBLIC_DILIGENT_WALLETS` no se
  // monta el libro; las rutas además contestan 403, así que la pantalla no es la que
  // protege, sólo evita mostrar una herramienta a medio terminar.
  if (!showDiligentPage(session?.address || wallet)) {
    return (
      <div className="mx-auto max-w-xl p-6 text-center">
        <h2 className="text-xl font-semibold">{t('notAvailable')}</h2>
        <a href={`/${lang}`} className="mt-4 inline-block text-sm underline">
          {t('back')}
        </a>
      </div>
    )
  }

  const isSigned = session?.address === wallet

  return (
    <div className="mx-auto max-w-3xl p-4 md:p-6">
      {canInstall && (
        <button
          type="button"
          className="mb-4 rounded border px-2 py-1 text-xs underline"
          onClick={() => void install()}
        >
          {t('install')}
        </button>
      )}

      {!isSigned && (
        <p className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">{t('security')}</p>
      )}
      {isOffline && (
        <p className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">{t('offline')}</p>
      )}

      {/* R-#307 D3: firmar desde la cabecera de la ruta no recarga la página, así que
          el libro se vuelve a montar cuando la sesión aparece; si no, se queda con el
          401 de la primera consulta hasta que el alumno recargue a mano. */}
      <DiligentRecords key={isSigned ? 'signed' : 'anonymous'} lang={lang} wallet={wallet} />

      <p className="mt-8 text-center text-xs text-muted-foreground">
        “{t('verse')}” — {t('source')}
      </p>
    </div>
  )
}
