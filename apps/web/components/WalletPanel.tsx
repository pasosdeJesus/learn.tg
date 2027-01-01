'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  WalletPanel as EngineWalletPanel,
  type WalletPanelMessages,
  type WalletPanelSendInit,
  type WalletPanelSendResult,
  type WalletPanelTab,
  type WalletToken,
  type WalletPanelWallet,
} from 'generated-wallet/next'
import { useInAppWallet } from '@pasosdejesus/m/wallet/next'
import { Button } from '@pasosdejesus/m/shadcn-components/ui/button'
import {
  resolveNetwork,
  SLEARN_ADDRESSES,
  USDT_ADDRESSES,
} from '@pasosdejesus/mpdj/blockchain/ecosystem-addresses'
import { usePublicClient, useWalletClient } from '@/lib/hooks/useWallet'
import { TOKEN_DECIMALS } from '@/lib/wallet-amounts'
import {
  fetchAccountWallets,
  unlinkAccountWalletRequest,
  type AccountWallet,
} from '@/lib/wallet-account'
import { reconcileDownloadedCourses } from '@/lib/offline-course-db'
import { AccountWalletActions } from '@/components/AccountWalletActions'
import { useAuthAddress } from '@/lib/hooks/useAuthAddress'
import { clearPqIdentity } from '@/lib/in-app-pq'
import { openInAppWalletDialog } from '@/lib/in-app-wallet-dialog'
import { displayWalletAddress } from '@/lib/wallet-display'

/**
 * `WalletPanel` de learn.tg — **envoltorio** del panel del motor `wallet` de `m`
 * ([`@pasosdejesus/wallet/next`](https://gitlab.com/pasosdeJesus/m/-/work_items/50), vendored como
 * `generated-wallet`, R-#265 §3.9). Aporta lo específico de learn.tg (tokens y
 * direcciones por env, red, clientes viem de `@/lib/hooks/useWallet`, desconexión) e
 * inyecta los textos que la app ya mostraba. La lógica de saldos/recibir/enviar/
 * coleccionables y su validación viven en el motor.
 */

interface WalletPanelProps {
  lang?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Dirección de la billetera de la aplicación (la del registro). */
  address: string
  /** Desconectar la billetera y cerrar la sesión, como el ✕ de la cabecera. */
  onLock?: () => void
  /** Abrir el diálogo de la billetera (desbloquear) desde el panel. */
  onRequestUnlock?: () => void
  /** Pestaña activa al abrir (por defecto, la primera visible). */
  initialTab?: WalletPanelTab
  /** Destino, token y monto con los que abre la pestaña Enviar. */
  initialSend?: WalletPanelSendInit
}

/** Textos que learn.tg ya mostraba y difieren de los del motor. */
const MESSAGES: Record<'en' | 'es', Partial<WalletPanelMessages>> = {
  en: {
    errNoGas: 'Set aside some CELO for the network fee.',
    needWallet: 'Unlock your in-app wallet to send funds.',
  },
  es: {
    errNoGas: 'Deja algo de CELO para la comisión de red.',
    needWallet: 'Desbloquea tu billetera de la aplicación para enviar fondos.',
  },
}

/**
 * Tokens de learn.tg (CELO nativo + USDT/SLEARN). Las direcciones salen de `mpdj`
 * (`@pasosdejesus/mpdj/blockchain/ecosystem-addresses`), que resuelve por red: en mainnet
 * son las canónicas y no dependen del `.env`. Leer `NEXT_PUBLIC_*` directamente fue el
 * origen de que el panel mostrara USDT en cero cuando el `.env` venía de otra red.
 */
function learnTgTokens(): WalletToken[] {
  const network = resolveNetwork()
  return [
    { symbol: 'CELO', decimals: TOKEN_DECIMALS.CELO },
    { symbol: 'USDT', decimals: TOKEN_DECIMALS.USDT, address: USDT_ADDRESSES[network] },
    { symbol: 'SLEARN', decimals: TOKEN_DECIMALS.SLEARN, address: SLEARN_ADDRESSES[network] },
  ]
}

