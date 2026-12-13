#!/usr/bin/env node
// E2E móvil del crucigrama (R-#19, https://github.com/pasosdeJesus/learn.tg/issues/19).
//
// Qué comprueba, en un viewport de teléfono (390x844, con toque):
//
//   1. la rejilla cabe: sin scroll horizontal y sin celdas fuera de la pantalla;
//   2. las celdas son cuadradas;
//   3. la pista de la palabra activa se ve junto a la rejilla y se puede avanzar
//      y retroceder con ‹ ›;
//   4. tocar una celda activa su palabra (la pista cambia);
//   5. arrastrar sobre una palabra la selecciona (sin cambiar de dirección);
//   6. las pistas empiezan plegadas en móvil y el botón las abre y cierra;
//   7. en escritorio (1280 px) la barra móvil desaparece y la lista de pistas se ve.
//
// Ejecución contra el sitio de desarrollo:
//   CHROME_PATH=/usr/local/bin/chrome IPDES=learn.tg PUERTOPRU=9001 \
//     CHAIN_ID=11142220 node e2e/specs/crossword-mobile.spec.mjs
//
// Contra un `bin/dev` local:
//   SITE_URL=http://localhost:4000 IPDES=localhost PUERTOPRU=4000 CHAIN_ID=11142220 \
//     CHROME_PATH=/usr/local/bin/chrome node e2e/specs/crossword-mobile.spec.mjs

import { fail, initTestEnv, launchBrowser, ok, resetFailures, resolveSiteTarget, setupFullWalletMock, summary } from '@pasosdejesus/m/e2e'
import { loadSelectedWallet } from '../helpers/e2e-wallet.mjs'
import { signInWithCoreWallet } from '../helpers/in-app-wallet.mjs'
import { openCrosswordOnline } from '../helpers/crossword.mjs'

const COURSES = (process.env.CROSSWORD_COURSES || 'en/web3-and-ubi,en/a-relationship-with-Jesus,en/gdcluster')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean)
  .map((value) => {
    const [lang, prefix] = value.split('/')
    return { lang, prefix }
  })

const VIEWPORT = { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }

/**
 * Guías del curso. El catálogo es público, así que se lee desde Node: con
 * `page.evaluate` el primer `fetch` contra `bin/dev` compila la ruta y la llamada
 * se pasa del `protocolTimeout` de Puppeteer.
 */
async function guidesOf(base, { lang, prefix }) {
  const list = await (
    await fetch(`${base}/api/course-catalog?filtro[busprefijoRuta]=/${prefix}&filtro[busidioma]=${lang}`)
  ).json()
  if (!Array.isArray(list) || list.length !== 1) return null
  const detail = await (await fetch(`${base}/api/course-catalog/${list[0].id}`)).json()
  return { guides: (detail.guias || []).map((guide) => guide.sufijoRuta).filter(Boolean) }
}

/** Primer curso/guía cuyo crucigrama se sirve (reutiliza el helper de los specs). */
async function findPuzzle(page, base) {
  for (const course of COURSES) {
    const info = await guidesOf(base, course).catch(() => null)
    if (!info?.guides?.length) continue
    for (const suffix of info.guides.slice(0, 3)) {
      const url = `${base}/${course.lang}/${course.prefix}/${suffix}/test`
      const { puzzleData, cells } = await openCrosswordOnline(page, url, { timeout: 45000 })
      if (puzzleData && cells > 0) return { url, puzzleData }
    }
  }
  return null
}

