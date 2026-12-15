// Registro local de billeteras creadas por los specs
// (https://github.com/pasosdeJesus/learn.tg/issues/161).
//
// Los specs que antes generaban una billetera por corrida la dejan aquí, con su
// rol, la fecha y el **estado observado** en el sitio de pruebas. Así las corridas
// siguientes saben qué billetera sirve para cada caso:
//
//   - sólo algunas pruebas pueden repetirse con la misma cuenta (por ejemplo mirar
//     las guías de un curso ya comprado);
//   - las pruebas que avanzan estado (pagar becas, comprar el curso GD, completar
//     guías, cerrar el ciclo de un clúster) necesitan una cuenta nueva o saber qué
//     le falta a la existente, y dejan el rastro aquí para no reutilizarla a ciegas.
//
// Campos principales por fila:
//   privateKey, address, role, note, createdAt, updatedAt, lastUsedAt
//   userId, profileScore, profileVerifiedAt, paisId, religionId, positionIsraelGaza
//   churchId, churchName, churchRelationship, churchVerified, churchVerifiedAt
//   hasGdCourse, gdCoursePurchasedAt, pastorBonusAt
//   gdGuidesCompleted        // { [prefix]: { done, total } } por curso
//   gdGuidesCompletedAt
//   gdClusterId, gdClusterRole, gdClusterState, gdClusterJoinedAt,
//   gdClusterLeftAt, gdClusterWallet, gdClusterCompletedAt, clusterCompletedAt
//   linkedTo                 // billetera principal de la misma cuenta, si es enlazada
//   referredByUserId         // pastor que lo invitó, cuando aplica
//
// El archivo vive en `apps/.e2e-wallets.local.json`, **fuera de git** (ver
// `.gitignore`). Solo testnet: nunca claves de mainnet. `E2E_WALLETS_REGISTRY`
// permite apuntar a otro archivo en pruebas del propio ayudante.

import * as fs from 'fs'
import * as path from 'path'

function registryPath() {
  return process.env.E2E_WALLETS_REGISTRY || path.join(process.cwd(), '..', '.e2e-wallets.local.json')
}

function readRegistry() {
  const file = registryPath()
  if (!fs.existsSync(file)) return []
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    return Array.isArray(data) ? data : []
  } catch {
    return []
  }
}

function writeRegistry(rows) {
  fs.writeFileSync(registryPath(), `${JSON.stringify(rows, null, 2)}\n`)
}

/**
 * Guarda la billetera (idempotente por dirección) y devuelve su fila.
 * Conserva los campos existentes y mezcla los nuevos; `role` y `note` sólo se
 * pisan cuando se pasan explícitamente.
 * @param {{ privateKey?: string, address: string, role?: string, note?: string }} wallet
 */
export function rememberWallet({ privateKey, address, role, note, ...fields }) {
  const rows = readRegistry()
  const key = String(address).toLowerCase()
  const existing = rows.find((row) => String(row.address).toLowerCase() === key)
  const now = new Date().toISOString()
  if (existing) {
    if (privateKey && !existing.privateKey) existing.privateKey = privateKey
    if (role) existing.role = role
    if (note) existing.note = note
    Object.assign(existing, fields)
    existing.updatedAt = now
  } else {
    rows.push({
      privateKey,
      address,
      role: role || 'member',
      note: note || '',
      ...fields,
      createdAt: now,
      updatedAt: now,
    })
  }
  writeRegistry(rows)
  return rows.find((row) => String(row.address).toLowerCase() === key)
}

/** Fila de una billetera del registro, o `null`. */
export function getWallet(address) {
  const key = String(address || '').toLowerCase()
  return readRegistry().find((row) => String(row.address).toLowerCase() === key) || null
}

export function listWallets() {
  return readRegistry()
}

/**
 * ¿La billetera está en un clúster activo (no salió, no se disolvió y no cerró
 * el ciclo)? Los campos pueden faltar en filas viejas: se tratan como libres.
 */
