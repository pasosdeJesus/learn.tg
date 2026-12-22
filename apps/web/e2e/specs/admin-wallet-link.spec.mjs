#!/usr/bin/env node
// E2E: R-#325 — admin links a new in-app wallet to an existing account.
//
// What it exercises (test site only; it writes):
//   1. A fresh wallet signs in and creates a temporary in-app account.
//   2. The admin endpoint is admin-only (the temporary account gets 403) and rejects
//      an invalid address.
//   3. The verifier links the temporary wallet to the existing verified account:
//      the duplicate is absorbed/deleted, the survivor keeps its id/profile score and
//      the new wallet signs in to the same survivor account.
//   4. The admin user modal shows the "Link in-app wallet" control, links a second
//      (free) wallet with confirmation, and the wallet list refreshes.
//   5. Cleanup unlinks the test wallets from the survivor account.
//
//   CHROME_PATH=/usr/local/bin/chrome make test-e2e-spec SPEC=admin-wallet-link

import * as fs from 'fs'
import * as path from 'path'
import {
  fail, initTestEnv, launchBrowser, newIncognitoContext, ok, resetFailures,
  setupFullWalletMock, summary,
} from '@pasosdejesus/m/e2e'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { signInWithCoreWallet } from '../helpers/in-app-wallet.mjs'

const LANG = 'en'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function loadEnvCredentials() {
  for (const envPath of [
    path.join(process.cwd(), '..', '.env'),
    path.join(process.cwd(), 'apps', '.env'),
    path.join(process.cwd(), '.env'),
  ]) {
    if (!fs.existsSync(envPath)) continue
    const contents = fs.readFileSync(envPath, 'utf8')
    const pk = contents.match(/PRIVATE_KEY="([^"]+)"/)?.[1] || contents.match(/PRIVATE_KEY=(\S+)/)?.[1]
    const addr = contents.match(/NEXT_PUBLIC_ADDRESS="([^"]+)"/)?.[1] || contents.match(/NEXT_PUBLIC_ADDRESS=(\S+)/)?.[1]
    const verifier = contents.match(/NEXT_PUBLIC_VERIFIER_WALLET="([^"]+)"/)?.[1] || contents.match(/NEXT_PUBLIC_VERIFIER_WALLET=(\S+)/)?.[1]
    if (pk && addr) return { pk, addr, verifier }
  }
  return null
}

async function api(page, url, init) {
  return page.evaluate(
    async ({ url, init }) => {
      try {
        const response = await fetch(url, init)
        const text = await response.text()
        let body = null
        try { body = JSON.parse(text) } catch { body = text.slice(0, 200) }
        return { status: response.status, body }
      } catch (error) {
        return { status: 0, body: String(error) }
      }
    },
    { url, init },
  )
}

function walletsOf(result) {
  return (result.body?.wallets ?? []).map((entry) => String(entry.billetera).toLowerCase())
}

