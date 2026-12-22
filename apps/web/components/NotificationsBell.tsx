'use client'

import { useEffect, useState } from 'react'
import {
  NotificationsBell as SharedNotificationsBell,
  type NotificationItem,
} from '@pasosdejesus/m/notifications/react'
import { useAuthedApi } from '@/lib/hooks/useAuthedApi'

interface ApiNotification {
  id: number
  type?: string | null
  title?: string | null
  body?: string | null
  content?: string | null
  link?: string | null
  isRead?: boolean
  is_read?: boolean
  createdAt?: string | null
  created_at?: string | null
}

/**
 * Header notification bell backed by @pasosdejesus/m/notifications.
 *
 * This wrapper keeps learn.tg's authenticated fetch, polling and mark-all-read
 * wiring; the dropdown/badge UI is the shared presentational component.
 */
export function NotificationsBell({ lang = 'en' }: { lang?: string }) {
  const { wallet: address, ready, isAuthenticated, authedGet, authedPost } = useAuthedApi()
  const [items, setItems] = useState<NotificationItem[]>([])
  const [unread, setUnread] = useState(0)

  const fetchNotifications = async () => {
    try {
      const res = await authedGet<{ notifications?: ApiNotification[]; unread?: number }>(
        '/api/notifications',
      )
      const rows = res.data.notifications || []
      setItems(
        rows.map((n) => ({
          id: n.id,
          type: n.type || '',
          title: n.title || '',
          body: n.body ?? n.content ?? null,
          link: n.link ?? null,
          isRead: n.isRead ?? n.is_read ?? false,
          createdAt: n.createdAt ?? n.created_at ?? null,
        })),
      )
      setUnread(res.data.unread || 0)
    } catch {
      // ignore transient fetch errors
    }
  }

  useEffect(() => {
    if (!isAuthenticated || !ready) return
    fetchNotifications()
    const id = setInterval(fetchNotifications, 60000)
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, ready, address])

  if (!isAuthenticated) return null

  const markAllRead = async () => {
    try {
      await authedPost('/api/notifications/read', {})
      setItems((prev) => prev.map((n) => ({ ...n, isRead: true })))
      setUnread(0)
    } catch {
      // ignore
    }
  }

  const isEs = lang === 'es'

  return (
    <SharedNotificationsBell
      notifications={items}
      unread={unread}
      lang={lang}
      labels={{ view: isEs ? 'Ver transacción' : 'View transaction' }}
      onRefresh={fetchNotifications}
      onMarkAllRead={markAllRead}
    />
  )
}
