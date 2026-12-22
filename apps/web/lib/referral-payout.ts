// lib/referral-payout.ts — Pagos off-chain de recompensas de referidos
// (https://github.com/pasosdeJesus/learn.tg/issues/163). Form 1 (10% de compra premium, 50% USDT + 50% SLEARN), Form 2
// (10% del scholarship en curso missional) y Form 3 (1 USDT pastor bonus al
// referir un pastor que compra el curso GD). Todos se pagan DESDE la referral
// wallet (PRIVATE_KEY_REFERRAL_WALLET); si no hay fondos se omite (logged).
// Idempotente: verifica `transaction` antes de pagar de nuevo.
import { Kysely, sql } from 'kysely'
import { createNotification, userRecipient } from '@pasosdejesus/m/notifications'
import { createWalletClient, http } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { getChain, getPublicClient, getUsdtAddress, sendTxAndWait } from '@/lib/backend-config'
import { IS_PRODUCTION } from '@learn-tg/rewards/lib/config'
import { getSlearnAddress } from '@learn-tg/rewards/lib/deployments'
import { referralReward, canPayFromWallet, type RewardAmounts } from '@/lib/referral-rewards'
import { recordEvent } from '@/lib/metrics-server'
import Erc20Abi from '@/abis/IERC20.json'
import SLEARNAbi from '@/abis/SLEARN.json'

const GD_COURSE_IDS = [10, 11]

function referralWalletKey(): `0x${string}` {
  const key = process.env.PRIVATE_KEY_REFERRAL_WALLET
  if (!key) throw new Error('PRIVATE_KEY_REFERRAL_WALLET not configured')
  return key as `0x${string}`
}

function referralWalletClient() {
  const account = privateKeyToAccount(referralWalletKey())
  return createWalletClient({
    account,
    chain: getChain(),
    transport: http(process.env.NEXT_PUBLIC_RPC_URL || (IS_PRODUCTION ? 'https://forno.celo.org' : 'https://forno.celo-sepolia.celo-testnet.org/')),
  })
}

export async function getReferralWalletBalances(): Promise<{ usdt: number; slearn: number }> {
  const publicClient = getPublicClient()
  const wallet = process.env.NEXT_PUBLIC_REFERRAL_WALLET_ADDRESS as `0x${string}`
  const usdt = await publicClient.readContract({
    address: (await getUsdtAddress()) as `0x${string}`,
    abi: Erc20Abi as any,
    functionName: 'balanceOf',
    args: [wallet],
  }) as bigint
  const slearn = await publicClient.readContract({
    address: await getSlearnAddress(),
    abi: SLEARNAbi as any,
    functionName: 'balanceOf',
    args: [wallet],
  }) as bigint
  return { usdt: Number(usdt) / 1e6, slearn: Number(slearn) / 100 }
}

async function alreadyPaid(
  db: Kysely<any>,
  referrerId: number,
  referredId: number,
  courseId: number,
  guideId: number | null,
  tipo: 'referral_reward' | 'referral_bonus',
): Promise<boolean> {
  const row = await db
    .selectFrom('transaction')
    .select('id')
    .where('usuario_id', '=', referrerId)
    .where('type', '=', tipo)
    .where(sql`metadata->>'referred_id'`, '=', String(referredId))
    .where(sql`metadata->>'course_id'`, '=', String(courseId))
    .$if(guideId != null, (qb) => qb.where(sql`metadata->>'guide_id'`, '=', String(guideId)))
    .executeTakeFirst()
  return !!row
}

async function transferToken(
  tokenAddress: `0x${string}`,
  abi: any,
  decimals: number,
  to: `0x${string}`,
  amount: number,
): Promise<`0x${string}` | null> {
  if (amount <= 0) return null
  const publicClient = getPublicClient()
  const walletClient = referralWalletClient()
  const hash = await sendTxAndWait(walletClient, publicClient, {
    address: tokenAddress,
    abi,
    functionName: 'transfer',
    args: [to, BigInt(Math.round(amount * 10 ** decimals))],
  })
  return hash
}

