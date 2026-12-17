'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'

/**
 * Enlace al Oikos Map personal: sólo se muestra a usuarios cristianos
 * (`usuario.religion_id = 2`, R-#324).
 */
export function ReferralGraphLink({ lang }: { lang: string }) {
  const [allowed, setAllowed] = useState(false)

  useEffect(() => {
    const addr = typeof window !== 'undefined'
      ? localStorage.getItem('learn.tg.sessionAddress') || ''
      : ''
    if (!addr) return
    let cancelled = false
    fetch(`/api/profile?walletAddress=${encodeURIComponent(addr)}`)
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (!cancelled && d && Number(d.religion_id) === 2) setAllowed(true)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  if (!allowed) return null
  return (
    <Link
      href={`/${lang}/referrals/graph`}
      className="inline-block text-sm text-blue-600 hover:underline"
      data-testid="referrals-graph-link"
    >
      {lang === 'es' ? 'Ver mi Mapa Oikos →' : 'View my Oikos Map →'}
    </Link>
  )
}
