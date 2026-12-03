import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

// Regresión del incidente del 2026-12-02: una ruta de `app/api` importaba
// `@/lib/jrs`, que tenía `'use client'`, y Next la sustituyó por una referencia de
// cliente: en producción, `jrsFrameOf()` lanzaba «Attempted to call … from the
// server» y los asientos contestaban 500. Este test impide que vuelva a pasar.

const APP = join(process.cwd())

function routeFiles(): string[] {
  const out = execFileSync('find', ['app/api', '-name', 'route.ts'], { cwd: APP, encoding: 'utf8' })
  return out.split('\n').map((line) => line.trim()).filter(Boolean)
}

describe('módulos de servidor importados por rutas de API', () => {
  it('ningún módulo de @/lib importado por una ruta lleva "use client"', () => {
    const offenders: string[] = []
    for (const route of routeFiles()) {
      const text = readFileSync(join(APP, route), 'utf8')
      const imports = [...text.matchAll(/from '@\/lib\/([\w-]+)'/g)].map((match) => match[1])
      for (const name of new Set(imports)) {
        const file = join(APP, 'lib', `${name}.ts`)
        let source = ''
        try {
          source = readFileSync(file, 'utf8')
        } catch {
          continue
        }
        if (/^\s*['"]use client['"]/.test(source)) offenders.push(`${route} → lib/${name}.ts`)
      }
    }
    expect(offenders).toEqual([])
  })
})
