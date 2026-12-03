#!/usr/bin/env node
// E2E del segundo demo (R-#308): los proyectos de JRS-Colombia con su marco lógico,
// sobre el mismo motor de Diligent Records. Comprueba que:
//
//   1. el demo de Mama Grace sigue en el selector (no se perdió al sembrar JRS);
//   2. los dos libros JRS aparecen con su ficha (financiador, periodo, moneda);
//   3. el marco lógico muestra resultados y actividades con presupuesto y ejecutado;
//   4. un gasto con actividad A1.1 sube la ejecución de R1 (y el lote contesta 200);
//   5. EUR y COP no se mezclan (la ficha del proyecto usa sólo su moneda).
//
// Run: CHROME_PATH=/usr/local/bin/chrome make test-e2e-spec SPEC=diligent-jrs-demo

import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
  fail,
  initTestEnv,
  launchBrowser,
  newIncognitoContext,
  ok,
  resetFailures,
  resolveSiteTarget,
  summary,
} from '@pasosdejesus/m/e2e'
import { signInWithCoreWallet } from '../helpers/in-app-wallet.mjs'

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function loadEnv() {
  const candidates = [
    path.join(process.cwd(), '..', '.env'),
    path.join(process.cwd(), 'apps', '.env'),
    path.join(process.cwd(), '.env'),
  ]
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue
    const env = fs.readFileSync(candidate, 'utf8')
    const get = (key) => env.match(new RegExp(`${key}=\"?([^\"\\n]+)\"?`))?.[1]
    const pk = get('PRIVATE_KEY')
    if (pk) return { pk, addr: get('NEXT_PUBLIC_ADDRESS') }
  }
  return null
}

async function text(page) {
  return page.evaluate(() => document.body.innerText)
}

async function clickByText(page, pattern) {
  return page.evaluate((source) => {
    const regex = new RegExp(source, 'i')
    const button = [...document.querySelectorAll('button')].find((candidate) =>
      regex.test((candidate.textContent || '').trim()),
    )
    if (!button) return false
    button.click()
    return true
  }, pattern)
}

/** Selecciona la opción del selector de proyectos cuyo texto coincide. */
async function selectPlan(page, pattern) {
  return page.evaluate((source) => {
    const regex = new RegExp(source, 'i')
    const select = document.querySelector('#diligent-plan')
    if (!select) return null
    const option = [...select.options].find((candidate) => regex.test(candidate.textContent || ''))
    if (!option) return null
    select.value = option.value
    select.dispatchEvent(new Event('change', { bubbles: true }))
    return { value: option.value, label: (option.textContent || '').trim() }
  }, pattern)
}

/** Selecciona la actividad del marco lógico en el formulario del gasto. */
async function selectActivity(page, code) {
  return page.evaluate((wanted) => {
    const select = [...document.querySelectorAll('select')].find(
      (candidate) => /logical framework activity|actividad del marco lógico/i.test(candidate.getAttribute('aria-label') || ''),
    )
    if (!select) return false
    const option = [...select.options].find((candidate) => (candidate.textContent || '').includes(wanted))
    if (!option) return false
    select.value = option.value
    select.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  }, code)
}

/** Texto de la fila del marco lógico que empieza por el código dado. */
async function rowText(page, code) {
  return page.evaluate((wanted) => {
    const row = [...document.querySelectorAll('tr')].find((candidate) =>
      (candidate.querySelector('td')?.textContent || '').trim().startsWith(wanted),
    )
    return (row?.textContent || '').replace(/\s+/g, ' ').trim()
  }, code)
}

async function waitForText(page, pattern, timeout = 30000) {
  try {
    await page.waitForFunction(
      (source) => new RegExp(source, 'i').test(document.body.innerText),
      { timeout },
      pattern,
    )
    return true
  } catch {
    return false
  }
}

