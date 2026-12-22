# Notifications

learn.tg stores in-app notifications with the shared module
`@pasosdejesus/m/notifications` (from the `m` monorepo, same design as sivel3).
The module owns the schema contract, idempotence and the presentational bell;
authentication, HTTP routes and recipient resolution stay in the app.

## Schema

The canonical table (`NOTIFICATIONS_DDL` in `m`) has `recipient` (opaque
string, `user:<usuario.id>` in learn.tg), `type`, `title`, `body`, `link`,
`payload` (non-sensitive metadata), `ref_key`, `is_read`, `read_at` and
`created_at`, with:

- unique index `notifications_recipient_type_ref_key_unique` on
  `(recipient, type, ref_key)` (the `ON CONFLICT` target of
  `createNotification`), and
- index `idx_notifications_recipient_unread` on `(recipient, is_read)`.

Migration `apps/web/db/migrations/20261221160000_unify_notifications.ts`
converts the local table (`content` → `body`, adds `recipient`, `payload`,
`read_at`). It keeps the legacy `usuario_id` column as a compatibility
extension maintained by the trigger `notifications_sync_usuario_id`
(`recipient = 'user:<id>'`), so wallet-handover continues to delete a
duplicate account's notifications and the existing FK stays valid.

## Writers and readers

- Writers call `createNotification` (idempotent when `refKey` is given):
  `lib/offline-answer-notice.ts`, `lib/verifier-alerts.ts`,
  `lib/referral-payout.ts`, `packages/rewards/src/lib/pastor-bonus.ts` and
  `packages/gdcluster/src/lib/gd-utils.ts` (`notifyUser`).
- `GET /api/notifications` uses `listNotifications` and
  `countUnreadNotifications`; `POST /api/notifications/read` uses
  `markAllNotificationsRead`. The GET response carries both the canonical
  camelCase fields and the legacy snake_case aliases (`content`, `is_read`,
  `created_at`, `ref_key`) consumed by existing smoke/E2E specs.
- `components/NotificationsBell.tsx` is a thin wrapper around
  `NotificationsBell` from `@pasosdejesus/m/notifications/react`: it keeps
  `useAuthedApi`, 60 s polling and mark-all-read, and maps legacy fields.
- `lib/verifier-alerts.ts` resolves alerts with `markNotificationsByRef`.

When adding a notification type, reuse `createNotification` with a stable
`refKey` so retries do not duplicate rows, and never store personal data in
`payload`.
