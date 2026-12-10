#!/usr/bin/env node
// E2E: el hueco de respuestas del crucigrama es **por guía** y un envío sin respuestas
// del servidor se rechaza con 409, no se califica como incorrecto (R-#311,
// https://github.com/pasosdeJesus/learn.tg/issues/311).
//
// Qué comprueba contra el sitio de desarrollo, sin pagar ninguna beca:
//
//   1. abrir dos guías seguidas (dos `GET /api/crossword`) **no** borra las respuestas
//      de la primera: su envío se califica contra su propio crucigrama (una letra
//      cambiada deja mal sólo esa palabra, no todas);
//   2. un envío cuyas pistas el servidor no sirvió responde `409 crossword_stale`,
//      sin `mistakesInCW`, sin puntos y sin llamar al contrato;
//   3. lo anterior no gasta el intento: `guide-status` no cambia.
//
// No paga porque ninguna de las dos entregas es perfecta (la primera lleva una letra
// cambiada; la segunda no se califica). Es repetible en cualquier momento: no depende
// del enfriamiento de 24 h ni de que la cuenta tenga guías sin beca, que es lo que hoy
// hace que `scholarship-account-rules` termine en `[SKIP]` en la segunda corrida.
//
// Ejecución:
//   CHROME_PATH=/usr/local/bin/chrome IPDES=learn.tg PUERTOPRU=9001 \
//     CHAIN_ID=11142220 node e2e/specs/crossword-guide-slot.spec.mjs
//
// Cursos a probar con `CROSSWORD_COURSES="en/gdcluster,en/web3-and-ubi"`.

import { fail, initTestEnv, launchBrowser, ok, resetFailures, resolveSiteTarget, setupFullWalletMock, summary } from '@pasosdejesus/m/e2e'
import { loadSelectedWallet } from '../helpers/e2e-wallet.mjs'
import { signInWithCoreWallet } from '../helpers/in-app-wallet.mjs'
import { answersFromGuideFile, solveCrossword } from '../helpers/crossword.mjs'

const COURSES = (process.env.CROSSWORD_COURSES || 'en/gdcluster,en/a-relationship-with-Jesus,en/web3-and-ubi')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean)
  .map((value) => {
    const [lang, prefix] = value.split('/')
    return { lang, prefix }
  })

/** `GET`/`POST` directos: aquí interesa el contrato del servidor, no la página. */
function apiCall(page, url, body) {
  return page.evaluate(
    async ({ url, body }) => {
      const res = await fetch(url, {
        method: body ? 'POST' : 'GET',
        credentials: 'same-origin',
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      })
      let json = null
      try {
        json = await res.json()
      } catch {
        json = null
      }
      return { status: res.status, body: json }
    },
    { url, body },
  )
}

async function courseInfo(page, { lang, prefix }) {
  return page.evaluate(
    async ({ lang, prefix }) => {
      const list = await (
        await fetch(`/api/course-catalog?filtro[busprefijoRuta]=/${prefix}&filtro[busidioma]=${lang}`, {
          credentials: 'same-origin',
        })
      ).json()
      if (!Array.isArray(list) || list.length !== 1) return null
      const detail = await (await fetch(`/api/course-catalog/${list[0].id}`, { credentials: 'same-origin' })).json()
      return {
        courseId: Number(list[0].id),
        guides: (detail.guias || []).map((guide) => guide.sufijoRuta).filter(Boolean),
      }
    },
    { lang, prefix },
  )
}

/** Como `authedGet`: la sesión manda y `walletAddress` es sólo la pista de identidad. */
function crosswordUrl({ courseId, lang, prefix, suffix, guideNumber, wallet }) {
  return (
    `/api/crossword?courseId=${courseId}&lang=${lang}&prefix=${encodeURIComponent(prefix)}` +
    `&guide=${encodeURIComponent(suffix)}&guideNumber=${guideNumber}` +
    `&walletAddress=${encodeURIComponent(wallet)}`
  )
}

