import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

// Regresión del parche de Next (R-#302 / vercel/next.js#99348): en OpenBSD/adJ no hay
// bindings nativos de SWC, así que Next usa `@next/swc-wasm-nodejs`, cuyo binding
// deserializa `CodeFrameOptions` de forma estricta. Sin el parche, cualquier code frame
// (dev overlay, diagnóstico de TypeScript, `jsconfig.json`) se sustituye por
// `invalid type: boolean 'false', expected enum CodeFrameColorMode` y el error real se
// pierde.
//
// La comprobación es **la de `m`** (`m next:check-codeframe-99348 --require-wasm`,
// https://gitlab.com/pasosdeJesus/m/-/work_items/83): antes learn.tg mantenía su copia
// (`lib/next-codeframe-check.mjs` + `bin/check-next-codeframe.mjs`) y las dos podían
// divergir. `make next-patch-check` usa el mismo comando.
//
// En una plataforma con bindings nativos no aplica: se omite.

const appDir = path.resolve(__dirname, '../..')
const wasmBinding = path.join(
  appDir,
  'node_modules/next/wasm/@next/swc-wasm-nodejs/wasm_bg.wasm',
)

describe.skipIf(!existsSync(wasmBinding))('code frames con el binding WASM', () => {
  it('las 8 formas de Next renderizan (m next:check-codeframe-99348)', () => {
    const output = execFileSync('./bin/m', ['next:check-codeframe-99348', '--require-wasm'], {
      cwd: appDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    expect(output).toMatch(/8\/8/)
  }, 120000)
})
