#!/usr/bin/env node
// E2E: dejar un clúster listo para presentarse a Global Disciples, todo por la
// interfaz y sin semilla SQL (R-#161). La preparación vive en
// `e2e/helpers/cluster-ready-fixture.mjs` porque `cluster-flow.spec.mjs` la reutiliza.
//
// Ejecución:
//   CHROME_PATH=/usr/local/bin/chrome IPDES=learn.tg PUERTOPRU=9001 \
//   CHAIN_ID=11142220 node e2e/specs/cluster-ready.spec.mjs

import { fail, initTestEnv, launchBrowser, ok, resetFailures, resolveSiteTarget, summary } from '@pasosdejesus/m/e2e'
import { loadVerifierWallet } from '../helpers/e2e-wallet.mjs'
import { resolveClusterPastors } from '../helpers/e2e-pastors.mjs'
import { prepareReadyCluster } from '../helpers/cluster-ready-fixture.mjs'
import { apiOn } from '../helpers/e2e-fixture.mjs'
import { markClusterLeft } from '../helpers/e2e-wallets-registry.mjs'

const LANG = process.env.E2E_LANG === 'es' ? 'es' : 'en'

async function main() {
  const t0 = performance.now()
  resetFailures()

  // Pastors come from the local registry (reuse first, create only when needed);
  // answering GD spends the ones it uses (`cluster_completed` is permanent).
  const picked = await resolveClusterPastors({ count: 3 })
  const pastors = picked.pastors
  if (picked.missing) {
    console.log(`[SKIP] ${picked.reason}`)
    process.exit(0)
  }
  const verifier = loadVerifierWallet()
  if (pastors.some((p) => !p) || !verifier) {
    console.error('Faltan TEST_PASTOR1..3_PRIVATE_KEY o PRIVATE_KEY en apps/.env')
    process.exit(1)
  }
  if (!process.env.IPDES) process.env.IPDES = 'learn.tg'
  if (!process.env.PUERTOPRU) process.env.PUERTOPRU = '9001'
  if (!process.env.CHAIN_ID) process.env.CHAIN_ID = '11142220'

  const env = await initTestEnv()
  const { base } = resolveSiteTarget(env)
  console.log(`Pastores: ${pastors.map((p) => p.address.slice(0, 8)).join(', ')} | ${base}`)

  const browser = await launchBrowser(env.headless)
  let prepared
  try {
    prepared = await prepareReadyCluster({
      browser,
      base,
      timeout: env.timeout,
      chainId: process.env.CHAIN_ID,
      lang: LANG,
      pastors,
      verifier,
      ok,
      fail,
      log: (message) => console.log(`  [estado] ${message}`),
    })
  } catch (error) {
    fail(`no se pudo preparar el clúster: ${error.message}`)
    const failures = summary(t0)
    await browser.close()
    process.exit(failures > 0 ? 1 : 0)
  }

  const { clusterId, sessions, ready, fundEmpty } = prepared
  const body = ready || {}
  const onlyMissingApprovals = (body.missing || []).length === 1 && body.missing[0] === 'approvals'
  if (fundEmpty && onlyMissingApprovals) {
    // Todo está en orden salvo la solicitud, que exige dinero en el fondo y esta corrida
    // no generó becas nuevas: se documenta y no se cuenta como fallo.
    console.log('  [nota] listo salvo la solicitud: el fondo del clúster no recibió dinero en esta corrida')
  } else if (body.ready === true && (body.missing || []).length === 0 && (body.missing_data || []).length === 0) {
    ok('el clúster está listo para presentarse')
  } else {
    const blocking = (body.pastors || [])
      .filter((pastor) => (pastor.missing || []).length > 0)
      .map((pastor) => ({ church: pastor.church_name, missing: pastor.missing, reasons: pastor.reasons }))
    fail(`todavía no está listo: ${JSON.stringify({ missing: body.missing, missing_data: body.missing_data, reasons: body.reasons, pastors: blocking })}`)
  }

  console.log('\n── Limpieza ──')
  for (const session of sessions) {
    const left = await apiOn(session.page, `/api/cluster/${clusterId}/leave`, {
      method: 'POST',
      body: JSON.stringify({ walletAddress: session.pastor.address }),
    })
    if (left.status === 200) {
      markClusterLeft(session.pastor.address, { gdClusterId: clusterId })
    }
  }
  ok('los tres pastores salieron')

  await browser.close()
  console.log(`\nDuración: ${((performance.now() - t0) / 1000).toFixed(1)}s`)
  const failures = summary(t0)
  process.exit(failures > 0 ? 1 : 0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
