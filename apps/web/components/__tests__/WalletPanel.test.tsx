// @vitest-environment jsdom
import * as React from 'react'
import { render, screen, act, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const USDT = '0x0000000000000000000000000000000000000002'
const SLEARN = '0x0000000000000000000000000000000000000003'
const ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const OTHER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'

const mocks = vi.hoisted(() => ({
  status: 'unlocked' as string,
  getBalance: vi.fn(),
  readContract: vi.fn(),
  sendTransaction: vi.fn(),
  writeContract: vi.fn(),
  writeText: vi.fn(),
  // Identidad ESTABLE: `usePublicClient`/`useWalletClient` reales están memoizados;
  // un cliente nuevo por render haría que el efecto del panel se dispare en bucle.
  publicClient: null as unknown,
  walletClient: null as unknown,
  walletScheme: undefined as 'eoa' | 'pq' | undefined,
}))

mocks.publicClient = { getBalance: mocks.getBalance, readContract: mocks.readContract }
mocks.walletClient = { sendTransaction: mocks.sendTransaction, writeContract: mocks.writeContract }

vi.mock('@pasosdejesus/m/wallet/next', () => ({
  useInAppWallet: () => ({ status: mocks.status }),
}))

vi.mock('@/lib/hooks/useWallet', () => ({
  usePublicClient: () => mocks.publicClient,
  useWalletClient: () => ({ data: mocks.walletClient }),
}))

vi.mock('@/lib/hooks/useAuthAddress', () => ({
  useAuthAddress: () => ({ walletScheme: mocks.walletScheme }),
}))

vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value }: { value: string }) => React.createElement('div', { 'data-testid': 'qr', 'data-value': value }),
}))

// Las direcciones de USDT/SLEARN salen de `mpdj` (por red). Se fijan aquí para que el
// test no dependa de la red del `.env` que se leyó al importar el módulo.
vi.mock('@pasosdejesus/mpdj/blockchain/ecosystem-addresses', () => ({
  resolveNetwork: () => 'celoSepolia',
  USDT_ADDRESSES: { celo: '0x0000000000000000000000000000000000000002', celoSepolia: '0x0000000000000000000000000000000000000002' },
  SLEARN_ADDRESSES: { celo: '0x0000000000000000000000000000000000000003', celoSepolia: '0x0000000000000000000000000000000000000003' },
}))

// R-#265: el panel lista las billeteras de la cuenta; se aísla el cliente de la API
// para que la prueba no toque la red (el `fetch` global queda para coleccionables).
vi.mock('@/lib/wallet-account', () => ({
  fetchAccountWallets: vi.fn().mockResolvedValue(null),
  unlinkAccountWalletRequest: vi.fn(),
}))

// R-#265: las acciones de la cuenta (vincular/invitar) tienen su propia prueba.
vi.mock('@/components/AccountWalletActions', () => ({
  AccountWalletActions: () =>
    React.createElement('div', { 'data-testid': 'account-actions-mock' }),
}))

import { WalletPanel } from '../WalletPanel'

function renderPanel(props: Partial<React.ComponentProps<typeof WalletPanel>> = {}) {
  return render(
    <WalletPanel lang="en" open address={ADDRESS} onOpenChange={vi.fn()} {...props} />,
  )
}

