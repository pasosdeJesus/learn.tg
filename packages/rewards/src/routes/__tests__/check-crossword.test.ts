// Engine tests for the crossword submission (F-#295).
//
// The route is exercised through injected deps: a fake database, a fake vault
// contract and a `submitScholarship` the test can make hang. That is what was
// missing when the submission stayed on "Sending..." forever after the guide had
// already been credited.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

import { checkCrosswordPost } from '../check-crossword.js'

const WALLET = '0x1111111111111111111111111111111111111111'
const TX_HASH = '0x2222222222222222222222222222222222222222222222222222222222222222'
const VAULT = '0x3333333333333333333333333333333333333333'

interface FakeOptions {
  guides?: Array<{ id: number; nombrecorto: string; sufijoRuta: string }>
  completed?: number
  courseFlags?: Record<string, unknown> | null
  recorded?: Array<{ crypto: string; metadata: { guideId?: number }; wallet?: string }>
  /** R-#303: `date` de la última beca de ese curso (null = nunca se pagó). */
  lastPaidAt?: string | null
}

/**
 * Minimal fake Kysely: every builder records its table and answers by table
 * name, which keeps the route's many queries readable in the expectations.
 */
function createFakeDb(options: FakeOptions = {}) {
  const state = {
    guideCredits: 0,
    transactions: [] as Array<Record<string, any>>,
    adminSolves: [] as Array<Record<string, any>>,
    rawQueries: [] as any[],
  }
  const guides = options.guides ?? [
    { id: 101, nombrecorto: 'guide1', sufijoRuta: 'guide1' },
    { id: 102, nombrecorto: 'guide2', sufijoRuta: 'guide2' },
  ]
  const courseFlags =
    options.courseFlags === undefined
      ? { contenido_sensible: false, mostrar_cursos_publico: true, mostrar_cursos_sensibles_publico: false }
      : options.courseFlags

  function terminal(method: string, table: string): any {
    if (method === 'execute') {
      if (table === 'transaction') return Promise.resolve(options.recorded ?? [])
      return Promise.resolve([])
    }
    if (method === 'executeTakeFirst') {
      if (table === 'cor1440_gen_proyectofinanciero as c') return Promise.resolve(courseFlags)
      if (table === 'guide_usuario') return Promise.resolve({ count: options.completed ?? 1 })
      return Promise.resolve(null)
    }
    // executeTakeFirstOrThrow
    if (table === 'guide_usuario') {
      return Promise.resolve({ usuario_id: 7, actividadpf_id: 101, points: 1, amountpaid: 0 })
    }
    return Promise.resolve({})
  }

  function builder(table: string): any {
    const chain: any = {
      select: () => chain,
      selectAll: () => chain,
      where: () => chain,
      leftJoin: () => chain,
      innerJoin: () => chain,
      orderBy: () => chain,
      limit: () => chain,
      values: (row: any) => {
        if (table === 'guide_usuario') state.guideCredits += 1
        if (table === 'transaction') state.transactions.push(row)
        if (table === 'admin_solves') state.adminSolves.push(row)
        return chain
      },
      set: () => {
        if (table === 'guide_usuario') state.guideCredits += 1
        return chain
      },
      returningAll: () => chain,
      onConflict: (cb?: any) => {
        if (cb) cb(chain)
        return chain
      },
      doNothing: () => chain,
      execute: () => terminal('execute', table),
      executeTakeFirst: () => terminal('executeTakeFirst', table),
      executeTakeFirstOrThrow: () => terminal('executeTakeFirstOrThrow', table),
    }
    return chain
  }

  const db: any = {
    selectFrom: (table: string) => builder(table),
    insertInto: (table: string) => builder(table),
    updateTable: (table: string) => builder(table),
    deleteFrom: (table: string) => builder(table),
    transaction: () => ({ execute: async (cb: any) => cb(db) }),
    // `sql\`...\`.execute(db)` goes through `db.getExecutor().executeQuery`.
    getExecutor: () => ({
      transformQuery: (node: any) => node,
      compileQuery: (node: any) => node,
      executeQuery: async (compiled: any) => {
        state.rawQueries.push(compiled)
        // R-#303: el enfriamiento por cuenta consulta `max(date)` de las becas del curso.
        if (String((compiled as any)?.sql ?? JSON.stringify(compiled)).includes('max(date)')) {
          return { rows: [{ last: options.lastPaidAt ?? null }] }
        }
        return { rows: guides }
      },
    }),
    executeQuery: async () => ({ rows: guides }),
    fn: { countAll: () => ({ as: () => 'count' }) },
  }

  return { db, state }
}