export function WalletPanel({
  lang = 'en',
  open,
  onOpenChange,
  address,
  onLock,
  onRequestUnlock,
  initialTab,
  initialSend,
}: WalletPanelProps) {
  const language = lang === 'es' ? 'es' : 'en'
  const publicClient = usePublicClient()
  const { data: walletClient } = useWalletClient()
  const inApp = useInAppWallet()
  const { walletScheme } = useAuthAddress()
  const pqSession = walletScheme === 'pq'
  // Igual que antes: enviar sólo con la billetera **de la aplicación** desbloqueada.
  const unlocked = inApp.status === 'unlocked'
  const [accountWallets, setAccountWallets] = useState<AccountWallet[]>([])
  // R-#327 / m REQ/97 §5: the account identity hint for unlink is always the EOA
  // when one exists; a PQ session never uses its address for funds.
  const unlinkHintAddress = useMemo(() => {
    if (!pqSession) return address
    return accountWallets.find((wallet) => (wallet.tipo ?? 'eoa') === 'eoa')?.billetera ?? ''
  }, [accountWallets, address, pqSession])

  const panelTexts = useMemo(() => (language === 'es'
    ? {
        experimental: 'Identidad PQ experimental',
        blocked:
          'Esta sesión PQ es experimental: no puede mostrar saldos, recibir, enviar, ver coleccionables ni mover fondos. Cambia a tu billetera EOA para hacer operaciones de dinero.',
        switchEoa: 'Cambiar a billetera EOA',
        connected: 'Conectada',
        disconnect: 'Desconectar',
        unlink: 'Desvincular',
        lastHint: 'La cuenta debe conservar al menos una billetera.',
        pqBadge: 'PQ (experimental)',
      }
    : {
        experimental: 'Experimental PQ identity',
        blocked:
          'This PQ session is experimental: it cannot show balances, receive, send, view collectibles or move funds. Switch to your EOA wallet for money operations.',
        switchEoa: 'Switch to EOA wallet',
        connected: 'Connected',
        disconnect: 'Disconnect',
        unlink: 'Unlink',
        lastHint: 'The account must keep at least one wallet.',
        pqBadge: 'PQ (experimental)',
      }), [language])

  // R-#265: la cuenta puede tener N billeteras; se listan al abrir el panel. Si la
  // lectura falla (sin sesión, por ejemplo) se muestra sólo la conectada.
  const refreshWallets = useCallback(async () => {
    if (!address) { setAccountWallets([]); return }
    const list = await fetchAccountWallets(address)
    setAccountWallets(list ?? [])
  }, [address])
  useEffect(() => { if (open) void refreshWallets() }, [open, refreshWallets])

  const wallets: WalletPanelWallet[] = useMemo(() => {
    if (accountWallets.length > 0) {
      return accountWallets.map((wallet) => {
        const isConnected = wallet.billetera.toLowerCase() === address.toLowerCase()
        return {
          address: wallet.billetera,
          linkedAt: wallet.linked_at,
          isConnected,
          isInApp: isConnected && unlocked,
        }
      })
    }
    return address ? [{ address, isConnected: true, isInApp: unlocked }] : []
  }, [accountWallets, address, unlocked])

  const handleUnlink = useCallback(async (walletToUnlink: string) => {
    const hint = unlinkHintAddress || address
    if (!hint) return
    const removed = accountWallets.find(
      (wallet) => wallet.billetera.toLowerCase() === walletToUnlink.toLowerCase(),
    )
    const result = await unlinkAccountWalletRequest(hint, walletToUnlink)
    if (!result.ok) return
    if (removed?.tipo === 'pq') clearPqIdentity(hint)
    setAccountWallets(result.wallets)
    // R-#265 §3.3: el servidor revoca las credenciales de la billetera desvinculada.
    // Aquí se actualiza qué billeteras de la cuenta pueden leer cada copia sin conexión.
    void reconcileDownloadedCourses(
      result.wallets.map((wallet) => wallet.billetera),
      result.usuarioId,
    ).catch(() => {})
  }, [accountWallets, address, unlinkHintAddress])

  const renderWallet = useCallback((wallet: WalletPanelWallet) => {
    const row = accountWallets.find(
      (item) => item.billetera.toLowerCase() === wallet.address.toLowerCase(),
    )
    const isPq = row?.tipo === 'pq'
    const canUnlink = wallets.length > 1
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-mono break-all">
            {displayWalletAddress(wallet.address, { tipo: isPq ? 'pq' : row?.tipo, short: true })}
          </span>
          <div className="flex items-center gap-1">
            {wallet.isConnected && (
              <span className="rounded bg-gray-100 px-2 py-0.5 text-[10px] uppercase text-gray-600">
                {panelTexts.connected}
              </span>
            )}
            {wallet.isInApp && (
              <span className="rounded border px-2 py-0.5 text-[10px] uppercase text-gray-600">
                in-app
              </span>
            )}
            {isPq && (
              <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] uppercase text-amber-800">
                {panelTexts.pqBadge}
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {wallet.isConnected && onLock && (
            <Button
              variant="outline"
              size="sm"
              data-testid={`disconnect-${wallet.address}`}
              onClick={() => { void onLock() }}
            >
              {panelTexts.disconnect}
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={!canUnlink}
            title={canUnlink ? undefined : panelTexts.lastHint}
            data-testid={`unlink-${wallet.address}`}
            onClick={() => { if (canUnlink) void handleUnlink(wallet.address) }}
          >
            {panelTexts.unlink}
          </Button>
        </div>
      </div>
    )
  }, [accountWallets, handleUnlink, onLock, panelTexts, wallets.length])

  const tokens = useMemo(learnTgTokens, [])

  const handleSendSuccess = useCallback(async (result: WalletPanelSendResult) => {
    if (!address) return
    try {
      await fetch(`/api/wallet-transfer/notify?walletAddress=${encodeURIComponent(address)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          txHash: result.hash,
          token: result.token,
          amount: result.amount,
          to: result.to,
          gasCostWei: result.gasCostWei,
        }),
      })
    } catch {
      // The transfer already happened; the notification is best-effort.
    }
  }, [address])

  return (
    <EngineWalletPanel
      lang={language}
      messages={MESSAGES[language]}
      open={open}
      onOpenChange={onOpenChange}
      address={pqSession ? '' : address}
      wallets={wallets}
      onDisconnect={onLock}
      onUnlink={handleUnlink}
      renderWallet={renderWallet}
      tokens={tokens}
      // `as never`: el `.d.ts` del motor referencia su propio `viem` (compilado en la
      // copia vendorizada); es la misma versión, pero tsc ve dos identidades.
      publicClient={publicClient as never}
      walletClient={(unlocked && !pqSession ? (walletClient ?? null) : null) as never}
      network={process.env.NEXT_PUBLIC_NETWORK}
      features={pqSession
        ? { accounts: true, balances: false, receive: false, send: false, collectibles: false }
        : undefined}
      // R-#265 §3.2 (preferencia del operador, 2026-10-17; ajustada al verla en
      // producción): la cuenta con sus acciones (vincular/invitar) es la **última**
      // pestaña, después de saldos, recibir, enviar y coleccionables.
      tabOrder={pqSession
        ? ['accounts']
        : ['balances', 'receive', 'send', 'collectibles', 'accounts']}
      initialTab={initialTab}
      initialSend={initialSend}
      onSendSuccess={handleSendSuccess}
      onRequestUnlock={onRequestUnlock}
      accountsActions={
        address
          ? (
            <>
              {pqSession && (
                <div
                  className="space-y-2 rounded border border-amber-300 bg-amber-50 p-3"
                  data-testid="wallet-pq-funds-blocked"
                >
                  <p className="text-sm font-medium">{panelTexts.experimental}</p>
                  <p className="text-xs">{panelTexts.blocked}</p>
                  <p className="break-all font-mono text-xs">
                    {displayWalletAddress(address, { scheme: 'pq' })}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    data-testid="wallet-pq-switch-eoa"
                    onClick={() => openInAppWalletDialog({ scheme: 'eoa' })}
                  >
                    {panelTexts.switchEoa}
                  </Button>
                </div>
              )}
              <AccountWalletActions
                lang={language}
                onChanged={refreshWallets}
                onUnlock={onRequestUnlock}
                showUnlinkWarning
                onClose={() => onOpenChange(false)}
              />
            </>
          )
          : undefined
      }
    />
  )
}
