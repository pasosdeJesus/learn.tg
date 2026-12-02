import { createHash } from 'node:crypto'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Kysely } from 'kysely'
import type { DB } from '@/db/db.d'

// Anexos de learn.tg (R-#306): una sola tabla y un solo módulo para todos los
// adjuntos. Las rutas nunca tocan el sistema de archivos ni construyen rutas;
// llaman aquí.
//
// - Bytes bajo la raíz central (`NEXT_PUBLIC_UPLOAD_PATH`) y **subcarpeta por
//   ámbito**: `usuario/<usuario_id>/<scope>/<scope_id>/<año>/<sha256>.<ext>`.
//   Así el respaldo del sistema sigue siendo un solo árbol y el de un proyecto de
//   Diligent Records es su subcarpeta + su JSON (R-#258 §4.9).
// - Direccionado por contenido: nunca se sobrescribe y se deduplica por
//   `(usuario_id, scope, scope_id, sha256)`.
// - La descarga es autenticada (`/api/anexos/[id]`): la fila que usa el anexo
//   guarda un id, no una URL.
//
// Las reglas puras (ruta, hash, límites, tipos) se exportan aparte para probarlas
// sin base ni disco.

export const ANEXO_SCOPES = ['diligent', 'user', 'church', 'cluster'] as const
export type AnexoScope = (typeof ANEXO_SCOPES)[number]

/** Extensiones y tipos aceptados: recibos y documentos, nada ejecutable. */
export const ANEXO_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'application/pdf': 'pdf',
}

/** Tamaño máximo por archivo (los límites por ámbito son otra capa). */
export const ANEXO_MAX_BYTES = 5 * 1024 * 1024

export function uploadRoot(): string {
  return join(process.cwd(), process.env.NEXT_PUBLIC_UPLOAD_PATH || 'uploads')
}

/** `usuario/<id>/<scope>/<scope_id>/<año>/<sha256>.<ext>` (relativa a la raíz). */
export function anexoRelativePath(input: {
  usuarioId: number
  scope: AnexoScope
  scopeId: number
  sha256: string
  mime: string
  year?: number
}): string {
  const ext = ANEXO_TYPES[input.mime] ?? 'bin'
  const year = input.year ?? new Date().getUTCFullYear()
  return ['usuario', String(input.usuarioId), input.scope, String(input.scopeId), String(year), `${input.sha256}.${ext}`].join('/')
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export type AnexoValidation =
  | { ok: true; mime: string; ext: string; sha256: string; size: number }
  | { ok: false; code: string; message: string }

/**
 * Validates size and declared type. The magic-byte check belongs to the route
 * (it needs the `file-type` dependency) and always runs **after** this one.
 */
export function validateAnexo(input: { size: number; mime?: string }): AnexoValidation {
  if (!Number.isFinite(input.size) || input.size <= 0) {
    return { ok: false, code: 'empty-file', message: 'The file is empty.' }
  }
  if (input.size > ANEXO_MAX_BYTES) {
    return {
      ok: false,
      code: 'file-too-large',
      message: `The file is larger than ${Math.round(ANEXO_MAX_BYTES / (1024 * 1024))} MB.`,
    }
  }
  const mime = (input.mime ?? '').toLowerCase()
  const ext = ANEXO_TYPES[mime]
  if (!ext) {
    return {
      ok: false,
      code: 'unsupported-type',
      message: `Unsupported file type (${input.mime || 'unknown'}). Use a photo or a PDF.`,
    }
  }
  return { ok: true, mime, ext, sha256: '', size: input.size }
}

/** Legacy names of the same file, so the sanitizer is stable between uploads. */
export function sanitizeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'anexo'
  const clean = base.normalize('NFKD').replace(/[^\w.\- ]+/g, '').trim().replace(/\s+/g, ' ')
  return (clean || 'anexo').slice(0, 255)
}

export interface SaveAnexoInput {
  usuarioId: number
  scope: AnexoScope
  scopeId: number
  name: string
  size: number
  mime?: string
  bytes: Uint8Array
  descripcion?: string | null
}

