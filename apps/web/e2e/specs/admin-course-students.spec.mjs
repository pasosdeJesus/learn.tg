// E2E (R-#315): admin course roster with country/religion filters, WhatsApp
// and email.
//
// Exercises:
//   - `/api/admin/users` and `/api/admin/courses` are admin-only;
//   - `/api/admin/courses` lists courses with a numeric student count;
//   - `/api/admin/users?courseId=…` returns the roster fields `whatsapp` and
//     `religion_nombre` (and rejects an invalid filter with 400);
//   - country/religion filters combine with the course filter;
//   - `/{lang}/admin/users` shows the course, country and religion selects,
//     keeps the filters from the URL and shows the WhatsApp/Religion columns.
//
// Execution (dev site):
//   CHROME_PATH=/usr/local/bin/chrome make test-e2e-spec SPEC=admin-course-students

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

async function navAndWait(page, url, timeout) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout })
      break
    } catch (e) {
      if (attempt === 2) throw e
      await new Promise(r => setTimeout(r, 3000))
    }
  }
}

async function main() {
  const t0 = performance.now()
  resetFailures()

  const creds = loadEnvCredentials()
  if (!creds) { console.error('Credentials not found in .env'); process.exit(1) }
  process.env.TEST_PRIVATE_KEY = creds.pk

  if (!process.env.IPDES) process.env.IPDES = 'learn.tg'
  if (!process.env.PUERTOPRU) process.env.PUERTOPRU = '9001'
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
    fail(`The .env wallet is not a verifier here (NEXT_PUBLIC_VERIFIER_WALLET=${creds.verifierAddr})`)
    const failures = summary(t0)
    process.exit(failures > 0 ? 1 : 0)
  }

  const browser = await launchBrowser(env.headless)
  const page = await browser.newPage()
  await page.setDefaultNavigationTimeout(180000)
  await setupE2EAuth(page, wallet, creds.pk, chainId, base)

  const api = (url) => page.evaluate(async (u) => {
    const r = await fetch(u)
    return { status: r.status, body: await r.json().catch(() => ({})) }
  }, url)

  // ── Test 1: admin-only ──
  console.log('\n── Test 1: admin-only ──')
  const noAuthCourses = await api(`${base}/api/admin/courses`)
  if ([401, 403].includes(noAuthCourses.status)) ok(`/api/admin/courses without auth → ${noAuthCourses.status}`)
  else fail(`/api/admin/courses without auth → ${noAuthCourses.status} (expected 403)`)
  const noAuthUsers = await api(`${base}/api/admin/users?courseId=10`)
  if ([401, 403].includes(noAuthUsers.status)) ok(`/api/admin/users?courseId without auth → ${noAuthUsers.status}`)
  else fail(`/api/admin/users?courseId without auth → ${noAuthUsers.status} (expected 403)`)

  // ── Test 2: courses list ──
  console.log('\n── Test 2: admin courses list ──')
  const coursesRes = await api(`${base}/api/admin/courses?${q}`)
  if (coursesRes.status !== 200 || !Array.isArray(coursesRes.body?.courses)) {
    fail(`/api/admin/courses → ${coursesRes.status}`)
    await browser.close()
    const failures = summary(t0)
    process.exit(failures > 0 ? 1 : 0)
  }
  const courses = coursesRes.body.courses
  const countsOk = courses.every(c => c.id != null && typeof c.students === 'number' && c.students >= 0)
  if (countsOk) ok(`/api/admin/courses: 200, ${courses.length} course(s) with numeric student counts`)
  else fail('/api/admin/courses: a course lacks a numeric students count')

  const course = courses.find(c => c.students > 0) || courses[0]
  if (!course) {
    fail('no course available for the roster test')
    await browser.close()
    const failures = summary(t0)
    process.exit(failures > 0 ? 1 : 0)
  }

  // ── Test 3: roster filters and fields ──
  console.log('\n── Test 3: users filters and contact fields ──')
  const usersRes = await api(`${base}/api/admin/users?courseId=${course.id}&${q}`)
  if (usersRes.status !== 200 || !Array.isArray(usersRes.body?.users)) {
    fail(`/api/admin/users?courseId=${course.id} → ${usersRes.status}`)
  } else {
    const users = usersRes.body.users
    const fieldsOk = users.every(u => 'whatsapp' in u && 'religion_nombre' in u && 'email' in u)
    if (fieldsOk) ok(`course #${course.id}: 200, ${users.length} row(s) with whatsapp, email and religion_nombre fields`)
    else fail('one or more rows lack whatsapp/email/religion_nombre')

    const first = users.find(u => u.pais_id != null || u.religion_id != null) || {}
    const paisId = first.pais_id || 694
    const religionId = first.religion_id || 2
    const filtered = await api(
      `${base}/api/admin/users?courseId=${course.id}&pais_id=${paisId}&religion_id=${religionId}&${q}`,
    )
    if (filtered.status === 200 && Array.isArray(filtered.body?.users)) {
      ok(`combined filters (course #${course.id}, country ${paisId}, religion ${religionId}): 200, ${filtered.body.users.length} row(s)`)
    } else {
      fail(`combined filters → ${filtered.status}`)
    }
  }
  const invalid = await api(`${base}/api/admin/users?courseId=abc&${q}`)
  if (invalid.status === 400) ok('invalid course filter → 400')
  else fail(`invalid course filter → ${invalid.status} (expected 400)`)

  // ── Test 4: UI filters and columns ──
  console.log('\n── Test 4: admin users page ──')
  const firstForUi = (usersRes.body?.users || []).find(u => u.pais_id != null || u.religion_id != null) || {}
  const uiPais = firstForUi.pais_id || 694
  const uiReligion = firstForUi.religion_id || 2
  await navAndWait(
    page,
    `${base}/en/admin/users?courseId=${course.id}&pais_id=${uiPais}&religion_id=${uiReligion}`,
    180000,
  )
  let pageReady = false
  for (let i = 0; i < 30 && !pageReady; i++) {
    await new Promise(r => setTimeout(r, 1000))
    pageReady = await page.evaluate(() => !!document.querySelector('[data-testid="course-filter"]'))
  }
  if (!pageReady) {
    fail('the admin users page filters did not render')
  } else {
    const ui = await page.evaluate(() => ({
      course: document.querySelector('[data-testid="course-filter"]')?.value,
      country: document.querySelector('[data-testid="country-filter"]')?.value,
      religion: document.querySelector('[data-testid="religion-filter"]')?.value,
      headers: document.body.textContent || '',
      url: window.location.search,
    }))
    if (ui.course === String(course.id)) ok(`course filter preloaded from URL (${ui.course})`)
    else fail(`course filter value ${ui.course} (expected ${course.id})`)
    if (ui.country === String(uiPais) && ui.religion === String(uiReligion)) {
      ok(`country/religion filters preloaded from URL (${uiPais}/${uiReligion})`)
    } else {
      fail(`country/religion filters = ${ui.country}/${ui.religion} (expected ${uiPais}/${uiReligion})`)
    }
    if (/WhatsApp/i.test(ui.headers) && /Religion/i.test(ui.headers)) {
      ok('admin users table shows WhatsApp and Religion columns')
    } else {
      fail('admin users table does not show WhatsApp/Religion columns')
    }
    if (ui.url.includes(`courseId=${course.id}`) && ui.url.includes(`pais_id=${uiPais}`) && ui.url.includes(`religion_id=${uiReligion}`)) {
      ok('filters are kept in the URL')
    } else {
      fail(`URL did not keep the filters: ${ui.url}`)
    }
  }

  await browser.close()
  const elapsed = ((performance.now() - t0) / 1000).toFixed(1)
  const failures = summary(t0)
  console.log(`\n${failures} failures | ${elapsed}s`)
  process.exit(failures > 0 ? 1 : 0)
}

main().catch(e => { console.error('FATAL:', e); process.exit(1) })
