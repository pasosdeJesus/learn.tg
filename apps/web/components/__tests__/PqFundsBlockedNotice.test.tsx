// @vitest-environment jsdom
import * as React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import '@testing-library/jest-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  walletScheme: undefined as 'eoa' | 'pq' | undefined,
  address: '0x' + '12'.repeat(20),
  sessionAddress: '0x' + '12'.repeat(20),
  openInAppWalletDialog: vi.fn(),
}))

vi.mock('@/lib/hooks/useAuthAddress', () => ({
  useAuthAddress: () => ({
    address: mocks.address,
    sessionAddress: mocks.sessionAddress,
    walletScheme: mocks.walletScheme,
  }),
}))

vi.mock('@/lib/in-app-wallet-dialog', () => ({
  openInAppWalletDialog: mocks.openInAppWalletDialog,
}))

import { PqFundsBlockedNotice } from '../PqFundsBlockedNotice'

describe('PqFundsBlockedNotice (R-#327 / m REQ/97 §5)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.walletScheme = undefined
    mocks.address = '0x' + '12'.repeat(20)
    mocks.sessionAddress = '0x' + '12'.repeat(20)
  })

  it('renders nothing outside a PQ session', () => {
    mocks.walletScheme = 'eoa'
    const { container } = render(<PqFundsBlockedNotice lang="en" />)
    expect(container).toBeEmptyDOMElement()
  })

  it('explains the block, shows the PQ- address and offers the switch to EOA', () => {
    mocks.walletScheme = 'pq'
    render(<PqFundsBlockedNotice lang="en" />)

    const notice = screen.getByTestId('pq-funds-blocked')
    expect(notice).toHaveTextContent(/experimental/i)
    expect(notice).toHaveTextContent(/no funds/i)
    expect(notice).toHaveTextContent(/PQ-0x1212/)
    fireEvent.click(screen.getByTestId('pq-switch-to-eoa'))
    expect(mocks.openInAppWalletDialog).toHaveBeenCalledWith({ scheme: 'eoa' })
  })

  it('is bilingual', () => {
    mocks.walletScheme = 'pq'
    render(<PqFundsBlockedNotice lang="es" />)
    expect(screen.getByTestId('pq-funds-blocked')).toHaveTextContent(/Sesión PQ experimental/i)
  })
})
