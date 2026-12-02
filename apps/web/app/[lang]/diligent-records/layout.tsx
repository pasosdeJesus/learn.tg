// apps/web/app/[lang]/diligent-records/layout.tsx
'use client'

import { useSession } from 'next-auth/react'
import { useState, useEffect, use, useMemo } from 'react'
import { WalletSelector } from '@/components/WalletSelector'
import { useOfflineStatus } from '@/lib/hooks/useOfflineStatus'
import { createComponentT } from '@/lib/hooks/useTranslation'

// Header propio de la ruta (R-#307 F1): conserva la identidad verde, pero la
// billetera es la de **toda** la app — `WalletSelector`, que ofrece la in-app y la
// externa y abre el diálogo al pulsar la dirección. Antes se usaba
// `ConnectWalletButton` (sólo externa) y por eso el demo no permitía la in-app.

export default function DiligentRecordsLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ lang: string }>
}) {
  const { lang } = use(params)
  const { isOffline } = useOfflineStatus()
  const { status } = useSession()
  const t = useMemo(() => createComponentT(lang, {
    en: { online: 'Online', offline: 'Offline', signedSession: 'Signed session' },
    es: { online: 'En línea', offline: 'Fuera de línea', signedSession: 'Sesión firmada' },
  }), [lang])
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  return (
    <div className="min-h-screen bg-muted/20">
      <header className="flex items-center justify-between gap-3 bg-[#2B6B4E] px-4 py-3 text-white">
        <div className="flex items-center gap-2">
          <span className="text-xl" aria-hidden="true">📋</span>
          <span className="font-bold">Diligent Records</span>
        </div>

        <div className="flex items-center gap-3">
          <span
            className="flex items-center gap-1 rounded-full bg-white/20 px-2 py-1 text-xs"
            aria-live="polite"
          >
            <span
              className={`inline-block h-2 w-2 rounded-full ${isOffline ? 'bg-red-500' : 'bg-emerald-400'}`}
              aria-hidden="true"
            />
            {isOffline ? t('offline') : t('online')}
          </span>
          {mounted && <WalletSelector lang={lang} />}
          {status === 'authenticated' && (
            <span className="text-base" title={t('signedSession')} aria-label={t('signedSession')}>
              🔒
            </span>
          )}
        </div>
      </header>

      <main>{children}</main>
    </div>
  )
}
