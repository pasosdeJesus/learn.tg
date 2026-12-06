#!/usr/bin/env node
// E2E: Diligent Records con una billetera in-app **creada desde cero** en la ruta
// (R-#307 D3). El otro spec (`diligent-records.spec.mjs`) entra con la billetera
// externa de `apps/.env`; éste recorre el camino inverso: perfil nuevo, sin
// extensión y sin billetera, se crea la in-app en la cabecera de
// `/{lang}/diligent-records` y la ruta tiene que reconocerla (nunca pedir OneKey).
//
// Qué comprueba:
//   1. la ruta abre sin sesión y ofrece la entrada de billetera compartida;
//   2. el alta en el diálogo (password, protección, 12 palabras) firma el SIWE;
//   3. tras la firma: o se monta el libro (billetera en la lista del piloto) o se
//      explica que la billetera no está en la lista (compuerta cerrada, R-#258 §4.2);
//   4. con el libro montado: el estado vacío es el que se muestra, se crea el primer
//      proyecto y se registra un gasto, que aparece en los asientos recientes;
//   5. con la compuerta cerrada: `GET /api/diligent/plans` con la billetera de la
//      sesión como pista contesta 403 `not-allowlisted` (nunca 401) y la página no
//      ofrece «crea tu primer proyecto».
//
// Run: CHROME_PATH=/usr/local/bin/chrome make test-e2e-spec SPEC=diligent-in-app-wallet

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
import { chooseWalletProtection, completeBackupVerification } from '../helpers/in-app-wallet.mjs'

const PASSWORD = '12345678'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function text(page) {
  return page.evaluate(() => document.body.innerText)
}

async function sessionAddress(page) {
  return page
    .evaluate(async () => {
      const response = await fetch('/api/auth/session')
      if (!response.ok) return null
      const body = await response.json().catch(() => null)
      return body?.address || null
    })
    .catch(() => null)
}

async function clickByText(page, source) {
  return page.evaluate((pattern) => {
    const regex = new RegExp(pattern, 'i')
    const button = [...document.querySelectorAll('button')].find((candidate) =>
      regex.test((candidate.textContent || '').trim()),
    )
    if (!button) return false
    button.click()
    return true
  }, source)
}

/** Abre el diálogo de la billetera desde la cabecera de la ruta. */
async function openWalletDialog(page) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const pill = await page.$('[data-testid="wallet-open-dialog"]')
    if (pill) {
      await pill.click().catch(() => {})
      await sleep(600)
      if (await page.$('[data-testid="wallet-dialog"], [data-testid="wallet-panel"], [role="dialog"]')) return true
      continue
    }
    await page.click('[data-testid="connect-wallet"]').catch(() => {})
    await sleep(800)
  }
  return false
}

