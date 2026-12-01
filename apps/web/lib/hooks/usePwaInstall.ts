'use client'

import { useEffect, useState } from 'react'

// PWA install prompt shared by every page of learn.tg (R-#258: the PWA and the
// offline capability belong to the whole app, not to one route). A tool that
// wants the "Install app" button uses this hook instead of wiring
// `beforeinstallprompt` again; the manifest is learn.tg's own
// (`public/manifest.webmanifest`, declared in `app/layout.tsx`).

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice?: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export interface PwaInstallState {
  /** The app is running as an installed PWA. */
  isInstalled: boolean
  /** The browser offered the install prompt and it has not been used yet. */
  canInstall: boolean
  /** Shows the browser prompt; resolves to whether the user accepted. */
  install: () => Promise<boolean>
}

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  return (
    window.matchMedia('(display-mode: standalone)').matches
    || (window.navigator as unknown as { standalone?: boolean }).standalone === true
  )
}

export function usePwaInstall(): PwaInstallState {
  const [isInstalled, setIsInstalled] = useState(false)
  const [event, setEvent] = useState<BeforeInstallPromptEvent | null>(null)

  useEffect(() => {
    setIsInstalled(isStandalone())

    const onPrompt = (raw: Event) => {
      raw.preventDefault()
      setEvent(raw as BeforeInstallPromptEvent)
    }
    const onInstalled = () => {
      setIsInstalled(true)
      setEvent(null)
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  const install = async (): Promise<boolean> => {
    if (!event) return false
    await event.prompt()
    const choice = await event.userChoice
    if (choice?.outcome === 'accepted') {
      setEvent(null)
      return true
    }
    return false
  }

  return { isInstalled, canInstall: !!event && !isInstalled, install }
}