describe('WalletPanel (R-#249)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.status = 'unlocked'
    mocks.walletScheme = undefined
    process.env.NEXT_PUBLIC_USDT_TESTNET = USDT
    process.env.NEXT_PUBLIC_SLEARN_TESTNET = SLEARN
    mocks.getBalance.mockResolvedValue(1_500_000_000_000_000_000n) // 1.5 CELO
    mocks.readContract.mockImplementation(({ address }: { address: string }) =>
      Promise.resolve(address === USDT ? 2_000_000n : 0n),
    )
    mocks.sendTransaction.mockResolvedValue(`0x${'ab'.repeat(32)}`)
    mocks.writeContract.mockResolvedValue(`0x${'cd'.repeat(32)}`)
    mocks.writeText.mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: mocks.writeText },
    })
  })

  it('shows the three balances with their decimals', async () => {
    renderPanel()

    await waitFor(() => {
      expect(screen.getByTestId('wallet-panel-balance-CELO')).toHaveTextContent('1.5')
      expect(screen.getByTestId('wallet-panel-balance-USDT')).toHaveTextContent('2')
      expect(screen.getByTestId('wallet-panel-balance-SLEARN')).toHaveTextContent('0')
    })
    expect(screen.getByTestId('wallet-panel-address')).toHaveTextContent(ADDRESS)
  })

  it('blocks money tabs in a PQ session and offers the switch to EOA', async () => {
    mocks.walletScheme = 'pq'
    const pqAddress = `0x${'12'.repeat(20)}`
    renderPanel({ address: pqAddress })

    expect(screen.getByTestId('wallet-pq-funds-blocked')).toHaveTextContent(/move funds/i)
    expect(screen.getByTestId('wallet-pq-funds-blocked')).toHaveTextContent(`PQ-${pqAddress}`)
    expect(screen.getByTestId('wallet-pq-switch-eoa')).toHaveTextContent(/switch to eoa/i)
    expect(screen.queryByTestId('wallet-panel-tab-balances')).toBeNull()
    expect(screen.queryByTestId('wallet-panel-tab-receive')).toBeNull()
    expect(screen.queryByTestId('wallet-panel-tab-send')).toBeNull()
    expect(screen.queryByTestId('wallet-panel-tab-collectibles')).toBeNull()
    expect(screen.getByTestId('wallet-panel-tab-accounts')).toBeInTheDocument()
  })

  // R-#265 §3.2 (preferencia del operador, ajustada el 2026-10-17 tras verlo en
  // producción): "Cuentas" es la **última** (quinta) pestaña y contiene vincular/invitar.
  it('puts Accounts last and renders the link/invite actions inside it', async () => {
    renderPanel()

    const triggers = await screen.findAllByTestId(/wallet-panel-tab-/)
    expect(triggers.map((item) => item.getAttribute('data-testid'))).toEqual([
      'wallet-panel-tab-balances',
      'wallet-panel-tab-receive',
      'wallet-panel-tab-send',
      'wallet-panel-tab-collectibles',
      'wallet-panel-tab-accounts',
    ])
    fireEvent.mouseDown(screen.getByTestId('wallet-panel-tab-accounts'))
    await waitFor(() => expect(screen.getByTestId('account-actions-mock')).toBeTruthy())
  })

  // R-#249: una lectura caída no puede borrar las otras dos.
  it('keeps the other balances when one read fails', async () => {
    mocks.readContract.mockImplementation(({ address }: { address: string }) =>
      address === USDT ? Promise.reject(new Error('rpc down')) : Promise.resolve(7n),
    )
    renderPanel()

    await waitFor(() => {
      expect(screen.getByTestId('wallet-panel-balance-SLEARN')).toHaveTextContent('0.07')
      expect(screen.getByTestId('wallet-panel-balance-CELO')).toHaveTextContent('1.5')
      expect(screen.getByTestId('wallet-panel-balance-USDT')).toHaveTextContent('—')
    })
  })

  it('opens Send with the initial token, destination and amount without sending', async () => {
    renderPanel({
      initialTab: 'send',
      initialSend: { token: 'USDT', to: OTHER, amount: '7' },
    })
    await waitFor(() => {
      expect(screen.getByTestId('wallet-panel-token')).toHaveValue('USDT')
      expect(screen.getByTestId('wallet-panel-to')).toHaveValue(OTHER)
      expect(screen.getByTestId('wallet-panel-amount')).toHaveValue('7')
    })
    expect(mocks.writeContract).not.toHaveBeenCalled()
    expect(mocks.sendTransaction).not.toHaveBeenCalled()
  })

  it('copies the checksummed address and confirms it', async () => {
    renderPanel()
    await act(async () => {
      fireEvent.click(screen.getByTestId('wallet-panel-copy'))
    })
    expect(mocks.writeText).toHaveBeenCalledWith(ADDRESS)
    expect(screen.getByTestId('wallet-panel-copy')).toHaveTextContent(/copied/i)
  })

  it('shows a QR code for receiving', async () => {
    renderPanel()
    // R-#254: el QR vive en su pestaña.
    fireEvent.click(screen.getByTestId('wallet-panel-tab-receive'))
    const qr = screen.getByTestId('qr')
    expect(qr).toHaveAttribute('data-value', ADDRESS)
  })

  // R-#254: los coleccionables NO se piden al abrir el panel. La activación de la
  // pestaña no se puede comprobar aquí: `@pasosdejesus/m/test-utils` sustituye los
  // primitivos de Radix por stubs sin estado, así que el cambio de pestaña se cubre
  // en el navegador (`in-app-wallet-payments.spec.mjs`).
  it('does not request the collectibles when the panel opens', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [{ metadata: { name: 'SBT #1', image: 'https://example.test/1.png' }, token: { name: 'PdJCredentials' } }],
      }),
    })
    vi.stubGlobal('fetch', fetchMock)
    try {
      renderPanel()
      await waitFor(() => expect(mocks.getBalance).toHaveBeenCalled())
      expect(fetchMock).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('validates the destination, the amount and the balance before sending', async () => {
    renderPanel()
    fireEvent.click(screen.getByTestId('wallet-panel-tab-send'))
    await waitFor(() => expect(screen.getByTestId('wallet-panel-send')).toBeDisabled())

    // Dirección inválida
    fireEvent.change(screen.getByTestId('wallet-panel-to'), { target: { value: 'no-es-direccion' } })
    fireEvent.change(screen.getByTestId('wallet-panel-amount'), { target: { value: '0.1' } })
    await waitFor(() =>
      expect(screen.getByTestId('wallet-panel-error')).toHaveTextContent(/not valid/i),
    )

    // Monto por encima del saldo (1.5 CELO)
    fireEvent.change(screen.getByTestId('wallet-panel-to'), { target: { value: OTHER } })
    fireEvent.change(screen.getByTestId('wallet-panel-amount'), { target: { value: '9' } })
    await waitFor(() =>
      expect(screen.getByTestId('wallet-panel-error')).toHaveTextContent(/CELO for the network fee/i),
    )

    // Dirección propia
    fireEvent.change(screen.getByTestId('wallet-panel-to'), { target: { value: ADDRESS } })
    await waitFor(() =>
      expect(screen.getByTestId('wallet-panel-error')).toHaveTextContent(/this wallet address/i),
    )
  })

  // Bug de producción (2026-10-17): tras reconectar la billetera de la aplicación
  // queda bloqueada. La pestaña Enviar sólo deshabilitaba el botón; debe explicar
  // el motivo y ofrecer desbloquear ahí mismo.
  it('explains the locked wallet and offers to unlock from the send tab', async () => {
    mocks.status = 'locked'
    const onRequestUnlock = vi.fn()
    renderPanel({ onRequestUnlock })
    fireEvent.click(screen.getByTestId('wallet-panel-tab-send'))
    await waitFor(() =>
      expect(screen.getByTestId('wallet-panel-locked')).toHaveTextContent(/unlock/i),
    )
    expect(screen.getByTestId('wallet-panel-send')).toBeDisabled()
    // El aviso genérico de campo vacío no tapa el motivo real.
    expect(screen.queryByTestId('wallet-panel-error')).toBeNull()
    fireEvent.click(screen.getByTestId('wallet-panel-unlock'))
    expect(onRequestUnlock).toHaveBeenCalled()
  })

  it('notifies sender and recipient after a successful send', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)
    renderPanel()
    fireEvent.click(screen.getByTestId('wallet-panel-tab-send'))
    fireEvent.change(screen.getByTestId('wallet-panel-to'), { target: { value: OTHER } })
    fireEvent.change(screen.getByTestId('wallet-panel-amount'), { target: { value: '1' } })
    await waitFor(() => expect((screen.getByTestId('wallet-panel-send') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByTestId('wallet-panel-send'))
    await waitFor(() => expect(mocks.sendTransaction).toHaveBeenCalled())
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(c => String(c[0]).startsWith('/api/wallet-transfer/notify'))
      expect(call).toBeTruthy()
      expect(String(call?.[0])).toContain(`walletAddress=${encodeURIComponent(ADDRESS)}`)
      const body = JSON.parse(String(call?.[1]?.body))
      expect(body.token).toBe('CELO')
      expect(body.amount).toBe('1000000000000000000')
      expect(body.txHash).toBe(`0x${'ab'.repeat(32)}`)
      expect(String(body.to).toLowerCase()).toBe(OTHER.toLowerCase())
    })
    vi.unstubAllGlobals()
  })

  it('sends native CELO through the wallet client', async () => {
    renderPanel()
    fireEvent.click(screen.getByTestId('wallet-panel-tab-send'))
    await waitFor(() => expect(mocks.getBalance).toHaveBeenCalled())

    await act(async () => {
      fireEvent.change(screen.getByTestId('wallet-panel-to'), { target: { value: OTHER } })
      fireEvent.change(screen.getByTestId('wallet-panel-amount'), { target: { value: '0.5' } })
    })
    await waitFor(() => expect(screen.getByTestId('wallet-panel-send')).toBeEnabled())
    await act(async () => {
      fireEvent.click(screen.getByTestId('wallet-panel-send'))
    })

    // El motor añade `account` (la dirección que firma) además de to/value.
    expect(mocks.sendTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        to: OTHER,
        value: 500_000_000_000_000_000n,
      }),
    )
    expect(screen.getByTestId('wallet-panel-sent')).toBeInTheDocument()
  })

  it('sends an ERC-20 with its decimals', async () => {
    renderPanel()
    fireEvent.click(screen.getByTestId('wallet-panel-tab-send'))
    await waitFor(() => expect(mocks.readContract).toHaveBeenCalled())

    await act(async () => {
      fireEvent.change(screen.getByTestId('wallet-panel-token'), { target: { value: 'USDT' } })
      fireEvent.change(screen.getByTestId('wallet-panel-to'), { target: { value: OTHER } })
      fireEvent.change(screen.getByTestId('wallet-panel-amount'), { target: { value: '1.5' } })
    })
    await waitFor(() => expect(screen.getByTestId('wallet-panel-send')).toBeEnabled())
    await act(async () => {
      fireEvent.click(screen.getByTestId('wallet-panel-send'))
    })

    expect(mocks.writeContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: USDT,
        functionName: 'transfer',
        args: [OTHER, 1_500_000n],
      }),
    )
  })

  it('does not let a locked wallet send', async () => {
    mocks.status = 'locked'
    renderPanel()
    fireEvent.click(screen.getByTestId('wallet-panel-tab-send'))
    expect(screen.getByTestId('wallet-panel-send')).toBeDisabled()
    expect(screen.getByText(/unlock your in-app wallet to send/i)).toBeInTheDocument()
  })
})
