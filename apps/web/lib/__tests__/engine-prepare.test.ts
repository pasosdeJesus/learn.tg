import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// Regresión del incidente del 2026-12-03: `packages/diligent/dist` no está en git
// (es artefacto) y el paquete no declaraba `prepare`, así que en un checkout distinto
// `pnpm install` dejaba el motor sin compilar y `bin/m db:migrate` (que importa las
// migraciones del motor) fallaba en el servidor de desarrollo. Todo motor cuyos
// `exports` apunten a `dist/` debe compilarse en `pnpm install`.

const ROOT = join(process.cwd(), '..', '..')

function engineDirs(): string[] {
  const dirs: string[] = []
  for (const base of ['packages', join('packages', 'generated')]) {
    const dir = join(ROOT, base)
    if (!existsSync(dir)) continue
    for (const entry of readdirSync(dir)) {
      if (entry === 'generated' || entry.startsWith('.')) continue
      if (existsSync(join(dir, entry, 'package.json'))) dirs.push(join(base, entry))
    }
  }
  return dirs
}

function exportTargets(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value)
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => exportTargets(v, out))
  return out
}

describe('motores declarados en packages/', () => {
  it('los que se consumen desde dist/ declaran un script "prepare"', () => {
    const offenders: string[] = []
    for (const dir of engineDirs()) {
      const manifest = JSON.parse(readFileSync(join(ROOT, dir, 'package.json'), 'utf8')) as {
        exports?: unknown
        main?: string
        types?: string
        scripts?: Record<string, string>
      }
      const targets = exportTargets(manifest.exports).concat(manifest.main ?? '', manifest.types ?? '')
      const servedFromDist = targets.some((target) => target.includes('dist/'))
      if (!servedFromDist) continue
      const prepare = manifest.scripts?.prepare
      if (!prepare || !/tsc -b/.test(prepare)) offenders.push(dir)
    }
    expect(offenders).toEqual([])
  })
})
