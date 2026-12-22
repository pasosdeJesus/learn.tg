// @vitest-environment jsdom
import * as React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import { beforeEach, describe, it, expect, vi } from 'vitest'

const api = vi.hoisted(() => ({
  authedGet: vi.fn(),
  authedPost: vi.fn(),
  state: { isAuthenticated: true, ready: true, wallet: '0xabc' },
}))

vi.mock('@/lib/hooks/useAuthedApi', () => ({
  useAuthedApi: () => ({
    ...api.state,
    authedGet: api.authedGet,
    authedPost: api.authedPost,
  }),
}))

import { NotificationsBell } from '../NotificationsBell'

describe('NotificationsBell wrapper (@pasosdejesus/m/notifications/react)', () => {
  beforeEach(() => {
    api.authedGet.mockReset()
    api.authedPost.mockReset()
    api.state.isAuthenticated = true
    api.state.ready = true
    api.authedGet.mockResolvedValue({
      data: {
        unread: 1,
        notifications: [
          {
            id: 7,
            type: 'offline_answer',
            title: 'Saved answer reviewed',
            content: 'Legacy body',
            link: '/en/guide1',
            is_read: false,
            created_at: '2026-09-21T10:00:00Z',
          },
        ],
      },
    })
    api.authedPost.mockResolvedValue({ data: { success: true } })
  })

  it('renders nothing when the user is not authenticated', () => {
    api.state.isAuthenticated = false
    const { container } = render(<NotificationsBell lang="en" />)
    expect(container).toBeEmptyDOMElement()
    expect(api.authedGet).not.toHaveBeenCalled()
  })

  it('maps legacy snake_case rows, shows the badge and marks all read', async () => {
    render(<NotificationsBell lang="es" />)

    await waitFor(() => expect(screen.getByTestId('notifications-badge')).toHaveTextContent('1'))
    fireEvent.click(screen.getByTestId('notifications-toggle'))

    expect(screen.getByText('Saved answer reviewed')).toBeInTheDocument()
    expect(screen.getByText('Legacy body')).toBeInTheDocument()
    expect(screen.getByText(/Ver transacción/)).toBeInTheDocument()
    expect(screen.getByText(/Ver transacción/)).toHaveAttribute('href', '/en/guide1')

    fireEvent.click(screen.getByTestId('notifications-mark-all'))

    await waitFor(() => expect(api.authedPost).toHaveBeenCalledWith('/api/notifications/read', {}))
    await waitFor(() => expect(screen.queryByTestId('notifications-badge')).not.toBeInTheDocument())
  })
})
