#!/usr/bin/env node
// E2E: el menú ☰ de dos niveles (https://github.com/pasosdeJesus/learn.tg/issues/161 §15).
//
// Comprueba por la interfaz que cada grupo (Mi cuenta, Cursos, GdCluster/Redgd,
// learn.tg) se abre, que lo que no aplica al visitante no se muestra (sin sesión no
// hay Mi cuenta; sin el curso no hay Curso) y que el grupo GdCluster (inglés) o Redgd
// (español) sólo aparece a quien el servidor ya le ofrece el curso (R-#194: cristiano
// que declaró `position_israel_gaza = 'no'`) o a un cristiano cuya iglesia está en un
// clúster. La entrada al clúster sólo existe para un pastor no sionista (a
// `/[lang]/cluster`) o para un cristiano de una iglesia en un clúster (a la página
// pública `/[lang]/clusters/[slug]`).
//
// Ejecución:
//   CHROME_PATH=/usr/local/bin/chrome E2E_WALLET=TEST_PASTOR1 \
//   IPDES=learn.tg PUERTOPRU=9001 CHAIN_ID=11142220 \
//   node e2e/specs/header-navigation.spec.mjs

import {
  fail, initTestEnv, launchBrowser, newPage, ok, resetFailures, resolveSiteTarget, summary,
} from '@pasosdejesus/m/e2e'
import { setupE2EAuth } from '../helpers/e2e-auth.mjs'
import { loadSelectedWallet } from '../helpers/e2e-wallet.mjs'

const LANG = process.env.E2E_LANG === 'es' ? 'es' : 'en'

/** Abre el menú ☰ y espera a que React pinte los grupos (el invitado es lento). */
async function openMenu(page, { attempts = 4 } = {}) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const found = await page.evaluate(() => {
      const button = Array.from(document.querySelectorAll('button'))
        .find((b) => (b.getAttribute('aria-label') || '') === 'Menu')
      if (!button) return false
      button.click()
      return true
    })
    for (let wait = 0; wait < 10; wait++) {
      await new Promise((resolve) => setTimeout(resolve, 300))
      const painted = await page.evaluate(
        () => document.querySelectorAll('[data-testid^="menu-group-"]').length,
      )
      if (found && painted > 0) return true
    }
  }
  return false
}

/** Grupos presentes en el menú abierto. */
async function menuGroups(page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('[data-testid^="menu-group-"]')).map((el) => ({
      id: String(el.getAttribute('data-testid')).replace('menu-group-', ''),
      expanded: el.getAttribute('aria-expanded') === 'true',
      label: (el.textContent || '').trim(),
    })),
  )
}

/** Abre un grupo y devuelve los hrefs de sus entradas. */
async function openGroup(page, id) {
  const exists = await page.evaluate((groupId) => {
    const group = document.querySelector(`[data-testid="menu-group-${groupId}"]`)
    if (!group) return false
    if (group.getAttribute('aria-expanded') !== 'true') group.click()
    return true
  }, id)
  if (!exists) return null
  await new Promise((resolve) => setTimeout(resolve, 500))
  return page.evaluate((groupId) => {
    const list = document.getElementById(`menu-group-${groupId}`)
    if (!list) return []
    return Array.from(list.querySelectorAll('a')).map((a) => a.getAttribute('href'))
  }, id)
}