interface FakeVaultOptions {
  paidAfter?: bigint[]
}

/**
 * Fake vault that behaves like `LearnTGVaultsV5.payScholarship`: a non-perfect
 * submission moves no tokens (`!isPerfect` returns early in the contract).
 */
function createFakeVault(options: FakeVaultOptions = {}) {
  const paidAfter = options.paidAfter ?? [1_000_000n, 200n]
  let paid = false
  return {
    read: {
      vaults: vi.fn(async () => [10n, 1_000_000_000n, 1_000_000n, 10_000_000n, 20_000n, true]),
      studentCanSubmit: vi.fn(async () => true),
      studentCooldowns: vi.fn(async () => 0n),
      usdtToken: vi.fn(async () => '0x4444444444444444444444444444444444444444'),
      slearnToken: vi.fn(async () => '0x5555555555555555555555555555555555555555'),
      getStudentGuideStatus: vi.fn(async () => (paid ? paidAfter : [0n, 0n])),
    },
    write: { payScholarship: vi.fn() },
    pay(isPerfect: boolean) {
      if (isPerfect) paid = true
    },
  }
}

function buildRequest(body: Record<string, unknown> = {}): NextRequest {
  return new NextRequest('http://localhost/api/check-crossword', {
    method: 'POST',
    body: JSON.stringify({
      courseId: 10,
      guideId: 1,
      lang: 'en',
      walletAddress: WALLET,
      grid: [[{ userInput: 'H' }, { userInput: 'E' }, { userInput: 'L' }, { userInput: 'L' }, { userInput: 'O' }]],
      placements: [{ word: 'HELLO', row: 0, col: 0, direction: 'across', number: 1, clue: 'greeting' }],
      ...body,
    }),
    headers: { 'Content-Type': 'application/json' },
  })
}

/** Hueco de respuestas de la guía 1 del curso 10 (R-#311), emparejado por la pista. */
const ANSWER_FIB_GUIDE_1 = JSON.stringify({
  '10:1': [{ clue: 'greeting', answer: 'HELLO' }],
})

function buildDeps(overrides: {
  db?: any
  vault?: any
  submitScholarship?: any
  timeoutMs?: number
  routingTimeoutMs?: number
  routeReward?: any
  routeToClusterFunds?: any
  /** Contenido de `billetera_usuario.answer_fib` (null = billetera sin respuestas). */
  answerFib?: string | null
} = {}) {
  const fake = overrides.db ?? createFakeDb()
  const vault = overrides.vault ?? createFakeVault()
  const submitScholarship =
    overrides.submitScholarship ??
    vi.fn(async ({ callArgs }: { callArgs: any[] }) => {
      vault.pay?.(Boolean(callArgs[3]))
      return TX_HASH
    })
  const deps: any = {
    db: () => fake.db,
    authenticateUser: vi.fn(async () => ({
      usuario: { id: 7, profilescore: 100 },
      billetera: {
        usuario_id: 7,
        answer_fib:
          overrides.answerFib === undefined ? ANSWER_FIB_GUIDE_1 : overrides.answerFib,
      },
    })),
    recordEvent: vi.fn(async () => {}),
    updateUserAndCoursePoints: vi.fn(async () => 1),
    routeReward: overrides.routeReward ?? vi.fn(async () => {}),
    routeToClusterFunds: overrides.routeToClusterFunds ?? vi.fn(async () => ({})),
    canPurchasePremiumCourse: vi.fn(async () => ({ access: true })),
    crosswordChain: {
      publicClient: {},
      walletClient: {},
      account: { address: WALLET },
      getActiveVault: async () => ({ address: VAULT, version: 'V5' }),
      getVaultContract: () => vault,
      submitScholarship,
      timeoutMs: overrides.timeoutMs ?? 200,
      routingTimeoutMs: overrides.routingTimeoutMs ?? overrides.timeoutMs ?? 200,
    },
  }
  return { deps, state: fake.state, vault, submitScholarship }
}

