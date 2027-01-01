'use client'

import { useEffect, useState, useCallback, useRef } from 'react'
import { createComponentT } from '@/lib/hooks/useTranslation'
import { usePublicClient, useWalletClient } from '@/lib/hooks/useWallet'
import { useAuthAddress } from '@/lib/hooks/useAuthAddress'
import { PqFundsBlockedNotice } from '@/components/PqFundsBlockedNotice'
import { useAuthedApi } from '@/lib/hooks/useAuthedApi'
import { type Address, formatUnits } from 'viem'
import { erc20Abi, parseUserAmountSafe, formatDisplay, safeParseFloat } from '@learn-tg/rewards/lib/donate-utils'
import { useGasEstimation } from '@/lib/hooks/useGasEstimation'
import { useContractPayment } from '@/lib/hooks/useContractPayment'
import { useInAppWallet } from '@pasosdejesus/m/wallet/next'
import {
  resolveNetwork,
  SLEARN_ADDRESSES,
  USDT_ADDRESSES,
} from '@pasosdejesus/mpdj/blockchain/ecosystem-addresses'
import { openInAppWalletDialog } from '@/lib/in-app-wallet-dialog'
import { ensureWalletChain, WrongChainError } from '@/lib/ensure-chain'
import { getAppChain } from '@/lib/app-chain'
import { useWalletProvider } from '@/lib/hooks/useWalletProvider'
import { useExternalProvider } from '@/lib/external-provider'
import { TransactionStatus } from '@/components/ui/TransactionStatus'
import { GasInsufficientPanel } from '@/components/GasInsufficientPanel'
// donation-target vive en el motor gdcluster (https://gitlab.com/pasosdeJesus/m/-/work_items/35 Fase 3); los componentes
// client aún lo importan desde allí (puente de migración, Fase 4).
import {
  type PaymentTarget,
  type CourseDonation,
  type DistributionItem,
  getTargetCopy,
  getTargetRecipient,
  getTargetEndpoint,
  getDistributionFromResponse,
  getCampaignConfig,
  getCampaignDonationToken,
  getCampaignDonationTokenKeys,
} from '@learn-tg/gdcluster/lib/donation-target'
import { getTokenUsdPrice } from '@learn-tg/gdcluster/lib/token-prices'
import { IS_PRODUCTION } from '@learn-tg/rewards/lib/config'
import { celo, celoSepolia } from 'viem/chains'

const SLEARN_DECIMALS = 2
const SLEARN_RATE = 22 // 1 USDT = 22 SLEARN
const NATIVE_GAS_MARGIN = 10n ** 16n // 0.01 CELO de margen sobre el gas estimado

export interface DonateModalProps {
  courseId?: number | null
  target?: PaymentTarget
  isOpen: boolean
  onClose: () => void
  onSuccess?: (data: { increment?: number; usdtHash?: string; slearnHash?: string }) => void
  lang?: string
}

