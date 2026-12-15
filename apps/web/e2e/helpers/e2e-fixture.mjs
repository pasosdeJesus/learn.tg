// Siembra de un pastor para los specs del clúster
// (https://github.com/pasosdeJesus/learn.tg/issues/161).
//
// La billetera verificadora **no** es pastor: siembra (país, religión, ciudad de
// culto, iglesia y rol) actuando con su propia sesión, y el pastor queda como una
// billetera distinta. El curso GD se compra por la interfaz con
// `premium-course-checkout` (así se prueba también la UI). Los mismos tres pastores
// de `apps/.env` se reutilizan en cada corrida.

import { markWalletUsed, rememberWallet } from './e2e-wallets-registry.mjs'

export const GD_COURSE_ID = 10

/**
 * Llama a la API desde la sesión de una página.
 *
 * `multipart: { side, walletAddress, file }` (con `file` en base64) envía el
 * formulario que espera `/api/cluster/[id]/document`; el resto de llamadas van en JSON.
 */
export async function apiOn(page, path, init = {}) {
  return page.evaluate(
    async (args) => {
      const { multipart, ...rest } = args.init || {}
      let body = rest.body
      let headers = { ...(rest.headers || {}) }
      if (multipart) {
        const form = new FormData()
        for (const [key, value] of Object.entries(multipart)) {
          if (key !== 'file') {
            form.append(key, value)
            continue
          }
          const binary = atob(value)
          const bytes = new Uint8Array(binary.length)
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
          form.append('file', new Blob([bytes], { type: 'application/pdf' }), 'document.pdf')
        }
        body = form
      } else if (typeof body === 'string') {
        headers['Content-Type'] = 'application/json'
      }
      const res = await fetch(args.path, { ...rest, body, headers })
      let json = null
      try { json = await res.json() } catch { json = null }
      return { status: res.status, body: json }
    },
    { path, init },
  )
}

/**
 * Deja la billetera lista para formar parte de un clúster:
 * país/religión/ciudad de culto verificada, iglesia propia, rol `pastor` y curso
 * GD pagado. Idempotente: si ya está listo, no crea nada.
 *
 * @param {object} args
 * @param {import('puppeteer').Page} args.verifierPage sesión de la verificadora
 * @param {string} args.verifierAddress billetera de esa sesión
 * @param {import('puppeteer').Page} args.pastorPage sesión del pastor
 * @param {{ pk: string, address: string }} args.pastor
 * @param {string} [args.churchName]
 * @param {number} [args.countryId]
 */
