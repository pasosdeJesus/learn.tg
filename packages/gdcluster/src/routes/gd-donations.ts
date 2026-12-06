import { NextRequest, NextResponse } from 'next/server'
import { type Address } from 'viem'
import { getClusterFundsAddress } from '../lib/gd-cluster-routing.js'
import ClusterFundsV2Abi from '../abis/ClusterFundsV2.json'
import SLEARNAbi from '../abis/SLEARN.json'
import { erc20Abi } from '@learn-tg/rewards/lib/donate-utils'
import { verifyTransfer } from '@learn-tg/rewards/lib/verify-transfer'
import { getSlearnAddress } from '@learn-tg/rewards/lib/deployments'
import {
  getCampaignConfig,
  getCampaignDonationToken,
  getCampaignDonationTokenKeys,
  campaignDonorSplit,
  splitRawAmount,
  getPdJTreasuryAddress,
  CAMPAIGN_CASHBACK_PCT,
  CAMPAIGN_PDJ_MAX_PCT,
} from '../lib/donation-target.js'
import { getTokenUsdPrice, round2 } from '../lib/token-prices.js'
import { invalidateCampaignMovements } from './campaign-movements.js'
import type { GdclusterDeps } from '../index.js'

const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'

// Alertas a verificadores (https://github.com/pasosdeJesus/learn.tg/issues/223 — patrón "billetera del backend como
// intermediaria"): type/refKey genéricos; cada operación que deja fondos
// pendientes en la billetera del backend usa el mecanismo de
// apps/web/lib/verifier-alerts.ts vía deps D2 (notifyVerifiers /
// resolveVerifierAlert).
const FORWARD_PENDING_ALERT_TYPE = 'funds_forward_pending'

export function campaignAlertRefKey(slug: string, donorTxHash: string): string {
  return `campaign:${slug}:${donorTxHash.toLowerCase()}`
}

function pendingForwardAlertCopy(slug: string, detail?: string): { title: string; content: string; link?: string } {
  return {
    title: 'Reenvío de fondos pendiente / Pending funds forward',
    content: `Campaña ${slug}: una donación registrada dejó fondos en la billetera del backend sin reenviar (hash pendiente). Se reintenta automáticamente; al resolverse, esta alerta se marca como leída para todos. / Campaign ${slug}: a recorded donation left funds in the backend wallet pending relay. It retries automatically; once resolved, this alert is marked read for everyone.${
      detail ? `\n${detail}` : ''
    }`,
    link: '',
  }
}

/**
 * Direcciones de los tokens de la donación **según la red**. Leer sólo
 * `NEXT_PUBLIC_USDT_TESTNET`/`NEXT_PUBLIC_SLEARN_TESTNET` funcionaba en el sitio
 * de desarrollo (Sepolia, donde existen) y rompía en producción: en mainnet esas
 * variables no están y `getUsdtAddress()` las ignora a propósito, así que las dos
 * rutas quedaban en `''`, ninguna transferencia coincidía y una donación a un
 * fondo de país contestaba 500 «No USDT or SLEARN transfer to backend wallet
 * found» (medido 2026-12-04).
 */
export async function donationTokenAddresses(): Promise<{ usdt?: Address; slearn?: Address }> {
  const mainnet = process.env.NEXT_PUBLIC_NETWORK === 'celo'
  const network = mainnet ? 'celo' : 'celoSepolia'
  const { USDT_ADDRESSES } = await import('@pasosdejesus/mpdj/blockchain/ecosystem-addresses')
  const usdtOverride = mainnet ? undefined : process.env.NEXT_PUBLIC_USDT_TESTNET
  let slearn = (mainnet ? undefined : process.env.NEXT_PUBLIC_SLEARN_TESTNET) as Address | undefined
  if (!slearn) {
    try {
      slearn = (await getSlearnAddress()) as Address
    } catch {
      slearn = undefined
    }
  }
  return { usdt: (usdtOverride || USDT_ADDRESSES[network]) as Address | undefined, slearn }
}

async function extractAmountsFromReceipt(
  deps: GdclusterDeps,
  txHash: string,
  backendWallet: string,
  tokens: { usdt?: Address; slearn?: Address },
) {
  // Poll across several RPCs: forno can lag indexing freshly-mined receipts
  // while mirrors (ankr/drpc/publicnode) return them immediately.
  const { receipt } = await deps.backend.fetchTxWithReceipt(txHash as `0x${string}`)
  if (!receipt || receipt.status !== 'success') {
    throw new Error('Transaction not found or failed')
  }

  const usdtAddr = (tokens.usdt || '').toLowerCase()
  const slearnAddr = (tokens.slearn || '').toLowerCase()

  let usdtAmount = 0n
  let slearnAmount = 0n

  for (const log of receipt.logs) {
    if (log.topics[0] !== TRANSFER_TOPIC) continue
    const logAddr = log.address.toLowerCase()
    const to = `0x${log.topics[2]!.slice(26)}`
    if (to.toLowerCase() !== backendWallet) continue
    const value = BigInt(log.data)
    if (logAddr === usdtAddr) usdtAmount += value
    else if (logAddr === slearnAddr) slearnAmount += value
  }

  if (usdtAmount === 0n && slearnAmount === 0n) {
    throw new Error('No USDT or SLEARN transfer to backend wallet found')
  }

  return { usdtAmount, slearnAmount }
}