async function main() {
  const t0 = performance.now()
  resetFailures()

  if (!process.env.IPDES) process.env.IPDES = 'learn.tg'
  if (!process.env.PUERTOPRU) process.env.PUERTOPRU = '9001'
  if (!process.env.CHAIN_ID) process.env.CHAIN_ID = '11142220'

  const env = await initTestEnv()
  const { base } = resolveSiteTarget(env)
  const browser = await launchBrowser(env.headless)

  try {
    // ── 1. Invitado ────────────────────────────────────────────────────
    console.log('\n── 1. Invitado: Cursos y learn.tg, sin Mi cuenta ni GDCluster ──')
    const guest = await newPage(browser, undefined, env.timeout)
    await guest.goto(`${base}/${LANG}`, { waitUntil: 'domcontentloaded' })
    const guestOpened = await openMenu(guest)
    if (!guestOpened) fail('sin botón de menú')
    const guestGroups = await menuGroups(guest)
    const guestIds = guestGroups.map((g) => g.id)
    if (guestIds.includes('courses') && guestIds.includes('learntg')) {
      ok(`grupos del invitado: ${guestIds.join(', ')}`)
    } else {
      fail(`faltan grupos del invitado: ${JSON.stringify(guestGroups)}`)
    }
    if (guestIds.includes('account')) fail('el invitado no debería ver "Mi cuenta"')
    if (guestIds.includes('gdcluster')) fail('el invitado no debería ver GDCluster')

    const guestCourses = await openGroup(guest, 'courses')
    if ((guestCourses || []).includes(`/${LANG}`)) ok(`Cursos se abre con ${guestCourses.length} enlace(s)`)
    else fail(`Cursos no se abrió: ${JSON.stringify(guestCourses)}`)

    const guestLearn = await openGroup(guest, 'learntg')
    if ((guestLearn || []).some((href) => href?.endsWith('/leaderboard'))) {
      ok(`learn.tg se abre con ${guestLearn.length} enlace(s)`)
    } else {
      fail(`learn.tg no se abrió: ${JSON.stringify(guestLearn)}`)
    }
    await guest.close()

    // ── 2. Con sesión ──────────────────────────────────────────────────
    console.log('\n── 2. Con sesión: Mi cuenta y, si aplica, GDCluster ──')
    const creds = loadSelectedWallet()
    if (!creds) {
      console.log('  [SKIP] sin billetera en apps/.env (PRIVATE_KEY) para iniciar sesión')
      const failures = summary(t0)
      await browser.close()
      process.exit(failures > 0 ? 1 : 0)
    }
    const page = await newPage(browser, creds.address, env.timeout)
    await setupE2EAuth(page, creds.address, creds.pk, process.env.CHAIN_ID, base)
    await page.goto(`${base}/${LANG}`, { waitUntil: 'domcontentloaded' })
    // El header pregunta perfil, catálogo y estado de clúster: se le deja responder.
    await new Promise((resolve) => setTimeout(resolve, 2500))

    await openMenu(page)
    const groups = await menuGroups(page)
    const ids = groups.map((g) => g.id)
    if (ids.includes('account')) ok('grupo "Mi cuenta" presente con sesión')
    else fail(`sin "Mi cuenta" con sesión: ${JSON.stringify(groups)}`)

    const account = await openGroup(page, 'account')
    if ((account || []).some((href) => href?.endsWith('/profile'))) {
      ok(`Mi cuenta se abre con ${account.length} enlace(s)`)
    } else {
      fail(`Mi cuenta no se abrió: ${JSON.stringify(account)}`)
    }

    let profile = null
    for (let attempt = 0; attempt < 5 && !profile; attempt++) {
      profile = await page.evaluate(async (wallet) => {
        const res = await fetch(`/api/profile?walletAddress=${wallet}`)
        return res.ok ? res.json() : null
      }, creds.address)
      if (!profile) await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    const offered = Number(profile?.religion_id) === 2 && profile?.position_israel_gaza === 'no'
    const pastorNonZionist = offered && profile?.church_relationship === 'pastor'
    const clusterSlug =
      Number(profile?.religion_id) === 2 && typeof profile?.church_cluster_slug === 'string'
        ? profile.church_cluster_slug.trim()
        : ''
    const expectedClusterHref = pastorNonZionist
      ? `/${LANG}/cluster`
      : clusterSlug
        ? `/${LANG}/clusters/${encodeURIComponent(clusterSlug)}`
        : null
    const expectedGdGroup = offered || !!expectedClusterHref

    if (ids.includes('gdcluster')) {
      const gd = await openGroup(page, 'gdcluster')
      if (!expectedGdGroup) {
        fail(`GDCluster no debería aparecer para este perfil: ${JSON.stringify(gd)}`)
      } else {
        ok(`GDCluster se abre con ${gd.length} enlace(s): ${gd.join(', ')}`)
      }
      if (offered && (gd || []).some((href) => href?.includes('/gdcluster/ranking'))) {
        ok('el ranking está en el grupo ofrecido')
      } else if (offered) {
        fail(`falta el ranking en GDCluster: ${JSON.stringify(gd)}`)
      }
      const hasClusterHref = (gd || []).some(
        (href) => href?.endsWith('/cluster') || href?.includes('/clusters/'),
      )
      if (expectedClusterHref) {
        if ((gd || []).includes(expectedClusterHref)) {
          ok(`la entrada al clúster apunta a ${expectedClusterHref}`)
        } else {
          fail(`la entrada al clúster debería apuntar a ${expectedClusterHref}: ${JSON.stringify(gd)}`)
        }
      } else if (hasClusterHref) {
        fail(`este perfil no debería ver la entrada al clúster: ${JSON.stringify(gd)}`)
      } else {
        ok('la entrada al clúster está oculta para este perfil')
      }
    } else {
      // R-#194: a quien no se le ofrece el curso tampoco se le muestra la sección,
      // salvo que su iglesia pertenezca a un clúster.
      if (!expectedGdGroup) ok('sin GDCluster: al perfil no se le ofrece el curso ni clúster')
      else fail('el perfil califica para la sección GDCluster pero no aparece')
    }

    if (ids.includes('courses') || ids.includes('learntg')) {
      ok(`grupos disponibles: ${ids.join(', ')}`)
    } else {
      fail(`menú sin los grupos básicos: ${JSON.stringify(groups)}`)
    }
  } finally {
    await browser.close()
  }

  const failures = summary(t0)
  process.exit(failures > 0 ? 1 : 0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
