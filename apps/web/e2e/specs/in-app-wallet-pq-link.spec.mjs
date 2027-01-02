#!/usr/bin/env node
// E2E: identidad PQ experimental (opt-in) de la billetera in-app (R-#327, m REQ/97)
//
// 1. Crea la billetera in-app EOA de 12 palabras; NO se crea ni vincula PQ.
// 2. Opt-in explícito: crea la identidad PQ con su propia semilla de 24 palabras,
//    muestra el respaldo, lo cifra y lo vincula a la cuenta EOA.
// 3. Al reconectar, el modal ofrece primero la EOA y, como opción secundaria
//    experimental, el ingreso PQ. La sesión PQ se marca con prefijo PQ-.
// 4. Desde la cabecera se puede cambiar la sesión PQ a la EOA.
// 5. Al desconectar de nuevo, la opción primaria del modal entra con la EOA.
//
//   CHROME_PATH=/usr/local/bin/chrome IPDES=learn.tg PUERTOPRU=9001 \
//   CHAIN_ID=11142220 make test-e2e-spec SPEC=in-app-wallet-pq-link
import {
  initTestEnv, launchBrowser, newIncognitoContext,
  resetFailures, fail, ok, summary, short,
} from '@pasosdejesus/m/e2e'
import { pqAccountAddress } from 'generated-pq-connect'
import { chooseWalletProtection, completeBackupVerification } from '../helpers/in-app-wallet.mjs'

const password = '12345678'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function exists(page, selector) {
  try {
    return !!(await page.$(selector))
  } catch {
    return false
  }
}

async function session(page) {
  return page.evaluate(async () => {
    const res = await fetch('/api/auth/session')
    return res.ok ? res.json() : null
  }).catch(() => null)
}

async function waitForSession(page, predicate, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await session(page)
    if (value?.address && (!predicate || predicate(value))) return value
    await sleep(1000)
  }
  return null
}

async function openConnectModal(page) {
  for (let i = 0; i < 30; i++) {
    const dialogOpen = await page
      .evaluate(() => !!document.querySelector('[role="dialog"]'))
      .catch(() => false)
    if (!dialogOpen) {
      await page.click('[data-testid="connect-wallet"]').catch(() => {})
    }
    await sleep(800)
    const found = await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]')
      if (!dialog) return false
      return !!(dialog.querySelector('[data-testid="wallet-open-dialog"]')
        || dialog.querySelector('[data-testid="wallet-sign-in-pq"]'))
    }).catch(() => false)
    if (found) return true
  }
  return false
}

async function openInAppDialog(page, selector = '[data-testid="wallet-open-dialog"]') {
  await page.click(`[role="dialog"] ${selector}`).catch(() => {})
  return page.waitForSelector('[data-testid="wallet-dialog"]', { timeout: 30000 }).catch(() => null)
}

async function disconnect(page) {
  await page.click('[data-testid="wallet-disconnect"]').catch(() => {})
  for (let i = 0; i < 30; i++) {
    await sleep(1000)
    if (await exists(page, '[data-testid="connect-wallet"]')) return true
  }
  return false
}

async function unlockWithPassword(page) {
  await page.waitForSelector('[data-testid="wallet-password"]', { timeout: 30000 })
  await page.type('[data-testid="wallet-password"]', password)
  await page.click('[data-testid="wallet-unlock"]')
}

