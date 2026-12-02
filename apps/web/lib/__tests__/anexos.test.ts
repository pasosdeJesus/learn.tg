import { describe, expect, it } from 'vitest'
import {
  ANEXO_MAX_BYTES,
  anexoRelativePath,
  sanitizeFileName,
  sha256Hex,
  validateAnexo,
} from '../anexos'

// R-#306 A0: the pure rules of the attachments module — path by scope, content
// hash, size and type limits. The database side (dedupe, quota) is exercised from
// the routes.

describe('anexoRelativePath', () => {
  it('guarda por ámbito y proyecto, con el año y el hash', () => {
    const path = anexoRelativePath({
      usuarioId: 42,
      scope: 'diligent',
      scopeId: 7,
      sha256: 'a'.repeat(64),
      mime: 'image/jpeg',
      year: 2026,
    })
    expect(path).toBe(`usuario/42/diligent/7/2026/${'a'.repeat(64)}.jpg`)
  })

  it('cambia la extensión con el tipo y la carpeta con el ámbito', () => {
    expect(
      anexoRelativePath({ usuarioId: 1, scope: 'church', scopeId: 3, sha256: 'b'.repeat(64), mime: 'application/pdf', year: 2026 }),
    ).toContain('/church/3/2026/')
    expect(
      anexoRelativePath({ usuarioId: 1, scope: 'user', scopeId: 9, sha256: 'b'.repeat(64), mime: 'application/pdf', year: 2026 }).endsWith('.pdf'),
    ).toBe(true)
  })
})

describe('sha256Hex', () => {
  it('es estable y coincide con el hash conocido de "abc"', () => {
    const bytes = new TextEncoder().encode('abc')
    expect(sha256Hex(bytes)).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(sha256Hex(bytes)).toBe(sha256Hex(bytes))
  })

  it('dos contenidos distintos dan hashes distintos', () => {
    expect(sha256Hex(new Uint8Array([1, 2]))).not.toBe(sha256Hex(new Uint8Array([1, 3])))
  })
})

describe('validateAnexo', () => {
  it('acepta foto y PDF', () => {
    expect(validateAnexo({ size: 1024, mime: 'image/jpeg' })).toMatchObject({ ok: true, ext: 'jpg' })
    expect(validateAnexo({ size: 1024, mime: 'application/pdf' })).toMatchObject({ ok: true, ext: 'pdf' })
  })

  it('rechaza vacío, demasiado grande y tipos no permitidos', () => {
    expect(validateAnexo({ size: 0, mime: 'image/jpeg' })).toMatchObject({ ok: false, code: 'empty-file' })
    expect(validateAnexo({ size: ANEXO_MAX_BYTES + 1, mime: 'image/jpeg' })).toMatchObject({
      ok: false,
      code: 'file-too-large',
    })
    expect(validateAnexo({ size: 10, mime: 'application/zip' })).toMatchObject({
      ok: false,
      code: 'unsupported-type',
    })
    expect(validateAnexo({ size: 10 })).toMatchObject({ ok: false, code: 'unsupported-type' })
  })
})

describe('sanitizeFileName', () => {
  it('quita rutas y caracteres raros y conserva el nombre legible', () => {
    expect(sanitizeFileName('../../etc/passwd')).toBe('passwd')
    expect(sanitizeFileName('Recibo  de  luz (feb).pdf')).toBe('Recibo de luz feb.pdf')
    expect(sanitizeFileName('   ')).toBe('anexo')
  })
})