export function walletHasActiveCluster(row) {
  if (!row?.gdClusterId) return false
  if (row.gdClusterLeftAt || row.clusterCompletedAt) return false
  return !['left', 'disbanded', 'answered'].includes(row.gdClusterState)
}

/**
 * Billeteras `member` más antiguas (religión 2 por defecto, que es lo que exige
 * el curso GD). Sirven para promoverlas a pastor de una iglesia nueva.
 */
export function oldestMembers({ count = 3, religionId = 2 } = {}) {
  return readRegistry()
    .filter((row) => row.role === 'member' && (!row.religionId || row.religionId === religionId))
    .filter((row) => !row.clusterCompletedAt && !walletHasActiveCluster(row))
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    .slice(0, count)
}

/**
 * Billetera libre para una prueba de pastor: la más antigua del registro.
 *
 * Con `{ withGdCourse: true }` prefiere una que ya compró el curso GD (las registra
 * `premium-course-checkout`), porque los specs de clúster no pueden crear el clúster
 * sin el curso y de otro modo quedan en `[SKIP]` (2026-11-15). Las que están en un
 * clúster activo se dejan para el final (el fixture intentará salir o disolverlo).
 */
export function oldestFreeWallet({ withGdCourse = false } = {}) {
  const byFreeCluster = (a, b) =>
    Number(walletHasActiveCluster(a)) - Number(walletHasActiveCluster(b)) ||
    String(a.createdAt).localeCompare(String(b.createdAt))
  if (withGdCourse) {
    const buyers = readRegistry()
      .filter((row) => row.hasGdCourse === true && !row.clusterCompletedAt)
      .sort(byFreeCluster)
    if (buyers[0]) return buyers[0]
  }
  const members = oldestMembers({ count: 50 }).sort(byFreeCluster)
  return members[0] || null
}

/**
 * Billeteras de un rol, de la más reciente a la más antigua, para reutilizarlas
 * antes de crear una nueva (`markWalletUsed` deja el rastro de la última corrida).
 */
export function recentByRole(role, { count = 3 } = {}) {
  return readRegistry()
    .filter((row) => row.role === role)
    .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)))
    .slice(0, count)
}

/** Deja rastro del último uso y de los campos observados (perfil, iglesia, clúster…). */
export function markWalletUsed(address, patch = {}) {
  const rows = readRegistry()
  const key = String(address).toLowerCase()
  const row = rows.find((entry) => String(entry.address).toLowerCase() === key)
  if (!row) return null
  const now = new Date().toISOString()
  Object.assign(row, patch, { lastUsedAt: now, updatedAt: now })
  writeRegistry(rows)
  return row
}

/** Marca que una billetera salió de su clúster (sin tocar a los demás puestos). */
export function markClusterLeft(address, patch = {}) {
  return markWalletUsed(address, {
    gdClusterState: 'left',
    gdClusterLeftAt: new Date().toISOString(),
    ...patch,
  })
}

/**
 * Marca como disuelto el clúster que tenían las filas con `gdClusterId` (todas
 * las que el registro conozca). Las iglesias que ya cerraron el ciclo conservan
 * `answered`/`clusterCompletedAt`.
 */
export function markClusterDisbanded(clusterId, { state = 'disbanded' } = {}) {
  if (!clusterId) return 0
  const rows = readRegistry()
  const now = new Date().toISOString()
  let changed = 0
  for (const row of rows) {
    if (String(row.gdClusterId ?? '') !== String(clusterId)) continue
    if (row.clusterCompletedAt) {
      row.gdClusterState = row.gdClusterState || 'answered'
    } else {
      row.gdClusterState = state
      row.gdClusterLeftAt = now
    }
    row.updatedAt = now
    changed++
  }
  if (changed) writeRegistry(rows)
  return changed
}
