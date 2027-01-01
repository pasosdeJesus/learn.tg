#!/usr/bin/env node
// E2E: opt-in PQ identity on the wallet test page (m REQ/97, learn.tg R-#327).
//
// Creates the in-app EOA wallet (12 words), then explicitly creates the experimental
// PQ identity with its own 24-word seed, links it to the same account and signs in
// with the PQ address (`pqAccountAddress(pqPublicKey)`), shown with the PQ- prefix.
//
// Run: CHROME_PATH=/usr/local/bin/chrome make test-e2e-spec SPEC=in-app-wallet-pq
import * as fs from 'fs'
import * as path from 'path'
import {
  initTestEnv, launchBrowser, newPage,
  resetFailures, fail, ok, summary, short,
} from '@pasosdejesus/m/e2e'
import { chooseWalletProtection } from '../helpers/in-app-wallet.mjs'

const password = '12345678'

function loadEnvCredentials() {
  for (const envPath of [path.join(process.cwd(), '..', '.env'), path.join(process.cwd(), 'apps', '.env'), path.join(process.cwd(), '.env')]) {
    if (fs.existsSync(envPath)) {
      const c = fs.readFileSync(envPath, 'utf8')
      const pk = c.match(/PRIVATE_KEY="([^"]+)"/)?.[1] || c.match(/PRIVATE_KEY=(\S+)/)?.[1]
      const addr = c.match(/NEXT_PUBLIC_ADDRESS="([^"]+)"/)?.[1] || c.match(/NEXT_PUBLIC_ADDRESS=(\S+)/)?.[1]
      if (pk && addr) return { pk, addr }
    }
  }
  return null
}

async function waitForStatus(page, expected, timeout) {
  await page.waitForFunction(
    (value) => document.querySelector('[data-testid="wallet-status"]')?.textContent === value,
    { timeout },
    expected,
  )
}

async function main() {
  const t0 = performance.now()
  resetFailures()

  const creds = loadEnvCredentials()
  if (creds) process.env.TEST_PRIVATE_KEY = creds.pk
  if (!process.env.IPDES) process.env.IPDES = 'learn.tg'
  if (!process.env.PUERTOPRU) process.env.PUERTOPRU = '9001'
  if (!process.env.CHAIN_ID) process.env.CHAIN_ID = '11142220'

  const env = await initTestEnv()
  const { timeout } = env
  const base = process.env.SITE_URL || env.base

  const browser = await launchBrowser(env.headless)
  const page = await newPage(browser, creds?.addr, timeout)
  page.on('pageerror', (error) => console.error('[pageerror]', error.message))
  page.on('console', (m) => { if (m.type() === 'error') console.error('[console]', m.text()) })

  const response = await page.goto(`${base}/en/test/wallet`, { waitUntil: 'domcontentloaded' })
  const notDeployed = !response || response.status() === 404
    || !(await page.$('[data-testid="wallet-test-page"]'))
  if (notDeployed) {
    console.log('[SKIP] /en/test/wallet no está desplegado')
    await browser.close()
    process.exit(0)
  }

  console.log(`In-app wallet PQ | ${base}\n`)

  await page.waitForSelector('[data-testid="wallet-password"]', { timeout })
  await page.waitForSelector('[data-testid="wallet-create"]', { timeout })
  await page.type('[data-testid="wallet-password"]', password)
  const confirm = await page.$('[data-testid="wallet-password-confirm"]')
  if (confirm) await page.type('[data-testid="wallet-password-confirm"]', password)
  await page.click('[data-testid="wallet-create"]')
  await chooseWalletProtection(page)
  await waitForStatus(page, 'unlocked', timeout)
  const recovery = await page
    .$eval('[data-testid="wallet-recovery"] code', (el) => (el.textContent || '').trim())
    .catch(() => '')
  const words = recovery ? recovery.split(/\s+/).length : 0
  if (words === 12) ok('Wallet created (12-word EOA phrase)')
  else fail(`Unexpected recovery phrase word count: ${words} (expected 12)`)

  // Explicit opt-in: create the experimental PQ identity with its own 24-word seed.
  await page.type('[data-testid="wallet-pq-password"]', password)
  await page.click('[data-testid="wallet-create-pq"]')
  await page.waitForFunction(
    () => document.querySelector('[data-testid="wallet-log"]')?.textContent?.includes('OK signed in with leanSPHINCS'),
    { timeout },
  )
  const pqRecovery = await page
    .$eval('[data-testid="wallet-pq-recovery"] code', (el) => (el.textContent || '').trim())
    .catch(() => '')
  const pqWords = pqRecovery ? pqRecovery.split(/\s+/).length : 0
  if (pqWords === 24) ok('PQ identity created (separate 24-word phrase)')
  else fail(`Unexpected PQ recovery phrase word count: ${pqWords}`)

  const session = await page.evaluate(async () => {
    const r = await fetch('/api/auth/session')
    return r.ok ? r.json() : null
  })
  const log = await page.$eval('[data-testid="wallet-log"]', (el) => el.textContent)
  const pqDisplay = (log || '').match(/OK signed in with leanSPHINCS as (PQ-0x[0-9a-fA-F]{40})/)?.[1]
  const pq = pqDisplay?.slice(3)
  if (pq && session?.address?.toLowerCase() === pq.toLowerCase()) {
    ok(`Session cookie is the PQ address shown as ${pqDisplay}: ${short(pq)}`)
  } else {
    fail(`PQ session mismatch: ${JSON.stringify(session).slice(0, 160)} (log=${(log || '').slice(-120)})`)
  }

  const failures = summary(t0)
  await browser.close()
  process.exit(failures > 0 ? 1 : 0)
}

main().catch((e) => { console.error(e); process.exit(1) })
