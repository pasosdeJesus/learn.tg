#!/usr/bin/env node
// E2E: vínculo EOA ↔ PQ de la billetera in-app y conexión PQ-first con cambio a EOA
// (R-#327, m REQ/93 §3.4.1).
//
// 1. Crea la billetera in-app (24 palabras) en la cabecera; la sesión queda con la
//    EOA y la PQ derivada del mismo seed se vincula a la misma cuenta.
// 2. Al desconectar y volver a "Conectar Billetera", el modal ofrece entrar con PQ
//    (por omisión) o con la EOA; la sesión arranca por PQ.
// 3. Desde la cabecera se puede cambiar la sesión PQ a la EOA.
// 4. Al desconectar de nuevo, "Usar billetera EOA" en el modal entra con la EOA.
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
    const selector = await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]')
      if (!dialog) return null
      if (dialog.querySelector('[data-testid="wallet-sign-in-eoa"]')) return 'pq-choice'
      if (dialog.querySelector('[data-testid="wallet-open-dialog"]')) return 'in-app'
      return null
    }).catch(() => null)
    if (selector) return selector
  }
  return null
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

  console.log(`Billetera in-app PQ ↔ EOA | ${base}\n`)

  // 1. Crear la billetera in-app (24 palabras) y confirmar el respaldo.
  await page.goto(`${base}/en`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="wallet-selector"]', { timeout: 90000 })
  await sleep(2500)
  const kind = await openConnectModal(page)
  if (kind !== 'in-app') {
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
  if (words === 24) ok('Billetera creada con frase de 24 palabras')
  else fail(`La frase tuvo ${words} palabras (se esperaban 24)`)
  await completeBackupVerification(page)

  const afterCreate = await waitForSession(page, null, 30000)
  if (!afterCreate?.address) {
    const diag = await page.evaluate(() => {
      const dialog = document.querySelector('[data-testid="wallet-dialog"]')
      return {
        dialog: dialog ? (dialog.innerText || '').replace(/\s+/g, ' ').slice(0, 400) : null,
        error: document.querySelector('[data-testid="wallet-dialog-error"]')?.textContent || null,
        verifyError: document.querySelector('[data-testid="wallet-verify-error"]')?.textContent || null,
        url: location.href,
      }
    }).catch((e) => ({ evalError: String(e) }))
    console.error('  [diag] estado tras el respaldo:', JSON.stringify(diag))
    fail('La creación no dejó sesión NextAuth')
    await browser.close()
    process.exit(1)
  }
  const eoa = afterCreate.address.toLowerCase()
  ok(`Sesión inicial con la EOA: ${short(eoa)}`)

  const wallets = await page.evaluate(async (addr) => {
    const res = await fetch(`/api/wallet?walletAddress=${encodeURIComponent(addr)}`)
    return res.ok ? res.json() : null
  }, eoa)
  const eoaRow = (wallets?.wallets ?? []).find((w) => w.billetera.toLowerCase() === eoa)
  const pqRow = (wallets?.wallets ?? []).find((w) => w.tipo === 'pq')
  if (eoaRow && pqRow?.clave_pq && pqAccountAddress(pqRow.clave_pq).toLowerCase() === pqRow.billetera.toLowerCase()) {
    ok(`PQ vinculada a la misma cuenta: ${short(pqRow.billetera)}`)
  } else {
    fail(`No quedó la PQ vinculada a la cuenta: ${JSON.stringify(wallets?.wallets ?? wallets).slice(0, 300)}`)
  }
  const pq = pqRow?.billetera?.toLowerCase()
  if (pq && !/^PQ-/.test((await page.$eval('[data-testid="wallet-open-dialog"]', (el) => el.textContent || '')).trim())) {
    ok('La sesión inicial se muestra como EOA (sin prefijo PQ-)')
  } else {
    fail('La sesión inicial se marcó como PQ antes de reconectar')
  }

  // 2. Desconectar y reconectar: el modal ofrece PQ (por omisión) o EOA.
  if (!(await disconnect(page))) {
    fail('No se pudo desconectar la billetera')
    await browser.close()
    process.exit(1)
  }
  if ((await openConnectModal(page)) !== 'pq-choice') {
    fail('Al reconectar no se ofreció la elección PQ / EOA')
    await browser.close()
    process.exit(1)
  }
  ok('Al reconectar se ofrecen PQ (primaria) y EOA')
  if (!(await openInAppDialog(page))) {
    fail('No se abrió el diálogo tras elegir PQ')
    await browser.close()
    process.exit(1)
  }
  await unlockWithPassword(page)
  const pqSession = await waitForSession(page, (s) => s.address.toLowerCase() === pq)
  if (pqSession?.address?.toLowerCase() === pq) {
    ok(`La sesión arrancó por la PQ: ${short(pq)}`)
  } else {
    fail(`La reconexión no abrió sesión PQ (sesión=${JSON.stringify(pqSession)})`)
  }
  const pill = ((await page.$eval('[data-testid="wallet-open-dialog"]', (el) => el.textContent || '')).trim())
  if (/^PQ-/.test(pill)) ok(`La cabecera marca la sesión PQ: ${pill}`)
  else fail(`La cabecera no marcó la sesión PQ: "${pill}"`)

  // 3. Con la billetera aún desbloqueada, cambiar a la EOA desde la cabecera.
  if (await exists(page, '[data-testid="wallet-switch-eoa"]')) {
    await page.click('[data-testid="wallet-switch-eoa"]')
    const eoaSession = await waitForSession(page, (s) => s.address.toLowerCase() === eoa)
    if (eoaSession?.address?.toLowerCase() === eoa) ok('El cambio a EOA reemplazó la sesión')
    else fail(`El cambio a EOA no abrió la sesión EOA (${JSON.stringify(eoaSession)})`)
  } else {
    fail('La cabecera no ofreció cambiar de la sesión PQ a la EOA')
  }

  // 4. Desconectar y entrar con la EOA desde el modal.
  if (!(await disconnect(page))) {
    fail('No se pudo desconectar tras cambiar a EOA')
  } else if ((await openConnectModal(page)) !== 'pq-choice') {
    fail('El modal no ofreció de nuevo la elección PQ / EOA')
  } else if (!(await openInAppDialog(page, '[data-testid="wallet-sign-in-eoa"]'))) {
    fail('No se abrió el diálogo tras elegir EOA')
  } else {
    await unlockWithPassword(page)
    const eoaAgain = await waitForSession(page, (s) => s.address.toLowerCase() === eoa)
    if (eoaAgain?.address?.toLowerCase() === eoa) ok('"Usar billetera EOA" entró con la EOA')
    else fail(`"Usar billetera EOA" no entró con la EOA (${JSON.stringify(eoaAgain)})`)
  }

  const failures = summary(t0)
  await browser.close()
  process.exit(failures > 0 ? 1 : 0)
}

main().catch((error) => { console.error(error); process.exit(1) })
