import { Kysely, sql } from 'kysely'
import { createNotification, userRecipient } from '@pasosdejesus/m/notifications'
import { createPublicClient, createWalletClient, http, parseUnits, formatUnits, type Address } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { celo, celoSepolia } from 'viem/chains'
import SLEARNAbi from '../abis/SLEARN.json'
import { getSlearnAddress } from './deployments.js'
import { IS_PRODUCTION } from './config.js'

export const BONUS_AMOUNT = 22

export interface BonusUser {
  church_relationship: string | null
  pais_id: number | null
  verified_whatsapp: string | null
  verified_email: string | null
  verified_city_id: number | null
  verified_church_relationship: string | null
  verified_place_of_worship: string | null
  profilescore?: number | null
  billetera?: string | null
}

/**
 * Elegibilidad del bono de bienvenida (R-#283): **todo pastor** cuyo rol (sus
 * datos) y el registro de su iglesia estén verificados. Sin restricción de país ni
 * de puntaje; el bono se paga mientras el fondo de iglesias tenga SLEARN
 * (`awardPastorBonus` comprueba el resto: pastor principal de la iglesia, registro
 * verificado, billetera y saldo del fondo).
 */
export function isEligiblePastor(user: BonusUser): boolean {
  return user.church_relationship === 'pastor' && user.verified_church_relationship === 'pastor'
}

