#!/usr/bin/env node
// E2E: leanSPHINCS sign-in on the wallet test page (m REQ/95 E5, learn.tg R-#327).
//
// Creates the in-app wallet (24-word phrase, needed by leanSPHINCS), signs in with the
// PQ address (`pqAccountAddress(pqPublicKey)`) and verifies the NextAuth session carries
// that address.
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
  if (words === 24) ok('Wallet created (24-word phrase)')
  else fail(`Unexpected recovery phrase word count: ${words}`)

  // leanSPHINCS sign-in: the address is pqAccountAddress(pqPublicKey)
  await page.click('[data-testid="wallet-sign-in-pq"]')
  await page.waitForFunction(
    () => document.querySelector('[data-testid="wallet-log"]')?.textContent?.includes('OK signed in with leanSPHINCS'),
    { timeout },
  )
  const session = await page.evaluate(async () => {
    const r = await fetch('/api/auth/session')
    return r.ok ? r.json() : null
  })
  const log = await page.$eval('[data-testid="wallet-log"]', (el) => el.textContent)
  const pq = (log || '').match(/OK signed in with leanSPHINCS as (0x[0-9a-fA-F]{40})/)?.[1]
  if (pq && session?.address?.toLowerCase() === pq.toLowerCase()) {
    ok(`Session cookie is the PQ address: ${short(pq)}`)
  } else {
    fail(`PQ session mismatch: ${JSON.stringify(session).slice(0, 160)} (log=${(log || '').slice(-80)})`)
  }

  const failures = summary(t0)
  await browser.close()
  process.exit(failures > 0 ? 1 : 0)
}

main().catch((e) => { console.error(e); process.exit(1) })