async function main() {
  const started = performance.now()
  resetFailures()
  const env = await initTestEnv()
  const { base } = resolveSiteTarget(env)
  console.log(`Diligent Records + billetera in-app nueva | ${base}\n`)

  const browser = await launchBrowser(env.headless)
  const incognito = await newIncognitoContext(browser)
  const page = await incognito.newPage()
  await page.setDefaultNavigationTimeout(120000)
  await page.setViewport({ width: 420, height: 900 })
  page.on('pageerror', (error) => console.log(`  [PAGEERR] ${error.message}`))

  const plansCalls = []
  page.on('response', (response) => {
    const url = response.url()
    if (!url.includes('/api/diligent/plans')) return
    plansCalls.push({
      status: response.status(),
      hint: new URL(url).searchParams.get('walletAddress') || '',
    })
  })

  try {
    // 1. Sin sesión la ruta explica los dos pasos (no muestra el libro todavía) y
    //    la cabecera ofrece la entrada de billetera compartida.
    await page.goto(`${base}/en/diligent-records`, { waitUntil: 'domcontentloaded' })
    let shell = ''
    for (let attempt = 0; attempt < 30; attempt += 1) {
      shell = await text(page)
      if (/connect and sign|conecta y firma/i.test(shell)) break
      await sleep(1000)
    }
    if (/connect and sign|conecta y firma/i.test(shell)) ok('Sin sesión la ruta explica cómo entrar (billetera + firma)')
    else fail('La ruta no mostró la explicación de entrada sin sesión')
    const walletEntry = (await page.$('[data-testid="wallet-open-dialog"]'))
      || (await page.$('[data-testid="connect-wallet"]'))
    if (walletEntry) ok('La cabecera de la ruta ofrece la entrada de billetera')
    else fail('La cabecera de la ruta no ofrece billetera')

    // 2. Alta de la billetera in-app en el diálogo (perfil nuevo, sin extensión).
    if (!(await openWalletDialog(page))) {
      fail('No se abrió el diálogo de la billetera')
      throw new Error('no wallet dialog')
    }
    const createForm = await page
      .waitForSelector('[data-testid="wallet-password-confirm"]', { timeout: 60000 })
      .catch(() => null)
    if (!createForm) {
      fail('El diálogo no ofreció crear una billetera nueva')
      throw new Error('no create form')
    }
    await page.type('[data-testid="wallet-password"]', PASSWORD)
    await page.type('[data-testid="wallet-password-confirm"]', PASSWORD)
    await page.click('[data-testid="wallet-create"]')
    await chooseWalletProtection(page)
    const words = await page
      .waitForSelector('[data-testid="wallet-recovery-words"]', { timeout: 60000 })
      .catch(() => null)
    if (words) ok('Billetera creada: la frase de recuperación está a la vista')
    else fail('No apareció la frase de recuperación tras crear la billetera')
    const verified = await completeBackupVerification(page)
    if (verified > 0) ok(`Respaldo confirmado (${verified} palabras)`)
    else fail('No se pudieron leer las palabras del respaldo')

    // 3. La creación firma el SIWE y recarga: esperar a que la sesión exista.
    let address = null
    for (let attempt = 0; attempt < 40 && !address; attempt += 1) {
      await sleep(1000)
      address = await sessionAddress(page)
    }
    if (address) ok(`La billetera in-app quedó con sesión (${address.slice(0, 10)}…)`)
    else fail('La billetera recién creada no inició sesión')

    // 4. Tras la firma la ruta se monta sola (sin recargar) y reconoce la billetera.
    //    La compuerta del piloto falla cerrada (R-#258 §4.2), así que una billetera
    //    recién creada —que nadie puso en la lista— ve la pantalla «en piloto» y la
    //    API contesta 403 `not-allowlisted`; si estuviera en la lista, el libro se
    //    monta y se recorren el alta del proyecto y un gasto.
    const planSelector = await page.waitForSelector('#diligent-plan', { timeout: 60000 }).catch(() => null)
    const bodyText = await text(page)
    const gated = !planSelector && /in pilot|en piloto/i.test(bodyText)

    if (/one ?key/i.test(bodyText)) fail('La ruta pide OneKey (no debe)')
    else ok('La ruta no pide ninguna billetera externa')

    if (gated) {
      ok('Tras la firma, la ruta explica que la billetera no está en la lista del piloto')
      const reply = await page.evaluate(async (addr) => {
        const response = await fetch(`/api/diligent/plans?walletAddress=${addr}`)
        const payload = await response.json().catch(() => null)
        return { status: response.status, code: payload?.code || null }
      }, address)
      if (reply.status === 403 && reply.code === 'not-allowlisted') {
        ok('La API contesta 403 not-allowlisted con la billetera de la sesión como pista')
      } else {
        fail(`La API no cerró el paso (${reply.status} ${reply.code || ''})`.trim())
      }
      if (plansCalls.some((call) => call.status === 401)) {
        fail('Hubo un 401 con la billetera nueva (la sesión no se reconoció)')
      } else {
        ok('Ninguna llamada contestó 401 con la billetera nueva')
      }
      if (/create your first project|crea tu primer proyecto/i.test(bodyText)) {
        fail('La página pide crear un proyecto aunque el piloto la bloqueó')
      } else {
        ok('No se ofrece «crea tu primer proyecto» cuando el piloto bloquea')
      }
    } else if (planSelector) {
      ok('Tras la firma, la ruta muestra el libro sin recargar')
      let plansCall = null
      for (let attempt = 0; attempt < 30 && !plansCall; attempt += 1) {
        plansCall = plansCalls.filter((call) => call.status === 200 || call.status === 403).pop() || null
        if (!plansCall) await sleep(2000)
      }
      if (!plansCall) {
        fail(`La ruta no pidió los proyectos con la sesión nueva (${plansCalls.map((call) => call.status).join(', ') || 'sin llamada'})`)
      } else if (plansCall.status === 401) {
        fail('La ruta contestó 401 con la billetera nueva (la sesión no se reconoció)')
      } else if (address && plansCall.hint.toLowerCase() === address.toLowerCase()) {
        ok(`GET diligent/plans llevó la billetera de la sesión como pista (${plansCall.status})`)
      } else {
        fail(`La pista de la petición no coincide con la sesión (${plansCall.hint.slice(0, 10)}… vs ${address?.slice(0, 10)}…)`)
      }

      if (/create your first project|crea tu primer proyecto/i.test(bodyText)) {
        ok('Con la cuenta nueva vacía, se ofrece crear el primer proyecto')
      } else {
        fail('La cuenta nueva no muestra el estado vacío')
      }
      const opened = await clickByText(page, '^New project$')
      if (!opened) fail('No encontré «New project»')
      await page.waitForSelector('input[aria-label="Business name"]', { timeout: 15000 }).catch(() => null)
      await page.type('input[aria-label="Business name"]', 'E2E in-app store', { delay: 20 })
      if (await clickByText(page, '^Create$')) ok('Proyecto nuevo enviado')
      else fail('No encontré «Create»')

      let options = []
      for (let attempt = 0; attempt < 30; attempt += 1) {
        options = await page.evaluate(() =>
          [...document.querySelectorAll('#diligent-plan option')]
            .map((option) => (option.textContent || '').trim())
            .filter((label) => label && label !== '—'),
        )
        if (options.length > 0) break
        await sleep(1000)
      }
      if (options.length > 0) ok(`El proyecto nuevo quedó seleccionado (${options.join(', ')})`)
      else fail('El proyecto nuevo no apareció en el selector')

      if (await clickByText(page, '^Record expense$')) ok('El formulario ofrece registrar un gasto')
      else fail('No encontré «Record expense»')
      await page.waitForSelector('input[aria-label="Amount"]', { timeout: 15000 }).catch(() => null)
      await page.type('input[aria-label="Amount"]', '3.21', { delay: 30 })
      await page
        .waitForFunction(
          () => document.querySelectorAll('select[aria-label="Category"] option').length > 0,
          { timeout: 15000 },
        )
        .catch(() => null)
      await page.type('input[aria-label="Description (no names of people)"]', 'E2E in-app expense', { delay: 20 }).catch(() => {})
      if (await clickByText(page, '^Save$')) ok('Gasto enviado desde la billetera nueva')
      else fail('No encontré «Save»')
      const shown = await page
        .waitForFunction(() => /3\.21/.test(document.body.innerText), { timeout: 30000 })
        .catch(() => null)
      if (shown) ok('El gasto aparece en los asientos recientes')
      else fail('El gasto no apareció en los asientos recientes')
    } else {
      fail('Tras la firma, la ruta no montó el libro ni explicó el piloto')
    }
  } catch (error) {
    if (!String(error?.message || '').includes('no wallet dialog') && !String(error?.message || '').includes('no create form')) {
      fail(`La prueba se cortó: ${error?.message || error}`)
    }
  } finally {
    await browser.close()
  }

  const failures = summary(started)
  const status = failures > 0 ? 1 : 0
  process.exit(status)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