export interface SavedAnexo {
  id: number
  path: string
  sha256: string
  duplicate: boolean
}

/**
 * Writes the bytes (once) and records the anexo. A repeated file in the same
 * scope returns the existing row (`duplicate: true`) instead of copying it.
 */
export async function saveAnexo(
  db: Kysely<DB>,
  input: SaveAnexoInput,
): Promise<SavedAnexo> {
  const validation = validateAnexo({ size: input.size, mime: input.mime })
  if (!validation.ok) throw new Error(validation.code)

  const sha256 = sha256Hex(input.bytes)
  const path = anexoRelativePath({
    usuarioId: input.usuarioId,
    scope: input.scope,
    scopeId: input.scopeId,
    sha256,
    mime: validation.mime,
  })

  const existing = await db
    .selectFrom('anexo')
    .select(['id', 'file_path'])
    .where('usuario_id', '=', input.usuarioId)
    .where('scope', '=', input.scope)
    .where('scope_id', '=', input.scopeId)
    .where('sha256', '=', sha256)
    .executeTakeFirst()
  if (existing) {
    return { id: existing.id, path: existing.file_path, sha256, duplicate: true }
  }

  const absolute = join(uploadRoot(), path)
  await mkdir(dirname(absolute), { recursive: true })
  await writeFile(absolute, input.bytes)

  const created = await db
    .insertInto('anexo')
    .values({
      usuario_id: input.usuarioId,
      scope: input.scope,
      scope_id: input.scopeId,
      file_path: path,
      file_name: sanitizeFileName(input.name),
      mime: validation.mime,
      file_size: input.size,
      sha256,
      descripcion: input.descripcion ?? null,
    })
    .returning(['id'])
    .executeTakeFirstOrThrow()

  return { id: created.id, path, sha256, duplicate: false }
}

export interface ReadAnexo {
  id: number
  path: string
  absolutePath: string
  mime: string
  name: string
  bytes: Buffer
}

/**
 * Reads an anexo **of that account**. Another user's anexo is `null` (the route
 * answers 404, §8), never 403.
 */
export async function readAnexo(
  db: Kysely<DB>,
  usuarioId: number,
  id: number,
): Promise<ReadAnexo | null> {
  const row = await db
    .selectFrom('anexo')
    .selectAll()
    .where('id', '=', id)
    .where('usuario_id', '=', usuarioId)
    .executeTakeFirst()
  if (!row) return null
  const absolutePath = join(uploadRoot(), row.file_path)
  const bytes = await readFile(absolutePath)
  return {
    id: row.id,
    path: row.file_path,
    absolutePath,
    mime: row.mime,
    name: row.file_name,
    bytes,
  }
}

/**
 * Deletes the row and the file when nothing else points at that path (the same
 * content may be shared by two rows only if the scopes differ, and each scope has
 * its own folder, so this is a safety net).
 */
export async function deleteAnexo(db: Kysely<DB>, usuarioId: number, id: number): Promise<boolean> {
  const row = await db
    .selectFrom('anexo')
    .select(['id', 'file_path'])
    .where('id', '=', id)
    .where('usuario_id', '=', usuarioId)
    .executeTakeFirst()
  if (!row) return false

  await db.deleteFrom('anexo').where('id', '=', id).execute()

  const stillUsed = await db
    .selectFrom('anexo')
    .select(['id'])
    .where('file_path', '=', row.file_path)
    .executeTakeFirst()
  if (!stillUsed) {
    await unlink(join(uploadRoot(), row.file_path)).catch(() => {})
  }
  return true
}

/** Bytes used by the account (the 500 MB quota of R-#258 is per user). */
export async function quotaUsed(db: Kysely<DB>, usuarioId: number): Promise<number> {
  const row = await db
    .selectFrom('anexo')
    .select(({ fn }) => [fn.sum<string>('file_size').as('total')])
    .where('usuario_id', '=', usuarioId)
    .executeTakeFirst()
  return Number(row?.total ?? 0)
}