/**
 * Notificación al referidor cuando una recompensa DEBE pagarse (https://github.com/pasosdeJesus/learn.tg/issues/163):
 * siempre indica la acción que la generó y el valor pagado — incluso 0, en
 * cuyo caso aclara que la billetera de referidos no tiene fondos suficientes.
 */
async function notifyReferralReward(
  db: Kysely<any>,
  referrerId: number,
  idioma: string | null,
  tipo: 'referral_reward' | 'referral_bonus',
  action: { title: string; text: string },
  expected: RewardAmounts,
  status: { paid: boolean; hash?: string | null },
): Promise<void> {
  try {
    const isEnglish = (idioma || '').toLowerCase().startsWith('en')
    const valueLine = `${expected.usdt.toFixed(2)} USDT + ${expected.slearn.toFixed(2)} SLEARN`
    let content: string
    let link: string | null
    if (status.paid) {
      content = isEnglish
        ? `${action.text} Reward paid: ${valueLine}.`
        : `${action.text} Recompensa pagada: ${valueLine}.`
      link = (IS_PRODUCTION ? 'https://celoscan.io/tx/' : 'https://sepolia.celoscan.io/tx/') + status.hash
    } else {
      content = isEnglish
        ? `${action.text} Reward would have been ${valueLine}, but the referral wallet has insufficient funds, so 0 was paid.`
        : `${action.text} La recompensa habría sido ${valueLine}, pero la billetera de referidos no tiene fondos suficientes, así que se pagó 0.`
      link = isEnglish ? '/en/referrals' : '/es/referidos'
    }
    await createNotification(db, {
      recipient: userRecipient(referrerId),
      type: tipo,
      title: action.title,
      body: content,
      link,
    })
  } catch (e) {
    console.warn('[referral] notification failed:', e instanceof Error ? e.message : String(e))
  }
}

/** Acción que generó la recompensa (Form 1 compra / Form 2 crucigrama misional / Form 3 pastor GD). */
function rewardAction(tipo: 'referral_reward' | 'referral_bonus', guideId?: number | null, isEnglish = false) {
  if (tipo === 'referral_bonus') {
    return isEnglish
      ? { title: 'Pastor referral bonus', text: 'A pastor you referred purchased the Global Disciples course.' }
      : { title: 'Bono por referir pastor', text: 'Un pastor que referiste compró el curso Global Disciples.' }
  }
  if (guideId != null) {
    return isEnglish
      ? { title: 'Missional scholarship referral', text: 'Someone you referred completed a crossword in "A relationship with Jesus".' }
      : { title: 'Referido por beca misional', text: 'Alguien que referiste completó un crucigrama en «Una relación con Jesús».' }
  }
  return isEnglish
    ? { title: 'Premium course referral', text: 'Someone you referred purchased a premium course.' }
    : { title: 'Referido por compra premium', text: 'Alguien que referiste compró un curso premium.' }
}

/**
 * Paga las recompensas de referidos del usuario `referredUserId` tras una
 * compra premium (Form 1 + Form 3 si pastor GD) o un crossword missional
 * (Form 2). No hace nada si el usuario no tiene referidor. Siempre notifica
 * al referidor (acción + valor pagado; 0 si no hay fondos en la referral wallet).
 */