/** Medidas de la rejilla y de las pistas, para las aserciones de maquetación. */
function layoutOf(page) {
  return page.evaluate(() => {
    const inputs = [...document.querySelectorAll('input[data-row]')]
    const rects = inputs.map((input) => input.parentElement.getBoundingClientRect())
    const grid = document.querySelector('[data-testid="crossword-grid"]')
    const gridRect = grid?.getBoundingClientRect()
    const bar = document.querySelector('[data-testid="active-clue"]')
    const lists = document.querySelector('[data-testid="clue-lists"]')
    const toggle = [...document.querySelectorAll('button')].find((button) =>
      ['Show clues', 'Hide clues', 'Ver pistas', 'Ocultar pistas'].includes((button.textContent || '').trim()),
    )
    return {
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      cells: inputs.length,
      firstCell: rects[0] ? { w: Math.round(rects[0].width), h: Math.round(rects[0].height) } : null,
      minX: rects.length ? Math.min(...rects.map((rect) => rect.left)) : null,
      maxX: rects.length ? Math.max(...rects.map((rect) => rect.right)) : null,
      gridRight: gridRect ? gridRect.right : null,
      clueBarText: bar ? (bar.textContent || '').trim() : null,
      clueBarDisplay: bar ? getComputedStyle(bar).display : null,
      clueToggle: toggle ? (toggle.textContent || '').trim() : null,
      clueListsDisplay: lists ? getComputedStyle(lists).display : null,
    }
  })
}

/** Valor actual de una celda (input[data-row][data-col]). */
function cellValue(page, row, col) {
  return page.$eval(`input[data-row="${row}"][data-col="${col}"]`, (el) => el.value).catch(() => null)
}

const t0 = performance.now()

