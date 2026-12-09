
// Crossword submission pipeline:
// 1. Validate inputs (courseId, guideId, wallet, grid, placements).
// 2. Authenticate the wallet against the NextAuth session (R-#233).
// 3. Compare each placement against answer_fib (from Rails backend),
//    tracking mistakes per word.
// 4. Record game_complete event with score and elapsed time.
// 5. If correct: insert/update guide_usuario point, recalculate scores
//    (updateUserAndCoursePoints), record course_progress/guide_complete.
// 6. Submit result to smart contract via callWriteFun (nonce retry logic).
// 7. If contract pays: insert transaction record, update amountpaid.
// 8. Return mistakes array, message text (i18n: es/en), and tx hash.

import { Kysely, sql } from 'kysely'
import type { Insertable } from 'kysely'
import { NextRequest, NextResponse } from 'next/server'
import type { RewardsDeps } from '../index.js'
import { privateKeyToAccount } from 'viem/accounts'
import {
  Address,
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  formatUnits,
  getContract,
  Hex,
  http,
} from 'viem'
import { celo, celoSepolia } from 'viem/chains'

import LearnTGVaultsV3Abi from '../abis/LearnTGVaultsV3.json'
import LearnTGVaultsV5Abi from '../abis/LearnTGVaultsV5.json'
import { callWriteFun } from '../lib/crypto.js'
import { IS_PRODUCTION } from '../lib/config.js'
import { mintCourseCredential } from '../lib/credentials.js'
import { canMintPublicly, coursePrivacyFlags } from '../lib/course-privacy.js'
import { answersFromSlot } from '../lib/answer-slot.js'
import { answersForPlacements, guideAnswersFromDisk } from '../lib/guide-answers.js'
import { normalizeAnswer } from '../lib/normalize-answer.js'
import { cooldownLeftText, paidToOtherWallet, recordedScholarshipTokens, recordMissingScholarshipRows } from '../lib/scholarship-records.js'
import { getActiveVault, type VaultVersion } from '../lib/deployments.js'

interface WordPlacement {
  word: string
  row: number
  col: number
  direction: 'across' | 'down'
  number: number
  clue: string
}

/** How the scholarship part of a submission ended (F-#295). */
export type ScholarshipState = 'paid' | 'pending' | 'already_paid' | 'not_paid'

/** Rejection of a chain call that exceeded its deadline. */
export class ChainDeadlineError extends Error {
  constructor(
    readonly label: string,
    readonly ms: number,
  ) {
    super(`${label} exceeded its ${ms} ms deadline`)
    this.name = 'ChainDeadlineError'
  }
}

/**
 * Races a chain call against a deadline so a silent RPC cannot keep the request
 * open: the browser used to stay on "Sending..." while the guide was already
 * credited (https://github.com/pasosdeJesus/learn.tg/issues/295).
 */
export function withDeadline<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new ChainDeadlineError(label, ms)), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

/**
 * Tiempo que falta del enfriamiento de **este** curso
 * (`studentCooldowns(courseId, student)` del contrato V5, 1 día). Devuelve `''` si el
 * contrato no lo entrega: el mensaje queda sin el dato, nunca con uno inventado.
 */
async function remainingCooldownText(
  vaultContract: any,
  courseIdArg: bigint,
  walletAddress: Address,
): Promise<string> {
  try {
    const last = (await vaultContract.read.studentCooldowns([courseIdArg, walletAddress])) as bigint
    if (!last || last === 0n) return ''
    const elapsed = BigInt(Math.floor(Date.now() / 1000)) - last
    const left = 86400n - elapsed
    if (left <= 0n) return ''
    return ` (${Math.ceil(Number(left) / 3600)} h)`
  } catch {
    return ''
  }
}