async function main() {
  const t0 = performance.now()
  resetFailures()
  if (!process.env.IPDES) process.env.IPDES = 'learn.tg'
  if (!process.env.PUERTOPRU) process.env.PUERTOPRU = '9001'
  if (!process.env.CHAIN_ID) process.env.CHAIN_ID = '11142220'

  const env = await initTestEnv()
  const base = process.env.SITE_URL || env.base
  const browser = await launchBrowser(env.headless)
  const context = await newIncognitoContext(browser)
  const page = await context.newPage()
  await page.setDefaultNavigationTimeout(180000)
  page.on('pageerror', (error) => console.error('[pageerror]', error.message))
  page.on('console', (m) => { if (m.type() === 'error') console.error('[console]', m.text()) })
  page.on('response', (res) => {
    const url = res.url()
    if (url.includes('/api/auth/callback') || url.includes('/api/wallet')) {
      console.log(`  [net] ${res.status()} ${url.replace(base, '')}`)
    }
  })

  console.log(`Billetera in-app EOA 12 / PQ 24 opt-in | ${base}\n`)

  // 1. Crear la billetera in-app EOA (12 palabras) y confirmar el respaldo.
  await page.goto(`${base}/en`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="wallet-selector"]', { timeout: 90000 })
  await sleep(2500)
  if (!(await openConnectModal(page))) {
    console.log('[SKIP] el sitio no expone la elección de billetera in-app')
    await browser.close()
    process.exit(0)
  }
  if (!(await openInAppDialog(page))) {
    fail('No se abrió el diálogo de la billetera in-app')
    await browser.close()
    process.exit(1)
  }
  await page.waitForSelector('[data-testid="wallet-password-confirm"]', { timeout: 30000 })
  await page.type('[data-testid="wallet-password"]', password)
  await page.type('[data-testid="wallet-password-confirm"]', password)
  await page.click('[data-testid="wallet-create"]')
  await chooseWalletProtection(page, { gesture: false })
  await page.waitForSelector('[data-testid="wallet-recovery-words"]', { timeout: 60000 })
  const words = await page.$$eval('[data-testid="wallet-recovery-words"] li', (items) => items.length)
  if (words === 12) ok('Billetera EOA creada con frase de 12 palabras')
  else fail(`La frase EOA tuvo ${words} palabras (se esperaban 12)`)
  await completeBackupVerification(page)

  const afterCreate = await waitForSession(page, null, 30000)
  if (!afterCreate?.address) {
    fail('La creación no dejó sesión NextAuth')
    await browser.close()
    process.exit(1)
  }
  const eoa = afterCreate.address.toLowerCase()
  ok(`Sesión inicial con la EOA: ${short(eoa)}`)

  const readWallets = () => page.evaluate(async (addr) => {
    const res = await fetch(`/api/wallet?walletAddress=${encodeURIComponent(addr)}`)
    return res.ok ? res.json() : null
  }, eoa)

  const before = await readWallets()
  const initialPq = (before?.wallets ?? []).find((w) => w.tipo === 'pq')
  if ((before?.wallets ?? []).length === 1 && !initialPq) {
    ok('Al crear la EOA no se creó ni vinculó ninguna identidad PQ')
  } else {
    fail(`Debió haber sólo la billetera EOA: ${JSON.stringify(before?.wallets ?? before).slice(0, 300)}`)
  }
  const pill0 = ((await page.$eval('[data-testid="wallet-open-dialog"]', (el) => el.textContent || '')).trim())
  if (!/^PQ-/.test(pill0)) ok('La sesión EOA no lleva prefijo PQ-')
  else fail(`La sesión EOA se marcó como PQ: "${pill0}"`)

  // 2. Opt-in explícito: recargar (billetera bloqueada), abrir Cuentas y crear la PQ.
  // Se prueba en un viewport móvil estrecho (R-#327 scroll del modal).
  await page.setViewport({ width: 360, height: 640, isMobile: true, hasTouch: true })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="wallet-selector"]', { timeout: 90000 })
  await sleep(1500)
  await page.click('[data-testid="wallet-open-dialog"]').catch(() => {})
  await page.waitForSelector('[data-testid="wallet-panel"]', { timeout: 30000 })
  await page.click('[data-testid="wallet-panel-tab-accounts"]')
  await sleep(500)
  if (await exists(page, '[data-testid="wallet-unlock-from-panel"]')) {
    await page.click('[data-testid="wallet-unlock-from-panel"]')
    await page.waitForSelector('[data-testid="wallet-dialog"]', { timeout: 30000 })
    await unlockWithPassword(page)
  } else if (await exists(page, '[data-testid="wallet-pq-manage"]')) {
    await page.click('[data-testid="wallet-pq-manage"]')
    await page.waitForSelector('[data-testid="wallet-dialog"]', { timeout: 30000 })
  } else {
    fail('No se encontró el acceso a la identidad PQ experimental')
  }
  await page.waitForSelector('[data-testid="wallet-pq-warning"]', { timeout: 30000 })
  await page.click('[data-testid="wallet-pq-create"]')
  await page.type('[data-testid="wallet-pq-password"]', password)
  await page.type('[data-testid="wallet-pq-password-confirm"]', password)
  await page.click('[data-testid="wallet-pq-generate"]')
  await page.waitForSelector('[data-testid="wallet-recovery-words"]', { timeout: 60000 })
  const pqWords = await page.$$eval('[data-testid="wallet-recovery-words"] li', (items) => items.length)
  if (pqWords === 24) ok('Identidad PQ creada con su propia frase de 24 palabras')
  else fail(`La frase PQ tuvo ${pqWords} palabras (se esperaban 24)`)
  const mobileLayout = await page.evaluate(() => {
    const dialog = document.querySelector('[data-testid="wallet-dialog"]')
    const words = document.querySelector('[data-testid="wallet-recovery-words"]')
    const done = document.querySelector('[data-testid="wallet-words-done"]')
    if (!dialog || !words || !done) return null
    const dStyle = getComputedStyle(dialog)
    const wStyle = getComputedStyle(words)
    const dRect = dialog.getBoundingClientRect()
    const bRect = done.getBoundingClientRect()
    const result = {
      dialogOverflow: dStyle.overflowY,
      wordsOverflow: wStyle.overflowY,
      wordsScrollable: words.scrollHeight > words.clientHeight,
      doneVisible: bRect.top >= 0 && bRect.bottom <= window.innerHeight,
      dialogScrollable: dialog.scrollHeight > dialog.clientHeight && ['auto', 'scroll'].includes(dStyle.overflowY),
      dialogBottom: dRect.bottom,
      doneBottom: bRect.bottom,
      innerHeight: window.innerHeight,
    }
    if (!result.doneVisible) {
      dialog.scrollTop = dialog.scrollHeight
      const scrolled = done.getBoundingClientRect()
      result.doneVisibleAfterScroll = scrolled.top >= 0 && scrolled.bottom <= window.innerHeight
    }
    return result
  })
  if (mobileLayout?.wordsScrollable && ['auto', 'scroll'].includes(mobileLayout.wordsOverflow)) {
    ok(`En móvil el panel de 24 palabras tiene barra de desplazamiento (${mobileLayout.wordsOverflow})`)
  } else {
    fail(`El panel de palabras no desplaza en móvil: ${JSON.stringify(mobileLayout)}`)
  }
  if (mobileLayout?.doneVisible || mobileLayout?.doneVisibleAfterScroll) {
    ok('El botón para continuar es accesible en móvil')
  } else {
    fail(`El botón para continuar no es accesible en móvil: ${JSON.stringify(mobileLayout)}`)
  }
  await completeBackupVerification(page)
  ok('La identidad PQ pide el quiz de 3 palabras antes de vincularse')
  await page.waitForSelector('[data-testid="wallet-pq-notice"]', { timeout: 60000 })
  const notice = (await page.$eval('[data-testid="wallet-pq-notice"]', (el) => el.textContent || '')).trim()
  if (/PQ-0x[0-9a-fA-F]{40}/.test(notice)) ok(`Identidad PQ vinculada: ${notice}`)
  else fail(`Aviso de vínculo sin dirección PQ-: "${notice}"`)

  const afterLink = await readWallets()
  const pqRow = (afterLink?.wallets ?? []).find((w) => w.tipo === 'pq')
  if (pqRow?.clave_pq && pqAccountAddress(pqRow.clave_pq).toLowerCase() === pqRow.billetera.toLowerCase()) {
    ok(`PQ vinculada a la misma cuenta: PQ-${short(pqRow.billetera)}`)
  } else {
    fail(`No quedó la PQ vinculada a la cuenta: ${JSON.stringify(afterLink?.wallets ?? afterLink).slice(0, 300)}`)
  }
  const pq = pqRow?.billetera?.toLowerCase()
  const pill1 = ((await page.$eval('[data-testid="wallet-open-dialog"]', (el) => el.textContent || '')).trim())
  if (!/^PQ-/.test(pill1)) ok('Tras vincular, la sesión sigue siendo EOA (sin prefijo PQ-)')
  else fail('La sesión cambió a PQ sin que el usuario la eligiera')

  // Cerrar diálogo y panel.
  await page.keyboard.press('Escape').catch(() => {})
  await sleep(600)
  await page.keyboard.press('Escape').catch(() => {})
  await sleep(600)

  // 3. Desconectar y reconectar eligiendo explícitamente la PQ (opción secundaria).
  if (!(await disconnect(page))) {
    fail('No se pudo desconectar la billetera')
    await browser.close()
    process.exit(1)
  }
  if (!(await openConnectModal(page))) {
    fail('Al reconectar no se abrió el modal de conexión')
    await browser.close()
    process.exit(1)
  }
  if (!(await exists(page, '[role="dialog"] [data-testid="wallet-sign-in-pq"]'))) {
    fail('El modal no ofreció la opción PQ experimental')
    await browser.close()
    process.exit(1)
  }
  const modalHint = await page.$eval('[role="dialog"] [data-testid="wallet-pq-choice"]', (el) => el.textContent || '')
  if (/experimental/i.test(modalHint) && /no funds|no tiene fondos|authentication only|sólo para autenticación/i.test(modalHint)) {
    ok('La opción PQ se presenta como experimental, sólo autenticación y sin fondos')
  } else {
    fail(`Falta el aviso experimental en el modal: "${modalHint.slice(0, 160)}"`)
  }
  if (!(await openInAppDialog(page, '[data-testid="wallet-sign-in-pq"]'))) {
    fail('No se abrió el diálogo tras elegir PQ')
    await browser.close()
    process.exit(1)
  }
  await unlockWithPassword(page)
  const pqSession = await waitForSession(page, (s) => s.address.toLowerCase() === pq)
  if (pqSession?.address?.toLowerCase() === pq) {
    ok(`La sesión arrancó por la PQ elegida explícitamente: PQ-${short(pq)}`)
  } else {
    fail(`La reconexión no abrió sesión PQ (sesión=${JSON.stringify(pqSession)})`)
  }
  const pill = ((await page.$eval('[data-testid="wallet-open-dialog"]', (el) => el.textContent || '')).trim())
  if (/^PQ-/.test(pill)) ok(`La cabecera marca la sesión PQ: ${pill}`)
  else fail(`La cabecera no marcó la sesión PQ: "${pill}"`)

  // 4. Cambiar a la EOA desde la cabecera.
  if (await exists(page, '[data-testid="wallet-switch-eoa"]')) {
    await page.click('[data-testid="wallet-switch-eoa"]')
    await sleep(1200)
    if (await exists(page, '[data-testid="wallet-dialog"]') && await exists(page, '[data-testid="wallet-password"]')) {
      await unlockWithPassword(page)
    }
    const eoaSession = await waitForSession(page, (s) => s.address.toLowerCase() === eoa)
    if (eoaSession?.address?.toLowerCase() === eoa) ok('El cambio a EOA reemplazó la sesión')
    else fail(`El cambio a EOA no abrió la sesión EOA (${JSON.stringify(eoaSession)})`)
  } else {
    fail('La cabecera no ofreció cambiar de la sesión PQ a la EOA')
  }

  // 5. Desconectar y entrar con la EOA desde la opción primaria del modal.
  if (!(await disconnect(page))) {
    fail('No se pudo desconectar tras cambiar a EOA')
  } else if (!(await openConnectModal(page))) {
    fail('El modal no se abrió de nuevo')
  } else if (!(await openInAppDialog(page, '[data-testid="wallet-open-dialog"]'))) {
    fail('No se abrió el diálogo tras elegir la EOA')
  } else {
    await unlockWithPassword(page)
    const eoaAgain = await waitForSession(page, (s) => s.address.toLowerCase() === eoa)
    if (eoaAgain?.address?.toLowerCase() === eoa) ok('La opción EOA del modal entró con la EOA')
    else fail(`La opción EOA no entró con la EOA (${JSON.stringify(eoaAgain)})`)
  }

  const failures = summary(t0)
  await browser.close()
  process.exit(failures > 0 ? 1 : 0)
}

main().catch((error) => { console.error(error); process.exit(1) })
