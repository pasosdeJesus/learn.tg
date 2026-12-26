// E2E (R-#324): referral graph prototype (Fase 0) for admin and user.
//
// Exercises:
//   - GET /api/admin/referrals/graph is admin-only and returns nodes + edges;
//     admin page renders the SVG graph and a node detail panel;
//   - GET /api/referral/graph returns the authenticated user's node, their
//     referred users and labels; no email/WhatsApp/wallet fields;
//   - user can add an external person (POST), edit it (PATCH) and delete it;
//   - /{lang}/referrals/graph renders the graph and the add-contact form.
//
// Execution (local full-stack):
//   SITE_URL=http://localhost:4000 CHROME_PATH=/usr/local/bin/chrome \
//     make test-e2e-spec SPEC=referral-graph

import * as fs from 'fs'
import * as path from 'path'
import { fail, initTestEnv, launchBrowser, ok, resetFailures, resolveSiteTarget, short, summary } from '@pasosdejesus/m/e2e'
import { setupE2EAuth } from '../helpers/e2e-auth.mjs'

function loadEnvCredentials() {
  const envPaths = [
    path.join(process.cwd(), '..', '.env'),
    path.join(process.cwd(), 'apps', '.env'),
    path.join(process.cwd(), '.env'),
  ]
  let pk, addr, verifierAddr
  for (const envPath of envPaths) {
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, 'utf8')
      pk = pk || content.match(/PRIVATE_KEY="([^"]+)"/)?.[1] || content.match(/PRIVATE_KEY=(\S+)/)?.[1]
      addr = addr || content.match(/NEXT_PUBLIC_ADDRESS="([^"]+)"/)?.[1] || content.match(/NEXT_PUBLIC_ADDRESS=(\S+)/)?.[1]
      verifierAddr = verifierAddr || content.match(/NEXT_PUBLIC_VERIFIER_WALLET="([^"]+)"/)?.[1] || content.match(/NEXT_PUBLIC_VERIFIER_WALLET=(\S+)/)?.[1]
    }
  }
  pk = pk || process.env.PRIVATE_KEY
  addr = addr || process.env.NEXT_PUBLIC_ADDRESS
  verifierAddr = verifierAddr || process.env.NEXT_PUBLIC_VERIFIER_WALLET
  if (pk && addr) return { pk, addr, verifierAddr }
  return null
}