export async function checkCrosswordPost(deps: RewardsDeps, req: NextRequest) {

  try {
    const mistakesInCW: number[] = []
    let retMessage = ''
    let scholarshipResult: any = null
    let credentialMinted = false
    let scholarshipPaidUsdt = 0
    let scholarshipPaidSlearn = 0
    const requestJson = await req.json()
    const courseId = +requestJson['courseId']
    const guideId = +requestJson['guideId']
    const lang = requestJson['lang'] ?? ''
    const grid = requestJson['grid'] ?? ''
    const placements = requestJson['placements'] ?? ''
    const walletAddress = requestJson['walletAddress'] ?? ''

    const locale = lang === 'es' ? 'es' : 'en'
    const msg = {
      es: {
        atLeast50:
          'No se enviaron resultados al blockchain. Necesita al menos 50 puntos en su perfil para recibir beca',
        cannotSubmit:
          'Estás en un periodo de espera de 24 horas para este curso{{0}}. Los demás cursos no se ven afectados: puedes enviar el crucigrama de otro curso.',
        contractError: 'No se pudo conectar con el contrato de becas.',
        correctPoint: '¡Respuesta correcta! ',
        correct:
          'Se ha enviado tu resultado para beca, por favor espera 24 horas antes de volver a enviar para este curso.',
        incorrect:
          'Respuesta equivocada. Corrige y vuelve a intentar.',
        noWallet: 'La respuesta no será calificada ni se buscarán becas posibles.',
        submitError: 'Error al enviar el resultado a la blockchain: ',
        userNotFound: 'No se encontró el usuario para la billetera.',
        authFailed: 'La sesión no es válida o no corresponde a la billetera.',
        youReceived: "Recibiste",
        youReceivedSLEARN: "Recibiste",
        scholarshipPaid: 'Ambas becas ya fueron pagadas para esta guía.',
        scholarshipOtherWallet:
          'La beca de esta guía ya fue pagada a otra billetera de tu cuenta. Una guía se paga una sola vez por cuenta.',
        scholarshipOtherWalletPartial:
          'La beca de esta guía se pagó en parte ({{0}}) desde otra billetera de tu cuenta. Para recibir el resto, envía otra vez desde esa misma billetera ({{1}}).',
        scholarshipRetry:
          'La guía quedó contada. La beca no se pudo pagar ahora y se reintentará automáticamente.',
        invalidCourse: 'ID de curso inválido',
        invalidGuide: 'ID de guía inválido',
        invalidGrid: 'Estructura de cuadrícula inválida',
        invalidPlacements: 'Estructura de colocaciones inválida',
        invalidPuzzle: 'No se pudieron verificar las respuestas de este crucigrama. Abre de nuevo la guía para recargarlo.',
        crosswordStale:
          'Este crucigrama no es el último que se abrió en tu cuenta (por ejemplo, lo abriste en otra pestaña o en otra guía). Abre de nuevo la guía para recargarlo y vuelve a enviar: no se gastó ningún intento.',
      },
      en: {
        atLeast50:
          'The results were not sent to the blockchain. You need at least 50 points in your profile to receive scholarship',
        cannotSubmit:
          'You are in a waiting period of 24 hours for this course{{0}}. Other courses are not affected: you can submit the crossword of another course.',
        contractError: 'Could not connect to scholarship contract.',
        correct:
          'Your result has been submitted for scholarship, please waith 24 hours before submitting again answers for this course.',
        correctPoint: 'Correct answer! ',
        incorrect:
          "\nWrong answer. Correct your answers and try again.",
        noWallet: 'Your answer will not be graded nor will possible scholarships be sought.',
        submitError: 'Error submitting result to the blockchain: ',
        userNotFound: 'User not found for wallet.',
        authFailed: 'The session is invalid or does not match the wallet.',
        youReceived: "You received",
        youReceivedSLEARN: "You received",
        scholarshipPaid: 'Both scholarships already paid for this guide.',
        scholarshipOtherWallet:
          'The scholarship of this guide was already paid to another wallet of your account. A guide is paid only once per account.',
        scholarshipOtherWalletPartial:
          'The scholarship of this guide was partially paid ({{0}}) from another wallet of your account. To receive the rest, submit again from that same wallet ({{1}}).',
        scholarshipRetry:
          'The guide was counted. The scholarship could not be paid now and will be retried automatically.',
        invalidCourse: 'Invalid course ID',
        invalidGuide: 'Invalid guide ID',
        invalidGrid: 'Invalid grid structure',
        invalidPlacements: 'Invalid placements structure',
        invalidPuzzle: 'The answers of this puzzle could not be verified. Open the guide again to reload it.',
        crosswordStale:
          'This is not the crossword most recently opened in your account (you may have opened it in another tab or another guide). Open the guide again to reload it and submit again: the attempt was not used up.',
      },
    }

    if (!walletAddress || walletAddress == null || walletAddress == '') {
      return NextResponse.json({ error: msg[locale].noWallet}, { status: 400 });
    }

    if (!Number.isInteger(courseId) || courseId <= 0) {
      return NextResponse.json({ error: msg[locale].invalidCourse }, { status: 400 })
    }
    if (!Number.isInteger(guideId) || guideId <= 0) {
      return NextResponse.json({ error: msg[locale].invalidGuide }, { status: 400 })
    }
    if (!grid || !Array.isArray(grid)) {
      return NextResponse.json({ error: msg[locale].invalidGrid }, { status: 400 })
    }
    if (!placements || !Array.isArray(placements)) {
      return NextResponse.json({ error: msg[locale].invalidPlacements }, { status: 400 })
    }

    const db = deps.db()

    const auth = await deps.authenticateUser(db, walletAddress)
    if (!auth) {
      return NextResponse.json({ error: msg[locale].authFailed }, { status: 401 });
    }
    const { usuario, billetera: billeteraUsuario } = auth

    // Respuestas esperadas.
    //
    // Primero se derivan del Markdown de la guía, que es la fuente de verdad y sirve
    // también sin conexión o para un crucigrama descargado que nunca se abrió en
    // línea (https://github.com/pasosdeJesus/learn.tg/issues/256 §3.4). Cuando la
    // guía no se puede leer, o la pista enviada no está en ella, se usan las
    // respuestas que `GET /api/crossword` guardó **para este mismo par curso+guía**
    // (https://github.com/pasosdeJesus/learn.tg/issues/311). En los dos casos se
    // emparejan por la pista, no por el orden.
    const guideAnswers = await guideAnswersFromDisk(db, courseId, guideId)

    const slotAnswers = answersFromSlot(billeteraUsuario.answer_fib, courseId, guideId) ?? []
    const submittedClues = placements.map((placement: any) =>
      String(placement?.clue ?? '').replace(/\s+/g, ' ').trim(),
    )

    // El crucigrama servido usa `min(preguntas, 5)` preguntas distintas (ver
    // `GET /api/crossword`). Comprobarlo evita que un cliente envíe una sola
    // palabra —o la misma pista repetida— y cobre la recompensa sin resolver.
    const expectedWords =
      guideAnswers.length > 0 ? Math.min(guideAnswers.length, 5) : slotAnswers.length
    if (expectedWords > 0) {
      if (
        placements.length !== expectedWords ||
        new Set(submittedClues).size !== placements.length
      ) {
        return NextResponse.json({ error: msg[locale].invalidPuzzle }, { status: 422 })
      }
    }
    const words =
      answersForPlacements(guideAnswers, placements) ??
      answersForPlacements(slotAnswers, placements)

    // Sin respuestas de **esta** guía no se califica y no se gasta el intento. Antes
    // se comparaba contra el único hueco de la billetera: si era de otra guía, todas
    // las palabras salían mal y el mensaje culpaba al estudiante («Wrong answer»),
    // que no podía cobrar la beca ni sabía que debía recargar
    // (https://github.com/pasosdeJesus/learn.tg/issues/311).
    if (!words) {
      return NextResponse.json(
        { error: msg[locale].crosswordStale, code: 'crossword_stale' },
        { status: 409 },
      )
    }

    for (let i = 0; i < placements.length; i++) {
      let nrow = placements[i].row
      let ncol = placements[i].col
      const dir = placements[i].direction
      const word = words[i]
      if (!word) {
        if (!mistakesInCW.includes(i + 1)) mistakesInCW.push(i + 1)
        continue
      }
      for (let j = 0; j < word.length; j++) {
        if (
          nrow >= grid.length ||
          ncol >= grid[nrow].length ||
          normalizeAnswer(grid[nrow][ncol].userInput) != normalizeAnswer(word[j])
        ) {
          console.log(
            `** Reviewing answer, problem in word ${i + 1} in position ${j}, received ${normalizeAnswer(grid[nrow][ncol].userInput)} but expected ${normalizeAnswer(word[j])}`,
          )
          if (!mistakesInCW.includes(i + 1)) {
            mistakesInCW.push(i + 1)
          }
        }
        if (dir == 'across') {
          ncol++
        } else {
          nrow++
        }
      }
    }

    // Find most recent game_start event to calculate elapsed time
    const gameStartEvent = await db
      .selectFrom('userevent')
      .where('usuario_id', '=', usuario.id)
      .where('event_type', '=', 'game_start')
      .where(sql`event_data->>'gameType'`, '=', 'crossword')
      .orderBy('created_at', 'desc')
      .select(['created_at'])
      .executeTakeFirst()

    const now = new Date()
    let timeMs = 0
    if (gameStartEvent?.created_at) {
      timeMs = now.getTime() - new Date(gameStartEvent.created_at).getTime()
    }

    // Record game completion event
    try {
      await deps.recordEvent({
        event_type: 'game_complete',
        event_data: {
          gameType: 'crossword',
          score: mistakesInCW.length == 0 ? 1 : 0,
          timeMs: timeMs,
        },
        usuario_id: usuario.id,
      })
    } catch (error) {
      console.error('Failed to record game_complete event:', error)
    }
    const guides = await sql<any>`
      SELECT id, nombrecorto, "sufijoRuta", proyectofinanciero_id
      FROM cor1440_gen_actividadpf
      WHERE proyectofinanciero_id = ${courseId}
      AND "sufijoRuta" IS NOT NULL
      AND "sufijoRuta" <> ''
      ORDER BY nombrecorto
    `.execute(db)
    if (!guides.rows || guides.rows.length === 0) {
      return NextResponse.json({ error: msg[locale].invalidCourse }, { status: 400 })
    }
    if (guideId < 1 || guideId > guides.rows.length) {
      return NextResponse.json({ error: msg[locale].invalidGuide }, { status: 400 })
    }
    const actividadpfId = guides.rows[guideId - 1].id
    const ug = await db
      .selectFrom('guide_usuario')
      .select(['usuario_id', 'points'])
      .where('usuario_id', '=', billeteraUsuario.usuario_id)
      .where('actividadpf_id', '=', actividadpfId)
      .execute()

    // --- Blockchain client setup (needed by credential minting and contract interaction) ---
    const chain = deps.crosswordChain
    const rpcUrl = process.env.NEXT_PUBLIC_RPC_URL
    const chainTimeoutMs =
      chain?.timeoutMs ?? +(process.env.SCHOLARSHIP_TIMEOUT_MS || 15000)
    // The GD 10% routing sends two transfers and waits for their receipts; it gets
    // its own budget so a slow chain does not cut a just-made payment, and a hang
    // is recorded for retry instead of keeping the response open (F-#295).
    const routingTimeoutMs =
      chain?.routingTimeoutMs ?? +(process.env.SCHOLARSHIP_ROUTING_TIMEOUT_MS || 20000)
    // Chain reads are bounded: when the RPC does not answer the request fails
    // instead of hanging, which left the browser on "Sending" forever after the
    // guide had already been credited (https://github.com/pasosdeJesus/learn.tg/issues/295).
    const publicClient =
      chain?.publicClient ??
      createPublicClient({
        chain: IS_PRODUCTION ? celo : celoSepolia,
        transport: http(rpcUrl, { timeout: chainTimeoutMs, retryCount: 1 }),
      })

    let account: any = chain?.account
    if (!account) {
      const privateKey = process.env.PRIVATE_KEY as Hex | undefined
      if (!privateKey) {
        console.error(
          'CRITICAL: PRIVATE_KEY is not set in environment variables.',
        )
        throw new Error('Server configuration error.')
      }

      try {
        account = privateKeyToAccount(privateKey)
      } catch (e) {
        console.error('CRITICAL: Failed to load account from private key.', e)
        throw new Error('Server configuration error.')
      }
    }

    const walletClient =
      chain?.walletClient ??
      createWalletClient({
        account,
        chain: IS_PRODUCTION ? celo : celoSepolia,
        transport: http(rpcUrl, { timeout: chainTimeoutMs, retryCount: 1 }),
      })

    if (mistakesInCW.length == 0) {
      let gUsuario: any;
      if (ug.length == 0) {
        const gp: Insertable<any> = {
          usuario_id: billeteraUsuario.usuario_id,
          actividadpf_id: actividadpfId,
          amountpaid: 0,
          profilescore: usuario.profilescore || 0,
          points: 1
        }
        gUsuario = await db
        .insertInto('guide_usuario')
        .values(gp)
        .returningAll()
        .executeTakeFirstOrThrow()
      } else {
        await db.updateTable('guide_usuario')
          .set({ points: 1 })
          .where('usuario_id', '=', billeteraUsuario.usuario_id)
          .where('actividadpf_id', '=', actividadpfId)
          .execute();
        gUsuario = await db.selectFrom('guide_usuario').where('usuario_id', '=', billeteraUsuario.usuario_id).where('actividadpf_id', '=', actividadpfId).selectAll().executeTakeFirstOrThrow();
      }
      retMessage += msg[locale].correctPoint
      await deps.updateUserAndCoursePoints(db, usuario, courseId, walletAddress, gUsuario)
      
      // Record guide completion event
      try {
        await deps.recordEvent({
          event_type: 'guide_complete',
          event_data: {
            guideId: guideId,
            courseId: courseId,
            correct: true,
          },
          usuario_id: usuario.id,
        })
      } catch (error) {
        console.error('Failed to record guide_complete event:', error)
      }

      // --- Credential minting: check if course 100% completed ---
      try {
        const totalPublished = guides.rows.length
        const completedGuides = await db
          .selectFrom('guide_usuario')
          .select(db.fn.countAll<number>().as('count'))
          .where('usuario_id', '=', billeteraUsuario.usuario_id)
          .where('actividadpf_id', 'in',
            guides.rows.map((r: any) => r.id)
          )
          .where('points', '=', 1)
          .executeTakeFirst()

        const completedCount = completedGuides?.count || 0
        console.log(`[credential] course=${courseId} user=${billeteraUsuario.usuario_id} completed=${completedCount}/${totalPublished} wallet=${walletAddress}`)
        // Privacidad de la afiliación sensible (https://github.com/pasosdeJesus/learn.tg/issues/259):
        // en un curso marcado `contenido_sensible` NO se acuña mientras el estudiante
        // no haya habilitado publicar esa categoría. El progreso, la nota y la beca no
        // se tocan; cuando encienda el interruptor, la acuñación se ofrece desde
        // `/[lang]/settings` (opt-in tardío).
        const courseFlags = await coursePrivacyFlags(db, courseId, billeteraUsuario.usuario_id)
        if (completedCount >= totalPublished && totalPublished > 0 && !canMintPublicly(courseFlags)) {
          console.log(`[credential] No se acuña: curso sensible sin permiso de publicación (R-#259) user=${billeteraUsuario.usuario_id} course=${courseId}`)
        } else if (completedCount >= totalPublished && totalPublished > 0) {
          console.log(`[credential] 100% reached, attempting mint for course=${courseId}`)
          try {
            const result = await mintCourseCredential(
              db,
              billeteraUsuario.usuario_id,
              courseId,
              walletAddress,
            )
            if (result) {
              console.log(`[credential] ✓ Minted: user=${billeteraUsuario.usuario_id} course=${courseId} tokenId=${result.tokenId} tx=${result.txHash.slice(0, 10)}...`)
              credentialMinted = true
            } else {
              console.log(`[credential] ⊘ Skipped (already emitted or not registered): user=${billeteraUsuario.usuario_id} course=${courseId}`)
            }
          } catch (err: any) {
            console.error(`[credential] ✗ Mint failed: user=${billeteraUsuario.usuario_id} course=${courseId}`, err?.message || err)
          }
        } else {
          console.log(`[credential] Not at 100% yet: ${completedCount}/${totalPublished}`)
        }
      } catch (error: any) {
        console.error(`[credential] Section error:`, error?.message || error)
      }
    }

    // Vaults migration guard
    if (process.env.NEXT_PUBLIC_LEARNTG_VAULTS_READONLY === '1') {
      return NextResponse.json(
        { error: 'Vaults migration in progress. Try again in a few minutes.' },
        { status: 503 }
      )
    }

    // The scholarship section is bounded and non-fatal (F-#295): the guide is
    // already credited above, so a slow or failing RPC must neither keep the
    // request open nor turn a credited guide into an error. On failure the
    // response says `scholarship: 'pending'` and the reason is recorded in the
    // student's events so the operator can retry.
    let scholarship: ScholarshipState = 'not_paid'
    let scholarshipPendingReason: string | null = null
    try {
      // Get active vault (latest version: V5 if deployed, else V4)
      const { address: contractAddress, version: vaultVersion } = await withDeadline(
        (chain?.getActiveVault ?? getActiveVault)(),
        chainTimeoutMs,
        'getActiveVault',
      )
      const vaultAbi = vaultVersion === 'V5' ? (LearnTGVaultsV5Abi as any) : (LearnTGVaultsV3Abi as any)
      const isV5 = vaultVersion === 'V5'

      if (contractAddress) {
        const vaultContract = chain?.getVaultContract
          ? chain.getVaultContract({
              address: contractAddress,
              abi: vaultAbi,
              publicClient,
              walletClient,
            })
          : getContract({
              address: contractAddress,
              abi: vaultAbi,
              client: { public: publicClient, wallet: walletClient },
            })
        const courseIdArg = BigInt(courseId)
        const guideIdArg = BigInt(actividadpfId)
        const vaultArray: any = await withDeadline(
          vaultContract.read.vaults([courseIdArg]),
          chainTimeoutMs,
          'vaults',
        )
        const vault = {
          courseId: Number(vaultArray[0]),
          balanceUsdt: Number(vaultArray[1]),
          balanceSlearn: Number(vaultArray[2]),
          amountPerGuideUsdt: Number(vaultArray[3]),
          amountPerGuideSlearn: Number(vaultArray[4]),
          exists: Boolean(vaultArray[5]),
        }
        if (vault.exists) {
          const canSubmit = (await withDeadline(
            vaultContract.read.studentCanSubmit([courseIdArg, walletAddress as Address]),
            chainTimeoutMs,
            'studentCanSubmit',
          )) as boolean
          // R-#303: el enfriamiento del contrato es por **dirección**, así que otra billetera
          // de la misma cuenta empieza limpia y puede cobrar otra guía del mismo curso a las
          // pocas horas. Se mira la cuenta en la base (una consulta, sin RPC) antes de la
          // cadena: la última beca pagada de este curso, por cualquier billetera de la cuenta.
          // 24 h es el mismo plazo que `studentCanSubmit` (LearnTGVaultsV5.sol:273-276).
          const accountCooldown = cooldownLeftText(
            (
              await sql<{ last: string | null }>`
                SELECT max(date)::text AS last FROM transaction
                WHERE usuario_id = ${billeteraUsuario.usuario_id}
                  AND type = 'scholarship'
                  AND metadata->>'courseId' = ${String(courseId)}
              `.execute(db)
            ).rows[0]?.last ?? null,
          )
          // Y si esa guía ya la cobró **otra billetera de la cuenta**, se dice antes que el
          // enfriamiento: es la respuesta precisa (una guía se paga una sola vez por cuenta,
          // R-#265 §3.3) y no cuesta nada: es la misma consulta a `transaction`.
          const recordedOwn =
            mistakesInCW.length == 0
              ? await recordedScholarshipTokens(db, billeteraUsuario.usuario_id, actividadpfId)
              : null
          const otherWallet = recordedOwn ? paidToOtherWallet(recordedOwn.wallets, walletAddress) : null
          if (usuario.profilescore == null || usuario.profilescore < 50) {
            retMessage += msg[locale].atLeast50
          } else if (otherWallet) {
            // Pago **parcial**: sólo uno de los dos tokens se pagó. El resto se completa desde
            // la misma billetera (el contrato lleva una cuenta por dirección:
            // `guidePaidUSDT/SLEARN[course][guide][student]`), así que a la otra billetera se le
            // dice cuál usar en vez de "ya está pagada", que sería falso.
            const partiallyPaid = !!recordedOwn && recordedOwn.usdt !== recordedOwn.slearn
            if (partiallyPaid) {
              const paidToken = recordedOwn!.usdt ? 'USDT' : 'SLEARN'
              console.log(`Skipping payScholarship: partial payment (${paidToken}) from another wallet user=${billeteraUsuario.usuario_id} guide=${actividadpfId} wallet=${otherWallet}`)
              retMessage += '\n' + msg[locale].scholarshipOtherWalletPartial
                .replace('{{0}}', paidToken)
                .replace('{{1}}', otherWallet)
              return NextResponse.json({ message: retMessage, mistakesInCW, scholarshipResult: null, alreadyPaid: false, points: 1, scholarship: 'not_paid' }, { status: 200 })
            }
            console.log(`Skipping payScholarship: guide already paid to another wallet of the account user=${billeteraUsuario.usuario_id} guide=${actividadpfId} wallet=${otherWallet}`)
            retMessage += '\n' + msg[locale].scholarshipOtherWallet
            return NextResponse.json({ message: retMessage, mistakesInCW, scholarshipResult: null, alreadyPaid: true, points: 1, scholarship: 'already_paid' }, { status: 200 })
          } else if (accountCooldown !== null) {
            retMessage += '\n' + msg[locale].cannotSubmit.replace('{{0}}', accountCooldown)
          } else if (canSubmit) {
            try {
              // Read status BEFORE payment to calculate delta
              const statusBefore: any = await withDeadline(
                vaultContract.read.getStudentGuideStatus([
                  courseIdArg,
                  guideIdArg,
                  walletAddress as Address,
                ]),
                chainTimeoutMs,
                'getStudentGuideStatus',
              )
              const paidUSDTBefore = BigInt(statusBefore[0])
              const paidSlearnBefore = BigInt(statusBefore[1])

              // R-#279 / R-#265: la cadena es la autoridad sobre "ya pagada". Si un token
              // ya se pagó pero su fila local falta (pagos anteriores al registro por
              // token, o migrados de V4 a V5), se escribe la fila que falta para que el
              // ícono del curso y esta comprobación lo recuerden. Si ya se pagaron AMBOS
              // tokens no se llama al contrato: evita la tx no-op
              // `ScholarshipAlreadyPaid` y se avisa al estudiante que ya la recibió.
              if (mistakesInCW.length == 0) {
                // El "ya pagada a otra billetera de la cuenta" se comprobó antes; aquí sólo
                // queda usar lo leído para rellenar filas faltantes.
                const recorded = recordedOwn!
                const backfilled = await recordMissingScholarshipRows(db, {
                  usuarioId: billeteraUsuario.usuario_id,
                  wallet: walletAddress,
                  courseId,
                  guideId: actividadpfId,
                  onChain: { usdt: paidUSDTBefore, slearn: paidSlearnBefore },
                  recorded,
                  usdtDecimals: +(process.env.NEXT_PUBLIC_USDT_DECIMALS || 6),
                })
                if (backfilled.length > 0) {
                  console.log(`Backfilled scholarship rows for user=${billeteraUsuario.usuario_id} guide=${actividadpfId}: ${backfilled.map((r) => `${r.crypto}=${r.amount}`).join(', ')}`)
                }
                if (paidUSDTBefore > 0n && paidSlearnBefore > 0n) {
                  console.log(`Skipping payScholarship: both already paid on-chain for user=${billeteraUsuario.usuario_id} guide=${actividadpfId}`)
                  retMessage += '\n' + msg[locale].scholarshipPaid
                  return NextResponse.json({ message: retMessage, mistakesInCW, scholarshipResult: null, alreadyPaid: true, points: 1, scholarship: 'already_paid' }, { status: 200 })
                }
              }

              // GD course scholarship routing (10% to cluster/country fund via ClusterFunds)
              let learnTgAddr: Address = '0x0000000000000000000000000000000000000000' as Address
              let learnTgUSDT = 0n
              let learnTgSlearn = 0n
              let gdCtx: any = null
              if (isV5) {
                const fullUSDT = BigInt(vault.amountPerGuideUsdt)
                const fullSlearn = BigInt(vault.amountPerGuideSlearn)
                const score = BigInt(usuario.profilescore || 0)
                const scholarUSDT = (fullUSDT * score) / 100n
                const scholarSlearn = (fullSlearn * score) / 100n
                // Hook §5.4: resuelve si el curso es GD y el split (10%) al fund.
                gdCtx = {
                  db,
                  usuarioId: usuario.id,
                  courseId,
                  usdtAmount: scholarUSDT,
                  slearnAmount: scholarSlearn,
                }
                await deps.routeReward(gdCtx)
                if (gdCtx.destino) {
                  learnTgUSDT = gdCtx.gdUsdtAmount ?? 0n
                  learnTgSlearn = gdCtx.gdSlearnAmount ?? 0n
                  learnTgAddr = gdCtx.gdAddr ?? ('0x0000000000000000000000000000000000000000' as Address)
                }
              }

              const callArgs = isV5
                ? [
                    courseIdArg,
                    guideIdArg,
                    walletAddress as Address,
                    mistakesInCW.length == 0,
                    usuario.profilescore || 0,
                    '0x0000000000000000000000000000000000000000' as Address, // referrer (TODO: #163)
                    0n,  // referrerUSDT
                    0n,  // referrerSlearn
                    learnTgAddr,
                    learnTgUSDT,
                    learnTgSlearn
                  ]
                : [
                    courseIdArg,
                    guideIdArg,
                    walletAddress as Address,
                    mistakesInCW.length == 0,
                    usuario.profilescore || 0,
                  ]
              const tx: Address = await withDeadline(
                chain?.submitScholarship
                  ? chain.submitScholarship({
                      publicClient,
                      account,
                      write: vaultContract.write.payScholarship,
                      callArgs,
                    })
                  : callWriteFun(publicClient, account, vaultContract.write.payScholarship, callArgs),
                chainTimeoutMs,
                'payScholarship',
              )
              // Record cooldown start event
              try {
                await deps.recordEvent({
                  event_type: 'cooldown_start',
                  event_data: {
                    courseId: courseId,
                    guideId: guideId,
                  },
                  usuario_id: usuario.id,
                })
              } catch (error) {
                console.error('Failed to record cooldown_start event:', error)
              }
              // VERIFY AND RECORD AMOUNT — read status AFTER payment, compute delta
              const statusAfter: any = await withDeadline(
                vaultContract.read.getStudentGuideStatus([
                  courseIdArg,
                  guideIdArg,
                  walletAddress as Address,
                ]),
                chainTimeoutMs,
                'getStudentGuideStatus',
              )
              const paidUSDTAfter = BigInt(statusAfter[0])
              const paidSlearnAfter = BigInt(statusAfter[1])

              scholarshipResult = tx
              const paidUSDT = paidUSDTAfter - paidUSDTBefore
              const paidSlearn = paidSlearnAfter - paidSlearnBefore
              // Only a real delta means the scholarship was paid: an ineligible
              // or unfunded vault answers the call without moving tokens.
              scholarship = paidUSDT > 0n || paidSlearn > 0n ? 'paid' : 'not_paid'
              scholarshipPaidUsdt = paidUSDT > 0n
                ? parseFloat(formatUnits(paidUSDT, +(process.env.NEXT_PUBLIC_USDT_DECIMALS || 6)))
                : 0
              scholarshipPaidSlearn = paidSlearn > 0n
                ? parseFloat(formatUnits(paidSlearn, 2))
                : 0

              if (mistakesInCW.length == 0) {
                retMessage += '\n' + msg[locale].correct

                if (paidUSDT > 0 || paidSlearn > 0) {
                  const usdtDecimals = +(process.env.NEXT_PUBLIC_USDT_DECIMALS || 6)
                  const slearnDecimals = 2

                  await db.transaction().execute(async (trx) => {
                    if (paidUSDT > 0) {
                      const usdtAmount = parseFloat(formatUnits(paidUSDT, usdtDecimals))
                      await trx.insertInto('transaction').values({
                        usuario_id: usuario.id,
    date: new Date(),
                        type: 'scholarship',
                        crypto: 'usdt',
                        amount: usdtAmount,
                        balance_impact: usdtAmount,
                        hash: tx,
                        wallet: walletAddress,
                        metadata: { courseId: courseId, guideId: actividadpfId }
                      }).execute()
                      retMessage += '\n' + msg[locale].youReceived + ' ' + usdtAmount.toFixed(2) + ' USDT'
                    }

                    if (paidSlearn > 0) {
                      const slearnAmount = parseFloat(formatUnits(paidSlearn, slearnDecimals))
                      await trx.insertInto('transaction').values({
                        usuario_id: usuario.id,
    date: new Date(),
                        type: 'scholarship',
                        crypto: 'slearn',
                        amount: slearnAmount,
                        balance_impact: slearnAmount,
                        hash: tx,
                        wallet: walletAddress,
                        metadata: { courseId: courseId, guideId: actividadpfId }
                      }).execute()
                      retMessage += '\n' + msg[locale].youReceivedSLEARN + ' ' + slearnAmount.toFixed(2) + ' SLEARN'
                    }

                    // GD course: auto-route 10% to cluster/country fund via ClusterFunds.
                    // Also bounded (F-#295): the two transfers wait for receipts, so without
                    // a deadline the response hung even though the guide was already paid.
                    // The failure keeps the existing `admin_solves` retry path.
                    if (learnTgUSDT > 0n || learnTgSlearn > 0n) {
                      try {
                        const destino = gdCtx?.destino
                        const usdtAddr = (await withDeadline(
                          vaultContract.read.usdtToken(),
                          routingTimeoutMs,
                          'usdtToken',
                        )) as Address
                        const slearnAddr = (await withDeadline(
                          vaultContract.read.slearnToken(),
                          routingTimeoutMs,
                          'slearnToken',
                        )) as Address
                        await withDeadline(
                          deps.routeToClusterFunds(publicClient, walletClient, account, tx, destino, learnTgUSDT, learnTgSlearn, usdtAddr, slearnAddr, {
                            db,
                            usuarioId: usuario.id,
                            wallet: walletAddress,
                            source: 'guide',
                            courseId,
                            guideId: actividadpfId,
                            usdtDecimals,
                            slearnDecimals,
                          }),
                          routingTimeoutMs,
                          'routeToClusterFunds',
                        )
                      } catch (e: any) {
                        console.error(`[gd] Auto-route failed: ${e?.shortMessage || e?.message || e}`)
                        await sql`
                          INSERT INTO admin_solves (type, metadata)
                          VALUES ('gd_cluster_transfer', ${JSON.stringify({
                            txHash: tx, courseId, guideId: actividadpfId,
                            usuarioId: usuario.id,
                            learnTgUSDT: learnTgUSDT.toString(),
                            learnTgSlearn: learnTgSlearn.toString(),
                          })}::jsonb)
                        `.execute(trx)
                      }
                    }

                    const totalPaidAmount = paidUSDTAfter > 0n
                      ? paidUSDTAfter.toString()
                      : paidSlearnAfter.toString()
                    await trx
                      .updateTable('guide_usuario')
                      .set({ amountpaid: Number(totalPaidAmount) })
                      .where('usuario_id', '=', billeteraUsuario.usuario_id)
                      .where('actividadpf_id', '=', actividadpfId)
                      .execute()
                  })
                }

              } else {
                retMessage += '\n' + msg[locale].incorrect
                if (paidUSDT > 0 || paidSlearn > 0) {
                  console.log("*** PROBLEM: payment was made for incorrect answer, tx=", tx)
                }
              }
            } catch (err: any) {
              console.error('Error submitting transaction:', err)
              if (scholarshipResult) {
                // The payment was accepted; what failed is the post-payment read
                // or the accounting, which the backfill repairs on a retry.
                scholarship = 'paid'
              } else {
                scholarshipPendingReason =
                  err instanceof ChainDeadlineError ? 'scholarship_timeout' : 'scholarship_failed'
                scholarship = mistakesInCW.length == 0 ? 'pending' : 'not_paid'
                if (scholarship === 'pending') retMessage += '\n' + msg[locale].scholarshipRetry
              }
            } 
          } else {
            // El enfriamiento del contrato es **por curso** (`studentCooldowns[courseId][student]`
            // y `studentCanSubmit(courseId, student)`, LearnTGVaultsV5.sol), así que este
            // mensaje sólo aplica al curso que se está enviando. Se dice el tiempo que falta y
            // que los demás cursos no se ven afectados: antes el texto no lo aclaraba y quedaba
            // la impresión de que bloqueaba todos los cursos (reporte del operador, 2026-09-25).
            const left = await remainingCooldownText(vaultContract, courseIdArg, walletAddress as Address)
            retMessage += '\n' + msg[locale].cannotSubmit.replace('{{0}}', left)
          }
        } else {
          retMessage += `\nThere is not vault for the course (${courseId})`
        } 
      } else {
        retMessage += '\n' + msg[locale].contractError
      }
    } catch (err: any) {
      scholarshipPendingReason =
        err instanceof ChainDeadlineError ? 'scholarship_timeout' : 'scholarship_failed'
      scholarship = mistakesInCW.length == 0 ? 'pending' : 'not_paid'
      console.error(
        `[scholarship] ${scholarshipPendingReason}: course=${courseId} guide=${actividadpfId} user=${billeteraUsuario.usuario_id}`,
        err?.message || err,
      )
      if (scholarship === 'pending') retMessage += '\n' + msg[locale].scholarshipRetry
    }

    if (scholarship === 'pending' && scholarshipPendingReason) {
      // Non-fatal for the learner, but the operator needs to know that a
      // credited guide still owes its scholarship (F-#295).
      try {
        await deps.recordEvent({
          event_type: 'scholarship_pending',
          event_data: {
            courseId,
            guideId: actividadpfId,
            reason: scholarshipPendingReason,
          },
          usuario_id: usuario.id,
        })
      } catch (error) {
        console.error('Failed to record scholarship_pending event:', error)
      }
    }

    return NextResponse.json(
      {
        mistakesInCW: mistakesInCW,
        points: mistakesInCW.length == 0 ? 1 : 0,
        scholarship,
        credentialMinted,
        credentialUserId: credentialMinted ? billeteraUsuario.usuario_id : null,
        message: retMessage,
        scholarshipResult: scholarshipResult,
        scholarshipUsdt: scholarshipPaidUsdt,
        scholarshipSlearn: scholarshipPaidSlearn,
      },
      { status: 200 },
    )
  } catch (error) {
    console.error('Internal server error in check-crossword:', error)
    const errorMessage = process.env.NODE_ENV === 'development'
      ? String(error)
      : 'Internal server error'

    return NextResponse.json({
      error: errorMessage,
      errorCode: 'INTERNAL_SERVER_ERROR'
    }, {
      status: 500,
      headers: {
        'Content-Type': 'application/json',
        'X-Content-Type-Options': 'nosniff'
      }
    })
  }
}
