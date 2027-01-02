#!/usr/bin/env node
// E2E: desbloqueo con huella/Face ID de la identidad PQ experimental (R-#327, m REQ/97 §6)
//
// Usa un authenticator virtual de Chrome por CDP con PRF (como un teléfono con
// Face ID/huella) para comprobar que, tras Connect Wallet → PQ, el gesto descifra
// la semilla PQ sellada y abre sesión PQ sin pedir la contraseña.
//
// 1. Crea la billetera EOA con protección por huella y la vincula a la sesión.
// 2. Crea la identidad PQ opt-in (quiz de 24 palabras + contraseña para el respaldo
//    cifrado); al tener huella activada, la semilla PQ queda sellada con el PRF.
// 3. Desconecta y elige PQ en el modal: el gesto abre sesión PQ directamente.
//
//   CHROME_PATH=/usr/local/bin/chrome IPDES=learn.tg PUERTOPRU=9001 \
//   CHAIN_ID=11142220 make test-e2e-spec SPEC=in-app-wallet-pq-biometric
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

  // Authenticator virtual con PRF: en un teléfono es Face ID / huella.
  const cdp = await page.createCDPSession()
  await cdp.send('WebAuthn.enable')
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      ctap2Version: 'ctap2_1',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
      hasPrf: true,
    },
  }).catch((e) => {
    fail(`El Chrome de este entorno no soporta authenticator virtual con PRF: ${String(e).slice(0, 120)}`)
    return { authenticatorId: null }
  })

  console.log(`PQ con huella/Face ID | ${base}\n`)

  // 1. Crear la billetera con protección por huella y firmar la sesión EOA.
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
  await chooseWalletProtection(page, { gesture: true })
  await page.waitForSelector('[data-testid="wallet-recovery-words"]', { timeout: 60000 })
  const words = await page.$$eval('[data-testid="wallet-recovery-words"] li', (items) => items.length)
  if (words === 12) ok('Billetera EOA creada con 12 palabras y protección por huella')
  else fail(`La frase EOA tuvo ${words} palabras (se esperaban 12)`)
  await completeBackupVerification(page)

  const afterCreate = await waitForSession(page, null, 30000)
  if (!afterCreate?.address) {
    fail('La creación no dejó sesión NextAuth')
    await browser.close()
    process.exit(1)
  }
  const eoa = afterCreate.address.toLowerCase()
  ok(`Sesión EOA con huella activa: ${short(eoa)}`)

  const readWallets = () => page.evaluate(async (addr) => {
    const res = await fetch(`/api/wallet?walletAddress=${encodeURIComponent(addr)}`)
    return res.ok ? res.json() : null
  }, eoa)

  // 2. Abrir Cuentas y crear la identidad PQ (con quiz); al tener huella activa,
  //    la semilla PQ también queda sellada con el PRF.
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
    await sleep(1500)
    if (await exists(page, '[data-testid="wallet-password"]')) {
      await page.type('[data-testid="wallet-password"]', password)
      await page.click('[data-testid="wallet-unlock"]')
    }
  } else if (await exists(page, '[data-testid="wallet-pq-manage"]')) {
    await page.click('[data-testid="wallet-pq-manage"]')
    await page.waitForSelector('[data-testid="wallet-dialog"]', { timeout: 30000 })
  } else {
    fail('No se encontró el acceso a la identidad PQ experimental')
  }
  await page.waitForSelector('[data-testid="wallet-pq-create"]', { timeout: 60000 })
  // Asegura que la huella esté activada antes de crear la PQ (si la creación no la
  // registró, se activa aquí con la contraseña en el paso ya desbloqueado).
  if (await exists(page, '[data-testid="wallet-enable-biometric"]')) {
    await page.type('[data-testid="wallet-biometric-password"]', password)
    await page.click('[data-testid="wallet-enable-biometric"]')
    await page.waitForSelector('[data-testid="wallet-biometric-status"]', { timeout: 60000 })
    ok('Huella/Face ID activada antes de crear la PQ')
  } else if (await exists(page, '[data-testid="wallet-biometric-status"]')) {
    ok('Huella/Face ID activa en la billetera')
  }
  await page.click('[data-testid="wallet-pq-create"]')
  await page.type('[data-testid="wallet-pq-password"]', password)
  await page.type('[data-testid="wallet-pq-password-confirm"]', password)
  await page.click('[data-testid="wallet-pq-generate"]')
  await page.waitForSelector('[data-testid="wallet-recovery-words"]', { timeout: 60000 })
  const pqWords = await page.$$eval('[data-testid="wallet-recovery-words"] li', (items) => items.length)
  if (pqWords === 24) ok('Identidad PQ con su frase propia de 24 palabras')
  else fail(`La frase PQ tuvo ${pqWords} palabras (se esperaban 24)`)
  await completeBackupVerification(page)
  await page.waitForSelector('[data-testid="wallet-pq-notice"]', { timeout: 60000 })
  ok('Identidad PQ creada y vinculada tras el quiz de 3 palabras')

  const pqBiometric = await page.evaluate((addr) => {
    const raw = localStorage.getItem(`learn.tg.wallet.pqBiometric:${addr}`)
    return raw ? JSON.parse(raw) : null
  }, eoa)
  if (pqBiometric?.v === 1 && pqBiometric?.address && pqBiometric?.credentialId) {
    ok('La semilla PQ quedó sellada con el PRF de la huella')
  } else {
    fail(`No se guardó el sello PRF de la PQ: ${JSON.stringify(pqBiometric)}`)
  }
  const afterLink = await readWallets()
  const pqRow = (afterLink?.wallets ?? []).find((w) => w.tipo === 'pq')
  if (pqRow?.clave_pq && pqAccountAddress(pqRow.clave_pq).toLowerCase() === pqRow.billetera.toLowerCase()) {
    ok(`PQ vinculada a la misma cuenta: PQ-${short(pqRow.billetera)}`)
  } else {
    fail(`No quedó la PQ vinculada a la cuenta: ${JSON.stringify(afterLink?.wallets ?? afterLink).slice(0, 300)}`)
  }
  const pq = pqRow?.billetera?.toLowerCase()

  // Cerrar diálogo y panel.
  await page.keyboard.press('Escape').catch(() => {})
  await sleep(600)
  await page.keyboard.press('Escape').catch(() => {})
  await sleep(600)

  // 3. Desconectar y elegir PQ: el gesto (authenticator virtual) descifra la
  //    semilla PQ y abre sesión PQ sin escribir la contraseña.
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
  if (!(await openInAppDialog(page, '[data-testid="wallet-sign-in-pq"]'))) {
    fail('No se abrió el diálogo tras elegir PQ')
    await browser.close()
    process.exit(1)
  }
  const passwordFieldShown = await exists(page, '[data-testid="wallet-password"]')
  const pqSession = await waitForSession(page, (s) => s.address.toLowerCase() === pq, 90000)
  if (pqSession?.address?.toLowerCase() === pq) {
    ok(`La sesión PQ se abrió con el gesto de huella/Face ID: PQ-${short(pq)}`)
  } else {
    fail(`El gesto no abrió la sesión PQ (sesión=${JSON.stringify(pqSession)}, passwordField=${passwordFieldShown})`)
  }
  const pill = ((await page.$eval('[data-testid="wallet-open-dialog"]', (el) => el.textContent || '')).trim())
  if (/^PQ-/.test(pill)) ok(`La cabecera marca la sesión PQ: ${pill}`)
  else fail(`La cabecera no marcó la sesión PQ: "${pill}"`)

  if (authenticatorId) {
    await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId }).catch(() => {})
  }
  const failures = summary(t0)
  await browser.close()
  process.exit(failures > 0 ? 1 : 0)
}

main().catch((error) => { console.error(error); process.exit(1) })