describe('checkCrosswordPost — scholarship section (engine)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('pays the scholarship and reports the amounts when the chain answers', async () => {
    const { deps, state, submitScholarship } = buildDeps()

    const res = await checkCrosswordPost(deps, buildRequest())
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.mistakesInCW).toEqual([])
    expect(json.points).toBe(1)
    expect(json.scholarship).toBe('paid')
    expect(json.scholarshipUsdt).toBe(1)
    expect(json.scholarshipSlearn).toBe(2)
    expect(submitScholarship).toHaveBeenCalledTimes(1)
    expect(state.transactions.map((row) => row.crypto)).toEqual(['usdt', 'slearn'])
    expect(json.message).toContain('You received 1.00 USDT')
  })

  // Pago **parcial** (sólo uno de los dos tokens) desde otra billetera: no se dice "ya pagada"
  // —sería falso—, sino desde cuál billetera hay que completar el resto.
  it('asks to use the same wallet when only one token was paid from another wallet', async () => {
    const OTHER_WALLET = '0x9999999999999999999999999999999999999999'
    const { deps, submitScholarship } = buildDeps({
      db: createFakeDb({
        recorded: [{ crypto: 'usdt', metadata: { guideId: 101 }, wallet: OTHER_WALLET }],
      }),
    })

    const res = await checkCrosswordPost(deps, buildRequest())
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.alreadyPaid).toBe(false)
    expect(json.scholarship).toBe('not_paid')
    expect(json.message).toMatch(/partially paid \(USDT\)/i)
    expect(json.message).toContain(OTHER_WALLET)
    expect(json.message).toMatch(/same wallet/i)
    expect(submitScholarship).not.toHaveBeenCalled()
  })

  it('completes the remaining token when the partial payment came from the same wallet', async () => {
    const { deps, submitScholarship } = buildDeps({
      db: createFakeDb({
        recorded: [{ crypto: 'usdt', metadata: { guideId: 101 }, wallet: WALLET }],
      }),
    })

    const res = await checkCrosswordPost(deps, buildRequest())
    const json = await res.json()

    expect(json.scholarship).toBe('paid')
    expect(submitScholarship).toHaveBeenCalledTimes(1)
  })

  // El orden importa: si la guía ya la cobró otra billetera de la cuenta **y** la cuenta está
  // en enfriamiento, la respuesta precisa es "ya fue pagada", no "espera 24 h".
  it('answers already_paid (not the cooldown) when the guide was paid and the account is cooling down', async () => {
    const OTHER_WALLET = '0x9999999999999999999999999999999999999999'
    const { deps, submitScholarship } = buildDeps({
      db: createFakeDb({
        recorded: [
          { crypto: 'usdt', metadata: { guideId: 101 }, wallet: OTHER_WALLET },
          { crypto: 'slearn', metadata: { guideId: 101 }, wallet: OTHER_WALLET },
        ],
        lastPaidAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      }),
    })

    const res = await checkCrosswordPost(deps, buildRequest())
    const json = await res.json()

    expect(json.alreadyPaid).toBe(true)
    expect(json.scholarship).toBe('already_paid')
    expect(json.message).toMatch(/another wallet/i)
    expect(json.message).not.toMatch(/waiting period/i)
    expect(submitScholarship).not.toHaveBeenCalled()
  })

  // R-#303: el enfriamiento de 24 h del contrato es por **dirección**; con dos billeteras de
  // la misma cuenta se esquiva. La ruta mira la cuenta en la base antes de la cadena.
  it('refuses another guide of the same course within 24 hours of an account payment', async () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 3_600_000).toISOString()
    const { deps, submitScholarship } = buildDeps({
      db: createFakeDb({ lastPaidAt: twoHoursAgo }),
    })

    const res = await checkCrosswordPost(deps, buildRequest())
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.scholarship).toBe('not_paid')
    expect(json.message).toMatch(/waiting period of 24 hours/i)
    expect(json.message).toMatch(/\d+ h/)
    expect(submitScholarship).not.toHaveBeenCalled()
  })

  it('allows the submission once the account cooldown has passed', async () => {
    const twentyFiveHoursAgo = new Date(Date.now() - 25 * 3_600_000).toISOString()
    const { deps, submitScholarship } = buildDeps({
      db: createFakeDb({ lastPaidAt: twentyFiveHoursAgo }),
    })

    const res = await checkCrosswordPost(deps, buildRequest())
    const json = await res.json()

    expect(json.scholarship).toBe('paid')
    expect(submitScholarship).toHaveBeenCalledTimes(1)
  })

  // R-#303: una guía se paga una sola vez por **cuenta** (R-#265 §3.3). Si otra billetera
  // de la misma cuenta ya cobró, la entrega no llega al contrato: se responde `already_paid`.
  it('does not pay again when another wallet of the account already collected the guide', async () => {
    const OTHER_WALLET = '0x9999999999999999999999999999999999999999'
    const { deps, state, submitScholarship } = buildDeps({
      db: createFakeDb({
        recorded: [
          { crypto: 'usdt', metadata: { guideId: 101 }, wallet: OTHER_WALLET },
          { crypto: 'slearn', metadata: { guideId: 101 }, wallet: OTHER_WALLET },
        ],
      }),
    })

    const res = await checkCrosswordPost(deps, buildRequest())
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.alreadyPaid).toBe(true)
    expect(json.scholarship).toBe('already_paid')
    expect(json.message).toMatch(/another wallet/i)
    expect(submitScholarship).not.toHaveBeenCalled()
    expect(state.transactions).toHaveLength(0)
  })

  it('answers within the deadline with the guide credited and the scholarship pending when the chain hangs', async () => {
    const hanging = vi.fn(() => new Promise<never>(() => {}))
    const { deps, state } = buildDeps({ submitScholarship: hanging, timeoutMs: 50 })
    const started = Date.now()

    const res = await checkCrosswordPost(deps, buildRequest())
    const elapsed = Date.now() - started
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(elapsed).toBeLessThan(2000)
    expect(json.points).toBe(1)
    expect(json.scholarship).toBe('pending')
    expect(json.scholarshipUsdt).toBe(0)
    expect(state.guideCredits).toBeGreaterThan(0)
    expect(state.transactions).toEqual([])
    expect(json.message).toContain('will be retried automatically')
    expect(deps.recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event_type: 'scholarship_pending',
        event_data: expect.objectContaining({ courseId: 10, guideId: 101, reason: 'scholarship_timeout' }),
      }),
    )
  })

  // Bóveda **sin USDT** pero con SLEARN (como cuando un token se paga y el otro se queda
  // pendiente hasta que llegue el dinero): la ruta registra sólo el token pagado y lo informa.
  // La parte del contrato (que omita el token sin fondos) la cubren los tests de
  // `apps/contracts/test/LearnTGVaultsV5.test.ts` ("Should skip USDT if vault balance
  // insufficient"), así que aquí sólo se emula el resultado de la llamada.
  it('records only the token the vault could pay when one of them has no funds', async () => {
    let paid = false
    const oneToken = {
      read: {
        vaults: vi.fn(async () => [10n, 0n, 1_000_000n, 1_000_000n, 10_000n, true]),
        studentCanSubmit: vi.fn(async () => true),
        usdtToken: vi.fn(async () => '0x4444444444444444444444444444444444444444'),
        slearnToken: vi.fn(async () => '0x5555555555555555555555555555555555555555'),
        // USDT en 0, SLEARN pagado (2.50)
        getStudentGuideStatus: vi.fn(async () => (paid ? [0n, 250n] : [0n, 0n])),
      },
      write: { payScholarship: vi.fn() },
    }
    const { deps, state, submitScholarship } = buildDeps({
      vault: oneToken,
      submitScholarship: vi.fn(async () => {
        paid = true
        return TX_HASH
      }),
    })

    const res = await checkCrosswordPost(deps, buildRequest())
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(submitScholarship).toHaveBeenCalledTimes(1)
    expect(json.scholarshipUsdt).toBe(0)
    expect(json.scholarshipSlearn).toBe(2.5)
    expect(state.transactions.map((row) => row.crypto)).toEqual(['slearn'])
  })

  it('reports a pending scholarship when the vault read fails', async () => {
    const failing = {
      read: {
        vaults: vi.fn(async () => {
          throw new Error('RPC unavailable')
        }),
      },
      write: { payScholarship: vi.fn() },
    }
    const { deps } = buildDeps({ vault: failing })

    const res = await checkCrosswordPost(deps, buildRequest())
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.scholarship).toBe('pending')
    expect(json.points).toBe(1)
    expect(deps.recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event_type: 'scholarship_pending',
        event_data: expect.objectContaining({ reason: 'scholarship_failed' }),
      }),
    )
  })

  it('does not credit nor pay when the answer is wrong', async () => {
    const grid = [[{ userInput: 'H' }, { userInput: 'X' }, { userInput: 'L' }, { userInput: 'L' }, { userInput: 'O' }]]
    const { deps, state } = buildDeps()

    const res = await checkCrosswordPost(deps, buildRequest({ grid }))
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.mistakesInCW).toEqual([1])
    expect(json.points).toBe(0)
    expect(json.scholarship).toBe('not_paid')
    expect(state.guideCredits).toBe(0)
    expect(state.transactions).toEqual([])
    expect(deps.updateUserAndCoursePoints).not.toHaveBeenCalled()
  })

  // The GD routing sends the 10% to the cluster/country fund with two transfers
  // that wait for receipts. The dev-site run of the E2E found it could hang the
  // response after the scholarship was already paid (F-#295).
  it('answers within the routing deadline when the GD 10% transfer hangs', async () => {
    const hangingRouting = vi.fn(() => new Promise<never>(() => {}))
    const routeReward = vi.fn(async (ctx: any) => {
      ctx.destino = 'country'
      ctx.gdUsdtAmount = 100_000n
      ctx.gdSlearnAmount = 20n
    })
    const { deps, state } = buildDeps({
      routeReward,
      routeToClusterFunds: hangingRouting,
      timeoutMs: 50,
      routingTimeoutMs: 50,
    })
    const started = Date.now()

    const res = await checkCrosswordPost(deps, buildRequest())
    const elapsed = Date.now() - started
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.scholarship).toBe('paid')
    expect(json.scholarshipUsdt).toBe(1)
    expect(elapsed).toBeLessThan(2000)
    expect(routeReward).toHaveBeenCalledTimes(1)
    expect(hangingRouting).toHaveBeenCalledTimes(1)
    // The unpaid routing is left for the operator to retry.
    expect(JSON.stringify(state.rawQueries)).toContain('admin_solves')
  })
})