async function main() {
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

  try {
    const page = await browser.newPage()
    await page.setDefaultNavigationTimeout(120000)
    await page.setViewport(VIEWPORT)
    await setupFullWalletMock(page, { privateKey: wallet.pk, address: wallet.addr, chainId })
    await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' })
    await signInWithCoreWallet(page, { privateKey: wallet.pk, address: wallet.addr, chainId, baseUrl: base })

    const found = await findPuzzle(page, base)
    if (!found) {
      console.log('[SKIP] ningún crucigrama de los cursos configurados se sirve en este sitio.')
      return
    }
    const { url, puzzleData } = found
    console.log(`\nR-#19 | ${url} (${puzzleData.placements.length} pistas)\n`)

    // 1-2. Rejilla que cabe y celdas cuadradas.
    let layout = await layoutOf(page)
    if (layout.scrollWidth <= layout.innerWidth + 1) ok('sin scroll horizontal')
    else fail(`scroll horizontal: ${layout.scrollWidth} > ${layout.innerWidth}`)

    if (layout.maxX !== null && layout.maxX <= layout.innerWidth + 1 && layout.minX >= 0) {
      ok('todas las celdas dentro de la pantalla')
    } else {
      fail(`celdas fuera de pantalla: x ${layout.minX}..${layout.maxX} (ancho ${layout.innerWidth})`)
    }

    if (layout.firstCell && Math.abs(layout.firstCell.w - layout.firstCell.h) <= 2) {
      ok(`celdas cuadradas (${layout.firstCell.w}x${layout.firstCell.h})`)
    } else {
      fail(`la celda no es cuadrada: ${JSON.stringify(layout.firstCell)}`)
    }

    // 2b. R-#19: cabecera con progreso, como en el diseño de referencia.
    const readProgress = () =>
      page.evaluate(() => {
        const bar = document.querySelector('[data-testid="crossword-progress"]')
        const text = document.querySelector('[data-testid="crossword-progress-text"]')
        const meter = document.querySelector('[data-testid="crossword-progress"] [role="progressbar"]')
        if (!bar || !text) return null
        return {
          text: (text.textContent || '').replace(/\s+/g, ' ').trim(),
          pct: meter ? Number(meter.getAttribute('aria-valuenow')) : null,
          visible: getComputedStyle(bar).display !== 'none',
        }
      })
    const progressBefore = await readProgress()
    if (progressBefore?.visible && /(\d+) (of|de) (\d+)/.test(progressBefore.text)) {
      ok(`cabecera con progreso: "${progressBefore.text}"`)
    } else {
      fail(`no se vio la cabecera con progreso: ${JSON.stringify(progressBefore)}`)
    }

    // 3. Pista activa junto a la rejilla, con las flechas para recorrerlas.
    const first = puzzleData.placements[0]
    if (layout.clueBarText && layout.clueBarText.includes(first.clue)) {
      ok(`la pista activa se ve junto a la rejilla: "${layout.clueBarText.slice(0, 40)}..."`)
    } else {
      fail(`la pista activa no muestra "${first.clue}": ${layout.clueBarText}`)
    }

    const before = layout.clueBarText
    await page.click('button[aria-label="Next clue"], button[aria-label="Pista siguiente"]')
    await new Promise((resolve) => setTimeout(resolve, 300))
    layout = await layoutOf(page)
    if (layout.clueBarText && layout.clueBarText !== before) ok('› pasa a la pista siguiente')
    else fail(`› no cambió la pista: ${layout.clueBarText}`)

    await page.click('button[aria-label="Previous clue"], button[aria-label="Pista anterior"]')
    await new Promise((resolve) => setTimeout(resolve, 300))
    layout = await layoutOf(page)
    if (layout.clueBarText === before) ok('‹ vuelve a la pista anterior')
    else fail(`‹ no volvió a la pista anterior: ${layout.clueBarText}`)

    // 4. Tocar una celda con el dedo la activa. Se toca el propio elemento
    // (`page.tap` lo trae a la vista) para no depender de coordenadas medidas antes.
    await page.tap('input[data-row]')
    await new Promise((resolve) => setTimeout(resolve, 300))
    const activeCell = () =>
      page.evaluate(() => {
        const cell = [...document.querySelectorAll('[data-testid="crossword-grid"] > div')].find((el) =>
          el.className.includes('outline-blue-500'),
        )
        const input = cell?.querySelector('input[data-row]')
        return input ? { row: Number(input.dataset.row), col: Number(input.dataset.col) } : null
      })
    const tapped = await activeCell()
    if (tapped) ok(`tocar la celda la activa (${tapped.row},${tapped.col})`)
    else fail('tocar la celda no dejó ninguna activa')

    // 5. Arrastrar sobre la fila con más casillas deja activa la última.
    const cells = await page.$$eval('input[data-row]', (els) =>
      els.map((el) => ({ row: Number(el.dataset.row), col: Number(el.dataset.col) })),
    )
    const byRow = new Map()
    for (const cell of cells) {
      if (!byRow.has(cell.row)) byRow.set(cell.row, [])
      byRow.get(cell.row).push(cell.col)
    }
    const longestRow = [...byRow.entries()].sort((a, b) => b[1].length - a[1].length)[0]
    if (longestRow && longestRow[1].length >= 2) {
      const [row, cols] = longestRow
      const sorted = [...cols].sort((a, b) => a - b)
      const startEl = await page.$(`input[data-row="${row}"][data-col="${sorted[0]}"]`)
      const endEl = await page.$(`input[data-row="${row}"][data-col="${sorted[sorted.length - 1]}"]`)
      const startBox = startEl ? await startEl.boundingBox() : null
      const endBox = endEl ? await endEl.boundingBox() : null
      if (startBox && endBox) {
        await page.mouse.move(startBox.x + startBox.width / 2, startBox.y + startBox.height / 2)
        await page.mouse.down()
        await page.mouse.move(endBox.x + endBox.width / 2, endBox.y + endBox.height / 2, { steps: 12 })
        await page.mouse.up()
        await new Promise((resolve) => setTimeout(resolve, 300))
        const outlined = await activeCell()
        if (outlined && outlined.row === row && outlined.col === sorted[sorted.length - 1]) {
          ok(`arrastrar recorre la palabra y deja activa la última celda (${row},${outlined.col})`)
        } else {
          fail(`arrastrar no dejó activa la última celda (${row},${sorted[sorted.length - 1]}): ${JSON.stringify(outlined)}`)
        }
      }
    }

    // 5b. La pista activa se lee completa (sin ellipsis ni nowrap).
    const clueWrap = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="active-clue-text"] span:nth-of-type(2)')
      if (!el) return null
      const style = getComputedStyle(el)
      return { whiteSpace: style.whiteSpace, textOverflow: style.textOverflow }
    })
    if (clueWrap && clueWrap.whiteSpace !== 'nowrap' && clueWrap.textOverflow !== 'ellipsis') {
      ok(`la pista se parte en varias líneas (white-space: ${clueWrap.whiteSpace})`)
    } else {
      fail(`la pista sigue recortada: ${JSON.stringify(clueWrap)}`)
    }

    // 5c. Teclado propio: no se abre el del sistema y las letras se escriben solas.
    const keypad = await page.$('[data-testid="crossword-keypad"]')
    if (keypad) ok('el teclado en pantalla está disponible en móvil')
    else fail('no apareció el teclado en pantalla')

    const target = (await activeCell()) || tapped
    if (target) {
      await page.tap(`input[data-row="${target.row}"][data-col="${target.col}"]`).catch(() => {})
      await new Promise((resolve) => setTimeout(resolve, 200))
      await page.click('[data-testid="crossword-keypad"] button[aria-label="A"]')
      await new Promise((resolve) => setTimeout(resolve, 200))
      const after = await cellValue(page, target.row, target.col)
      if (after === 'A') ok(`el teclado en pantalla escribe en la celda activa (${target.row},${target.col})`)
      else fail(`el teclado en pantalla no escribió en (${target.row},${target.col}): "${after}"`)

      // 5c-bis. R-#19: el progreso de la cabecera avanza al escribir.
      const progressAfter = await readProgress()
      if (
        progressBefore?.pct !== null &&
        progressAfter?.pct !== null &&
        progressAfter.pct > progressBefore.pct
      ) {
        ok(`el progreso avanza al escribir (${progressBefore.pct}% → ${progressAfter.pct}%)`)
      } else {
        fail(
          `el progreso no avanzó al escribir: ${JSON.stringify(progressBefore)} → ${JSON.stringify(progressAfter)}`,
        )
      }

      await page.click('[data-testid="crossword-keypad"] button[aria-label="Delete letter"], [data-testid="crossword-keypad"] button[aria-label="Borrar letra"]')
      await new Promise((resolve) => setTimeout(resolve, 200))
      const cleared = await cellValue(page, target.row, target.col)
      if (!cleared) ok('⌫ borra la letra')
      else fail(`⌫ no borró la celda (quedó "${cleared}")`)
    }

    // 5d. Las flechas llegan también a las pistas verticales (si la guía las tiene).
    const hasBothDirections =
      puzzleData.placements.some((p) => p.direction === 'across') &&
      puzzleData.placements.some((p) => p.direction === 'down')
    if (!hasBothDirections) {
      console.log('  [SKIP] esta guía no trae pistas de las dos direcciones: no se exige vertical')
    } else {
      const totalClues = await page.$$eval('[data-testid="clue-lists"] button', (els) => els.length)
      const rounds = (totalClues || puzzleData.placements.length) + 2
      const seen = new Set()
      let sawDown = false
      for (let i = 0; i < rounds && !sawDown; i++) {
        await page.click('button[aria-label="Next clue"], button[aria-label="Pista siguiente"]')
        await new Promise((resolve) => setTimeout(resolve, 250))
        const text = await page.evaluate(() => document.querySelector('[data-testid="active-clue"]')?.textContent || '')
        seen.add(text)
        sawDown = /(down|vertical)/i.test(text)
      }
      if (sawDown) ok(`› alcanza las pistas verticales (${seen.size} pistas distintas)`)
      else fail(`› no alcanza ninguna pista vertical en ${rounds} pulsaciones: ${JSON.stringify([...seen]).slice(0, 240)}`)
    }

    // 5e. Pulsar una pista enfoca su palabra (y pliega la lista en móvil).
    // La lista empieza plegada: primero se abre con el botón.
    await page.click('button[aria-expanded="false"]')
    await new Promise((resolve) => setTimeout(resolve, 250))
    const clueButtons = await page.$$('[data-testid="clue-lists"] button')
    if (clueButtons.length >= 2) {
      const targetClue = await clueButtons[1].evaluate((el) => (el.textContent || '').trim())
      const clueText = targetClue.replace(/^\d+\.\s*/, '')
      await clueButtons[1].click()
      await new Promise((resolve) => setTimeout(resolve, 250))
      const barText = await page.evaluate(() => document.querySelector('[data-testid="active-clue"]')?.textContent || '')
      if (clueText && barText.includes(clueText)) {
        ok(`pulsar una pista enfoca su palabra ("${clueText.slice(0, 30)}...")`)
      } else {
        fail(`pulsar la pista no la activó (pista "${clueText}", barra "${barText}")`)
      }
    } else {
      fail('no se encontraron las pistas para pulsar')
    }

    // 6. Pistas plegadas al entrar y el botón las abre y cierra.
    if (layout.clueListsDisplay === 'none') ok('las pistas empiezan plegadas en móvil')
    else fail(`las pistas no empiezan plegadas (display: ${layout.clueListsDisplay})`)

    await page.click('button[aria-expanded="false"]')
    await new Promise((resolve) => setTimeout(resolve, 300))
    layout = await layoutOf(page)
    if (layout.clueListsDisplay !== 'none') ok(`el botón abre las pistas ("${layout.clueToggle}")`)
    else fail('el botón no abrió las pistas')

    await page.click('button[aria-expanded="true"]')
    await new Promise((resolve) => setTimeout(resolve, 300))
    layout = await layoutOf(page)
    if (layout.clueListsDisplay === 'none') ok('el botón vuelve a plegarlas')
    else fail('el botón no volvió a plegar las pistas')

    // La rejilla sigue cabiendo con todo abierto (sin regresión de maquetación).
    if (layout.scrollWidth <= layout.innerWidth + 1) ok('sin scroll horizontal tras abrir las pistas')
    else fail(`scroll horizontal al abrir las pistas: ${layout.scrollWidth} > ${layout.innerWidth}`)

    // ── Escritorio: la barra móvil desaparece y las pistas están a la vista ──
    // (el rediseño móvil no debe cambiar lo que ya funcionaba en pantalla grande)
    // Cambiar isMobile/hasTouch hace que Puppeteer recargue: hay que esperar la rejilla.
    await page.setViewport({ width: 1280, height: 900, isMobile: false, hasTouch: false })
    await page.waitForSelector('input[data-row]', { timeout: 90000 }).catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, 800))
    layout = await layoutOf(page)

    if (layout.scrollWidth <= layout.innerWidth + 1) ok('escritorio: sin scroll horizontal')
    else fail(`escritorio: scroll horizontal ${layout.scrollWidth} > ${layout.innerWidth}`)

    if (layout.clueBarDisplay === 'none') ok('escritorio: la barra de pista móvil se oculta')
    else fail(`escritorio: la barra de pista móvil sigue visible (display: ${layout.clueBarDisplay})`)

    if (layout.clueListsDisplay !== 'none') ok('escritorio: la lista de pistas se ve sin pulsar nada')
    else fail('escritorio: la lista de pistas quedó plegada')

    if (layout.maxX !== null && layout.maxX <= layout.innerWidth + 1 && layout.minX >= 0) {
      ok('escritorio: celdas dentro de la pantalla')
    } else {
      fail(`escritorio: celdas fuera de pantalla: x ${layout.minX}..${layout.maxX}`)
    }

    // R-#19: la cabecera con progreso también se ve en escritorio.
    const progressDesktop = await readProgress()
    if (progressDesktop?.visible && /(\d+) (of|de) (\d+)/.test(progressDesktop.text)) {
      ok(`escritorio: cabecera con progreso "${progressDesktop.text}"`)
    } else {
      fail(`escritorio: no se vio la cabecera con progreso: ${JSON.stringify(progressDesktop)}`)
    }
  } finally {
    await browser.close()
  }
}

main()
  .then(() => process.exit(summary(t0) > 0 ? 1 : 0))
  .catch((error) => {
    fail(`error inesperado: ${error?.message || error}`)
    process.exit(summary(t0) > 0 ? 1 : 0)
  })