export async function awardPastorBonus(
  db: Kysely<any>,
  userId: number,
): Promise<{ awarded: boolean; reason?: string; hash?: string }> {
  const pastor = await db
    .selectFrom('usuario')
    .leftJoin('billetera_usuario as bw', 'bw.usuario_id', 'usuario.id')
    .leftJoin('church as ch', 'ch.id', 'usuario.church_id')
    .select([
      'usuario.church_relationship', 'usuario.pais_id',
      'usuario.verified_whatsapp', 'usuario.verified_email', 'usuario.verified_city_id',
      'usuario.verified_church_relationship', 'usuario.verified_place_of_worship',
      'usuario.profilescore',
      'usuario.idioma',
      'bw.billetera',
      'ch.registration_verified',
      'ch.pastor_id as church_pastor_id',
      'ch.id as church_id',
    ])
    .where('usuario.id', '=', userId)
    // R-#265 §3.3: el bono va a la **última** billetera usada/enlazada de la cuenta
    // (no hay una marca de "último uso"; el id más alto es el vínculo más reciente y
    // es determinista con N billeteras).
    .orderBy('bw.id', 'desc')
    .executeTakeFirst()

  if (!pastor) return { awarded: false, reason: 'pastor not found' }
  // `isEligiblePastor` ya exige el rol verificado por el verificador; el bono
  // sigue siendo SOLO para el pastor principal de la iglesia (`church.pastor_id`).
  if (!isEligiblePastor(pastor as BonusUser)) return { awarded: false, reason: 'not eligible' }
  if (pastor.church_pastor_id !== userId) return { awarded: false, reason: 'not the lead pastor of the church' }
  if (pastor.registration_verified !== true) return { awarded: false, reason: 'church not verified' }
  if (!pastor.billetera) return { awarded: false, reason: 'no wallet' }

  // Dedupe por IGLESIA (no por usuario): el bono se paga una sola vez por
  // iglesia, aunque el pastor principal cambie con el tiempo.
  let existing: { id: number } | undefined
  if (pastor.church_id != null) {
    existing = await db
      .selectFrom('transaction')
      .select('id')
      .where('type', '=', 'pastor_bonus')
      .where(sql`metadata->>'church_id'`, '=', String(pastor.church_id))
      .executeTakeFirst()
  } else {
    existing = await db
      .selectFrom('transaction')
      .select('id')
      .where('usuario_id', '=', userId)
      .where('type', '=', 'pastor_bonus')
      .executeTakeFirst()
  }
  if (existing) return { awarded: false, reason: 'already awarded' }

  const churchesWallet = process.env.NEXT_PUBLIC_CHURCHES_WALLET_ADDRESS as Address | undefined
  const churchesPk = process.env.CHURCHES_WALLET_PRIVATE_KEY
  if (!churchesWallet || !churchesPk) {
    return { awarded: false, reason: 'churches fund not configured' }
  }

  const slearnAddress = await getSlearnAddress()
  const rpcUrl = process.env.NEXT_PUBLIC_RPC_URL || 'https://forno.celo.org'
  const chain = IS_PRODUCTION ? celo : celoSepolia
  const publicClient = createPublicClient({ chain, transport: http(rpcUrl) })

  const amountRaw = parseUnits(String(BONUS_AMOUNT), 2)
  const fundBalance = (await publicClient.readContract({
    address: slearnAddress,
    abi: SLEARNAbi as any,
    functionName: 'balanceOf',
    args: [churchesWallet],
  })) as bigint
  if (fundBalance < amountRaw) {
    return { awarded: false, reason: `insufficient fund (${formatUnits(fundBalance, 2)} SLEARN)` }
  }

  const account = privateKeyToAccount(churchesPk as Address)
  const walletClient = createWalletClient({ account, chain, transport: http(rpcUrl) })
  const hash = await walletClient.writeContract({
    address: slearnAddress,
    abi: SLEARNAbi as any,
    functionName: 'transfer',
    args: [pastor.billetera as Address, amountRaw],
  })
  await publicClient.waitForTransactionReceipt({ hash })

  await db.insertInto('transaction').values({
    usuario_id: userId,
    type: 'pastor_bonus',
    crypto: 'slearn',
    amount: BONUS_AMOUNT,
    balance_impact: BONUS_AMOUNT,
    categoria: 'pastor_bonus',
    wallet: pastor.billetera,
    hash,
    date: new Date(),
    created_at: new Date(),
    updated_at: new Date(),
    metadata: JSON.stringify({ source: 'churches_fund', reason: 'Verified lead pastor welcome bonus', ...(pastor.church_id != null ? { church_id: pastor.church_id } : {}) }),
  } as any).execute()

  await db.insertInto('verification_log').values({
    usuario_id: userId,
    action: 'award_pastor_bonus',
    details: JSON.stringify({ amount: BONUS_AMOUNT, crypto: 'slearn', hash }),
    created_at: new Date(),
  } as any).execute()

  // In-app notification for the pastor (R-#162 phase 1 MVP), localized by
  // the pastor's preferred language (usuario.idioma).
  const isEnglish = ((pastor as any).idioma || '').toLowerCase().startsWith('en')
  const explorerUrl = IS_PRODUCTION
    ? `https://celoscan.io/tx/${hash}`
    : `https://sepolia.celoscan.io/tx/${hash}`
  await createNotification(db, {
    recipient: userRecipient(userId),
    type: 'pastor_bonus',
    title: isEnglish ? '22 SLEARN welcome bonus received' : 'Bono de bienvenida de 22 SLEARN recibido',
    body: isEnglish
      ? "Congratulations! You received 22 SLEARN as a welcome bonus for being a verified lead pastor in learn.tg. You can use SLEARN in the platform's paid courses. To spend it you need a little CELO for the network fee (gas). Do not worry: the free Web3 & UBI course teaches you how to claim free CELO every day (0.2 CELO/day)."
      : '¡Felicidades! Has recibido 22 SLEARN como bono de bienvenida por ser pastor principal verificado en learn.tg. Puedes usar los SLEARN en los cursos de pago de la plataforma. Para gastarlos necesitas un poco de CELO para la comisión de la red (gas). No te preocupes: el curso gratuito Web3 & UBI te enseña cómo reclamar CELO gratis todos los días (0.2 CELO/día).',
    link: explorerUrl,
  })

  return { awarded: true, hash }
}
