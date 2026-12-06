import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { verifyDonation, donationTokenAddresses } from '../gd-donations.js'

// Regresión del 2026-12-04 (producción): una donación al fondo de un país
// contestaba 500 «No USDT or SLEARN transfer to backend wallet found» porque la
// verificación comparaba los logs contra `NEXT_PUBLIC_USDT_TESTNET` /
// `NEXT_PUBLIC_SLEARN_TESTNET`, variables que en mainnet no existen. Aquí se
// corre el camino de mainnet **sin** esas variables y con las direcciones
// canónicas de la cadena.

const DONOR = '0x1111111111111111111111111111111111111111'
const BACKEND = '0x2222222222222222222222222222222222222222'
const CLUSTER_FUNDS = '0x4444444444444444444444444444444444444444'
const USDT_MAINNET = '0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e'
const AMOUNT = 5_000_000n // 5 USDT (6 decimales)

vi.mock('../../lib/gd-cluster-routing.js', () => ({
  getClusterFundsAddress: vi.fn(async () => CLUSTER_FUNDS),
}))

const transferTopic = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'

function transferLog(token: string, to: string, value: bigint) {
  return {
    address: token,
    topics: [transferTopic, `0x${'0'.repeat(24)}${DONOR.slice(2)}`, `0x${'0'.repeat(24)}${to.slice(2)}`],
    data: `0x${value.toString(16).padStart(64, '0')}`,
  }
}

function buildDeps(logs: any[]) {
  const calls: any[] = []
  const pub = { chain: { id: 42220 }, getTransactionCount: vi.fn(async () => 0) }
  const wallet = { getAddresses: vi.fn(async () => [BACKEND]), chain: { id: 42220 } }
  const sendTxAndWait = vi.fn(async (_w: any, _p: any, args: any) => {
    calls.push(args)
    return '0x' + 'ab'.repeat(32)
  })
  const inserted: any[] = []
  const db: any = {
    selectFrom: vi.fn(() => ({
      select: vi.fn(() => ({
        where: vi.fn(() => ({ executeTakeFirst: vi.fn(async () => ({ id: 1, tipo_region: 1 })) })),
      })),
    })),
    insertInto: vi.fn(() => ({
      values: vi.fn((row: any) => {
        inserted.push(row)
        return { execute: vi.fn(async () => undefined) }
      }),
    })),
  }
  const deps: any = {
    db: () => db,
    authenticateUser: vi.fn(async () => ({ usuario: { id: 7 }, billetera: { billetera: DONOR } })),
    backend: {
      getPublicClient: () => pub,
      getWalletClient: () => wallet,
      getBackendWalletLower: () => BACKEND.toLowerCase(),
      sendTxAndWait,
      fetchTxWithReceipt: vi.fn(async () => ({
        receipt: { status: 'success', logs },
        tx: { from: DONOR },
      })),
      SLEARN_RATE: 22,
    },
  }
  return { deps, calls, inserted, sendTxAndWait }
}

const req = (body: Record<string, unknown>) => ({ json: async () => body }) as any

describe('verifyDonation — fondo de país en mainnet (2026-12-04)', () => {
  const saved = { ...process.env }
  beforeEach(() => {
    process.env.NEXT_PUBLIC_ADDRESS = BACKEND
    process.env.NEXT_PUBLIC_NETWORK = 'celo'
    delete process.env.NEXT_PUBLIC_USDT_TESTNET
    delete process.env.NEXT_PUBLIC_SLEARN_TESTNET
  })
  afterEach(() => {
    process.env = { ...saved }
  })

  it('resuelve las direcciones canónicas de la red, no las de Sepolia', async () => {
    const tokens = await donationTokenAddresses()
    expect(tokens.usdt?.toLowerCase()).toBe(USDT_MAINNET)
    expect(tokens.slearn?.toLowerCase()).toBe('0x27fd41bea85c39254f2b12789eb37a1543152cc1')
  })

  it('detecta la transferencia al backend con el USDT de mainnet y registra la donación', async () => {
    const { deps, calls, inserted } = buildDeps([transferLog(USDT_MAINNET, BACKEND, AMOUNT)])

    const res = await verifyDonation(deps, req({
      walletAddress: DONOR,
      countryCode: 'sl',
      usdtHash: '0x' + '11'.repeat(32),
    }))

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)

    // reenvío del USDT al contrato del fondo + registro en el contrato
    const usdtTransfer = calls.find((c) => c.functionName === 'transfer')
    expect(usdtTransfer.address.toLowerCase()).toBe(USDT_MAINNET)
    expect(usdtTransfer.args[0]).toBe(CLUSTER_FUNDS)
    expect(usdtTransfer.args[1]).toBe(AMOUNT)

    const countryDonation = calls.find((c) => c.functionName === 'processCountryDonation')
    expect(countryDonation.args[1]).toBe('sl')
    expect(countryDonation.args[3]).toBe(AMOUNT)

    // fila de la donación + cashback SLEARN (10 %)
    expect(inserted.some((row) => row.type === 'donation' && row.crypto === 'usdt')).toBe(true)
    expect(inserted.some((row) => row.type === 'donation_reward' && row.crypto === 'slearn')).toBe(true)
  })

  it('sin transferencia al backend sigue rechazando y deja el motivo en el log', async () => {
    const other = '0x9999999999999999999999999999999999999999'
    const { deps } = buildDeps([transferLog(USDT_MAINNET, other, AMOUNT)])
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    const res = await verifyDonation(deps, req({
      walletAddress: DONOR, countryCode: 'sl', usdtHash: '0x' + '22'.repeat(32),
    }))

    // el donante ve el 500 genérico (no se filtra el detalle), el servidor registra el motivo
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).toBe('Internal server error')
    const explained = logged.mock.calls.some((call) =>
      String(call[1] instanceof Error ? call[1].message : call[1]).includes('No USDT or SLEARN transfer'))
    expect(explained).toBe(true)
    logged.mockRestore()
  })
})