export async function awardReferralRewards(opts: {
  db: Kysely<any>
  referredUserId: number
  courseId: number
  guideId?: number | null
  coursePriceUsdt?: number
  form1Amounts?: RewardAmounts
  scholarshipUsdt?: number
  scholarshipSlearn?: number
  isPastor?: boolean
}): Promise<void> {
  const { db, referredUserId, courseId, guideId, coursePriceUsdt, form1Amounts, scholarshipUsdt, scholarshipSlearn, isPastor } = opts

  const rel = await db
    .selectFrom('referralrelationship')
    .select(['referrer_id', 'referral_code'])
    .where('referred_id', '=', referredUserId)
    .executeTakeFirst()
  if (!rel) return

  const referrerId = rel.referrer_id
  const referrer = await db.selectFrom('usuario as u')
    .innerJoin('billetera_usuario as bw', 'bw.usuario_id', 'u.id')
    .select(['bw.billetera as billetera', 'u.idioma'])
    .where('u.id', '=', referrerId)
    // R-#265 §3.3: la recompensa va a la **última** billetera de la cuenta (el
    // vínculo más reciente); con N billeteras dejar que el motor elija era azaroso.
    .orderBy('bw.id', 'desc')
    .executeTakeFirst()
  if (!referrer?.billetera) return

  const isEnglish = (referrer.idioma || '').toLowerCase().startsWith('en')

  const rewards: Array<{ tipo: 'referral_reward' | 'referral_bonus'; amounts: RewardAmounts }> = []
  if (coursePriceUsdt != null || form1Amounts != null) {
    const f1 = form1Amounts ?? referralReward(1, { coursePriceUsdt })
    if (f1.usdt > 0 || f1.slearn > 0) rewards.push({ tipo: 'referral_reward', amounts: f1 })
    if (isPastor && GD_COURSE_IDS.includes(courseId)) {
      const f3 = referralReward(3, { isPastorReferral: true })
      rewards.push({ tipo: 'referral_bonus', amounts: f3 })
    }
  }
  if (scholarshipUsdt != null || scholarshipSlearn != null) {
    const f2 = referralReward(2, { scholarshipUsdt, scholarshipSlearn })
    if (f2.usdt > 0 || f2.slearn > 0) rewards.push({ tipo: 'referral_reward', amounts: f2 })
  }

  for (const { tipo, amounts } of rewards) {
    if (await alreadyPaid(db, referrerId, referredUserId, courseId, guideId ?? null, tipo)) continue
    const action = rewardAction(tipo, guideId, isEnglish)
    try {
      const wallet = await getReferralWalletBalances()
      if (!canPayFromWallet(amounts, wallet)) {
        console.warn(`[referral] ${tipo} skipped: insufficient referral wallet funds`, amounts, wallet)
        await notifyReferralReward(db, referrerId, referrer.idioma, tipo, action, amounts, { paid: false })
        continue
      }
      const dest = referrer.billetera as `0x${string}`
      const usdtAddress = await getUsdtAddress()
      const usdtHash = await transferToken(usdtAddress!, Erc20Abi as any, 6, dest, amounts.usdt)
      const slearnHash = await transferToken(await getSlearnAddress(), SLEARNAbi as any, 2, dest, amounts.slearn)
      const hash = usdtHash || slearnHash
      if (!hash) continue

      const now = new Date()
      if (amounts.usdt > 0) {
        await db.insertInto('transaction').values({
          usuario_id: referrerId, wallet: dest, crypto: 'usdt', type: tipo,
          amount: amounts.usdt, balance_impact: amounts.usdt, date: now, hash: usdtHash,
          categoria: 'referral', subcategoria: tipo === 'referral_bonus' ? 'pastor_bonus' : 'referrer',
          metadata: JSON.stringify({ referred_id: referredUserId, course_id: courseId, ...(guideId ? { guide_id: guideId } : {}) }),
        } as any).execute()
      }
      if (amounts.slearn > 0) {
        await db.insertInto('transaction').values({
          usuario_id: referrerId, wallet: dest, crypto: 'slearn', type: tipo,
          amount: amounts.slearn, balance_impact: amounts.slearn, date: now, hash: slearnHash,
          categoria: 'referral', subcategoria: tipo === 'referral_bonus' ? 'pastor_bonus' : 'referrer',
          metadata: JSON.stringify({ referred_id: referredUserId, course_id: courseId, ...(guideId ? { guide_id: guideId } : {}) }),
        } as any).execute()
      }
      await recordEvent({
        event_type: tipo === 'referral_bonus' ? 'referral_bonus_paid' : 'referral_reward_paid',
        usuario_id: referrerId,
        event_data: { referred_id: referredUserId, course_id: courseId, ...(guideId ? { guide_id: guideId } : {}), usdt: amounts.usdt, slearn: amounts.slearn },
      } as any).catch(() => {})
      await notifyReferralReward(db, referrerId, referrer.idioma, tipo, action, amounts, { paid: true, hash })
    } catch (e) {
      // Cualquier error (lectura de saldo, transferencia...) → notifica con 0
      console.warn(`[referral] ${tipo} payout failed:`, e instanceof Error ? e.message : String(e))
      await notifyReferralReward(db, referrerId, referrer.idioma, tipo, action, amounts, { paid: false })
    }
  }
}