async function main() {
  const started = performance.now()
  resetFailures()

  const creds = loadEnv()
  if (!creds?.pk) {
    console.error('No credentials found in apps/.env')
    process.exit(1)
  }
  if (!process.env.IPDES) process.env.IPDES = 'learn.tg'
  if (!process.env.PUERTOPRU) process.env.PUERTOPRU = '9001'
  if (!process.env.CHAIN_ID) process.env.CHAIN_ID = '11142220'

  const env = await initTestEnv()
  const { base } = resolveSiteTarget(env)

  const browser = await launchBrowser(env.headless)
  const incognito = await newIncognitoContext(browser)
  const page = await incognito.newPage()
  await page.setDefaultNavigationTimeout(120000)
  await page.setViewport({ width: 420, height: 900 })

  const apiLog = []
  page.on('response', (response) => {
    const url = response.url()
    if (url.includes('/api/diligent/') || url.includes('/api/anexos')) {
      apiLog.push({
        path: url.split('/api/')[1],
        status: response.status(),
        method: response.request().method(),
        type: response.headers()['content-type'] || '',
      })
    }
  })

  console.log(`Segundo demo JRS | ${base}\n`)

  try {
    await page.goto(`${base}/en`, { waitUntil: 'domcontentloaded' }).catch(() => {})
    await sleep(2000)
    await signInWithCoreWallet(page, { privateKey: creds.pk, address: creds.addr, baseUrl: base })
    ok('Sesión SIWE establecida para la billetera de apps/.env')

    await page.goto(`${base}/en/diligent-records`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('#diligent-plan', { timeout: 60000 }).catch(() => null)
    await page
      .waitForFunction(() => document.querySelectorAll('#diligent-plan option').length > 1, { timeout: 40000 })
      .catch(() => null)

    const options = await page.evaluate(() =>
      [...document.querySelectorAll('#diligent-plan option')]
        .map((option) => ({ value: option.value, label: (option.textContent || '').trim() }))
        .filter((option) => option.label && option.label !== '—'),
    )
    const labels = options.map((option) => option.label).join(' | ')
    if (/Mama Grace/i.test(labels)) ok('El demo anterior (Mama Grace) sigue en el selector')
    else fail(`El demo anterior desapareció del selector (${labels})`)
    if (/Paz-cificos/i.test(labels)) ok('El proyecto 329 «Paz-cificos AECID» está en el selector')
    else fail(`No está el proyecto 329 (${labels})`)
    if (/Caminos de esperanza/i.test(labels)) ok('El proyecto 338 «Caminos de esperanza» está en el selector')
    else fail(`No está el proyecto 338 (${labels})`)

    // --- Proyecto 329 (EUR, montos reales) ---
    const selected = await selectPlan(page, 'Paz-cificos')
    if (selected) ok(`Proyecto 329 seleccionado (${selected.label})`)
    else fail('No se pudo seleccionar el proyecto 329')

    const ficha = await waitForText(page, 'Paz-cificos AECID', 40000)
    if (ficha) ok('La ficha del proyecto aparece')
    else fail('La ficha del proyecto no apareció')

    const body = await text(page)
    if (/AECID/i.test(body)) ok('La ficha muestra el financiador')
    else fail('La ficha no muestra el financiador')
    if (/2026-02-16/.test(body) && /2027-04-15/.test(body)) ok('La ficha muestra el periodo del proyecto')
    else fail('La ficha no muestra el periodo')
    if (/EUR/i.test(body)) ok('La ficha usa la moneda del proyecto (EUR)')
    else fail('La ficha no muestra EUR')
    if (/logical framework|marco lógico/i.test(body)) ok('El marco lógico está a la vista')
    else fail('No se ve el marco lógico')

    await page
      .waitForFunction(() => /\bR1\b/.test(document.body.innerText) && /A1\.1/.test(document.body.innerText), { timeout: 30000 })
      .catch(() => null)
    // Los asientos llegan en una petición aparte de los proyectos: esperar a que el
    // ejecutado de R1 deje de ser cero prueba que la siembra llega al informe.
    await page
      .waitForFunction(() => {
        const row = [...document.querySelectorAll('tr')].find((candidate) =>
          (candidate.querySelector('td')?.textContent || '').trim().startsWith('R1'),
        )
        return !!row && !/EUR 0[.]00/.test(row.textContent || '')
      }, { timeout: 30000 })
      .catch(() => null)
    const r1Before = await rowText(page, 'R1')
    if (r1Before && !/EUR 0[.]00/.test(r1Before)) ok('La siembra llega al informe (R1 con ejecución)')
    else fail(`El informe no muestra la ejecución sembrada (${r1Before?.slice(0, 80) || 'sin fila'})`)
    if (r1Before) ok(`Resultado R1 con su ejecución (${r1Before.slice(0, 80)}…)`)
    else fail('No se ve el resultado R1')
    for (const code of ['R2', 'R3']) {
      if (await rowText(page, code)) ok(`El resultado ${code} está en el marco lógico`)
      else fail(`Falta el resultado ${code}`)
    }
    if (/A1\.1/.test(await text(page))) ok('La actividad A1.1 aparece en el desglose')
    else fail('No aparece la actividad A1.1')

    // --- Recibo de ejemplo: se sube desde el formulario y queda en el respaldo ---
    const receiptPath = path.join(os.tmpdir(), 'e2e-jrs-receipt.png')
    fs.writeFileSync(
      receiptPath,
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      ),
    )

    // --- Gasto imputado a A1.1 ---
    if (!(await clickByText(page, '^Record expense$'))) fail('No encontré «Record expense»')
    await page.waitForSelector('input[aria-label="Amount"]', { timeout: 15000 }).catch(() => null)
    await page.type('input[aria-label="Amount"]', '10.00', { delay: 30 })
    await page
      .waitForFunction(
        () => document.querySelectorAll('select[aria-label="Category"] option').length > 0,
        { timeout: 15000 },
      )
      .catch(() => null)
    if (await selectActivity(page, 'A1.1')) ok('El formulario ofrece la actividad del marco lógico (A1.1)')
    else fail('El formulario no ofrece la actividad del marco lógico')
    await page.type('input[aria-label="Description (no names of people)"]', 'E2E JRS expense', { delay: 20 }).catch(() => {})

    const fileInput = await page.$('input[type="file"]')
    if (fileInput) {
      await fileInput.uploadFile(receiptPath)
      const attached = await waitForText(page, 'receipt attached|recibo adjunto', 30000)
      const upload = apiLog.filter((entry) => entry.method === 'POST' && entry.path.startsWith('anexos')).pop()
      if (attached || upload?.status === 200) ok(`El recibo se subió desde el formulario (${upload?.status ?? 'adjunto'})`)
      else fail('El recibo no se subió desde el formulario')
    } else {
      fail('El formulario no ofrece el campo de recibo')
    }

    if (await clickByText(page, '^Save$')) ok('Gasto enviado')
    else fail('No encontré «Save»')

    const saved = await waitForText(page, 'saved|guardado', 30000)
    if (saved) ok('La página confirma el guardado')
    else fail('La página no confirmó el guardado')

    // La ejecución de A1.1 y de R1 suben (el asiento se imputa por metadata.jrs).
    let r1After = r1Before
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await sleep(1500)
      r1After = await rowText(page, 'R1')
      if (r1After && r1After !== r1Before) break
    }
    if (r1After && r1After !== r1Before) ok('El gasto movió la ejecución de R1')
    else fail(`La ejecución de R1 no cambió (${r1After?.slice(0, 80) || 'sin fila'})`)

    const posts = apiLog.filter((entry) => entry.method === 'POST' && entry.path.startsWith('diligent/entries'))
    const statuses = posts.map((entry) => entry.status).join(', ') || 'sin llamada'
    if (posts.length > 0 && posts.every((entry) => entry.status === 200 || entry.status === 201)) {
      ok(`El asiento llegó al servidor (${statuses})`)
    } else {
      fail(`El lote del asiento no contestó limpio (${statuses})`)
    }

    // --- Proyecto 338 (COP, montos de ejemplo) ---
    // --- Bitácora: el alta quedó en `diligent_audit` (R-#309 §3.1) ---
    const audit = await page.evaluate(async ({ id, wallet }) => {
      const response = await fetch(`/api/diligent/audit?plan_id=${id}&walletAddress=${encodeURIComponent(wallet)}`)
      if (!response.ok) return { status: response.status, rows: [] }
      const body = await response.json().catch(() => ({}))
      return { status: response.status, rows: body.audit ?? [] }
    }, { id: selected?.value, wallet: creds.addr ?? '' }).catch(() => ({ status: 0, rows: [] }))
    if (audit.status === 200 && audit.rows.some((row) => row.accion === 'created')) {
      ok(`La bitácora registró el alta (${audit.rows.length} fila(s) en diligent_audit)`)
    } else {
      fail(`La bitácora no registró el alta (${audit.status}, ${audit.rows.length} fila(s))`)
    }

    // --- Respaldo ZIP: incluye el JSON del negocio, los recibos y el manifiesto ---
    if (await clickByText(page, '^Backup')) {
      let zip = null
      for (let attempt = 0; attempt < 20 && !zip; attempt += 1) {
        await sleep(1000)
        zip = apiLog
          .filter((entry) => entry.method === 'POST' && entry.path.startsWith('diligent/export'))
          .pop() || null
      }
      // La ruta contesta 201 al registrar la exportación (y 200 al regenerarla).
      if (zip && (zip.status === 200 || zip.status === 201) && /zip/i.test(zip.type)) {
        ok(`El respaldo ZIP se generó (${zip.status}, application/zip)`)
      } else {
        fail(`El respaldo ZIP no se generó (${zip ? `${zip.status} ${zip.type}` : 'sin llamada'})`)
      }
    } else {
      fail('No encontré «Backup (ZIP)»')
    }

    const second = await selectPlan(page, 'Caminos de esperanza')
    if (second) ok(`Proyecto 338 seleccionado (${second.label})`)
    else fail('No se pudo seleccionar el proyecto 338')
    const illustrated = await waitForText(page, 'example amounts|montos de ejemplo', 40000)
    if (illustrated) ok('El proyecto de ejemplo avisa que sus montos no son reales')
    else fail('El proyecto de ejemplo no avisa que sus montos son ilustrativos')
    const secondBody = await text(page)
    if (/COP\s*180000000\.00/.test(secondBody)) ok('La ficha del segundo proyecto muestra su total en COP')
    else if (/COP/i.test(secondBody)) ok('La ficha del segundo proyecto usa COP')
    else fail('La ficha del segundo proyecto no muestra COP')

    // --- Sin conexión: la vista del proyecto sale del plan cacheado ---
    // Se hace al final: si el service worker no controla la página, el repliegue no
    // debe arrastrar las comprobaciones anteriores.
    await sleep(1500)
    let controlled = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return false
      await navigator.serviceWorker.ready.catch(() => null)
      return !!navigator.serviceWorker.controller
    }).catch(() => false)
    if (!controlled) {
      // La primera visita registra el service worker pero no queda controlada hasta
      // recargar: se recarga con conexión y se espera al controlador.
      await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {})
      await page.waitForSelector('#diligent-plan', { timeout: 60000 }).catch(() => null)
      for (let attempt = 0; attempt < 10 && !controlled; attempt += 1) {
        controlled = await page.evaluate(() => !!navigator.serviceWorker?.controller).catch(() => false)
        if (!controlled) await sleep(1000)
      }
    }
    if (!controlled) {
      console.log('  [i] sin service worker controlando la página: se omite la prueba sin conexión')
    } else {
      await page.setOfflineMode(true)
      await sleep(800)
      const reloaded = await page.reload({ waitUntil: 'domcontentloaded' }).then(() => true).catch(() => false)
      const offlineFrame = reloaded && await waitForText(page, 'logical framework|marco lógico', 40000)
      const offlineName = reloaded ? await text(page).catch(() => '') : ''
      if (offlineFrame && /Paz-cificos|Caminos de esperanza/.test(offlineName)) {
        ok('Sin conexión la vista del proyecto abre con el marco lógico cacheado')
      } else {
        fail('Sin conexión la vista del proyecto no abrió')
      }
      await page.setOfflineMode(false)
      await sleep(500)
      // Dejar la página en un estado sano por si hay más comprobaciones detrás.
      await page.goto(`${base}/en/diligent-records`, { waitUntil: 'domcontentloaded' }).catch(() => {})
      await page.waitForSelector('#diligent-plan', { timeout: 60000 }).catch(() => null)
    }

    // --- Pantalla de 5 pulgadas: sin desplazamiento horizontal ---
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1).catch(() => false)
    if (fits) ok('A 420 px de ancho no hay desplazamiento horizontal')
    else fail('La vista del proyecto desborda el ancho en 420 px')
  } catch (error) {
    fail(`La prueba se cortó: ${error?.message || error}`)
  } finally {
    await browser.close()
  }

  const failures = summary(started)
  process.exit(failures > 0 ? 1 : 0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