export async function verifyDonation(deps: GdclusterDeps, req: NextRequest) {
  try {
    const body = await req.json()
    const { walletAddress, clusterWallet, countryCode, usdtHash, slearnHash, comment } = body

    if (!walletAddress) {
      return NextResponse.json({ error: 'Missing auth fields' }, { status: 400 })
    }
    if (!clusterWallet && !countryCode) {
      return NextResponse.json({ error: 'clusterWallet or countryCode required' }, { status: 400 })
    }

    const db = deps.db()
    const auth = await deps.authenticateUser(db, walletAddress)
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    // Comentario opcional del donante (procedencia de los fondos), igual que en
    // las donaciones a campaña: máx 200 chars, sin saltos de línea.
    const donorComment = typeof comment === 'string' ? comment.replace(/\s+/g, ' ').trim().slice(0, 200) : undefined
    const commentSuffix = donorComment ? `\ncomment: ${donorComment}` : ''

    if (countryCode) {
      const country = await db.selectFrom('msip_pais').select(['id', 'tipo_region']).where('alfa2', '=', countryCode).executeTakeFirst()
      if (!country || country.tipo_region !== 1) {
        return NextResponse.json({ error: 'Donations are available only in countries classified as type 1' }, { status: 403 })
      }
    }

    const pub = deps.backend.getPublicClient()
    const backendWallet = deps.backend.getBackendWalletLower()

    const txHash = (usdtHash || slearnHash) as string
    if (!txHash) {
      return NextResponse.json({ error: 'No transaction hash provided' }, { status: 400 })
    }

    const tokens = await donationTokenAddresses()
    const { usdtAmount, slearnAmount } = await extractAmountsFromReceipt(deps, txHash, backendWallet, tokens)

    const cfAddress = await getClusterFundsAddress()
    const wallet = deps.backend.getWalletClient()
    const chain = (wallet as any).chain || pub.chain

    let nonce = await pub.getTransactionCount({
      address: (await wallet.getAddresses())[0],
      blockTag: 'pending',
    })

    const sendWithNonce = async (args: any) => {
      return deps.backend.sendTxAndWait(wallet, pub, { ...args, chain, nonce: nonce++ })
    }

    const usdtAddr = tokens.usdt
    const slearnAddr = tokens.slearn

    if (usdtAmount > 0n && usdtAddr) {
      await sendWithNonce({
        address: usdtAddr, abi: erc20Abi, functionName: 'transfer',
        args: [cfAddress, usdtAmount],
      })
    }
    if (slearnAmount > 0n && slearnAddr) {
      await sendWithNonce({
        address: slearnAddr, abi: erc20Abi, functionName: 'transfer',
        args: [cfAddress, slearnAmount],
      })
    }

    if (clusterWallet) {
      await sendWithNonce({
        address: cfAddress, abi: ClusterFundsV2Abi, functionName: 'processDonation',
        args: [txHash, clusterWallet as Address, walletAddress as Address, usdtAmount, slearnAmount],
      })
    } else if (countryCode) {
      await sendWithNonce({
        address: cfAddress, abi: ClusterFundsV2Abi, functionName: 'processCountryDonation',
        args: [txHash, countryCode, walletAddress as Address, usdtAmount, slearnAmount],
      })
    }

    // Record: one row per crypto, plus reward row. Distribution in metadata.
    const usdtValue = Number(usdtAmount) / 1e6
    const slearnValue = Number(slearnAmount) / 1e2
    const totalValue = usdtValue + (slearnValue / deps.backend.SLEARN_RATE)
    const slearnCashback = Math.round(totalValue * 0.10 * deps.backend.SLEARN_RATE * 100) / 100

    const dest = countryCode ? `country:${countryCode}` : `cluster:${clusterWallet}`

    // Distribution: 80% fund, 10% pdJ, 10% cashback (SLEARN)
    const distribution = []
    if (usdtValue > 0) distribution.push({ destination: 'fund', amount: usdtValue * 0.8, crypto: 'usdt' })
    if (slearnValue > 0) distribution.push({ destination: 'fund', amount: slearnValue * 0.8, crypto: 'slearn' })
    if (usdtValue > 0) distribution.push({ destination: 'pdJ', amount: usdtValue * 0.1, crypto: 'usdt' })
    if (slearnValue > 0) distribution.push({ destination: 'pdJ', amount: slearnValue * 0.1, crypto: 'slearn' })
    if (slearnCashback > 0) distribution.push({ destination: 'cashback', amount: slearnCashback, crypto: 'slearn' })

    const breakdownText = distribution
      .map(d => `${d.destination}: ${d.amount.toFixed(2)} ${d.crypto.toUpperCase()}`)
      .join('\n')

    if (usdtAmount > 0n) {
      await db.insertInto('transaction').values({
        usuario_id: auth.usuario.id, wallet: walletAddress, crypto: 'usdt',
        type: 'donation', amount: usdtValue, balance_impact: -usdtValue,
        date: new Date(), hash: usdtHash as string, categoria: 'donation',
        subcategoria: countryCode ? 'country' : 'cluster',
        descripcion: `donated: ${usdtValue.toFixed(2)} USDT\n${breakdownText}${commentSuffix}`,
        metadata: { destination: dest, clusterWallet, countryCode, distribution, comment: donorComment },
        created_at: new Date(), updated_at: new Date(),
      } as any).execute()
    }
    if (slearnAmount > 0n) {
      await db.insertInto('transaction').values({
        usuario_id: auth.usuario.id, wallet: walletAddress, crypto: 'slearn',
        type: 'donation', amount: slearnValue, balance_impact: -slearnValue,
        date: new Date(), hash: slearnHash as string, categoria: 'donation',
        subcategoria: countryCode ? 'country' : 'cluster',
        descripcion: `donated: ${slearnValue.toFixed(2)} SLEARN\n${breakdownText}${commentSuffix}`,
        metadata: { destination: dest, clusterWallet, countryCode, distribution, comment: donorComment },
        created_at: new Date(), updated_at: new Date(),
      } as any).execute()
    }
    if (slearnCashback > 0) {
      await db.insertInto('transaction').values({
        usuario_id: auth.usuario.id, wallet: walletAddress, crypto: 'slearn',
        type: 'donation_reward', amount: slearnCashback, balance_impact: slearnCashback,
        date: new Date(), hash: null, categoria: 'cashback',
        subcategoria: countryCode ? 'country' : 'cluster',
        descripcion: `${dest} cashback: ${slearnCashback.toFixed(2)} SLEARN (10%)`,
        metadata: { destination: 'cashback', clusterWallet, countryCode },
        created_at: new Date(), updated_at: new Date(),
      } as any).execute()
    }

    return NextResponse.json({
      success: true, txHash,
      usdtAmount: String(usdtAmount), slearnAmount: String(slearnAmount),
      increment: slearnCashback,
      distribution,
    })
  } catch (error) {
    console.error('Error verifying donation:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function donationHistory(deps: GdclusterDeps, req: NextRequest) {
  const wallet = req.nextUrl.searchParams.get('walletAddress') || ''

  try {
    const db = deps.db()
    const auth = await deps.authenticateUser(db, wallet)
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const donations = await db
      .selectFrom('transaction')
      .select(['id', 'crypto', 'amount', 'hash', 'date', 'subcategoria', 'metadata'])
      .where('usuario_id', '=', auth.usuario.id)
      .where('type', '=', 'donation' as any)
      .orderBy('date', 'desc')
      .limit(50)
      .execute()

    return NextResponse.json({ donations })
  } catch (error) {
    console.error('Error fetching donation history:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * Verifica una donación a una campaña (https://github.com/pasosdeJesus/learn.tg/issues/223 §4.1) — Celo mainnet only.
 *
 * Flujo: el donante envió el token a la billetera del backend (vía DonateModal
 * / useContractPayment). Aquí se verifica el transfer on-chain y se:
 *  1. Reenvía AUTOMÁTICA e INMEDIATAMENTE la parte de la campaña (neta del
 *     cashback: (100 − pdjSharePct − 10)%) a la billetera destino de la
 *     campaña (con cashback OFF: (100 − pdjSharePct)%).
 *  2. Reenvía la parte pdJ (pdjSharePct%, tope 10) a
 *     NEXT_PUBLIC_PDJ_TREASURY_ADDRESS cuando el donante la eligió.
 *  3. Si `receiveCashback` (solo donaciones en USDT, el token reserva del
 *     contrato SLEARN) → el cashback sale DE LA MISMA donación: se retiene el
 *     10% en USDT y se entrega vía `SLEARN.mintAndReserve` (el USDT va a la
 *     reserva caliente y se mintea el SLEARN al donante; requiere MINTER_ROLE).
 *  4. Registra en `transaction` (una fila por pago + una fila `donation_reward`
 *     cuando hay cashback) con el split denormalizado en metadata.
 *
 * La restricción `(crypto, hash)` UNIQUE impide duplicar filas (replay).
 *
 * Consciente de red (https://github.com/pasosdeJesus/learn.tg/issues/223 + testnet): en mainnet (42220) se aceptan los
 * tokens de `cfg.donationTokens` (USDT/USDC/XAUt0; USDC/XAUt0 registran filas
 * `transaction.crypto` = 'usdc'/'xaut0', migración 20260903120000); en Celo
 * Sepolia (11142220) solo los de `cfg.testnet` (hoy USDT Mock). El valor USD
 * usa precio de mercado (pegados = 1; XAUt0 = CoinGecko). CELO nativo y G$
 * quedan pendientes (verify ERC-20 actual).
 */
export async function verifyCampaignDonation(deps: GdclusterDeps, req: NextRequest, params?: Record<string, string>) {
  try {
    const slug = params?.slug || ''
    const cfg = getCampaignConfig(slug)
    if (!cfg) {
      return NextResponse.json({ error: `Unknown campaign: ${slug}` }, { status: 404 })
    }

    const body = await req.json()
    const { walletAddress, payToken, usdtHash, receiveCashback, pdjSharePct, comment } = body

    if (!walletAddress) {
      return NextResponse.json({ error: 'Missing auth fields' }, { status: 400 })
    }
    if (!usdtHash) {
      return NextResponse.json({ error: 'No transaction hash provided' }, { status: 400 })
    }

    const optsPct = Number(pdjSharePct ?? 0)
    if (Number.isNaN(optsPct) || optsPct < 0 || optsPct > CAMPAIGN_PDJ_MAX_PCT) {
      return NextResponse.json({
        error: `pdjSharePct must be between 0 and ${CAMPAIGN_PDJ_MAX_PCT} (the campaign keeps the rest)`,
      }, { status: 400 })
    }
    const optsCashback = receiveCashback !== false
    // Comentario opcional del donante (p. ej. procedencia de los fondos,
    // donación en efectivo recibida) — solo texto, máx 200 chars, sin saltos.
    const donorComment = typeof comment === 'string' ? comment.replace(/\s+/g, ' ').trim().slice(0, 200) : undefined

    const db = deps.db()
    const auth = await deps.authenticateUser(db, walletAddress)
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    // Red activa: mainnet (42220) o Celo Sepolia (11142220)
    const pub = deps.backend.getPublicClient()
    const chainId = Number((pub as any).chain?.id ?? 42220)
    if (chainId !== 42220 && chainId !== 11142220) {
      return NextResponse.json({ error: `Unsupported network (chainId ${chainId}); campaign donations run on Celo mainnet or Celo Sepolia` }, { status: 400 })
    }
    const mainnet = chainId === 42220

    const payKey = payToken || 'usdt'
    const allowedKeys = getCampaignDonationTokenKeys(cfg, mainnet)
    if (!allowedKeys.includes(payKey)) {
      return NextResponse.json({
        error: `Donations in ${payKey} are not enabled for this campaign ${mainnet ? 'on Celo mainnet' : 'on Celo Sepolia'}. Allowed: ${allowedKeys.join(', ')}`,
      }, { status: 400 })
    }
    const payCfg = getCampaignDonationToken(cfg, payKey, mainnet)
    if (!payCfg) return NextResponse.json({ error: `Campaign has no ${payKey} token configured for this network` }, { status: 500 })
    // El cashback SLEARN sale de la misma donación y se respalda con USDT de la
    // plataforma vía SLEARN.mintAndReserve (el token reserva del contrato
    // SLEARN), por lo que solo aplica a donaciones pagadas en USDT.
    if (optsCashback && payKey !== 'usdt') {
      return NextResponse.json({
        error: `The SLEARN cashback is only available for USDT donations (its reserve is the platform USDT); for ${payKey} donations please donate with the cashback off`,
      }, { status: 400 })
    }
    const isNative = payKey === 'celo' // CELO no es ERC-20: verify y reenvío por valor
    const tokenAddr = payCfg.address as Address
    const tokenDecimals = payCfg.decimals

    const backendWallet = deps.backend.getBackendWalletLower()

    let tokenAmount: bigint
    if (isNative) {
      try {
        const { receipt, tx } = await deps.backend.fetchTxWithReceipt(usdtHash as `0x${string}`)
        if (!receipt || receipt.status !== 'success') {
          return NextResponse.json({ error: 'CELO transfer failed on-chain' }, { status: 400 })
        }
        const to = (receipt.to || '').toLowerCase()
        if (to !== backendWallet) {
          return NextResponse.json({ error: 'CELO transfer was not sent to the backend wallet' }, { status: 400 })
        }
        if ((tx.from || '').toLowerCase() !== walletAddress.toLowerCase()) {
          return NextResponse.json({ error: 'CELO transfer was not sent from the expected wallet' }, { status: 400 })
        }
        if (!tx.value || tx.value <= 0n) {
          return NextResponse.json({ error: 'CELO transfer amount must be greater than zero' }, { status: 400 })
        }
        tokenAmount = tx.value
      } catch (e: any) {
        console.error('[CampaignDonation] CELO verify failed:', e?.shortMessage || e?.message || e)
        return NextResponse.json({
          error: `CELO transfer verification failed: ${e?.shortMessage || e?.message || String(e)}`,
        }, { status: 400 })
      }
    } else {
      try {
        const verified = await verifyTransfer(
          deps.backend.fetchTxWithReceipt, pub, usdtHash, payKey,
          walletAddress, backendWallet, tokenAddr, 24 * 60 * 60 * 1000,
        )
        tokenAmount = verified.amount
      } catch (e: any) {
        console.error('[CampaignDonation] verifyTransfer failed:', e?.shortMessage || e?.message || e)
        return NextResponse.json({
          error: `Transfer verification failed: ${e?.shortMessage || e?.message || String(e)}`,
        }, { status: 400 })
      }
    }
    if (tokenAmount <= 0n) {
      return NextResponse.json({ error: 'Transfer amount must be greater than zero' }, { status: 400 })
    }

    // Precio USD del token donado (pegados → 1; XAUt0 → CoinGecko con caché).
    // El MOVIMIENTO de fondos no depende del precio (el split va en unidades
    // crudas del token); solo la metadata USD de transparencia. Si el proveedor
    // de precios falla (p. ej. CoinGecko 429) se degrada sin bloquear la
    // donación (https://github.com/pasosdeJesus/learn.tg/issues/223) — antes devolvía 400 y tumbaba donaciones en CELO.
    let price: number | null = null
    try {
      price = await getTokenUsdPrice({ key: payCfg.key, peggedUsd: payCfg.peggedUsd, coingeckoId: payCfg.coingeckoId })
    } catch (e: any) {
      console.warn('[CampaignDonation] price fetch failed, continuing without USD metadata:', e?.message || e)
    }

    const tokenUnits = Number(tokenAmount) / 10 ** tokenDecimals
    const usdValue = price != null ? tokenUnits * price : 0
    const split = campaignDonorSplit(usdValue, { receiveCashback: optsCashback, pdjSharePct: optsPct }, deps.backend.SLEARN_RATE)
    // El cashback sale de la misma donación: campaña (neta) + pdJ + reserva del
    // 10% (USDT que respalda el SLEARN vía mintAndReserve) = monto total.
    const { campaignRaw, pdjRaw, reserveRaw } = splitRawAmount(tokenAmount, split.pdjSharePct, split.receiveCashback)
    const campaignUnits = round2(Number(campaignRaw) / 10 ** tokenDecimals)
    const pdjUnits = round2(Number(pdjRaw) / 10 ** tokenDecimals)
    const reserveUnits = round2(Number(reserveRaw) / 10 ** tokenDecimals)

    const wallet = deps.backend.getWalletClient()
    const chain = (wallet as any).chain || pub.chain
    let nonce = await pub.getTransactionCount({
      address: (await wallet.getAddresses())[0],
      blockTag: 'pending',
    })
    const sendWithNonce = async (args: any) => {
      if (isNative) {
        if (!deps.backend.sendNativeTxAndWait) {
          throw new Error('sendNativeTxAndWait not configured (CELO native donations)')
        }
        return deps.backend.sendNativeTxAndWait(wallet, pub, { ...args, chain, nonce: nonce++ })
      }
      return deps.backend.sendTxAndWait(wallet, pub, { ...args, chain, nonce: nonce++ })
    }
    // Args de reenvío: ERC-20 (transfer) o CELO nativo (to + value)
    const transferArgs = (to: Address, raw: bigint) => isNative
      ? { to, value: raw }
      : { address: tokenAddr, abi: erc20Abi, functionName: 'transfer', args: [to, raw] }

    // Reenvío automático e inmediato a la campaña (y a pdJ si aplica), con
    // reintento inline (2 intentos, 1.5s entre ellos). Si tras los intentos
    // un reenvío sigue fallando se registra igual la donación con el hash
    // pendiente (el balance lo muestra como "pendiente de reenvío") y se
    // loguea una alerta para el operador — el monto nunca se pierde de vista.
    const attemptWithRetry = async (label: string, args: any) => {
      let lastError: unknown
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          return { hash: await sendWithNonce(args) }
        } catch (e: unknown) {
          lastError = e
          console.error(`[CampaignDonation] ${label} attempt ${attempt + 1} failed:`, (e as any)?.shortMessage || (e as any)?.message || e)
          if (attempt === 0) await new Promise((r) => setTimeout(r, 1500))
        }
      }
      return { error: lastError }
    }

    // Cashback SLEARN (solo USDT) ANTES de los reenvíos a la campaña/pdJ: si el
    // backend no tiene MINTER_ROLE o falta la reserva, falla aquí y el donante
    // ve el error sin que los reenvíos queden a medias. Sale de la misma
    // donación: se retiene el 10% en USDT (reserveRaw), se transfiere al
    // contrato SLEARN y se llama mintAndReserve (el contrato envía ese USDT a
    // la reserva caliente y mintea el SLEARN al donante — como en ClusterFunds
    // 80/10/10). mintAndReserve puede revertir por el pozo compartido (otro
    // minter consumió el USDT entre el transfer y el mint); al reintentar se
    // vuelve a transferir el 10% — el USDT extra solo engrosa la reserva, sin
    // doble mint.
    const slearnAddress = ((process.env.NEXT_PUBLIC_SLEARN_TESTNET || '') ||
      (await getSlearnAddress().catch(() => ''))) as Address | undefined
    let reserveHash: string | undefined
    let mintHash: string | undefined
    if (split.receiveCashback && split.cashbackSlearn > 0) {
      if (!slearnAddress) {
        return NextResponse.json({ error: 'SLEARN address not configured for this network (needed for the SLEARN cashback)' }, { status: 500 })
      }
      const reserveAndMint = async () => {
        const rr = await attemptWithRetry('cashback reserve transfer', transferArgs(slearnAddress, reserveRaw))
        const mr = await attemptWithRetry('SLEARN mintAndReserve', {
          address: slearnAddress, abi: SLEARNAbi as any, functionName: 'mintAndReserve',
          args: [walletAddress as Address, reserveRaw],
        })
        return { reserveHash: rr.hash, mintHash: mr.hash }
      }
      const first = await reserveAndMint()
      reserveHash = first.reserveHash
      mintHash = first.mintHash
      if (!mintHash) {
        const second = await reserveAndMint()
        reserveHash = reserveHash || second.reserveHash
        mintHash = mintHash || second.mintHash
      }
      if (!mintHash) {
        console.error('[CampaignDonation] SLEARN cashback mintAndReserve failed')
        return NextResponse.json({
          error: 'SLEARN cashback unavailable: the backend wallet lacks MINTER_ROLE on the SLEARN contract or the USDT reserve transfer failed',
        }, { status: 400 })
      }
    }

    let campaignHash: string | undefined
    let pdjHash: string | undefined
    let pdjTreasury: string | undefined
    if (campaignRaw > 0n) {
      const r = await attemptWithRetry('campaign forward', transferArgs(cfg.wallet, campaignRaw))
      campaignHash = r.hash
      if (r.error) console.error('[CampaignDonation] campaign forward PENDING (recorded without hash; funds remain in the backend wallet)')
    }
    if (pdjRaw > 0n) {
      const treasury = getPdJTreasuryAddress()
      if (!treasury) {
        return NextResponse.json({ error: 'NEXT_PUBLIC_PDJ_TREASURY_ADDRESS not configured (needed for the pdJ share)' }, { status: 500 })
      }
      pdjTreasury = treasury
      const r = await attemptWithRetry('pdJ forward', transferArgs(treasury as Address, pdjRaw))
      pdjHash = r.hash
      if (r.error) console.error('[CampaignDonation] pdJ forward PENDING (recorded without hash; funds remain in the backend wallet)')
    }
    const forwardPending = !campaignHash || (pdjRaw > 0n && !pdjHash)

    const dest = `campaign:${slug}`
    const distribution = []
    if (campaignRaw > 0n) distribution.push({ destination: 'campaign', amount: campaignUnits, crypto: payKey })
    if (pdjRaw > 0n) distribution.push({ destination: 'pdJ', amount: pdjUnits, crypto: payKey })
    if (mintHash) distribution.push({ destination: 'cashback', amount: split.cashbackSlearn, crypto: 'slearn' })
    const breakdownText = distribution
      .map(d => `${d.destination}: ${d.amount.toFixed(2)} ${d.crypto.toUpperCase()}`)
      .join('\n')

    const metadata = {
      campaign: slug, network: mainnet ? 'celo' : 'celoSepolia', payToken: payKey,
      pdjSharePct: split.pdjSharePct,
      campaignAmountUSD: price != null ? split.campaignUSD : undefined, pdjAmountUSD: price != null ? split.pdjUSD : undefined,
      usdUnavailable: price == null,
      receiveCashback: split.receiveCashback,
      cashbackSlearn: split.cashbackSlearn > 0 ? split.cashbackSlearn : undefined,
      comment: donorComment,
      campaignWallet: cfg.wallet, destination: dest,
      campaignForwardHash: campaignHash, pdjForwardHash: pdjHash, mintHash,
      reserveForwardHash: reserveHash, forwardPending,
      ...(forwardPending ? { alertRefKey: campaignAlertRefKey(slug, usdtHash) } : {}),
      // Datos crudos para reintentar el reenvío pendiente sin recalcular
      tokenAddress: tokenAddr, tokenDecimals, tokenAmountRaw: tokenAmount.toString(),
      campaignRaw: campaignRaw.toString(), pdjRaw: pdjRaw.toString(),
      reserveRaw: reserveRaw > 0n ? reserveRaw.toString() : undefined,
      pdjTreasury,
      distribution,
    }

    await db.insertInto('transaction').values({
      usuario_id: auth.usuario.id, wallet: walletAddress, crypto: payKey,
      type: 'donation', amount: round2(tokenUnits), balance_impact: -round2(tokenUnits),
      date: new Date(), hash: usdtHash as string, categoria: 'donation',
      subcategoria: 'campaign',
      descripcion: `donated: ${round2(tokenUnits).toFixed(2)} ${payCfg.symbol}\n${breakdownText}${donorComment ? `\ncomment: ${donorComment}` : ''}`,
      metadata,
      created_at: new Date(), updated_at: new Date(),
    } as any).execute()

    if (mintHash) {
      await db.insertInto('transaction').values({
        usuario_id: auth.usuario.id, wallet: walletAddress, crypto: 'slearn',
        type: 'donation_reward', amount: split.cashbackSlearn, balance_impact: split.cashbackSlearn,
        date: new Date(), hash: mintHash, categoria: 'cashback',
        subcategoria: 'campaign',
        descripcion: `${dest} cashback: ${split.cashbackSlearn.toFixed(2)} SLEARN (10%)`,
        metadata: { campaign: slug, destination: 'cashback', campaignWallet: cfg.wallet, usdtHash },
        created_at: new Date(), updated_at: new Date(),
      } as any).execute()
    }

    // Donación registrada (con reenvío o pendiente): el próximo GET de
    // movimientos/balance debe servirse fresco, sin esperar el TTL de 60 s
    // (https://github.com/pasosdeJesus/learn.tg/issues/223 — al cerrar el modal de éxito la página recarga las secciones).
    invalidateCampaignMovements(slug)

    // Fondos pendientes en la billetera del backend (patrón intermediaria):
    // alertar a los verificadores (idempotente por type+refKey).
    if (forwardPending && deps.notifyVerifiers) {
      const copy = pendingForwardAlertCopy(slug, breakdownText)
      await deps
        .notifyVerifiers({ type: FORWARD_PENDING_ALERT_TYPE, refKey: campaignAlertRefKey(slug, usdtHash), ...copy })
        .catch((e: any) => console.error('[CampaignDonation] notify verifiers failed:', e?.message || e))
    }

    return NextResponse.json({
      success: true, txHash: usdtHash,
      tokenAmount: String(tokenAmount),
      increment: split.cashbackSlearn,
      distribution,
      pendingForward: forwardPending,
      hashes: { campaignForwardHash: campaignHash, pdjForwardHash: pdjHash, mintHash },
    })
  } catch (error) {
    console.error('Error verifying campaign donation:', (error as any)?.shortMessage || (error as any)?.message || error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * Reintento oportunista de reenvíos pendientes de campaña (https://github.com/pasosdeJesus/learn.tg/issues/223 §4.1).
 * Busca en el ledger filas con `metadata.forwardPending=true` (reenvío fallido
 * tras los intentos inline) y las reenvía con la billetera del backend,
 * actualizando la fila con los hashes. Se invoca al leer el balance (GET) —
 * el siguiente visitante de la página reintenta sin necesidad de un scheduler.
 * Protección: nunca procesa dos veces la misma fila en paralelo (inflight).
 */
const inflightPending = new Set<number>()

export async function retryPendingCampaignForwards(deps: GdclusterDeps, slug: string): Promise<number> {
  try {
    const cfg = getCampaignConfig(slug)
    if (!cfg) return 0
    const db = deps.db()
    const rows = await db.selectFrom('transaction')
      .select(['id', 'metadata'])
      .where('type', '=', 'donation')
      .where('subcategoria', '=', 'campaign')
      .orderBy('date', 'asc')
      .limit(25)
      .execute()
    const pendientes = (rows as any[]).filter((r) => {
      const m = r.metadata as any
      if (!m || m.campaign !== slug || m.forwardPending !== true) return false
      const pdjRaw = BigInt(m.pdjRaw || '0')
      return !m.campaignForwardHash || (pdjRaw > 0n && !m.pdjForwardHash)
    })
    if (pendientes.length === 0) return 0

    const pub = deps.backend.getPublicClient()
    const mainnet = Number((pub as any).chain?.id ?? 42220) === 42220
    const wallet = deps.backend.getWalletClient()
    const chain = (wallet as any).chain || pub.chain
    let nonce = await pub.getTransactionCount({
      address: (await wallet.getAddresses())[0],
      blockTag: 'pending',
    })
    const send = async (args: any) => deps.backend.sendTxAndWait(wallet, pub, { ...args, chain, nonce: nonce++ })

    let done = 0
    for (const row of pendientes) {
      const id = Number(row.id)
      if (inflightPending.has(id)) continue
      inflightPending.add(id)
      try {
        const m = row.metadata as any
        if ((m.network === 'celo') !== mainnet) continue // solo filas de la red actual
        const tokenAddr = m.tokenAddress as Address
        const campaignRaw = BigInt(m.campaignRaw || '0')
        const pdjRaw = BigInt(m.pdjRaw || '0')
        const nativeRow = m.payToken === 'celo'
        const sendRow = async (toRaw: string, raw: bigint) => {
          if (nativeRow) {
            if (!deps.backend.sendNativeTxAndWait) throw new Error('sendNativeTxAndWait not configured (CELO native donations)')
            return deps.backend.sendNativeTxAndWait(wallet, pub, { to: toRaw, value: raw, chain, nonce: nonce++ })
          }
          return send({ address: tokenAddr, abi: erc20Abi, functionName: 'transfer', args: [toRaw as Address, raw] })
        }
        const updates: Record<string, unknown> = {}
        if (!m.campaignForwardHash && campaignRaw > 0n) {
          try {
            updates.campaignForwardHash = await sendRow(m.campaignWallet || cfg.wallet, campaignRaw)
          } catch (e: any) {
            console.error(`[CampaignDonation:retry] campaign forward ${id} failed:`, e?.shortMessage || e?.message || e)
          }
        }
        if (!m.pdjForwardHash && pdjRaw > 0n) {
          const treasury = m.pdjTreasury || getPdJTreasuryAddress()
          if (treasury) {
            try {
              updates.pdjForwardHash = await sendRow(treasury, pdjRaw)
            } catch (e: any) {
              console.error(`[CampaignDonation:retry] pdJ forward ${id} failed:`, e?.shortMessage || e?.message || e)
            }
          }
        }
        const finalCamp = updates.campaignForwardHash || m.campaignForwardHash
        const finalPdj = updates.pdjForwardHash || m.pdjForwardHash
        const stillPending = (!finalCamp && campaignRaw > 0n) || (!finalPdj && pdjRaw > 0n)
        await db.updateTable('transaction').set({
          metadata: {
            ...m,
            campaignForwardHash: finalCamp,
            pdjForwardHash: finalPdj,
            forwardPending: stillPending,
          },
          updated_at: new Date(),
        } as any).where('id', '=', id).execute()
        if (updates.campaignForwardHash || updates.pdjForwardHash) {
          done++
          // Reenvío completado: el movimiento entrante ya existe en el explorer;
          // que el próximo GET no sirva la caché vieja (TTL 60 s).
          invalidateCampaignMovements(slug)
        }
        // Resolución/estado de la alerta a verificadores (patrón intermediaria):
        // - resuelto → marcar la alerta como leída para todos;
        // - sigue pendiente → re-alertar (idempotente por type+refKey).
        if (m.alertRefKey) {
          if (!stillPending) {
            await deps
              .resolveVerifierAlert?.({ type: FORWARD_PENDING_ALERT_TYPE, refKey: m.alertRefKey })
              .catch((e: any) => console.error('[CampaignDonation:retry] resolve verifier alert failed:', e?.message || e))
          } else if (deps.notifyVerifiers) {
            await deps
              .notifyVerifiers({ type: FORWARD_PENDING_ALERT_TYPE, refKey: m.alertRefKey, ...pendingForwardAlertCopy(slug) })
              .catch((e: any) => console.error('[CampaignDonation:retry] notify verifiers failed:', e?.message || e))
          }
        }
      } catch (e: any) {
        console.error(`[CampaignDonation:retry] row ${id} failed:`, e?.shortMessage || e?.message || e)
      } finally {
        inflightPending.delete(id)
      }
    }
    return done
  } catch (e: any) {
    console.error('[CampaignDonation:retry] scan failed:', e?.shortMessage || e?.message || e)
    return 0
  }
}