export function DonateModal({ courseId, target, isOpen, onClose, onSuccess, lang }: DonateModalProps) {
  // Derive effective target: explicit target or wrap legacy courseId
  const effectiveTarget: PaymentTarget | null = target || (courseId != null && courseId > 0
    ? { type: 'course-donation', courseId } as CourseDonation
    : null)

  const isCampaign = effectiveTarget?.type === 'campaign-donation'
  // https://github.com/pasosdeJesus/learn.tg/issues/223: el cashback SLEARN es opt-in — por omisión NO está marcado (el
  // donante decide recibirlo; evita confusiones y deshabilitados al cambiar de
  // token).
  const [receiveCashback, setReceiveCashback] = useState(false)
  const [pdjSharePct, setPdjSharePct] = useState(0)
  const [comment, setComment] = useState('')
  const [payTokenKey, setPayTokenKey] = useState('usdt')
  const [payPrice, setPayPrice] = useState<number | null>(1)
  const [nativeGasCost, setNativeGasCost] = useState<bigint>(0n)
  const [sendingNative, setSendingNative] = useState(false)
  const [nativeError, setNativeError] = useState<string | null>(null)
  // R-#266: si el pre-flight de red no puede dejar la billetera en la red de la app se
  // explica aquí, en vez de dejar caer el ChainMismatchError de viem (reporte del
  // operador del 2026-09-27 donando al curso 103 desde producción).
  const [chainError, setChainError] = useState<string | null>(null)
  const recipientAddress = (effectiveTarget
    ? getTargetRecipient(effectiveTarget)
    : process.env.NEXT_PUBLIC_ADDRESS || '') as Address | undefined

  const { address: rawAddress, walletScheme } = useAuthAddress()
  // R-#244: tras cargar la página la billetera in-app queda bloqueada (la clave
  // vive solo en memoria), así que estos modales no tienen wallet client aunque
  // el usuario tenga sesión. Antes decían "Connect and sign…", que confunde.
  const { status: inAppStatus, biometricEnabled, biometricAvailable } = useInAppWallet()
  const address = rawAddress as Address | undefined
  const { authedPost } = useAuthedApi()
  const publicClient = usePublicClient()
  const { data: walletClient } = useWalletClient()
  const { provider: walletProvider } = useWalletProvider()
  const { available: externalAvailable } = useExternalProvider()
  const [usdtDecimals, setUsdtDecimals] = useState<number>(+(process.env.NEXT_PUBLIC_USDT_DECIMALS || 6))
  const [usdtBalance, setUsdtBalance] = useState<bigint>(0n)
  const [slearnBalance, setSlearnBalance] = useState<bigint>(0n)
  const [celoBalance, setCeloBalance] = useState<bigint>(0n)
  const [dataLoaded, setDataLoaded] = useState(false)
  const [amount, setAmount] = useState('')
  const [slearnAmount, setSlearnAmount] = useState('')
  const [showResult, setShowResult] = useState(false)
  const [resultTxHash, setResultTxHash] = useState<string | null>(null)
  const [resultCashback, setResultCashback] = useState(0)
  const [resultDistribution, setResultDistribution] = useState<DistributionItem[]>([])

  // Direcciones de token por red desde `mpdj` (mainnet canónicas, sin depender del `.env`).
  const tokenNetwork = resolveNetwork()
  const envUsdtAddress = USDT_ADDRESSES[tokenNetwork] as Address | undefined
  const slearnAddress = SLEARN_ADDRESSES[tokenNetwork] as Address | undefined
  const cId = effectiveTarget?.type === 'course-donation' ? effectiveTarget.courseId : null

  // Tokens de pago de un destino `campaign` (https://github.com/pasosdeJesus/learn.tg/issues/223): mainnet = cfg.donationTokens
  // (USDT/USDC/XAUt0), testnet = cfg.testnet (USDT Mock). La dirección/decimals
  // se resuelve del registro (el fallback de USDT/SLEARN sale de `mpdj`, por red).
  const campaignCfg = isCampaign && effectiveTarget?.type === 'campaign-donation'
    ? getCampaignConfig(effectiveTarget.slug)
    : undefined
  const payKeys = campaignCfg ? getCampaignDonationTokenKeys(campaignCfg, IS_PRODUCTION) : []
  const activePayKey = campaignCfg && payKeys.includes(payTokenKey) ? payTokenKey : (payKeys[0] ?? 'usdt')
  const activeToken = campaignCfg ? getCampaignDonationToken(campaignCfg, activePayKey, IS_PRODUCTION) : undefined
  const usdtAddress = campaignCfg ? (activeToken?.address as Address | undefined) : envUsdtAddress
  // El cashback SLEARN sale de la misma donación y se respalda con USDT de la
  // plataforma (SLEARN.mintAndReserve), por lo que solo está disponible cuando
  // se dona en USDT (el token reserva del contrato SLEARN).
  const cashbackAvailable = !!(campaignCfg && activePayKey === 'usdt')
  const effectiveCashback = receiveCashback && cashbackAvailable

  // Copia del desglose: usa el cashback EFECTIVO (marcado y disponible para el
  // token activo), no el estado crudo del checkbox — si el cashback no aplica
  // (otro token) o está desmarcado, el desglose no debe mencionar SLEARN.
  const tCopy = effectiveTarget
    ? getTargetCopy(lang || 'en', effectiveTarget, isCampaign ? { receiveCashback: effectiveCashback, pdjSharePct } : {})
    : null
  const rewardPct = tCopy?.rewardPct ?? 0

  // CELO nativo: donable máximo = saldo − gas estimado del sendTransaction
  const isNativePay = !!(campaignCfg && activeToken?.native)
  const nativeValue = isNativePay ? parseUserAmountSafe(amount, 18) : 0n
  // Reserva de gas conservadora: costo estimado ×2 + margen fijo. El precio del
  // gas puede subir entre la estimación y el envío; con ×2 el máximo donable
  // nunca deja la billetera sin gas (reportado donando CELO: el máximo salió
  // alto y no alcanzó para el gas).
  const nativeGasReserve = nativeGasCost * 2n + NATIVE_GAS_MARGIN
  const maxNative = isNativePay && celoBalance > nativeGasReserve ? celoBalance - nativeGasReserve : 0n
  const maxNativeStr = maxNative > 0n ? formatUnits(maxNative, 18) : '0'

  const usdtNum = safeParseFloat(amount)
  const slearnNum = safeParseFloat(slearnAmount)
  // Valor en USD: tokens pegados = cantidad; XAUt0 = cantidad × precio (CoinGecko)
  const totalUSDTValue = campaignCfg ? usdtNum * (payPrice ?? 0) : usdtNum + (slearnNum / SLEARN_RATE)
  const estimatedReward = totalUSDTValue * (rewardPct / 100) * SLEARN_RATE

  // Precio USD del token activo en campañas (solo los no pegados consultan API).
  // Las dependencias son campos primitivos: si dependiera del objeto `activeToken`
  // el efecto se re-ejecutaba en cada render (lluvia de peticiones a CoinGecko →
  // 429 → "price unavailable" para CELO/G$/XAUT, reportado 2026-09-20).
  const activeTokenKey = activeToken?.key
  const activeTokenPegged = activeToken?.peggedUsd
  const activeTokenCoingeckoId = activeToken?.coingeckoId
  useEffect(() => {
    let cancelled = false
    if (!campaignCfg || !activeTokenKey || activeTokenPegged) {
      setPayPrice(1)
      return () => { cancelled = true }
    }
    getTokenUsdPrice({ key: activeTokenKey, peggedUsd: activeTokenPegged, coingeckoId: activeTokenCoingeckoId })
      .then((p) => { if (!cancelled) setPayPrice(p) })
      .catch(() => { if (!cancelled) setPayPrice(null) })
    return () => { cancelled = true }
  }, [campaignCfg, activeTokenKey, activeTokenPegged, activeTokenCoingeckoId])

  // El cashback SLEARN solo aplica a donaciones en USDT (reserva del contrato
  // SLEARN vía mintAndReserve): al cambiar a otro token se apaga.
  useEffect(() => {
    if (isCampaign && !cashbackAvailable && receiveCashback) setReceiveCashback(false)
  }, [isCampaign, cashbackAvailable, receiveCashback])

  // Gas estimado para el envío de CELO nativo (campaña, token CELO)
  useEffect(() => {
    if (!isNativePay || !dataLoaded || !publicClient || !address || !recipientAddress) {
      setNativeGasCost(0n)
      return
    }
    let cancelled = false
    ;(async () => {
      // forno falla intermitentemente (igual que eth_estimateGas): reintentar
      // para no dejar el botón Donate deshabilitado por un fallo transitorio
      // (reportado al donar CELO nativo en dev/Sepolia).
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const gasPrice = await publicClient.getGasPrice()
          const gas = await publicClient.estimateGas({
            account: address, to: recipientAddress as Address, value: 0n,
          }).catch(() => 21000n)
          if (!cancelled) setNativeGasCost(gas * gasPrice)
          return
        } catch {
          if (cancelled) return
          if (attempt < 2) await new Promise((r) => setTimeout(r, 1500))
        }
      }
      if (!cancelled) setNativeGasCost(0n)
    })()
    return () => { cancelled = true }
  }, [isNativePay, dataLoaded, publicClient, address, recipientAddress])

  const { gasState, estimating, diag } = useGasEstimation({
    amount, slearnAmount, usdtDecimals,
    address, walletClient, publicClient,
    backendWalletAddress: recipientAddress, usdtAddress, slearnAddress,
    courseId: cId, celoBalance,
    balanceLoaded: dataLoaded,
  })
  // Diagnóstico de gas visible en el panel con ?diag=1 (depuración dev site)
  const gasDiagMode = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('diag')

  const {
    state: paymentState,
    error: paymentError,
    needsApproval,
    execute: executePayment,
    reset: resetPayment,
  } = useContractPayment({
    amount, slearnAmount, usdtDecimals, slearnDecimals: SLEARN_DECIMALS,
    address, walletClient, publicClient,
    backendWalletAddress: recipientAddress, usdtAddress, slearnAddress,
    courseId: cId, usdtBalance, slearnBalance, lang,
    onBackendCallback: async (params) => {
      const endpoint = effectiveTarget ? getTargetEndpoint(effectiveTarget) : '/api/add-donation'
      const payload: Record<string, unknown> = {
        walletAddress: params.walletAddress,
        donationAmountUSD: params.donationAmountUSD,
        slearnDonationAmount: params.slearnDonationAmount,
        usdtHash: params.usdtHash, slearnHash: params.slearnHash,
      }
      if (effectiveTarget?.type === 'course-donation') {
        payload.courseId = params.courseId
      }
      if (effectiveTarget?.type === 'cluster-donation') {
        payload.clusterWallet = effectiveTarget.clusterWallet
      }
      if (effectiveTarget?.type === 'country-donation') {
        payload.countryCode = effectiveTarget.countryCode
      }
      if (effectiveTarget?.type === 'campaign-donation') {
        payload.campaign = effectiveTarget.slug
        payload.payToken = activePayKey
        payload.receiveCashback = effectiveCashback
        payload.pdjSharePct = pdjSharePct
      }
      // Comentario del donante (https://github.com/pasosdeJesus/learn.tg/issues/223): disponible para todos los destinos
      // (curso, clúster, país y campaña); el backend lo guarda en el ledger.
      if (comment.trim()) payload.comment = comment.trim()
      const { data } = await authedPost<any>(endpoint, payload)
      return data
    },
    onSuccess: (data) => {
      diagMark('erc20-onSuccess', { hasDistribution: !!data?.distribution, hasIncrement: !!data?.increment })
      if (data?.slearnHash) setResultTxHash(data.slearnHash)
      else if (data?.usdtHash) setResultTxHash(data.usdtHash)
      if (data?.increment && data.increment > 0) setResultCashback(data.increment)
      if (data?.distribution) {
        setResultDistribution(getDistributionFromResponse(data, lang || 'en'))
      }
      setShowResult(true)
    },
  })

  const reset = useCallback(() => {
    setAmount('')
    setSlearnAmount('')
    setShowResult(false)
    setResultTxHash(null)
    setResultCashback(0)
    setReceiveCashback(false)
    setPdjSharePct(0)
    setComment('')
    setSendingNative(false)
    setNativeError(null)
    resetPayment()
  }, [resetPayment])

  // On success → show result screen instead of toast
  const handleResultOk = useCallback(() => {
    onSuccess?.({ increment: resultCashback, usdtHash: resultTxHash || undefined, slearnHash: resultTxHash || undefined })
    reset()
    onClose()
  }, [onSuccess, resultCashback, resultTxHash, reset, onClose])

  const closeAll = useCallback(() => {
    reset()
    onClose()
  }, [reset, onClose])

  const loadData = useCallback(async () => {
    if (!isOpen || !address || !publicClient || !recipientAddress) return
    setDataLoaded(false)
    // forno falla intermitentemente (igual que eth_estimateGas): reintentar una
    // vez y cargar saldos parciales (allSettled). Para CELO nativo no hay
    // contrato ERC-20 (usdtAddress vacío): solo se lee el balance nativo.
    const attemptLoad = async () => {
      const jobs: Promise<any>[] = []
      if (usdtAddress) {
        jobs.push(
          publicClient.readContract({ address: usdtAddress, abi: erc20Abi, functionName: 'decimals' }).catch(() => BigInt(usdtDecimals)),
          publicClient.readContract({ address: usdtAddress, abi: erc20Abi, functionName: 'balanceOf', args: [address] }) as Promise<bigint>,
        )
      }
      jobs.push(publicClient.getBalance({ address }))
      if (slearnAddress) {
        jobs.push(
          publicClient.readContract({ address: slearnAddress, abi: erc20Abi, functionName: 'balanceOf', args: [address] }) as Promise<bigint>,
        )
      }
      const results = await Promise.allSettled(jobs)
      const val = (i: number) => results[i]?.status === 'fulfilled' ? (results[i] as PromiseFulfilledResult<any>).value : null
      let i = 0
      if (usdtAddress) {
        const decimals = val(i++)
        const usdtBal = val(i++)
        if (decimals != null) setUsdtDecimals(Number(decimals))
        if (usdtBal != null) setUsdtBalance(usdtBal)
      }
      const celoBal = val(i++)
      const slearnBal = slearnAddress ? val(i) : null
      if (celoBal != null) setCeloBalance(celoBal)
      if (slearnBal != null) setSlearnBalance(slearnBal)
      // dataLoaded solo cuando el saldo CELO se leyó: la estimación de gas
      // requiere un saldo real (celoBalance=0 por fallo RPC → falso no-gas).
      if (celoBal != null) setDataLoaded(true)
      results.forEach((r, idx) => {
        if (r.status === 'rejected') {
          console.error(`[DonateModal] balance read #${idx} failed:`, (r as PromiseRejectedResult).reason?.message || r.reason)
        }
      })
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await attemptLoad()
        return
      } catch (e: any) {
        console.error('[DonateModal] loadData failed:', e?.message || String(e))
        if (attempt === 0) await new Promise((r) => setTimeout(r, 600))
      }
    }
  }, [isOpen, address, publicClient, usdtAddress, recipientAddress, usdtDecimals, slearnAddress])

  useEffect(() => { loadData() }, [loadData])

  if (!isOpen || !effectiveTarget) return null

  const t = createComponentT(lang || 'en', {
    en: {
      connectSign: 'Connect and sign with your wallet to donate',
      createInApp: 'Create or import an in-app wallet',
      createInAppHint: 'You need a wallet to donate. Create one inside learn.tg: it lives on this device and you unlock it with a password.',
      orExternal: 'or connect your external wallet from the top menu',
      wrongChain: 'Your wallet is on another network. Switch it to Celo and try again.',
      wrongChainInApp: 'We could not switch your in-app wallet to the Celo network. Try again, or donate with an external wallet on the Celo network.',
      inAppLocked: 'Your in-app wallet is locked. Unlock it with your password to donate.',
      inAppLockedGesture: 'Your in-app wallet is locked. Confirm with your fingerprint or Face ID to donate.',
      unlockInApp: 'Unlock your in-app wallet',
      unlockInAppGesture: 'Unlock with fingerprint or Face ID',
      yourBalance: 'Your USDT Balance',
      yourSlearnBalance: 'Your SLEARN Balance',
      yourCelo: 'Your CELO (gas)',
      enoughGas: 'Enough gas estimated',
      noGas: 'Not enough gas for transaction',
      noGasHint: 'From guide 3 of the Web3 & UBI course you can request Learn.tg-UBI paid in CELO to cover gas costs.',
      gasWarn: 'Gas estimation failed, proceed at your own risk',
      estimating: 'estimating...',
      amountLabel: 'Amount (USDT)',
      slearnAmountLabel: 'Amount (SLEARN)',
      enterAmount: 'Enter amount',
      max: 'Max',
      clear: 'Clear',
      cancel: 'Cancel',
      processing: 'Processing...',
      donate: 'Donate',
      missingContract: 'Missing contract env vars',
      estimatedReward: 'Estimated SLEARN reward',
      estimatedRewardValue: '~{{0}} SLEARN',
      campaignOptionsTitle: 'Donation options (this campaign)',
      campaignCashbackLabel: 'Receive 10% back as SLEARN cashback (taken from your donation)',
      campaignCashbackUsdtOnly: 'Cashback is only available for USDT donations (the SLEARN reserve is USDT).',
      campaignToPdJLabel: 'Also donate a percentage to pdJ (max 10%)',
      campaignCustomPct: 'Custom %',
      commentLabel: 'Comment (optional)',
      commentPlaceholder: 'e.g. provenance of the funds (cash collected)',
      donatingNative: 'Sending CELO…',
      donatableMax: 'Donatable (max, minus gas): {{0}} CELO',
      payWith: 'Pay with',
      balanceOfToken: 'Your {{0}} balance',
      amountLabelToken: 'Amount ({{0}})',
      tokenRate: '1 {{0}} ≈ ${{1}}',
      priceUnavailable: 'Price unavailable — cannot compute the USD value. Try again later.',
      rateUnavailableEstimated: 'Rate unavailable — the backend will compute the exact split.',
      donateToCourse: 'Donate to course',
      resultTitle: '🎉 Donation completed!',
      resultCashback: '+{{0}} SLEARN cashback',
      resultTx: 'View transaction',
      resultOk: 'OK',
    },
    es: {
      connectSign: 'Conecta y firma con tu billetera para donar',
      createInApp: 'Crear o importar la billetera de la aplicación',
      createInAppHint: 'Para donar necesitas una billetera. Créala dentro de learn.tg: vive en este dispositivo y la desbloqueas con una clave.',
      orExternal: 'o conecta tu billetera externa desde el menú de arriba',
      wrongChain: 'Tu billetera está en otra red. Cámbiala a Celo e inténtalo de nuevo.',
      wrongChainInApp: 'No pudimos cambiar tu billetera de la app a la red Celo. Inténtalo de nuevo, o dona con una billetera externa en la red Celo.',
      inAppLocked: 'Tu billetera de la aplicación está bloqueada. Desbloquéala con tu password para donar.',
      inAppLockedGesture: 'Tu billetera está bloqueada. Confirma con tu huella o Face ID para donar.',
      unlockInApp: 'Desbloquear tu billetera',
      unlockInAppGesture: 'Desbloquear con huella o Face ID',
      yourBalance: 'Tu saldo USDT',
      yourSlearnBalance: 'Tu saldo SLEARN',
      yourCelo: 'Tu CELO (gas)',
      enoughGas: 'Gas suficiente estimado',
      noGas: 'Gas insuficiente para la transaccion',
      noGasHint: 'Desde la guia 3 del curso Web3 & UBI puedes pedir Learn.tg-UBI que se paga en CELO y te permite cubrir costos de gas.',
      gasWarn: 'Fallo al estimar gas, continue bajo su propio riesgo',
      estimating: 'estimando...',
      amountLabel: 'Monto (USDT)',
      slearnAmountLabel: 'Monto (SLEARN)',
      enterAmount: 'Ingresa monto',
      max: 'Todo',
      clear: 'Limpiar',
      cancel: 'Cancelar',
      processing: 'Procesando...',
      donate: 'Donar',
      missingContract: 'Faltan variables de entorno del contrato',
      estimatedReward: 'Recompensa SLEARN estimada',
      estimatedRewardValue: '~{{0}} SLEARN',
      campaignOptionsTitle: 'Opciones de la donación (esta campaña)',
      campaignCashbackLabel: 'Recibir 10% de vuelta como cashback en SLEARN (de tu donación)',
      campaignCashbackUsdtOnly: 'El cashback solo está disponible para donaciones en USDT (la reserva de SLEARN es USDT).',
      campaignToPdJLabel: 'Donar además un porcentaje a pdJ (máx. 10%)',
      campaignCustomPct: '% personalizado',
      commentLabel: 'Comentario (opcional)',
      commentPlaceholder: 'p. ej. procedencia de los fondos (efectivo recibido)',
      donatingNative: 'Enviando CELO…',
      donatableMax: 'Donable (máx., menos gas): {{0}} CELO',
      payWith: 'Pagar con',
      balanceOfToken: 'Tu saldo de {{0}}',
      amountLabelToken: 'Monto ({{0}})',
      tokenRate: '1 {{0}} ≈ ${{1}}',
      priceUnavailable: 'Precio no disponible — no se puede calcular el valor USD. Intenta más tarde.',
      rateUnavailableEstimated: 'Tasa no disponible — el backend calculará el reparto exacto.',
      donateToCourse: 'Donar al curso',
      resultTitle: '🎉 ¡Donación completada!',
      resultCashback: '+{{0}} SLEARN de cashback',
      resultTx: 'Ver transacción',
      resultOk: 'OK',
    },
  })

  const usdtBalFmt = formatDisplay(usdtBalance, usdtDecimals)
  const slearnBalFmt = formatDisplay(slearnBalance, SLEARN_DECIMALS)
  const celoBalFmt = formatDisplay(celoBalance, 18)

  // R-#246 (2026-09-19): con la huella registrada, el modal pide el gesto de una
  // vez en lugar de mostrar un aviso que obliga a pulsar "desbloquear" y después
  // la huella. Si el gesto se cancela, el diálogo ofrece el password y el aviso queda.
  const autoUnlockTried = useRef(false)
  useEffect(() => {
    if (!isOpen || !biometricEnabled || autoUnlockTried.current) return
    if (inAppStatus !== 'locked' || walletClient) return
    autoUnlockTried.current = true
    openInAppWalletDialog()
  }, [isOpen, biometricEnabled, inAppStatus, walletClient])
  // Sin CELO (menos de 0.01): el modal muestra la guía de inmediato
  const noCelo = celoBalance < 10_000_000_000_000_000n && !isNativePay
  const hasAnyAmount = usdtNum > 0 || slearnNum > 0
  const isSubmitting = sendingNative || paymentState === 'approving' || paymentState === 'paying' || paymentState === 'confirming'
  const ercOverBalance = !isNativePay && (
    parseUserAmountSafe(amount, usdtDecimals) > usdtBalance ||
    parseUserAmountSafe(slearnAmount, SLEARN_DECIMALS) > slearnBalance
  )
  const displayError = chainError || paymentError || nativeError
  const donateDisabled = isSubmitting || !hasAnyAmount || ercOverBalance ||
    walletScheme === 'pq' ||
    // El precio USD desconocido solo bloquea tokens volátiles ERC-20 (p. ej.
    // XAUt0). En CELO nativo el reparto real lo calcula el backend en CELO, así
    // que un fallo del proveedor de precios no debe impedir donar.
    (isCampaign && payPrice == null && usdtNum > 0 && !isNativePay) ||
    (hasAnyAmount && gasState === 'no-gas' && !isNativePay) ||
    (isNativePay && (nativeValue <= 0n || nativeValue > maxNative || nativeGasCost === 0n))

  // Donación en CELO nativo: envía value al backend y llama al verify (el
  // backend valida tx.value y reenvía por sendTransaction).
  const handleNativeDonate = async () => {
    if (walletScheme === 'pq') return
    if (!address || !walletClient || !recipientAddress) {
      setNativeError(inAppStatus === 'locked'
        ? (biometricEnabled ? t('inAppLockedGesture') : t('inAppLocked'))
        : t('connectSign'))
      return
    }
    if (nativeValue <= 0n || nativeValue > maxNative || nativeGasCost === 0n) {
      setNativeError('Amount exceeds the donatable CELO (balance minus gas)')
      return
    }
    setSendingNative(true)
    setNativeError(null)
    try {
      // Re-estimar el gas justo antes de enviar y descontar el margen: el
      // proveedor rechaza si el coste total (gas + value) supera el saldo.
      let reserve = nativeGasCost
      try {
        const gp = await publicClient?.getGasPrice()
        const g = await publicClient?.estimateGas({ account: address, to: recipientAddress as Address, value: 1n }).catch(() => 21000n)
        if (gp && g) reserve = g * gp
      } catch { /* keep previous reserve */ }
      const safeMax = celoBalance > reserve * 2n + NATIVE_GAS_MARGIN ? celoBalance - reserve * 2n - NATIVE_GAS_MARGIN : 0n
      if (nativeValue <= 0n || nativeValue > safeMax) {
        setNativeError('Amount exceeds the donatable CELO (balance minus gas and margin)')
        return
      }
      // Rabby (y algunas wallets) fallan con "no support chain found" si la red
      // no está activa: asegurar la cadena antes de enviar (switch/add chain).
      const w = walletClient as any
      const targetChain = IS_PRODUCTION ? celo : celoSepolia
      try {
        const current = await w.getChainId?.()
        if (Number(current) !== targetChain.id) {
          try { await w.switchChain?.({ id: targetChain.id }) } catch {
            try { await w.addChain?.({ chain: targetChain }) } catch { /* provider may still accept the tx */ }
          }
        }
      } catch { /* wallet may not implement chain methods — continue */ }
      // Timeout para no quedarse colgado en "Sending…" si la wallet no confirma
      const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T> =>
        Promise.race([
          p,
          new Promise<T>((_, rej) => setTimeout(() => rej(new Error('The wallet did not confirm the transaction (timeout)')), ms)),
        ])
      const txHash = await withTimeout<string>(
        walletClient.sendTransaction({ to: recipientAddress, value: nativeValue }),
        90000,
      )
      const endpoint = getTargetEndpoint(effectiveTarget!)
      const payload: Record<string, unknown> = {
        walletAddress: address,
        donationAmountUSD: usdtNum,
        slearnDonationAmount: 0,
        usdtHash: txHash,
      }
      if (effectiveTarget?.type === 'campaign-donation') {
        payload.campaign = effectiveTarget.slug
        payload.payToken = 'celo'
        payload.receiveCashback = effectiveCashback
        payload.pdjSharePct = pdjSharePct
      }
      if (comment.trim()) payload.comment = comment.trim()
      const { data } = await authedPost<any>(endpoint, payload)
      diagMark('native-verify-ok', { hasDistribution: !!data?.distribution, hasIncrement: !!data?.increment })
      setResultTxHash(txHash)
      if (data?.increment && data.increment > 0) setResultCashback(data.increment)
      if (data?.distribution) setResultDistribution(getDistributionFromResponse(data, lang || 'en'))
      setShowResult(true)
    } catch (e: any) {
      console.error('[DonateModal] native CELO donation failed:', e?.shortMessage || e?.message || e)
      diagMark('native-error', { msg: String(e?.message || e).slice(0, 120) })
      const respErr = e?.response?.data?.error || e?.response?.data?.message
      const raw = respErr || e?.shortMessage || e?.message || String(e)
      setNativeError(/no support chain/i.test(raw)
        ? `${raw} — add the ${IS_PRODUCTION ? 'Celo (42220)' : 'Celo Sepolia (11142220)'} network in your wallet and retry.`
        : raw)
    } finally {
      setSendingNative(false)
    }
  }
  // TEMP-DIAG (R-#227 problema 1): marcador global + timestamps para saber si
  // un evento de wallet (accountsChanged/disconnect) recarga la página durante
  // la donación, antes del fix. Eliminar tras el diagnóstico.
  const diagTs = () => new Date().toISOString()
  const diagMark = (what: string, extra?: Record<string, unknown>) => {
    const rec = { t: diagTs(), what, ...extra }
    ;(window as any).__donationDiag = rec
    console.log('[DonateDiag]', JSON.stringify(rec))
  }

  const setDonationInFlight = (v: boolean) => {
    ;(window as any).__donationInFlight = v
  }

  const handleDonateClick = async () => {
    if (walletScheme === 'pq') return
    diagMark('donateClick', { isNative: isNativePay, target: effectiveTarget?.type })
    // R-#266: pre-flight de red antes de enviar. viem lanza `ChainMismatchError` cuando la
    // billetera está en otra red (una billetera creada en el sitio de desarrollo pagando en
    // producción, reporte del operador del 2026-09-27); se intenta el cambio —la billetera
    // in-app también puede— y sólo si no se aplica se explica con claridad.
    setChainError(null)
    // Reporte del operador (2026-10-28, compra de curso): al reintentar, el error anterior
    // seguía en pantalla mientras el pago avanzaba y parecía otro fallo. El `execute` del
    // motor no limpia el error, así que se limpia aquí; mismo patrón en CheckoutModal.
    setNativeError(null)
    resetPayment()
    try {
      await ensureWalletChain(walletClient as never, getAppChain(), walletProvider)
    } catch (error) {
      setChainError(error instanceof WrongChainError && error.isInApp ? t('wrongChainInApp') : t('wrongChain'))
      return
    }
    setDonationInFlight(true)
    if (isNativePay) void handleNativeDonate(); else await executePayment()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 relative max-h-[90vh] overflow-y-auto mx-4">
        {showResult ? (
          <div className="text-center py-6">
            <button onClick={handleResultOk} className="absolute top-3 right-3 text-gray-400 hover:text-gray-600 text-lg leading-none">✕</button>
            <h2 className="text-xl font-semibold mb-4">{t('resultTitle')}</h2>
            {resultCashback > 0 && (
              <p className="text-lg text-green-700 font-medium mb-4">{t('resultCashback', resultCashback.toFixed(2))}</p>
            )}
            {/* Distribution breakdown from actual on-chain data */}
            {resultDistribution.length > 0 && (
              <div className="text-left text-sm space-y-1 mb-4 bg-gray-50 rounded-lg p-3">
                {resultDistribution.map((item, i) => (
                  <div key={i} className="flex justify-between">
                    <span className="text-gray-700">{item.destination}</span>
                    <span className="font-mono font-medium">{Number(item.amount).toFixed?.(2) ?? item.amount} {item.crypto.toUpperCase()}</span>
                  </div>
                ))}
              </div>
            )}
            {resultTxHash && (() => {
              const explorerBase = process.env.NEXT_PUBLIC_NETWORK === 'celo' ? 'https://celo.blockscout.com' : 'https://celo-sepolia.blockscout.com'
              const txLink = `${explorerBase}/tx/${resultTxHash}`
              return (
                <a href={txLink} target="_blank" rel="noopener noreferrer"
                  className="inline-block text-sm text-blue-600 underline break-all mb-6">
                  {t('resultTx')}
                </a>
              )
            })()}
            <button onClick={handleResultOk}
              className="mt-4 w-full rounded px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700">
              {t('resultOk')}
            </button>
          </div>
        ) : address && walletClient && dataLoaded && (gasState === 'no-gas' || noCelo) ? (
          <GasInsufficientPanel lang={lang || 'en'} onClose={closeAll} diag={gasDiagMode ? diag : null} />
        ) : (
          <>
            <button onClick={closeAll} className="absolute top-3 right-3 text-gray-400 hover:text-gray-600 text-lg leading-none">✕</button>
            <h2 className="text-xl font-semibold mb-4">{tCopy?.title || t('donateToCourse')}</h2>

        {walletScheme === 'pq' && (
          <div className="mb-4">
            <PqFundsBlockedNotice lang={lang || 'en'} />
          </div>
        )}

        {(!address || !walletClient) && inAppStatus !== 'locked' && (
          <div className="text-sm text-amber-800 bg-amber-100 rounded p-3 mb-4" data-testid="wallet-missing">
            {t('createInAppHint')}
            <button
              type="button"
              data-testid="wallet-create-request"
              onClick={() => openInAppWalletDialog()}
              className="ml-2 underline font-medium"
            >
              {t('createInApp')}
            </button>
            {externalAvailable && <span className="block text-xs mt-1">{t('orExternal')}</span>}
          </div>
        )}
        {!walletClient && inAppStatus === 'locked' && (
          <div className="text-sm text-amber-800 bg-amber-100 rounded p-3 mb-4">
            {biometricEnabled ? t('inAppLockedGesture') : t('inAppLocked')}
            <button
              type="button"
              data-testid="wallet-unlock-request"
              onClick={() => openInAppWalletDialog()}
              className="ml-2 underline font-medium"
            >
              {biometricEnabled ? t('unlockInAppGesture') : t('unlockInApp')}
            </button>
          </div>
        )}
        {(!recipientAddress || (!isNativePay && !usdtAddress)) && (
          <div className="text-sm text-red-600 mb-4">{t('missingContract')}</div>
        )}

        <div className="space-y-2 text-sm">
          {isNativePay ? (
            <>
              <div>{t('balanceOfToken', 'CELO')}: <span className="font-mono">{celoBalFmt}</span></div>
              <div className="text-xs text-gray-500">{t('donatableMax', maxNativeStr)}</div>
            </>
          ) : (
            <div>{isCampaign && activeToken ? t('balanceOfToken', activeToken.symbol) : t('yourBalance')}: <span className="font-mono">{usdtBalFmt}</span></div>
          )}
          {!isCampaign && slearnAddress && (
            <div>{t('yourSlearnBalance')}: <span className="font-mono">{slearnBalFmt}</span></div>
          )}
          {!isNativePay && <div>{t('yourCelo')}: <span className="font-mono">{celoBalFmt}</span></div>}
          {hasAnyAmount && (
            <>
              <div className={gasState === 'ok' ? 'text-green-600' : gasState === 'no-gas' ? 'text-red-600' : gasState === 'warn' ? 'text-yellow-600' : 'text-gray-500'}>
                {gasState === 'ok' && t('enoughGas')}
                {gasState === 'no-gas' && t('noGas')}
                {gasState === 'warn' && t('gasWarn')}
                {estimating && <span className="ml-2 animate-pulse">{t('estimating')}</span>}
              </div>
              {gasState === 'no-gas' && (
                <div className="mt-2 text-xs bg-blue-50 border border-blue-200 rounded p-2">
                  {t('noGasHint')}
                </div>
              )}
            </>
          )}
        </div>

        {isCampaign && payKeys.length > 1 && campaignCfg && (
          <div className="mt-4 text-sm">
            <div className="mb-1 font-medium">{t('payWith')}</div>
            <div className="flex flex-wrap items-center gap-2">
              {payKeys.map((k) => {
                const tk = getCampaignDonationToken(campaignCfg, k, IS_PRODUCTION)
                if (!tk) return null
                return (
                  <button key={k} type="button" onClick={() => { setPayTokenKey(k); setAmount('') }}
                    className={`px-3 py-1.5 rounded-full border text-xs ${activePayKey === k ? 'bg-blue-600 text-white border-blue-600' : 'bg-white border-gray-300 hover:bg-gray-50'}`}>
                    {tk.symbol}
                  </button>
                )
              })}
            </div>
            {activeToken && !activeToken.peggedUsd && (
              <p className={`mt-1 text-xs ${payPrice == null && !isNativePay ? 'text-red-600' : 'text-gray-500'}`}>
                {payPrice == null
                  ? (isNativePay ? t('rateUnavailableEstimated') : t('priceUnavailable'))
                  : t('tokenRate', activeToken.symbol, payPrice.toFixed(2))}
              </p>
            )}
          </div>
        )}

        <div className="mt-4">
          <label htmlFor="donate-comment" className="block text-xs mb-1 text-gray-600">{t('commentLabel')}</label>
          <input id="donate-comment" type="text" maxLength={200}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={t('commentPlaceholder')}
            className="w-full border rounded px-2 py-1.5 text-xs focus:outline-none focus:ring focus:border-gray-400" />
        </div>

        {isCampaign && (
          <div className="mt-4 space-y-3 border border-gray-200 rounded-lg p-3 text-sm">
            <div className="font-medium">{t('campaignOptionsTitle')}</div>
            <label className="flex items-start gap-2 cursor-pointer">
              <input type="checkbox" checked={effectiveCashback} disabled={!cashbackAvailable}
                onChange={(e) => setReceiveCashback(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-blue-600" />
              <span className={cashbackAvailable ? '' : 'text-gray-400'}>
                <span>{t('campaignCashbackLabel')}</span>
                {!cashbackAvailable && (
                  <span className="block text-xs text-gray-400 mt-0.5">{t('campaignCashbackUsdtOnly')}</span>
                )}
              </span>
            </label>
            <div>
              <div className="mb-1">{t('campaignToPdJLabel')}</div>
              <div className="flex flex-wrap items-center gap-2">
                {[0, 5, 10].map((p) => (
                  <button key={p} type="button" onClick={() => setPdjSharePct(p)}
                    className={`px-2 py-1 rounded border text-xs ${pdjSharePct === p ? 'bg-blue-600 text-white border-blue-600' : 'bg-white border-gray-300 hover:bg-gray-50'}`}>
                    {p === 0 ? '0%' : `${p}%`}
                  </button>
                ))}
                <input type="number" min={0} max={10} step={1} value={pdjSharePct}
                  onChange={(e) => setPdjSharePct(Math.min(10, Math.max(0, Number(e.target.value) || 0)))}
                  className="w-20 border rounded px-2 py-1 text-xs" placeholder={t('campaignCustomPct')} />
                <span className="text-xs text-gray-500">%</span>
              </div>
            </div>
          </div>
        )}

        {tCopy?.splitInfo && (
          <div className="mt-4 text-xs bg-yellow-50 border border-yellow-200 rounded p-3">{tCopy.splitInfo}</div>
        )}

        {hasAnyAmount && rewardPct > 0 && totalUSDTValue > 0 && (
          <div className="mt-3 text-xs bg-green-50 border border-green-200 rounded p-3">
            <strong>{tCopy?.rewardLabel || t('estimatedReward')}:</strong> {t('estimatedRewardValue', estimatedReward.toFixed(2))}
          </div>
        )}

        <div className="mt-4">
          <label htmlFor="donate-amount" className="block text-sm mb-1">{isCampaign && activeToken ? t('amountLabelToken', activeToken.symbol) : t('amountLabel')}</label>
          <input id="donate-amount" type="number" min="0" step={1 / 10 ** Math.min(usdtDecimals, 6)}
            className="w-full border rounded px-3 py-2 text-sm focus:outline-none focus:ring focus:border-gray-400"
            value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={t('enterAmount')} />
          <div className="flex justify-end mt-1 space-x-2 text-xs">
            <button onClick={() => setAmount(isNativePay ? maxNativeStr : Number(formatUnits(usdtBalance, usdtDecimals)).toString())} className="text-blue-600 hover:underline">{t('max')}</button>
            <button onClick={() => setAmount('')} className="text-gray-500 hover:underline">{t('clear')}</button>
          </div>
        </div>

        {!isCampaign && (
        <div className="mt-3">
          <label htmlFor="donate-slearn-amount" className="block text-sm mb-1">{t('slearnAmountLabel')}</label>
          <input id="donate-slearn-amount" type="number" min="0" step={1 / 10 ** SLEARN_DECIMALS}
            className="w-full border rounded px-3 py-2 text-sm focus:outline-none focus:ring focus:border-gray-400"
            value={slearnAmount} onChange={(e) => setSlearnAmount(e.target.value)} placeholder={t('enterAmount')} />
          <div className="flex justify-end mt-1 space-x-2 text-xs">
            <button onClick={() => setSlearnAmount(Number(formatUnits(slearnBalance, SLEARN_DECIMALS)).toString())} className="text-blue-600 hover:underline">{t('max')}</button>
            <button onClick={() => setSlearnAmount('')} className="text-gray-500 hover:underline">{t('clear')}</button>
          </div>
        </div>
        )}

        <div className="flex gap-3 mt-6">
          <button onClick={closeAll} className="flex-1 border rounded px-4 py-2 text-sm hover:bg-gray-50">{t('cancel')}</button>
          <button onClick={handleDonateClick} disabled={donateDisabled}
            className={`flex-1 rounded px-4 py-2 text-sm font-medium text-white ${donateDisabled ? 'bg-gray-400 cursor-not-allowed' : 'bg-blue-600 hover:bg-blue-700'}`}>
            {isSubmitting ? (isNativePay ? t('donatingNative') : t('processing')) : t('donate')}
          </button>
        </div>

        {displayError && (
          <div className="mt-3 text-sm">
            <div className="bg-red-50 border border-red-300 rounded p-3">
              <p className="font-semibold text-red-700 mb-1">Error</p>
              <pre className="whitespace-pre-wrap text-red-600 text-xs max-h-32 overflow-y-auto">{displayError}</pre>
              <button onClick={() => navigator.clipboard.writeText(displayError)}
                className="mt-1 text-xs text-red-500 underline hover:text-red-700">
                {lang === 'es' ? 'Copiar error' : 'Copy error'}
              </button>
            </div>
          </div>
        )}
          </>
        )}
      </div>
    </div>
  )
}

export default DonateModal