export async function ensurePastorFixture({
  verifierPage,
  verifierAddress,
  pastorPage,
  pastor,
  churchName,
  countryId = 694,
  // Los puestos de un clúster tienen que ser **iglesias distintas**: si se reutiliza la
  // iglesia que el perfil ya tenía y otro puesto comparte esa iglesia, la invitación
  // responde 422 `already_in_cluster` y el fixture no forma el clúster (medido 2026-11-23).
  // Con `churchName` se crea (idempotente por nombre) una iglesia propia para el puesto.
  ownChurch = false,
}) {
  const log = []
  const admin = (path, init) =>
    apiOn(verifierPage, path.includes('?') ? `${path}&wallet=${verifierAddress}` : `${path}?wallet=${verifierAddress}`, init)

  const profile = await apiOn(pastorPage, `/api/profile?walletAddress=${pastor.address}`)
  const userId = profile.body?.id
  if (!userId) {
    const cookies = await pastorPage.cookies().catch(() => [])
    const stored = await pastorPage.evaluate(() => localStorage.getItem('learn.tg.sessionAddress')).catch(() => null)
    throw new Error(
      `el pastor ${pastor.address.slice(0, 10)} no tiene perfil: no pudo iniciar sesión ` +
      `(HTTP ${profile.status} ${JSON.stringify(profile.body).slice(0, 160)}; ` +
      `cookies=${cookies.map((c) => `${c.name}@${c.domain}${c.httpOnly ? '(h)' : ''}`).join(',') || 'ninguna'}; ` +
      `stored=${stored ? String(stored).slice(0, 10) : 'ninguna'})`,
    )
  }
  log.push(`perfil #${userId}`)

  await admin(`/api/admin/user/${userId}`, {
    method: 'PATCH',
    body: JSON.stringify({
      pais_id: countryId,
      religion_id: 2,
      position_israel_gaza: 'no',
      verified_place_of_worship_location: 'Freetown, Sierra Leone',
    }),
  })

  let churchId = profile.body?.church_id
  if (!churchId) {
    const name = churchName || `E2E Church ${pastor.address.slice(2, 8)}`
    const created = await admin('/api/admin/churches', {
      method: 'POST',
      body: JSON.stringify({ name, country_id: countryId, city_name: 'Freetown' }),
    })
    churchId = created.body?.church?.id
    if (!churchId) throw new Error(`no se pudo crear la iglesia (${created.status})`)
    log.push(`iglesia #${churchId}`)
  }

  const promote = async (targetChurchId) => {
    const res = await admin(`/api/admin/user/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify({ church_id: targetChurchId, church_relationship: 'pastor' }),
    })
    return res
  }

  if (ownChurch && churchName && profile.body?.church_name !== churchName) {
    // Iglesia propia del puesto; si ya existe con ese nombre, se reutiliza (idempotente).
    const created = await admin('/api/admin/churches', {
      method: 'POST',
      body: JSON.stringify({ name: churchName, country_id: countryId, city_name: 'Freetown' }),
    })
    const ownId = created.body?.church?.id
    if (ownId) {
      churchId = ownId
      log.push(`iglesia propia #${ownId}`)
    }
  }

  let promoted = await promote(churchId)
  let current = await apiOn(pastorPage, `/api/profile?walletAddress=${pastor.address}`)
  // Una iglesia ya tiene pastor principal (409) o el rol no quedó: se crea una iglesia
  // sólo para esta corrida. Antes se seguía adelante y el pastor fallaba después con un
  // 403 "Only pastors can create clusters" que no decía nada (medido 2026-11-14).
  if (current.body?.church_relationship !== 'pastor') {
    const name = `${churchName || 'E2E'} ${pastor.address.slice(2, 8)} ${Date.now().toString(36)}`
    const created = await admin('/api/admin/churches', {
      method: 'POST',
      body: JSON.stringify({ name, country_id: countryId, city_name: 'Freetown' }),
    })
    churchId = created.body?.church?.id
    if (!churchId) {
      throw new Error(`no se pudo crear la iglesia para el pastor (${created.status} ${JSON.stringify(created.body)})`)
    }
    log.push(`iglesia nueva #${churchId}`)
    promoted = await promote(churchId)
    current = await apiOn(pastorPage, `/api/profile?walletAddress=${pastor.address}`)
  }
  if (current.body?.church_relationship !== 'pastor') {
    throw new Error(
      `el perfil no quedó como pastor principal (rol=${current.body?.church_relationship}, iglesia=${current.body?.church_id}, PATCH=${promoted.status} ${JSON.stringify(promoted.body)})`,
    )
  }
  log.push('rol pastor')

  // El curso GD se compra **por la interfaz** con `premium-course-checkout`
  // (la app calcula el destinatario; no hace falta conocer la billetera que cobra).
  const mine = await apiOn(pastorPage, `/api/courses/premium/mine?walletAddress=${pastor.address}`)
  const owns = (mine.body?.courses || []).some((row) => Number(row.course_id) === GD_COURSE_ID)
  log.push(owns ? 'curso GD ya pagado' : 'curso GD pendiente (lo compra premium-course-checkout)')

  const profileScore = Number(current.body?.profilescore ?? profile.body?.profilescore)
  const state = {
    userId,
    paisId: countryId,
    religionId: 2,
    positionIsraelGaza: 'no',
    churchId,
    churchName: current.body?.church_name || churchName || null,
    churchRelationship: 'pastor',
    ...(Number.isFinite(profileScore) ? { profileScore } : {}),
    ...(owns ? { hasGdCourse: true } : {}),
  }
  const pk = pastor.pk || pastor.privateKey
  const wallet = pk
    ? rememberWallet({ privateKey: pk, address: pastor.address, role: 'pastor', ...state })
    : markWalletUsed(pastor.address, state)

  return {
    userId,
    churchId,
    churchName: state.churchName,
    profileScore: state.profileScore,
    ownsGdCourse: owns,
    steps: log,
    wallet,
  }
}
