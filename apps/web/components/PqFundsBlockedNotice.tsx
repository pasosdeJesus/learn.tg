'use client'

import { Button } from '@pasosdejesus/m/shadcn-components/ui/button'
import { useAuthAddress } from '@/lib/hooks/useAuthAddress'
import { openInAppWalletDialog } from '@/lib/in-app-wallet-dialog'
import { displayWalletAddress } from '@/lib/wallet-display'
import { createComponentT } from '@/lib/hooks/useTranslation'

interface PqFundsBlockedNoticeProps {
  lang?: string
}

/**
 * R-#327 / m REQ/97 §5: in a PQ session money operations are blocked. The user
 * is told why and offered the switch to the EOA wallet.
 */
export function PqFundsBlockedNotice({ lang = 'en' }: PqFundsBlockedNoticeProps) {
  const { address, sessionAddress, walletScheme } = useAuthAddress()
  const t = createComponentT(lang, {
    en: {
      title: 'Experimental PQ session',
      body:
        'Your post-quantum (PQ) identity is experimental and holds no funds. It cannot donate, pay, claim or transfer. Switch to your EOA wallet to continue.',
      switch: 'Switch to EOA wallet',
      address: 'PQ address',
    },
    es: {
      title: 'Sesión PQ experimental',
      body:
        'Tu identidad post-cuántica (PQ) es experimental y no tiene fondos. No puede donar, pagar, reclamar ni transferir. Cambia a tu billetera EOA para continuar.',
      switch: 'Cambiar a billetera EOA',
      address: 'Dirección PQ',
    },
  })
  if (walletScheme !== 'pq') return null
  const shown = displayWalletAddress(sessionAddress || address, { scheme: 'pq' })
  return (
    <div
      className="space-y-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
      data-testid="pq-funds-blocked"
    >
      <p className="font-semibold">{t('title')}</p>
      <p>{t('body')}</p>
      {shown && (
        <p className="break-all font-mono text-xs">
          {t('address')}: {shown}
        </p>
      )}
      <Button
        type="button"
        size="sm"
        data-testid="pq-switch-to-eoa"
        onClick={() => openInAppWalletDialog({ scheme: 'eoa' })}
      >
        {t('switch')}
      </Button>
    </div>
  )
}