function short(address) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`
}

function profileFields(profile) {
  return {
    id: profile.id,
    nusuario: profile.nusuario,
    nombre: profile.nombre,
    profilescore: profile.profilescore,
    church_id: profile.church_id,
    church_relationship: profile.church_relationship,
    verified_whatsapp: profile.verified_whatsapp,
    verified_telegram: profile.verified_telegram,
    verified_email: profile.verified_email,
    verified_city_id: profile.verified_city_id,
    verified_place_of_worship: profile.verified_place_of_worship,
    verified_church_relationship: profile.verified_church_relationship,
  }
}

async function main() {
  const t0 = performance.now()
  resetFailures()

  if (!process.env.IPDES) process.env.IPDES = 'learn.tg'
  if (!process.env.PUERTOPRU) process.env.PUERTOPRU = '9001'
  if (!process.env.CHAIN_ID) process.env.CHAIN_ID = '11142220'

  const env = await initTestEnv()
  const base = process.env.SITE_URL || env.base

  if (/^https:\/\/learn\.tg\/?$/.test(base)) {
    console.log(`[SKIP] ${base} es producción; este spec modifica billeteras de prueba`)
    process.exit(0)
  }

  const creds = loadEnvCredentials()
  if (!creds) {
    console.log('[SKIP] no hay billetera de prueba en apps/.env')
    process.exit(0)
  }
  const verifierAddress = creds.addr.toLowerCase()
  const verifiers = (creds.verifier || '').split(',').map((w) => w.trim().toLowerCase()).filter(Boolean)
  if (!verifiers.includes(verifierAddress)) {
    console.log('[SKIP] la billetera de apps/.env no es verificadora en este sitio')
    process.exit(0)
  }
  process.env.TEST_PRIVATE_KEY = creds.pk

  const duplicatePk = generatePrivateKey()
  const duplicateAddress = privateKeyToAccount(duplicatePk).address
  const freePk = generatePrivateKey()
  const freeAddress = privateKeyToAccount(freePk).address

  const browser = await launchBrowser(env.headless)
  let ctxA
  let ctxB
  let pageA
  let pageB

  try {
    // ── A: temporary account created by a fresh wallet ──────────────────────
    console.log(`Admin wallet link (R-#325) | ${base}`)
    console.log(`  duplicado: ${duplicateAddress}`)
    console.log(`  libre:     ${freeAddress}`)
    console.log(`  superviviente: ${verifierAddress}\n`)

    ctxA = await newIncognitoContext(browser)
    pageA = await ctxA.newPage()
    pageA.setDefaultNavigationTimeout(180000)
    await setupFullWalletMock(pageA, {
      privateKey: duplicatePk,
      address: duplicateAddress,
      chainId: env.chainId,
    })
    await pageA.goto(`${base}/`, { waitUntil: 'domcontentloaded' })
    await signInWithCoreWallet(pageA, {
      privateKey: duplicatePk,
      address: duplicateAddress,
      chainId: env.chainId,
      baseUrl: base,
    })
    await pageA.reload({ waitUntil: 'domcontentloaded' })

    const duplicateProfile = await api(
      pageA,
      `/api/profile?walletAddress=${duplicateAddress.toLowerCase()}`,
    )
    if (duplicateProfile.status !== 200 || Number(duplicateProfile.body?.profilescore ?? 0) >= 50) {
      console.log(`[SKIP] el duplicado no quedó sin verificar: ${JSON.stringify(duplicateProfile).slice(0, 200)}`)
      await ctxA.close()
      await browser.close()
      process.exit(0)
    }
    const duplicateId = Number(duplicateProfile.body?.id)
    ok(`Cuenta temporal creada (id ${duplicateId})`)

    // ── B: existing verified account (verifier session) ─────────────────────
    ctxB = await newIncognitoContext(browser)
    pageB = await ctxB.newPage()
    pageB.setDefaultNavigationTimeout(180000)
    await setupFullWalletMock(pageB, {
      privateKey: creds.pk,
      address: creds.addr,
      chainId: env.chainId,
    })
    await pageB.goto(`${base}/`, { waitUntil: 'domcontentloaded' })
    await signInWithCoreWallet(pageB, {
      privateKey: creds.pk,
      address: creds.addr,
      chainId: env.chainId,
      baseUrl: base,
    })
    await pageB.reload({ waitUntil: 'domcontentloaded' })

    const beforeProfile = await api(pageB, `/api/profile?walletAddress=${verifierAddress}`)
    if (beforeProfile.status !== 200 || Number(beforeProfile.body?.profilescore ?? 0) < 50) {
      console.log(`[SKIP] la billetera de apps/.env no está verificada: ${JSON.stringify(beforeProfile).slice(0, 200)}`)
      await ctxA.close()
      await ctxB.close()
      await browser.close()
      process.exit(0)
    }
    const survivorId = Number(beforeProfile.body?.id)
    const beforeFields = profileFields(beforeProfile.body)
    const beforeWalletOverview = await api(
      pageB,
      `/api/wallet?walletAddress=${encodeURIComponent(verifierAddress)}`,
    )
    if (beforeWalletOverview.status !== 200) {
      fail(`GET /api/wallet before link → ${beforeWalletOverview.status}`)
    } else {
      ok(`Cuenta existente id ${survivorId}, profileScore ${beforeFields.profilescore}`)
    }

    // ── 1. admin-only and input validation ──────────────────────────────────
    const asDuplicate = await api(
      pageA,
      `/api/admin/user/${survivorId}/wallets?wallet=${duplicateAddress.toLowerCase()}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: duplicateAddress }),
      },
    )
    if ([401, 403].includes(asDuplicate.status)) {
      ok(`Enlace sin ser admin → ${asDuplicate.status}`)
    } else {
      fail(`Enlace sin ser admin → ${asDuplicate.status} (expected 403)`)
    }

    const invalid = await api(
      pageB,
      `/api/admin/user/${survivorId}/wallets?wallet=${encodeURIComponent(verifierAddress)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: 'not-a-wallet' }),
      },
    )
    if (invalid.status === 400) ok('Dirección inválida → 400')
    else fail(`Dirección inválida → ${invalid.status} (expected 400)`)

    // ── 2. admin link absorbs the temporary account ─────────────────────────
    const linked = await api(
      pageB,
      `/api/admin/user/${survivorId}/wallets?wallet=${encodeURIComponent(verifierAddress)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: duplicateAddress }),
      },
    )
    if (
      linked.status === 200 &&
      linked.body?.action === 'absorbed-duplicate' &&
      linked.body?.duplicateId === duplicateId &&
      walletsOf(linked).includes(duplicateAddress.toLowerCase())
    ) {
      ok('El admin enlazó la billetera y absorbió la cuenta temporal')
    } else {
      fail(`Admin link del duplicado → ${JSON.stringify(linked).slice(0, 400)}`)
    }

    const afterDuplicate = await api(pageA, `/api/profile?walletAddress=${duplicateAddress.toLowerCase()}`)
    const afterDuplicateWallet = await api(
      pageA,
      `/api/wallet?walletAddress=${duplicateAddress.toLowerCase()}`,
    )
    if (afterDuplicate.status === 401 && afterDuplicateWallet.status === 401) {
      ok('La cuenta temporal fue borrada')
    } else {
      fail(`La cuenta temporal sigue viva: profile=${afterDuplicate.status} wallet=${afterDuplicateWallet.status}`)
    }

    const afterProfile = await api(pageB, `/api/profile?walletAddress=${verifierAddress}`)
    if (
      afterProfile.status === 200 &&
      JSON.stringify(profileFields(afterProfile.body)) === JSON.stringify(beforeFields)
    ) {
      ok('El perfil de la cuenta existente no cambió')
    } else {
      fail(`El perfil existente cambió: ${JSON.stringify(afterProfile).slice(0, 300)}`)
    }

    await signInWithCoreWallet(pageA, {
      privateKey: duplicatePk,
      address: duplicateAddress,
      chainId: env.chainId,
      baseUrl: base,
    })
    const signedInAfter = await api(pageA, `/api/profile?walletAddress=${duplicateAddress.toLowerCase()}`)
    if (signedInAfter.status === 200 && Number(signedInAfter.body?.id) === survivorId) {
      ok('La nueva billetera inicia sesión en la cuenta existente')
    } else {
      fail(`La nueva billetera no cae en la cuenta existente: ${JSON.stringify(signedInAfter).slice(0, 200)}`)
    }

    // ── 3. admin UI links a free wallet with confirmation ───────────────────
    // The test wallet signs in above, which updates `usuario.updated_at`, so its
    // account appears in the dashboard's Recent Users widget.
    await pageB.goto(`${base}/${LANG}/admin`, { waitUntil: 'domcontentloaded' })
    const shortExisting = `${verifierAddress.slice(0, 6)}...${verifierAddress.slice(-4)}`
    let opened = false
    for (let i = 0; i < 45 && !opened; i++) {
      opened = await pageB.evaluate((needle) => {
        const rows = [...document.querySelectorAll('.cursor-pointer')]
        const row = rows.find((candidate) =>
          (candidate.textContent || '').toLowerCase().includes(needle),
        )
        if (!row) return false
        row.click()
        return true
      }, shortExisting.toLowerCase())
      if (!opened) await sleep(1000)
    }
    if (!opened) {
      fail('No se abrió el modal de usuario desde el panel de administración')
    } else if (!(await pageB.waitForSelector('[data-testid="admin-wallet-link-input"]', { timeout: 20000 }).catch(() => null))) {
      fail('El modal de usuario no muestra el control de enlazar billetera in-app')
    } else {
      ok('El modal de usuario muestra el control de enlazar billetera in-app')
      await pageB.type('[data-testid="admin-wallet-link-input"]', freeAddress)
      await pageB.click('[data-testid="admin-wallet-link-submit"]')
      const confirm = await pageB
        .waitForSelector('[data-testid="admin-wallet-link-confirm"]', { timeout: 10000 })
        .catch(() => null)
      if (!confirm) {
        fail('El control de enlace no pide confirmación')
      } else {
        const confirmText = await pageB.$eval('[data-testid="admin-wallet-link-confirm"]', (el) => el.textContent || '')
        if (/profile data|datos de perfil/i.test(confirmText)) {
          ok('La confirmación avisa que se conservan los datos de perfil')
        } else {
          fail(`La confirmación no menciona los datos de perfil: "${confirmText.slice(0, 120)}"`)
        }
        await pageB.click('[data-testid="admin-wallet-link-confirm-button"]')
        const message = await pageB
          .waitForSelector('[data-testid="admin-wallet-link-message"]', { timeout: 20000 })
          .catch(() => null)
        if (!message) {
          fail('La UI no confirmó el enlace de la billetera')
        } else {
          const listText = await pageB.$eval('[data-testid="admin-wallets"]', (el) => el.textContent || '')
          if (listText.toLowerCase().includes(short(freeAddress).toLowerCase())) {
            ok('La lista de billeteras del modal se actualizó')
          } else {
            fail(`La lista del modal no incluye la billetera nueva: "${listText.slice(0, 160)}"`)
          }
        }
      }
    }

    const afterUi = await api(pageB, `/api/wallet?walletAddress=${encodeURIComponent(verifierAddress)}`)
    const afterUiWallets = walletsOf(afterUi)
    if (
      afterUi.status === 200 &&
      afterUiWallets.includes(verifierAddress) &&
      afterUiWallets.includes(duplicateAddress.toLowerCase()) &&
      afterUiWallets.includes(freeAddress.toLowerCase())
    ) {
      ok('GET /api/wallet lista las tres billeteras de la cuenta')
    } else {
      fail(`Billeteras después del enlace por UI: ${JSON.stringify(afterUi).slice(0, 300)}`)
    }
  } catch (error) {
    fail(`Excepción: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    // Cleanup: remove the test wallets from the survivor account.
    try {
      if (pageB) {
        for (const address of [duplicateAddress, freeAddress]) {
          const res = await api(
            pageB,
            '/api/wallet/unlink',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ walletAddress: verifierAddress, address }),
            },
          )
          if (res.status === 200) console.log(`[cleanup] unlinked ${address}`)
        }
      }
    } catch (cleanupError) {
      console.log(`[cleanup] error: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`)
    }
    if (ctxA) await ctxA.close().catch(() => {})
    if (ctxB) await ctxB.close().catch(() => {})
    await browser.close()
  }

  const failures = summary(t0)
  process.exit(failures > 0 ? 1 : 0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