/** Una letra distinta en la primera celda con solución: deja mal esa palabra, no todas. */
function breakOneLetter(solved) {
  const grid = solved.map((row) => row.map((cell) => ({ ...cell })))
  for (const row of grid) {
    for (const cell of row) {
      if (!cell.userInput) continue
      cell.userInput = cell.userInput === 'A' ? 'B' : 'A'
      return grid
    }
  }
  return null
}

/** Pistas inventadas: mismas en número y distintas entre sí, pero que el servidor nunca sirvió. */
function inventedPlacements(placements) {
  return placements.map((placement, index) => ({
    ...placement,
    clue: `A clue this server never served #${index + 1} ___`,
  }))
}

async function main() {
  const t0 = performance.now()
  resetFailures()

  const wallet = loadSelectedWallet()
  if (!wallet) {
    console.error('No credentials found in apps/.env')
    process.exit(1)
  }

  if (!process.env.IPDES) process.env.IPDES = 'learn.tg'
  if (!process.env.PUERTOPRU) process.env.PUERTOPRU = '9001'
  if (!process.env.CHAIN_ID) process.env.CHAIN_ID = '11142220'

  const env = await initTestEnv()
  const { chainId } = env
  const { base } = resolveSiteTarget(env)

  const browser = await launchBrowser(env.headless)
  const page = await browser.newPage()
  await page.setDefaultNavigationTimeout(120000)

  await setupFullWalletMock(page, { privateKey: wallet.pk, address: wallet.addr, chainId })
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' })
  await signInWithCoreWallet(page, { privateKey: wallet.pk, address: wallet.addr, chainId, baseUrl: base })
  ok('sesión iniciada con la billetera de prueba')

  // ── Elegir dos guías con crucigrama servible ─────────────────────────────
  let target = null
  for (const course of COURSES) {
    const info = await courseInfo(page, course).catch(() => null)
    if (!info || info.guides.length < 2) continue
    const served = []
    for (let index = 0; index < info.guides.length && served.length < 2; index++) {
      const url = crosswordUrl({
        courseId: info.courseId,
        lang: course.lang,
        prefix: course.prefix,
        suffix: info.guides[index],
        guideNumber: index + 1,
        wallet: wallet.addr,
      })
      const res = await apiCall(page, url).catch(() => null)
      if (!res || res.status !== 200 || !res.body?.placements?.length) {
        console.log(
          `  [nota] ${course.prefix}/${info.guides[index]}: ${res ? `${res.status} ${res.body?.code ?? ''}` : 'sin respuesta'}`,
        )
        continue
      }
      served.push({ index: index + 1, suffix: info.guides[index], url, puzzle: res.body })
    }
    if (served.length === 2) {
      target = { ...course, courseId: info.courseId, first: served[0], second: served[1] }
      break
    }
    console.log(`  [skip] ${course.lang}/${course.prefix}: no hay dos guías con crucigrama`)
  }

  if (!target) {
    console.log('[SKIP] ningún curso de los configurados tiene dos guías con crucigrama servible.')
    await browser.close()
    process.exit(0)
  }
  ok(`guías ${target.first.index} y ${target.second.index} de ${target.lang}/${target.prefix}`)

  const pairs = (() => {
    try {
      return answersFromGuideFile(target.lang, target.prefix, target.first.suffix)
    } catch {
      return null
    }
  })()
  if (!pairs) {
    console.log('[SKIP] no se pudo leer el Markdown de la primera guía.')
    await browser.close()
    process.exit(0)
  }

  // El `GET` de la segunda guía ocurrió **después** del de la primera (arriba).
  let solved
  try {
    solved = solveCrossword(target.first.puzzle.grid, target.first.puzzle.placements, pairs)
  } catch (error) {
    console.log(`[SKIP] la guía ${target.first.suffix} no se puede resolver con el Markdown local (${error.message}).`)
    await browser.close()
    process.exit(0)
  }

  const statusBefore = await apiCall(
    page,
    `/api/guide-status?courseId=${target.courseId}&guideNumber=${target.first.index}` +
      `&walletAddress=${encodeURIComponent(wallet.addr)}`,
  ).catch(() => null)

  // ── 1. Enviar la primera guía con una letra mal ──────────────────────────
  const broken = breakOneLetter(solved)
  if (!broken) {
    console.log('[SKIP] el crucigrama no tiene celdas con solución que romper.')
    await browser.close()
    process.exit(0)
  }
  const words = target.first.puzzle.placements.length
  const first = await apiCall(page, '/api/check-crossword', {
    courseId: target.courseId,
    guideId: target.first.index,
    lang: target.lang,
    walletAddress: wallet.addr,
    grid: broken,
    placements: target.first.puzzle.placements,
  })

  if (first.status !== 200) {
    fail(
      `el envío de la guía ${target.first.index} después de abrir la ${target.second.index} ` +
        `respondió ${first.status}: ${JSON.stringify(first.body ?? null).slice(0, 200)}`,
    )
  } else if (!Array.isArray(first.body?.mistakesInCW) || first.body.mistakesInCW.length === 0) {
    fail('la letra cambiada no dejó ninguna palabra mal: la entrega no se revisó como se esperaba')
  } else if (first.body.mistakesInCW.length >= words) {
    fail(
      `se marcaron ${first.body.mistakesInCW.length} de ${words} palabras: el envío no se calificó ` +
        'contra las respuestas de su propia guía (el hueco es de otra guía)',
    )
  } else {
    ok(
      `la guía ${target.first.index} se calificó con sus propias respuestas después de abrir la ` +
        `${target.second.index} (${first.body.mistakesInCW.length} de ${words} palabras mal)`,
    )
  }

  // ── 2. Pistas que el servidor nunca sirvió → 409, no «Wrong answer» ──────
  const second = await apiCall(page, '/api/check-crossword', {
    courseId: target.courseId,
    guideId: target.first.index,
    lang: target.lang,
    walletAddress: wallet.addr,
    grid: solved,
    placements: inventedPlacements(target.first.puzzle.placements),
  })

  if (second.status !== 409) {
    fail(
      `un envío con pistas que el servidor no sirvió respondió ${second.status} ` +
        `(se esperaba 409): ${JSON.stringify(second.body ?? null).slice(0, 200)}`,
    )
  } else if (second.body?.code !== 'crossword_stale') {
    fail(`el 409 no trae el código 'crossword_stale': ${JSON.stringify(second.body ?? null).slice(0, 160)}`)
  } else if (second.body?.mistakesInCW !== undefined) {
    fail('el 409 trae mistakesInCW: el servidor calificó un envío que no podía validar')
  } else {
    ok('un envío sin respuestas del servidor responde 409 crossword_stale, sin calificar')
  }

  // ── 3. No se gastó el intento ────────────────────────────────────────────
  const statusAfter = await apiCall(
    page,
    `/api/guide-status?courseId=${target.courseId}&guideNumber=${target.first.index}` +
      `&walletAddress=${encodeURIComponent(wallet.addr)}`,
  ).catch(() => null)
  const before = statusBefore?.body ?? null
  const after = statusAfter?.body ?? null
  if (before && after && before.points !== after.points) {
    fail(`el 409 cambió los puntos de la guía: ${JSON.stringify(before)} → ${JSON.stringify(after)}`)
  } else {
    ok('el 409 no cambió el estado de la guía (no gastó el intento)')
  }

  await browser.close()

  const seconds = ((performance.now() - t0) / 1000).toFixed(1)
  console.log(`\nDuración: ${seconds}s`)
  const failures = summary(t0)
  process.exit(failures > 0 ? 1 : 0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