// Hueco de respuestas por guía (https://github.com/pasosdeJesus/learn.tg/issues/311).
//
// Un solo hueco por billetera hacía que el envío de una guía se calificara contra las
// respuestas de la última abierta: el estudiante recibía «Wrong answer» con sus
// respuestas correctas y no podía cobrar la beca.
describe('checkCrosswordPost — hueco de respuestas por guía (R-#311)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('califica con las respuestas guardadas para esa guía', async () => {
    const { deps } = buildDeps({ answerFib: ANSWER_FIB_GUIDE_1 })

    const res = await checkCrosswordPost(deps, buildRequest())
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.mistakesInCW).toEqual([])
    expect(json.points).toBe(1)
  })

  it('responde 409 crossword_stale cuando el hueco es de otra guía', async () => {
    const { deps, state, submitScholarship } = buildDeps({
      answerFib: JSON.stringify({ '10:2': [{ clue: 'greeting', answer: 'HELLO' }] }),
    })

    const res = await checkCrosswordPost(deps, buildRequest())
    const json = await res.json()

    expect(res.status).toBe(409)
    expect(json.code).toBe('crossword_stale')
    expect(json.error).toMatch(/open the guide again/i)
    // No se gasta el intento ni se llama al contrato.
    expect(json.mistakesInCW).toBeUndefined()
    expect(state.guideCredits).toBe(0)
    expect(state.transactions).toEqual([])
    expect(submitScholarship).not.toHaveBeenCalled()
    expect(deps.updateUserAndCoursePoints).not.toHaveBeenCalled()
    expect(deps.recordEvent).not.toHaveBeenCalled()
  })

  it('responde 409 cuando el hueco conserva el valor viejo sin guía', async () => {
    const { deps } = buildDeps({ answerFib: 'HELLO' })

    const res = await checkCrosswordPost(deps, buildRequest())
    const json = await res.json()

    expect(res.status).toBe(409)
    expect(json.code).toBe('crossword_stale')
  })

  // Anti-trampa: con las respuestas del hueco hay que enviar **todas** las pistas de
  // ese crucigrama, no sólo una que se pueda resolver.
  it('responde 422 si el envío no cubre todas las pistas del hueco', async () => {
    const { deps } = buildDeps({
      answerFib: JSON.stringify({
        '10:1': [
          { clue: 'greeting', answer: 'HELLO' },
          { clue: 'farewell ___', answer: 'BYE' },
        ],
      }),
    })

    const res = await checkCrosswordPost(deps, buildRequest())
    const json = await res.json()

    expect(res.status).toBe(422)
    expect(json.error).toMatch(/could not be verified/i)
  })

  it('responde 409 cuando el hueco es de la misma guía pero de otro crucigrama', async () => {
    // Otra muestra de 5 preguntas (o una guía actualizada): la pista enviada ya no
    // está entre las respuestas guardadas.
    const { deps } = buildDeps({
      answerFib: JSON.stringify({ '10:1': [{ clue: 'another clue ___', answer: 'HELLO' }] }),
    })

    const res = await checkCrosswordPost(deps, buildRequest())
    const json = await res.json()

    expect(res.status).toBe(409)
    expect(json.code).toBe('crossword_stale')
  })

  it('responde 409 en español con el código cuando falta el hueco', async () => {
    const { deps } = buildDeps({ answerFib: null })

    const res = await checkCrosswordPost(deps, buildRequest({ lang: 'es' }))
    const json = await res.json()

    expect(res.status).toBe(409)
    expect(json.code).toBe('crossword_stale')
    expect(json.error).toMatch(/Abre de nuevo la guía/)
  })
})