async function main() {
  const t0 = performance.now()
  resetFailures()

  const creds = loadEnvCredentials()
  if (!creds) { console.error('Credentials not found in .env'); process.exit(1) }
  process.env.TEST_PRIVATE_KEY = creds.pk
  if (!process.env.CHAIN_ID) process.env.CHAIN_ID = '11142220'

  const env = await initTestEnv()
  const { chainId } = env
  const { base } = resolveSiteTarget(env)
  const wallet = creds.addr
  const q = `wallet=${encodeURIComponent(wallet)}`

  const verifierWallets = (creds.verifierAddr || '').split(',').map(w => w.trim().toLowerCase()).filter(Boolean)
  const isVerifier = verifierWallets.includes(wallet.toLowerCase())
  console.log(`Wallet: ${short(wallet)} | Verifier: ${isVerifier} | ${base}`)
  if (!isVerifier) {
    fail(`The .env wallet is not a verifier here`)
    const failures = summary(t0)
    process.exit(failures > 0 ? 1 : 0)
  }

  const browser = await launchBrowser(env.headless)
  const page = await browser.newPage()
  await page.setDefaultNavigationTimeout(120000)
  await setupE2EAuth(page, wallet, creds.pk, chainId, base)

  const api = async (url, init) => page.evaluate(async ({ url, init }) => {
    const r = await fetch(url, init)
    return { status: r.status, body: await r.json().catch(() => ({})) }
  }, { url, init })

  // ── Test 1: admin graph API and page ──
  console.log('\n── Test 1: admin referral graph ──')
  const adminApi = await api(`${base}/api/admin/referrals/graph?${q}&limit=1000`)
  let namedNode = null
  if (adminApi.status === 200 && Array.isArray(adminApi.body?.nodes) && Array.isArray(adminApi.body?.edges)) {
    ok(`GET /api/admin/referrals/graph → 200 (${adminApi.body.nodes.length} nodes, ${adminApi.body.edges.length} edges)`)
    const hasPrivate = (adminApi.body.nodes || []).some(n => n.kind === 'contact') ||
      (adminApi.body.labels || []).length > 0
    if (!hasPrivate) ok('admin graph exposes no private contacts or labels')
    else fail('admin graph exposes private contacts/labels')
    const sampleNode = (adminApi.body.nodes || [])[0] || {}
    if (['nombre', 'whatsapp', 'religion_nombre'].every(k => Object.prototype.hasOwnProperty.call(sampleNode, k))) {
      ok('admin graph nodes include name, WhatsApp and religion fields')
    } else {
      fail('admin graph nodes lack name/WhatsApp/religion fields')
    }
    namedNode = (adminApi.body.nodes || []).find(n => n.nombre)
    if (namedNode && namedNode.label === namedNode.nombre) ok('admin graph node labels show the person name')
    else fail('admin graph node labels do not use the person name')
  } else {
    fail(`GET /api/admin/referrals/graph → ${adminApi.status} ${JSON.stringify(adminApi.body).slice(0, 100)}`)
  }
  await page.goto(`${base}/en/admin/referrals`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="admin-referral-graph"]', { timeout: 60000 }).catch(() => {})
  const adminGraph = await page.$('[data-testid="admin-referral-graph"]')
  const adminNodes = await page.$$('[data-testid="admin-referral-node"]')
  if (adminGraph && adminNodes.length > 0) ok(`admin page renders graph (${adminNodes.length} nodes)`)
  else fail('admin page did not render referral graph')
  if (namedNode?.nombre) {
    const prefix = namedNode.nombre.slice(0, Math.min(12, namedNode.nombre.length))
    const renderedName = await page.$$eval('[data-testid="admin-referral-node"] text',
      (els, text) => els.some(el => (el.textContent || '').includes(text)), prefix).catch(() => false)
    if (renderedName) ok(`admin graph renders the person name on nodes (${prefix}…)`)
    else fail(`admin graph did not render the person name (${prefix}…)`)
  }
  const addRelationForm = await page.$('[data-testid="admin-referral-add"]')
  if (addRelationForm) ok('admin page has the add relationship form')
  else fail('admin page has no add relationship form')
  const relationTypeOptions = await page.$$eval('[data-testid="admin-relationship-type"] option', els => els.map(el => el.getAttribute('value'))).catch(() => [])
  if (relationTypeOptions.includes('referral') && relationTypeOptions.includes('oikos')) {
    ok('add relationship form lets the verifier choose Referral or Oikos map')
  } else {
    fail(`add relationship form lacks the relationship type selector: ${JSON.stringify(relationTypeOptions)}`)
  }
  const filtersLoaded = await page.waitForFunction(() => {
    const country = document.querySelector('[data-testid="admin-referral-filter-country"]')
    const religion = document.querySelector('[data-testid="admin-referral-filter-religion"]')
    return country && religion && country.options.length > 1 && religion.options.length > 1
  }, { timeout: 15000 }).then(() => true).catch(() => false)
  if (filtersLoaded) ok('admin page has populated country and religion filters')
  else fail('admin country/religion filters were not populated')
  const countryOptions = await page.$$eval('[data-testid="admin-referral-filter-country"] option', els =>
    els.map(el => (el.textContent || '').trim()))
  const sortedCountries = countryOptions.slice(1).every((name, i, arr) =>
    i === 0 || arr[i - 1].localeCompare(name, 'en', { sensitivity: 'base' }) <= 0)
  if (sortedCountries && countryOptions.includes('United States of America')) {
    ok('admin country filter is alphabetical and includes United States of America')
  } else {
    fail(`admin country filter order/USA failed: ${JSON.stringify(countryOptions.slice(0, 8))}`)
  }
  await page.click('[data-testid="admin-referral-node"]').catch(() => {})
  const nodeDetail = await page.waitForSelector('[data-testid="admin-referral-node-name"]', { timeout: 10000 })
    .then(() => page.$eval('[data-testid="admin-referral-node-detail"]', el => el.textContent || ''))
    .catch(() => '')
  if (/Name:/i.test(nodeDetail) && /WhatsApp:/i.test(nodeDetail) && /Religion:/i.test(nodeDetail)) {
    ok('admin node detail shows name, WhatsApp and religion')
  } else {
    fail(`admin node detail lacks name/WhatsApp/religion: ${nodeDetail.slice(0, 160)}`)
  }
  const editUserHref = await page.$eval('[data-testid="admin-referral-node-edit"]', el => el.getAttribute('href')).catch(() => null)
  if (editUserHref && /\/admin\/user\/\d+$/.test(editUserHref)) {
    ok(`admin node detail links to edit the user (${editUserHref})`)
  } else {
    fail(`admin node detail has no edit user link: ${editUserHref}`)
  }
  const dragHint = await page.$('[data-testid="referral-graph-drag-hint"]')
  if (dragHint) ok('admin graph explains the drag-to-connect interaction')
  else fail('admin graph has no drag-to-connect hint')
  await page.evaluate(() => {
    const nodes = document.querySelectorAll('[data-testid="admin-referral-node"]')
    if (nodes.length >= 2) {
      nodes[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }))
    }
  })
  const dragPreview = await page.waitForSelector('[data-testid="referral-graph-drag-arrow"]', { timeout: 5000 })
    .then(() => true).catch(() => false)
  if (dragPreview) ok('dragging from a node draws a temporary arrow')
  else fail('drag-to-connect did not draw a temporary arrow')
  await page.evaluate(() => {
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 40, clientY: 40 }))
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 40, clientY: 40 }))
  })
  const dragCleared = await page.waitForFunction(
    () => !document.querySelector('[data-testid="referral-graph-drag-arrow"]'),
    { timeout: 5000 },
  ).then(() => true).catch(() => false)
  if (dragCleared) ok('releasing outside a node cancels the temporary arrow')
  else fail('temporary drag arrow stayed after pointerup')
  const edgeMarkers = await page.$$eval('[data-testid="referral-graph-edge"]', els => els.map(e => e.getAttribute('marker-end')))
  if (edgeMarkers.length > 0 && edgeMarkers.every(m => m && m.startsWith('url(#'))) ok(`graph edges are arrows (${edgeMarkers.length} edges)`)
  else fail(`graph edges are not arrows: ${JSON.stringify(edgeMarkers.slice(0, 3))}`)
  const adminLegend = await page.$eval('[data-testid="referral-graph-legend"]', el => el.textContent || '').catch(() => '')
  const adminGradient = await page.$('[data-testid="referral-graph-profile-gradient"]')
  if (adminGradient && /Verified|Verificado/i.test(adminLegend) && !/Pray|Orar|Care|Cuidar|Share|Compartir/i.test(adminLegend)) {
    ok('admin graph legend explains the profile-score gradient (no Oikos stages)')
  } else {
    fail(`admin graph legend should show the profile-score gradient only: ${adminLegend.slice(0, 120)}`)
  }
  const ownOikosApi = await api(`${base}/api/admin/referrals/oikos?${q}`)
  if (ownOikosApi.status === 200 && Array.isArray(ownOikosApi.body?.nodes)) {
    ok(`GET /api/admin/referrals/oikos → 200 (${ownOikosApi.body.nodes.length} nodes)`)
  } else {
    fail(`GET /api/admin/referrals/oikos → ${ownOikosApi.status}`)
  }
  const selfOikos = await api(`${base}/api/admin/referrals/oikos-relationship?${q}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ from_usuario_id: 1, to_usuario_id: 1, etapa: 'care' }),
  })
  if (selfOikos.status === 400) ok('POST /api/admin/referrals/oikos-relationship rejects a self relation (400)')
  else fail(`POST /api/admin/referrals/oikos-relationship self check failed: ${selfOikos.status}`)
  const oikosViewBtn = await page.$('[data-testid="admin-referral-view-oikos"]')
  if (oikosViewBtn) {
    await page.click('[data-testid="admin-referral-view-oikos"]').catch(() => {})
    const oikosGraph = await page.waitForSelector('[data-testid="admin-oikos-graph"]', { timeout: 30000 }).catch(() => null)
    const oikosForm = await page.$('[data-testid="admin-oikos-add"]')
    const oikosContactBtn = await page.$('[data-testid="admin-oikos-add-contact"]')
    const oikosTypeOpts = await page.$$eval('[data-testid="admin-oikos-relationship-type"] option', els => els.map(e => e.getAttribute('value'))).catch(() => [])
    if (oikosGraph && oikosForm && oikosContactBtn && oikosTypeOpts.includes('referral') && oikosTypeOpts.includes('oikos')) {
      ok('admin page has My Oikos map view with contacts and Referral/Oikos relationship forms')
      await page.click('[data-testid="admin-oikos-add-contact"]').catch(() => {})
      const contactModal = await page.waitForSelector('[data-testid="admin-oikos-add-contact-modal"]', { timeout: 10000 }).catch(() => null)
      if (contactModal) {
        ok('Add contact button opens the Oikos contact modal')
        await page.click('[data-testid="admin-oikos-cancel-add-contact"]').catch(() => {})
      } else fail('Add contact modal did not open')
    } else {
      fail(`admin Oikos map view incomplete: graph=${!!oikosGraph} form=${!!oikosForm} contact=${!!oikosContactBtn} types=${JSON.stringify(oikosTypeOpts)}`)
    }
    await page.click('[data-testid="admin-referral-view-global"]').catch(() => {})
  } else {
    fail('admin page has no My Oikos map view switch')
  }

  // Add an Oikos relationship from the unified "Add relationship" card, then
  // delete it from the selected node in My Oikos map (cleanup restores it).
  const ownSelfId = Number(
    ownOikosApi.body?.self?.id ||
    (ownOikosApi.body?.nodes || []).find(n => n.role === 'self')?.usuario_id ||
    0,
  )
  const ownUserIds = new Set(
    (ownOikosApi.body?.nodes || []).filter(n => n.kind === 'user').map(n => Number(n.usuario_id)),
  )
  const pageGraph = await api(`${base}/api/admin/referrals/graph?${q}`)
  const selectableNodes = pageGraph.status === 200 ? (pageGraph.body?.nodes || []) : (adminApi.body?.nodes || [])
  const oikosTarget = selectableNodes.find(n =>
    n.kind === 'user' && Number(n.usuario_id) > 0 &&
    Number(n.usuario_id) !== ownSelfId && !ownUserIds.has(Number(n.usuario_id)))
  if (ownSelfId && oikosTarget) {
    await page.goto(`${base}/en/admin/referrals`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('[data-testid="admin-relationship-type"]', { timeout: 60000 })
    await page.waitForFunction(
      (a, b) => {
        const values = (sel) => Array.from(document.querySelectorAll(`${sel} option`)).map(o => o.value)
        return values('[data-testid="admin-referral-add-referrer"]').includes(String(a)) &&
          values('[data-testid="admin-referral-add-referred"]').includes(String(b))
      },
      { timeout: 30000 },
      ownSelfId, oikosTarget.usuario_id,
    )
    await page.select('[data-testid="admin-relationship-type"]', 'oikos')
    await page.waitForSelector('[data-testid="admin-referral-add-stage"]', { timeout: 10000 })
    await page.select('[data-testid="admin-referral-add-referrer"]', String(ownSelfId))
    await page.select('[data-testid="admin-referral-add-referred"]', String(oikosTarget.usuario_id))
    await page.select('[data-testid="admin-referral-add-stage"]', 'care')
    await page.select('[data-testid="admin-referral-add-category"]', 'friends')
    await page.type('[data-testid="admin-referral-add-alias"]', 'E2E Oikos Temp')
    await page.click('[data-testid="admin-referral-add-submit"]')
    const saved = await page.waitForFunction(
      () => /Oikos relationship saved/i.test(document.querySelector('[data-testid="admin-referral-notice"]')?.textContent || ''),
      { timeout: 20000 },
    ).then(() => true).catch(() => false)
    const afterCreate = await api(`${base}/api/admin/referrals/oikos?${q}`)
    const createdEdge = (afterCreate.body?.edges || []).find(e =>
      e.kind === 'oikos' && e.from === `user:${ownSelfId}` && e.to === `user:${oikosTarget.usuario_id}`)
    if (saved && createdEdge?.id) {
      ok(`Add relationship → Oikos map creates a non-referral edge (id ${createdEdge.id})`)
      await page.click('[data-testid="admin-referral-view-oikos"]').catch(() => {})
      const targetSel = `[data-testid="admin-oikos-node"][data-node-id="user:${oikosTarget.usuario_id}"]`
      await page.waitForSelector(targetSel, { timeout: 30000 }).catch(() => {})
      await page.$eval(targetSel, el => el.dispatchEvent(new MouseEvent('click', { bubbles: true }))).catch(() => {})
      const removeBtn = await page.waitForSelector('[data-testid="admin-oikos-remove-relationship"]', { timeout: 10000 }).catch(() => null)
      if (removeBtn) {
        await removeBtn.click()
        const removed = await page.waitForFunction(
          () => /Oikos relationship removed/i.test(document.querySelector('[data-testid="admin-referral-notice"]')?.textContent || ''),
          { timeout: 20000 },
        ).then(() => true).catch(() => false)
        const afterDelete = await api(`${base}/api/admin/referrals/oikos?${q}`)
        const stillThere = (afterDelete.body?.edges || []).some(e =>
          e.kind === 'oikos' && e.from === `user:${ownSelfId}` && e.to === `user:${oikosTarget.usuario_id}`)
        if (removed && !stillThere) ok('Remove Oikos relationship deletes the edge from the graph')
        else fail(`Oikos relationship delete failed: removed=${removed} stillThere=${stillThere}`)
      } else {
        fail('Oikos relationship remove button did not appear')
      }
    } else {
      const formState = await page.evaluate(() => {
        const val = (sel) => document.querySelector(sel)?.value
        const opts = (sel) => Array.from(document.querySelectorAll(`${sel} option`)).map(o => o.value)
        return {
          type: val('[data-testid="admin-relationship-type"]'),
          from: val('[data-testid="admin-referral-add-referrer"]'),
          to: val('[data-testid="admin-referral-add-referred"]'),
          stage: val('[data-testid="admin-referral-add-stage"]'),
          fromOptions: opts('[data-testid="admin-referral-add-referrer"]').length,
          hasOwn: opts('[data-testid="admin-referral-add-referrer"]').includes(String(ownSelfId)),
          hasTarget: opts('[data-testid="admin-referral-add-referred"]').includes(String(oikosTarget.usuario_id)),
          error: document.querySelector('[role="alert"]')?.textContent || '',
          notice: document.querySelector('[data-testid="admin-referral-notice"]')?.textContent || '',
        }
      }).catch(() => null)
      fail(`Oikos relationship was not created from the unified card: saved=${saved} edge=${JSON.stringify(createdEdge)} state=${JSON.stringify(formState)}`)
    }
    // Clean the temporary label row left on the target account.
    await api(`${base}/api/admin/referrals/oikos-label?${q}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target_usuario_id: oikosTarget.usuario_id,
        etapa: null, categoria: null, alias: null, notas: null,
      }),
    })
  } else {
    fail('no safe self/target user for the Oikos relationship E2E')
  }

  // Create a temporary wrong referral, then remove it from the selected node
  // (cleanup restores the referred user to no referrer).
  const referredIds = new Set(
    (adminApi.body?.edges || [])
      .filter(e => e.kind === 'referral' && String(e.to || '').startsWith('user:'))
      .map(e => Number(String(e.to).split(':')[1])),
  )
  const userIds = (adminApi.body?.nodes || [])
    .filter(n => n.kind === 'user' && Number(n.usuario_id) > 0)
    .map(n => Number(n.usuario_id))
  const referrerId = Math.min(...userIds)
  let referralTarget = null
  for (const n of (adminApi.body?.nodes || [])
    .filter(n => n.kind === 'user' && Number(n.usuario_id) > 0)
    .sort((a, b) => Number(b.usuario_id) - Number(a.usuario_id))) {
    const id = Number(n.usuario_id)
    if (id === referrerId || referredIds.has(id)) continue
    const detail = await api(`${base}/api/admin/user/${id}?${q}`)
    if (detail.status === 200 && !detail.body?.referral?.referrer) { referralTarget = { ...n, usuario_id: id }; break }
  }
  if (referralTarget && Number.isFinite(referrerId)) {
    const created = await api(`${base}/api/admin/referrals/relationship?${q}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ referrer_id: referrerId, referred_id: referralTarget.usuario_id }),
    })
    if (created.status === 200 && created.body?.changed) {
      ok(`temporary referral created (${referrerId} → ${referralTarget.usuario_id})`)
      await page.goto(`${base}/en/admin/referrals?usuario_id=${referralTarget.usuario_id}`, { waitUntil: 'domcontentloaded' })
      const targetSel = `[data-testid="admin-referral-node"][data-node-id="user:${referralTarget.usuario_id}"]`
      await page.waitForSelector(targetSel, { timeout: 30000 }).catch(() => {})
      await page.$eval(targetSel, el => el.dispatchEvent(new MouseEvent('click', { bubbles: true }))).catch(() => {})
      const removeBtn = await page.waitForSelector('[data-testid="admin-referral-remove-relationship"]', { timeout: 10000 }).catch(() => null)
      if (removeBtn) {
        await removeBtn.click()
        const removed = await page.waitForFunction(
          () => /Referral relationship removed/i.test(document.querySelector('[data-testid="admin-referral-notice"]')?.textContent || ''),
          { timeout: 20000 },
        ).then(() => true).catch(() => false)
        const after = await api(`${base}/api/admin/user/${referralTarget.usuario_id}?${q}`)
        if (removed && !after.body?.referral?.referrer) ok('Remove referral relationship clears the referrer from the graph')
        else fail(`referral relationship delete failed: removed=${removed} referrer=${JSON.stringify(after.body?.referral?.referrer)}`)
      } else {
        fail('referral relationship remove button did not appear')
      }
    } else {
      console.log(`  [i] temporary referral skipped: POST ${created.status} ${JSON.stringify(created.body).slice(0, 120)}`)
    }
  } else {
    console.log('  [i] no candidate user without referrer for the delete-referral E2E')
  }

  // ── Test 2: user graph API ──
  console.log('\n── Test 2: user referral graph API ──')
  const userApi = await api(`${base}/api/referral/graph?${q}`)
  const nodes = userApi.body?.nodes || []
  const selfNode = nodes.find(n => n.role === 'self')
  const edges = userApi.body?.edges || []
  const raw = JSON.stringify(userApi.body || {})
  if (userApi.status === 200 && selfNode && edges.length > 0) {
    ok(`GET /api/referral/graph → 200 (self=${selfNode.usuario_id}, ${nodes.length} nodes, ${edges.length} edges)`)
  } else {
    fail(`GET /api/referral/graph → ${userApi.status} nodes=${nodes.length} edges=${edges.length}`)
  }
  if (!/"(email|whatsapp|billetera)"/i.test(raw)) ok('user graph response has no email/whatsapp/wallet fields')
  else fail('user graph response exposes PII fields')

  // Filter the admin graph by a user that actually has a referral edge.
  const firstEdge = (adminApi.body?.edges || []).find(e => String(e.from || '').startsWith('user:') || String(e.to || '').startsWith('user:'))
  const filterId = firstEdge
    ? Number((String(firstEdge.from || '').startsWith('user:') ? firstEdge.from : firstEdge.to).split(':')[1])
    : Number(selfNode?.usuario_id || 0)
  const filtered = await api(`${base}/api/admin/referrals/graph?${q}&usuario_id=${filterId}`)
  const hasEdge = filtered.status === 200 && (filtered.body?.edges || []).length > 0
  if (hasEdge) ok(`admin graph filters by user ${filterId} and returns referral edges (${filtered.body.edges.length})`)
  else fail(`admin graph filter failed for user ${filterId}: ${filtered.status}`)

  // Admin users: Referred by column and server-side sorting.
  const sortedUsers = await api(`${base}/api/admin/users?${q}&sort=referred_by&dir=desc&lang=es&limite=5`)
  if (sortedUsers.status === 200 && Array.isArray(sortedUsers.body?.users)) {
    ok(`GET /api/admin/users?sort=referred_by → 200 (${sortedUsers.body.users.length} rows)`)
    if ('referrer_id' in (sortedUsers.body.users[0] || {})) ok('admin users include referrer_id for the Referred by column')
    else fail('admin users lack referrer_id')
  } else {
    fail(`GET /api/admin/users?sort=referred_by → ${sortedUsers.status}`)
  }
  const badSort = await api(`${base}/api/admin/users?${q}&sort=password`)
  if (badSort.status === 400) ok('admin users rejects an unknown sort column (400)')
  else fail(`admin users accepted an unknown sort column: ${badSort.status}`)
  const selfRelation = await api(`${base}/api/admin/referrals/relationship?${q}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ referrer_id: 191, referred_id: 191 }),
  })
  if (selfRelation.status === 400 && /cannot refer themselves/i.test(String(selfRelation.body?.error || ''))) {
    ok('POST /api/admin/referrals/relationship rejects a self-referral (400)')
  } else {
    fail(`POST /api/admin/referrals/relationship self check failed: ${selfRelation.status}`)
  }
  await page.goto(`${base}/en/admin/users`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="sort-referred_by"]', { timeout: 60000 }).catch(() => {})
  const sortButton = await page.$('[data-testid="sort-referred_by"]')
  if (sortButton) {
    await page.click('[data-testid="sort-referred_by"]').catch(() => {})
    const sortedUrl = await page.waitForFunction(() => window.location.search.includes('sort=referred_by'), { timeout: 10000 })
      .then(() => true).catch(() => false)
    if (sortedUrl) ok('admin users page sorts by Referido por and keeps it in the URL')
    else fail('admin users page did not apply the Referido por sort')
  } else {
    fail('admin users page has no Referido por sort header')
  }
  const walletStem = wallet.replace(/^0x/i, '').slice(0, 6)
  for (const term of [walletStem, walletStem.toUpperCase()]) {
    const walletSearch = await api(`${base}/api/admin/users?${q}&search=${encodeURIComponent(term)}&limite=10`)
    const foundWallet = (walletSearch.body?.users || []).some(u =>
      String(u.billetera || '').toLowerCase().includes(walletStem.toLowerCase()))
    if (walletSearch.status === 200 && foundWallet) {
      ok(`GET /api/admin/users?search=${term} finds the user by wallet substring (case-insensitive)`)
    } else {
      fail(`wallet search failed for ${term}: ${walletSearch.status} users=${(walletSearch.body?.users || []).length}`)
    }
  }

  // Admin users: "Send USDT" opens the wallet panel on the Send tab prefilled
  // with the user's wallet and 10% of Platform Score rounded to whole USDT.
  const sendCandidates = await api(`${base}/api/admin/users?${q}&sort=platform_score&dir=desc&limite=50`)
  const sendUser = (sendCandidates.body?.users || []).find(u =>
    u.billetera && Number(u.platform_score) >= 5 &&
    String(u.billetera).toLowerCase() !== wallet.toLowerCase())
  if (sendUser) {
    const expectedAmount = String(Math.round(Number(sendUser.platform_score) * 0.1))
    const searchTerm = sendUser.nusuario || sendUser.nombre || String(sendUser.id)
    await page.goto(`${base}/en/admin/users?search=${encodeURIComponent(searchTerm)}`, { waitUntil: 'domcontentloaded' })
    const sendBtn = await page.waitForSelector(`[data-testid="send-usdt-${sendUser.id}"]`, { timeout: 60000 }).catch(() => null)
    if (sendBtn) {
      await sendBtn.click()
      const panel = await page.waitForSelector('[data-testid="wallet-panel"]', { timeout: 20000 }).catch(() => null)
      if (panel) {
        const fields = await page.evaluate(() => {
          const tab = document.querySelector('[data-testid="wallet-panel-tab-send"]')
          const token = document.querySelector('[data-testid="wallet-panel-token"]')
          const to = document.querySelector('[data-testid="wallet-panel-to"]')
          const amount = document.querySelector('[data-testid="wallet-panel-amount"]')
          return {
            tab: tab?.getAttribute('data-state'),
            token: token?.value,
            to: to?.value,
            amount: amount?.value,
            sent: !!document.querySelector('[data-testid="wallet-panel-sent"]'),
          }
        })
        if (fields.tab === 'active' && fields.token === 'USDT' &&
            String(fields.to || '').toLowerCase() === String(sendUser.billetera).toLowerCase() &&
            fields.amount === expectedAmount && !fields.sent) {
          ok(`admin users Send USDT opens Send tab prefilled (USDT ${expectedAmount}, to ${short(sendUser.billetera)})`)
        } else {
          fail(`admin users Send USDT prefill failed: ${JSON.stringify(fields)} expected amount=${expectedAmount} to=${sendUser.billetera}`)
        }
        await page.$eval('[data-testid="wallet-panel"]', (el) => {
          const btn = Array.from(el.querySelectorAll('button')).find(b => /^(Close|Cerrar)$/i.test((b.textContent || '').trim()))
          if (btn) btn.click()
        }).catch(() => {})
      } else {
        fail('Send USDT action did not open the wallet panel')
      }
    } else {
      fail(`Send USDT action button not found for user ${sendUser.id}`)
    }
  } else {
    fail('no user with wallet and platform_score >= 5 found to test Send USDT')
  }

  // ── Test 3: external contact CRUD ──
  console.log('\n── Test 3: external contact CRUD ──')
  const created = await api(`${base}/api/referral/graph/contacts?${q}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nombre: 'E2E Vecina Rosa', categoria: 'neighbors', etapa: 'pray' }),
  })
  const contactId = created.body?.contact?.id
  if (created.status === 201 && contactId) ok(`POST contact → 201 (#${contactId})`)
  else fail(`POST contact → ${created.status} ${JSON.stringify(created.body).slice(0, 100)}`)

  if (contactId) {
    const patched = await api(`${base}/api/referral/graph/contacts/${contactId}?${q}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ etapa: 'care', categoria: 'family' }),
    })
    if (patched.status === 200 && patched.body?.contact?.etapa === 'care') ok('PATCH contact → 200 (stage updated)')
    else fail(`PATCH contact → ${patched.status}`)
  }

  let branchId = null
  if (contactId) {
    const branch = await api(`${base}/api/referral/graph/contacts?${q}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nombre: 'E2E Rama', categoria: 'friends', etapa: 'share',
        parent_contact_id: contactId,
      }),
    })
    branchId = branch.body?.contact?.id
    const afterBranch = await api(`${base}/api/referral/graph?${q}`)
    const hasBranchEdge = (afterBranch.body?.edges || []).some(
      e => e.from === `contact:${contactId}` && e.to === `contact:${branchId}`,
    )
    if (branch.status === 201 && branchId && hasBranchEdge) {
      ok(`Add branch → 201 (#${branchId}, edge contact:${contactId} → contact:${branchId})`)
    } else {
      fail(`Add branch failed: ${branch.status} branchId=${branchId} edge=${hasBranchEdge}`)
    }
  }

  // ── Test 4: user graph page renders and add form exists ──
  console.log('\n── Test 4: user graph page ──')
  await page.goto(`${base}/en/referrals/graph`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="referral-graph"]', { timeout: 60000 }).catch(() => {})
  const userGraph = await page.$('[data-testid="referral-graph"]')
  const userNodes = await page.$$('[data-testid="referral-graph-node"]')
  const addButton = await page.$('[data-testid="referral-save-and-add"]')
  if (userGraph && userNodes.length > 0 && addButton) {
    ok(`user page renders graph (${userNodes.length} nodes) and focused card action`)
  } else {
    fail('user page did not render graph and focused card action')
  }
  const selfNodeForUi = nodes.find(n => n.role === 'self')
  if (selfNodeForUi) {
    await page.waitForFunction(
      (label) => {
        const panel = document.querySelector('[data-testid="referral-node-panel"]')
        const button = document.querySelector('[data-testid="referral-save-and-add"]')
        return panel?.textContent?.includes(label) &&
          button instanceof HTMLButtonElement && !button.disabled
      },
      { timeout: 15000 },
      selfNodeForUi.label,
    ).catch(() => {})
  }
  const selfFields = await page.$('[data-testid="referral-category-select"]')
  if (!selfFields) ok('self card hides Relationship, Stage and Notes')
  else fail('self card should hide Relationship, Stage and Notes')
  // El botón puede abrir el modal de forma inmediata; reintentar con un click DOM
  // directo por si el primer click llega durante una recarga/re-render.
  let modal = null
  for (let attempt = 0; attempt < 2 && !modal; attempt++) {
    if (attempt === 0) await page.click('[data-testid="referral-save-and-add"]').catch(() => {})
    else await page.$eval('[data-testid="referral-save-and-add"]', el => el.click()).catch(() => {})
    modal = await page.waitForSelector('[data-testid="referral-add-contact-modal"]', { timeout: 8000 }).catch(() => null)
  }
  const modalTitleSelf = await page.$eval('[data-testid="referral-add-contact-title"]', el => el.textContent || '').catch(() => '')
  if (modal && selfNodeForUi && modalTitleSelf.includes(selfNodeForUi.label)) {
    ok(`initial focus is self and add modal names its contact (${modalTitleSelf.trim()})`)
  } else {
    fail(`initial focused add modal failed: ${modalTitleSelf}`)
  }
  await page.click('[data-testid="referral-cancel-add"]').catch(() => {})
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="referral-add-contact-modal"]'),
    { timeout: 5000 },
  ).catch(() => {})
  const nonSelf = nodes.find(n => n.role !== 'self' && n.id)
  if (nonSelf) {
    await page.click(`[data-testid="referral-graph-node"][data-node-id="${nonSelf.id}"]`).catch(() => {})
    await page.waitForFunction(
      (label) => (document.querySelector('[data-testid="referral-node-panel"]')?.textContent || '').includes(label),
      { timeout: 5000 },
      nonSelf.label,
    ).catch(() => {})
    let modalOther = null
    for (let attempt = 0; attempt < 2 && !modalOther; attempt++) {
      if (attempt === 0) await page.click('[data-testid="referral-save-and-add"]').catch(() => {})
      else await page.$eval('[data-testid="referral-save-and-add"]', el => el.click()).catch(() => {})
      modalOther = await page.waitForSelector('[data-testid="referral-add-contact-modal"]', { timeout: 15000 }).catch(() => null)
    }
    const modalTitleOther = await page.$eval('[data-testid="referral-add-contact-title"]', el => el.textContent || '').catch(() => '')
    if (modalTitleOther.includes(nonSelf.label)) {
      ok(`add button remains for focused node and modal names ${nonSelf.label}`)
    } else {
      fail(`focused modal did not name ${nonSelf.label}: ${modalTitleOther}`)
    }
    await page.click('[data-testid="referral-cancel-add"]').catch(() => {})
  }
  const titleText = await page.evaluate(() => document.querySelector('h1')?.textContent || '')
  if (/Oikos Map|Mapa Oikos/i.test(titleText)) ok(`user page title is Oikos Map (${titleText.trim()})`)
  else fail(`unexpected user page title: ${titleText}`)
  const zoomBefore = await page.$eval('[data-testid="referral-graph-zoom-level"]', el => el.textContent).catch(() => '')
  await page.click('[data-testid="referral-graph-zoom-in"]').catch(() => {})
  const zoomAfter = await page.$eval('[data-testid="referral-graph-zoom-level"]', el => el.textContent).catch(() => '')
  if (zoomBefore === '100%' && zoomAfter === '125%') ok('zoom control changes the graph zoom level (100% → 125%)')
  else fail(`zoom control failed: ${zoomBefore} → ${zoomAfter}`)

  // ── Test 5: label a user node in own graph ──
  console.log('\n── Test 5: label a node in own graph ──')
  const referred = nodes.find(n => n.kind === 'user' && n.usuario_id && n.role !== 'self') || selfNode
  if (referred) {
    const aliasName = 'E2E Alias'
    const labeled = await api(`${base}/api/referral/graph/labels?${q}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target_usuario_id: referred.usuario_id, alias: aliasName,
        categoria: 'friends', etapa: 'share',
      }),
    })
    const afterLabel = await api(`${base}/api/referral/graph?${q}`)
    const nodeAfter = (afterLabel.body?.nodes || []).find(n => n.usuario_id === referred.usuario_id)
    const label = nodeAfter?.labels?.[0]
    if (labeled.status === 200 && label?.etapa === 'share' && label?.categoria === 'friends') {
      ok(`PUT label → 200 and graph exposes stage/category for user ${referred.usuario_id}`)
    } else {
      fail(`PUT label failed: ${labeled.status}`)
    }
    if (nodeAfter?.label === aliasName && nodeAfter?.alias === aliasName && label?.alias === aliasName) {
      ok(`private alias is shown on the Oikos node (${aliasName})`)
    } else {
      fail(`private alias was not applied to the node: ${nodeAfter?.label} / ${nodeAfter?.alias} / ${label?.alias}`)
    }
    const cleared = await api(`${base}/api/referral/graph/labels?${q}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target_usuario_id: referred.usuario_id, alias: null, categoria: 'friends', etapa: 'share' }),
    })
    const afterClear = await api(`${base}/api/referral/graph?${q}`)
    const nodeCleared = (afterClear.body?.nodes || []).find(n => n.usuario_id === referred.usuario_id)
    if (cleared.status === 200 && nodeCleared?.label !== aliasName) ok('alias can be cleared and node falls back to the account label')
    else fail(`alias clear failed: ${cleared.status} label=${nodeCleared?.label}`)
  } else {
    fail('no referred user node to label in the local seed')
  }

  // ── Test 6: private alias field and node label in the Oikos Map UI ──
  console.log('\n── Test 6: Oikos alias UI ──')
  if (referred) {
    const aliasUi = 'Alias E2E UI'
    await page.goto(`${base}/en/referrals/graph`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('[data-testid="referral-graph-node"]', { timeout: 60000 }).catch(() => {})
    const nodeSelector = `[data-testid="referral-graph-node"][data-node-id="${referred.id}"]`
    await page.waitForSelector(nodeSelector, { timeout: 30000 }).catch(() => {})
    await page.$eval(nodeSelector, el => {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    }).catch(() => {})
    const aliasInput = await page.waitForSelector('[data-testid="referral-alias-input"]', { timeout: 15000 }).catch(() => null)
    if (aliasInput) ok('Oikos node panel shows the Alias field for a user node')
    else fail('Oikos node panel has no Alias field')
    if (aliasInput) {
      await page.$eval('[data-testid="referral-alias-input"]', (el, value) => {
        const input = el
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        setter.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      }, aliasUi)
      await page.click('[data-testid="referral-save"]').catch(() => {})
      const labelShowsAlias = await page.waitForFunction((sel, alias) => {
        const g = document.querySelector(sel)
        return !!g && Array.from(g.querySelectorAll('text')).some(t => (t.textContent || '').includes(alias))
      }, { timeout: 15000 }, nodeSelector, aliasUi).then(() => true).catch(() => false)
      if (labelShowsAlias) ok(`Oikos graph node shows the private alias (${aliasUi})`)
      else fail('Oikos graph node did not show the saved alias')
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.waitForSelector('[data-testid="referral-graph-node"]', { timeout: 60000 }).catch(() => {})
      const aliasPersisted = await page.waitForFunction((sel, alias) => {
        const g = document.querySelector(sel)
        return !!g && Array.from(g.querySelectorAll('text')).some(t => (t.textContent || '').includes(alias))
      }, { timeout: 15000 }, nodeSelector, aliasUi).then(() => true).catch(() => false)
      if (aliasPersisted) ok('private alias persists on the Oikos node after reload')
      else fail('private alias did not persist after reload')
    }
    await api(`${base}/api/referral/graph/labels?${q}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target_usuario_id: referred.usuario_id, alias: null, categoria: 'friends', etapa: 'share' }),
    })
  } else {
    fail('no referred user node to test the alias UI')
  }

  if (branchId) {
    const deletedBranch = await api(`${base}/api/referral/graph/contacts/${branchId}?${q}`, { method: 'DELETE' })
    if (deletedBranch.status === 200) ok('DELETE branch → 200')
    else fail(`DELETE branch → ${deletedBranch.status}`)
  }
  if (contactId) {
    const deleted = await api(`${base}/api/referral/graph/contacts/${contactId}?${q}`, { method: 'DELETE' })
    if (deleted.status === 200) ok('DELETE contact → 200')
    else fail(`DELETE contact → ${deleted.status}`)
  }

  await browser.close()
  const elapsed = ((performance.now() - t0) / 1000).toFixed(1)
  const failures = summary(t0)
  console.log(`\n${failures} failures | ${elapsed}s`)
  process.exit(failures > 0 ? 1 : 0)
}

main().catch(e => { console.error('FATAL:', e); process.exit(1) })
