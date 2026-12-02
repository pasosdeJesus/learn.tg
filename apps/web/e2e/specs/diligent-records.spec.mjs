#!/usr/bin/env node
// E2E de Diligent Records (R-#258): la ruta abre con la billetera de `apps/.env`,
// lista el proyecto sembrado, registra un ingreso, registra un gasto **sin
// conexión**, vuelve a online y comprueba que se envió. También comprueba que los
// botones de exportación y de recibo están.
//
// Se entra sin tocar la UI de la billetera (`signInWithCoreWallet` firma el SIWE
// en Node y deja la cookie); después se comprueba que la cabecera de la ruta
// ofrece `WalletSelector` (R-#307 D1).
//
// Run: CHROME_PATH=/usr/local/bin/chrome make test-e2e-spec SPEC=diligent-records

import * as fs from 'fs'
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

async function text(page) {
  return page.evaluate(() => document.body.innerText)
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
  console.log(`Diligent Records | ${base}`)
  console.log(`Billetera: ${creds.addr}\n`)

  const browser = await launchBrowser(env.headless)
  const incognito = await newIncognitoContext(browser)
  const page = await incognito.newPage()
  await page.setDefaultNavigationTimeout(120000)
  await page.setViewport({ width: 420, height: 900 })

  const apiLog = []
  page.on('response', (response) => {
    const url = response.url()
    if (url.includes('/api/diligent/') || url.includes('/api/anexos')) {
      apiLog.push({ path: url.split('/api/')[1], status: response.status(), method: response.request().method() })
    }
  })

  try {
    await page.goto(`${base}/en`, { waitUntil: 'domcontentloaded' }).catch(() => {})
    await sleep(2000)
    await signInWithCoreWallet(page, { privateKey: creds.pk, address: creds.addr, baseUrl: base })
    ok('Sesión SIWE establecida para la billetera de apps/.env')

    await page.goto(`${base}/en/diligent-records`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('#diligent-plan', { timeout: 60000 }).catch(() => null)
    if (!(await page.$('#diligent-plan'))) {
      fail('La ruta /en/diligent-records no mostró el selector de proyecto')
      throw new Error('page did not render')
    }
    ok('La ruta de Diligent Records abre')

    // R-#307 F1/F2: la cabecera de la ruta usa `WalletSelector` (billetera in-app +
    // externa) y la dirección abre el diálogo, como en learn.tg.
    const walletEntry = (await page.$('[data-testid="wallet-open-dialog"]'))
      || (await page.$('[data-testid="connect-wallet"]'))
    if (walletEntry) ok('La cabecera ofrece la entrada de billetera compartida (WalletSelector)')
    else fail('La cabecera de la ruta no ofrece WalletSelector')

    const pill = await page.$('[data-testid="wallet-open-dialog"]')
    if (pill) {
      await pill.click().catch(() => {})
      const opened = await page
        .waitForSelector('[data-testid="wallet-panel"], [data-testid="wallet-dialog"], [role="dialog"]', { timeout: 15000 })
        .catch(() => null)
      if (opened) ok('Pulsar la dirección abre la billetera (panel o diálogo)')
      else fail('Pulsar la dirección no abrió nada')
      await page.keyboard.press('Escape').catch(() => {})
      await sleep(800)
    } else {
      fail('Con sesión, la cabecera no muestra la píldora que abre la billetera')
    }

    await sleep(4000)
    // En esta VM el servidor local compila las rutas en varios segundos: se espera a
    // que el selector se llene en vez de leerlo en un instante fijo.
    await page.waitForFunction(
      () => [...document.querySelectorAll('#diligent-plan option')]
        .some((option) => (option.textContent || '').trim() && (option.textContent || '').trim() !== '—'),
      { timeout: 30000 },
    ).catch(() => null)
    const options = await page.evaluate(() =>
      [...document.querySelectorAll('#diligent-plan option')]
        .map((option) => option.textContent?.trim())
        .filter((label) => label && label !== '—'),
    )
    const plansCall = apiLog.filter((entry) => entry.path.startsWith('diligent/plans')).pop()
    if (options.length === 0) {
      fail(`El selector de proyectos está vacío (GET diligent/plans → ${plansCall?.status ?? 'sin llamada'})`)
    } else {
      ok(`Selector de proyectos con ${options.length} proyecto(s): ${options.join(', ')}`)
    }

    const first = await text(page)
    if (/summary/i.test(first) && /result/i.test(first)) ok('El resumen por moneda está a la vista')
    else fail('No se ve el resumen por moneda')

    // Comparación literal: los paréntesis de «Backup (ZIP)» no son un grupo de regex.
    for (const label of ['Export CSV', 'Export JSON', 'Backup (ZIP)']) {
      if (first.toLowerCase().includes(label.toLowerCase())) ok(`Botón de exportación: ${label}`)
      else fail(`Falta el botón de exportación: ${label}`)
    }
    if (/attach receipt/i.test(first)) ok('El formulario ofrece adjuntar recibo')
    else fail('El formulario no ofrece adjuntar recibo')

    // Registrar un ingreso
    if (!(await clickByText(page, '^Record income$'))) fail('No encontré «Record income»')
    await page.waitForSelector('input[aria-label="Amount"]', { timeout: 10000 }).catch(() => null)
    await page.type('input[aria-label="Amount"]', '12.34', { delay: 30 })
    await page.waitForFunction(
      () => document.querySelectorAll('select[aria-label="Category"] option').length > 0,
      { timeout: 15000 },
    ).catch(() => null)
    const categories = await page.evaluate(() =>
      [...document.querySelectorAll('select[aria-label="Category"] option')].map((option) => option.textContent?.trim()),
    )
    if (categories.length === 0) fail('La categoría de ingreso no tiene cuentas')
    await page.type('input[aria-label="Description (no names of people)"]', 'E2E income', { delay: 20 }).catch(() => {})
    if (await clickByText(page, '^Save$')) {
      const saved = await page
        .waitForFunction(() => /saved|guardado/i.test(document.body.innerText), { timeout: 20000 })
        .catch(() => null)
      if (saved) ok('Ingreso registrado (la página confirma el guardado)')
      else fail('El ingreso no confirmó el guardado')
    } else {
      fail('No encontré el botón «Save»')
    }

    await sleep(3000)
    const afterIncome = await text(page)
    if (afterIncome.includes('12.34')) ok('El ingreso aparece en los asientos recientes')
    else fail('El ingreso no aparece en la lista')

    // Gasto sin conexión
    await page.setOfflineMode(true)
    await sleep(500)
    if (!(await clickByText(page, '^Record expense$'))) fail('No encontré «Record expense»')
    await page.waitForSelector('input[aria-label="Amount"]', { timeout: 10000 }).catch(() => null)
    await page.type('input[aria-label="Amount"]', '4.50', { delay: 30 })
    await page.type('input[aria-label="Description (no names of people)"]', 'E2E offline expense', { delay: 20 }).catch(() => {})
    if (await clickByText(page, '^Save$')) {
      const offline = await page
        .waitForFunction(() => /on this device|en este dispositivo/i.test(document.body.innerText), { timeout: 20000 })
        .catch(() => null)
      if (offline) ok('Sin conexión: el gasto se guarda en el dispositivo')
      else fail('Sin conexión el gasto no confirmó el guardado local')
    } else {
      fail('No encontré el botón «Save» sin conexión')
    }

    await page.setOfflineMode(false)
    await sleep(6000)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForSelector('#diligent-plan', { timeout: 60000 }).catch(() => null)
    await sleep(4000)
    const afterReconnect = await text(page)
    if (afterReconnect.includes('4.50')) ok('Al reconectar el gasto quedó registrado')
    else fail('El gasto sin conexión no apareció tras reconectar')
    // R-#307 F8: sólo los POST del lote; los GET de `diligent/entries` también
    // empiezan por esa ruta y su 200 no dice nada del envío.
    const postBatch = () => apiLog.filter((entry) => entry.method === 'POST' && entry.path.startsWith('diligent/entries'))
    for (let attempt = 0; attempt < 30 && postBatch().length === 0; attempt += 1) await sleep(1000)
    const sent = postBatch()
    const statuses = sent.map((entry) => entry.status).join(', ')
    if (sent.length > 0 && sent.every((entry) => entry.status === 200 || entry.status === 201)) {
      ok(`El lote se envió al reconectar (${statuses})`)
    } else {
      fail(`El lote no se envió limpio (${statuses || 'sin llamada'})`)
    }
  } catch (error) {
    if (!String(error?.message || '').includes('page did not render')) {
      fail(`La prueba se cortó: ${error?.message || error}`)
    }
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
